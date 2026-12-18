from __future__ import annotations

from typing import Any

import numpy as np
from sqlalchemy.orm import Session

from app.database.models import LatencyMetric

STAGES = ("stt", "concept_alignment", "rag_retrieval", "visualization", "end_to_end")


def record_latency(
    db: Session,
    stage: str,
    duration_ms: float,
    session_id: str | None = None,
) -> None:
    if duration_ms < 0:
        return
    db.add(
        LatencyMetric(
            session_id=session_id,
            stage=stage,
            duration_ms=round(float(duration_ms), 2),
        )
    )
    db.commit()


def compute_latency_summary(db: Session, session_id: str | None = None) -> dict[str, Any]:
    """Computes genuine p50, p95, and average latencies per pipeline stage from recorded measurements."""
    summary: dict[str, Any] = {}
    for stage in STAGES:
        q = db.query(LatencyMetric.duration_ms).filter(LatencyMetric.stage == stage)
        if session_id:
            q = q.filter(LatencyMetric.session_id == session_id)
        values = [float(r[0]) for r in q.all()]
        count = len(values)
        if count == 0:
            summary[stage] = {"count": 0, "p50_ms": None, "p95_ms": None, "avg_ms": None}
        else:
            arr = np.array(values, dtype=np.float64)
            summary[stage] = {
                "count": count,
                "p50_ms": round(float(np.percentile(arr, 50)), 2),
                "p95_ms": round(float(np.percentile(arr, 95)), 2) if count >= 2 else round(float(arr[0]), 2),
                "avg_ms": round(float(np.mean(arr)), 2),
            }
    return summary
