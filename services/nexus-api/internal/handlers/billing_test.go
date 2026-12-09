package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"nexus/nexus-api/internal/config"
)

func TestBillingAndAIModelsEndpoints(t *testing.T) {
	gin.SetMode(gin.TestMode)

	cfg := &config.Config{JWTSecret: "test-secret"}
	h := New(&MockQuerier{}, nil, nil, nil, cfg)
	router := gin.New()
	h.RegisterRoutes(router)

	authHeader := generateAuthHeader(t, uuid.New(), "billing@example.com", cfg.JWTSecret)

	t.Run("GET /api/ai/models returns selectable Groq models", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/ai/models", nil)
		req.Header.Set("Authorization", authHeader)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)

		if w.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d: %s", w.Code, w.Body.String())
		}

		var body struct {
			DefaultModel string        `json:"default_model"`
			Models       []AIModelInfo `json:"models"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatalf("invalid json: %v", err)
		}
		if len(body.Models) < 4 {
			t.Fatalf("expected at least 4 models, got %d", len(body.Models))
		}
	})

	t.Run("GET /api/billing/summary returns free tier defaults cleanly", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/billing/summary", nil)
		req.Header.Set("Authorization", authHeader)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)

		if w.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d: %s", w.Code, w.Body.String())
		}

		var body map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatalf("invalid json: %v", err)
		}
		if _, ok := body["current_plan"]; !ok {
			t.Fatalf("missing current_plan in response: %v", body)
		}
		if _, ok := body["plans"]; !ok {
			t.Fatalf("missing plans in response: %v", body)
		}
	})

	t.Run("POST /api/billing/plan rejects invalid plan_id and accepts valid plan_id", func(t *testing.T) {
		badReq := httptest.NewRequest(http.MethodPost, "/api/billing/plan", strings.NewReader(`{"plan_id":"mega_invalid"}`))
		badReq.Header.Set("Authorization", authHeader)
		badReq.Header.Set("Content-Type", "application/json")
		badW := httptest.NewRecorder()
		router.ServeHTTP(badW, badReq)
		if badW.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for invalid plan_id, got %d", badW.Code)
		}

		okReq := httptest.NewRequest(http.MethodPost, "/api/billing/plan", strings.NewReader(`{"plan_id":"pro"}`))
		okReq.Header.Set("Authorization", authHeader)
		okReq.Header.Set("Content-Type", "application/json")
		okW := httptest.NewRecorder()
		router.ServeHTTP(okW, okReq)
		if okW.Code != http.StatusOK {
			t.Fatalf("expected 200 for valid plan_id, got %d: %s", okW.Code, okW.Body.String())
		}
	})
}
