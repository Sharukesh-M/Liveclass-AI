from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

TEACHING_INTENTS = (
    "syllabus_introduction",
    "topic_introduction",
    "definition",
    "explanation",
    "process",
    "classification",
    "comparison",
    "example",
    "mathematical_derivation",
    "concept_relationship",
    "summary",
    "teaching_instruction",
    "screen_control_command",
)

INTENT_TO_CONTENT_TYPE: dict[str, str] = {
    "syllabus_introduction": "classification",
    "topic_introduction": "explanation",
    "definition": "definition",
    "explanation": "explanation",
    "process": "process",
    "classification": "classification",
    "comparison": "comparison",
    "example": "example",
    "mathematical_derivation": "formula",
    "concept_relationship": "concept_map",
    "summary": "summary",
    "teaching_instruction": "explanation",
    "screen_control_command": "explanation",
}

_EXPLANATORY_MARKERS = (
    "is defined as",
    "refers to",
    "means that",
    "consists of",
    "because",
    "used for",
    "works by",
    "can be classified",
    "in contrast to",
    "theorem",
    "algorithm",
    "computational",
    "assigns",
    "predicts",
)

_SCREEN_COMMAND_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("zoom_in", re.compile(r"^(?:please\s+|screen\s+|board\s+)?zoom\s+in(?:\s+now|\s+here|\s+closer)?[.!]?$", re.I)),
    ("zoom_out", re.compile(r"^(?:please\s+|screen\s+|board\s+)?zoom\s+out(?:\s+to\s+overview)?[.!]?$", re.I)),
    (
        "show_complete_diagram",
        re.compile(r"^(?:please\s+|screen\s+|board\s+)?(?:show|expand|open)\s+(?:the\s+)?(?:complete|full|entire)\s+(?:diagram|graph|concept\s*map)[.!]?$", re.I),
    ),
    (
        "focus_concept",
        re.compile(r"^(?:please\s+|screen\s+|board\s+)?(?:focus\s+on|highlight|zoom\s+(?:in\s+)?on)\s+(?:the\s+)?([a-z0-9\-\s]{2,60})[.!]?$", re.I),
    ),
    ("go_back", re.compile(r"^(?:please\s+|screen\s+|board\s+)?(?:go\s+back|previous\s+view|undo\s+(?:view|zoom))[.!]?$", re.I)),
    (
        "compare_concepts",
        re.compile(r"^(?:please\s+|screen\s+|board\s+)?compare\s+(?:these\s+two|both|[a-z0-9\-\s]{2,35}\s+(?:and|with|vs)\s+[a-z0-9\-\s]{2,35})[.!]?$", re.I),
    ),
    ("hide_element", re.compile(r"^(?:please\s+|screen\s+|board\s+)?(?:hide\s+this|collapse\s+this|minimize\s+this)[.!]?$", re.I)),
    (
        "show_textbook_diagram",
        re.compile(r"^(?:please\s+|screen\s+|board\s+)?(?:show|open|display)\s+(?:the\s+)?textbook\s+(?:diagram|figure|image|illustration)[.!]?$", re.I),
    ),
    (
        "next_topic",
        re.compile(r"^(?:please\s+|screen\s+|board\s+)?(?:move\s+to|go\s+to|switch\s+to|open)\s+(?:the\s+)?next\s+(?:topic|concept)[.!]?$", re.I),
    ),
]


@dataclass
class TeachingIntentResult:
    intent: str
    mapped_content_type: str
    confidence: float
    is_screen_command: bool = False
    screen_action: str | None = None
    command_target: str = ""
    requires_command_confirmation: bool = False
    rolling_context_used: bool = False
    signals: list[str] = field(default_factory=list)


