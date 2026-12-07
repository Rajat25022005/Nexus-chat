"""
Tests for HTTP health, readiness, and metrics endpoints in nexus-rag.
"""
from fastapi.testclient import TestClient
import pytest
from app.main import app, start_grpc_server
from app.retriever.qdrant import QdrantRetriever
import app.main as main_module


@pytest.fixture
def client():
    # Use in-memory Qdrant for main app servicer during test
    retriever = QdrantRetriever(location=":memory:")
    from app.grpc_server import RAGServiceServicer
    main_module._servicer_instance = RAGServiceServicer(qdrant_retriever=retriever)
    return TestClient(app)


def test_health_liveness(client):
    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "healthy"
    assert data["service"] == "nexus-rag"


def test_readiness_connected(client):
    res = client.get("/ready")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ready"
    assert data["qdrant"] == "connected"


def test_readiness_disconnected():
    # Simulate disconnected Qdrant
    from unittest.mock import MagicMock
    from app.grpc_server import RAGServiceServicer

    mock_qdrant = MagicMock()
    mock_qdrant.health_check.return_value = False

    main_module._servicer_instance = RAGServiceServicer(qdrant_retriever=mock_qdrant)
    test_client = TestClient(app)

    res = test_client.get("/ready")
    assert res.status_code == 503
    data = res.json()
    assert data["status"] == "not_ready"
    assert data["qdrant"] == "disconnected"


def test_prometheus_metrics(client):
    res = client.get("/metrics")
    assert res.status_code == 200
    assert "rag_qdrant_points_total" in res.text
    assert "rag_health_status 1" in res.text
