package consumer

import (
	"context"
	"encoding/json"
	"log"
	"strings"
	"time"

	"github.com/google/uuid"

	"nexus/services/nexus-ai-worker/internal/db/postgres"
	"nexus/services/nexus-ai-worker/internal/db/redis"
	"nexus/services/nexus-ai-worker/internal/orchestrator"
)

type redisSocketEnvelope struct {
	Topic   string          `json:"topic"`
	Event   string          `json:"event"`
	Payload json.RawMessage `json:"payload"`
}

type newMessagePayload struct {
	ID          string          `json:"id"`
	ChatID      string          `json:"chatId"`
	GroupID     string          `json:"groupId"`
	TenantID    string          `json:"tenantId"`
	WorkspaceID string          `json:"workspaceId"`
	Content     string          `json:"content"`
	Role        string          `json:"role"`
	UserID      string          `json:"userId"`
	UserEmail   string          `json:"userEmail"`
	UserName    string          `json:"userName"`
	ReplyTo     json.RawMessage `json:"replyTo"`
	TriggerAI   bool            `json:"triggerAI"`
	ModelHint   string          `json:"modelHint"`
}

type editMessagePayload struct {
	ID      string `json:"id"`
	Content string `json:"content"`
}

type deleteMessagePayload struct {
	ID        string `json:"id"`
	MessageID string `json:"messageId"`
	Type      string `json:"type"`
}

type reactMessagePayload struct {
	MessageID string `json:"messageId"`
	Emoji     string `json:"emoji"`
	UserID    string `json:"userId"`
	UserEmail string `json:"userEmail"`
	Action    string `json:"action"`
}

type threadReplyPayload struct {
	ParentMessageID string `json:"parentMessageId"`
	ChatID          string `json:"chatId"`
	Reply           struct {
		ID        string `json:"id"`
		Content   string `json:"content"`
		UserID    string `json:"userId"`
		UserEmail string `json:"userEmail"`
		UserName  string `json:"userName"`
	} `json:"reply"`
}

// RedisEventConsumer consumes socket events mirrored onto Redis channel "nexus:events"
// by nexus-socket, persists chat state to PostgreSQL, and triggers AI inference jobs.
type RedisEventConsumer struct {
	db           *postgres.Client
	redis        *redis.Client
	orchestrator *orchestrator.Orchestrator
}

func NewRedisEventConsumer(db *postgres.Client, rdb *redis.Client, orch *orchestrator.Orchestrator) *RedisEventConsumer {
	return &RedisEventConsumer{
		db:           db,
		redis:        rdb,
		orchestrator: orch,
	}
}

func (c *RedisEventConsumer) Start(ctx context.Context) error {
	if c.redis == nil || c.redis.RedisClient() == nil {
		return nil
	}

	pubsub := c.redis.RedisClient().Subscribe(ctx, "nexus:events")
	defer pubsub.Close()

	if _, err := pubsub.Receive(ctx); err != nil {
		return err
	}
	log.Println("Subscribed to Redis channel: nexus:events (message persistence + AI dispatch)")

	ch := pubsub.Channel()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case msg, ok := <-ch:
			if !ok {
				return nil
			}
			c.handleRawEvent(ctx, msg.Payload)
		}
	}
}

func (c *RedisEventConsumer) handleRawEvent(ctx context.Context, raw string) {
	var env redisSocketEnvelope
	if err := json.Unmarshal([]byte(raw), &env); err != nil {
		log.Printf("[redis-events] invalid envelope JSON: %v", err)
		return
	}

	switch env.Event {
	case "new_message":
		c.handleNewMessage(ctx, env.Payload)
	case "message_updated":
		c.handleMessageUpdated(ctx, env.Payload)
	case "message_deleted":
		c.handleMessageDeleted(ctx, env.Payload)
	case "message_reacted":
		c.handleMessageReacted(ctx, env.Payload)
	case "thread_reply":
		c.handleThreadReply(ctx, env.Payload)
	}
}

