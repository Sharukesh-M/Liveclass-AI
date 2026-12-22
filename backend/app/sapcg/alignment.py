from __future__ import annotations

import re
import time
from datetime import datetime, timezone
from typing import Any

import numpy as np
from sqlalchemy.orm import Session

from app.database.models import (
    ConceptAlignmentEvidence,
    ConceptCoverageHistory,
    ConceptNode,
    ConceptRelationship,
    LectureConceptMapping,
    LectureSession,
    SectionConceptProgress,
    Topic,
    UnclassifiedConceptSuggestion,
)
from app.ptavo.intent import INTENT_TO_CONTENT_TYPE
from app.ptavo.state_engine import compute_next_teaching_state, map_coverage_to_teaching, map_teaching_to_coverage
from app.rag.hybrid_rag import hybrid_rag
from app.utils.logger import get_logger
from app.utils.metrics import record_latency

logger = get_logger("sapcg.alignment")

_TOKEN_RE = re.compile(r"[a-z0-9]+")

# Rhetorical transition cues indicating a teacher-established relationship
_RELATION_CUES: tuple[tuple[str, str], ...] = (
    ("depends on", "depends_on"),
    ("requires", "requires"),
    ("leads to", "leads_to"),
    ("causes", "causes"),
    ("results in", "leads_to"),
    ("extends", "extends"),
    ("builds on", "builds_on"),
    ("compared to", "contrasts_with"),
    ("differs from", "contrasts_with"),
    ("versus", "contrasts_with"),
    ("part of", "part_of"),
    ("uses", "uses"),
)


def _tokens(text: str) -> list[str]:
    return [t for t in _TOKEN_RE.findall((text or "").lower()) if len(t) > 2]


def _score_concept_match(
    transcript_window: str,
    rag_context_text: str,
    concept: ConceptNode,
    transcript_vec: np.ndarray,
    concept_vec: np.ndarray,
) -> float:
    """
    Computes calibrated alignment confidence in [0, 1] using:
    1. Semantic embedding cosine similarity (SentenceTransformer or local 256-D adapter)
    2. Phrase/title coverage in transcript
    3. Contextual supporting evidence overlap (subtopic + description + keywords + RAG)
    Simple single-keyword mention alone cannot achieve High confidence.
    """
    cosine = 0.0
    if transcript_vec.shape == concept_vec.shape and np.linalg.norm(transcript_vec) > 0 and np.linalg.norm(concept_vec) > 0:
        cosine = max(0.0, float(np.dot(transcript_vec, concept_vec)))

    t_lower = (transcript_window or "").lower()
    title_lower = (concept.title or "").lower().strip()
    title_tokens = set(_tokens(concept.title))
    t_tokens = set(_tokens(transcript_window))
    rag_tokens = set(_tokens(rag_context_text))
    kw_tokens = set(k.lower() for k in (concept.keywords or [])) | set(_tokens(concept.description))

    title_phrase_hit = 1.0 if title_lower and title_lower in t_lower else 0.0
    title_overlap = (len(title_tokens & t_tokens) / max(1, len(title_tokens))) if title_tokens else 0.0
    # Score context overlap strictly from teacher transcript tokens (never let untaught textbook RAG hits inflate coverage)
    context_overlap = (len(kw_tokens & t_tokens) / max(1, min(8, len(kw_tokens)))) if kw_tokens else 0.0

    word_count = len((transcript_window or "").split())
    depth_factor = min(1.0, word_count / 24.0)

    raw = (
        0.42 * cosine
        + 0.28 * max(title_phrase_hit, title_overlap)
        + 0.20 * context_overlap
        + 0.10 * depth_factor
    )

    # Penalize isolated brief mentions so single keywords stay Low/Medium
    if word_count < 8 and title_phrase_hit == 0.0:
        raw *= 0.65

    return round(max(0.0, min(1.0, raw)), 3)


def _sync_topic_coverage(db: Session, concept: ConceptNode) -> None:
    if not concept.topic_id:
        return
    topic = db.query(Topic).filter(Topic.id == concept.topic_id).first()
    if not topic:
        return
    mapped = (
        "covered"
        if concept.coverage_state == "covered"
        else "partially_covered"
        if concept.coverage_state == "partial"
        else "not_covered"
    )
    topic.coverage_status = mapped
    topic.is_estimated_coverage = not concept.is_teacher_confirmed


