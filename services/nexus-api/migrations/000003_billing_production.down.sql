-- ============================================================
-- Migration: 000003_billing_production.down.sql
-- Description: Rollback billing production schema
-- ============================================================

DROP TRIGGER IF EXISTS trg_no_update_postings ON billing_ledger_postings;
DROP TRIGGER IF EXISTS trg_no_update_journals ON billing_ledger_journals;
DROP FUNCTION IF EXISTS prevent_ledger_modification();

DROP TABLE IF EXISTS billing_ledger_postings;
DROP TABLE IF EXISTS billing_ledger_journals;
DROP TABLE IF EXISTS billing_ledger_accounts;
DROP TABLE IF EXISTS billing_transactional_outbox;
DROP TABLE IF EXISTS billing_webhook_dlq;
DROP TABLE IF EXISTS billing_webhook_inbox;
DROP TABLE IF EXISTS billing_idempotency_keys;
DROP TABLE IF EXISTS billing_invoice_line_items;
DROP TABLE IF EXISTS billing_invoices;
DROP TABLE IF EXISTS billing_subscriptions;
DROP TABLE IF EXISTS billing_plans;
DROP TABLE IF EXISTS billing_customers;

DROP TYPE IF EXISTS posting_direction;
DROP TYPE IF EXISTS account_type;
DROP TYPE IF EXISTS idempotency_status;
DROP TYPE IF EXISTS invoice_status;
DROP TYPE IF EXISTS subscription_status;
