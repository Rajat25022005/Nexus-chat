"""
Tests for gRPC RAGService contract: RetrieveContext and EmbedAndStore RPCs.
"""
from concurrent import futures
import grpc
import pytest

from app.grpc_server import RAGServiceServicer
from app.proto_gen import rag_pb2, rag_pb2_grpc
from app.retriever.qdrant import QdrantRetriever


@pytest.fixture(scope="module")
def grpc_service():
    # Setup test in-memory Qdrant servicer and gRPC server on random available port
    retriever = QdrantRetriever(location=":memory:")
    servicer = RAGServiceServicer(qdrant_retriever=retriever)

    server = grpc.server(futures.ThreadPoolExecutor(max_workers=2))
    rag_pb2_grpc.add_RAGServiceServicer_to_server(servicer, server)
    port = server.add_insecure_port("localhost:0")
    server.start()

    channel = grpc.insecure_channel(f"localhost:{port}")
    stub = rag_pb2_grpc.RAGServiceStub(channel)

    yield stub, servicer

    server.stop(grace=0)
    channel.close()


def test_grpc_embed_and_retrieve_e2e(grpc_service):
    stub, _ = grpc_service
    tenant_id = "tenant_e2e"
    chat_id = "chat_e2e_1"

    # 1. Embed and store multi-sentence message
    content = "Nexus Chat uses Elixir for WebSocket handling and Go for relational operations."
    embed_req = rag_pb2.EmbedRequest(
        content=content,
        tenant_id=tenant_id,
        chat_id=chat_id,
        user_id="user_alice",
        role="user",
        message_id="msg_test_001",
    )
    embed_resp = stub.EmbedAndStore(embed_req)
    assert embed_resp.success is True
    assert len(embed_resp.point_id) > 0

    # 2. Retrieve context using semantic query
    query_req = rag_pb2.RetrieveRequest(
        query="What technology is used for WebSockets in Nexus?",
        tenant_id=tenant_id,
        chat_id=chat_id,
        top_k=5,
    )
    retrieve_resp = stub.RetrieveContext(query_req)

    assert len(retrieve_resp.chunks) >= 1
    top_chunk = retrieve_resp.chunks[0]
    assert "Elixir" in top_chunk.content
    assert top_chunk.score > 0.0
    assert top_chunk.source_user_id == "user_alice"
    assert top_chunk.message_id == "msg_test_001"
    assert retrieve_resp.total_tokens > 0
    assert retrieve_resp.retrieval_latency_ms >= 0.0


def test_grpc_retrieve_validation_errors(grpc_service):
    stub, _ = grpc_service

    # Empty query must return INVALID_ARGUMENT
    with pytest.raises(grpc.RpcError) as exc_info:
        stub.RetrieveContext(rag_pb2.RetrieveRequest(query="", tenant_id="tenant_x"))
    assert exc_info.value.code() == grpc.StatusCode.INVALID_ARGUMENT

    # Missing tenant_id must return INVALID_ARGUMENT
    with pytest.raises(grpc.RpcError) as exc_info:
        stub.RetrieveContext(rag_pb2.RetrieveRequest(query="valid query", tenant_id=""))
    assert exc_info.value.code() == grpc.StatusCode.INVALID_ARGUMENT
