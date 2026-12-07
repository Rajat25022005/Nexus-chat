package config

import (
	"os"
	"testing"
)

func TestLoadConfig_Defaults(t *testing.T) {
	// Ensure clean environment for test
	os.Unsetenv("GRPC_PORT")
	os.Unsetenv("HTTP_PORT")
	os.Unsetenv("GCP_PROJECT_ID")
	os.Unsetenv("BQ_DATASET_ID")
	os.Unsetenv("BQ_TABLE_ID")
	os.Unsetenv("DATABASE_URL")
	os.Unsetenv("REDIS_URL")
	os.Unsetenv("STRIPE_SECRET_KEY")
	os.Unsetenv("STRIPE_WEBHOOK_SECRET")

	cfg := LoadConfig()

	if cfg.GRPCPort != 50053 {
		t.Errorf("expected default GRPCPort 50053, got %d", cfg.GRPCPort)
	}
	if cfg.HTTPPort != 8082 {
		t.Errorf("expected default HTTPPort 8082, got %d", cfg.HTTPPort)
	}
	if cfg.BQTableID != "usage_events" {
		t.Errorf("expected default BQTableID 'usage_events', got %s", cfg.BQTableID)
	}
	if cfg.GCPProjectID != "nexus-local" {
		t.Errorf("expected default GCPProjectID 'nexus-local', got %s", cfg.GCPProjectID)
	}
}

func TestLoadConfig_CustomEnv(t *testing.T) {
	t.Setenv("GRPC_PORT", "60000")
	t.Setenv("HTTP_PORT", "9090")
	t.Setenv("BQ_TABLE_ID", "custom_table")
	t.Setenv("STRIPE_SECRET_KEY", "sk_test_123")

	cfg := LoadConfig()

	if cfg.GRPCPort != 60000 {
		t.Errorf("expected GRPCPort 60000, got %d", cfg.GRPCPort)
	}
	if cfg.HTTPPort != 9090 {
		t.Errorf("expected HTTPPort 9090, got %d", cfg.HTTPPort)
	}
	if cfg.BQTableID != "custom_table" {
		t.Errorf("expected BQTableID 'custom_table', got %s", cfg.BQTableID)
	}
	if cfg.StripeSecretKey != "sk_test_123" {
		t.Errorf("expected StripeSecretKey 'sk_test_123', got %s", cfg.StripeSecretKey)
	}
}
