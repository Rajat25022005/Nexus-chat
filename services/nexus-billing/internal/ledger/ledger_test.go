package ledger

import (
	"context"
	"errors"
	"testing"

	"nexus/services/nexus-billing/internal/domain"
)

func TestRecordJournal_BalancedSuccess(t *testing.T) {
	l := NewMemoryLedger()
	ctx := context.Background()

	// $100 subscription renewal:
	// Debit 1000 (Stripe Clearing) 9680 cents
	// Debit 5000 (Stripe Fee) 320 cents
	// Credit 4000 (Subscription Revenue) 10000 cents
	postings := []domain.LedgerPosting{
		{AccountID: "1000", Direction: domain.PostingDirectionDebit, AmountCents: 9680},
		{AccountID: "5000", Direction: domain.PostingDirectionDebit, AmountCents: 320},
		{AccountID: "4000", Direction: domain.PostingDirectionCredit, AmountCents: 10000},
	}

	j, err := l.RecordJournal(ctx, "tenant-1", "invoice", "inv-001", "Subscription Renewal", postings)
	if err != nil {
		t.Fatalf("expected journal to record successfully, got: %v", err)
	}

	if j.PreviousHash != "" {
		t.Errorf("first journal should have empty previous_hash, got: %s", j.PreviousHash)
	}
	if j.EntryHash == "" {
		t.Errorf("entry_hash must not be empty")
	}

	// Verify account balances
	clearingBal, err := l.GetTenantBalance(ctx, "tenant-1", "1000")
	if err != nil || clearingBal != 9680 {
		t.Errorf("expected clearing balance 9680, got %d (err: %v)", clearingBal, err)
	}

	revenueBal, err := l.GetTenantBalance(ctx, "tenant-1", "4000")
	if err != nil || revenueBal != 10000 {
		t.Errorf("expected revenue balance 10000, got %d (err: %v)", revenueBal, err)
	}

	feeBal, err := l.GetTenantBalance(ctx, "tenant-1", "5000")
	if err != nil || feeBal != 320 {
		t.Errorf("expected fee balance 320, got %d (err: %v)", feeBal, err)
	}
}

func TestRecordJournal_UnbalancedFails(t *testing.T) {
	l := NewMemoryLedger()
	ctx := context.Background()

	// Debits (9000) != Credits (10000)
	postings := []domain.LedgerPosting{
		{AccountID: "1000", Direction: domain.PostingDirectionDebit, AmountCents: 9000},
		{AccountID: "4000", Direction: domain.PostingDirectionCredit, AmountCents: 10000},
	}

	_, err := l.RecordJournal(ctx, "tenant-1", "invoice", "inv-002", "Unbalanced", postings)
	if !errors.Is(err, ErrUnbalancedJournal) {
		t.Fatalf("expected ErrUnbalancedJournal, got: %v", err)
	}
}

func TestRecordJournal_InvalidAmountFails(t *testing.T) {
	l := NewMemoryLedger()
	ctx := context.Background()

	postings := []domain.LedgerPosting{
		{AccountID: "1000", Direction: domain.PostingDirectionDebit, AmountCents: 0},
		{AccountID: "4000", Direction: domain.PostingDirectionCredit, AmountCents: 0},
	}

	_, err := l.RecordJournal(ctx, "tenant-1", "invoice", "inv-003", "Zero Amount", postings)
	if !errors.Is(err, ErrInvalidAmount) {
		t.Fatalf("expected ErrInvalidAmount, got: %v", err)
	}
}

func TestRecordJournal_CryptographicHashChainingAndTenantPartitioning(t *testing.T) {
	l := NewMemoryLedger()
	ctx := context.Background()

	pA1 := []domain.LedgerPosting{
		{AccountID: "1000", Direction: domain.PostingDirectionDebit, AmountCents: 5000},
		{AccountID: "4000", Direction: domain.PostingDirectionCredit, AmountCents: 5000},
	}
	jA1, err := l.RecordJournal(ctx, "tenant-A", "invoice", "inv-A1", "Tenant A First Charge", pA1)
	if err != nil {
		t.Fatalf("Tenant A first journal failed: %v", err)
	}

	// Tenant B's first journal should start with an empty previous_hash (independent tenant partition)
	pB1 := []domain.LedgerPosting{
		{AccountID: "1000", Direction: domain.PostingDirectionDebit, AmountCents: 2000},
		{AccountID: "4000", Direction: domain.PostingDirectionCredit, AmountCents: 2000},
	}
	jB1, err := l.RecordJournal(ctx, "tenant-B", "invoice", "inv-B1", "Tenant B First Charge", pB1)
	if err != nil {
		t.Fatalf("Tenant B first journal failed: %v", err)
	}
	if jB1.PreviousHash != "" {
		t.Errorf("tenant-B first journal should have empty previous_hash, got %s", jB1.PreviousHash)
	}

	// Tenant A's second journal must chain from jA1.EntryHash
	pA2 := []domain.LedgerPosting{
		{AccountID: "1000", Direction: domain.PostingDirectionDebit, AmountCents: 3000},
		{AccountID: "4000", Direction: domain.PostingDirectionCredit, AmountCents: 3000},
	}
	jA2, err := l.RecordJournal(ctx, "tenant-A", "invoice", "inv-A2", "Tenant A Second Charge", pA2)
	if err != nil {
		t.Fatalf("Tenant A second journal failed: %v", err)
	}
	if jA2.PreviousHash != jA1.EntryHash {
		t.Errorf("tenant-A second journal expected previous_hash=%s, got %s", jA1.EntryHash, jA2.PreviousHash)
	}
}
