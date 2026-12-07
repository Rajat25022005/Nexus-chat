package consumer

import (
	"encoding/json"
	"testing"

	"nexus/services/nexus-ai-worker/internal/orchestrator"
)

func TestPubSub_InferenceJobSerialization(t *testing.T) {
	job := orchestrator.InferenceJob{
		Query:       "Analyze Q3 financials",
		TenantID:    "tenant-100",
		WorkspaceID: "ws-200",
		GroupID:     "grp-300",
		ChatID:      "chat-400",
		UserID:      "usr-500",
	}

	data, err := json.Marshal(job)
	if err != nil {
		t.Fatalf("marshal failed: %v", err)
	}

	var parsed orchestrator.InferenceJob
	if err := json.Unmarshal(data, &parsed); err != nil {
		t.Fatalf("unmarshal failed: %v", err)
	}

	if parsed != job {
		t.Fatalf("job mismatch: %+v vs %+v", parsed, job)
	}
}

func TestPubSub_EmbedJobSerialization(t *testing.T) {
	job := orchestrator.EmbedJob{
		Content:     "Raw document text for vector indexing",
		TenantID:    "tenant-alpha",
		WorkspaceID: "ws-beta",
		GroupID:     "grp-gamma",
		ChatID:      "chat-delta",
		UserID:      "usr-omega",
		Role:        "user",
		CreatedAt:   1700000000,
		MessageID:   "msg-unique-uuid",
	}

	data, err := json.Marshal(job)
	if err != nil {
		t.Fatalf("marshal failed: %v", err)
	}

	var parsed orchestrator.EmbedJob
	if err := json.Unmarshal(data, &parsed); err != nil {
		t.Fatalf("unmarshal failed: %v", err)
	}

	if parsed != job {
		t.Fatalf("job mismatch: %+v vs %+v", parsed, job)
	}
}
