package idempotency

import (
	"context"
	"errors"
	"testing"
	"time"

	"nexus/services/nexus-billing/internal/domain"
)

func TestIdempotency_FreshAndComplete(t *testing.T) {
	mgr := NewMemoryIdempotencyManager()
	ctx := context.Background()

	payload := []byte(`{"plan":"pro"}`)
	record, shouldExec, err := mgr.AcquireOrGet(ctx, "tenant-1", "key-123", "/checkout", "POST", payload)
	if err != nil {
		t.Fatalf("unexpected error acquiring key: %v", err)
	}
	if !shouldExec {
		t.Fatalf("fresh key must indicate shouldExecute=true")
	}
	if record.Status != domain.IdempotencyStatusProcessing {
		t.Errorf("expected processing status, got %s", record.Status)
	}

	// Complete request
	respBody := []byte(`{"checkout_url":"https://stripe.com/cs_123"}`)
	err = mgr.Complete(ctx, "tenant-1", "key-123", 200, respBody)
	if err != nil {
		t.Fatalf("unexpected error completing key: %v", err)
	}

	// Second request with same payload
	record2, shouldExec2, err := mgr.AcquireOrGet(ctx, "tenant-1", "key-123", "/checkout", "POST", payload)
	if err != nil {
		t.Fatalf("unexpected error on repeated request: %v", err)
	}
	if shouldExec2 {
		t.Fatalf("repeated request must not execute again")
	}
	if record2.Status != domain.IdempotencyStatusCompleted {
		t.Errorf("expected completed status, got %s", record2.Status)
	}
	if string(record2.ResponseBody) != string(respBody) {
		t.Errorf("expected body %s, got %s", respBody, record2.ResponseBody)
	}
}

func TestIdempotency_PayloadMismatchRejected(t *testing.T) {
	mgr := NewMemoryIdempotencyManager()
	ctx := context.Background()

	payloadA := []byte(`{"plan":"pro"}`)
	_, _, err := mgr.AcquireOrGet(ctx, "tenant-1", "key-reuse", "/checkout", "POST", payloadA)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	payloadB := []byte(`{"plan":"enterprise"}`) // Tampered / changed payload with same key
	_, _, err = mgr.AcquireOrGet(ctx, "tenant-1", "key-reuse", "/checkout", "POST", payloadB)
	if !errors.Is(err, ErrIdempotencyKeyMismatch) {
		t.Fatalf("expected ErrIdempotencyKeyMismatch, got: %v", err)
	}
}

func TestIdempotency_InFlightConflict(t *testing.T) {
	mgr := NewMemoryIdempotencyManager()
	ctx := context.Background()

	payload := []byte(`{"plan":"pro"}`)
	_, shouldExec, err := mgr.AcquireOrGet(ctx, "tenant-1", "key-busy", "/checkout", "POST", payload)
	if err != nil || !shouldExec {
		t.Fatalf("first acquire failed: %v", err)
	}

	// Attempt concurrent second acquire before first completes
	_, _, err = mgr.AcquireOrGet(ctx, "tenant-1", "key-busy", "/checkout", "POST", payload)
	if !errors.Is(err, ErrRequestInFlight) {
		t.Fatalf("expected ErrRequestInFlight, got: %v", err)
	}
}

func TestIdempotency_LeaseRecoveryAfterCrash(t *testing.T) {
	mgr := NewMemoryIdempotencyManager()
	mgr.leaseDuration = 50 * time.Millisecond // short lease for testing
	ctx := context.Background()

	payload := []byte(`{"plan":"pro"}`)
	_, shouldExec, err := mgr.AcquireOrGet(ctx, "tenant-1", "key-crash", "/checkout", "POST", payload)
	if err != nil || !shouldExec {
		t.Fatalf("first acquire failed: %v", err)
	}

	// Simulate worker crash: wait longer than leaseDuration without calling Complete or Fail
	time.Sleep(70 * time.Millisecond)

	// Second request should recover lease and execute
	_, shouldExec2, err := mgr.AcquireOrGet(ctx, "tenant-1", "key-crash", "/checkout", "POST", payload)
	if err != nil {
		t.Fatalf("unexpected error after lease timeout: %v", err)
	}
	if !shouldExec2 {
		t.Errorf("expected lease recovery to allow re-execution")
	}
}