def detect_screen_command(
    text: str,
    command_sensitivity: float = 0.72,
) -> tuple[bool, str | None, str, float]:
    """
    Distinguishes short imperative teacher display directives from explanatory
    classroom speech (e.g. 'Focus on classification' vs 'When we focus on classification...').
    """
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned:
        return False, None, "", 0.0

    lower = cleaned.lower()
    words = cleaned.split()

    # If the utterance contains strong academic explanation clauses, treat as teaching speech.
    if len(words) > 12 or any(marker in lower for marker in _EXPLANATORY_MARKERS):
        return False, None, "", 0.0

    explicit_prefix = bool(re.match(r"^(?:please\s+|screen\s+|board\s+|projector\s+)", lower))

    for action, pattern in _SCREEN_COMMAND_PATTERNS:
        m = pattern.match(cleaned)
        if m:
            target = (m.group(1).strip() if m.lastindex and m.group(1) else "")
            base_conf = 0.92 if explicit_prefix or len(words) <= 6 else 0.78
            # Scale mildly by sensitivity (0.4..1.0)
            conf = round(max(0.0, min(1.0, base_conf * (0.75 + 0.3 * command_sensitivity))), 3)
            return True, action, target, conf

    return False, None, "", 0.0


def detect_teaching_intent(
    transcript_window: str,
    rolling_history: list[str] | None = None,
    command_sensitivity: float = 0.72,
) -> TeachingIntentResult:
    """
    PTAVO Module 2: Context-aware teaching intent classification across rolling
    lecture history with explicit screen-command disambiguation.
    """
    text = (transcript_window or "").strip()
    is_cmd, action, target, cmd_conf = detect_screen_command(text, command_sensitivity)
    if is_cmd and action and cmd_conf >= 0.60:
        return TeachingIntentResult(
            intent="screen_control_command",
            mapped_content_type="explanation",
            confidence=cmd_conf,
            is_screen_command=True,
            screen_action=action,
            command_target=target,
            requires_command_confirmation=cmd_conf < 0.75,
            rolling_context_used=False,
            signals=[f"screen_command:{action}"],
        )

    history_tail = " ".join((rolling_history or [])[-3:]).strip()
    combined = f"{history_tail} {text}".strip()
    lower = text.lower()
    combined_lower = combined.lower()
    used_history = bool(history_tail)

    scores: list[tuple[str, float, str]] = []

    # Detect SYLLABUS_INTRODUCTION before topic_introduction/classification/process
    # so reading a unit's syllabus topics aloud produces a single overview board
    # without falsely marking every listed topic as covered.
    has_syllabus_phrase = any(
        p in lower
        for p in (
            "consists of syllabus",
            "syllabus we are going to",
            "syllabus for unit",
            "syllabus of unit",
            "the syllabus are",
            "topics in this unit",
            "syllabus topics",
            "these are the syllabus",
        )
    )
    has_unit_intro = bool(
        re.search(r"\bunit\s+(?:[1-5]|i|ii|iii|iv|v)\b", lower)
        and any(
            m in lower
            for m in ("today we are going to see", "today we will see", "consists of", "syllabus", "topics")
        )
    )
    if has_syllabus_phrase or (has_unit_intro and (lower.count(",") >= 1 or "syllabus" in lower or "consist" in lower)):
        return TeachingIntentResult(
            intent="syllabus_introduction",
            mapped_content_type="classification",
            confidence=0.91,
            rolling_context_used=used_history,
            signals=["syllabus_introduction_detected"],
        )

    def _check(intent_name: str, strong_phrases: tuple[str, ...], weak_phrases: tuple[str, ...] = ()) -> None:
        s_hits = sum(1 for p in strong_phrases if p in lower)
        w_hits = sum(1 for p in weak_phrases if p in combined_lower)
        if s_hits or w_hits:
            score = min(0.95, 0.52 + 0.18 * s_hits + 0.08 * w_hits)
            scores.append((intent_name, score, f"hits={s_hits}+{w_hits}"))

    _check(
        "comparison",
        ("difference between", "versus", " vs ", "differentiate", "compare ", "contrast", "comparison"),
        ("whereas", "unlike", "compared to"),
    )
    _check(
        "mathematical_derivation",
        ("formula", "equation", "derivation", "derive", "theorem", "equals"),
        ("integral", "derivative", "calculate", "sum of", "tf-idf", "probability"),
    )
    _check(
        "definition",
        ("is defined as", "definition of", "refers to", "is a branch of", "what is ", "means "),
        ("called as", "known as"),
    )
    _check(
        "process",
        ("steps involved", "step 1", "step-by-step", "workflow", "pipeline", "stages of"),
        ("first,", "first ", "then ", "next,", "finally", "algorithm", "procedure"),
    )
    _check(
        "classification",
        ("classified into", "types of", "categories of", "taxonomy", "hierarchy"),
        ("kinds of", "classes of", "subdivided", "categorized into", "classification assigns"),
    )
    _check(
        "example",
        ("for example", "for instance", "let us solve", "consider an example"),
        ("suppose", "assume", "numerical", "problem"),
    )
    _check(
        "concept_relationship",
        ("related to", "relationship between", "connects to", "depends on", "leads to"),
        ("how are these concepts", "concept map", "bridges"),
    )
    _check(
        "summary",
        ("to summarize", "in summary", "let us recap", "key takeaways", "to conclude"),
        ("overall", "recap"),
    )
    _check(
        "teaching_instruction",
        ("note this down", "important for exam", "pay attention to", "remember this"),
        ("exam question", "homework", "assignment"),
    )
    _check(
        "topic_introduction",
        ("today we will start", "let us begin", "introducing ", "welcome to unit", "our next topic is"),
        ("introduction to", "new topic"),
    )

    # Fallback check for architecture within explanations
    if any(k in lower for k in ("architecture", "layered design", "system components", "block diagram")):
        scores.append(("explanation", 0.76, "architecture_layout_hint"))

    if scores:
        scores.sort(key=lambda x: x[1], reverse=True)
        best_intent, best_conf, sig = scores[0]
        mapped = INTENT_TO_CONTENT_TYPE.get(best_intent, "explanation")
        if best_intent == "explanation" and "architecture" in lower:
            mapped = "architecture"
        elif "architecture" in lower and best_intent in ("topic_introduction", "explanation"):
            mapped = "architecture"
        return TeachingIntentResult(
            intent=best_intent,
            mapped_content_type=mapped,
            confidence=round(best_conf, 3),
            rolling_context_used=used_history,
            signals=[sig],
        )

    mapped_default = "architecture" if "architecture" in lower else "explanation"
    return TeachingIntentResult(
        intent="explanation",
        mapped_content_type=mapped_default,
        confidence=0.64,
        rolling_context_used=used_history,
        signals=["default_explanation"],
    )


