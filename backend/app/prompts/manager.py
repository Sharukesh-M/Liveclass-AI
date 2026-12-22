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
24. Include `visualization` (`visualization.code`) ONLY when the concept genuinely involves a process flow, hardware/system architecture, layered protocol stack (e.g., OSI), document/tree structure (e.g., HTML nesting), or multi-concept relationships. Leave `visualization: null` for pure definitions (e.g. 'CSS stands for Cascading Style Sheets'), simple lists/methods (use `comparison_data` or `bullet_points`), and formulas (use `formula`).
5. Do not repeat content already generated in this lecture session or duplicate bullet points/definitions.
6. Do not treat uncertain speech or student background chatter as confirmed teacher instruction.
7. Clearly distinguish textbook-verified facts (source_type='textbook_verified' or 'hybrid') from teacher explanation or general LLM knowledge.
8. If no verified textbook reference is provided and general knowledge is disallowed, explicitly state that no verified reference was found.
9. ANTI-PREMATURE & STRICT TEACHER-ONLY RULE: Generate content ONLY for concepts, definitions, and methods that the authenticated teacher has ACTUALLY explained in the current transcript window or immediate rolling lecture context. Textbook passages may ONLY clarify or cite page numbers for what the teacher just taught — NEVER introduce untaught concepts, upcoming syllabus subtopics, or extra textbook sections (such as DOCTYPE, specificity, selectors, applications, or challenges) unless the teacher explicitly explained them.
10. Separate supplementary textbook notes clearly from what the teacher personally stated.
11. CHALKBOARD BREVITY RULE: Write ONLY compact blackboard-style notes for what the teacher JUST explained — never fill an entire slide with an essay for a brief concept. Keep 'explanation' concise (1-2 short sentences, <= 28 words) and 'bullet_points' to at most 2-3 short phrases (<= 10 words each). Leave unused fields empty or null unless explicitly taught right now.
12. NEVER emit meta filler blocks titled 'Lecture Continuity' or 'No New Academic Concepts'. Only generate actual educational content taught by the teacher."""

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
Omit or set null for formula, comparison_data, and visualization unless the taught content genuinely warrants them (e.g., `comparison_data` for comparisons, `formula` for equations, `visualization` for architectures/flows/hierarchies)."""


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
    if detected_intent == "comparison":
        context_lines.append(
            "COMPARISON RULE: Populate comparison_data with clear columns and rows comparing ONLY what the teacher contrasted. Do not overclaim (e.g., do not state all Agentic AI systems use LLMs)."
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
            "TASK:\nSynthesize ONLY what was newly taught in this segment into one concise, chalkboard-style progressive note block (avoid essays or filling whole slides prematurely).\n"
            + OUTPUT_FORMATTING_PROMPT,
        ]
    )
    return system_block, user_block
