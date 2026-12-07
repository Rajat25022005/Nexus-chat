"""
Tests for deterministic deduplication and idempotent storage in Qdrant.
"""
import uuid
import pytest
from app.retriever.qdrant import QdrantRetriever, generate_point_id


@pytest.fixture
def in_memory_qdrant():
    return QdrantRetriever(location=":memory:")


def test_generate_point_id_deterministic():
    id1 = generate_point_id(
        tenant_id="tenant_alpha",
        chat_id="chat_123",
        message_id="msg_999",
        chunk_index=0,
    )
    id2 = generate_point_id(
        tenant_id="tenant_alpha",
        chat_id="chat_123",
        message_id="msg_999",
        chunk_index=0,
    )
    assert id1 == id2
    # Must be valid UUIDv5
    val = uuid.UUID(id1)
    assert val.version == 5

    # Different chunk index must produce different point_id
    id3 = generate_point_id(
        tenant_id="tenant_alpha",
        chat_id="chat_123",
        message_id="msg_999",
        chunk_index=1,
    )
    assert id1 != id3


def test_idempotent_upsert_replays(in_memory_qdrant):
    qdrant = in_memory_qdrant
    tenant_id = "tenant_test"
    chat_id = "chat_abc"
    message_id = "msg_001"

    dense_vec = [0.1] * 1024
    sparse_vec = {"100": 0.5, "200": 0.8}

    # Simulate 20 identical webhook/PubSub replay deliveries
    point_ids = []
    for i in range(20):
        pid = qdrant.upsert_point(
            payload={
                "tenant_id": tenant_id,
                "chat_id": chat_id,
                "message_id": message_id,
                "content": "Deterministic deduplication message payload",
                "version": i,
            },
            dense_vec=dense_vec,
            sparse_vec=sparse_vec,
            message_id=message_id,
            chunk_index=0,
        )
        point_ids.append(pid)

    # All generated point IDs must be identical
    assert len(set(point_ids)) == 1

    # Total points stored in Qdrant collection MUST BE EXACTLY 1 (zero duplicate bloat)
    total_points = qdrant.count_points(tenant_id)
    assert total_points == 1, f"Expected 1 point, but found {total_points} duplicate points"