def _propagate_parent_progress(db: Session, child_node: ConceptNode, session_id: str) -> None:
    """
    Propagates subtopic completion upward to its parent topic node.
    Parent becomes 'covered' ONLY when ALL its approved children are 'covered'.
    """
    if not child_node.parent_concept_id:
        return
    parent = db.query(ConceptNode).filter(ConceptNode.id == child_node.parent_concept_id).first()
    if not parent:
        return
    siblings = (
        db.query(ConceptNode)
        .filter(ConceptNode.parent_concept_id == parent.id, ConceptNode.is_approved.is_(True))
        .all()
    )
    if not siblings:
        return
    states = [s.coverage_state or "pending" for s in siblings]
    prev_parent = parent.coverage_state or "pending"
    if all(st == "covered" for st in states):
        new_parent = "covered"
        new_teach = "COMPLETED"
    elif any(st in ("partial", "covered") for st in states):
        new_parent = "partial"
        new_teach = "PARTIALLY_COVERED"
    else:
        return

    if new_parent != prev_parent and not (prev_parent == "covered" and new_parent == "partial"):
        parent.coverage_state = new_parent
        parent.teaching_state = new_teach
        db.add(
            ConceptCoverageHistory(
                concept_id=parent.id,
                session_id=session_id,
                previous_state=prev_parent,
                new_state=new_parent,
                reason=f"Propagated from child subtopic '{child_node.title}'",
                changed_by="system_high_conf",
            )
        )
        _sync_topic_coverage(db, parent)


def _upsert_section_concept_progress(
    db: Session,
    session: LectureSession,
    node: ConceptNode,
    score: float,
    timestamp_sec: float,
    transcript_segment_id: str | None,
) -> None:
    """Tracks independent per-section concept progress without mixing across sections."""
    if not getattr(session, "section_id", None):
        return
    row = (
        db.query(SectionConceptProgress)
        .filter(
            SectionConceptProgress.section_id == session.section_id,
            SectionConceptProgress.concept_id == node.id,
        )
        .first()
    )
    if row is None:
        row = SectionConceptProgress(
            section_id=session.section_id,
            subject_id=session.subject_id or node.subject_id,
            concept_id=node.id,
            coverage_state=node.coverage_state or "partial",
            teaching_state=getattr(node, "teaching_state", "INTRODUCED") or "INTRODUCED",
            confidence_score=score,
            evidence_count=1,
            evidence_timestamps=[
                {
                    "session_id": session.id,
                    "timestamp_sec": timestamp_sec,
                    "transcript_segment_id": transcript_segment_id,
                    "confidence": score,
                }
            ],
            last_session_id=session.id,
            last_discussed_at=datetime.now(timezone.utc),
        )
        db.add(row)
    else:
        row.evidence_count = (row.evidence_count or 0) + 1
        row.confidence_score = max(float(row.confidence_score or 0.0), score)
        row.last_session_id = session.id
        row.last_discussed_at = datetime.now(timezone.utc)
        stamps = list(row.evidence_timestamps or [])
        stamps.append(
            {
                "session_id": session.id,
                "timestamp_sec": timestamp_sec,
                "transcript_segment_id": transcript_segment_id,
                "confidence": score,
            }
        )
        row.evidence_timestamps = stamps[-25:]
        if node.coverage_state in ("partial", "covered") and not (
            row.coverage_state == "covered" and node.coverage_state == "partial"
        ):
            row.coverage_state = node.coverage_state
            row.teaching_state = getattr(node, "teaching_state", row.teaching_state) or row.teaching_state


