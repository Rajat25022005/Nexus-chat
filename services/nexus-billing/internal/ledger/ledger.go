package ledger

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/google/uuid"

	"nexus/services/nexus-billing/internal/domain"
)

var (
	ErrUnbalancedJournal   = errors.New("unbalanced journal: total debits must equal total credits")
	ErrEmptyPostings       = errors.New("journal must contain at least two postings")
	ErrInvalidAmount       = errors.New("posting amount must be strictly greater than zero")
	ErrAccountNotFound     = errors.New("ledger account not found or inactive")
	ErrTenantScopeRequired = errors.New("tenant_id cannot be empty")
	ErrHashChainBroken     = errors.New("cryptographic hash chain continuity violation")
)

type LedgerService interface {
	RecordJournal(ctx context.Context, tenantID, refType, refID, desc string, postings []domain.LedgerPosting) (*domain.LedgerJournal, error)
	GetTenantJournals(ctx context.Context, tenantID string) ([]domain.LedgerJournal, error)
	GetTenantBalance(ctx context.Context, tenantID, accountID string) (int64, error)
	VerifyTenantChain(ctx context.Context, tenantID string) (bool, error)
}

// MemoryLedger implements in-memory LedgerService with full validation and cryptographic hash chaining.
type MemoryLedger struct {
	mu           sync.RWMutex
	tenantLocks  sync.Map // tenantID -> *sync.Mutex (per-tenant row/advisory locks)
	accounts     map[string]domain.LedgerAccount
	journals     []domain.LedgerJournal
	tenantHashes map[string]string // tenantID -> latest entry_hash
}

func NewMemoryLedger() *MemoryLedger {
	l := &MemoryLedger{
		accounts:     make(map[string]domain.LedgerAccount),
		journals:     make([]domain.LedgerJournal, 0),
		tenantHashes: make(map[string]string),
	}
	l.seedDefaultAccounts()
	return l
}

func (l *MemoryLedger) getTenantLock(tenantID string) *sync.Mutex {
	val, _ := l.tenantLocks.LoadOrStore(tenantID, &sync.Mutex{})
	return val.(*sync.Mutex)
}

func (l *MemoryLedger) seedDefaultAccounts() {
	defaults := []domain.LedgerAccount{
		{ID: "1000", Name: "Stripe Clearing Asset", AccountType: domain.AccountTypeAsset, Currency: "USD", IsActive: true},
		{ID: "1100", Name: "Accounts Receivable", AccountType: domain.AccountTypeAsset, Currency: "USD", IsActive: true},
		{ID: "2000", Name: "Customer Prepayments", AccountType: domain.AccountTypeLiability, Currency: "USD", IsActive: true},
		{ID: "2100", Name: "Deferred Revenue", AccountType: domain.AccountTypeLiability, Currency: "USD", IsActive: true},
		{ID: "4000", Name: "Subscription Revenue", AccountType: domain.AccountTypeRevenue, Currency: "USD", IsActive: true},
		{ID: "4100", Name: "Metered Token Revenue", AccountType: domain.AccountTypeRevenue, Currency: "USD", IsActive: true},
		{ID: "5000", Name: "Stripe Processing Fees", AccountType: domain.AccountTypeExpense, Currency: "USD", IsActive: true},
		{ID: "5100", Name: "Refunds and Disputes", AccountType: domain.AccountTypeExpense, Currency: "USD", IsActive: true},
	}
	for _, a := range defaults {
		l.accounts[a.ID] = a
	}
}

func (l *MemoryLedger) RecordJournal(ctx context.Context, tenantID, refType, refID, desc string, postings []domain.LedgerPosting) (*domain.LedgerJournal, error) {
	if tenantID == "" {
		return nil, ErrTenantScopeRequired
	}
	if len(postings) < 2 {
		return nil, ErrEmptyPostings
	}

	var totalDebits int64
	var totalCredits int64

	for _, p := range postings {
		if p.AmountCents <= 0 {
			return nil, ErrInvalidAmount
		}
		if p.Direction == domain.PostingDirectionDebit {
			totalDebits += p.AmountCents
		} else if p.Direction == domain.PostingDirectionCredit {
			totalCredits += p.AmountCents
		} else {
			return nil, fmt.Errorf("invalid posting direction: %s", p.Direction)
		}
	}

	// Strict GAAP invariant: sum(Debits) == sum(Credits)
	if totalDebits != totalCredits {
		return nil, fmt.Errorf("%w: debits=%d, credits=%d", ErrUnbalancedJournal, totalDebits, totalCredits)
	}

	// Per-tenant lock serializes writes cleanly within the hot shard (equivalent to PostgreSQL row lock: SELECT ... FOR UPDATE)
	tLock := l.getTenantLock(tenantID)
	tLock.Lock()
	defer tLock.Unlock()

	l.mu.Lock()
	defer l.mu.Unlock()

	// Verify all accounts exist and are active
	for _, p := range postings {
		acc, exists := l.accounts[p.AccountID]
		if !exists || !acc.IsActive {
			return nil, fmt.Errorf("%w: account_id=%s", ErrAccountNotFound, p.AccountID)
		}
	}

	now := time.Now().UTC()
	journalID := uuid.New().String()

	prevHash := l.tenantHashes[tenantID]
	entryHash := computeHashChain(prevHash, tenantID, refType, refID, postings, now)

	hydratedPostings := make([]domain.LedgerPosting, len(postings))
	for i, p := range postings {
		pID := p.ID
		if pID == "" {
			pID = uuid.New().String()
		}
		curr := p.Currency
		if curr == "" {
			curr = "USD"
		}
		hydratedPostings[i] = domain.LedgerPosting{
			ID:          pID,
			JournalID:   journalID,
			AccountID:   p.AccountID,
			Direction:   p.Direction,
			AmountCents: p.AmountCents,
			Currency:    curr,
			CreatedAt:   now,
		}
	}

	journal := domain.LedgerJournal{
		ID:            journalID,
		TenantID:      tenantID,
		ReferenceType: refType,
		ReferenceID:   refID,
		Description:   desc,
		PreviousHash:  prevHash,
		EntryHash:     entryHash,
		PostedAt:      now,
		Postings:      hydratedPostings,
	}

	l.journals = append(l.journals, journal)
	l.tenantHashes[tenantID] = entryHash

	return &journal, nil
}

