"""
Tests for RecursiveTokenChunker in nexus-rag.
"""
import pytest
from app.embeddings.chunker import RecursiveTokenChunker, TextChunk


def test_chunker_empty_and_whitespace():
    chunker = RecursiveTokenChunker(chunk_size=100, chunk_overlap=20)
    assert chunker.split_text("") == []
    assert chunker.split_text("   \n\t  ") == []


def test_chunker_short_text():
    chunker = RecursiveTokenChunker(chunk_size=100, chunk_overlap=20)
    text = "Nexus Chat is an enterprise real-time collaboration platform."
    chunks = chunker.split_text(text)
    assert len(chunks) == 1
    assert chunks[0].content == text
    assert chunks[0].chunk_index == 0
    assert chunks[0].total_chunks == 1


def test_chunker_long_text_split():
    chunker = RecursiveTokenChunker(chunk_size=50, chunk_overlap=10)
    paragraphs = [
        "First paragraph detailing system architecture and real-time streaming.",
        "Second paragraph covering multi-tenant database isolation and PostgreSQL schema.",
        "Third paragraph explaining vector search with Qdrant hybrid retrieval.",
    ]
    text = "\n\n".join(paragraphs)
    chunks = chunker.split_text(text)

    assert len(chunks) >= 2
    for i, c in enumerate(chunks):
        assert c.chunk_index == i
        assert c.total_chunks == len(chunks)
        assert len(c.content) > 0


def test_chunker_overlap_preservation():
    chunker = RecursiveTokenChunker(chunk_size=60, chunk_overlap=15)
    text = "WordA WordB WordC WordD WordE WordF WordG WordH WordI WordJ WordK WordL WordM WordN WordO WordP"
    chunks = chunker.split_text(text)

    assert len(chunks) >= 2
    # Verify that some words from chunk 0 appear in chunk 1 due to overlap
    words_chunk0 = set(chunks[0].content.split())
    words_chunk1 = set(chunks[1].content.split())
    overlap = words_chunk0 & words_chunk1
    assert len(overlap) > 0, "Expected overlap between consecutive chunks"


def test_chunker_invalid_args():
    with pytest.raises(ValueError):
        RecursiveTokenChunker(chunk_size=50, chunk_overlap=50)
    with pytest.raises(ValueError):
        RecursiveTokenChunker(chunk_size=50, chunk_overlap=60)