def _evaluate_target_coverage_state(
    concept: ConceptNode,
    transcript_window: str,
    rag_hits: list[dict[str, Any]],
) -> str:
    """
    Module D rule: A simple keyword mention must NOT mark a concept as covered.
    - 'pending': Short/uncertain mention without substantive explanation.
    - 'partial': First substantive contextual segment (>= 12 words).
    - 'covered': Requires >= 2 distinct evidence segments (>= 18 words) OR >= 40 words
      of substantive explanation with supporting textbook evidence (or teacher confirmation).
    """
    word_count = len((transcript_window or "").split())
    next_evidence_count = (concept.evidence_count or 0) + 1
    has_substantive_explanation = word_count >= 40 and len(rag_hits) >= 1
    if concept.coverage_state == "covered":
        return "covered"
    if next_evidence_count >= 2 and word_count >= 18:
        return "covered"
    if has_substantive_explanation:
        return "covered"
    if word_count >= 12:
        return "partial"
    return concept.coverage_state or "pending"


def align_transcript_to_concept_graph(
    db: Session,
    session: LectureSession,
    transcript_window: str,
    timestamp_sec: float,
    rag_hits: list[dict[str, Any]],
    transcript_segment_id: str | None = None,
    intent: str = "explanation",
) -> dict[str, Any]:
    """
    Modules B, C, D:
    Aligns a verified teacher transcript window against the subject's SA-PCG concept nodes,
    applies High / Medium / Low confidence rules, updates progressive concept states where
    evidence rules allow, and proposes lecture-established relationships.
    """
    t0 = time.perf_counter()
    if not session.subject_id:
        return {"matched": False, "reason": "no_subject_selected", "alignments": [], "proposed_relationships": []}

    approved_nodes = (
        db.query(ConceptNode)
        .filter(ConceptNode.subject_id == session.subject_id, ConceptNode.is_approved.is_(True))
        .order_by(ConceptNode.order_index.asc())
        .all()
    )
    nodes = approved_nodes or (
        db.query(ConceptNode)
        .filter(ConceptNode.subject_id == session.subject_id)
        .order_by(ConceptNode.order_index.asc())
        .all()
    )
    if not nodes:
        return {"matched": False, "reason": "no_concept_graph", "alignments": [], "proposed_relationships": []}

    # During SYLLABUS_INTRODUCTION, the teacher is only listing upcoming unit topics.
    # Never mark listed concepts as partial/covered or create unclassified suggestions.
    if intent == "syllabus_introduction":
        return {
            "matched": False,
            "is_syllabus_overview": True,
            "coverage_locked": True,
            "reason": "syllabus_introduction_overview",
            "alignments": [],
            "proposed_relationships": [],
        }

    # Stage 1: Context filtering by active session unit when available
    candidate_nodes = [n for n in nodes if session.unit_id and n.unit_id == session.unit_id] or nodes

    rag_text = " ".join((h.get("heading", "") + " " + h.get("excerpt", "")) for h in rag_hits)
    texts_to_embed = [transcript_window] + [
        f"{n.title}. {n.subtopic}. {n.description}. {' '.join(n.keywords or [])}" for n in candidate_nodes
    ]
    embeddings = hybrid_rag._embed_texts(texts_to_embed)
    t_vec = np.array(embeddings[0], dtype=np.float32)

    scored: list[tuple[ConceptNode, float]] = []
    for node, emb in zip(candidate_nodes, embeddings[1:]):
        c_vec = np.array(emb, dtype=np.float32)
        score = _score_concept_match(transcript_window, rag_text, node, t_vec, c_vec)
        scored.append((node, score))

    # Fallback to full subject approved nodes only if active unit had zero viable match
    if session.unit_id and candidate_nodes is not nodes and (not scored or max(s for _, s in scored) < 0.36):
        other_nodes = [n for n in nodes if n.unit_id != session.unit_id]
        if other_nodes:
            other_embs = hybrid_rag._embed_texts(
                [f"{n.title}. {n.subtopic}. {n.description}. {' '.join(n.keywords or [])}" for n in other_nodes]
            )
            for node, emb in zip(other_nodes, other_embs):
                c_vec = np.array(emb, dtype=np.float32)
                score = _score_concept_match(transcript_window, rag_text, node, t_vec, c_vec)
                scored.append((node, score))

    scored.sort(key=lambda pair: pair[1], reverse=True)
    high_thresh = float(session.confidence_high_threshold or 0.78)
    med_thresh = float(session.confidence_medium_threshold or 0.52)

    top_candidates = [pair for pair in scored[:3] if pair[1] >= max(0.28, med_thresh - 0.15)]
    if not top_candidates and len(transcript_window.split()) >= 12:
        # Strict node creation policy: never create permanent nodes for out-of-graph speech;
        # record a temporary suggestion for teacher review instead.
        sug_title = " ".join(transcript_window.strip().split()[:6]).rstrip(".,;:")
        if sug_title:
            db.add(
                UnclassifiedConceptSuggestion(
                    session_id=session.id,
                    subject_id=session.subject_id,
                    title=sug_title[:240],
                    reason="Spoken concept did not match any approved syllabus node with sufficient confidence.",
                    transcript_excerpt=transcript_window[:400],
                    timestamp_sec=timestamp_sec,
                    status="pending",
                )
            )
            db.commit()
    alignments_out: list[dict[str, Any]] = []
    proposed_relationships: list[dict[str, Any]] = []
    primary_concept: ConceptNode | None = None

    for idx, (node, score) in enumerate(top_candidates):
        if score >= high_thresh:
            tier = "high"
        elif score >= med_thresh:
            tier = "medium"
        else:
            tier = "low"

        proposed_state = _evaluate_target_coverage_state(node, transcript_window, rag_hits)

        if tier == "high" and not session.require_teacher_approval:
            approval_status = "auto_applied"
        elif tier in ("high", "medium"):
            approval_status = "pending_confirmation"
        else:
            approval_status = "pending_confirmation"  # Low tier flagged for review, never auto-updates graph

        rag_refs = [
            {
                "document_title": h.get("document_title", ""),
                "page_number": h.get("page_number"),
                "heading": h.get("heading", ""),
            }
            for h in rag_hits[:3]
        ]

        ev = ConceptAlignmentEvidence(
            session_id=session.id,
            concept_id=node.id,
            transcript_segment_id=transcript_segment_id,
            similarity_score=score,
            confidence_tier=tier,
            proposed_state=proposed_state,
            approval_status=approval_status,
            evidence_excerpt=transcript_window[:500],
            rag_references=rag_refs,
            timestamp_sec=timestamp_sec,
        )
        db.add(ev)
        db.flush()

        # Apply state progression ONLY for High-confidence auto_applied matches
        if approval_status == "auto_applied" and idx == 0:
            prev_state = node.coverage_state or "pending"
            prev_teaching = getattr(node, "teaching_state", None) or map_coverage_to_teaching(prev_state)
            node.evidence_count = (node.evidence_count or 0) + 1
            node.confidence_score = max(float(node.confidence_score or 0.0), score)
            node.last_discussed_at = datetime.now(timezone.utc)
            stamps = list(node.evidence_timestamps or [])
            stamps.append(
                {
                    "session_id": session.id,
                    "timestamp_sec": timestamp_sec,
                    "transcript_segment_id": transcript_segment_id,
                    "confidence": score,
                }
            )
            node.evidence_timestamps = stamps[-25:]

            # Accumulate verified teacher explanation snippet for this concept
            snippet = transcript_window.strip()[:420]
            if snippet and snippet not in (node.teacher_explanation or ""):
                node.teacher_explanation = (
                    f"{node.teacher_explanation}\n{snippet}".strip()[:2000]
                    if node.teacher_explanation
                    else snippet
                )
            if intent:
                node.associated_viz_type = INTENT_TO_CONTENT_TYPE.get(intent, intent)

            next_teaching = compute_next_teaching_state(
                current_state=prev_teaching,
                similarity_score=score,
                evidence_count_after=node.evidence_count,
                word_count=len(transcript_window.split()),
                intent=intent,
            )
            node.teaching_state = next_teaching
            effective_coverage = map_teaching_to_coverage(next_teaching)
            if effective_coverage == "pending" and proposed_state in ("partial", "covered"):
                effective_coverage = proposed_state

            if effective_coverage != prev_state and not (prev_state == "covered" and effective_coverage == "partial"):
                node.coverage_state = effective_coverage
                db.add(
                    ConceptCoverageHistory(
                        concept_id=node.id,
                        session_id=session.id,
                        previous_state=prev_state,
                        new_state=effective_coverage,
                        reason=f"High-confidence PTAVO alignment ({score:.2f}, {next_teaching}) from lecture window",
                        changed_by="system_high_conf",
                    )
                )
            _sync_topic_coverage(db, node)
            _propagate_parent_progress(db, node, session.id)
            _upsert_section_concept_progress(db, session, node, score, timestamp_sec, transcript_segment_id)

            # Track LectureConceptMapping
            lcm = (
                db.query(LectureConceptMapping)
                .filter(
                    LectureConceptMapping.session_id == session.id,
                    LectureConceptMapping.concept_id == node.id,
                )
                .first()
            )
            if lcm is None:
                db.add(
                    LectureConceptMapping(
                        session_id=session.id,
                        concept_id=node.id,
                        coverage_state_after=node.coverage_state,
                        confidence_score=score,
                        teacher_approved=False,
                        first_timestamp_sec=timestamp_sec,
                        last_timestamp_sec=timestamp_sec,
                    )
                )
            else:
                lcm.coverage_state_after = node.coverage_state
                lcm.confidence_score = max(lcm.confidence_score, score)
                lcm.last_timestamp_sec = max(lcm.last_timestamp_sec, timestamp_sec)

        if idx == 0 and tier in ("high", "medium"):
            primary_concept = node

        alignments_out.append(
            {
                "evidence_id": ev.id,
                "concept_id": node.id,
                "concept_title": node.title,
                "similarity_score": score,
                "confidence_tier": tier,
                "proposed_state": proposed_state,
                "current_state": node.coverage_state,
                "approval_status": approval_status,
                "timestamp_sec": timestamp_sec,
            }
        )

    # Lecture-established relationships (Module D strict evidence rule)
    if primary_concept is not None:
        t_lower = transcript_window.lower()
        detected_rel_label = None
        for cue, label in _RELATION_CUES:
            if cue in t_lower:
                detected_rel_label = label
                break

        # Also check if a second concept was co-discussed or previously discussed in this session
        other_concept: ConceptNode | None = None
        for cand_node, cand_score in scored[1:4]:
            if cand_node.id != primary_concept.id and cand_score >= med_thresh:
                other_concept = cand_node
                break

        if other_concept is None and detected_rel_label is not None:
            prev_mapping = (
                db.query(LectureConceptMapping)
                .filter(
                    LectureConceptMapping.session_id == session.id,
                    LectureConceptMapping.concept_id != primary_concept.id,
                )
                .order_by(LectureConceptMapping.last_timestamp_sec.desc())
                .first()
            )
            if prev_mapping:
                other_concept = db.query(ConceptNode).filter(ConceptNode.id == prev_mapping.concept_id).first()

        if other_concept is not None and detected_rel_label is not None:
            existing_rel = (
                db.query(ConceptRelationship)
                .filter(
                    ConceptRelationship.subject_id == session.subject_id,
                    ConceptRelationship.source_concept_id == other_concept.id,
                    ConceptRelationship.target_concept_id == primary_concept.id,
                    ConceptRelationship.source_kind == "lecture",
                    ConceptRelationship.session_id == session.id,
                )
                .first()
            )
            if existing_rel is None:
                rel_status = (
                    "approved"
                    if (not session.require_teacher_approval and alignments_out[0]["confidence_tier"] == "high")
                    else "proposed"
                )
                rel = ConceptRelationship(
                    subject_id=session.subject_id,
                    source_concept_id=other_concept.id,
                    target_concept_id=primary_concept.id,
                    relationship_label=detected_rel_label,
                    source_kind="lecture",
                    session_id=session.id,
                    transcript_segment_id=transcript_segment_id,
                    timestamp_sec=timestamp_sec,
                    confidence=alignments_out[0]["similarity_score"],
                    approval_status=rel_status,
                )
                db.add(rel)
                db.flush()
                proposed_relationships.append(
                    {
                        "id": rel.id,
                        "source_concept_id": other_concept.id,
                        "source_title": other_concept.title,
                        "target_concept_id": primary_concept.id,
                        "target_title": primary_concept.title,
                        "relationship_label": detected_rel_label,
                        "source_kind": "lecture",
                        "approval_status": rel_status,
                        "timestamp_sec": timestamp_sec,
                    }
                )

    db.commit()
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    record_latency(db, "concept_alignment", elapsed_ms, session.id)

    return {
        "matched": len(alignments_out) > 0,
        "primary_concept_id": primary_concept.id if primary_concept else None,
        "primary_concept_title": primary_concept.title if primary_concept else None,
        "alignments": alignments_out,
        "proposed_relationships": proposed_relationships,
        "latency_ms": round(elapsed_ms, 2),
    }


