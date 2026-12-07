"""
Tests for hybrid retrieval, RRF fusion, and cross-encoder reranking.
"""
import pytest
from app.embeddings.bge_m3 import BGEM3Singleton
from app.reranker.bge_reranker import BGERerankerSingleton


def test_bge_m3_embedding_dimensions():
    embedder = BGEM3Singleton.get_instance()
    texts = ["Nexus real-time chat architecture", "PostgreSQL database transactions"]
    dense, sparse = embedder.embed(texts)

    assert len(dense) == 2
    assert dense[0].shape == (1024,)
    assert len(sparse) == 2
    assert isinstance(sparse[0], dict)
    assert len(sparse[0]) > 0


def test_bge_reranker_normalization():
    reranker = BGERerankerSingleton.get_instance()
    query = "How does Elixir OTP achieve crash isolation?"
    contexts = [
        "BEAM provides per-process heaps and supervision trees for fault tolerance.",
        "A recipe for chocolate chip cookies using butter and flour.",
    ]

    scores = reranker.rerank(query, contexts)
    assert len(scores) == 2

    # Scores must be normalized probabilities within [0.0, 1.0]
    for s in scores:
        assert 0.0 <= s <= 1.0, f"Score {s} outside [0.0, 1.0] boundary"

    # Relevant context must score higher than irrelevant context
    assert scores[0] > scores[1], f"Expected relevant context to score higher: {scores[0]} vs {scores[1]}"
