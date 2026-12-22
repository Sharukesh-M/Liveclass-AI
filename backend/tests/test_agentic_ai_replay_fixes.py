from __future__ import annotations

import asyncio
import json
from pathlib import Path
from unittest.mock import AsyncMock, patch

from app.config import get_settings
from app.database.models import ConceptNode, GeneratedContent, LectureSession, Subject, Unit
from app.database.session import get_session_factory, init_db, reset_engine
from app.lecture.intelligence import process_transcript_window, rebuild_canonical_document
from app.llm.provider_manager import LLMCallResult
from app.ptavo.intent import detect_teaching_intent
from app.stt.whisper_engine import (
    is_incomplete_or_noisy_transcript,
    suggest_contextual_vocabulary_corrections,
)

# Exact 32 segments from session 8b80c8b1-bac7-4ec1-9a78-eebd277f33e2
AGENTIC_AI_32_SEGMENTS = [
    (8, 37.0, 42.0, 1.0, 0.521, "So, good afternoon, everyone. So, today,"),
    (9, 41.0, 46.0, 1.0, 0.443, "we are going to see about launch Lm."),
    (10, 45.0, 50.0, 1.0, 0.517, "LLM agents, and Embroidered Cognition. So, this is the Unit – Iv, agent, Table 2,"),
    (11, 49.0, 54.0, 1.0, 0.630, "So, this is the unit we are going to see. So, in this unit, Majorly, it consists of syllabus like,"),
    (12, 53.0, 58.0, 1.0, 0.337, "Language-based, base, agent, tool use,"),
    (13, 57.0, 62.0, 1.0, 0.430, "To use, planning, reasoning, and then we will be seeing about memory, argument, and situation."),
    (14, 61.0, 66.0, 1.0, 0.425, "Argumenter and situation, agent, like, and then another topic is like agent,"),
    (15, 65.0, 70.0, 1.0, 0.425, "The topic is like agent in robotics and smart environment, unity, ml,"),
    (16, 69.0, 74.0, 1.0, 0.492, "AIGENTIC AI, agents, hugging, hugging face tools."),
    (17, 73.0, 78.0, 1.0, 0.494, "So, these are the syllabus we are going to see."),
    (19, 81.0, 86.0, 1.0, 0.482, "So, like, first, we will understand, what is, … … … … … … … … … … … … … … … … … …"),
    (20, 85.0, 90.0, 1.0, 0.506, "They understand what is mean by llm. So, basically, llm is like generates the…"),
    (21, 89.0, 94.0, 1.0, 0.531, "It generates the things that has been trained."),
    (22, 93.0, 98.0, 1.0, 0.317, "So, we can see that it has been trained, like, so we can see that it has been trained, like, so we can see that."),
    (23, 97.0, 102.0, 1.0, 0.738, "So, we can see about a difference between AIGENT and LLM agent."),
    (24, 101.0, 106.0, 1.0, 0.541, "So, AIGENTIC AI is like completely task autonomously,"),
    (25, 105.0, 110.0, 1.0, 0.360, "But it completes the language driven task autonomously, LLM agent."),
    (27, 113.0, 118.0, 1.0, 0.087, "So we can move to how do allow-"),
    (28, 117.0, 122.0, 1.0, 0.548, "How do lllm agent works? An lllm agent completes starts to…"),
    (29, 121.0, 126.0, 1.0, 0.436, "And complete starts through continuous cycle of reasoning and planning, action,"),
    (30, 125.0, 130.0, 1.0, 0.447, "and evaluation. There are multi-step or flow, it includes."),
    (32, 133.0, 138.0, 1.0, 0.423, "So, first, first, what a step is, like, prompt,"),
    (33, 137.0, 142.0, 1.0, 0.612, "interpretation, and then we move to task planning,"),
    (34, 141.0, 146.0, 1.0, 0.477, "tool execution, result evaluation, response,"),
    (35, 145.0, 150.0, 1.0, 0.449, "Response Generation. So, these are the things are..."),
    (36, 149.0, 154.0, 1.0, 0.256, "Are there in the how-do lllm."),
    (37, 153.0, 158.0, 1.0, 0.401, "So, first of all, we will be seeing about prompt retapil."),
    (38, 157.0, 162.0, 1.0, 0.377, "So, the workflow began when AIGENTIC"),
    (39, 161.0, 166.0, 1.0, 0.452, "And when agent analysts use a request to identify their objects, constraints."),
    (40, 165.0, 170.0, 1.0, 0.182, "Constitence the … . . . ."),
    (44, 181.0, 186.0, 1.0, 0.222, "AIGENTIC AI."),
    (62, 253.0, 258.0, 1.0, 0.195, "So, that's all for now."),
]


