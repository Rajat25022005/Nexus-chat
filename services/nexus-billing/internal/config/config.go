package config

import (
	"os"
	"strconv"
)

type Config struct {
	GRPCPort                   int
	HTTPPort                   int
	GCPProjectID               string
	BQDatasetID                string
	BQTableID                  string
	DatabaseURL                string
	RedisURL                   string
	StripeSecretKey            string
	StripeWebhookSecret        string
	StripeWebhookSecretFallback string
	Env                        string
}

func LoadConfig() *Config {
	return &Config{
		GRPCPort:                   getEnvInt("GRPC_PORT", 50053),
		HTTPPort:                   getEnvInt("HTTP_PORT", 8082),
		GCPProjectID:               getEnv("GCP_PROJECT_ID", "nexus-local"),
		BQDatasetID:                getEnv("BQ_DATASET_ID", "nexus_billing"),
		BQTableID:                  getEnv("BQ_TABLE_ID", "usage_events"),
		DatabaseURL:                getEnv("DATABASE_URL", "postgres://root:rootpassword@localhost:5432/nexus?sslmode=disable"),
		RedisURL:                   getEnv("REDIS_URL", "redis://localhost:6379/0"),
		StripeSecretKey:            getEnv("STRIPE_SECRET_KEY", ""),
		StripeWebhookSecret:        getEnv("STRIPE_WEBHOOK_SECRET", ""),
		StripeWebhookSecretFallback: getEnv("STRIPE_WEBHOOK_SECRET_FALLBACK", ""),
		Env:                        getEnv("ENV", "development"),
	}
}

func getEnv(key, fallback string) string {
	if v, ok := os.LookupEnv(key); ok {
		return v
	}
	return fallback
}

func getEnvInt(key string, fallback int) int {
	if v, ok := os.LookupEnv(key); ok {
		if i, err := strconv.Atoi(v); err == nil {
			return i
		}
	}
	return fallback
}
