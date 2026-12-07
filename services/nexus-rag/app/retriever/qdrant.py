"""
Qdrant vector store client for hybrid retrieval and idempotent storage.
Supports:
- Dense + Sparse hybrid vector search with Reciprocal Rank Fusion (RRF)
- Deterministic UUIDv5 point ID deduplication
- Automatic tenant payload schema indexing (is_tenant=True)
- Resilient non-blocking connection lifecycle (in-memory, local, or cloud)
"""
import hashlib
import logging
import uuid
from typing import Dict, List, Optional, Tuple, Union

from qdrant_client import QdrantClient, models
from qdrant_client.http.models import (
    Distance,
    VectorParams,
    SparseVectorParams,
    SparseVector,
    PointStruct,
    Filter,
    FieldCondition,
    MatchValue,
    Prefetch,
    KeywordIndexParams,
    PayloadSchemaType,
)

from app.core.config import (
    QDRANT_HOST,
    QDRANT_PORT,
    QDRANT_COLLECTION,
    QDRANT_API_KEY,
    QDRANT_LOCATION,
)

logger = logging.getLogger(__name__)


def generate_point_id(
    tenant_id: str,
    chat_id: str,
    message_id: str,
    chunk_index: int = 0,
    content_fallback: str = "",
) -> str:
    """
    Generates a deterministic UUIDv5 identifier for a message chunk.
    Guarantees that re-embedding the same message updates the point idempotently.
    """
    effective_msg_id = message_id
    if not effective_msg_id:
        # Fallback to SHA256 content hash if message_id is absent
        content_hash = hashlib.sha256(content_fallback.encode("utf-8")).hexdigest()[:16]
        effective_msg_id = f"gen_{content_hash}"

    seed = f"{tenant_id}:{chat_id}:{effective_msg_id}:{chunk_index}"
    return str(uuid.uuid5(uuid.NAMESPACE_DNS, seed))


