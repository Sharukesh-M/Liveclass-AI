from __future__ import annotations

from typing import Any

import networkx as nx

PTAVO_TEACHING_STATES = (
    "PENDING",
    "INTRODUCED",
    "IN_PROGRESS",
    "PARTIALLY_COVERED",
    "COMPLETED",
    "NEEDS_REVIEW",
)

_STATE_RANK = {
    "PENDING": 0,
    "NEEDS_REVIEW": 1,
    "INTRODUCED": 2,
    "IN_PROGRESS": 3,
    "PARTIALLY_COVERED": 4,
    "COMPLETED": 5,
}


def map_teaching_to_coverage(teaching_state: str) -> str:
    st = (teaching_state or "PENDING").upper()
    if st == "COMPLETED":
        return "covered"
    if st in ("INTRODUCED", "IN_PROGRESS", "PARTIALLY_COVERED"):
        return "partial"
    return "pending"


def map_coverage_to_teaching(coverage_state: str) -> str:
    cs = (coverage_state or "pending").lower()
    if cs == "covered":
        return "COMPLETED"
    if cs == "partial":
        return "PARTIALLY_COVERED"
    return "PENDING"


def compute_next_teaching_state(
    current_state: str,
    similarity_score: float,
    evidence_count_after: int,
    word_count: int,
    intent: str = "explanation",
    explicit_confirm: bool = False,
) -> str:
    """
    PTAVO Core Module 3 evidence-based 6-state progression:
    PENDING -> INTRODUCED -> IN_PROGRESS -> PARTIALLY_COVERED -> COMPLETED (or NEEDS_REVIEW).
    Never marks a concept COMPLETED from an isolated keyword mention alone.
    """
    cur = (current_state or "PENDING").upper()
    if cur not in _STATE_RANK:
        cur = "PENDING"

    if explicit_confirm:
        return "COMPLETED"

    if similarity_score < 0.45 and cur == "PENDING":
        return "NEEDS_REVIEW"

    # Single brief mention only moves to INTRODUCED (never COMPLETED)
    if evidence_count_after <= 1 and word_count < 16:
        candidate = "INTRODUCED"
    elif evidence_count_after <= 1:
        candidate = "IN_PROGRESS" if intent in ("definition", "process", "classification", "comparison", "explanation", "mathematical_derivation", "example") else "INTRODUCED"
    elif evidence_count_after == 2:
        candidate = "PARTIALLY_COVERED" if word_count >= 18 else "IN_PROGRESS"
    elif evidence_count_after >= 3 and similarity_score >= 0.72:
        candidate = "COMPLETED"
    else:
        candidate = "PARTIALLY_COVERED"

    if _STATE_RANK.get(candidate, 0) > _STATE_RANK.get(cur, 0):
        return candidate
    return cur


def compute_graph_layout(
    nodes: list[dict[str, Any]],
    edges: list[dict[str, Any]],
) -> dict[str, Any]:
    """
    Uses NetworkX DiGraph to compute topological hierarchy, node degrees,
    and deterministic stable (x, y) positions so progressive node updates never
    scramble existing nodes on the teacher/projector canvas.
    """
    G = nx.DiGraph()
    ordered_nodes = sorted(nodes, key=lambda n: (int(n.get("order_index", 0)), str(n.get("id", ""))))
    for n in ordered_nodes:
        G.add_node(str(n["id"]), data=n)

    # Connect explicit parent hierarchies + approved textbook/lecture edges
    for n in ordered_nodes:
        pid = n.get("parent_concept_id")
        if pid and G.has_node(str(pid)):
            G.add_edge(str(pid), str(n["id"]), source_kind="hierarchy", label="contains")

    for e in edges:
        if e.get("approval_status") == "rejected":
            continue
        src = str(e.get("source_concept_id", ""))
        tgt = str(e.get("target_concept_id", ""))
        if src in G and tgt in G and src != tgt:
            G.add_edge(
                src,
                tgt,
                source_kind=e.get("source_kind", "textbook"),
                label=e.get("relationship_label", "related_to"),
            )

    # Break cycles gently for topological level assignment while keeping full edges for display
    depths: dict[str, int] = {}
    if len(G) > 0:
        dag = nx.DiGraph()
        dag.add_nodes_from(G.nodes())
        for u, v in G.edges():
            if not nx.has_path(dag, v, u):
                dag.add_edge(u, v)

        for nid in nx.topological_sort(dag):
            preds = list(dag.predecessors(nid))
            depths[nid] = (max(depths.get(p, 0) for p in preds) + 1) if preds else 0

    by_depth: dict[int, list[dict[str, Any]]] = {}
    for n in ordered_nodes:
        d = depths.get(str(n["id"]), 0)
        by_depth.setdefault(d, []).append(n)

    positions: dict[str, dict[str, float]] = {}
    col_spacing = 240.0
    row_spacing = 112.0
    for depth in sorted(by_depth.keys()):
        col_nodes = by_depth[depth]
        for row_idx, n in enumerate(col_nodes):
            nid = str(n["id"])
            positions[nid] = {
                "x": round(90.0 + depth * col_spacing, 1),
                "y": round(70.0 + row_idx * row_spacing, 1),
                "depth": depth,
                "in_degree": int(G.in_degree(nid)) if nid in G else 0,
                "out_degree": int(G.out_degree(nid)) if nid in G else 0,
            }

    max_x = max((p["x"] for p in positions.values()), default=320.0) + 180.0
    max_y = max((p["y"] for p in positions.values()), default=240.0) + 100.0

    return {
        "positions": positions,
        "canvas": {"width": max(640, int(max_x)), "height": max(340, int(max_y))},
        "graph_metrics": {
            "node_count": G.number_of_nodes(),
            "edge_count": G.number_of_edges(),
            "max_depth": max(depths.values(), default=0),
        },
    }