func (c *RedisEventConsumer) handleNewMessage(ctx context.Context, raw json.RawMessage) {
	var p newMessagePayload
	if err := json.Unmarshal(raw, &p); err != nil {
		log.Printf("[redis-events] invalid new_message payload: %v", err)
		return
	}
	if p.ChatID == "" || strings.TrimSpace(p.Content) == "" {
		return
	}
	if _, err := uuid.Parse(p.ChatID); err != nil {
		log.Printf("[redis-events] skipping new_message with non-UUID chatId=%q", p.ChatID)
		return
	}

	msgID := p.ID
	if _, err := uuid.Parse(msgID); err != nil {
		msgID = uuid.New().String()
	}

	role := p.Role
	if role == "" {
		role = "user"
	}

	tenantID := p.TenantID
	workspaceID := p.WorkspaceID
	groupID := p.GroupID
	userID := p.UserID

	if c.db != nil && c.db.Pool != nil {
		// Always resolve authoritative tenant/workspace/group from chats table
		var dbTenant, dbWorkspace, dbGroup string
		err := c.db.Pool.QueryRow(ctx, `
			SELECT tenant_id::text, workspace_id::text, COALESCE(group_id::text, '')
			FROM chats
			WHERE id = $1::uuid
		`, p.ChatID).Scan(&dbTenant, &dbWorkspace, &dbGroup)
		if err != nil {
			log.Printf("[redis-events] failed to resolve chat %s metadata: %v", p.ChatID, err)
			return
		}
		tenantID = dbTenant
		workspaceID = dbWorkspace
		groupID = dbGroup

		// Resolve valid user UUID if missing or malformed
		if _, err := uuid.Parse(userID); err != nil && p.UserEmail != "" {
			_ = c.db.Pool.QueryRow(ctx, `
				SELECT id::text FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1
			`, p.UserEmail).Scan(&userID)
		}
		if _, err := uuid.Parse(userID); err != nil {
			log.Printf("[redis-events] skipping new_message: invalid userId=%q email=%q", p.UserID, p.UserEmail)
			return
		}

		var replyToParam any
		if len(p.ReplyTo) > 0 && string(p.ReplyTo) != "null" {
			replyToParam = string(p.ReplyTo)
		}

		_, err = c.db.Pool.Exec(ctx, `
			INSERT INTO messages (id, tenant_id, workspace_id, group_id, chat_id, user_id, role, content, reply_to)
			VALUES ($1::uuid, $2::uuid, $3::uuid, NULLIF($4, '')::uuid, $5::uuid, $6::uuid, $7, $8, $9::jsonb)
			ON CONFLICT (id) DO NOTHING
		`, msgID, tenantID, workspaceID, groupID, p.ChatID, userID, role, p.Content, replyToParam)
		if err != nil {
			log.Printf("[redis-events] failed to persist message %s in chat %s: %v", msgID, p.ChatID, err)
		} else {
			log.Printf("[redis-events] persisted message %s in chat %s (triggerAI=%v)", msgID, p.ChatID, p.TriggerAI)
		}
	}

	// Trigger AI inference if requested or prefixed with @ai
	trimmed := strings.TrimSpace(p.Content)
	lower := strings.ToLower(trimmed)
	shouldTriggerAI := p.TriggerAI || strings.HasPrefix(lower, "@ai ") || lower == "@ai"

	if shouldTriggerAI && role == "user" && c.orchestrator != nil {
		query := trimmed
		if strings.HasPrefix(lower, "@ai ") {
			query = strings.TrimSpace(trimmed[4:])
		}
		if query == "" {
			query = trimmed
		}

		job := orchestrator.InferenceJob{
			Query:       query,
			TenantID:    tenantID,
			WorkspaceID: workspaceID,
			GroupID:     groupID,
			ChatID:      p.ChatID,
			UserID:      userID,
			ModelHint:   p.ModelHint,
		}

		go c.runInference(job)
	}
}

func (c *RedisEventConsumer) runInference(job orchestrator.InferenceJob) {
	inferCtx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()

	if err := c.orchestrator.ProcessInference(inferCtx, job); err != nil {
		log.Printf("[redis-events] AI inference failed for chat %s: %v", job.ChatID, err)

		// Stop typing indicator and emit a friendly final fallback message so UI never hangs
		if c.redis != nil && c.redis.RedisClient() != nil {
			stopPayload, _ := json.Marshal(map[string]any{
				"topic": "chat:" + job.ChatID,
				"event": "typing_indicator",
				"payload": map[string]any{
					"userId":   "ai-assistant",
					"name":     "Nexus AI",
					"chatId":   job.ChatID,
					"isTyping": false,
				},
			})
			_ = c.redis.RedisClient().Publish(context.Background(), "nexus:broadcast", stopPayload).Err()

			_ = c.redis.PublishStreamChunk(context.Background(), job.ChatID, redis.AIStreamChunk{
				Delta:     "Sorry, Nexus AI encountered an error generating a response. Please try again.",
				IsFinal:   true,
				MessageID: uuid.New().String(),
			})
		}
	}
}

func (c *RedisEventConsumer) handleMessageUpdated(ctx context.Context, raw json.RawMessage) {
	if c.db == nil || c.db.Pool == nil {
		return
	}
	var p editMessagePayload
	if err := json.Unmarshal(raw, &p); err != nil {
		return
	}
	if _, err := uuid.Parse(p.ID); err != nil || p.Content == "" {
		return
	}
	if _, err := c.db.Pool.Exec(ctx, `
		UPDATE messages SET content = $2, is_edited = true, updated_at = NOW() WHERE id = $1::uuid
	`, p.ID, p.Content); err != nil {
		log.Printf("[redis-events] failed to update message %s: %v", p.ID, err)
	}
}

