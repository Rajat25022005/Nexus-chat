"""
Semantic and recursive text chunking for nexus-rag.
Breaks down long documents and chat messages into overlapping chunks
preserving semantic boundaries (paragraphs, sentences, words).
"""
import re
from typing import List, NamedTuple


class TextChunk(NamedTuple):
    content: str
    chunk_index: int
    total_chunks: int
    start_char: int
    end_char: int


class RecursiveTokenChunker:
    """
    Splits text recursively using hierarchical separators.
    Default max chunk size ~512 tokens (~2048 chars), overlap ~64 tokens (~256 chars).
    """

    def __init__(
        self,
        chunk_size: int = 2048,
        chunk_overlap: int = 256,
        separators: List[str] = None,
    ):
        if chunk_overlap >= chunk_size:
            raise ValueError("chunk_overlap must be strictly less than chunk_size")

        self.chunk_size = chunk_size
        self.chunk_overlap = chunk_overlap
        self.separators = separators or [
            "\n\n",  # Paragraphs
            "\n",    # Lines
            ". ",    # Sentences
            "? ",
            "! ",
            "; ",
            " ",     # Words
            "",      # Characters
        ]

    def split_text(self, text: str) -> List[TextChunk]:
        """
        Splits input text into a list of TextChunk objects.
        """
        stripped = text.strip()
        if not stripped:
            return []

        # If text is already within chunk size limit, return single chunk
        if len(stripped) <= self.chunk_size:
            return [
                TextChunk(
                    content=stripped,
                    chunk_index=0,
                    total_chunks=1,
                    start_char=0,
                    end_char=len(stripped),
                )
            ]

        raw_chunks = self._recursive_split(stripped, self.separators)
        
        # Merge small adjacent chunks up to chunk_size with overlap
        merged_pieces = self._merge_splits(raw_chunks)
        total = len(merged_pieces)

        chunks = []
        cursor = 0
        for i, piece in enumerate(merged_pieces):
            start = text.find(piece, cursor)
            if start == -1:
                start = cursor
            end = start + len(piece)
            cursor = max(cursor, start + 1)
            chunks.append(
                TextChunk(
                    content=piece,
                    chunk_index=i,
                    total_chunks=total,
                    start_char=start,
                    end_char=end,
                )
            )

        return chunks

    def _recursive_split(self, text: str, separators: List[str]) -> List[str]:
        final_chunks = []
        separator = separators[-1]
        new_separators = []

        for i, sep in enumerate(separators):
            if sep == "":
                separator = ""
                break
            if sep in text:
                separator = sep
                new_separators = separators[i + 1:]
                break

        splits = text.split(separator) if separator else list(text)

        good_splits = []
        for s in splits:
            if not s:
                continue
            if len(s) < self.chunk_size:
                good_splits.append(s)
            else:
                if new_separators:
                    other_info = self._recursive_split(s, new_separators)
                    good_splits.extend(other_info)
                else:
                    good_splits.append(s)

        return good_splits

    def _merge_splits(self, splits: List[str]) -> List[str]:
        docs = []
        current_doc = []
        total = 0

        for d in splits:
            _len = len(d)
            if total + _len + (len(current_doc) if current_doc else 0) > self.chunk_size:
                if current_doc:
                    doc = " ".join(current_doc).strip()
                    if doc:
                        docs.append(doc)
                    # For overlap, retain suffix tokens/words from the doc just emitted
                    overlap_words = []
                    overlap_len = 0
                    for word in reversed(doc.split()):
                        if overlap_len + len(word) + 1 <= self.chunk_overlap:
                            overlap_words.insert(0, word)
                            overlap_len += len(word) + 1
                        else:
                            break
                    current_doc = overlap_words
                    total = sum(len(w) for w in current_doc) + len(current_doc)
            current_doc.append(d)
            total += _len + 1

        if current_doc:
            doc = " ".join(current_doc).strip()
            if doc:
                docs.append(doc)

        return docs
