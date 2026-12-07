package metering

import (
	"sync"
	"testing"
)

func TestTokenAggregator_ConcurrentIncrementsAndAtomicFlush(t *testing.T) {
	agg := NewTokenAggregator(nil)
	tenantID := "tenant-concurrent"

	var wg sync.WaitGroup
	numWorkers := 50
	tokensPerWorker := int64(100)

	for i := 0; i < numWorkers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 10; j++ {
				agg.Increment(tenantID, 10)
			}
		}()
	}

	wg.Wait()

	expectedTotal := int64(numWorkers) * tokensPerWorker // 50 * 100 = 5000
	current := agg.GetCurrentTokens(tenantID)
	if current != expectedTotal {
		t.Fatalf("expected total %d, got %d", expectedTotal, current)
	}

	// Flush atomically
	snapshot := agg.AtomicFlushAndReset()
	if snapshot[tenantID] != expectedTotal {
		t.Fatalf("expected flushed total %d, got %d", expectedTotal, snapshot[tenantID])
	}

	// Verify buffer was reset
	afterReset := agg.GetCurrentTokens(tenantID)
	if afterReset != 0 {
		t.Fatalf("expected 0 after reset, got %d", afterReset)
	}

	// Subsequent flush should be empty
	subsequent := agg.AtomicFlushAndReset()
	if len(subsequent) != 0 {
		t.Fatalf("expected empty snapshot, got %v", subsequent)
	}
}