func (c *RedisEventConsumer) handleMessageDeleted(ctx context.Context, raw json.RawMessage) {
	if c.db == nil || c.db.Pool == nil {
		return
	}
	var p deleteMessagePayload
	if err := json.Unmarshal(raw, &p); err != nil {
		return
	}
	id := p.ID
	if id == "" {
		id = p.MessageID
	}
	if _, err := uuid.Parse(id); err != nil {
		return
	}
	if p.Type != "" && p.Type != "everyone" {
		return
	}
	if _, err := c.db.Pool.Exec(ctx, `
		UPDATE messages SET is_deleted = true, updated_at = NOW() WHERE id = $1::uuid
	`, id); err != nil {
		log.Printf("[redis-events] failed to soft-delete message %s: %v", id, err)
	}
}

func (c *RedisEventConsumer) handleMessageReacted(ctx context.Context, raw json.RawMessage) {
	if c.db == nil || c.db.Pool == nil {
		return
	}
	var p reactMessagePayload
	if err := json.Unmarshal(raw, &p); err != nil {
		return
	}
	if _, err := uuid.Parse(p.MessageID); err != nil || p.Emoji == "" {
		return
	}
	userEmail := p.UserEmail
	userID := p.UserID
	if userEmail == "" && userID != "" {
		if _, err := uuid.Parse(userID); err == nil {
			_ = c.db.Pool.QueryRow(ctx, `SELECT email FROM users WHERE id = $1::uuid`, userID).Scan(&userEmail)
		}
	}
	if _, err := uuid.Parse(userID); err != nil && userEmail != "" {
		_ = c.db.Pool.QueryRow(ctx, `SELECT id::text FROM users WHERE LOWER(email) = LOWER($1)`, userEmail).Scan(&userID)
	}
	if userEmail == "" {
		return
	}

	if p.Action == "remove" {
		_, err := c.db.Pool.Exec(ctx, `
			DELETE FROM message_reactions
			WHERE message_id = $1::uuid AND LOWER(user_email) = LOWER($2) AND emoji = $3
		`, p.MessageID, userEmail, p.Emoji)
		if err != nil {
			log.Printf("[redis-events] failed to remove reaction: %v", err)
		}
		return
	}

	if _, err := uuid.Parse(userID); err != nil {
		return
	}
	tag, err := c.db.Pool.Exec(ctx, `
		INSERT INTO message_reactions (message_id, user_id, user_email, emoji)
		VALUES ($1::uuid, $2::uuid, $3, $4)
		ON CONFLICT (message_id, user_email, emoji) DO NOTHING
	`, p.MessageID, userID, userEmail, p.Emoji)
	if err != nil {
		log.Printf("[redis-events] failed to add reaction: %v", err)
		return
	}
	if tag.RowsAffected() == 0 && p.Action != "add" {
		_, _ = c.db.Pool.Exec(ctx, `
			DELETE FROM message_reactions
			WHERE message_id = $1::uuid AND LOWER(user_email) = LOWER($2) AND emoji = $3
		`, p.MessageID, userEmail, p.Emoji)
	}
}

func (c *RedisEventConsumer) handleThreadReply(ctx context.Context, raw json.RawMessage) {
	if c.db == nil || c.db.Pool == nil {
		return
	}
	var p threadReplyPayload
	if err := json.Unmarshal(raw, &p); err != nil {
		return
	}
	if _, err := uuid.Parse(p.ParentMessageID); err != nil || p.Reply.Content == "" {
		return
	}
	replyID := p.Reply.ID
	if _, err := uuid.Parse(replyID); err != nil {
		replyID = uuid.New().String()
	}

	var chatID, groupID string
	if err := c.db.Pool.QueryRow(ctx, `
		SELECT chat_id::text, group_id::text FROM messages WHERE id = $1::uuid
	`, p.ParentMessageID).Scan(&chatID, &groupID); err != nil {
		log.Printf("[redis-events] failed to look up parent message %s: %v", p.ParentMessageID, err)
		return
	}

	userID := p.Reply.UserID
	if _, err := uuid.Parse(userID); err != nil && p.Reply.UserEmail != "" {
		_ = c.db.Pool.QueryRow(ctx, `SELECT id::text FROM users WHERE LOWER(email) = LOWER($1)`, p.Reply.UserEmail).Scan(&userID)
	}
	if _, err := uuid.Parse(userID); err != nil {
		return
	}

	_, err := c.db.Pool.Exec(ctx, `
		INSERT INTO thread_messages (id, parent_message_id, chat_id, group_id, user_id, user_email, user_name, content)
		VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6, $7, $8)
		ON CONFLICT (id) DO NOTHING
	`, replyID, p.ParentMessageID, chatID, groupID, userID, p.Reply.UserEmail, p.Reply.UserName, p.Reply.Content)
	if err != nil {
		log.Printf("[redis-events] failed to insert thread reply %s: %v", replyID, err)
		return
	}

	_, _ = c.db.Pool.Exec(ctx, `
		UPDATE messages
		SET thread_count = COALESCE(thread_count, 0) + 1, thread_last_reply_at = NOW()
		WHERE id = $1::uuid
	`, p.ParentMessageID)
}
