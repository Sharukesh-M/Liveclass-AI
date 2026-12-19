from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass
class DiagramValidationResult:
    is_valid: bool
    repaired_code: str
    error: str = ""


_MERMAID_HEADERS = (
    "flowchart ",
    "graph ",
    "sequenceDiagram",
    "classDiagram",
    "stateDiagram",
    "erDiagram",
    "mindmap",
)


def validate_and_repair_mermaid(code: str) -> DiagramValidationResult:
    """
    Validates Mermaid diagram syntax, strips markdown fences, repairs common
    balanced-bracket/header issues, and rejects empty or disconnected nonsense.
    """
    cleaned = (code or "").strip()
    cleaned = re.sub(r"^```(?:mermaid)?\s*", "", cleaned)
    cleaned = re.sub(r"```\s*$", "", cleaned).strip()
    if not cleaned:
        return DiagramValidationResult(False, "", "Empty Mermaid code.")

    lines = [ln.rstrip() for ln in cleaned.splitlines() if ln.strip()]
    if not lines:
        return DiagramValidationResult(False, "", "Empty Mermaid diagram.")

    first = lines[0].strip()
    if not any(first.startswith(h) for h in _MERMAID_HEADERS):
        lines.insert(0, "flowchart LR")

    repaired_lines: list[str] = []
    for ln in lines:
        # Remove problematic HTML tags inside node labels cleanly without leaving empty brackets
        ln = re.sub(r"<br\s*/?>", " ", ln)
        ln = re.sub(r"<!([A-Za-z0-9_]+)>", r"\1 Declaration", ln)
        ln = re.sub(r"</?([a-zA-Z0-9_-]+)>", r"\1", ln)
        # Replace any empty node labels like B[] or B() with safe fallback label
        ln = re.sub(r"(\b[A-Za-z0-9_]+)\[\s*\]", r"\1[Output]", ln)
        ln = re.sub(r"(\b[A-Za-z0-9_]+)\(\s*\)", r"\1(Step)", ln)
        repaired_lines.append(ln)

    repaired = "\n".join(repaired_lines)

    # Check balanced brackets/parens per line (excluding sequence arrows like ->>)
    for idx, ln in enumerate(repaired_lines[1:], start=2):
        if ln.strip().startswith("%%"):
            continue
        if ln.count("[") != ln.count("]") or ln.count("(") != ln.count(")"):
            return DiagramValidationResult(
                False,
                repaired,
                f"Unbalanced brackets or parentheses on line {idx}.",
            )

    # Ensure at least one edge or relationship exists for flowchart/graph/sequence
    header = repaired_lines[0].strip()
    body = "\n".join(repaired_lines[1:])
    if header.startswith(("flowchart", "graph")) and "-->" not in body and "---" not in body:
        return DiagramValidationResult(False, repaired, "Flowchart contains no node connections.")

    return DiagramValidationResult(True, repaired, "")


def validate_graphviz_dot(code: str) -> DiagramValidationResult:
    cleaned = (code or "").strip()
    cleaned = re.sub(r"^```(?:dot|graphviz)?\s*", "", cleaned)
    cleaned = re.sub(r"```\s*$", "", cleaned).strip()
    if not cleaned:
        return DiagramValidationResult(False, "", "Empty Graphviz DOT code.")
    if not re.search(r"\b(digraph|graph)\b", cleaned):
        cleaned = f"digraph LectureGraph {{\n  rankdir=LR;\n  {cleaned}\n}}"
    if cleaned.count("{") != cleaned.count("}"):
        return DiagramValidationResult(False, cleaned, "Unbalanced curly braces in Graphviz DOT.")
    return DiagramValidationResult(True, cleaned, "")
