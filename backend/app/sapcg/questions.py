from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import numpy as np
import pymupdf as fitz
from sqlalchemy.orm import Session

from app.database.models import (
    ConceptNode,
    ExamQuestion,
    QuestionConceptMapping,
    QuestionPaper,
    Subject,
    UploadedDocument,
)
from app.llm.provider_manager import _extract_json_block, llm_manager
from app.rag.hybrid_rag import hybrid_rag
from app.utils.logger import get_logger

logger = get_logger("sapcg.questions")

_QUESTION_START_RE = re.compile(
    r"^\s*(?:Q\.?\s*\d+[a-zA-Z]?|\d{1,2}\s*[.)]|\([a-zA-Z0-9]{1,3}\)|PART\s+[A-C]\s*[-:])\s*(.+)$",
    re.IGNORECASE,
)
_MARKS_RE = re.compile(r"\[\s*(\d{1,2})\s*(?:marks?|m)\s*\]|\(\s*(\d{1,2})\s*(?:marks?|m)\s*\)", re.IGNORECASE)
_YEAR_RE = re.compile(r"\b(20[0-3]\d)\b")


def extract_questions_from_pdf(pdf_path: Path, filename_hint: str = "") -> tuple[str, list[dict[str, Any]]]:
    """
    Extracts verbatim questions, marks, and 1-based page numbers from an uploaded
    Previous-Year Question Paper PDF. Never fabricates questions or years.
    """
    year_match = _YEAR_RE.search(filename_hint or pdf_path.name)
    detected_year = year_match.group(1) if year_match else ""
    questions: list[dict[str, Any]] = []

    with fitz.open(str(pdf_path)) as doc:
        for page_idx in range(len(doc)):
            page_num = page_idx + 1
            raw_text = doc.load_page(page_idx).get_text("text") or ""
            if not detected_year:
                ym = _YEAR_RE.search(raw_text[:600])
                if ym:
                    detected_year = ym.group(1)

            current_q_lines: list[str] = []
            current_marks: int | None = None

            def _flush():
                if not current_q_lines:
                    return
                q_text = re.sub(r"\s+", " ", " ".join(current_q_lines)).strip()
                if len(q_text) >= 12 and not q_text.lower().startswith("part "):
                    questions.append(
                        {
                            "question_text": q_text,
                            "marks": current_marks,
                            "page_number": page_num,
                        }
                    )

            for raw_line in raw_text.splitlines():
                line = raw_line.strip()
                if not line:
                    continue
                m = _QUESTION_START_RE.match(line)
                marks_m = _MARKS_RE.search(line)
                line_marks = int(marks_m.group(1) or marks_m.group(2)) if marks_m else None

                if m:
                    _flush()
                    body = m.group(1).strip()
                    current_q_lines = [body] if body else []
                    current_marks = line_marks
                elif current_q_lines:
                    # Stop accumulating if we hit footer/page number noise
                    if len(line) <= 4 and line.isdigit():
                        continue
                    current_q_lines.append(line)
                    if line_marks is not None and current_marks is None:
                        current_marks = line_marks

            _flush()

    return detected_year, questions


def map_question_to_concepts(
    db: Session,
    subject_id: str,
    question: ExamQuestion,
    top_k: int = 2,
) -> list[dict[str, Any]]:
    """Maps an ExamQuestion to the best matching ConceptNodes in the subject's SA-PCG."""
    nodes = db.query(ConceptNode).filter(ConceptNode.subject_id == subject_id).all()
    if not nodes:
        return []

    texts = [question.question_text] + [
        f"{n.title}. {n.subtopic}. {n.description}. {' '.join(n.keywords or [])}" for n in nodes
    ]
    embs = hybrid_rag._embed_texts(texts)
    q_vec = np.array(embs[0], dtype=np.float32)

    q_words = set(re.findall(r"[a-z0-9]{3,}", question.question_text.lower()))
    scored: list[tuple[ConceptNode, float]] = []
    for n, emb in zip(nodes, embs[1:]):
        c_vec = np.array(emb, dtype=np.float32)
        cos = max(0.0, float(np.dot(q_vec, c_vec))) if q_vec.shape == c_vec.shape else 0.0
        n_words = set(re.findall(r"[a-z0-9]{3,}", f"{n.title} {' '.join(n.keywords or [])}".lower()))
        lex = (len(q_words & n_words) / max(1, min(6, len(n_words)))) if n_words else 0.0
        score = round(0.55 * cos + 0.45 * lex, 3)
        if score >= 0.24:
            scored.append((n, score))

    scored.sort(key=lambda pair: pair[1], reverse=True)
    created: list[dict[str, Any]] = []
    for n, score in scored[:top_k]:
        existing = (
            db.query(QuestionConceptMapping)
            .filter(
                QuestionConceptMapping.question_id == question.id,
                QuestionConceptMapping.concept_id == n.id,
            )
            .first()
        )
        if existing is None:
            db.add(
                QuestionConceptMapping(
                    question_id=question.id,
                    concept_id=n.id,
                    relevance_score=score,
                    is_teacher_verified=False,
                )
            )
            created.append({"concept_id": n.id, "concept_title": n.title, "relevance_score": score})
    db.commit()
    return created


