from __future__ import annotations

import hashlib
import importlib.util
import math
import re
from dataclasses import dataclass
from typing import Any

import numpy as np
from rank_bm25 import BM25Okapi
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.models import DocumentChunk, UploadedDocument
from app.memory.session_cache import session_cache
from app.utils.logger import get_logger

logger = get_logger("rag.hybrid")


def _has_pkg(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


_TOKEN_RE = re.compile(r"[a-z0-9]+")


def _tokenize(text: str) -> list[str]:
    return _TOKEN_RE.findall((text or "").lower())


def _hash_embed(text: str, dim: int = 256) -> list[float]:
    """Lightweight deterministic char-trigram + token embedding fallback when SentenceTransformers is not installed."""
    vec = np.zeros(dim, dtype=np.float32)
    tokens = _tokenize(text)
    for tok in tokens:
        h = int(hashlib.blake2b(tok.encode("utf-8"), digest_size=4).hexdigest(), 16)
        vec[h % dim] += 1.0
        if len(tok) >= 3:
            for i in range(len(tok) - 2):
                tri = tok[i : i + 3]
                th = int(hashlib.blake2b(tri.encode("utf-8"), digest_size=4).hexdigest(), 16)
                vec[th % dim] += 0.35
    norm = float(np.linalg.norm(vec))
    if norm > 0:
        vec /= norm
    return vec.tolist()


@dataclass
class RetrievalHit:
    chunk_id: str
    document_id: str
    document_title: str
    chapter: str
    heading: str
    page_number: int
    content: str
    bm25_score: float
    vector_score: float
    rerank_score: float
    final_score: float


class HybridRAGEngine:
    """
    Textbook-grounded Hybrid RAG:
    BM25 Keyword Search + Vector Semantic Search (ChromaDB/SentenceTransformers or local vector adapter)
    -> Reciprocal Rank Fusion + Metadata Boost -> Cross-Encoder / Phrase Reranking.
    """

    def __init__(self):
        self._embedder = None
        self._cross_encoder = None
        self._chroma_client = None
        self._chroma_collection = None

    def engine_status(self) -> dict[str, str]:
        has_chroma = _has_pkg("chromadb")
        has_st = _has_pkg("sentence_transformers")
        return {
            "vector_store": "chromadb" if has_chroma else "local_vector_adapter",
            "embedding_model": (
                get_settings().embedding_model_name
                if has_st
                else "deterministic_hashed_ngram_256d"
            ),
            "reranker": "cross_encoder" if has_st else "lexical_phrase_reranker",
            "keyword_search": "bm25_okapi",
        }

    def _get_chroma_collection(self):
        if not _has_pkg("chromadb"):
            return None
        if self._chroma_collection is not None:
            return self._chroma_collection
        try:
            import chromadb  # type: ignore

            persist_dir = str(get_settings().resolved_chroma_dir)
            self._chroma_client = chromadb.PersistentClient(path=persist_dir)
            self._chroma_collection = self._chroma_client.get_or_create_collection(
                name="liveclass_chunks",
                metadata={"hnsw:space": "cosine"},
            )
        except Exception as exc:
            logger.warning("ChromaDB unavailable, falling back to local vector adapter: %s", exc)
            self._chroma_collection = None
        return self._chroma_collection

    def _embed_texts(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        if _has_pkg("sentence_transformers") and self._embedder is not False:
            try:
                if self._embedder is None:
                    from sentence_transformers import SentenceTransformer  # type: ignore

                    model_name = get_settings().embedding_model_name
                    try:
                        self._embedder = SentenceTransformer(model_name, local_files_only=True)
                    except Exception:
                        self._embedder = SentenceTransformer(model_name)
                embs = self._embedder.encode(texts, normalize_embeddings=True)
                return [e.tolist() for e in embs]
            except Exception as exc:
                self._embedder = False
                logger.warning("SentenceTransformer unavailable, using fallback embeddings: %s", exc)
        return [_hash_embed(t) for t in texts]

    def index_document_chunks(self, db: Session, document: UploadedDocument) -> int:
        chunks = (
            db.query(DocumentChunk)
            .filter(DocumentChunk.document_id == document.id)
            .order_by(DocumentChunk.chunk_index.asc())
            .all()
        )
        if not chunks:
            return 0

        collection = self._get_chroma_collection()
        texts = [f"{c.heading}\n{c.content}".strip() for c in chunks]
        embeddings = self._embed_texts(texts)

        if collection is not None:
            try:
                ids = [c.id for c in chunks]
                metadatas = [
                    {
                        "subject_id": c.subject_id,
                        "document_id": c.document_id,
                        "unit_id": c.unit_id or "",
                        "chapter": c.chapter or "",
                        "page_number": int(c.page_number),
                        "heading": c.heading or "",
                    }
                    for c in chunks
                ]
                collection.upsert(ids=ids, documents=texts, embeddings=embeddings, metadatas=metadatas)
            except Exception as exc:
                logger.warning("ChromaDB upsert error (non-fatal, SQL chunks preserved): %s", exc)

        for c in chunks:
            c.embedding_id = c.id
        db.commit()
        return len(chunks)

    def delete_document_vectors(self, document_id: str) -> None:
        collection = self._get_chroma_collection()
        if collection is not None:
            try:
                collection.delete(where={"document_id": document_id})
            except Exception as exc:
                logger.warning("ChromaDB delete error for document %s: %s", document_id, exc)

    def _rerank_score(self, query: str, passage: str) -> float:
        if _has_pkg("sentence_transformers") and self._cross_encoder is not False:
            try:
                if self._cross_encoder is None:
                    from sentence_transformers import CrossEncoder  # type: ignore

                    try:
                        self._cross_encoder = CrossEncoder(
                            "cross-encoder/ms-marco-MiniLM-L-6-v2", local_files_only=True
                        )
                    except Exception:
                        self._cross_encoder = CrossEncoder("cross-encoder/ms-marco-MiniLM-L-6-v2")
                score = float(self._cross_encoder.predict([(query, passage)])[0])
                return 1.0 / (1.0 + math.exp(-score))
            except Exception:
                self._cross_encoder = False

        q_tokens = _tokenize(query)
        p_tokens = _tokenize(passage)
        if not q_tokens or not p_tokens:
            return 0.0
        q_set = set(q_tokens)
        p_set = set(p_tokens)
        unigram_recall = len(q_set & p_set) / max(1, len(q_set))

        q_bigrams = set(zip(q_tokens, q_tokens[1:]))
        p_bigrams = set(zip(p_tokens, p_tokens[1:]))
        bigram_recall = (len(q_bigrams & p_bigrams) / len(q_bigrams)) if q_bigrams else unigram_recall

        phrase_bonus = 0.2 if query.lower().strip() in passage.lower() else 0.0
        return min(1.0, 0.55 * unigram_recall + 0.35 * bigram_recall + phrase_bonus)

    def retrieve(
        self,
        db: Session,
        subject_id: str | None,
        query: str,
        selected_textbook_id: str | None = None,
        unit_id: str | None = None,
        chapter: str = "",
        top_k: int = 4,
        topic_id: str | None = None,
        subtopic_id: str | None = None,
    ) -> dict[str, Any]:
        cleaned_query = (query or "").strip()
        if not subject_id or not cleaned_query:
            return {"verified_found": False, "hits": [], "cached": False}

        cache_key = (
            f"rag:{subject_id}:{selected_textbook_id or ''}:{unit_id or ''}:"
            f"{topic_id or ''}:{subtopic_id or ''}:{hashlib.sha1(cleaned_query.encode()).hexdigest()[:16]}"
        )
        cached = session_cache.get_json(cache_key)
        if cached is not None:
            cached["cached"] = True
            return cached

        rows = (
            db.query(DocumentChunk, UploadedDocument.title)
            .join(UploadedDocument, UploadedDocument.id == DocumentChunk.document_id)
            .filter(DocumentChunk.subject_id == subject_id)
            .all()
        )
        if not rows:
            return {"verified_found": False, "hits": [], "cached": False}

        chunks = [r[0] for r in rows]
        doc_titles = {r[0].document_id: r[1] for r in rows}

        # 1. BM25 Keyword Search
        tokenized_corpus = [_tokenize(f"{c.heading} {c.content}") for c in chunks]
        bm25 = BM25Okapi(tokenized_corpus)
        q_tokens = _tokenize(cleaned_query)
        bm25_raw = bm25.get_scores(q_tokens) if q_tokens else np.zeros(len(chunks))
        max_bm25 = float(np.max(bm25_raw)) if len(bm25_raw) > 0 else 0.0
        bm25_norm = [float(s / max_bm25) if max_bm25 > 0 else 0.0 for s in bm25_raw]

        # 2. Vector Semantic Search (ChromaDB or local deterministic vector cosine)
        vector_scores: dict[str, float] = {}
        collection = self._get_chroma_collection()
        query_emb = self._embed_texts([cleaned_query])[0]
        if collection is not None:
            try:
                res = collection.query(
                    query_embeddings=[query_emb],
                    n_results=min(12, len(chunks)),
                    where={"subject_id": subject_id},
                )
                ids = (res.get("ids") or [[]])[0]
                dists = (res.get("distances") or [[]])[0]
                for cid, dist in zip(ids, dists):
                    vector_scores[cid] = max(0.0, 1.0 - float(dist))
            except Exception:
                vector_scores = {}

        if not vector_scores:
            chunk_texts = [f"{c.heading} {c.content}" for c in chunks]
            chunk_embs = self._embed_texts(chunk_texts)
            q_vec = np.array(query_emb, dtype=np.float32)
            for c, emb in zip(chunks, chunk_embs):
                c_vec = np.array(emb, dtype=np.float32)
                if c_vec.shape == q_vec.shape:
                    vector_scores[c.id] = max(0.0, float(np.dot(q_vec, c_vec)))
                else:
                    hq = np.array(_hash_embed(cleaned_query), dtype=np.float32)
                    hc = np.array(_hash_embed(f"{c.heading} {c.content}"), dtype=np.float32)
                    vector_scores[c.id] = max(0.0, float(np.dot(hq, hc)))

        # 3. Hybrid Combination + Metadata Priority Boost
        bm25_ranked = sorted(range(len(chunks)), key=lambda i: bm25_norm[i], reverse=True)
        vec_ranked = sorted(range(len(chunks)), key=lambda i: vector_scores.get(chunks[i].id, 0.0), reverse=True)
        bm25_rank_pos = {idx: rank + 1 for rank, idx in enumerate(bm25_ranked)}
        vec_rank_pos = {idx: rank + 1 for rank, idx in enumerate(vec_ranked)}

        candidates: list[RetrievalHit] = []
        for idx, c in enumerate(chunks):
            rrf = (1.0 / (60 + bm25_rank_pos[idx])) + (1.0 / (60 + vec_rank_pos[idx]))
            b_score = bm25_norm[idx]
            v_score = vector_scores.get(c.id, 0.0)
            boost = 0.0
            if selected_textbook_id and c.document_id == selected_textbook_id:
                boost += 0.15
            if unit_id and c.unit_id == unit_id:
                boost += 0.08
            if topic_id and getattr(c, "topic_id", None) == topic_id:
                boost += 0.14
            if subtopic_id and getattr(c, "subtopic_id", None) == subtopic_id:
                boost += 0.18
            if chapter and c.chapter and chapter.lower() in c.chapter.lower():
                boost += 0.08

            pre_score = 0.45 * b_score + 0.40 * v_score + 5.0 * rrf + boost
            candidates.append(
                RetrievalHit(
                    chunk_id=c.id,
                    document_id=c.document_id,
                    document_title=doc_titles.get(c.document_id, "Uploaded Document"),
                    chapter=c.chapter or "",
                    heading=c.heading or "",
                    page_number=int(c.page_number),
                    content=c.content,
                    bm25_score=round(b_score, 4),
                    vector_score=round(v_score, 4),
                    rerank_score=0.0,
                    final_score=pre_score,
                )
            )

        candidates.sort(key=lambda h: h.final_score, reverse=True)
        shortlist = candidates[: max(top_k * 2, 8)]

        # 4. Cross-Encoder / Phrase Reranking & Deduplication
        for hit in shortlist:
            hit.rerank_score = round(self._rerank_score(cleaned_query, f"{hit.heading} {hit.content}"), 4)
            hit.final_score = round(0.45 * hit.rerank_score + 0.30 * hit.bm25_score + 0.25 * hit.vector_score, 4)

        shortlist.sort(key=lambda h: h.final_score, reverse=True)

        deduped: list[dict[str, Any]] = []
        seen_prefixes: set[str] = set()
        for hit in shortlist:
            # Filter low-relevance noise so we never return unrelated citations merely from unit proximity
            if hit.final_score < 0.22 or (hit.rerank_score < 0.14 and hit.bm25_score < 0.22):
                continue
            sig = hit.content[:120].lower()
            if sig in seen_prefixes:
                continue
            seen_prefixes.add(sig)
            deduped.append(
                {
                    "chunk_id": hit.chunk_id,
                    "document_id": hit.document_id,
                    "document_title": hit.document_title,
                    "chapter": hit.chapter,
                    "heading": hit.heading,
                    "page_number": hit.page_number,
                    "excerpt": hit.content,
                    "bm25_score": hit.bm25_score,
                    "vector_score": hit.vector_score,
                    "rerank_score": hit.rerank_score,
                    "final_score": hit.final_score,
                    "verified": True,
                }
            )
            if len(deduped) >= top_k:
                break

        result = {
            "verified_found": len(deduped) > 0,
            "hits": deduped,
            "cached": False,
        }
        session_cache.set_json(cache_key, result, ttl_sec=900)
        return result


hybrid_rag = HybridRAGEngine()
