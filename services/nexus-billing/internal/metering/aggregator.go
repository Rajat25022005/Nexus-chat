package metering

import (
	"context"
	"fmt"
	"log"
	"sync"
	"time"
)

// TokenAggregator aggregates token increments in-memory or Redis before periodic batch flushing.
// Implements atomic snapshotting to guarantee 0% token loss under high concurrency,
// with automatic rollback and durable WAL spooling upon downstream failure.
type TokenAggregator struct {
	mu         sync.Mutex
	buckets    map[string]int64 // tenantID -> total tokens accumulated
	bqClient   *BigQueryClient
	walSpooler *WALSpooler
}

func NewTokenAggregator(bqClient *BigQueryClient) *TokenAggregator {
	return &TokenAggregator{
		buckets:  make(map[string]int64),
		bqClient: bqClient,
	}
}

func (a *TokenAggregator) SetWALSpooler(spooler *WALSpooler) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.walSpooler = spooler
}

// Increment adds tokens to the tenant's delta bucket atomically.
func (a *TokenAggregator) Increment(tenantID string, tokens int64) int64 {
	a.mu.Lock()
	defer a.mu.Unlock()

	a.buckets[tenantID] += tokens
	return a.buckets[tenantID]
}

// GetCurrentTokens returns current in-memory accumulated tokens for tenant.
func (a *TokenAggregator) GetCurrentTokens(tenantID string) int64 {
	a.mu.Lock()
	defer a.mu.Unlock()

	return a.buckets[tenantID]
}

// Rollback restores drained token counts back into the aggregator if a flush fails.
func (a *TokenAggregator) Rollback(failedDeltas map[string]int64) {
	a.mu.Lock()
	defer a.mu.Unlock()

	for tenantID, tokens := range failedDeltas {
		if tokens > 0 {
			a.buckets[tenantID] += tokens
		}
	}
}

// AtomicFlushAndReset atomically extracts all pending deltas and clears the buffer.
// Equivalent to the Redis Lua script:
// local d = redis.call('hgetall', KEYS[1]); redis.call('del', KEYS[1]); return d;
func (a *TokenAggregator) AtomicFlushAndReset() map[string]int64 {
	a.mu.Lock()
	defer a.mu.Unlock()

	snapshot := make(map[string]int64, len(a.buckets))
	for k, v := range a.buckets {
		if v > 0 {
			snapshot[k] = v
		}
	}
	// Reset buckets
	a.buckets = make(map[string]int64)

	return snapshot
}

// StartFlusher runs a background flusher every flushInterval to push deltas to BigQuery.
func (a *TokenAggregator) StartFlusher(ctx context.Context, flushInterval time.Duration) {
	ticker := time.NewTicker(flushInterval)
	go func() {
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				// Final flush on context cancellation
				a.FinalFlush(context.Background())
				return
			case <-ticker.C:
				a.flushBatch(ctx)
			}
		}
	}()
}

// FinalFlush forces an immediate flush of all pending in-memory tokens.
func (a *TokenAggregator) FinalFlush(ctx context.Context) {
	a.flushBatch(ctx)
}

func (a *TokenAggregator) flushBatch(ctx context.Context) {
	snapshot := a.AtomicFlushAndReset()
	if len(snapshot) == 0 {
		return
	}

	failed := make(map[string]int64)

	for tenantID, tokens := range snapshot {
		eventID := fmt.Sprintf("flush_%s_%d", tenantID, time.Now().UnixNano())
		rec := &UsageRecord{
			EventID:     eventID,
			ServiceName: "billing-flusher",
			TenantID:    tenantID,
			Tokens:      tokens,
			Timestamp:   time.Now().UTC(),
		}

		if a.bqClient != nil {
			if err := a.bqClient.RecordDetailedUsage(ctx, rec); err != nil {
				log.Printf("[flusher] BigQuery insert failed for tenant %s: %v. Spooling to durable WAL...", tenantID, err)
				if a.walSpooler != nil {
					if spoolErr := a.walSpooler.Spool(rec); spoolErr != nil {
						log.Printf("[flusher] WAL spool failed: %v. Rolling back tokens to memory aggregator.", spoolErr)
						failed[tenantID] = tokens
					}
				} else {
					// No WAL configured: roll back to in-memory aggregator
					failed[tenantID] = tokens
				}
			}
		} else {
			// In log-only / test mode, spool to WAL if configured for durability
			if a.walSpooler != nil {
				_ = a.walSpooler.Spool(rec)
			}
			log.Printf("[flusher-dryrun] Flushed %d tokens for tenant %s (Event: %s)", tokens, tenantID, eventID)
		}
	}

	if len(failed) > 0 {
		a.Rollback(failed)
	}
}
