"""
Main entrypoint for nexus-rag service.
Runs:
1. Multi-threaded gRPC server on GRPC_PORT (default 50051)
2. FastAPI HTTP server on HTTP_PORT (default 8000) for Liveness, Readiness & Prometheus Metrics
"""
from concurrent import futures
import logging
import os
import signal
import sys
import time

# Ensure proto directories are in sys.path
proto_dirs = [
    os.path.join(os.path.dirname(__file__), "proto_gen"),
    os.path.join(os.path.dirname(__file__), "../proto_out"),
]
for d in proto_dirs:
    if os.path.isdir(d) and d not in sys.path:
        sys.path.insert(0, d)

import grpc
import rag_pb2_grpc
from fastapi import FastAPI, Response, status
import uvicorn

from app.core.config import GRPC_PORT, HTTP_PORT, GRPC_MAX_WORKERS
from app.grpc_server import RAGServiceServicer

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(name)s] %(levelname)s: %(message)s",
)
logger = logging.getLogger("nexus-rag.main")

# Global server references
_servicer_instance = None
_grpc_server = None

app = FastAPI(title="nexus-rag", version="1.0.0")


@app.get("/health")
def health_check():
    """Liveness probe: verifies process is alive and responsive."""
    return {
        "status": "healthy",
        "service": "nexus-rag",
        "timestamp": int(time.time()),
    }


@app.get("/ready")
def readiness_check(response: Response):
    """Readiness probe: verifies vector store connection."""
    qdrant_ok = False
    if _servicer_instance is not None and _servicer_instance.qdrant is not None:
        try:
            qdrant_ok = _servicer_instance.qdrant.health_check()
        except Exception:
            qdrant_ok = False

    if not qdrant_ok:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {
            "status": "not_ready",
            "service": "nexus-rag",
            "qdrant": "disconnected",
        }

    return {
        "status": "ready",
        "service": "nexus-rag",
        "qdrant": "connected",
        "collection": _servicer_instance.qdrant.collection_name,
    }


@app.get("/metrics")
def metrics():
    """Prometheus exposition format metrics."""
    points_count = 0
    if _servicer_instance is not None and _servicer_instance.qdrant is not None:
        try:
            points_count = _servicer_instance.qdrant.count_points()
        except Exception:
            points_count = 0

    lines = [
        "# HELP rag_qdrant_points_total Total vector points stored in Qdrant.",
        "# TYPE rag_qdrant_points_total gauge",
        f"rag_qdrant_points_total {points_count}",
        "# HELP rag_health_status Health status of the service (1 = healthy).",
        "# TYPE rag_health_status gauge",
        "rag_health_status 1",
    ]
    return Response(content="\n".join(lines) + "\n", media_type="text/plain")


def start_grpc_server(port: int) -> grpc.Server:
    global _servicer_instance, _grpc_server
    server = grpc.server(
        futures.ThreadPoolExecutor(max_workers=GRPC_MAX_WORKERS),
        options=[
            ("grpc.max_send_message_length", 50 * 1024 * 1024),
            ("grpc.max_receive_message_length", 50 * 1024 * 1024),
        ],
    )
    _servicer_instance = RAGServiceServicer()
    rag_pb2_grpc.add_RAGServiceServicer_to_server(_servicer_instance, server)
    server.add_insecure_port(f"0.0.0.0:{port}")
    server.start()
    _grpc_server = server
    logger.info(f"gRPC server listening on port {port}")
    return server


def main():
    grpc_port = int(os.environ.get("GRPC_PORT", GRPC_PORT))
    http_port = int(os.environ.get("PORT", HTTP_PORT))

    grpc_server = start_grpc_server(grpc_port)

    def shutdown_handler(signum, frame):
        logger.info(f"Received signal {signum}, initiating graceful shutdown...")
        if grpc_server:
            grpc_server.stop(grace=5).wait()
            logger.info("gRPC server stopped.")
        sys.exit(0)

    signal.signal(signal.SIGINT, shutdown_handler)
    signal.signal(signal.SIGTERM, shutdown_handler)

    logger.info(f"FastAPI HTTP server starting on port {http_port}...")
    uvicorn.run(app, host="0.0.0.0", port=http_port, log_level="info")


if __name__ == "__main__":
    main()
