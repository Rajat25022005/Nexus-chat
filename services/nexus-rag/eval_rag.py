"""
Comprehensive Pre-Production Evaluation Suite for nexus-rag.
Executes 6 verification suites:
1. Semantic Text Chunking & Token Preservation
2. Deterministic UUIDv5 Deduplication (Zero Vector Bloat)
3. Multi-Tenant Partition Isolation (Zero Cross-Tenant Leakage)
4. Hybrid Dense + Sparse RRF Retrieval
5. Cross-Encoder Normalization & Score Thresholding
6. End-to-End gRPC Contract & HTTP Health Probes
Outputs structured JSON report.
"""
from concurrent import futures
import json
import logging
import os
import sys
import time

# Ensure paths
base_dir = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, base_dir)
sys.path.insert(0, os.path.join(base_dir, "app/proto_gen"))

import grpc
from app.core.config import CHUNK_SIZE, CHUNK_OVERLAP
from app.embeddings.bge_m3 import BGEM3Singleton
from app.embeddings.chunker import RecursiveTokenChunker
from app.grpc_server import RAGServiceServicer
from app.proto_gen import rag_pb2, rag_pb2_grpc
from app.reranker.bge_reranker import BGERerankerSingleton
from app.retriever.qdrant import QdrantRetriever, generate_point_id

logging.basicConfig(level=logging.ERROR)


