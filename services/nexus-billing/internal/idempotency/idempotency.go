package idempotency

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/google/uuid"

	"nexus/services/nexus-billing/internal/domain"
)

var (
	ErrRequestInFlight          = errors.New("concurrent request in flight with same idempotency key")
	ErrIdempotencyKeyMismatch   = errors.New("idempotency key reused with different request payload")
	ErrIdempotencyKeyNotFound   = errors.New("idempotency key not found")
)

const (
	DefaultLeaseDuration = 30 * time.Second
	DefaultKeyTTL        = 24 * time.Hour
)

type Manager interface {
	AcquireOrGet(ctx context.Context, tenantID, key, path, method string, payload []byte) (*domain.IdempotencyKey, bool, error)
	Complete(ctx context.Context, tenantID, key string, statusCode int, responseBody []byte) error
	Fail(ctx context.Context, tenantID, key string) error
}

type MemoryIdempotencyManager struct {
	mu            sync.Mutex
	keys          map[string]*domain.IdempotencyKey // tenantID:key -> IdempotencyKey
	leaseDuration time.Duration
	keyTTL        time.Duration
}

func NewMemoryIdempotencyManager() *MemoryIdempotencyManager {
	return &MemoryIdempotencyManager{
		keys:          make(map[string]*domain.IdempotencyKey),
		leaseDuration: DefaultLeaseDuration,
		keyTTL:        DefaultKeyTTL,
	}
}

func HashPayload(payload []byte) string {
	h := sha256.Sum256(payload)
	return hex.EncodeToString(h[:])
}

// AcquireOrGet checks for an existing idempotency record:
// - If completed and matches hash: returns (record, false, nil) [cached hit]
// - If completed and mismatch hash: returns (nil, false, ErrIdempotencyKeyMismatch)
// - If processing and lease active: returns (nil, false, ErrRequestInFlight)
// - If processing and lease expired (crashed worker) or not found: acquires lock and returns (record, true, nil) [should execute]
func (m *MemoryIdempotencyManager) AcquireOrGet(ctx context.Context, tenantID, key, path, method string, payload []byte) (*domain.IdempotencyKey, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	compositeKey := fmt.Sprintf("%s:%s", tenantID, key)
	now := time.Now().UTC()
	reqHash := HashPayload(payload)

	existing, found := m.keys[compositeKey]
	if found {
		// Check for expiration
		if now.After(existing.ExpiresAt) {
			found = false
		}
	}

	if found {
		// Verify request hash matches original
		if existing.RequestHash != reqHash {
			return nil, false, ErrIdempotencyKeyMismatch
		}

		if existing.Status == domain.IdempotencyStatusCompleted {
			return existing, false, nil // Cached response hit
		}

		if existing.Status == domain.IdempotencyStatusProcessing {
			// Check if lease is still active
			if now.Sub(existing.LockedAt) < m.leaseDuration {
				return nil, false, ErrRequestInFlight
			}
			// Lease expired! Crashed worker recovery: take over lease
			existing.LockedAt = now
			existing.ExpiresAt = now.Add(m.keyTTL)
			return existing, true, nil
		}
	}

	// Create new record
	record := &domain.IdempotencyKey{
		ID:             uuid.New().String(),
		TenantID:       tenantID,
		IdempotencyKey: key,
		RequestPath:    path,
		RequestMethod:  method,
		RequestHash:    reqHash,
		Status:         domain.IdempotencyStatusProcessing,
		LockedAt:       now,
		ExpiresAt:      now.Add(m.keyTTL),
	}

	m.keys[compositeKey] = record
	return record, true, nil
}

func (m *MemoryIdempotencyManager) Complete(ctx context.Context, tenantID, key string, statusCode int, responseBody []byte) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	compositeKey := fmt.Sprintf("%s:%s", tenantID, key)
	record, found := m.keys[compositeKey]
	if !found {
		return ErrIdempotencyKeyNotFound
	}

	now := time.Now().UTC()
	record.Status = domain.IdempotencyStatusCompleted
	record.ResponseCode = statusCode
	record.ResponseBody = json.RawMessage(responseBody)
	record.CompletedAt = &now

	return nil
}

func (m *MemoryIdempotencyManager) Fail(ctx context.Context, tenantID, key string) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	compositeKey := fmt.Sprintf("%s:%s", tenantID, key)
	record, found := m.keys[compositeKey]
	if !found {
		return ErrIdempotencyKeyNotFound
	}

	record.Status = domain.IdempotencyStatusFailed
	return nil
}
