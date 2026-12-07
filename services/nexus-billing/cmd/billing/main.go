package main

import (
	"context"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/reflection"

	"nexus/services/nexus-billing/internal/config"
	"nexus/services/nexus-billing/internal/gateway"
	"nexus/services/nexus-billing/internal/idempotency"
	"nexus/services/nexus-billing/internal/ledger"
	"nexus/services/nexus-billing/internal/metering"
	"nexus/services/nexus-billing/internal/server"
	"nexus/services/nexus-billing/internal/webhook"
	pb "nexus/services/nexus-billing/pkg/pb/billing"
)

func main() {
	cfg := config.LoadConfig()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	log.Println("Starting nexus-billing...")

	// 1. BigQuery Client
	bqClient, err := metering.NewBigQueryClient(ctx, cfg)
	if err != nil {
		log.Printf("Warning: Failed to initialize BigQuery client: %v. Running in log-only mode.", err)
		bqClient = nil
	} else {
		defer bqClient.Close()
		log.Println("BigQuery client initialized.")
	}

	// 2. Token Aggregator & Durable WAL Spooler
	aggregator := metering.NewTokenAggregator(bqClient)
	walPath := os.Getenv("BILLING_WAL_PATH")
	if walPath == "" {
		walPath = "/tmp/nexus_billing_wal.jsonl"
	}
	walSpooler, err := metering.NewWALSpooler(walPath)
	if err != nil {
		log.Printf("Warning: Failed to initialize billing WAL: %v", err)
	} else {
		defer walSpooler.Close()
		aggregator.SetWALSpooler(walSpooler)
		log.Printf("Durable WAL spooler initialized at %s", walPath)
	}
	aggregator.StartFlusher(ctx, 60*time.Second)

	// 3. Idempotency Manager
	idemManager := idempotency.NewMemoryIdempotencyManager()

	// 4. Double-Entry Accounting Ledger
	ledgerSvc := ledger.NewMemoryLedger()

	// 5. Payment Gateway Provider (Mock or Live Stripe)
	var gwProvider gateway.PaymentGatewayProvider = gateway.NewMockGatewayProvider()

	// 6. Webhook Receiver
	webhookReceiver := webhook.NewWebhookReceiver(
		cfg.StripeWebhookSecret,
		cfg.StripeWebhookSecretFallback,
		ledgerSvc,
	)

	// 7. gRPC Server
	lis, err := net.Listen("tcp", fmt.Sprintf(":%d", cfg.GRPCPort))
	if err != nil {
		log.Fatalf("Failed to listen on gRPC port %d: %v", cfg.GRPCPort, err)
	}

	grpcServer := grpc.NewServer()
	billingService := server.NewBillingServer(bqClient, aggregator, idemManager, gwProvider)

	pb.RegisterBillingServiceServer(grpcServer, billingService)
	reflection.Register(grpcServer)

	go func() {
		log.Printf("gRPC server listening on port %d", cfg.GRPCPort)
		if err := grpcServer.Serve(lis); err != nil {
			log.Fatalf("gRPC server error: %v", err)
		}
	}()

	// 8. HTTP Server (Port 8082 for health, readiness, and webhooks)
	mux := http.NewServeMux()

	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"healthy","service":"nexus-billing"}`))
	})

	mux.HandleFunc("/ready", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"ready","service":"nexus-billing"}`))
	})

	mux.Handle("/v1/webhooks/stripe", webhookReceiver)

	httpServer := &http.Server{
		Addr:    fmt.Sprintf(":%d", cfg.HTTPPort),
		Handler: mux,
	}

	go func() {
		log.Printf("HTTP server listening on port %d", cfg.HTTPPort)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("HTTP server error: %v", err)
		}
	}()

	// 9. Graceful Shutdown & Drain
	sigChan := make(chan os.Signal, 1)
	signal.Notify(sigChan, syscall.SIGINT, syscall.SIGTERM)
	sig := <-sigChan

	log.Printf("Received signal %s, draining active connections...", sig)
	cancel()
	grpcServer.GracefulStop()

	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer shutdownCancel()
	_ = httpServer.Shutdown(shutdownCtx)

	// Final synchronous flush of all accumulated in-memory tokens
	aggregator.FinalFlush(context.Background())
	log.Println("Shutdown complete.")
}
