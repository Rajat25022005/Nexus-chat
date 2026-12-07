package server

import (
	"context"
	"log"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"nexus/services/nexus-ai-gateway/internal/providers"
	"nexus/services/nexus-ai-gateway/internal/router"
	pb "nexus/services/nexus-ai-gateway/pkg/pb/gateway"
)

// GatewayServer implements the AIGatewayService gRPC interface.
type GatewayServer struct {
	pb.UnimplementedAIGatewayServiceServer
	router *router.ModelRouter
}

func NewGatewayServer(r *router.ModelRouter) *GatewayServer {
	return &GatewayServer{router: r}
}

// Generate handles unary (non-streaming) completion requests.
func (s *GatewayServer) Generate(ctx context.Context, req *pb.GenerateRequest) (*pb.GenerateResponse, error) {
	if req.Prompt == "" {
		return nil, status.Error(codes.InvalidArgument, "prompt cannot be empty")
	}

	result, err := s.router.Generate(ctx, req.Prompt, req.Context, req.ModelHint, req.TenantId)
	if err != nil {
		log.Printf("[grpc] Generate failed: %v", err)
		return nil, status.Errorf(codes.Internal, "generation failed: %v", err)
	}

	return &pb.GenerateResponse{
		Content:          result.Content,
		ModelUsed:        result.Model,
		PromptTokens:     int32(result.PromptTokens),
		CompletionTokens: int32(result.CompletionTokens),
		ReasoningTokens:  result.ReasoningTokens,
	}, nil
}

// StreamResponse handles server-streaming completion requests.
func (s *GatewayServer) StreamResponse(req *pb.GenerateRequest, stream pb.AIGatewayService_StreamResponseServer) error {
	if req.Prompt == "" {
		return status.Error(codes.InvalidArgument, "prompt cannot be empty")
	}

	ctx, cancel := context.WithCancel(stream.Context())
	defer cancel()

	chunkChan := make(chan providers.StreamChunk, 16)
	errChan := make(chan error, 1)

	go func() {
		errChan <- s.router.StreamGenerate(ctx, req.Prompt, req.Context, req.ModelHint, req.TenantId, chunkChan)
	}()

	var streamSendErr error
	for chunk := range chunkChan {
		if streamSendErr != nil {
			// Discard remaining chunks if client disconnected
			continue
		}

		if err := stream.Send(&pb.GenerateChunk{
			Delta:            chunk.Delta,
			IsFinal:          chunk.IsFinal,
			ModelUsed:        chunk.Model,
			PromptTokens:     chunk.PromptTokens,
			CompletionTokens: chunk.CompletionTokens,
			ReasoningTokens:  chunk.ReasoningTokens,
		}); err != nil {
			log.Printf("[grpc] StreamResponse send error: %v", err)
			streamSendErr = err
			cancel() // Signal router and providers to stop immediately
		}
	}

	genErr := <-errChan

	if streamSendErr != nil {
		return streamSendErr
	}

	if genErr != nil {
		if ctx.Err() != nil {
			return status.FromContextError(ctx.Err()).Err()
		}
		log.Printf("[grpc] StreamResponse generation error: %v", genErr)
		return status.Errorf(codes.Internal, "stream generation failed: %v", genErr)
	}

	return nil
}
