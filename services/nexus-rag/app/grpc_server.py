"""
Production gRPC service implementation for nexus-rag.
Implements RAGService:
- RetrieveContext: Hybrid search (Dense + Sparse RRF) + Cross-Encoder Reranking
- EmbedAndStore: Recursive chunking + Dual-vector embedding + Idempotent UUIDv5 upsert
"""
import logging
import os
import sys
import time
from typing import List, Optional

# Add proto_gen directory to sys.path
proto_dirs = [
    os.path.join(os.path.dirname(__file__), "proto_gen"),
    os.path.join(os.path.dirname(__file__), "../proto_out"),
]
for d in proto_dirs:
    if os.path.isdir(d) and d not in sys.path:
        sys.path.insert(0, d)

import grpc
import rag_pb2
import rag_pb2_grpc

from app.core.config import (
    DEFAULT_TOP_K,
    RETRIEVAL_CANDIDATES,
    RERANK_SCORE_THRESHOLD,
    CHUNK_SIZE,
    CHUNK_OVERLAP,
)
from app.embeddings.bge_m3 import BGEM3Singleton
from app.embeddings.chunker import RecursiveTokenChunker
from app.reranker.bge_reranker import BGERerankerSingleton
from app.retriever.qdrant import QdrantRetriever

logger = logging.getLogger(__name__)


