from __future__ import annotations

import copy
from typing import Any

from app.memory.session_cache import session_cache

SCREEN_MODES = ("automatic", "voice", "hybrid")


def default_screen_state() -> dict[str, Any]:
    return {
        "mode": "hybrid",  # automatic | voice | hybrid
        "adaptation_paused": False,
        "layout_locked": False,
        "view_mode": "detail",  # overview | detail | comparison | diagram | textbook_figure
        "zoom_level": 1.0,
        "focused_concept_id": None,
        "focused_concept_title": "",
        "active_board_index": 0,
        "show_complete_graph": False,
        "show_textbook_figure": False,
        "collapsed_section_ids": [],
        "last_action": "initialized",
        "last_action_reason": "Hybrid adaptive screen ready",
        "history": [],
    }


def _cache_key(session_id: str) -> str:
    return f"ptavo:screen_state:{session_id}"


def get_screen_state(session_id: str) -> dict[str, Any]:
    stored = session_cache.get_json(_cache_key(session_id), default=None)
    base = default_screen_state()
    if isinstance(stored, dict):
        base.update(stored)
    return base


def _save_screen_state(session_id: str, state: dict[str, Any]) -> dict[str, Any]:
    session_cache.set_json(_cache_key(session_id), state, ttl_sec=14400)
    return copy.deepcopy(state)


def sync_board_index(session_id: str, active_board_index: int) -> dict[str, Any]:
    """Keeps screen_state.active_board_index aligned when teacher switches/jumps boards."""
    state = get_screen_state(session_id)
    state["active_board_index"] = max(0, int(active_board_index))
    return _save_screen_state(session_id, state)


def _push_history(state: dict[str, Any]) -> None:
    snap = {
        k: copy.deepcopy(v)
        for k, v in state.items()
        if k != "history"
    }
    history = list(state.get("history") or [])
    history.append(snap)
    state["history"] = history[-15:]


def apply_automatic_adaptation(
    session_id: str,
    intent: str,
    active_concept_id: str | None = None,
    active_concept_title: str = "",
    board_index: int | None = None,
    total_boards: int = 0,
) -> dict[str, Any]:
    """
    PTAVO Module 5: Context-driven screen adaptation in 'automatic' or 'hybrid' mode.
    Debounces repetitive updates and honors teacher Pause / Lock overrides.
    """
    state = get_screen_state(session_id)
    if state["mode"] == "voice" or state["adaptation_paused"] or state["layout_locked"]:
        return state

    target_view = state["view_mode"]
    target_zoom = float(state["zoom_level"])
    target_graph = bool(state["show_complete_graph"])
    reason = "Maintained current view"

    if intent == "topic_introduction":
        target_view = "overview"
        target_zoom = 1.0
        target_graph = True
        reason = "Topic introduction detected: showing concept graph overview"
    elif intent == "comparison":
        target_view = "comparison"
        target_zoom = 1.05
        target_graph = False
        reason = "Comparison intent detected: adapted to side-by-side comparison"
    elif intent in ("process", "classification", "concept_relationship"):
        target_view = "diagram"
        target_zoom = 1.08
        target_graph = intent == "concept_relationship"
        reason = f"{intent.replace('_', ' ').title()} detected: focusing progressive visual diagram"
    elif intent in ("definition", "explanation", "example", "mathematical_derivation"):
        target_view = "detail"
        target_zoom = 1.1
        reason = f"{intent.replace('_', ' ').title()} detected: focusing active concept details"

    concept_changed = bool(active_concept_id and active_concept_id != state.get("focused_concept_id"))
    view_changed = target_view != state["view_mode"] or abs(target_zoom - float(state["zoom_level"])) >= 0.08

    if concept_changed or view_changed:
        _push_history(state)
        state["view_mode"] = target_view
        state["zoom_level"] = round(max(0.7, min(1.5, target_zoom)), 2)
        state["show_complete_graph"] = target_graph
        if active_concept_id:
            state["focused_concept_id"] = active_concept_id
            state["focused_concept_title"] = active_concept_title
        if board_index is not None and total_boards > 0:
            state["active_board_index"] = max(0, min(board_index, total_boards - 1))
        state["last_action"] = f"auto_{intent}"
        state["last_action_reason"] = reason
        return _save_screen_state(session_id, state)

    return state


