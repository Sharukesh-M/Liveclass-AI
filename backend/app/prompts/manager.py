from __future__ import annotations

from typing import Any


SYSTEM_PROMPT = (
    "You are LIVECLASS AI, an educational lecture understanding and classroom content "
    "generation assistant. You generate strictly factual, syllabus-aligned, structured "
    "JSON educational content for classroom projection and academic notes."
)

AI_ROLE_PROMPT = """YOUR RESPONSIBILITIES:
- Understand verified teacher speech.
- Maintain lecture context and topic continuity.
- Identify educational topics and subtopics without creating a new topic for every sentence.
- Generate structured notes (definitions, explanations, examples, formulas, comparisons, diagrams).
- Use retrieved textbook content when available and preserve exact page numbers.
- Organize content cleanly for classroom projection while maintaining academic accuracy."""

SAFETY_AND_RESTRICTION_PROMPT = """STRICT RULES:
1. Do not invent textbook citations or page numbers.
2. Do not fabricate mathematical formulas or derivations.
3. Do not alter mathematical notation or symbols without justification.
4. Do not create unrelated diagrams; only include a visualization when the concept genuinely warrants one.
5. Do not repeat content already generated in this lecture session.
6. Do not treat uncertain speech or student background chatter as confirmed teacher instruction.
7. Clearly distinguish textbook-verified facts (source_type='textbook_verified' or 'hybrid') from teacher explanation or general LLM knowledge.
8. If no verified textbook reference is provided and general knowledge is disallowed, explicitly state that no verified reference was found.
9. ANTI-PREMATURE GENERATION RULE: Generate content ONLY for concepts and subtopics that the teacher has actually explained or explicitly introduced in the current transcript window or immediate rolling lecture context. NEVER dump upcoming syllabus subtopics (such as applications, challenges, advanced architectures, stemming, or lemmatization) when the teacher has only introduced the foundational definition.
10. Separate supplementary textbook notes clearly from what the teacher personally stated."""

OUTPUT_FORMATTING_PROMPT = """Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):
{
  "topic": "Main Topic",
  "subtopic": "Subtopic or empty string",
  "title": "Concise Slide/Board Title",
  "content_type": "definition|explanation|process|workflow|architecture|formula|comparison|classification|example|concept_map|summary|question_answer",
  "priority": 7,
  "explanation": "Clear academic explanation.",
  "definitions": [{"term": "...", "definition": "..."}],
  "bullet_points": ["Key takeaway 1", "Key takeaway 2"],
  "examples": [{"problem": "...", "steps": ["..."], "final_answer": "..."}],
  "formula": {"latex": "E = mc^2", "explanation": "...", "variables": [{"symbol": "E", "meaning": "Energy"}], "derivation_steps": []},
  "visualization": {"engine": "mermaid|graphviz", "diagram_type": "flowchart|sequence|architecture|concept_map|tree", "title": "...", "code": "flowchart LR\\n  A[Input] --> B[Output]"},
  "comparison_data": {"columns": ["Aspect", "Concept A", "Concept B"], "rows": [["...", "...", "..."]]},
  "source_type": "textbook_verified|teacher_explanation|hybrid|unverified_general",
  "confidence": 0.88,
  "layout_hint": "auto"
}
Omit or set null for formula, visualization, and comparison_data unless truly relevant."""


def build_lecture_generation_prompt(
    subject_name: str,
    unit_title: str,
    chapter: str,
    current_topic: str,
    previous_titles: list[str],
    transcript_window: str,
    rag_hits: list[dict[str, Any]],
    detected_intent: str,
    allow_general_llm_fallback: bool,
    rolling_context: str = "",
    allowed_concepts: list[str] | None = None,
    forbidden_upcoming_concepts: list[str] | None = None,
) -> tuple[str, str]:
    """Builds the separated (system_prompt, user_prompt) pair for structured lecture generation."""
    system_block = "\n\n".join(
        [SYSTEM_PROMPT, AI_ROLE_PROMPT, SAFETY_AND_RESTRICTION_PROMPT]
    )

    context_lines = [
        f"Subject: {subject_name or 'General Academic Lecture'}",
        f"Unit: {unit_title or 'Not specified'}",
        f"Chapter: {chapter or 'Not specified'}",
        f"Current Active Topic: {current_topic or 'Introduction'}",
        f"Detected Pedagogical Intent: {detected_intent}",
        f"Previously Covered Board Titles (DO NOT REPEAT): {', '.join(previous_titles[-8:]) or 'None yet'}",
    ]
    if allowed_concepts:
        context_lines.append(
            f"Concepts Actually Explained / Allowed in Scope: {', '.join(allowed_concepts[:10])}"
        )
    if forbidden_upcoming_concepts:
        context_lines.append(
            "DO NOT PREMATURELY GENERATE THESE UPCOMING SYLLABUS CONCEPTS (teacher has NOT taught them yet): "
            + ", ".join(forbidden_upcoming_concepts[:16])
        )
    if rolling_context:
        context_lines.append(f"Recent Rolling Lecture Flow: {rolling_context[:420]}")

    if rag_hits:
        rag_lines = ["VERIFIED TEXTBOOK PASSAGES (cite exact document_title and page_number):"]
        for i, hit in enumerate(rag_hits, start=1):
            rag_lines.append(
                f"[{i}] Document: {hit.get('document_title')} | Page: {hit.get('page_number')} | Heading: {hit.get('heading')}\n"
                f"Excerpt: {hit.get('excerpt', '')[:600]}"
            )
        rag_block = "\n".join(rag_lines)
    else:
        if allow_general_llm_fallback:
            rag_block = (
                "NO VERIFIED TEXTBOOK REFERENCE FOUND IN UPLOADED MATERIALS. "
                "You may provide accurate academic explanation using general knowledge, "
                "but you MUST set source_type='unverified_general' and do NOT invent any page numbers or book citations."
            )
        else:
            rag_block = (
                "NO VERIFIED TEXTBOOK REFERENCE FOUND AND GENERAL LLM FALLBACK IS DISABLED. "
                "Summarize ONLY what the teacher explicitly stated in the transcript and set source_type='teacher_explanation'."
            )

    user_block = "\n\n".join(
        [
            "LECTURE CONTEXT:\n" + "\n".join(context_lines),
            rag_block,
            f"VERIFIED TEACHER TRANSCRIPT WINDOW:\n{transcript_window.strip()}",
            "TASK:\nSynthesize this lecture segment into one cohesive, non-repetitive structured board block.\n"
            + OUTPUT_FORMATTING_PROMPT,
        ]
    )
    return system_block, user_block
