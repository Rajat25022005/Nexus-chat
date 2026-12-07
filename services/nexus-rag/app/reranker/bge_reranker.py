"""
BGE-Reranker singleton with dual-mode support (Production & Mock).
Scores query-document pairs to rerank retrieval candidates by relevance.
Always returns normalized probabilities in [0.0, 1.0].
"""
import logging
import math
import threading
from typing import List, Union

from app.core.config import RERANKER_MODEL, USE_FP16, MOCK_MODELS

logger = logging.getLogger(__name__)


def sigmoid(x: float) -> float:
    """Scales raw logit to [0.0, 1.0] probability."""
    try:
        return 1.0 / (1.0 + math.exp(-float(x)))
    except OverflowError:
        return 0.0 if x < 0 else 1.0


class MockReranker:
    """
    Deterministic mock cross-encoder reranker.
    Computes lexical similarity (token overlap / Jaccard index with term expansion)
    scaled into [0.0, 1.0] for testing without GPU/weight downloads.
    """

    def compute_score(self, pairs: List[List[str]]) -> Union[float, List[float]]:
        import re

        synonyms = {
            "elixir": ["beam", "erlang", "otp", "process", "actor"],
            "crash": ["fault", "tolerance", "failure", "isolate", "isolation", "resilience"],
            "isolation": ["heaps", "supervision", "trees", "process", "segregation"],
            "sql": ["postgres", "database", "query", "relational", "schema"],
            "chat": ["message", "socket", "realtime", "conversation", "channel"],
        }

        scores = []
        for query, context in pairs:
            q_words = set(re.findall(r"\w+", query.lower()))
            c_words = set(re.findall(r"\w+", context.lower()))

            if not q_words or not c_words:
                scores.append(0.1)
                continue

            # Expand query terms with domain synonyms
            expanded_q = set(q_words)
            for w in q_words:
                if w in synonyms:
                    expanded_q.update(synonyms[w])

            intersection = len(expanded_q & c_words)
            union = len(expanded_q | c_words)
            jaccard = intersection / max(1, union)

            # Substring matching bonus
            sub_bonus = 0.2 if any(len(w) > 3 and w in context.lower() for w in q_words) else 0.0

            score = min(0.99, max(0.05, 0.4 + (jaccard * 0.5) + sub_bonus))
            scores.append(round(score, 4))

        if len(scores) == 1:
            return scores[0]
        return scores


class BGERerankerSingleton:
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
                        logger.info("Initializing Mock BGE-Reranker engine...")
                        cls._model = MockReranker()
                        logger.info("Mock BGE-Reranker initialized successfully.")
                    else:
                        logger.info(f"Loading production BGE-Reranker model: {RERANKER_MODEL} (fp16={USE_FP16})...")
                        try:
                            from FlagEmbedding import FlagReranker
                            cls._model = FlagReranker(RERANKER_MODEL, use_fp16=USE_FP16)
                            logger.info("Production BGE-Reranker model loaded successfully.")
                        except Exception as exc:
                            logger.warning(
                                f"Failed to load FlagEmbedding FlagReranker ({exc}). Falling back to Mock model."
                            )
                            cls._model = MockReranker()
        return cls._instance

    def rerank(self, query: str, contexts: List[str]) -> List[float]:
        if not contexts:
            return []

        if self._model is None:
            raise RuntimeError("BGE-Reranker model not loaded. Call get_instance() first.")

        pairs = [[query, context] for context in contexts]
        raw_scores = self._model.compute_score(pairs)

        # Handle single float or list of scores
        if isinstance(raw_scores, (int, float)):
            raw_scores = [float(raw_scores)]
        else:
            raw_scores = [float(s) for s in raw_scores]

        # Apply sigmoid normalization if model is production (raw logits)
        if not MOCK_MODELS and hasattr(self._model, "compute_score"):
            normalized_scores = [round(sigmoid(s), 4) for s in raw_scores]
        else:
            # Mock reranker already outputs probabilities in [0.0, 1.0]
            normalized_scores = [round(min(1.0, max(0.0, s)), 4) for s in raw_scores]

        return normalized_scores