def execute_voice_screen_command(
    session_id: str,
    action: str,
    target: str = "",
    concepts: list[dict[str, Any]] | None = None,
    active_section_id: str | None = None,
    total_boards: int = 0,
) -> dict[str, Any]:
    """
    Executes a verified teacher voice command against the adaptive screen state
    (active in 'voice' or 'hybrid' mode). Supports full undo via 'go_back'.
    """
    state = get_screen_state(session_id)
    if state["mode"] == "automatic" and action not in ("go_back",):
        return state
    if state["layout_locked"] and action != "go_back":
        state["last_action"] = f"blocked_{action}"
        state["last_action_reason"] = "Layout is locked by teacher."
        return _save_screen_state(session_id, state)

    if action == "go_back":
        history = list(state.get("history") or [])
        if history:
            prev = history.pop()
            prev["history"] = history
            prev["last_action"] = "go_back"
            prev["last_action_reason"] = "Restored previous classroom screen view"
            return _save_screen_state(session_id, prev)
        return state

    _push_history(state)

    if action == "zoom_in":
        state["zoom_level"] = round(min(1.5, float(state["zoom_level"]) + 0.2), 2)
        state["view_mode"] = "detail"
        state["last_action_reason"] = f"Zoomed in to {int(state['zoom_level'] * 100)}%"
    elif action == "zoom_out":
        state["zoom_level"] = 1.0
        state["view_mode"] = "overview"
        state["show_complete_graph"] = False
        state["last_action_reason"] = "Zoomed out to overview"
    elif action == "show_complete_diagram":
        state["show_complete_graph"] = True
        state["view_mode"] = "diagram"
        state["zoom_level"] = 1.0
        state["last_action_reason"] = "Expanded complete concept graph & diagram"
    elif action == "focus_concept":
        matched = None
        t_low = (target or "").lower().strip()
        if t_low and concepts:
            for c in concepts:
                title = str(c.get("title") or "")
                if t_low in title.lower() or any(w in title.lower() for w in t_low.split() if len(w) > 3):
                    matched = c
                    break
        if matched:
            state["focused_concept_id"] = matched["id"]
            state["focused_concept_title"] = matched["title"]
            state["last_action_reason"] = f"Focused concept: {matched['title']}"
        else:
            state["focused_concept_title"] = target or state.get("focused_concept_title", "")
            state["last_action_reason"] = f"Focused section: {target or 'current topic'}"
        state["view_mode"] = "detail"
        state["zoom_level"] = 1.2
    elif action == "compare_concepts":
        state["view_mode"] = "comparison"
        state["zoom_level"] = 1.05
        state["last_action_reason"] = "Switched to comparison layout"
    elif action == "hide_element":
        collapsed = list(state.get("collapsed_section_ids") or [])
        if active_section_id and active_section_id not in collapsed:
            collapsed.append(active_section_id)
        state["collapsed_section_ids"] = collapsed
        state["last_action_reason"] = "Collapsed active element"
    elif action == "show_textbook_diagram":
        state["show_textbook_figure"] = True
        state["view_mode"] = "textbook_figure"
        state["last_action_reason"] = "Displaying original textbook diagram"
    elif action == "next_topic":
        if total_boards > 0:
            state["active_board_index"] = min(total_boards - 1, int(state.get("active_board_index", 0)) + 1)
        state["view_mode"] = "detail"
        state["last_action_reason"] = "Moved to next topic"

    state["last_action"] = action
    return _save_screen_state(session_id, state)


def update_manual_screen_control(
    session_id: str,
    updates: dict[str, Any],
) -> dict[str, Any]:
    """Handles explicit teacher UI controls (mode, pause, lock, zoom, undo, expand, focus)."""
    if updates.get("undo"):
        return execute_voice_screen_command(session_id, "go_back")

    state = get_screen_state(session_id)
    _push_history(state)

    if updates.get("mode") in SCREEN_MODES:
        state["mode"] = updates["mode"]
    if "adaptation_paused" in updates and updates["adaptation_paused"] is not None:
        state["adaptation_paused"] = bool(updates["adaptation_paused"])
    if "layout_locked" in updates and updates["layout_locked"] is not None:
        state["layout_locked"] = bool(updates["layout_locked"])
    if "zoom_level" in updates and updates["zoom_level"] is not None:
        state["zoom_level"] = round(max(0.7, min(1.55, float(updates["zoom_level"]))), 2)
    if updates.get("view_mode") in ("overview", "detail", "comparison", "diagram", "textbook_figure"):
        state["view_mode"] = updates["view_mode"]
    if "focused_concept_id" in updates:
        state["focused_concept_id"] = updates["focused_concept_id"]
    if "focused_concept_title" in updates and updates["focused_concept_title"] is not None:
        state["focused_concept_title"] = str(updates["focused_concept_title"])
    if "show_complete_graph" in updates and updates["show_complete_graph"] is not None:
        state["show_complete_graph"] = bool(updates["show_complete_graph"])
    if "show_textbook_figure" in updates and updates["show_textbook_figure"] is not None:
        state["show_textbook_figure"] = bool(updates["show_textbook_figure"])
    if "collapsed_section_ids" in updates and isinstance(updates["collapsed_section_ids"], list):
        state["collapsed_section_ids"] = list(updates["collapsed_section_ids"])
    if "active_board_index" in updates and updates["active_board_index"] is not None:
        state["active_board_index"] = max(0, int(updates["active_board_index"]))

    state["last_action"] = "teacher_override"
    state["last_action_reason"] = updates.get("reason") or "Teacher updated screen control"
    return _save_screen_state(session_id, state)
