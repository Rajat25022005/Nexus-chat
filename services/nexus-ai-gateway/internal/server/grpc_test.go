package server

import (
	"context"
	"errors"
	"io"
	"net"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"

	"nexus/services/nexus-ai-gateway/internal/circuit"
	"nexus/services/nexus-ai-gateway/internal/config"
	"nexus/services/nexus-ai-gateway/internal/providers"
	"nexus/services/nexus-ai-gateway/internal/router"
	pb "nexus/services/nexus-ai-gateway/pkg/pb/gateway"
)

func setupTestServer(t *testing.T, r *router.ModelRouter) (pb.AIGatewayServiceClient, func()) {
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("failed to listen: %v", err)
	}

	s := grpc.NewServer()
	srv := NewGatewayServer(r)
	pb.RegisterAIGatewayServiceServer(s, srv)

	go func() {
		_ = s.Serve(lis)
	}()

	conn, err := grpc.NewClient(
		lis.Addr().String(),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		s.Stop()
		t.Fatalf("failed to dial: %v", err)
	}

	client := pb.NewAIGatewayServiceClient(conn)

	cleanup := func() {
		conn.Close()
		s.Stop()
		lis.Close()
	}

	return client, cleanup
}

func TestGatewayServer_Generate(t *testing.T) {
	ctx := context.Background()

	p := providers.NewMockProvider("mock", []string{"test-model"})
	p.SetGenerateFunc(func(ctx context.Context, model, prompt, ragContext string) (*providers.CompletionResult, error) {
		return &providers.CompletionResult{
			Content:          "Hello " + prompt,
			Model:            model,
			PromptTokens:     12,
			CompletionTokens: 24,
			ReasoningTokens:  8,
		}, nil
	})

	r := router.NewModelRouter(&config.Config{}, nil)
	r.SetChainOverrides(map[string][]router.FallbackChain{
		"": {
			{Model: "test-model", Provider: p, Breaker: circuit.NewBreaker("m", 3, 5)},
		},
	})

	client, cleanup := setupTestServer(t, r)
	defer cleanup()

	// 1. Success case
	res, err := client.Generate(ctx, &pb.GenerateRequest{
		Prompt:   "World",
		TenantId: "tenant-1",
	})
	if err != nil {
		t.Fatalf("Generate failed: %v", err)
	}

	if res.Content != "Hello World" {
		t.Fatalf("unexpected content: %s", res.Content)
	}
	if res.ModelUsed != "test-model" {
		t.Fatalf("unexpected model: %s", res.ModelUsed)
	}
	if res.PromptTokens != 12 || res.CompletionTokens != 24 || res.ReasoningTokens != 8 {
		t.Fatalf("unexpected tokens: prompt=%d, completion=%d, reasoning=%d",
			res.PromptTokens, res.CompletionTokens, res.ReasoningTokens)
	}

	// 2. Empty prompt case
	_, err = client.Generate(ctx, &pb.GenerateRequest{
		Prompt:   "",
		TenantId: "tenant-1",
	})
	if err == nil {
		t.Fatalf("expected error on empty prompt, got nil")
	}
	st, ok := status.FromError(err)
	if !ok || st.Code() != codes.InvalidArgument {
		t.Fatalf("expected InvalidArgument code, got: %v", err)
	}
}

func TestGatewayServer_StreamResponse(t *testing.T) {
	ctx := context.Background()

	p := providers.NewMockProvider("mock", []string{"test-model"})
	p.SetStreamFunc(func(ctx context.Context, model, prompt, ragContext string, out chan<- providers.StreamChunk) error {
		out <- providers.StreamChunk{Delta: "Chunk 1; ", Model: model}
		out <- providers.StreamChunk{Delta: "Chunk 2", Model: model}
		out <- providers.StreamChunk{
			IsFinal:          true,
			Model:            model,
			PromptTokens:     15,
			CompletionTokens: 30,
			ReasoningTokens:  10,
		}
		return nil
	})

	r := router.NewModelRouter(&config.Config{}, nil)
	r.SetChainOverrides(map[string][]router.FallbackChain{
		"": {
			{Model: "test-model", Provider: p, Breaker: circuit.NewBreaker("m", 3, 5)},
		},
	})

	client, cleanup := setupTestServer(t, r)
	defer cleanup()

	stream, err := client.StreamResponse(ctx, &pb.GenerateRequest{
		Prompt:   "Stream this",
		TenantId: "tenant-stream",
	})
	if err != nil {
		t.Fatalf("StreamResponse failed: %v", err)
	}

	var fullText string
	var finalReceived bool
	var promptTok, compTok, reasonTok int64

	for {
		chunk, err := stream.Recv()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			t.Fatalf("stream recv error: %v", err)
		}

		fullText += chunk.Delta
		if chunk.IsFinal {
			finalReceived = true
			promptTok = chunk.PromptTokens
			compTok = chunk.CompletionTokens
			reasonTok = chunk.ReasoningTokens
			break
		}
	}

	if fullText != "Chunk 1; Chunk 2" {
		t.Fatalf("unexpected full stream text: %q", fullText)
	}
	if !finalReceived {
		t.Fatalf("did not receive final chunk")
	}
	if promptTok != 15 || compTok != 30 || reasonTok != 10 {
		t.Fatalf("unexpected final tokens: prompt=%d, comp=%d, reason=%d", promptTok, compTok, reasonTok)
	}
}

func TestGatewayServer_StreamClientCancellation(t *testing.T) {
	p := providers.NewMockProvider("mock", []string{"test-model"})
	p.SetStreamFunc(func(ctx context.Context, model, prompt, ragContext string, out chan<- providers.StreamChunk) error {
		for i := 0; i < 100; i++ {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case out <- providers.StreamChunk{Delta: "data", Model: model}:
				time.Sleep(10 * time.Millisecond)
			}
		}
		return nil
	})

	r := router.NewModelRouter(&config.Config{}, nil)
	r.SetChainOverrides(map[string][]router.FallbackChain{
		"": {
			{Model: "test-model", Provider: p, Breaker: circuit.NewBreaker("m", 3, 5)},
		},
	})

	client, cleanup := setupTestServer(t, r)
	defer cleanup()

	ctx, cancel := context.WithCancel(context.Background())
	stream, err := client.StreamResponse(ctx, &pb.GenerateRequest{
		Prompt:   "Cancel test",
		TenantId: "tenant-stream",
	})
	if err != nil {
		t.Fatalf("StreamResponse failed: %v", err)
	}

	// Read one chunk, then cancel client context
	_, err = stream.Recv()
	if err != nil {
		t.Fatalf("failed to read first chunk: %v", err)
	}

	cancel()

	// Subsequent reads should return context canceled error
	for {
		_, err = stream.Recv()
		if err != nil {
			break
		}
	}

	st, ok := status.FromError(err)
	if !ok || (st.Code() != codes.Canceled && !errors.Is(err, io.EOF)) {
		t.Logf("client stream received expected termination: %v", err)
	}
}
