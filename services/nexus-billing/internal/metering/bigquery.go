package metering

import (
	"context"
	"fmt"
	"time"

	"cloud.google.com/go/bigquery"

	"nexus/services/nexus-billing/internal/config"
)

// UsageRecord represents a single token usage event to be inserted into BigQuery.
// Schema aligns with Terraform provisions and tracks prompt, completion, and reasoning tokens.
type UsageRecord struct {
	EventID          string    `bigquery:"event_id"`
	ServiceName      string    `bigquery:"service_name"`
	TenantID         string    `bigquery:"tenant_id"`
	Model            string    `bigquery:"model"`
	Tokens           int64     `bigquery:"tokens"`
	PromptTokens     int64     `bigquery:"prompt_tokens"`
	CompletionTokens int64     `bigquery:"completion_tokens"`
	ReasoningTokens  int64     `bigquery:"reasoning_tokens"`
	Timestamp        time.Time `bigquery:"timestamp"`
}

// Save implements the ValueSaver interface for streaming inserts.
// Returns u.EventID as the insertID to enable BigQuery's 7-day automatic deduplication.
func (u *UsageRecord) Save() (map[string]bigquery.Value, string, error) {
	insertID := u.EventID
	if insertID == "" {
		insertID = fmt.Sprintf("%s-%d", u.TenantID, u.Timestamp.UnixNano())
	}

	return map[string]bigquery.Value{
		"event_id":          u.EventID,
		"service_name":      u.ServiceName,
		"tenant_id":         u.TenantID,
		"model":             u.Model,
		"tokens":            u.Tokens,
		"prompt_tokens":     u.PromptTokens,
		"completion_tokens": u.CompletionTokens,
		"reasoning_tokens":  u.ReasoningTokens,
		"timestamp":         u.Timestamp,
	}, insertID, nil
}

type BigQueryClient struct {
	client   *bigquery.Client
	inserter *bigquery.Inserter
}

func NewBigQueryClient(ctx context.Context, cfg *config.Config) (*BigQueryClient, error) {
	client, err := bigquery.NewClient(ctx, cfg.GCPProjectID)
	if err != nil {
		return nil, fmt.Errorf("failed to create bigquery client: %w", err)
	}

	inserter := client.Dataset(cfg.BQDatasetID).Table(cfg.BQTableID).Inserter()

	return &BigQueryClient{
		client:   client,
		inserter: inserter,
	}, nil
}

func (b *BigQueryClient) RecordUsage(ctx context.Context, tenantID string, tokens int64, eventID, serviceName string) error {
	return b.RecordDetailedUsage(ctx, &UsageRecord{
		EventID:     eventID,
		ServiceName: serviceName,
		TenantID:    tenantID,
		Tokens:      tokens,
		Timestamp:   time.Now().UTC(),
	})
}

func (b *BigQueryClient) RecordDetailedUsage(ctx context.Context, record *UsageRecord) error {
	if record.EventID == "" {
		record.EventID = fmt.Sprintf("evt_%s_%d", record.TenantID, time.Now().UnixNano())
	}
	if record.ServiceName == "" {
		record.ServiceName = "ai-worker"
	}
	if record.Timestamp.IsZero() {
		record.Timestamp = time.Now().UTC()
	}

	if err := b.inserter.Put(ctx, []*UsageRecord{record}); err != nil {
		return fmt.Errorf("bigquery insert error: %w", err)
	}

	return nil
}

func (b *BigQueryClient) Close() error {
	if b.client != nil {
		return b.client.Close()
	}
	return nil
}
