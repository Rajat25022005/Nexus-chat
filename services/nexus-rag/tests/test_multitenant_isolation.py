"""
Tests for multi-tenant isolation and data segregation in Qdrant hybrid retrieval.
"""
import pytest
from app.embeddings.bge_m3 import BGEM3Singleton
from app.retriever.qdrant import QdrantRetriever


@pytest.fixture
def qdrant():
    return QdrantRetriever(location=":memory:")


@pytest.fixture
def embedder():
    return BGEM3Singleton.get_instance()


def test_cross_tenant_data_isolation(qdrant, embedder):
    tenant_a = "tenant_alpha"
    tenant_b = "tenant_beta"

    # Index secret data for Tenant A
    doc_a = "Tenant Alpha highly confidential financial ledger statement"
    dense_a, sparse_a = embedder.embed([doc_a])
    qdrant.upsert_point(
        payload={"tenant_id": tenant_a, "chat_id": "chat_a", "content": doc_a},
        dense_vec=dense_a[0],
        sparse_vec=sparse_a[0],
        message_id="msg_alpha_1",
    )

    # Index secret data for Tenant B
    doc_b = "Tenant Beta internal operational roadmap and confidential strategy"
    dense_b, sparse_b = embedder.embed([doc_b])
    qdrant.upsert_point(
        payload={"tenant_id": tenant_b, "chat_id": "chat_b", "content": doc_b},
        dense_vec=dense_b[0],
        sparse_vec=sparse_b[0],
        message_id="msg_beta_1",
    )

    # Tenant A searches for "confidential"
    query = "confidential financial statement"
    q_dense, q_sparse = embedder.embed([query])

    results_a = qdrant.retrieve(
        query_dense=q_dense[0],
        query_sparse=q_sparse[0],
        tenant_id=tenant_a,
        top_k=10,
    )
    assert len(results_a) > 0
    for r in results_a:
        payload = getattr(r, "payload", {}) or {}
        assert payload.get("tenant_id") == tenant_a, "CRITICAL: Leaked non-tenant data into Tenant A search!"
        assert "Tenant Beta" not in payload.get("content", "")

    # Tenant B searches for the exact same query
    results_b = qdrant.retrieve(
        query_dense=q_dense[0],
        query_sparse=q_sparse[0],
        tenant_id=tenant_b,
        top_k=10,
    )
    for r in results_b:
        payload = getattr(r, "payload", {}) or {}
        assert payload.get("tenant_id") == tenant_b, "CRITICAL: Leaked non-tenant data into Tenant B search!"
        assert "Tenant Alpha" not in payload.get("content", "")
