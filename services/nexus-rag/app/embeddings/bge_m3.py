"""
BGE-M3 embedding model singleton with dual-mode support (Production & Mock).
Produces dense (1024d) + sparse (lexical weight) vectors for hybrid retrieval.
"""
import hashlib
import logging
import threading
from typing import Dict, List, Tuple
import numpy as np

from app.core.config import EMBEDDING_MODEL, USE_FP16, MOCK_MODELS

logger = logging.getLogger(__name__)


class MockBGEM3Model:
    """
    Deterministic mock embedding model for CI, local development, and unit testing.
    Produces valid 1024-dimensional normalized dense vectors and lexical sparse weights
    without requiring PyTorch or HuggingFace weight downloads.
    """

    def __init__(self, dim: int = 1024):
        self.dim = dim

    def encode(
        self,
        texts: List[str],
        return_dense: bool = True,
        return_sparse: bool = True,
        return_colbert_vecs: bool = False,
    ) -> Dict:
        dense_vecs = []
        lexical_weights = []

        for text in texts:
            # Deterministic dense vector generated via pseudo-random hash projection
            words = text.lower().split()
            vec = np.zeros(self.dim, dtype=np.float32)

            for w in words:
                h = int(hashlib.md5(w.encode("utf-8")).hexdigest(), 16)
                idx = h % self.dim
                sign = 1.0 if ((h >> 16) % 2 == 0) else -1.0
                vec[idx] += sign

            # Normalize to unit sphere (L2 norm)
            norm = np.linalg.norm(vec)
            if norm > 0:
                vec = vec / norm
            else:
                # Fallback for empty/whitespace string
                vec[0] = 1.0

            dense_vecs.append(vec)

            # Lexical sparse weights: map token hash to normalized frequency
            sparse_dict = {}
            total_words = max(1, len(words))
            for w in words:
                token_id = int(hashlib.md5(w.encode("utf-8")).hexdigest()[:6], 16) % 30000
                sparse_dict[str(token_id)] = round(sparse_dict.get(str(token_id), 0.0) + (1.0 / total_words), 4)

            lexical_weights.append(sparse_dict)

        return {
            "dense_vecs": np.array(dense_vecs, dtype=np.float32),
            "lexical_weights": lexical_weights,
        }


class BGEM3Singleton:
    _instance = None
    _model = None
    _lock = threading.Lock()

    @classmethod
    def get_instance(cls):
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = cls()
                    if MOCK_MODELS:
                        logger.info("Initializing Mock BGE-M3 embedding engine...")
                        cls._model = MockBGEM3Model(dim=1024)
                        logger.info("Mock BGE-M3 initialized successfully.")
                    else:
                        logger.info(f"Loading production BGE-M3 model: {EMBEDDING_MODEL} (fp16={USE_FP16})...")
                        try:
                            from FlagEmbedding import BGEM3FlagModel
                            cls._model = BGEM3FlagModel(EMBEDDING_MODEL, use_fp16=USE_FP16)
                            logger.info("Production BGE-M3 model loaded successfully.")
                        except Exception as exc:
                            logger.warning(
                                f"Failed to load FlagEmbedding BGE-M3 ({exc}). Falling back to Mock model."
                            )
                            cls._model = MockBGEM3Model(dim=1024)
        return cls._instance

    def embed(self, texts: List[str]) -> Tuple[np.ndarray, List[Dict[str, float]]]:
        if not texts:
            raise ValueError("Cannot embed empty text list")

        if self._model is None:
            raise RuntimeError("BGE-M3 model not loaded. Call get_instance() first.")

        embeddings = self._model.encode(
            texts,
            return_dense=True,
            return_sparse=True,
            return_colbert_vecs=False,
        )
        return embeddings["dense_vecs"], embeddings["lexical_weights"]
