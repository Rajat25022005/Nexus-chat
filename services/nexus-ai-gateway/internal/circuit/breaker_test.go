package circuit

import (
	"errors"
	"testing"
	"time"

	"github.com/sony/gobreaker/v2"
)

func TestCircuitBreaker_TripsAndRecovers(t *testing.T) {
	cb := NewBreaker("test-provider", 3, 1) // 3 failures, 1 second timeout

	if cb.State() != gobreaker.StateClosed {
		t.Fatalf("expected initial state StateClosed, got %v", cb.State())
	}

	testErr := errors.New("upstream provider error")

	// Trigger 2 failures — should stay closed
	for i := 0; i < 2; i++ {
		_, err := cb.Execute(func() (any, error) {
			return nil, testErr
		})
		if !errors.Is(err, testErr) {
			t.Fatalf("expected testErr, got %v", err)
		}
	}
	if cb.State() != gobreaker.StateClosed {
		t.Fatalf("expected state to remain Closed after 2 failures, got %v", cb.State())
	}

	// Trigger 3rd failure — trips to StateOpen
	_, err := cb.Execute(func() (any, error) {
		return nil, testErr
	})
	if !errors.Is(err, testErr) {
		t.Fatalf("expected testErr, got %v", err)
	}

	if cb.State() != gobreaker.StateOpen {
		t.Fatalf("expected state to be StateOpen after 3 consecutive failures, got %v", cb.State())
	}

	// 4th call while Open: should fail fast with gobreaker.ErrOpenState without running callback
	var callbackRun bool
	_, err = cb.Execute(func() (any, error) {
		callbackRun = true
		return "ok", nil
	})
	if !errors.Is(err, gobreaker.ErrOpenState) {
		t.Fatalf("expected ErrOpenState, got %v", err)
	}
	if callbackRun {
		t.Fatalf("callback must not run when circuit breaker is Open")
	}

	// Wait for cooldown (1s) to transition to StateHalfOpen
	time.Sleep(1100 * time.Millisecond)

	// Half-open allows 1 probe request
	res, err := cb.Execute(func() (any, error) {
		return "recovered", nil
	})
	if err != nil {
		t.Fatalf("probe request failed: %v", err)
	}
	if res.(string) != "recovered" {
		t.Fatalf("unexpected probe response: %v", res)
	}

	// Successful probe must reset breaker to StateClosed
	if cb.State() != gobreaker.StateClosed {
		t.Fatalf("expected circuit breaker to recover to StateClosed, got %v", cb.State())
	}
}