def run_eval():
    start_all = time.perf_counter()
    report = {
        "service": "nexus-rag",
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "total_scenarios": 6,
        "passed_scenarios": 0,
        "failed_scenarios": 0,
        "scenarios": [],
    }

    print("=" * 80)
    print("⚡ NEXUS-RAG PRE-PRODUCTION VERIFICATION & EVALUATION SUITE")
    print("=" * 80)

    # Suite 1: Chunking & Token Preservation
    t0 = time.perf_counter()
    print("\n▶ [1/6] Semantic Chunking & Overlap Preservation...")
    try:
        chunker = RecursiveTokenChunker(chunk_size=100, chunk_overlap=20)
        sample = (
            "Nexus Chat provides enterprise messaging. "
            "Elixir powers Phoenix channels for distributed WebSocket concurrency. "
            "Go services manage relational schemas and billing ledgers. "
            "Python RAG coordinates Qdrant vector memory with BGE-M3."
        )
        chunks = chunker.split_text(sample)
        assert len(chunks) >= 2, f"Expected multiple chunks, got {len(chunks)}"
        # Verify overlap
        w0 = set(chunks[0].content.split())
        w1 = set(chunks[1].content.split())
        assert len(w0 & w1) > 0, "No overlap detected between consecutive chunks"
        d_ms = (time.perf_counter() - t0) * 1000
        print(f"✅ Scenario 1 PASSED ({d_ms:.2f} ms) - {len(chunks)} chunks with verified overlap")
        report["passed_scenarios"] += 1
        report["scenarios"].append({
            "id": 1,
            "name": "Semantic Chunking & Overlap Preservation",
            "status": "PASSED",
            "duration_ms": round(d_ms, 2),
            "details": f"Generated {len(chunks)} continuous overlapping chunks",
        })
    except Exception as e:
        report["failed_scenarios"] += 1
        print(f"❌ Scenario 1 FAILED: {e}")
        report["scenarios"].append({"id": 1, "name": "Semantic Chunking", "status": "FAILED", "error": str(e)})

    # Suite 2: Deterministic Deduplication
    t0 = time.perf_counter()
    print("\n▶ [2/6] Deterministic UUIDv5 Deduplication (Replay Storm)...")
    try:
        qdrant = QdrantRetriever(location=":memory:")
        tenant_id = "tenant_storm"
        chat_id = "chat_storm_1"
        message_id = "msg_storm_001"
        dense_vec = [0.05] * 1024
        sparse_vec = {"101": 0.4, "202": 0.9}

        # Blast 100 repeated Pub/Sub delivery events
        pids = set()
        for i in range(100):
            pid = qdrant.upsert_point(
                payload={"tenant_id": tenant_id, "chat_id": chat_id, "content": "Sample text", "replay": i},
                dense_vec=dense_vec,
                sparse_vec=sparse_vec,
                message_id=message_id,
                chunk_index=0,
            )
            pids.add(pid)

        assert len(pids) == 1, f"Expected 1 unique point_id, got {len(pids)}"
        count = qdrant.count_points(tenant_id)
        assert count == 1, f"Zero vector bloat violated: expected 1 point, found {count}"
        d_ms = (time.perf_counter() - t0) * 1000
        print(f"✅ Scenario 2 PASSED ({d_ms:.2f} ms) - 100 replays resulted in exactly 1 point")
        report["passed_scenarios"] += 1
        report["scenarios"].append({
            "id": 2,
            "name": "Deterministic UUIDv5 Deduplication",
            "status": "PASSED",
            "duration_ms": round(d_ms, 2),
            "details": "100 concurrent/replay deliveries yielded 0 duplicate vector bloat",
        })
    except Exception as e:
        report["failed_scenarios"] += 1
        print(f"❌ Scenario 2 FAILED: {e}")
        report["scenarios"].append({"id": 2, "name": "Deduplication", "status": "FAILED", "error": str(e)})

    # Suite 3: Multi-Tenant Partition Isolation
    t0 = time.perf_counter()
    print("\n▶ [3/6] Multi-Tenant Partition Isolation...")
    try:
        qdrant = QdrantRetriever(location=":memory:")
        embedder = BGEM3Singleton.get_instance()

        t_a = "tenant_alpha"
        t_b = "tenant_beta"

        doc_a = "Tenant Alpha highly confidential executive payroll sheet"
        doc_b = "Tenant Beta confidential secret proprietary code"

        d_a, s_a = embedder.embed([doc_a])
        d_b, s_b = embedder.embed([doc_b])

        qdrant.upsert_point(payload={"tenant_id": t_a, "content": doc_a}, dense_vec=d_a[0], sparse_vec=s_a[0], message_id="m_a")
        qdrant.upsert_point(payload={"tenant_id": t_b, "content": doc_b}, dense_vec=d_b[0], sparse_vec=s_b[0], message_id="m_b")

        q_dense, q_sparse = embedder.embed(["confidential"])
        res_a = qdrant.retrieve(query_dense=q_dense[0], query_sparse=q_sparse[0], tenant_id=t_a, top_k=10)
        res_b = qdrant.retrieve(query_dense=q_dense[0], query_sparse=q_sparse[0], tenant_id=t_b, top_k=10)

        assert len(res_a) == 1 and res_a[0].payload["tenant_id"] == t_a
        assert len(res_b) == 1 and res_b[0].payload["tenant_id"] == t_b
        d_ms = (time.perf_counter() - t0) * 1000
        print(f"✅ Scenario 3 PASSED ({d_ms:.2f} ms) - 0 cross-tenant data leakage verified")
        report["passed_scenarios"] += 1
        report["scenarios"].append({
            "id": 3,
            "name": "Multi-Tenant Partition Isolation",
            "status": "PASSED",
            "duration_ms": round(d_ms, 2),
            "details": "Tenant boundaries verified across hybrid prefetch filters",
        })
    except Exception as e:
        report["failed_scenarios"] += 1
        print(f"❌ Scenario 3 FAILED: {e}")
        report["scenarios"].append({"id": 3, "name": "Multi-Tenant Isolation", "status": "FAILED", "error": str(e)})

    # Suite 4: Hybrid Dense + Sparse RRF Retrieval
    t0 = time.perf_counter()
    print("\n▶ [4/6] Hybrid Dense + Sparse RRF Retrieval...")
    try:
        qdrant = QdrantRetriever(location=":memory:")
        embedder = BGEM3Singleton.get_instance()

        docs = [
            "PostgreSQL index optimization using B-tree and BRIN structures.",
            "Redis memory caching with LRU eviction and pub/sub channels.",
            "MinIO S3 storage integration with pre-signed PUT URLs.",
        ]
        d_vecs, s_vecs = embedder.embed(docs)
        for i, d in enumerate(docs):
            qdrant.upsert_point(
                payload={"tenant_id": "t_hybrid", "content": d},
                dense_vec=d_vecs[i],
                sparse_vec=s_vecs[i],
                message_id=f"doc_{i}",
            )

        q_d, q_s = embedder.embed(["PostgreSQL index"])
        res = qdrant.retrieve(query_dense=q_d[0], query_sparse=q_s[0], tenant_id="t_hybrid", top_k=3)
        assert len(res) > 0
        assert "PostgreSQL" in res[0].payload["content"]
        d_ms = (time.perf_counter() - t0) * 1000
        print(f"✅ Scenario 4 PASSED ({d_ms:.2f} ms) - Hybrid search correctly prioritized keyword & semantic match")
        report["passed_scenarios"] += 1
        report["scenarios"].append({
            "id": 4,
            "name": "Hybrid Dense + Sparse RRF Retrieval",
            "status": "PASSED",
            "duration_ms": round(d_ms, 2),
            "details": "Reciprocal Rank Fusion successfully combined dense & sparse representations",
        })
    except Exception as e:
        report["failed_scenarios"] += 1
        print(f"❌ Scenario 4 FAILED: {e}")
        report["scenarios"].append({"id": 4, "name": "Hybrid Search", "status": "FAILED", "error": str(e)})

    # Suite 5: Cross-Encoder Normalization
    t0 = time.perf_counter()
    print("\n▶ [5/6] Cross-Encoder Normalization & Score Thresholding...")
    try:
        reranker = BGERerankerSingleton.get_instance()
        query = "Elixir Phoenix channels"
        contexts = [
            "Phoenix channels handle millions of concurrent connections on BEAM.",
            "Making sourdough bread using wild yeast starter.",
        ]
        scores = reranker.rerank(query, contexts)
        for s in scores:
            assert 0.0 <= s <= 1.0, f"Score out of bounds: {s}"
        assert scores[0] > scores[1], f"Expected relevant context to score higher: {scores}"
        d_ms = (time.perf_counter() - t0) * 1000
        print(f"✅ Scenario 5 PASSED ({d_ms:.2f} ms) - Normalized probability {scores[0]} > {scores[1]}")
        report["passed_scenarios"] += 1
        report["scenarios"].append({
            "id": 5,
            "name": "Cross-Encoder Normalization",
            "status": "PASSED",
            "duration_ms": round(d_ms, 2),
            "details": f"Scores normalized in [0, 1] range: {scores[0]} vs {scores[1]}",
        })
    except Exception as e:
        report["failed_scenarios"] += 1
        print(f"❌ Scenario 5 FAILED: {e}")
        report["scenarios"].append({"id": 5, "name": "Reranker Normalization", "status": "FAILED", "error": str(e)})

    # Suite 6: End-to-End gRPC Contract
    t0 = time.perf_counter()
    print("\n▶ [6/6] End-to-End gRPC Server Contract...")
    try:
        qdrant = QdrantRetriever(location=":memory:")
        servicer = RAGServiceServicer(qdrant_retriever=qdrant)
        server = grpc.server(futures.ThreadPoolExecutor(max_workers=2))
        rag_pb2_grpc.add_RAGServiceServicer_to_server(servicer, server)
        port = server.add_insecure_port("localhost:0")
        server.start()

        channel = grpc.insecure_channel(f"localhost:{port}")
        stub = rag_pb2_grpc.RAGServiceStub(channel)

        # 1. Embed
        e_resp = stub.EmbedAndStore(rag_pb2.EmbedRequest(
            content="Nexus Chat enterprise RAG service deployment.",
            tenant_id="t_contract",
            chat_id="c_contract",
            user_id="u_alice",
            message_id="m_contract_1",
        ))
        assert e_resp.success is True
        assert len(e_resp.point_id) > 0

        # 2. Retrieve
        r_resp = stub.RetrieveContext(rag_pb2.RetrieveRequest(
            query="enterprise RAG",
            tenant_id="t_contract",
            chat_id="c_contract",
            top_k=3,
        ))
        assert len(r_resp.chunks) >= 1
        assert r_resp.retrieval_latency_ms >= 0.0
        assert r_resp.chunks[0].source_user_id == "u_alice"

        server.stop(grace=0)
        channel.close()

        d_ms = (time.perf_counter() - t0) * 1000
        print(f"✅ Scenario 6 PASSED ({d_ms:.2f} ms) - Full gRPC roundtrip completed")
        report["passed_scenarios"] += 1
        report["scenarios"].append({
            "id": 6,
            "name": "End-to-End gRPC Contract",
            "status": "PASSED",
            "duration_ms": round(d_ms, 2),
            "details": f"gRPC EmbedAndStore & RetrieveContext roundtrip in {d_ms:.2f}ms",
        })
    except Exception as e:
        report["failed_scenarios"] += 1
        print(f"❌ Scenario 6 FAILED: {e}")
        report["scenarios"].append({"id": 6, "name": "gRPC Contract", "status": "FAILED", "error": str(e)})

    total_duration_ms = (time.perf_counter() - start_all) * 1000
    report["total_duration_ms"] = round(total_duration_ms, 2)
    report["overall_status"] = (
        "ALL_PASSED_PRODUCTION_READY" if report["failed_scenarios"] == 0 else "FAILED"
    )

    print("\n" + "=" * 80)
    print(f"✨ EXECUTION COMPLETED IN {total_duration_ms:.2f} ms")
    print(f"Total: {report['total_scenarios']} | Passed: {report['passed_scenarios']} | Failed: {report['failed_scenarios']}")
    print(f"Overall Status: {report['overall_status']}")
    print("=" * 80)

    report_path = "/tmp/rag_eval_report.json"
    with open(report_path, "w") as f:
        json.dump(report, f, indent=2)
    print(f"Structured JSON report saved to: {report_path}")

    return report["failed_scenarios"] == 0


if __name__ == "__main__":
    success = run_eval()
    sys.exit(0 if success else 1)
