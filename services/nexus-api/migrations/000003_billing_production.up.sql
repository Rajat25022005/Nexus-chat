-- ============================================================
-- Migration: 000003_billing_production.up.sql
-- Description: Production Billing, Subscriptions, Idempotency,
--              Webhooks, Outbox, and Double-Entry Ledger
-- ============================================================

-- 1. Custom Types & Enumerations
DO $$ BEGIN
    CREATE TYPE subscription_status AS ENUM (
        'incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE invoice_status AS ENUM (
        'draft', 'open', 'paid', 'uncollectible', 'void'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE idempotency_status AS ENUM (
        'processing', 'completed', 'failed'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE account_type AS ENUM (
        'asset', 'liability', 'equity', 'revenue', 'expense'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE posting_direction AS ENUM (
        'debit', 'credit'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Table 1: Billing Customers
CREATE TABLE IF NOT EXISTS billing_customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
    gateway_customer_id VARCHAR(255) NOT NULL UNIQUE,
    currency VARCHAR(3) NOT NULL DEFAULT 'USD',
    email VARCHAR(255) NOT NULL,
    default_payment_method_id VARCHAR(255),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Table 2: Plans & Pricing
CREATE TABLE IF NOT EXISTS billing_plans (
    id VARCHAR(50) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    gateway_price_id VARCHAR(255),
    amount_cents BIGINT NOT NULL DEFAULT 0,
    currency VARCHAR(3) NOT NULL DEFAULT 'USD',
    billing_interval VARCHAR(20) NOT NULL DEFAULT 'month',
    seat_limit INT NOT NULL DEFAULT 5,
    included_ai_tokens BIGINT NOT NULL DEFAULT 10000,
    token_overage_rate_cents_per_1k BIGINT NOT NULL DEFAULT 2,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed Default Plans
INSERT INTO billing_plans (id, name, description, amount_cents, currency, billing_interval, seat_limit, included_ai_tokens, token_overage_rate_cents_per_1k)
VALUES
('free', 'Nexus Free Tier', 'Free plan for small teams up to 5 seats', 0, 'USD', 'month', 5, 10000, 2),
('pro', 'Nexus Pro Tier', 'Pro plan with 500k pooled AI tokens and priority support', 2000, 'USD', 'month', 100, 500000, 2),
('enterprise', 'Nexus Enterprise Tier', 'Enterprise tier with custom quotas and dedicated SLA', 10000, 'USD', 'month', 10000, 5000000, 1)
ON CONFLICT (id) DO NOTHING;

-- Table 3: Subscriptions
CREATE TABLE IF NOT EXISTS billing_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    customer_id UUID NOT NULL REFERENCES billing_customers(id) ON DELETE CASCADE,
    plan_id VARCHAR(50) NOT NULL REFERENCES billing_plans(id),
    gateway_subscription_id VARCHAR(255) UNIQUE,
    status subscription_status NOT NULL DEFAULT 'incomplete',
    current_period_start TIMESTAMPTZ NOT NULL,
    current_period_end TIMESTAMPTZ NOT NULL,
    cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
    canceled_at TIMESTAMPTZ,
    ended_at TIMESTAMPTZ,
    trial_start TIMESTAMPTZ,
    trial_end TIMESTAMPTZ,
    past_due_since TIMESTAMPTZ,
    grace_period_ends_at TIMESTAMPTZ,
    gateway_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_billing_sub_tenant ON billing_subscriptions(tenant_id);
CREATE INDEX IF NOT EXISTS idx_billing_sub_status ON billing_subscriptions(status);
CREATE INDEX IF NOT EXISTS idx_billing_sub_grace ON billing_subscriptions(status, grace_period_ends_at) WHERE status = 'past_due';

-- Table 4: Invoices
CREATE TABLE IF NOT EXISTS billing_invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    customer_id UUID NOT NULL REFERENCES billing_customers(id),
    subscription_id UUID REFERENCES billing_subscriptions(id) ON DELETE SET NULL,
    gateway_invoice_id VARCHAR(255) UNIQUE,
    status invoice_status NOT NULL DEFAULT 'draft',
    amount_due_cents BIGINT NOT NULL,
    amount_paid_cents BIGINT NOT NULL DEFAULT 0,
    currency VARCHAR(3) NOT NULL DEFAULT 'USD',
    hosted_invoice_url TEXT,
    pdf_url TEXT,
    period_start TIMESTAMPTZ NOT NULL,
    period_end TIMESTAMPTZ NOT NULL,
    paid_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_billing_inv_tenant ON billing_invoices(tenant_id);

-- Table 5: Invoice Line Items
CREATE TABLE IF NOT EXISTS billing_invoice_line_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id UUID NOT NULL REFERENCES billing_invoices(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    amount_cents BIGINT NOT NULL,
    quantity INT NOT NULL DEFAULT 1,
    unit_amount_cents BIGINT NOT NULL,
    currency VARCHAR(3) NOT NULL DEFAULT 'USD',
    proration BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_billing_inv_items ON billing_invoice_line_items(invoice_id);

-- Table 6: Idempotency Keys
CREATE TABLE IF NOT EXISTS billing_idempotency_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    idempotency_key VARCHAR(255) NOT NULL,
    request_path VARCHAR(255) NOT NULL,
    request_method VARCHAR(10) NOT NULL,
    request_hash VARCHAR(64) NOT NULL,
    status idempotency_status NOT NULL DEFAULT 'processing',
    response_code INT,
    response_body JSONB,
    locked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT uq_tenant_idempotency UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_billing_idem_expiry ON billing_idempotency_keys(expires_at);
CREATE INDEX IF NOT EXISTS idx_billing_idem_lease ON billing_idempotency_keys(tenant_id, idempotency_key, status, locked_at);

-- Table 7: Webhook Ingestion Inbox
CREATE TABLE IF NOT EXISTS billing_webhook_inbox (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    gateway VARCHAR(50) NOT NULL DEFAULT 'stripe',
    gateway_event_id VARCHAR(255) NOT NULL UNIQUE,
    event_type VARCHAR(255) NOT NULL,
    payload JSONB NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'pending',
    retry_count INT NOT NULL DEFAULT 0,
    last_error TEXT,
    next_retry_at TIMESTAMPTZ,
    processed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webhook_inbox_pending ON billing_webhook_inbox(status, next_retry_at) WHERE status = 'pending';

-- Table 8: Webhook Dead Letter Queue (DLQ)
CREATE TABLE IF NOT EXISTS billing_webhook_dlq (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    inbox_id UUID REFERENCES billing_webhook_inbox(id) ON DELETE SET NULL,
    gateway_event_id VARCHAR(255) NOT NULL,
    event_type VARCHAR(255) NOT NULL,
    payload JSONB NOT NULL,
    final_error TEXT NOT NULL,
    stack_trace TEXT,
    failed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ,
    resolved_by VARCHAR(255)
);

-- Table 9: Transactional Outbox
CREATE TABLE IF NOT EXISTS billing_transactional_outbox (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    aggregate_type VARCHAR(100) NOT NULL,
    aggregate_id VARCHAR(255) NOT NULL,
    event_type VARCHAR(100) NOT NULL,
    payload JSONB NOT NULL,
    published_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_billing_outbox_unpub ON billing_transactional_outbox(created_at) WHERE published_at IS NULL;

-- 10. Double-Entry Accounting Ledger Tables
CREATE TABLE IF NOT EXISTS billing_ledger_accounts (
    id VARCHAR(50) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    account_type account_type NOT NULL,
    currency VARCHAR(3) NOT NULL DEFAULT 'USD',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS billing_ledger_journals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id),
    reference_type VARCHAR(50) NOT NULL,
    reference_id VARCHAR(255) NOT NULL,
    description TEXT NOT NULL,
    previous_hash VARCHAR(64) NOT NULL DEFAULT '',
    entry_hash VARCHAR(64) NOT NULL,
    posted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_journals_ref ON billing_ledger_journals(reference_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_journals_tenant_posted ON billing_ledger_journals(tenant_id, posted_at DESC);

CREATE TABLE IF NOT EXISTS billing_ledger_postings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    journal_id UUID NOT NULL REFERENCES billing_ledger_journals(id) ON DELETE CASCADE,
    account_id VARCHAR(50) NOT NULL REFERENCES billing_ledger_accounts(id),
    direction posting_direction NOT NULL,
    amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
    currency VARCHAR(3) NOT NULL DEFAULT 'USD',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_postings_journal ON billing_ledger_postings(journal_id);
CREATE INDEX IF NOT EXISTS idx_postings_account ON billing_ledger_postings(account_id);

-- Seed Initial Chart of Accounts
INSERT INTO billing_ledger_accounts (id, name, account_type, currency) VALUES
('1000', 'Stripe Clearing Asset', 'asset', 'USD'),
('1100', 'Accounts Receivable', 'asset', 'USD'),
('2000', 'Customer Prepayments', 'liability', 'USD'),
('2100', 'Deferred Revenue', 'liability', 'USD'),
('4000', 'Subscription Revenue', 'revenue', 'USD'),
('4100', 'Metered Token Revenue', 'revenue', 'USD'),
('5000', 'Stripe Processing Fees', 'expense', 'USD'),
('5100', 'Refunds and Disputes', 'expense', 'USD')
ON CONFLICT (id) DO NOTHING;

-- Database-Level Immutability Enforcement for Financial Ledger (SOC 2 / GAAP Compliance)
CREATE OR REPLACE FUNCTION prevent_ledger_modification() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'Financial ledger records are strictly immutable. Post contra-reversal journals instead of updating/deleting.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_no_update_journals ON billing_ledger_journals;
CREATE TRIGGER trg_no_update_journals BEFORE UPDATE OR DELETE ON billing_ledger_journals
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_modification();

DROP TRIGGER IF EXISTS trg_no_update_postings ON billing_ledger_postings;
CREATE TRIGGER trg_no_update_postings BEFORE UPDATE OR DELETE ON billing_ledger_postings
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_modification();