class QdrantRetriever:
    def __init__(self, location: Optional[str] = None):
        self.collection_name = QDRANT_COLLECTION
        self._location = location if location is not None else QDRANT_LOCATION
        self.client: Optional[QdrantClient] = None
        self._connected = False

        self._init_client()

    def _init_client(self):
        try:
            if self._location:
                logger.info(f"Initializing Qdrant client with location='{self._location}'...")
                self.client = QdrantClient(location=self._location)
            else:
                logger.info(f"Connecting to Qdrant at {QDRANT_HOST}:{QDRANT_PORT}...")
                connect_kwargs = {"host": QDRANT_HOST, "port": QDRANT_PORT}
                if QDRANT_API_KEY:
                    connect_kwargs["api_key"] = QDRANT_API_KEY
                if "cloud.qdrant.io" in QDRANT_HOST:
                    connect_kwargs["https"] = True
                self.client = QdrantClient(**connect_kwargs)

            self._ensure_collection()
            self._connected = True
            logger.info(f"Qdrant successfully connected. Collection: {self.collection_name}")
        except Exception as exc:
            self._connected = False
            logger.warning(
                f"Qdrant connection not ready during initialization: {exc}. Will retry on demand."
            )

    def _ensure_connected(self) -> bool:
        if self._connected and self.client is not None:
            return True
        self._init_client()
        return self._connected

    def _ensure_collection(self):
        """Create collection and provision payload keyword schema indexes."""
        if self.client is None:
            return

        exists = self.client.collection_exists(self.collection_name)
        if not exists:
            logger.info(f"Creating collection '{self.collection_name}' in Qdrant...")
            self.client.create_collection(
                collection_name=self.collection_name,
                vectors_config={
                    "dense": VectorParams(size=1024, distance=Distance.COSINE)
                },
                sparse_vectors_config={
                    "sparse": SparseVectorParams()
                },
            )
            logger.info(f"Collection '{self.collection_name}' created.")

        # Provision payload keyword schema indexes for low-latency multi-tenant filtering
        try:
            # Tenant ID partition index
            self.client.create_payload_index(
                collection_name=self.collection_name,
                field_name="tenant_id",
                field_schema=KeywordIndexParams(type="keyword", is_tenant=True),
            )
            # Scoping indexes
            for field in ["chat_id", "group_id", "workspace_id", "user_id", "message_id"]:
                self.client.create_payload_index(
                    collection_name=self.collection_name,
                    field_name=field,
                    field_schema=PayloadSchemaType.KEYWORD,
                )
            logger.info("Payload schema indexes verified successfully.")
        except Exception as e:
            # Local in-memory qdrant logs a benign warning regarding payload indexes
            logger.debug(f"Payload index initialization notice: {e}")

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _to_dense_list(vec) -> List[float]:
        return vec.tolist() if hasattr(vec, "tolist") else list(vec)

    @staticmethod
    def _convert_sparse(sparse_dict: Dict) -> Tuple[List[int], List[float]]:
        indices = []
        values = []
        for k, v in sparse_dict.items():
            try:
                indices.append(int(k))
                values.append(float(v))
            except (ValueError, TypeError):
                continue
        return indices, values

    # ------------------------------------------------------------------
    # Write Path: Idempotent Upsert
    # ------------------------------------------------------------------

    def upsert_point(
        self,
        payload: dict,
        dense_vec,
        sparse_vec: Dict,
        message_id: str = "",
        chunk_index: int = 0,
    ) -> str:
        """
        Upserts a point with deterministic UUIDv5 identifier.
        Guarantees zero duplicate points on message replays or edits.
        """
        if not self._ensure_connected():
            raise RuntimeError("Qdrant vector store is unreachable")

        tenant_id = payload.get("tenant_id", "")
        chat_id = payload.get("chat_id", "")
        content = payload.get("content", "")

        point_id = generate_point_id(
            tenant_id=tenant_id,
            chat_id=chat_id,
            message_id=message_id or payload.get("message_id", ""),
            chunk_index=chunk_index,
            content_fallback=content,
        )

        payload["point_id"] = point_id
        payload["chunk_index"] = chunk_index
        if message_id and "message_id" not in payload:
            payload["message_id"] = message_id

        sparse_indices, sparse_values = self._convert_sparse(sparse_vec)
        # Ensure sparse vector has at least 1 valid dimension
        if not sparse_indices:
            sparse_indices = [0]
            sparse_values = [0.0]

        point = PointStruct(
            id=point_id,
            vector={
                "dense": self._to_dense_list(dense_vec),
                "sparse": SparseVector(
                    indices=sparse_indices,
                    values=sparse_values,
                ),
            },
            payload=payload,
        )

        self.client.upsert(
            collection_name=self.collection_name,
            points=[point],
        )
        logger.debug(f"Upserted point {point_id} into {self.collection_name}")
        return point_id

    # ------------------------------------------------------------------
    # Read Path: Hybrid Search (Dense + Sparse with RRF)
    # ------------------------------------------------------------------

    def retrieve(
        self,
        query_dense,
        query_sparse: Dict,
        tenant_id: str,
        group_id: str = "",
        chat_id: str = "",
        workspace_id: str = "",
        top_k: int = 30,
    ) -> List[models.ScoredPoint]:
        if not self._ensure_connected():
            raise RuntimeError("Qdrant vector store is unreachable")

        # Multi-tenant isolation filter: tenant_id is mandatory
        filter_conditions = [
            FieldCondition(key="tenant_id", match=MatchValue(value=tenant_id))
        ]
        if group_id:
            filter_conditions.append(FieldCondition(key="group_id", match=MatchValue(value=group_id)))
        if chat_id:
            filter_conditions.append(FieldCondition(key="chat_id", match=MatchValue(value=chat_id)))
        if workspace_id:
            filter_conditions.append(FieldCondition(key="workspace_id", match=MatchValue(value=workspace_id)))

        query_filter = Filter(must=filter_conditions)
        dense_list = self._to_dense_list(query_dense)
        sparse_indices, sparse_values = self._convert_sparse(query_sparse)

        # 1. Attempt hybrid search with Reciprocal Rank Fusion (RRF)
        # CRITICAL: filter must be passed to both Prefetch queries to enforce strict multi-tenant isolation
        if sparse_indices and len(sparse_indices) > 0:
            try:
                results = self.client.query_points(
                    collection_name=self.collection_name,
                    prefetch=[
                        Prefetch(
                            query=dense_list,
                            using="dense",
                            filter=query_filter,
                            limit=top_k,
                        ),
                        Prefetch(
                            query=SparseVector(
                                indices=sparse_indices,
                                values=sparse_values,
                            ),
                            using="sparse",
                            filter=query_filter,
                            limit=top_k,
                        ),
                    ],
                    query=models.FusionQuery(fusion=models.Fusion.RRF),
                    query_filter=query_filter,
                    limit=top_k,
                    with_payload=True,
                )
                logger.debug(f"Hybrid search returned {len(results.points)} candidates")
                return results.points
            except Exception as e:
                logger.warning(f"Hybrid query_points failed ({e}). Falling back to dense-only.")

        # 2. Fallback: dense-only search
        try:
            search_result = self.client.search(
                collection_name=self.collection_name,
                query_vector=("dense", dense_list),
                query_filter=query_filter,
                limit=top_k,
                with_payload=True,
            )
            logger.debug(f"Dense-only search returned {len(search_result)} candidates")
            return search_result
        except Exception as e:
            logger.error(f"Dense search failed: {e}", exc_info=True)
            raise

    # ------------------------------------------------------------------
    # Health Check & Inspection
    # ------------------------------------------------------------------

    def health_check(self) -> bool:
        """Returns True if Qdrant is connected and collection is accessible."""
        try:
            if not self._ensure_connected():
                return False
            return self.client.collection_exists(self.collection_name)
        except Exception as exc:
            logger.warning(f"Qdrant health check failed: {exc}")
            self._connected = False
            return False

    def count_points(self, tenant_id: str = "") -> int:
        """Counts total points in collection, optionally filtered by tenant_id."""
        if not self._ensure_connected():
            return 0
        try:
            query_filter = None
            if tenant_id:
                query_filter = Filter(must=[FieldCondition(key="tenant_id", match=MatchValue(value=tenant_id))])
            res = self.client.count(
                collection_name=self.collection_name,
                count_filter=query_filter,
                exact=True,
            )
            return res.count
        except Exception:
            return 0