def apply_teacher_alignment_decision(
    db: Session,
    evidence_id: str,
    action: str,
    corrected_concept_id: str | None = None,
    target_coverage_state: str | None = None,
) -> dict[str, Any]:
    """Teacher confirms, rejects, or corrects a proposed concept alignment."""
    ev = db.query(ConceptAlignmentEvidence).filter(ConceptAlignmentEvidence.id == evidence_id).first()
    if not ev:
        raise ValueError("Alignment evidence record not found.")

    if action == "reject":
        ev.approval_status = "rejected"
        db.commit()
        return {"evidence_id": ev.id, "approval_status": "rejected"}

    target_id = corrected_concept_id if (action == "correct" and corrected_concept_id) else ev.concept_id
    concept = db.query(ConceptNode).filter(ConceptNode.id == target_id).first()
    if not concept:
        raise ValueError("Target concept node not found.")

    if action == "correct" and corrected_concept_id:
        ev.corrected_concept_id = corrected_concept_id
        ev.approval_status = "corrected"
    else:
        ev.approval_status = "confirmed"

    prev_state = concept.coverage_state or "pending"
    new_state = target_coverage_state or ev.proposed_state or "partial"
    if new_state == "pending":
        new_state = "partial"

    concept.evidence_count = (concept.evidence_count or 0) + 1
    concept.confidence_score = max(float(concept.confidence_score or 0.0), float(ev.similarity_score or 0.0))
    concept.is_teacher_confirmed = True
    concept.last_discussed_at = datetime.now(timezone.utc)
    stamps = list(concept.evidence_timestamps or [])
    stamps.append(
        {
            "session_id": ev.session_id,
            "timestamp_sec": ev.timestamp_sec,
            "transcript_segment_id": ev.transcript_segment_id,
            "teacher_confirmed": True,
        }
    )
    concept.evidence_timestamps = stamps[-25:]

    if new_state != prev_state:
        concept.coverage_state = new_state
        concept.teaching_state = map_coverage_to_teaching(new_state)
        db.add(
            ConceptCoverageHistory(
                concept_id=concept.id,
                session_id=ev.session_id,
                previous_state=prev_state,
                new_state=new_state,
                reason=f"Teacher {action}ed concept alignment",
                changed_by="teacher",
            )
        )
    elif getattr(concept, "teaching_state", "PENDING") in ("PENDING", "NEEDS_REVIEW"):
        concept.teaching_state = "IN_PROGRESS" if new_state == "partial" else "COMPLETED"
    _sync_topic_coverage(db, concept)

    lcm = (
        db.query(LectureConceptMapping)
        .filter(
            LectureConceptMapping.session_id == ev.session_id,
            LectureConceptMapping.concept_id == concept.id,
        )
        .first()
    )
    if lcm is None:
        db.add(
            LectureConceptMapping(
                session_id=ev.session_id,
                concept_id=concept.id,
                coverage_state_after=concept.coverage_state,
                confidence_score=float(ev.similarity_score or 0.8),
                teacher_approved=True,
                first_timestamp_sec=ev.timestamp_sec,
                last_timestamp_sec=ev.timestamp_sec,
            )
        )
    else:
        lcm.coverage_state_after = concept.coverage_state
        lcm.teacher_approved = True
        lcm.last_timestamp_sec = max(lcm.last_timestamp_sec, ev.timestamp_sec)

    db.commit()
    return {
        "evidence_id": ev.id,
        "approval_status": ev.approval_status,
        "concept_id": concept.id,
        "coverage_state": concept.coverage_state,
    }