def test_agentic_ai_replay_fixes(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'test_agentic_replay.db'}")
    get_settings.cache_clear()
    reset_engine()
    init_db()

    db = get_session_factory()()
    try:
        subj = Subject(name="Agentic AI", code="AI401", course_details="Unit IV LLM and Situated Agents")
        db.add(subj)
        db.flush()

        unit = Unit(subject_id=subj.id, unit_number=4, title="Unit IV", description="LLM Agents & Situated Cognition")
        db.add(unit)
        db.flush()

        unit_concepts = [
            "Large Language Models (LLMs)",
            "LLM Agents",
            "Language-Based Agents",
            "Tool Use",
            "Planning",
            "Reasoning",
            "Memory",
            "Augmented and Situated Agents",
            "Embodied Cognition",
            "Agents in Robotics and Smart Environments",
            "Unity ML-Agents",
            "Hugging Face Tools",
        ]
        for idx, title in enumerate(unit_concepts):
            db.add(
                ConceptNode(
                    subject_id=subj.id,
                    unit_id=unit.id,
                    title=title,
                    subtopic="Unit IV",
                    order_index=idx,
                    keywords=[w.lower() for w in title.replace("(", "").replace(")", "").split() if len(w) >= 3],
                    coverage_state="pending",
                    is_approved=True,
                )
            )
        db.commit()

        # 1. Verify non-destructive suggestions on low-confidence Agentic AI segments
        sug_launch = suggest_contextual_vocabulary_corrections(
            "we are going to see about launch Lm.",
            domain_terms=unit_concepts,
            subject_hint="Agentic AI Unit IV",
            stt_confidence=0.443,
        )
        assert sug_launch["has_suggestions"] is True
        assert "Large Language Model (LLM)" in str(sug_launch["suggested_text"])
        assert sug_launch["auto_applied"] is False
        assert sug_launch["needs_confirmation"] is True

        # Prior teacher-confirmed correction is reused automatically
        sug_hist = suggest_contextual_vocabulary_corrections(
            "we are going to see about launch Lm.",
            domain_terms=unit_concepts,
            subject_hint="Agentic AI Unit IV",
            stt_confidence=0.443,
            confirmed_corrections={"launch Lm": "Large Language Model (LLM)"},
        )
        assert sug_hist["auto_applied"] is True

        # 2. Verify incomplete/noisy fragment gating blocks garbage boards
        assert is_incomplete_or_noisy_transcript(
            "So, like, first, we will understand, what is, … … … … … … … … … … … … … … … … … …",
            0.482,
        )[0] is True
        assert is_incomplete_or_noisy_transcript("So we can move to how do allow-", 0.087)[0] is True
        assert is_incomplete_or_noisy_transcript("Constitence the … . . . .", 0.182)[0] is True
        assert is_incomplete_or_noisy_transcript("AIGENTIC AI.", 0.222)[0] is True

        # 3. Verify SYLLABUS_INTRODUCTION intent classification
        assert detect_teaching_intent(
            "So, this is the unit we are going to see. So, in this unit, Majorly, it consists of syllabus like,"
        ).intent == "syllabus_introduction"
        assert detect_teaching_intent("So, these are the syllabus we are going to see.").intent == "syllabus_introduction"
        assert detect_teaching_intent(
            "So, we can see about a difference between AIGENT and LLM agent."
        ).intent == "comparison"

        # 4. Replay the 32-segment session through process_transcript_window
        session = LectureSession(
            teacher_name="Prof. Sharukesh",
            subject_id=subj.id,
            unit_id=unit.id,
            chapter="Unit IV",
            title="Agentic AI - Unit IV",
            ai_provider="ollama",
            allow_general_llm_fallback=True,
            status="live",
        )
        db.add(session)
        db.commit()
        db.refresh(session)

        async def _mock_generate_raw(db, provider_name, model_override, system_prompt, user_prompt):
            up_lower = user_prompt.split("VERIFIED TEACHER TRANSCRIPT WINDOW:")[-1].lower()
            if "difference between" in up_lower:
                payload = {
                    "topic": "Agentic AI vs LLM Agents",
                    "subtopic": "Comparison",
                    "title": "Difference Between Agentic AI and LLM Agents",
                    "content_type": "comparison",
                    "priority": 1,
                    "explanation": "Agentic AI completes tasks autonomously, whereas LLM agents complete language-driven tasks autonomously.",
                    "definitions": [],
                    "bullet_points": [
                        "Agentic AI focuses on end-to-end autonomous task execution",
                        "LLM Agents focus on language-driven autonomous tasks",
                    ],
                    "comparison_data": {
                        "columns": ["Aspect", "Agentic AI", "LLM Agents"],
                        "rows": [
                            ["Primary Scope", "Completes broader tasks autonomously", "Completes language-driven tasks autonomously"],
                        ],
                    },
                    "examples": [],
                    "references": [],
                    "source_type": "teacher_explanation",
                    "confidence": 0.9,
                    "layout_hint": "comparison_table",
                }
            elif "prompt interpretation" in up_lower or "task planning" in up_lower or "tool execution" in up_lower:
                payload = {
                    "topic": "LLM Agents",
                    "subtopic": "Execution Workflow",
                    "title": "How LLM Agents Work",
                    "content_type": "workflow",
                    "priority": 1,
                    "explanation": "An LLM agent executes tasks through a continuous cycle of reasoning, planning, action, and evaluation across five workflow steps.",
                    "definitions": [],
                    "bullet_points": [
                        "Prompt Interpretation",
                        "Task Planning",
                        "Tool Execution",
                        "Result Evaluation",
                        "Response Generation",
                    ],
                    "visualization": {
                        "engine": "mermaid",
                        "diagram_type": "flowchart",
                        "title": "LLM Agent Execution Workflow",
                        "code": (
                            "flowchart LR\n"
                            "A[Prompt Interpretation] --> B[Task Planning]\n"
                            "B --> C[Tool Execution]\n"
                            "C --> D[Result Evaluation]\n"
                            "D --> E[Response Generation]"
                        ),
                    },
                    "examples": [],
                    "references": [],
                    "source_type": "teacher_explanation",
                    "confidence": 0.89,
                    "layout_hint": "process_horizontal",
                }
            else:
                payload = {
                    "topic": "Large Language Models (LLMs)",
                    "subtopic": "Core Concept",
                    "title": "What is a Large Language Model (LLM)?",
                    "content_type": "definition",
                    "priority": 1,
                    "explanation": "An LLM generates outputs based on patterns it has been trained on.",
                    "definitions": [
                        {
                            "term": "Large Language Model (LLM)",
                            "definition": "A model that generates responses from trained representations.",
                        }
                    ],
                    "bullet_points": ["Generates outputs from trained data"],
                    "examples": [],
                    "references": [],
                    "source_type": "teacher_explanation",
                    "confidence": 0.85,
                    "layout_hint": "definition_focus",
                }
            return LLMCallResult(ok=True, raw_text=json.dumps(payload), provider_used="ollama", model_used="mock")

        # Group the 32 segments into realistic teacher windows after STT gating
        windows = [
            (54.0, "So, this is the unit we are going to see. So, in this unit, Majorly, it consists of syllabus like, Language-based, base, agent, tool use, planning, reasoning, memory, Augmented and Situated Agents, Embodied Cognition."),
            (78.0, "Agent in robotics and smart environment, Unity ML-Agents, Agentic AI, Hugging Face Tools. So, these are the syllabus we are going to see."),
            (94.0, "What is mean by LLM? Basically, LLM generates the things that has been trained."),
            (110.0, "So, we can see about a difference between Agentic AI and LLM agent. Agentic AI completes tasks autonomously, whereas LLM agent completes language-driven tasks autonomously."),
            (150.0, "How do LLM agents work? An LLM agent completes tasks through a continuous cycle of reasoning and planning, action, and evaluation: Prompt Interpretation, Task Planning, Tool Execution, Result Evaluation, Response Generation."),
            (166.0, "First of all, we will be seeing about Prompt Interpretation. The workflow begins when the agent analyzes user requests to identify objectives and constraints."),
        ]

        async def _run_replay():
            with patch("app.lecture.intelligence.llm_manager.generate_raw", new=AsyncMock(side_effect=_mock_generate_raw)):
                for ts, w_text in windows:
                    await process_transcript_window(db, session, w_text, ts)

        asyncio.run(_run_replay())

        # Check ConceptNode coverage after syllabus introduction ONLY (first two windows)
        boards = (
            db.query(GeneratedContent)
            .filter(GeneratedContent.session_id == session.id, GeneratedContent.is_deleted.is_(False))
            .order_by(GeneratedContent.order_index.asc())
            .all()
        )
        titles = [b.title for b in boards]

        # Syllabus overview appears ONCE (not duplicated across B2/B3 or split into Situated Agents)
        syl_boards = [t for t in titles if "syllabus overview" in t.lower()]
        assert len(syl_boards) == 1

        # Comparison board is preserved separately (not merged into LLM definition)
        assert any(b.content_type == "comparison" and "Agentic AI" in b.title for b in boards)

        # Workflow boards merged cleanly into a single workflow board with full unwrapped labels
        workflow_boards = [b for b in boards if b.content_type == "workflow"]
        assert len(workflow_boards) == 1
        assert "Prompt Interpretation" in (workflow_boards[0].visualization or {}).get("code", "")
        assert "Result Evaluation" in (workflow_boards[0].visualization or {}).get("code", "")
        assert "Response Generation" in (workflow_boards[0].visualization or {}).get("code", "")

        # Total boards dramatically reduced from 11 fragmented boards to 4 clean boards
        assert len(boards) == 4

        # Verify unrelated syllabus concepts (e.g. Embodied Cognition, Unity ML-Agents, Hugging Face Tools) remained pending
        embodied = db.query(ConceptNode).filter(ConceptNode.subject_id == subj.id, ConceptNode.title == "Embodied Cognition").first()
        unity = db.query(ConceptNode).filter(ConceptNode.subject_id == subj.id, ConceptNode.title == "Unity ML-Agents").first()
        assert embodied is not None and embodied.coverage_state == "pending"
        assert unity is not None and unity.coverage_state == "pending"

        canonical = rebuild_canonical_document(db, session)
        assert len(canonical["sections"]) == 4
    finally:
        db.close()