func (l *MemoryLedger) GetTenantJournals(ctx context.Context, tenantID string) ([]domain.LedgerJournal, error) {
	l.mu.RLock()
	defer l.mu.RUnlock()

	var result []domain.LedgerJournal
	for _, j := range l.journals {
		if j.TenantID == tenantID {
			result = append(result, j)
		}
	}
	return result, nil
}

func (l *MemoryLedger) GetTenantBalance(ctx context.Context, tenantID, accountID string) (int64, error) {
	l.mu.RLock()
	defer l.mu.RUnlock()

	acc, exists := l.accounts[accountID]
	if !exists {
		return 0, ErrAccountNotFound
	}

	var balance int64
	for _, j := range l.journals {
		if j.TenantID != tenantID {
			continue
		}
		for _, p := range j.Postings {
			if p.AccountID != accountID {
				continue
			}
			switch acc.AccountType {
			case domain.AccountTypeAsset, domain.AccountTypeExpense:
				if p.Direction == domain.PostingDirectionDebit {
					balance += p.AmountCents
				} else {
					balance -= p.AmountCents
				}
			case domain.AccountTypeLiability, domain.AccountTypeEquity, domain.AccountTypeRevenue:
				if p.Direction == domain.PostingDirectionCredit {
					balance += p.AmountCents
				} else {
					balance -= p.AmountCents
				}
			}
		}
	}

	return balance, nil
}

// VerifyTenantChain audits the full cryptographic hash chain from genesis to head.
func (l *MemoryLedger) VerifyTenantChain(ctx context.Context, tenantID string) (bool, error) {
	l.mu.RLock()
	defer l.mu.RUnlock()

	var journals []domain.LedgerJournal
	for _, j := range l.journals {
		if j.TenantID == tenantID {
			journals = append(journals, j)
		}
	}

	if len(journals) == 0 {
		return true, nil
	}

	var expectedPrevHash string = ""
	for i, j := range journals {
		if j.PreviousHash != expectedPrevHash {
			return false, fmt.Errorf("%w: journal index %d: expected previous_hash '%s', got '%s'",
				ErrHashChainBroken, i, expectedPrevHash, j.PreviousHash)
		}

		expectedEntryHash := computeHashChain(j.PreviousHash, j.TenantID, j.ReferenceType, j.ReferenceID, j.Postings, j.PostedAt)
		if j.EntryHash != expectedEntryHash {
			return false, fmt.Errorf("%w: journal index %d: tamper detected! expected entry_hash '%s', got '%s'",
				ErrHashChainBroken, i, expectedEntryHash, j.EntryHash)
		}

		// Also check zero-sum invariant on postings
		var debits, credits int64
		for _, p := range j.Postings {
			if p.Direction == domain.PostingDirectionDebit {
				debits += p.AmountCents
			} else {
				credits += p.AmountCents
			}
		}
		if debits != credits {
			return false, fmt.Errorf("%w: journal index %d has unbalanced debits (%d) != credits (%d)",
				ErrUnbalancedJournal, i, debits, credits)
		}

		expectedPrevHash = j.EntryHash
	}

	return true, nil
}

func computeHashChain(prevHash, tenantID, refType, refID string, postings []domain.LedgerPosting, t time.Time) string {
	h := sha256.New()
	h.Write([]byte(prevHash))
	h.Write([]byte(":"))
	h.Write([]byte(tenantID))
	h.Write([]byte(":"))
	h.Write([]byte(refType))
	h.Write([]byte(":"))
	h.Write([]byte(refID))
	h.Write([]byte(":"))
	h.Write([]byte(fmt.Sprintf("%d", t.UnixNano())))

	for _, p := range postings {
		h.Write([]byte(fmt.Sprintf(":%s:%s:%d", p.AccountID, p.Direction, p.AmountCents)))
	}

	return hex.EncodeToString(h.Sum(nil))
}
