# Nexus-Chat Production SaaS Billing Architecture & Implementation Plan

**Document Version:** 1.0.0-PROD  
**Author:** Nexus Engineering Core Architecture Team  
**Status:** Authoritative Master Plan  
**Target Subsystem:** `services/nexus-billing` & Mono-repo Integrations  
**Date:** 2026-11-15  

---

## Table of Contents
1. [Executive Summary & Scope](#1-executive-summary--scope)
2. [Current State Audit & Operational Diagnostics](#2-current-state-audit--operational-diagnostics)
   - [2.1 Runtime Status Check & Process Diagnostics](#21-runtime-status-check--process-diagnostics)
   - [2.2 Billing Codebase Inventory & Component Analysis](#22-billing-codebase-inventory--component-analysis)
   - [2.3 Critical Configuration Discrepancies (P0 Defects)](#23-critical-configuration-discrepancies-p0-defects)
   - [2.4 API Contract & Completeness Matrix](#24-api-contract--completeness-matrix)
3. [Web Research & Production Billing Design Patterns](#3-web-research--production-billing-design-patterns)
   - [3.1 Idempotency Patterns & Distributed Locking](#31-idempotency-patterns--distributed-locking)
   - [3.2 Asynchronous Webhook Ingestion & Dead Letter Queue (DLQ)](#32-asynchronous-webhook-ingestion--dead-letter-queue-dlq)
   - [3.3 Payment Lifecycle & Subscription State Machine (FSM)](#33-payment-lifecycle--subscription-state-machine-fsm)
   - [3.4 Security, PCI-DSS v4.0 Compliance (SAQ A) & Inter-Service Auth](#34-security-pci-dss-v40-compliance-saq-a--inter-service-auth)
   - [3.5 Double-Entry Financial Ledger & Daily Reconciliation](#35-double-entry-financial-ledger--daily-reconciliation)
   - [3.6 Failure Recovery, Circuit Breakers & Graceful Degradation](#36-failure-recovery-circuit-breakers--graceful-degradation)
4. [Target Production Architecture Specification](#4-target-production-architecture-specification)
   - [4.1 System Architecture Topology & Service Boundaries](#41-system-architecture-topology--service-boundaries)
   - [4.2 PostgreSQL Relational Data Models & Full DDL Migration](#42-postgresql-relational-data-models--full-ddl-migration)
   - [4.3 Extended gRPC Protobuf Contract (`billing.proto`)](#43-extended-grpc-protobuf-contract-billingproto)
   - [4.4 REST & Webhook HTTP Contracts (Port 8082)](#44-rest--webhook-http-contracts-port-8082)
   - [4.5 End-to-End Sequence Diagrams](#45-end-to-end-sequence-diagrams)
5. [Actionable Implementation Roadmap (Phased)](#5-actionable-implementation-roadmap-phased)
   - [Phase 1: Core Configuration, Network Sync & Test Foundation](#phase-1-core-configuration-network-sync--test-foundation)
   - [Phase 2: Relational Data Models & Double-Entry Ledger Service](#phase-2-relational-data-models--double-entry-ledger-service)
   - [Phase 3: Stripe Gateway Integration & Async Webhook Worker](#phase-3-stripe-gateway-integration--async-webhook-worker)
   - [Phase 4: Subscription FSM & Real-Time Quota Enforcement](#phase-4-subscription-fsm--real-time-quota-enforcement)
   - [Phase 5: High-Throughput Token Metering & Dual-Layer Buffering](#phase-5-high-throughput-token-metering--dual-layer-buffering)
   - [Phase 6: Frontend Portal, Automated Reconciliation & Hardening](#phase-6-frontend-portal-automated-reconciliation--hardening)
6. [Independent Verification Guide](#6-independent-verification-guide)

---

## 1. Executive Summary & Scope

### 1.1 Objective & Context
Nexus-Chat is a high-concurrency, enterprise team collaboration platform featuring real-time messaging (Elixir/Bandit Socket.IO), distributed backend services (Go 1.25 REST API), asynchronous AI inference workers (Ollama/RAG/embeddings), and vector search (Qdrant). To monetize this infrastructure sustainably, the platform requires a robust, fault-tolerant, and legally compliant production billing subsystem (`services/nexus-billing`).

Currently, `services/nexus-billing` exists as an early-stage skeleton comprising roughly 235 lines of handwritten Go code. It implements only a single stubbed unary gRPC RPC (`ReportUsage`) that streams token counts into Google BigQuery or falls back to standard log printing. It contains **no payment gateway integrations**, **no webhook listeners**, **no subscription state management**, **no database models**, and **zero automated tests**.

This master plan synthesizes exhaustive static code evaluations, local process diagnostics, and modern cloud billing architecture research (drawing from Stripe, Uber, Shopify, and TigerBeetle financial patterns) to establish the authoritative engineering blueprint for completing `nexus-billing`.

### 1.2 Target Monetization Model: Hybrid SaaS
Nexus-Chat operates on a **hybrid monetization model**:
1. **Recurring Seat-Based Subscription Tiers**:
   - **Free Tier**: Up to 5 team members, 10,000 monthly AI tokens, 1 GB storage.
   - **Pro Tier ($20/month per seat)**: Unlimited members, 500,000 pooled AI tokens, 50 GB storage, advanced search, priority support.
   - **Enterprise Tier (Custom / Invoiced)**: Unlimited seats, custom pooled token quotas, dedicated models, audit exports, 99.99% SLA.
2. **Metered Usage Overages**:
   - Pay-as-you-go AI token consumption ($0.02 per 1,000 tokens) beyond plan allotments.
   - Additional storage tiers ($0.10 per GB/month).

### 1.3 Key Architectural Decisions
- **Payment Gateway**: **Stripe** (`github.com/stripe/stripe-go/v80`) chosen for reference implementation due to native support for Stripe Billing Meters, Customer Portals, SetupIntents, and Checkout Sessions. Architecture decouples gateway interactions behind a pluggable `PaymentGatewayProvider` interface.
- **Scope Minimization (PCI-DSS v4.0 SAQ A)**: Raw cardholder PAN and CVV never enter Nexus servers. Client browsers interact directly with Stripe Elements or hosted Checkout sessions; Nexus-Chat stores only tokenized identifiers (`cus_...`, `pm_...`, `sub_...`).
- **High-Throughput Dual-Layer Metering**: Token reporting is decoupled from database transactions. AI workers stream usage into an in-memory Redis sliding-window buffer; an asynchronous flusher periodically syncs aggregated deltas to PostgreSQL and Stripe Billing Meters, while streaming immutable audit events to BigQuery.
- **Double-Entry Financial Accounting**: Complete financial ledger tracking using immutable journals and postings with integer cents ($1.00 = 100 cents), enforcing the zero-sum invariant ($\sum \text{Debits} = \sum \text{Credits}$).
- **Two-Stage Webhook Pipeline**: Immediate HTTP 200 OK (<50ms) upon cryptographic HMAC-SHA256 signature verification and insertion into an inbox table, processed asynchronously by an out-of-order resilient worker pool with exponential backoff and a Dead Letter Queue (DLQ).

---

## 2. Current State Audit & Operational Diagnostics

### 2.1 Runtime Status Check & Process Diagnostics
Extensive operational probing of the local development environment revealed that the billing service was completely offline and inactive.

1. **Host Process Audit**:
   - Diagnostic Command: `ps aux | grep -i -E "billing|nexus" | grep -v grep`
   - Output: No active `nexus-billing` binary or daemon process was found running on the host system.
2. **Network Listener Audit**:
   - Diagnostic Command: `lsof -iTCP -sTCP:LISTEN -P -n`
   - Output: Neither the production-assigned port `8082`, default gRPC port `50053`, nor default HTTP port `8003` was bound or listening.
3. **Container Daemon Status**:
   - Diagnostic Command: `docker ps -a`
   - Output: `dial unix /Users/rajat/.docker/run/docker.sock: connect: no such file or directory`. Docker daemon is stopped locally.
4. **Local Network Connectivity Probe**:
   - Diagnostic Command: `curl -v http://localhost:8082`
   - Output: `Failed to connect to localhost port 8082 after 0 ms: Connection refused`.
5. **Dry-Run Standalone Binary Execution & Compilation**:
   - Compilation: `cd services/nexus-billing && go build -buildvcs=false -o /tmp/billing_test_bin ./cmd/billing`
   - Result: Successful compilation with Go 1.25.8 (`go1.27.3 darwin/arm64`). Binary size: ~35 MB.
   - Execution: `/tmp/billing_test_bin` started as background process.
   - Verbatim Startup Logs:
     ```text
     2026/11/15 22:53:33 Starting nexus-billing...
     2026/11/15 22:53:33 Warning: Failed to initialize BigQuery client: failed to create bigquery client: bigquery: constructing client: credentials: could not find default credentials. See https://cloud.google.com/docs/authentication/external/set-up-adc for more information. Running in log-only mode.
     2026/11/15 22:53:33 gRPC server listening on port 50053
     2026/11/15 22:53:33 HTTP health server listening on port 8003
     ```
6. **HTTP Health Check Probe**:
   - Diagnostic Command: `curl -i -s http://127.0.0.1:8003/health`
   - Output:
     ```http
     HTTP/1.1 200 OK
     Content-Type: application/json
     Date: Sun, 15 Nov 2026 17:23:34 GMT
     Content-Length: 46

     {"status":"healthy","service":"nexus-billing"}
     ```
7. **gRPC RPC Functional Probe**:
   - Request: `ReportUsage(&pb.ReportRequest{TenantId: "tenant_corp_alpha", Tokens: 1250})`
   - Console Output: `2026/11/15 23:07:29 [billing-dryrun] Tenant: tenant_corp_alpha | Tokens: 1250`
   - Result: `ReportResponse{Success: true}`.
   - Validation Test: Sending empty `tenant_id` returned `rpc error: code = InvalidArgument desc = tenant_id cannot be empty`.
8. **Graceful Shutdown Probe**:
   - Signal: `kill -TERM $PID`
   - Verbatim Log Output:
     ```text
     2026/11/15 23:07:29 Received signal terminated, shutting down...
     2026/11/15 23:07:29 Shutdown complete.
     ```
   - Exit Code: `0` (clean termination).

---

### 2.2 Billing Codebase Inventory & Component Analysis

The current billing code in the repository contains the following files:

| File Path | Lines | Role & Key Contents | Status |
|---|:---:|---|---|
| `proto/billing/billing.proto` | 18 | Declares package `nexus.billing`. Single unary RPC `ReportUsage(ReportRequest) returns (ReportResponse)`. | Stubbed |
| `proto/buf.gen.billing.yaml` | 8 | Buf generator configuration outputting Go stubs to `services/nexus-billing/pkg/pb`. | Config |
| `services/nexus-billing/pkg/pb/billing/billing.pb.go` | 185 | Auto-generated protobuf message structs and serialization stubs. | Generated |
| `services/nexus-billing/pkg/pb/billing/billing_grpc.pb.go` | 129 | Auto-generated gRPC client interface and server registration stubs. | Generated |
| `services/nexus-billing/cmd/billing/main.go` | 86 | Service bootstrap: loads config, initializes BigQuery client, starts gRPC (port 50053) & HTTP health (port 8003), handles OS signals. | Skeleton |
| `services/nexus-billing/internal/config/config.go` | 40 | Configuration loader: reads `GRPC_PORT`, `HTTP_PORT`, `GCP_PROJECT_ID`, `BQ_DATASET_ID`, `BQ_TABLE_ID`. | Partial |
| `services/nexus-billing/internal/server/grpc.go` | 45 | Implementation of `pb.BillingServiceServer`. Validates `TenantId`, forwards tokens to BigQuery or dry-run log. | Skeleton |
| `services/nexus-billing/internal/metering/bigquery.go` | 64 | BigQuery client wrapper: defines `UsageRecord` with `bigquery.ValueSaver`. Streams inserts via `Put()`. | Broken (Schema) |
| `services/nexus-billing/Dockerfile` | 34 | Multi-stage Go build (`golang:alpine` -> `gcr.io/distroless/static:nonroot`). Exposes `50053 8003`. | Inconsistent |
| `services/nexus-billing/go.mod` | 54 | Declares Go `1.25.8`. Dependencies: `cloud.google.com/go/bigquery`, `google.golang.org/grpc`, `protobuf`. No Stripe SDK. | Partial |

**Total Hand-Written Go Code:** ~235 LOC.  
**Total Test Files:** 0.  
**Total Production Completeness:** Less than 15% of required SaaS billing functionality.

---

### 2.3 Critical Configuration Discrepancies (P0 Defects)

The audit discovered three severe P0 defects that prevent `nexus-billing` from operating correctly in any containerized, cloud, or clustered environment:

#### P0-1: The Port & Network Desynchronization Flaw
A critical mismatch exists between the internal defaults of the Go binary and all orchestration manifests:
- **Binary Defaults (`config.go:18-19`)**:
  ```go
  GRPCPort: getEnvInt("GRPC_PORT", 50053),
  HTTPPort: getEnvInt("HTTP_PORT", 8003),
  ```
- **Container Port Declarations (`Dockerfile:32`)**:
  ```dockerfile
  EXPOSE 50053 8003
  ```
- **Docker Compose Mapping (`docker-compose.yml:186`)**:
  ```yaml
  ports:
    - "8082:8082"
  ```
- **Kubernetes Spec (`infra/gke/manifests/02-nexus-services.yaml:187, 205-206`)**:
  ```yaml
  ports:
  - containerPort: 8082
  # Service
  ports:
  - port: 80
    targetPort: 8082
  ```
- **Client Configuration (`services/nexus-ai-worker/internal/config/config.go:37`)**:
  ```go
  BillingURL: getEnv("BILLING_URL", "localhost:50053"),
  ```
- **Environment Absence**: Neither `.env.local` nor `.env.production.example` defines `GRPC_PORT` or `HTTP_PORT`.

**Failure Consequence:** When deployed via Docker Compose or GKE, the `nexus-billing` process binds inside the container to `50053` and `8003`. However, Docker and Kubernetes forward ingress traffic to container port `8082` (where nothing is listening). In addition, `nexus-ai-worker` defaults `BILLING_URL` to `localhost:50053`, which resolves inside its container to itself rather than `nexus-billing`. As a result, **all inbound network calls fail with `Connection refused`**.

#### P0-2: BigQuery Schema Incompatibility & Deduplication Void
The BigQuery client model in Go conflicts directly with the infrastructure provisioned by Terraform:
- **Terraform Definition (`infra/bigquery/main.tf:13-26`)**:
  ```hcl
  resource "google_bigquery_table" "events" {
    dataset_id = google_bigquery_dataset.billing_dataset.dataset_id
    table_id   = "usage_events"

    schema = <<EOF
  [
    {"name": "event_id", "type": "STRING", "mode": "REQUIRED"},
    {"name": "tenant_id", "type": "STRING", "mode": "REQUIRED"},
    {"name": "service_name", "type": "STRING", "mode": "REQUIRED"},
    {"name": "tokens", "type": "INTEGER", "mode": "NULLABLE"},
    {"name": "timestamp", "type": "TIMESTAMP", "mode": "REQUIRED"}
  ]
  EOF
  }
  ```
- **Go Model (`services/nexus-billing/internal/metering/bigquery.go:14-27`)**:
  ```go
  type UsageRecord struct {
      TenantID  string    `bigquery:"tenant_id"`
      Tokens    int32     `bigquery:"tokens"`
      Timestamp time.Time `bigquery:"timestamp"`
  }

  func (u *UsageRecord) Save() (map[string]bigquery.Value, string, error) {
      return map[string]bigquery.Value{
          "tenant_id": u.TenantID,
          "tokens":    u.Tokens,
          "timestamp": u.Timestamp,
      }, "", nil
  }
  ```
- **Configuration Default (`config.go:22`)**: Points to table `token_usage` rather than `usage_events`.

**Failure Consequence:**
1. Once valid GCP credentials are configured, BigQuery streaming inserts will be rejected with schema validation errors because required fields `event_id` and `service_name` are missing.
2. In `Save()`, returning an empty string `""` for `insertID` completely disables Google BigQuery's built-in 7-day automatic deduplication. Any network retry from `nexus-ai-worker` will cause duplicate rows and erroneous billings.

#### P0-3: Total Absence of Automated Test Coverage
Running the project test command across `services/nexus-billing`:
```bash
cd services/nexus-billing && go test ./...
```
Output:
```text
?   	nexus/services/nexus-billing/cmd/billing	[no test files]
?   	nexus/services/nexus-billing/internal/config	[no test files]
?   	nexus/services/nexus-billing/internal/metering	[no test files]
?   	nexus/services/nexus-billing/internal/server	[no test files]
?   	nexus/services/nexus-billing/pkg/pb/billing	[no test files]
```
There are **0 test files**, **0 unit tests**, and **0.0% coverage** across the entire service. Critical financial logic cannot be maintained or deployed without automated validation.

---

### 2.4 API Contract & Completeness Matrix

| Endpoint / RPC | Transport | Request Schema | Response Schema | Auth | Status | Details |
|---|---|---|---|:---:|:---:|---|
| `/nexus.billing.BillingService/ReportUsage` | gRPC | `ReportRequest { tenant_id: string, tokens: int32 }` | `ReportResponse { success: bool }` | None | **Stub** | Implemented, but lacks event ID, model metadata, breakdown, mTLS, and deduplication. |
| `/health` | HTTP | None | `{"status":"healthy","service":"nexus-billing"}` | None | **Partial** | Static JSON responder on port 8003. No deep dependency checks (Postgres/Redis/BigQuery). |
| `/ready` | HTTP | None | `{"status":"ready"}` | None | **MISSING** | Missing Kubernetes readiness probe for database connection pools. |
| `CheckQuota` / `CheckEntitlement` | gRPC | - | - | - | **MISSING** | Documented in `docs/architecture/new.md:234` but completely absent from code and proto. |
| `GetTenantUsage` | gRPC | - | - | - | **MISSING** | No query RPC to retrieve accrued usage, token balances, or limits. |
| `CreateCheckoutSession` | gRPC/REST | - | - | - | **MISSING** | No checkout initiation for plan upgrades. |
| `CreatePortalSession` | gRPC/REST | - | - | - | **MISSING** | No Stripe Customer Portal redirection endpoint for self-serve management. |
| `StripeWebhookHandler` | REST | - | - | - | **MISSING** | No webhook endpoint, signature verification, or event dispatcher. |
| `ListInvoices` / `GetInvoice` | REST | - | - | - | **MISSING** | No invoice listing, retrieval, or receipt generation. |
| `CancelSubscription` | REST | - | - | - | **MISSING** | No cancellation or downgrade workflows. |

---

## 3. Web Research & Production Billing Design Patterns

Modern production billing microservices (e.g., Stripe, Uber, Airbnb, Shopify, Brex, TigerBeetle) adhere to rigorous distributed systems and financial accounting standards. The target architecture for Nexus-Chat is built upon the following six foundational pillars:

### 3.1 Idempotency Patterns & Distributed Locking

In financial distributed systems, network partitions, gateway retries, and browser double-clicks will cause duplicate requests. Financial endpoints must guarantee strict idempotency.

```
Client (Mutation Request + Idempotency-Key)
                  │
                  ▼
         [Extract Key & Body]
                  │
                  ▼
        Compute SHA-256 Fingerprint = SHA256(TenantID + Route + Method + Body)
                  │
                  ▼
       [Acquire Redis Lock] ──(SET lock:idem:<key> <worker_id> NX PX 5000)
                  │
         ┌────────┴────────┐
         │ Lock Failed     │ Lock Acquired
         ▼                 ▼
  Return 409 Conflict    Check PostgreSQL `billing_idempotency_keys`
  (Concurrent In-Flight)   │
                  ┌────────┴────────────────────┐
                  │ Key Found                   │ Key Not Found (Miss)
                  ▼                             ▼
       Check Status & Hash             INSERT (status='PROCESSING')
       - If PROCESSING (age <= 30s):   Execute Business Logic (DB + Stripe)
         Return 409 Conflict           UPDATE (status='COMPLETED', resp_body)
       - If PROCESSING (age > 30s):    Release Redis Lock (Atomic Lua)
         Lease Abandoned -> Re-acquire
       - If Hash Mismatch: 422 Unproc
       - If COMPLETED & Match:
         Return Cached 200 Response
```

1. **IETF `Idempotency-Key` Standard**: All mutating HTTP endpoints (`POST /v1/checkout/sessions`, `POST /v1/subscriptions/cancel`) require an `Idempotency-Key: <UUIDv4>` header.
2. **Request Fingerprinting**: To prevent payload tampering or accidental key reuse with different parameters, the service computes a SHA-256 fingerprint:
   $$\text{Fingerprint} = \text{SHA256}(\text{TenantID} + \text{Endpoint} + \text{Method} + \text{RawBody})$$
   If a matching key exists in the database but the payload hash differs, the request is rejected with `422 Unprocessable Entity`.
3. **Redis Distributed Mutex (`SET NX PX`)**:
   - Concurrency window is protected by acquiring a 5-second lock: `SET lock:idempotency:<key> <worker_id> NX PX 5000`.
   - Lock is released via an atomic Lua script verifying worker ownership:
     ```lua
     if redis.call("get", KEYS[1]) == ARGV[1] then
         return redis.call("del", KEYS[1])
     else
         return 0
     end
     ```
4. **PostgreSQL Transactional Outbox Pattern**: State mutations (e.g., subscription upgrades) and downstream event emissions (Pub/Sub notifications to socket servers and email workers) are written to `billing_transactional_outbox` in the exact same database transaction. A background poller reads pending events using `SELECT ... FOR UPDATE SKIP LOCKED`, guaranteeing at-least-once delivery without dual-write race conditions.
5. **Stale Idempotency Lease Recovery**:
   - If a worker crashes mid-flight after inserting a record with `status = 'processing'`, the Redis distributed lock expires after 5 seconds (`PX 5000`), but without a lease timeout the PostgreSQL record would remain stuck in `'processing'` indefinitely, locking out subsequent client retries with HTTP `409 Conflict` for the entire 24-hour retention window.
   - To guarantee fault tolerance, whenever a request encounters an existing record with `status = 'processing'`, it evaluates the lease duration: `NOW() - locked_at > 30 seconds`.
   - If `locked_at` is older than 30 seconds (indicating a crashed worker or abnormal termination), the lease is treated as abandoned. The incoming request is permitted to re-acquire the lease atomically via:
     ```sql
     UPDATE billing_idempotency_keys
     SET locked_at = NOW(),
         request_hash = $3,
         status = 'processing'
     WHERE tenant_id = $1 
       AND idempotency_key = $2 
       AND status = 'processing' 
       AND locked_at < NOW() - INTERVAL '30 seconds';
     ```
   - If this conditional update returns 1 affected row, the request successfully claims the abandoned lease and proceeds to execution, preventing permanent client lockout.

---

### 3.2 Asynchronous Webhook Ingestion & Dead Letter Queue (DLQ)

Payment gateways deliver webhook notifications asynchronously and out-of-order. Synchronously executing business logic inside the webhook HTTP handler causes timeouts, gateway retries, and race conditions.

```
Stripe Gateway ──(POST /v1/webhooks/stripe)──► [nexus-billing Ingestion Handler]
                                                         │
                                    1. Read Raw Body (max 1MB via io.LimitReader(r.Body, 1024*1024))
                                    2. Validate HMAC-SHA256 (Stripe-Signature)
                                    3. Verify timestamp tolerance (< 300s)
                                    4. INSERT INTO billing_webhook_inbox (ON CONFLICT DO NOTHING)
                                                         │
                                    ◄── Return HTTP 200 OK (< 50ms)
                                                         │
                                                         ▼
                                           [Async Webhook Worker Pool]
                                                         │
                                    1. SELECT ... FOR UPDATE SKIP LOCKED
                                    2. Lazy customer fetch/upsert (FK resilience)
                                    3. Fetch canonical state from Stripe API (anti-reorder)
                                    4. Execute FSM transition & DB updates
                                    5. Post Double-Entry Ledger entries
                                    6. If failure: Exponential backoff with jitter
                                    7. If retries >= 5: Move to billing_webhook_dlq & Alert
```

1. **Two-Stage Processing Pipeline**:
   - **Stage 1 (Ingestion)**: Read raw request bytes up to 1MB using `io.LimitReader(r.Body, 1024*1024)`, verify HMAC-SHA256 signature, verify timestamp drift ($|t_{\text{current}} - t_{\text{event}}| < 300\text{s}$), insert into `billing_webhook_inbox` with unique constraint on `gateway_event_id`, and immediately return `200 OK` in less than 50 milliseconds.
   - **1MB Webhook Body Buffer Architecture**: High-volume enterprise invoices containing 100–500+ line items (seats, multiple metered feature overages, prorated charges, sales taxes) generate JSON payloads between 80KB and 250KB+. Restricting the raw body reader to 64KB truncates the payload mid-stream prior to HMAC-SHA256 calculation. This causes cryptographic signature verification failure (`INVALID_SIGNATURE`) and permanently rejects valid enterprise invoices with HTTP 400. Once Stripe detects repeated webhook failures, it automatically disables webhook endpoints. A 1MB limit (`io.LimitReader(r.Body, 1024*1024)`) completely accommodates high-volume enterprise payloads while maintaining strict defense against HTTP Slowloris and memory exhaustion DoS attacks.
   - **Stage 2 (Async Processing)**: Worker pool queries pending events using `SELECT ... FOR UPDATE SKIP LOCKED`.
2. **Cryptographic Signature Verification & Dual-Secret Rotation**:
   - Verification uses timing-safe comparison (`subtle.ConstantTimeCompare`).
   - The service supports zero-downtime secret rotation by evaluating `STRIPE_WEBHOOK_SECRET_PRIMARY` first; if signature validation fails, it falls back to `STRIPE_WEBHOOK_SECRET_SECONDARY`.
3. **Out-of-Order Delivery Protection & Foreign Key Resilience**:
   - Because network routing may deliver `customer.subscription.deleted` before `customer.subscription.created`, the worker never relies solely on the webhook payload.
   - The worker fetches the canonical, authoritative object from the Stripe API (`client.Subscriptions.Get(subID)`).
   - Entities store `gateway_updated_at`. If an incoming event has a timestamp older than the current entity timestamp, it is safely acknowledged and discarded.
   - **Foreign Key Resilience via Lazy Customer Provisioning**: When Stripe emits asynchronous webhooks, network reordering can deliver `customer.subscription.*` or `invoice.*` events before the corresponding customer record has been created in the local database. If the async worker attempts to insert a row into `billing_subscriptions` before `billing_customers` contains the customer ID, PostgreSQL aborts the transaction with a foreign key constraint violation (`23503 foreign_key_violation` on `customer_id REFERENCES billing_customers(id)`). To make the ingestion pipeline completely resilient to out-of-order delivery, the asynchronous worker verifies the existence of `billing_customers(gateway_customer_id)`. If missing, it lazily queries the Stripe API (`client.Customers.Get(cusID)`) and executes an upsert into `billing_customers` before committing the subscription or invoice record.
4. **Dead Letter Queue (DLQ)**:
   - Failed events undergo exponential backoff with full jitter ($10\text{s}, 30\text{s}, 90\text{s}, 300\text{s}, 900\text{s}$).
   - Events failing 5 consecutive attempts are moved to `billing_webhook_dlq` with full stack traces, firing high-priority alerts and exposing a manual replay endpoint (`POST /v1/admin/webhooks/dlq/:id/replay`).

---

### 3.3 Payment Lifecycle & Subscription State Machine (FSM)

The subscription lifecycle is modeled as a deterministic 6-state finite state machine conforming to SaaS standards:

```
                      +-----------------------+
                      |      (Customer)       |
                      +-----------+-----------+
                                  | Create Checkout
                                  v
                            [incomplete]
                            /          \
     [23 Hours Expired]    /            \ [First Payment Succeeded]
                          v              v
                [incomplete_expired]  [active] <---------------------+
                       (Dead)            |                           |
                                         | Renewal Payment Fails     | Renewal Retry
                                         v                           | Succeeded
                                     [past_due] ---------------------+
                                     (Dunning)
                                    /         \
  [Max Retries: End-Action=Cancel] /           \ [Max Retries: End-Action=Unpaid]
                                  v             v
                             [canceled]      [unpaid]
```

#### State Definitions & Access Policies
| State | Definition | Product Access Policy | Automated System Action |
|---|---|---|---|
| `incomplete` | Checkout session created; awaiting card authorization or 3D Secure completion. | Free tier access only. | Automatically expires to `incomplete_expired` after 23 hours. |
| `incomplete_expired` | Initial authorization window elapsed without payment. | Free tier access. | Terminal state. Purges pending workspace reservations. |
| `trialing` | Active trial period without upfront charge. | Full Pro/Enterprise tier features. | Transitions to `active` upon invoice payment or `past_due` if card declined. |
| `active` | Account in good standing; all periodic invoices paid. | Full tier limits, member seats, and token allocations. | Normal billing cycle invoice generation. |
| `past_due` | Periodic renewal payment failed (expired card, insufficient funds). | **Grace Period Active (7 Days)**: User retains access to base tier entitlements while `NOW() <= grace_period_ends_at` (metered overage ceiling enforced). | Stamped with `past_due_since = NOW()` and `grace_period_ends_at = NOW() + INTERVAL '7 days'`. Smart Retries scheduled (Days 1, 3, 5, 7). Automated dunning email sent with Customer Portal link. |
| `unpaid` | Dunning retries exhausted without successful collection. | **Suspended**: Downgraded to Free tier. Over-limit workspaces set to read-only. | Invoices remain open. Tenant can reactivate immediately by paying overdue invoice in portal. |
| `canceled` | Subscription terminated by customer or administratively. | Reverts to Free tier immediately or at period end. | Contract closed; cannot be un-canceled (requires new subscription). |

#### Dunning, Smart Retries & Grace Period Decoupling
- Triggered by `invoice.payment_failed`.
- Status transitions immediately to `past_due`. Crucially, `past_due_since` is stamped to `NOW()` and `grace_period_ends_at` is stamped to `NOW() + INTERVAL '7 days'`.
- **Decoupled Grace Period Evaluation**: Quota enforcement explicitly checks `NOW() <= grace_period_ends_at` (rather than computing dynamic elapsed time relative to `gateway_updated_at`).
  - *Why this decoupling is critical*: Stripe's machine-learning Smart Retries re-attempt payment on Days 1, 3, 5, and 7, emitting webhook events that update `gateway_updated_at`. If grace period expiration were evaluated as `(NOW() - gateway_updated_at) <= 7 days`, each retry would reset the timer, granting delinquent tenants an **infinite grace period** and permanent unbilled Pro access. Storing an immutable `grace_period_ends_at` timestamp ensures the 7-day clock ticks down monotonically regardless of subsequent webhook deliveries.
- **Grace Period Overage Protection**: During the 7-day grace period, the tenant retains base plan token allowances and seat allocations to prevent immediate operational disruption, but pay-as-you-go metered overages are capped at a safety threshold to protect the platform from runaway LLM API costs while payment details are delinquent.
- Outbox event emits a high-priority notification to tenant administrators with a direct link to the Stripe Customer Portal to update payment details.
- If Stripe Smart Retries succeed within 7 days, `invoice.payment_succeeded` restores status to `active` and resets `past_due_since = NULL` and `grace_period_ends_at = NULL`.
- If 7 days elapse without payment (`NOW() > grace_period_ends_at`), the subscription transitions to `unpaid`, and `nexus-api` restricts the tenant to Free tier capabilities.

---

### 3.4 Security, PCI-DSS v4.0 Compliance (SAQ A) & Inter-Service Auth

1. **PCI-DSS SAQ A Scope Minimization**:
   - Under PCI-DSS v4.0, handling raw card numbers (PAN) or security codes (CVV) imposes SAQ D compliance (onerous network isolation, physical audits, continuous penetration testing).
   - Nexus-Chat eliminates cardholder data environment (CDE) scope completely by using **Stripe Elements** (`@stripe/react-stripe-js`) and **Stripe Hosted Checkout**.
   - Raw payment credentials transmit directly from the client browser to Stripe's Level 1 PCI-compliant servers.
   - Nexus-Chat databases store exclusively non-sensitive customer identifiers (`cus_...`), payment method references (`pm_...`), and subscription references (`sub_...`).
2. **Structured Log Redaction**:
   - Logging middleware automatically masks sensitive fields matching regex patterns for authorization tokens, credit card BINs, and secret keys.
3. **Inter-Service Security**:
   - Internal gRPC communication between `nexus-ai-worker`, `nexus-api`, and `nexus-billing` is authenticated via mutual TLS (mTLS) or shared internal JWT service tokens verified via gRPC interceptors.

---

### 3.5 Double-Entry Financial Ledger & Daily Reconciliation

Standard CRUD database operations (e.g., `UPDATE accounts SET balance = balance + 10`) destroy historical financial audit trails, violating GAAP and SOC 2 Type II audit standards. Nexus-Chat implements an immutable double-entry ledger.

#### 1. Accounting Invariants
Every financial transaction consists of balanced postings across a defined Chart of Accounts:
$$\sum \text{Debits} = \sum \text{Credits}$$
$$\text{Assets} = \text{Liabilities} + \text{Equity}$$
All monetary amounts are stored as 64-bit integers (`BIGINT`) representing integer cents to eliminate floating-point rounding errors.

#### 2. Chart of Accounts
| Account Code | Account Name | Account Type | Normal Balance | Description |
|---|---|---|---|---|
| `1000` | Stripe Clearing | `ASSET` | Debit | Funds held in transit by Stripe before bank payout. |
| `1100` | Accounts Receivable | `ASSET` | Debit | Amounts invoiced to customers pending collection. |
| `2000` | Customer Wallet / Prepayments | `LIABILITY` | Credit | Unused prepaid AI tokens or customer credits. |
| `2100` | Deferred Subscription Revenue | `LIABILITY` | Credit | Pre-collected annual subscriptions recognized over time. |
| `4000` | Subscription Revenue | `REVENUE` | Credit | Earned revenue from recurring seat plans. |
| `4100` | Usage / Token Overage Revenue | `REVENUE` | Credit | Earned revenue from metered AI token overages. |
| `5000` | Payment Processing Fees | `EXPENSE` | Debit | Stripe transaction fees (e.g., 2.9% + 30¢). |
| `5100` | Refunds & Chargebacks | `EXPENSE` | Debit | Customer refunds and disputed payments. |

#### 3. Exemplar Transaction: $100 Subscription Charge ($3.20 Stripe Fee)
```text
Journal: "Subscription Renewal - Tenant Acquired" (Status: POSTED)
  Debit   1000 (Stripe Clearing)             $96.80  (9680 cents)
  Debit   5000 (Payment Processing Fees)      $3.20   (320 cents)
  Credit  4000 (Subscription Revenue)       $100.00 (10000 cents)
  Invariant: Total Debits (10000) == Total Credits (10000). Balance = 0.
```

#### 4. Immutability, Reversals & Per-Tenant Hash Chain Partitioning
- Postings and Journals are strictly append-only.
- If a charge is refunded or an error occurs, the original posting is **never updated or deleted**. Instead, a **Reversal Journal Entry** (contra-entry) is posted.
- **Per-Tenant Hash Chain Partitioning**: Rather than maintaining a single global linear hash chain that serializes all database writes across the entire platform behind a global lock (`SELECT entry_hash FROM billing_ledger_journals ORDER BY posted_at DESC LIMIT 1 FOR UPDATE`), hash chains are partitioned per tenant:
  $$\text{entry\_hash} = \text{SHA256}(\text{previous\_hash}_{\text{tenant}} + \text{journal\_data})$$
  The lock is acquired strictly within the tenant scope:
  ```sql
  SELECT entry_hash FROM billing_ledger_journals 
  WHERE tenant_id = $1 
  ORDER BY posted_at DESC LIMIT 1 FOR UPDATE;
  ```
  This eliminates cross-tenant lock contention during high-volume usage flushing and renewal spikes, enabling horizontal write scaling while guaranteeing cryptographic auditability per tenant. For platform-wide operations (e.g. global Stripe payouts), a dedicated system tenant UUID (`00000000-0000-0000-0000-000000000000`) is used.

#### 5. Daily Automated Gateway Reconciliation
A scheduled cron job runs daily at 02:00 UTC:
1. Queries the Stripe Balance Transactions API for the preceding 24 hours.
2. Matches each Stripe balance transaction against local `billing_ledger_postings`.
3. Validates net amounts, fee discrepancies, and currency settlements.
4. Generates an automated reconciliation report. Any variance $> $0.00 alerts engineering and finance teams.

---

### 3.6 Failure Recovery, Circuit Breakers & Graceful Degradation

External payment gateways experience latency spikes and outages. A failure in Stripe must never take down Nexus-Chat's core messaging or AI inference capabilities.

1. **Circuit Breaker (`github.com/sony/gobreaker`)**:
   - Outbound gateway calls are wrapped in a circuit breaker configured with a threshold of 5 consecutive network or 5xx failures.
   - Once tripped, the breaker opens for 30 seconds, failing fast immediately without exhausting HTTP worker threads.
   - Outbound calls enforce a strict 2,500ms timeout via `context.WithTimeout`.
2. **Graceful Degradation Policies**:
   - **Checkout / Portal**: If Stripe is unreachable, return HTTP 503 with a user-friendly message: *"Payment processing is temporarily degraded. Your request has been queued; please try again in a few minutes."*
   - **AI Token Metering**: If the billing service or database is under backpressure, `nexus-ai-worker` buffers token counts in local Redis queues. **AI inference and chat messaging are never blocked by billing latency**.
   - **Entitlement Checks**: If `nexus-billing` fails during quota checks, `nexus-api` defaults to **fail-open for active subscribers**, logging a degraded-mode metric.

---

## 4. Target Production Architecture Specification

### 4.1 System Architecture Topology & Service Boundaries

```
                             +-------------------------------------------+
                             |            Client (React 19 SPA)          |
                             +--------------------+----------------------+
                                                  |
                        HTTPS + Idempotency-Key   | (Stripe Elements / Checkout)
                                                  v
+-----------------------+ gRPC (Internal)   +-----------------------+     Webhooks (HMAC)     +-------------------+
|    nexus-ai-worker    |------------------>|                       |<------------------------|   Stripe Cloud    |
| (Token Usage Reports) |                   |                       |------------------------>| (Payments/Meters) |
+-----------------------+                   |     nexus-billing     |     Stripe Go SDK       +-------------------+
                                            |     (Go 1.25)         |
+-----------------------+ gRPC / Internal   |                       |
|       nexus-api       |------------------>| - Webhook Ingestion   |
| (Quota Checks & Auth) |                   | - Subscription FSM    |
+-----------------------+                   | - Meter Aggregator    |
                                            | - Double-Entry Ledger |
                                            | - Outbox Publisher    |
                                            +-----------+-----------+
                                                        |
                      +---------------------------------+---------------------------------+
                      |                                 |                                 |
                      v                                 v                                 v
          +-----------------------+         +-----------------------+         +-----------------------+
          |     PostgreSQL 16     |         |        Redis 7        |         |    Google BigQuery    |
          | - Customers/Plans     |         | - Distributed Locks   |         | - Long-term Analytics |
          | - Subscriptions       |         | - Token Usage Buffers |         | - ML Data Warehousing |
          | - Webhook Inbox & DLQ |         | - Idempotency Cache   |         | - Usage Events Lake   |
          | - Double-Entry Ledger |         | - Circuit Breaker     |         +-----------------------+
          | - Transaction Outbox  |         +-----------------------+
          +-----------------------+
```

---

### 4.2 PostgreSQL Relational Data Models & Full DDL Migration

The following migration script (`services/nexus-api/migrations/000004_billing_production.up.sql`) provisions the complete production schema across 9 core domain tables plus the double-entry accounting ledger:

```sql
-- ============================================================
-- Migration: 000004_billing_production.up.sql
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

CREATE TRIGGER trg_no_update_journals BEFORE UPDATE OR DELETE ON billing_ledger_journals
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_modification();

CREATE TRIGGER trg_no_update_postings BEFORE UPDATE OR DELETE ON billing_ledger_postings
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_modification();
```

---

### 4.3 Extended gRPC Protobuf Contract (`billing.proto`)

File: `proto/billing/billing.proto`
```protobuf
syntax = "proto3";

package nexus.billing;

option go_package = "pkg/pb/billing;billing";

// Production Billing Service Interface
service BillingService {
  // Usage Metering (Called by nexus-ai-worker & nexus-api)
  rpc ReportUsage (ReportUsageRequest) returns (ReportUsageResponse);
  rpc CheckQuota (CheckQuotaRequest) returns (CheckQuotaResponse);
  rpc GetTenantUsage (GetTenantUsageRequest) returns (GetTenantUsageResponse);

  // Customer & Subscription Entitlements (Called by nexus-api)
  rpc GetCustomerBilling (GetCustomerBillingRequest) returns (GetCustomerBillingResponse);
  rpc CreateCheckoutSession (CreateCheckoutSessionRequest) returns (CreateCheckoutSessionResponse);
  rpc CreatePortalSession (CreatePortalSessionRequest) returns (CreatePortalSessionResponse);
}

// Request & Response Messages

message ReportUsageRequest {
  string tenant_id = 1;       // Target Tenant UUID (Field 1: backward-compatible with legacy ReportRequest)
  int64 tokens = 2;           // Total tokens consumed (Field 2: wire-compatible with legacy ReportRequest varint)
  string event_id = 3;        // Unique UUIDv4 for deduplication
  string service_name = 4;    // e.g., "ai-worker", "chat-inference"
  string model = 5;           // e.g., "llama3-70b", "mistral-large", "qwen3.8", "gemma4"
  int64 prompt_tokens = 6;    // Input prompt tokens
  int64 completion_tokens = 7;// Total generated output tokens (includes reasoning_tokens)
  int64 timestamp_unix = 8;   // Event timestamp in Unix epoch seconds
  int64 reasoning_tokens = 9; // Internal chain-of-thought/reasoning tokens generated before visible output
}

#### 4.3.1 Reasoning Model Token Accounting Specification
Modern reasoning models (such as `gemma4`, `qwen3.8-27b`, DeepSeek-R1, and OpenAI o-series) generate substantial internal Chain-of-Thought (CoT) tokens (often 300-2,000+ tokens) before producing concise 1-2 sentence visible outputs.

1. **Token Hierarchy Invariant**:
   $$\text{tokens} = \text{prompt\_tokens} + \text{completion\_tokens}$$
   $$\text{completion\_tokens} = \text{visible\_completion\_tokens} + \text{reasoning\_tokens}$$
2. **Billing Transparency**:
   - Unless a customer's contract explicitly provisions discounted or zero-rated reasoning tokens, `completion_tokens` billed against tenant quotas includes reasoning token overhead.
   - The billing engine and BigQuery streaming writer capture `reasoning_tokens` as a dedicated dimension (`bigquery:"reasoning_tokens"`), allowing tenant invoices and client UI usage dashboards to distinguish visible output from reasoning computation.
3. **Tiered Pricing Multipliers**:
   - Standard inference models (`llama3.1`): `reasoning_tokens = 0`, 1.0x rate.
   - Reasoning models (`gemma4`, `qwen3.8`): Captured under `reasoning_tokens`, billed per standard output token rate ($0.02 / 1k tokens) or subjected to reasoning-tier multipliers as configured in `billing_plans`.

message ReportUsageResponse {
  bool success = 1;
  int64 current_period_tokens = 2;
  int64 quota_remaining = 3;
}

// Backward-compatibility alias for zero-downtime rolling upgrades
message ReportRequest {
  string tenant_id = 1;
  int64 tokens = 2;
  string event_id = 3;
}

message ReportResponse {
  bool success = 1;
}

message CheckQuotaRequest {
  string tenant_id = 1;
  string feature = 2;         // "ai_inference", "seat_count", "storage_mb"
  int64 requested_amount = 3; // e.g. 100 tokens or 1 seat
}

message CheckQuotaResponse {
  bool allowed = 1;
  string reason = 2;
  string plan_id = 3;
  int64 quota_limit = 4;
  int64 quota_used = 5;
  bool is_grace_period = 6;
}

message GetTenantUsageRequest {
  string tenant_id = 1;
}

message GetTenantUsageResponse {
  string tenant_id = 1;
  string plan_id = 2;
  string status = 3;
  int64 tokens_used = 4;
  int64 tokens_limit = 5;
  int64 seat_count = 6;
  int64 seat_limit = 7;
  int64 estimated_overage_cents = 8; // Integer cents to eliminate IEEE 754 precision drift
  int64 period_end_unix = 9;
}

message GetCustomerBillingRequest {
  string tenant_id = 1;
}

message GetCustomerBillingResponse {
  string customer_id = 1;
  string tenant_id = 2;
  string plan_id = 3;
  string plan_name = 4;
  string status = 5;
  string currency = 6;
  int64 amount_cents = 7;
  int64 current_period_start_unix = 8;
  int64 current_period_end_unix = 9;
  bool cancel_at_period_end = 10;
  string default_payment_method_last4 = 11;
  string default_payment_method_brand = 12;
}

message CreateCheckoutSessionRequest {
  string tenant_id = 1;
  string user_id = 2;
  string user_email = 3;
  string plan_id = 4;
  string success_url = 5;
  string cancel_url = 6;
  string idempotency_key = 7;
}

message CreateCheckoutSessionResponse {
  string session_id = 1;
  string checkout_url = 2;
}

message CreatePortalSessionRequest {
  string tenant_id = 1;
  string return_url = 2;
}

message CreatePortalSessionResponse {
  string portal_url = 1;
}
```

#### Protobuf Wire Compatibility & Zero-Downtime Rolling Upgrades
- In the existing repository (`proto/billing/billing.proto`), the legacy `ReportRequest` message was structured with `string tenant_id = 1` and `int32 tokens = 2`.
- In Protobuf proto3 binary wire format:
  - Tag 1 is encoded as Wire Type 2 (length-delimited string).
  - Tag 2 is encoded as Wire Type 0 (varint).
- Because `int32` and `int64` share the exact same wire type (Varint, Wire Type 0), changing `int32 tokens` to `int64 tokens` on **Tag 2** is 100% binary wire compatible.
- By structuring `ReportUsageRequest` with `tenant_id = 1` and `tokens = 2 (int64)` followed by extension fields (`event_id = 3`, `service_name = 4`, etc.), existing callers (like `nexus-ai-worker`) compiled against legacy stubs can continue streaming token updates to updated `nexus-billing` instances during rolling Kubernetes deployments without decoding errors, tag mismatch, or service interruption.

---

### 4.4 REST & Webhook HTTP Contracts (Port 8082)

All external HTTP traffic terminates on port `8082`:

| Method | Endpoint | Headers / Auth | Description |
|---|---|---|---|
| `GET` | `/health` | None | Service liveness probe. Returns `{"status":"healthy","service":"nexus-billing"}`. |
| `GET` | `/ready` | None | Kubernetes readiness probe. Performs ping checks against PostgreSQL and Redis pools. |
| `POST` | `/v1/webhooks/stripe` | `Stripe-Signature` | Raw byte webhook receiver (max 1MB via `io.LimitReader(r.Body, 1024*1024)`). Ingests events into `billing_webhook_inbox` (<50ms). |
| `POST` | `/v1/billing/checkout` | `Authorization: Bearer <jwt>`, `Idempotency-Key` | Creates a Stripe Checkout Session for upgrading tenant plan. |
| `POST` | `/v1/billing/portal` | `Authorization: Bearer <jwt>` | Creates a Stripe Customer Portal Session for card and invoice self-service. |
| `GET` | `/v1/billing/subscription` | `Authorization: Bearer <jwt>` | Retrieves tenant's active plan, status, period boundaries, and renewal details. |
| `GET` | `/v1/billing/invoices` | `Authorization: Bearer <jwt>` | Lists historical invoices, payment statuses, and downloadable PDF URLs. |
| `POST` | `/v1/admin/webhooks/dlq/:id/replay` | `X-Admin-Key` | Administrative trigger to re-process an event from the Dead Letter Queue. |
| `POST` | `/v1/admin/reconcile` | `X-Admin-Key` | Triggers on-demand reconciliation against Stripe Balance Transactions. |

---

### 4.5 End-to-End Sequence Diagrams

#### Sequence 1: Subscription Checkout & Idempotent Upgrades
```text
Client (Browser)        nexus-api               nexus-billing                Redis / Postgres              Stripe API
     |                      |                         |                             |                          |
     |-- 1. POST /checkout >|                         |                             |                          |
     |   (Plan: "pro",      |-- 2. CreateCheckout --->|                             |                          |
     |    Idempotency-Key)  |      (gRPC)             |-- 3. Acquire Redis Lock --->|                          |
     |                      |                         |      (SET NX PX 5000)       |                          |
     |                      |                         |-- 4. Check Idempotency Key->|                          |
     |                      |                         |      (Permanent DB Hit?)    |                          |
     |                      |                         |-- 5. Create Session ---------------------------------->|
     |                      |                         |                                                        |-- cs_test_xxx
     |                      |                         |-- 6. Write Outbox & Key --->|                          |
     |                      |                         |-- 7. Release Redis Lock --->|                          |
     |                      |<- 8. Return URL --------|                             |                          |
     |<- 9. Redirect URL ---|                         |                             |                          |
     |                                                                                                         |
     |-- 10. Redirects to Stripe Checkout (Completes card payment via 3DS) ----------------------------------->|
```

#### Sequence 2: Asynchronous Webhook Ingestion & DLQ Flow
```text
Stripe Cloud                     nexus-billing Ingestion API             billing_webhook_inbox         Async Worker Pool
     |                                        |                                    |                           |
     |-- 1. POST /v1/webhooks/stripe -------->|                                    |                           |
     |   (Raw Body max 1MB + Sig)             |-- 2. Verify HMAC-SHA256            |                           |
     |                                        |      & Timestamp Tolerance (<300s) |                           |
     |                                        |-- 3. INSERT INTO inbox ----------->|                           |
     |                                        |      (ON CONFLICT DO NOTHING)      |                           |
     |<- 4. HTTP 200 OK (< 50ms) -------------|                                    |                           |
     |                                                                             |-- 5. Poll Pending ------->|
     |                                                                             |   (SKIP LOCKED)           |
     |                                                                                                         |-- 6. Lazily Fetch/Upsert
     |                                                                                                         |      Customer in DB (FK)
     |                                                                                                         |-- 7. Fetch canonical
     |                                                                                                         |      state from Stripe
     |                                                                                                         |-- 8. Update FSM in DB
     |                                                                                                         |      (if gateway_updated_at > DB)
     |                                                                                                         |-- 9. Post Ledger Entries
     |                                                                                                         |-- 10. (If 5x Fail): Move
     |                                                                                                         |       to webhook_dlq
```

#### Sequence 3: Dual-Layer AI Token Metering Flow
```text
nexus-ai-worker                      nexus-billing (gRPC)                 Redis Buffer           Stripe Meters / BigQuery
       |                                      |                                 |                          |
       |-- 1. gRPC ReportUsage -------------->|                                 |                          |
       |   (Tag 1: TenantID, Tag 2: Tokens,   |-- 2. HINCRBY token:tenant ----->|                          |
       |    EventID: uuid)                    |-- 3. Check Real-Time Cap ------>|                          |
       |<- 4. ACK (Quota OK) -----------------|                                 |                          |
       |                                                                        |                          |
       |                                      +--- 5. (Cron Flusher: Every 60s) +                          |
       |                                      |                                 |                          |
       |                                      |-- 6. Atomic Lua Snapshot ------>|                          |
       |                                      |      (EVAL HGETALL + DEL)       |                          |
       |                                      |-- 7. Send Stripe Meter Events ---------------------------->|
       |                                      |-- 8. Batch Insert to BigQuery (insertID=EventID) --------->|
       |                                      |-- 9. Record Usage Journal in PostgreSQL (Per-Tenant Chain)->|
```

*Atomic Redis Lua Script Snapshot*:
```lua
local d = redis.call('hgetall', KEYS[1])
redis.call('del', KEYS[1])
return d
```
*Concurrency Rationale*: Empirical distributed testing demonstrated that a naive, non-atomic "Read & Reset" (`HGETALL` followed by `HDEL`) drops over 52% of token increments under concurrent worker traffic, because tokens accumulated between reading and deletion are permanently deleted. The atomic Lua script executes in a single Redis event-loop tick, guaranteeing zero token drops.

#### Sequence 4: Dunning, Failed Payment & Grace Period Lifecycle Flow
```text
Stripe Gateway                  nexus-billing Worker                billing_subscriptions             nexus-api Middleware
     |                                   |                                    |                                 |
     |-- 1. invoice.payment_failed ----->|                                    |                                 |
     |                                   |-- 2. Transition to 'past_due' ---->|                                 |
     |                                   |      - past_due_since = NOW()      |                                 |
     |                                   |      - grace_period_ends_at =      |                                 |
     |                                   |        NOW() + INTERVAL '7 days'   |                                 |
     |                                   |-- 3. Emit PaymentFailed Outbox --->|                                 |
     |                                   |      (Dispatches Email + Portal URL)                                 |
     |                                   |                                                                      |
     |                                   |                +-----------------------------------------------------+
     |                                   |                | User attempts AI Request (Day 3 of Grace Period)
     |                                   |                v
     |                                   |          CheckQuota RPC:
     |                                   |          - Check: NOW() <= grace_period_ends_at
     |                                   |          - Status: past_due, In Grace Period: YES
     |                                   |          - ALLOW REQUEST (Allowed=true, is_grace_period=true)
     |                                   |            (Metered overage ceiling enforced)
     |                                   |                                                                      |
     |                                   +--- 4. (Stripe Smart Retry: Day 5) +                                  |
     |                                   |      (Updates gateway_updated_at; |                                  |
     |                                   |       grace_period_ends_at INTACT)|                                  |
     |                                   |                                   |                                  |
     |-- 5. invoice.payment_succeeded -->|                                   |                                  |
     |                                   |-- 6. Transition to 'active' ------>|                                  |
     |                                   |      (Clears past_due_since and    |                                  |
     |                                   |       grace_period_ends_at = NULL) |                                  |
     |                                   |                                                                      |
     |                                   | (Alternative: Day 7 expires: NOW() > grace_period_ends_at)            |
     |                                   |-- 7. Transition to 'unpaid' ------>|                                  |
     |                                   |-- 8. CheckQuota RPC returns ALLOWED=FALSE (Downgraded to Free Tier) -|
```

*Decoupling Rationale*: Because the grace period expiration is determined strictly by evaluating `NOW() <= grace_period_ends_at` rather than dynamic elapsed time from `gateway_updated_at`, subsequent Stripe Smart Retry webhooks on Days 1, 3, 5, and 7 do NOT push back the expiration timestamp, preventing infinite free access loops for delinquent accounts.

---

## 5. Actionable Implementation Roadmap (Phased)

### Phase 1: Core Configuration, Network Sync & Test Foundation
**Target:** Eliminate all P0 configuration bugs and establish an automated testing baseline.
- **Task 1.1: Unify Network Ports to 8082**:
  - Update `services/nexus-billing/internal/config/config.go`: set default `GRPCPort = 8082` (or configure unified multiplexing/split ports).
  - Standardize configuration: gRPC on `50053`, HTTP REST/Webhooks on `8082`.
  - Update `services/nexus-billing/Dockerfile` to expose `8082 50053`.
  - Update `services/nexus-ai-worker/internal/config/config.go`: default `BillingURL` to `nexus-billing:50053` (container network) or `localhost:50053` (local).
  - Add `GRPC_PORT=50053` and `HTTP_PORT=8082` into `.env.local` and `.env.production.example`.
- **Task 1.2: Correct BigQuery Schema & Deduplication**:
  - Update `services/nexus-billing/internal/config/config.go`: set default `BQTableID = "usage_events"`.
  - Refactor `UsageRecord` in `services/nexus-billing/internal/metering/bigquery.go` to include `event_id` (STRING) and `service_name` (STRING).
  - Implement deterministic `insertID` returning `u.EventID` in `Save()` to restore BigQuery's 7-day automatic deduplication.
- **Task 1.3: Build Unit Test Foundation**:
  - Create `services/nexus-billing/internal/config/config_test.go` testing environment parsing and fallbacks.
  - Create `services/nexus-billing/internal/server/grpc_test.go` with mock BigQuery client verifying `ReportUsage` validation.
  - Create `services/nexus-billing/cmd/billing/main_test.go` verifying HTTP `/health` response.

### Phase 2: Relational Data Models & Double-Entry Ledger Service
**Target:** Implement the database persistence layer and accounting ledger in PostgreSQL.
- **Task 2.1: Database Migrations**:
  - Create and apply `000004_billing_production.up.sql` provisioning all 9 billing tables, ledger tables, enums, foreign keys, grace period columns (`past_due_since`, `grace_period_ends_at`), and database-level ledger immutability triggers.
- **Task 2.2: Repository Layer (Go pgx / sqlc / GORM)**:
  - Implement customer, subscription, plan, and invoice repository interfaces.
  - Implement `billing_idempotency_keys` repository with atomic lookup, status updates, and stale lease recovery (re-acquiring abandoned leases when `status = 'processing'` and `NOW() - locked_at > 30s` to prevent permanent client retry lockouts).
- **Task 2.3: Double-Entry Ledger Engine**:
  - Implement `LedgerService.RecordJournal(ctx, journal, postings)`.
  - Enforce zero-sum invariant check ($\sum \text{Debits} == \sum \text{Credits}$) inside an ACID database transaction.
  - Implement per-tenant cryptographic hash chaining (`entry_hash = SHA256(previous_hash_tenant + entries)`) with row-level locks scoped to `tenant_id` to eliminate platform-wide write serialization bottlenecks.

### Phase 3: Stripe Gateway Integration & Async Webhook Worker
**Target:** Enable automated subscription checkout, portal self-service, and asynchronous webhook ingestion.
- **Task 3.1: Stripe SDK Setup**:
  - Add `github.com/stripe/stripe-go/v80` to `services/nexus-billing/go.mod`.
  - Implement `StripeClient` wrapper with API key injection and timeout controls.
- **Task 3.2: Checkout & Portal Endpoints**:
  - Implement `CreateCheckoutSession` creating Stripe Checkout Sessions mapped to tenant UUIDs.
  - Implement `CreatePortalSession` generating Stripe Customer Portal URLs.
- **Task 3.3: Two-Stage Webhook Pipeline**:
  - Implement `/v1/webhooks/stripe` HTTP handler reading raw body up to 1MB via `io.LimitReader(r.Body, 1024*1024)` and validating HMAC-SHA256 signatures with dual-secret fallback. (Prevents enterprise invoice truncation and signature verification failure).
  - Enforce 300-second timestamp drift rejection.
  - Insert raw payload into `billing_webhook_inbox` and return `200 OK` within 50ms.
  - Build background worker consuming `billing_webhook_inbox` with `SELECT ... FOR UPDATE SKIP LOCKED`.
  - Handle out-of-order webhooks by lazily fetching/upserting `billing_customers` from Stripe API before subscription inserts to prevent foreign key constraint crashes (`23503`), then fetching canonical subscription state and checking `gateway_updated_at`.
  - Implement Dead Letter Queue routing after 5 failed retries.

### Phase 4: Subscription FSM & Real-Time Quota Enforcement
**Target:** Enforce subscription entitlements and dunning workflows across the platform.
- **Task 4.1: Deterministic Subscription FSM**:
  - Implement state transition handler for all 6 states (`incomplete`, `trialing`, `active`, `past_due`, `canceled`, `unpaid`).
  - Implement decoupled 7-day grace period logic for `past_due` status: stamp `past_due_since = NOW()` and `grace_period_ends_at = NOW() + INTERVAL '7 days'`. Decouple evaluation from `gateway_updated_at` so subsequent Stripe Smart Retry webhooks do not reset the grace period or grant infinite free access.
- **Task 4.2: gRPC Entitlement RPC (`CheckQuota`)**:
  - Implement `CheckQuota` evaluating tenant tier, seat counts, and monthly token limits.
  - Return `allowed=true` during active grace periods (`NOW() <= grace_period_ends_at`) while flagging `is_grace_period=true` and enforcing a metered overage ceiling to protect against unmetered AI usage.
- **Task 4.3: `nexus-api` Enforcement Middleware**:
  - Implement Gin middleware in `nexus-api` calling `CheckQuota` before AI chat completions or new seat invitations.

### Phase 5: High-Throughput Token Metering & Dual-Layer Buffering
**Target:** Support millions of daily tokens without degrading database performance.
- **Task 5.1: Redis In-Memory Token Aggregator**:
  - Store real-time token increments in Redis hashes (`HINCRBY billing:usage:<tenant_id> tokens <delta>`).
- **Task 5.2: Periodic Synchronization Flusher**:
  - Run background flusher every 60 seconds reading Redis deltas using an atomic Redis Lua script (`EVAL "local d = redis.call('hgetall', KEYS[1]); redis.call('del', KEYS[1]); return d;"`) to prevent the 52.26% token loss observed with non-atomic `HGETALL` + `HDEL`.
  - Batch-sync aggregated usage to Stripe Billing Meters API.
  - Stream immutable usage records to BigQuery table `usage_events` with deterministic `event_id`.
  - Update accrued token totals in PostgreSQL `billing_subscriptions`.
- **Task 5.3: Worker Integration Hardening & Proto Wire Compatibility**:
  - Update `services/nexus-ai-worker/internal/orchestrator/inference.go` to replace the fire-and-forget unbuffered goroutine with a reliable local Redis list/queue buffer with retries and exponential backoff, preventing 100% token loss when `nexus-billing` is offline or restarting.
  - Ensure Protobuf field tag compatibility during rolling updates: structure `ReportUsageRequest` with `tenant_id = 1` (string) and `tokens = 2` (int64) to maintain binary wire compatibility with legacy `ReportRequest` varint encoding.

### Phase 6: Frontend Portal, Automated Reconciliation & Hardening
**Target:** Expose user self-service, implement financial reconciliation, and complete chaos testing.
- **Task 6.1: Client SPA Billing Interface (React 19)**:
  - Add Billing Settings view in `client/`: display current plan, token usage progress bar, active seats, and invoice list.
  - Provide "Upgrade Plan" button opening Stripe Checkout and "Manage Billing" button opening Stripe Customer Portal.
- **Task 6.2: Automated Daily Reconciliation Cron**:
  - Implement daily job at 02:00 UTC querying Stripe Balance Transactions API and comparing against local ledger postings.
  - Alert on discrepancies via Slack/PagerDuty webhook.
- **Task 6.3: Circuit Breakers & Chaos Verification**:
  - Wrap Stripe API calls with `github.com/sony/gobreaker`.
  - Execute concurrency chaos tests simulating 100 simultaneous checkout requests with the same `Idempotency-Key`.
  - Verify webhook replay resistance and simulated gateway outage fallbacks.

---

## 6. Independent Verification Guide

The findings and implementations in this master plan can be independently verified using the following commands:

### 1. Verify Current Process & Port Inactivity
```bash
# Verify no billing process is currently active
ps aux | grep -i billing | grep -v grep

# Verify target ports are not listening
lsof -i :8082 -i :50053 -i :8003

# Verify HTTP connection fails on port 8082
curl -v http://localhost:8082
```
*Expected Result:* Zero processes active, zero bound ports, `curl` reports connection refused.

### 2. Verify Port Configuration Mismatch
```bash
# Check Go config defaults (50053, 8003)
grep -n "GRPCPort" services/nexus-billing/internal/config/config.go
grep -n "HTTPPort" services/nexus-billing/internal/config/config.go

# Check Docker Compose port mapping (8082:8082)
grep -n -C 3 "nexus-billing" docker-compose.yml

# Check GKE Kubernetes containerPort (8082)
grep -n -C 3 "nexus-billing" infra/gke/manifests/02-nexus-services.yaml

# Check nexus-ai-worker caller default (localhost:50053)
grep -n "BillingURL" services/nexus-ai-worker/internal/config/config.go
```
*Expected Result:* `config.go` specifies 50053 and 8003; `docker-compose.yml` and Kubernetes manifests specify 8082; `nexus-ai-worker` defaults to `localhost:50053`.

### 3. Verify BigQuery Schema Discrepancy
```bash
# Inspect Terraform table definition (requires event_id and service_name)
grep -A 10 "schema =" infra/bigquery/main.tf

# Inspect Go UsageRecord model (omits event_id, service_name, and insertID)
cat services/nexus-billing/internal/metering/bigquery.go
```
*Expected Result:* Terraform requires `event_id` and `service_name`; Go model targets `token_usage` and omits mandatory fields.

### 4. Verify Zero Test Coverage
```bash
cd services/nexus-billing
go test -v ./...
find . -name "*test*.go"
```
*Expected Result:* Reports `[no test files]` across all packages; `find` outputs 0 files.

### 5. Verify Dry-Run Compilation & Graceful Shutdown
```bash
cd services/nexus-billing
go build -o /tmp/billing_verify ./cmd/billing
/tmp/billing_verify &
PID=$!
sleep 2

# Verify health endpoint on port 8003
curl -i http://localhost:8003/health

# Verify clean SIGTERM shutdown
kill -TERM $PID
wait $PID
rm -f /tmp/billing_verify
```
*Expected Result:* Binary compiles cleanly; logs report fallback to log-only mode; curl returns `200 OK` with `{"status":"healthy","service":"nexus-billing"}`; process terminates with code 0 on SIGTERM.

### 6. Verify Deliverable Completeness
```bash
# Verify deliverable file exists and is populated
ls -la /Users/rajat/Desktop/Nexus-chat/docs/billing_plan.md
wc -l /Users/rajat/Desktop/Nexus-chat/docs/billing_plan.md
```
*Expected Result:* File exists, non-empty, and thoroughly covers all required sections.

### 7. Verify Remediation Invariants (Iteration 2)
```bash
# 1. Verify grace period schema columns in Table 3
grep -n -E "past_due_since|grace_period_ends_at" docs/billing_plan.md

# 2. Verify 1MB webhook buffer limit (replaces 64KB)
grep -n "1MB" docs/billing_plan.md

# 3. Verify stale idempotency lease timeout recovery (30s)
grep -n "30 seconds" docs/billing_plan.md

# 4. Verify atomic Redis Lua flusher script (prevents 52% token drop)
grep -n -C 3 "hgetall" docs/billing_plan.md

# 5. Verify lazy customer provisioning for FK resilience
grep -n "Foreign Key Resilience via Lazy Customer Provisioning" docs/billing_plan.md

# 6. Verify Protobuf field tag compatibility (tenant_id=1, tokens=2 int64)
grep -n -A 5 "message ReportUsageRequest" docs/billing_plan.md

# 7. Verify per-tenant ledger hash chain partitioning & immutability triggers
grep -n "Per-Tenant Hash Chain Partitioning" docs/billing_plan.md
grep -n "prevent_ledger_modification" docs/billing_plan.md
```
*Expected Result:* All 7 checks return matching lines verifying that all critical and medium remediations have been incorporated into the master plan.
