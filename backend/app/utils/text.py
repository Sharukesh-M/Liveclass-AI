from __future__ import annotations

import re
from collections import Counter

_STOPWORDS = {
    "the", "is", "are", "was", "were", "a", "an", "and", "or", "but", "in", "on", "at",
    "to", "for", "of", "with", "by", "from", "as", "that", "this", "these", "those",
    "it", "its", "we", "you", "they", "can", "will", "be", "have", "has", "had",
    "so", "today", "now", "let", "see", "look", "here", "there", "also", "then",
    "which", "what", "when", "where", "how", "why", "if", "not", "more", "very",
}


def extract_keywords(text: str, top_n: int = 8) -> list[str]:
    words = re.findall(r"[A-Za-z][A-Za-z0-9\-]{2,}", text or "")
    filtered = [w.lower() for w in words if w.lower() not in _STOPWORDS]
    counts = Counter(filtered)
    return [word for word, _ in counts.most_common(top_n)]