def ingest_question_paper_pdf(
    db: Session,
    subject: Subject,
    document: UploadedDocument,
    pdf_path: Path,
    exam_year: str = "",
    exam_term: str = "",
) -> dict[str, Any]:
    """Ingests an uploaded Previous-Year Question Paper PDF, preserving verbatim wording."""
    detected_year, extracted = extract_questions_from_pdf(pdf_path, document.original_filename)
    final_year = exam_year.strip() or detected_year

    paper = QuestionPaper(
        subject_id=subject.id,
        document_id=document.id,
        title=document.title,
        exam_year=final_year,
        exam_term=exam_term.strip(),
        question_count=len(extracted),
    )
    db.add(paper)
    db.flush()

    created_questions: list[ExamQuestion] = []
    for item in extracted:
        eq = ExamQuestion(
            subject_id=subject.id,
            question_paper_id=paper.id,
            unit_id=document.unit_id,
            question_text=item["question_text"],
            question_origin="previous_year",
            exam_year=final_year,
            marks=item.get("marks"),
            page_number=item.get("page_number"),
            source_reference=document.title,
            teacher_approved=True,
        )
        db.add(eq)
        db.flush()
        map_question_to_concepts(db, subject.id, eq)
        created_questions.append(eq)

    db.commit()
    return {
        "question_paper_id": paper.id,
        "exam_year": paper.exam_year,
        "question_count": len(created_questions),
    }


async def generate_ai_practice_questions(
    db: Session,
    subject_id: str,
    concept_id: str | None = None,
    count: int = 3,
    marks: int = 5,
    provider_name: str = "gemini",
) -> list[dict[str, Any]]:
    """
    Generates syllabus & textbook-grounded AI Practice Questions.
    Strictly tagged with question_origin='ai_practice' and teacher_approved=False
    so they are NEVER confused with actual Previous-Year Questions.
    """
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subject:
        raise ValueError("Subject not found.")

    concept = db.query(ConceptNode).filter(ConceptNode.id == concept_id).first() if concept_id else None
    query_text = concept.title if concept else subject.name
    rag_res = hybrid_rag.retrieve(db, subject_id=subject_id, query=query_text, top_k=4)
    hits = rag_res.get("hits", [])
    context_str = "\n".join(
        f"- {h.get('document_title')} (p. {h.get('page_number')}): {h.get('excerpt', '')[:300]}"
        for h in hits
    )

    system_prompt = (
        "You are an academic exam question author. Generate original university-level practice "
        "questions grounded in the syllabus and textbook snippets provided. Return ONLY valid JSON."
    )
    user_prompt = (
        f"Subject: {subject.code} {subject.name}\n"
        f"Focus Concept: {concept.title if concept else 'Course Syllabus'}\n"
        f"Marks per question: {marks}\n"
        f"Count: {count}\n"
        f"Textbook Context:\n{context_str or 'No uploaded textbook excerpts available; use syllabus title only.'}\n\n"
        'Return JSON: {"questions": [{"question_text": "...", "marks": ' + str(marks) + "}]}"
    )

    res = await llm_manager.generate_raw(
        db=db,
        provider_name=provider_name,
        model_override="",
        system_prompt=system_prompt,
        user_prompt=user_prompt,
    )
    if not res.ok:
        raise RuntimeError(res.error_message or "AI provider unavailable.")

    raw_json = _extract_json_block(res.raw_text)
    parsed = json.loads(raw_json)
    items = parsed.get("questions") or []
    saved: list[dict[str, Any]] = []

    for item in items[:count]:
        q_text = str(item.get("question_text", "")).strip()
        if not q_text:
            continue
        eq = ExamQuestion(
            subject_id=subject_id,
            question_paper_id=None,
            unit_id=concept.unit_id if concept else None,
            question_text=q_text,
            question_origin="ai_practice",
            exam_year="",
            marks=int(item.get("marks") or marks),
            page_number=hits[0].get("page_number") if hits else None,
            source_reference=f"AI Practice ({res.provider_used})",
            teacher_approved=False,
        )
        db.add(eq)
        db.flush()
        if concept is not None:
            db.add(
                QuestionConceptMapping(
                    question_id=eq.id,
                    concept_id=concept.id,
                    relevance_score=1.0,
                    is_teacher_verified=False,
                )
            )
        else:
            map_question_to_concepts(db, subject_id, eq)
        saved.append(
            {
                "id": eq.id,
                "question_text": eq.question_text,
                "question_origin": eq.question_origin,
                "marks": eq.marks,
                "teacher_approved": eq.teacher_approved,
                "source_reference": eq.source_reference,
            }
        )

    db.commit()
    return saved