def compute_scope_guardrail(
    transcript_window: str,
    rolling_history: list[str],
    concept_nodes: list[dict[str, Any]],
) -> dict[str, list[str]]:
    """
    Determines which syllabus concepts are actively supported by the teacher's speech
    vs which upcoming PENDING concepts have NOT yet been explained (and must NOT
    be prematurely generated by the LLM).
    """
    corpus = f"{' '.join(rolling_history[-4:])} {transcript_window}".lower()
    allowed: list[str] = []
    forbidden_upcoming: list[str] = []

    for node in concept_nodes:
        title = str(node.get("title") or "").strip()
        if not title:
            continue
        t_low = title.lower()
        state = str(node.get("teaching_state") or node.get("coverage_state") or "PENDING").upper()
        words = [w for w in re.findall(r"[a-z0-9]{3,}", t_low) if w not in {"introduction", "overview", "basics"}]

        mentioned = t_low in corpus or (
            len(words) >= 1 and sum(1 for w in words if re.search(rf"\b{re.escape(w)}\b", corpus)) >= max(1, len(words) // 2 + (len(words) % 2))
        )
        if mentioned or state in ("INTRODUCED", "IN_PROGRESS", "PARTIALLY_COVERED", "COMPLETED", "PARTIAL", "COVERED"):
            allowed.append(title)
        else:
            forbidden_upcoming.append(title)

    return {
        "allowed_concepts": allowed,
        "forbidden_upcoming_concepts": forbidden_upcoming,
    }


def sanitize_premature_content(
    content_dict: dict[str, Any],
    forbidden_upcoming_concepts: list[str],
    transcript_window: str,
) -> dict[str, Any]:
    """
    Removes premature upcoming subtopics that the LLM might still leak into
    bullet points, examples, or definitions when the teacher has only introduced
    an earlier foundational concept.
    """
    if not forbidden_upcoming_concepts:
        return content_dict

    tx_low = (transcript_window or "").lower()
    active_forbidden = [c for c in forbidden_upcoming_concepts if c.lower() not in tx_low]
    if not active_forbidden:
        return content_dict

    def _mentions_forbidden(text: str) -> bool:
        t_low = (text or "").lower()
        for concept in active_forbidden:
            c_low = concept.lower().strip()
            if len(c_low) >= 4 and c_low in t_low:
                return True
        return False

    cleaned = dict(content_dict)
    bullets = cleaned.get("bullet_points") or []
    filtered_bullets = [b for b in bullets if not _mentions_forbidden(str(b))]
    if filtered_bullets or not bullets:
        cleaned["bullet_points"] = filtered_bullets

    defs = cleaned.get("definitions") or []
    cleaned["definitions"] = [
        d for d in defs if not _mentions_forbidden(f"{d.get('term', '')} {d.get('definition', '')}")
    ]

    examples = cleaned.get("examples") or []
    cleaned["examples"] = [
        e for e in examples if not _mentions_forbidden(str(e.get("problem", "")))
    ]

    return cleaned


def enforce_teacher_grounding(
    content_dict: dict[str, Any],
    transcript_window: str,
    rolling_history: list[str] | None = None,
) -> dict[str, Any]:
    """
    Ensures generated definitions, examples, and bullet points are grounded in what the
    authenticated teacher actually explained rather than untaught concepts pulled from
    textbook passages or LLM parametric knowledge. Also deduplicates bullet points.
    """
    corpus = f"{' '.join((rolling_history or [])[-3:])} {transcript_window}".lower()
    corpus_tokens = set(re.findall(r"[a-z0-9]{3,}", corpus))
    if not corpus_tokens:
        return content_dict

    cleaned = dict(content_dict)

    # 1. Keep definitions only when the term is genuinely supported by teacher speech
    #    (single-word term: token in corpus; multi-word term: at least all/majority of its tokens in corpus,
    #    so "HTML DOCTYPE" or "CSS Specificity" cannot slip through merely because "HTML" or "CSS" was spoken)
    kept_defs = []
    for d in cleaned.get("definitions") or []:
        term = str(d.get("term") or "").strip()
        term_tokens = {w for w in re.findall(r"[a-z0-9]{3,}", term.lower()) if w not in {"the", "and", "for", "with"}}
        if not term_tokens:
            kept_defs.append(d)
        elif len(term_tokens) == 1 and (term_tokens & corpus_tokens):
            kept_defs.append(d)
        elif len(term_tokens) >= 2 and len(term_tokens & corpus_tokens) >= max(2, (len(term_tokens) + 1) // 2):
            kept_defs.append(d)
    cleaned["definitions"] = kept_defs

    # 2. Keep examples only when grounded in teacher speech
    kept_examples = []
    for ex in cleaned.get("examples") or []:
        prob = str(ex.get("problem") or "").strip()
        p_tokens = {w for w in re.findall(r"[a-z0-9]{3,}", prob.lower()) if w not in {"example", "using", "with", "for"}}
        if not p_tokens or (p_tokens & corpus_tokens):
            kept_examples.append(ex)
    cleaned["examples"] = kept_examples

    # 3. Deduplicate bullet_points by normalized token Jaccard similarity
    dedup_bullets: list[str] = []
    seen_token_sets: list[set[str]] = []
    for b in cleaned.get("bullet_points") or []:
        b_str = str(b).strip()
        if not b_str:
            continue
        b_tokens = set(re.findall(r"[a-z0-9]{3,}", b_str.lower()))
        is_dup = False
        for prev_set in seen_token_sets:
            if b_tokens and prev_set:
                jaccard = len(b_tokens & prev_set) / float(len(b_tokens | prev_set))
                if jaccard >= 0.72:
                    is_dup = True
                    break
        if not is_dup:
            dedup_bullets.append(b_str)
            seen_token_sets.append(b_tokens)
    cleaned["bullet_points"] = dedup_bullets

    return cleaned
