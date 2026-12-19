from __future__ import annotations

from pathlib import Path

from app.diagrams.validator import validate_and_repair_mermaid, validate_graphviz_dot
from app.llm.provider_manager import llm_manager
from app.security.crypto import KeyVault, mask_secret


def test_key_vault_encryption_and_masking(tmp_path: Path):
    vault = KeyVault(key_file=tmp_path / "master.key")
    secret = "AIzaSyExampleSecretKey1234567890"
    encrypted = vault.encrypt(secret)
    assert encrypted != secret
    assert vault.decrypt(encrypted) == secret
    assert mask_secret(secret).endswith("7890")
    assert secret not in mask_secret(secret)


def test_llm_structured_json_validation_and_repair():
    raw_with_fence_and_trailing_comma = """```json
    {
      "topic": "Deadlocks",
      "subtopic": "Coffman Conditions",
      "title": "Four Necessary Conditions for Deadlock",
      "content_type": "definition",
      "priority": 8,
      "explanation": "A deadlock requires four simultaneous conditions.",
      "definitions": [{"term": "Deadlock", "definition": "Permanent blocking of competing processes."}],
      "bullet_points": ["Mutual Exclusion", "Hold and Wait", "No Preemption", "Circular Wait",],
      "source_type": "textbook_verified",
      "confidence": 0.92,
    }
    ```"""

    validated, err = llm_manager.parse_and_validate_content(
        raw_text=raw_with_fence_and_trailing_comma,
        session_id="sess-1",
        timestamp_sec=12.5,
        verified_references=[
            {
                "document_id": "doc-1",
                "document_title": "OS Textbook",
                "chapter": "Ch 8",
                "page_number": 312,
                "excerpt": "Four conditions...",
            }
        ],
        allow_general_llm_fallback=True,
    )
    assert err == ""
    assert validated is not None
    assert validated.content_type == "definition"
    assert validated.references[0].page_number == 312

    # When no verified references exist, source_type must NOT claim textbook_verified
    validated_no_ref, err2 = llm_manager.parse_and_validate_content(
        raw_text=raw_with_fence_and_trailing_comma,
        session_id="sess-1",
        timestamp_sec=12.5,
        verified_references=[],
        allow_general_llm_fallback=True,
    )
    assert err2 == ""
    assert validated_no_ref is not None
    assert validated_no_ref.source_type == "unverified_general"
    assert validated_no_ref.references == []

    # Null list fields emitted by LLMs must coerce cleanly without validation retry errors
    raw_with_null_fields = """{
      "topic": "Python Basics",
      "subtopic": null,
      "title": "Variables & Types",
      "content_type": "explanation",
      "explanation": "Variables bind names to objects.",
      "definitions": null,
      "bullet_points": null,
      "examples": null,
      "formula": null,
      "visualization": null,
      "comparison_data": null
    }"""
    validated_nulls, err3 = llm_manager.parse_and_validate_content(
        raw_text=raw_with_null_fields,
        session_id="sess-null-test",
        timestamp_sec=5.0,
        verified_references=[],
        allow_general_llm_fallback=True,
    )
    assert err3 == ""
    assert validated_nulls is not None
    assert validated_nulls.examples == []
    assert validated_nulls.definitions == []
    assert validated_nulls.bullet_points == []


def test_mermaid_and_graphviz_validation():
    good = validate_and_repair_mermaid("```mermaid\nA[Start] --> B[Verify]<br/>C\n```")
    assert good.is_valid is True
    assert good.repaired_code.startswith("flowchart LR")
    assert "<br/>" not in good.repaired_code

    bad = validate_and_repair_mermaid("flowchart LR\n  A[Unclosed --> B[Node]")
    assert bad.is_valid is False

    html_tags = validate_and_repair_mermaid("flowchart LR\n  A[<!DOCTYPE>] --> B[]")
    assert html_tags.is_valid is True
    assert "[]" not in html_tags.repaired_code
    assert "<!DOCTYPE>" not in html_tags.repaired_code

    dot_ok = validate_graphviz_dot("A -> B -> C;")
    assert dot_ok.is_valid is True
    assert "digraph" in dot_ok.repaired_code
