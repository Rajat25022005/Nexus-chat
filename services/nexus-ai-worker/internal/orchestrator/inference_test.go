package orchestrator

import (
	"context"
	"io"
	"sync"
	"testing"
	"time"

	"google.golang.org/grpc"

	pb_billing "nexus/services/nexus-ai-worker/pkg/pb/billing"
	pb_gateway "nexus/services/nexus-ai-worker/pkg/pb/gateway"
	pb_rag "nexus/services/nexus-ai-worker/pkg/pb/rag"
)

// Mock RAG Client
type mockRAGClient struct {
	pb_rag.RAGServiceClient
	embedCalls    int
	retrieveCalls int
}

func (m *mockRAGClient) EmbedAndStore(ctx context.Context, in *pb_rag.EmbedRequest, opts ...grpc.CallOption) (*pb_rag.EmbedResponse, error) {
	m.embedCalls++
	return &pb_rag.EmbedResponse{Success: true, PointId: "point-123"}, nil
}

func (m *mockRAGClient) RetrieveContext(ctx context.Context, in *pb_rag.RetrieveRequest, opts ...grpc.CallOption) (*pb_rag.RetrieveResponse, error) {
	m.retrieveCalls++
	return &pb_rag.RetrieveResponse{
		Chunks: []*pb_rag.ContextChunk{
			{Content: "Nexus is a chat app", Score: 0.95},
		},
	}, nil
}

// Mock Gateway Client
type mockGatewayClient struct {
	pb_gateway.AIGatewayServiceClient
	chunks []*pb_gateway.GenerateChunk
}

type mockGatewayStream struct {
	grpc.ClientStream
	chunks []*pb_gateway.GenerateChunk
	idx    int
}

func (s *mockGatewayStream) Recv() (*pb_gateway.GenerateChunk, error) {
	if s.idx >= len(s.chunks) {
		return nil, io.EOF
	}
	c := s.chunks[s.idx]
	s.idx++
	return c, nil
}

func (m *mockGatewayClient) StreamResponse(ctx context.Context, in *pb_gateway.GenerateRequest, opts ...grpc.CallOption) (pb_gateway.AIGatewayService_StreamResponseClient, error) {
	return &mockGatewayStream{chunks: m.chunks}, nil
}

// Mock Billing Client
type mockBillingClient struct {
	pb_billing.BillingServiceClient
	mu           sync.Mutex
	reportedReqs []*pb_billing.ReportUsageRequest
}

func (m *mockBillingClient) ReportUsage(ctx context.Context, in *pb_billing.ReportUsageRequest, opts ...grpc.CallOption) (*pb_billing.ReportUsageResponse, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.reportedReqs = append(m.reportedReqs, in)
	return &pb_billing.ReportUsageResponse{Success: true}, nil
}

func TestOrchestrator_ProcessEmbed(t *testing.T) {
	ctx := context.Background()
	rag := &mockRAGClient{}
	orch := NewOrchestratorWithClients(rag, nil, nil, nil, nil)

	err := orch.ProcessEmbed(ctx, EmbedJob{
		Content:     "Hello document",
		TenantID:    "tenant-1",
		WorkspaceID: "ws-1",
		GroupID:     "group-1",
		ChatID:      "chat-1",
		UserID:      "user-1",
		Role:        "user",
		CreatedAt:   123456789,
		MessageID:   "msg-1",
	})
	if err != nil {
		t.Fatalf("ProcessEmbed failed: %v", err)
	}

	if rag.embedCalls != 1 {
		t.Fatalf("expected 1 embed call, got %d", rag.embedCalls)
	}
}

func TestOrchestrator_ProcessInference_WithAccurateTokens(t *testing.T) {
	ctx := context.Background()
	rag := &mockRAGClient{}
	gw := &mockGatewayClient{
		chunks: []*pb_gateway.GenerateChunk{
			{Delta: "Hello ", ModelUsed: "llama3.3"},
			{Delta: "World!", ModelUsed: "llama3.3"},
			{
				IsFinal:          true,
				ModelUsed:        "llama3.3",
				PromptTokens:     10,
				CompletionTokens: 25,
				ReasoningTokens:  8,
			},
		},
	}
	billing := &mockBillingClient{}

	orch := NewOrchestratorWithClients(rag, gw, billing, nil, nil)

	err := orch.ProcessInference(ctx, InferenceJob{
		Query:       "What is Nexus?",
		TenantID:    "tenant-abc",
		WorkspaceID: "ws-abc",
		GroupID:     "grp-abc",
		ChatID:      "chat-abc",
		UserID:      "user-abc",
	})
	if err != nil {
		t.Fatalf("ProcessInference failed: %v", err)
	}

	if rag.retrieveCalls != 1 {
		t.Fatalf("expected 1 RAG retrieve call, got %d", rag.retrieveCalls)
	}

	// Wait briefly for asynchronous non-blocking billing goroutine
	time.Sleep(100 * time.Millisecond)

	billing.mu.Lock()
	defer billing.mu.Unlock()

	if len(billing.reportedReqs) != 1 {
		t.Fatalf("expected 1 billing report, got %d", len(billing.reportedReqs))
	}

	req := billing.reportedReqs[0]
	if req.TenantId != "tenant-abc" {
		t.Errorf("expected tenant tenant-abc, got %s", req.TenantId)
	}
	if req.Model != "llama3.3" {
		t.Errorf("expected model llama3.3, got %s", req.Model)
	}
	if req.PromptTokens != 10 || req.CompletionTokens != 25 || req.ReasoningTokens != 8 {
		t.Errorf("token accounting mismatch: prompt=%d, comp=%d, reason=%d",
			req.PromptTokens, req.CompletionTokens, req.ReasoningTokens)
	}
	if req.Tokens != 35 { // 10 prompt + 25 completion
		t.Errorf("expected total tokens 35, got %d", req.Tokens)
	}
}