class RAGServiceServicer(rag_pb2_grpc.RAGServiceServicer):
    def __init__(self, qdrant_retriever: Optional[QdrantRetriever] = None):
        logger.info("Initializing RAGServiceServicer...")
        self.bge_m3 = BGEM3Singleton.get_instance()
        self.reranker = BGERerankerSingleton.get_instance()
        self.qdrant = qdrant_retriever if qdrant_retriever is not None else QdrantRetriever()
        self.chunker = RecursiveTokenChunker(chunk_size=CHUNK_SIZE, chunk_overlap=CHUNK_OVERLAP)
        logger.info("RAGServiceServicer initialized successfully.")

    def RetrieveContext(self, request, context):
        start_time = time.perf_counter()
        try:
            # 1. Validate request
            if not request.query or not request.query.strip():
                context.set_code(grpc.StatusCode.INVALID_ARGUMENT)
                context.set_details("query cannot be empty")
                return rag_pb2.RetrieveResponse()

            if not request.tenant_id or not request.tenant_id.strip():
                context.set_code(grpc.StatusCode.INVALID_ARGUMENT)
                context.set_details("tenant_id is required for multi-tenant isolation")
                return rag_pb2.RetrieveResponse()

            logger.info(
                f"RetrieveContext: query='{request.query[:50]}...' "
                f"tenant={request.tenant_id} group={request.group_id} chat={request.chat_id}"
            )

            # 2. Embed query (Dense + Sparse)
            try:
                dense_vecs, sparse_vecs = self.bge_m3.embed([request.query])
            except Exception as e:
                logger.error(f"Embedding failed: {e}", exc_info=True)
                context.set_code(grpc.StatusCode.INTERNAL)
                context.set_details(f"Embedding model error: {e}")
                return rag_pb2.RetrieveResponse()

            query_dense = dense_vecs[0]
            query_sparse = sparse_vecs[0]

            # 3. Retrieve candidates from Qdrant using hybrid search (Dense + Sparse RRF)
            try:
                search_results = self.qdrant.retrieve(
                    query_dense=query_dense,
                    query_sparse=query_sparse,
                    tenant_id=request.tenant_id,
                    group_id=request.group_id,
                    chat_id=request.chat_id,
                    workspace_id=request.workspace_id,
                    top_k=RETRIEVAL_CANDIDATES,
                )
            except Exception as e:
                logger.error(f"Qdrant retrieval failed: {e}", exc_info=True)
                context.set_code(grpc.StatusCode.UNAVAILABLE)
                context.set_details(f"Vector store unavailable: {e}")
                return rag_pb2.RetrieveResponse()

            if not search_results:
                logger.info("No candidates found in vector store matching criteria.")
                latency_ms = (time.perf_counter() - start_time) * 1000.0
                return rag_pb2.RetrieveResponse(
                    chunks=[],
                    total_tokens=0,
                    is_truncated=False,
                    retrieval_latency_ms=latency_ms,
                )

            # 4. Extract candidate content & metadata
            candidates = []
            metadata_list = []
            for res in search_results:
                payload = getattr(res, "payload", None) or {}
                content = payload.get("content", "")
                if content:
                    candidates.append(content)
                    metadata_list.append({
                        "user_id": payload.get("user_id", ""),
                        "message_id": payload.get("message_id", ""),
                        "chunk_index": payload.get("chunk_index", 0),
                    })

            if not candidates:
                latency_ms = (time.perf_counter() - start_time) * 1000.0
                return rag_pb2.RetrieveResponse(
                    chunks=[],
                    total_tokens=0,
                    is_truncated=False,
                    retrieval_latency_ms=latency_ms,
                )

            # 5. Cross-Encoder Reranking
            try:
                scores = self.reranker.rerank(request.query, candidates)
            except Exception as e:
                logger.error(f"Reranking failed: {e}", exc_info=True)
                context.set_code(grpc.StatusCode.INTERNAL)
                context.set_details(f"Reranker model error: {e}")
                return rag_pb2.RetrieveResponse()

            # 6. Score thresholding & Top-K selection
            scored = list(zip(scores, candidates, metadata_list))
            scored.sort(key=lambda x: x[0], reverse=True)

            effective_threshold = request.min_score if request.min_score > 0.0 else RERANK_SCORE_THRESHOLD
            if effective_threshold > 0.0:
                scored = [item for item in scored if item[0] >= effective_threshold]

            top_k = request.top_k if request.top_k > 0 else DEFAULT_TOP_K
            selected = scored[:top_k]

            # 7. Assemble response chunks & token estimation
            response_chunks = []
            total_tokens = 0
            for score, content, meta in selected:
                chunk_msg = rag_pb2.ContextChunk(
                    content=content,
                    score=float(score),
                    source_user_id=meta["user_id"],
                    message_id=meta["message_id"],
                    chunk_index=meta["chunk_index"],
                )
                response_chunks.append(chunk_msg)
                total_tokens += max(1, len(content) // 4)

            latency_ms = (time.perf_counter() - start_time) * 1000.0
            logger.info(
                f"RetrieveContext complete: {len(response_chunks)} chunks, "
                f"~{total_tokens} tokens in {latency_ms:.2f}ms"
            )

            return rag_pb2.RetrieveResponse(
                chunks=response_chunks,
                total_tokens=total_tokens,
                is_truncated=len(scored) > top_k,
                retrieval_latency_ms=latency_ms,
            )

        except Exception as e:
            logger.error(f"RetrieveContext unexpected error: {e}", exc_info=True)
            context.set_code(grpc.StatusCode.INTERNAL)
            context.set_details(f"Internal server error: {e}")
            return rag_pb2.RetrieveResponse()

    def EmbedAndStore(self, request, context):
        try:
            if not request.content or not request.content.strip():
                context.set_code(grpc.StatusCode.INVALID_ARGUMENT)
                context.set_details("content cannot be empty")
                return rag_pb2.EmbedResponse(success=False, message="content cannot be empty")

            if not request.tenant_id or not request.tenant_id.strip():
                context.set_code(grpc.StatusCode.INVALID_ARGUMENT)
                context.set_details("tenant_id is required")
                return rag_pb2.EmbedResponse(success=False, message="tenant_id is required")

            # 1. Semantic Chunking
            chunks = self.chunker.split_text(request.content)
            if not chunks:
                return rag_pb2.EmbedResponse(success=False, message="chunking produced empty result")

            chunk_texts = [c.content for c in chunks]

            # 2. Batch Embedding Generation
            try:
                dense_vecs, sparse_vecs = self.bge_m3.embed(chunk_texts)
            except Exception as e:
                logger.error(f"Embedding failed: {e}", exc_info=True)
                context.set_code(grpc.StatusCode.INTERNAL)
                context.set_details(f"Embedding model error: {e}")
                return rag_pb2.EmbedResponse(success=False, message=f"Embedding error: {e}")

            # 3. Idempotent Upsert to Qdrant
            created_at = request.created_at if request.created_at > 0 else int(time.time())
            primary_point_id = ""

            for i, chunk in enumerate(chunks):
                payload = {
                    "tenant_id": request.tenant_id,
                    "workspace_id": request.workspace_id,
                    "group_id": request.group_id,
                    "chat_id": request.chat_id,
                    "user_id": request.user_id,
                    "role": request.role,
                    "content": chunk.content,
                    "created_at": created_at,
                    "chunk_index": i,
                    "total_chunks": len(chunks),
                }

                try:
                    point_id = self.qdrant.upsert_point(
                        payload=payload,
                        dense_vec=dense_vecs[i],
                        sparse_vec=sparse_vecs[i],
                        message_id=request.message_id,
                        chunk_index=i,
                    )
                    if i == 0:
                        primary_point_id = point_id
                except Exception as e:
                    logger.error(f"Qdrant write failed for chunk {i}: {e}", exc_info=True)
                    context.set_code(grpc.StatusCode.UNAVAILABLE)
                    context.set_details(f"Vector store write failed: {e}")
                    return rag_pb2.EmbedResponse(success=False, message=f"Vector store error: {e}")

            logger.info(
                f"EmbedAndStore completed: {len(chunks)} chunks stored (primary point_id: {primary_point_id})"
            )
            return rag_pb2.EmbedResponse(
                success=True,
                message=f"Successfully stored {len(chunks)} chunk(s)",
                point_id=primary_point_id,
            )

        except Exception as e:
            logger.error(f"EmbedAndStore unexpected error: {e}", exc_info=True)
            context.set_code(grpc.StatusCode.INTERNAL)
            context.set_details(f"Internal server error: {e}")
            return rag_pb2.EmbedResponse(success=False, message=f"Unexpected error: {e}")
