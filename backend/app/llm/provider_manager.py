from __future__ import annotations

import asyncio
import json
import re
from dataclasses import dataclass
from typing import Any

import httpx
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.api.schemas import StructuredContentPayload
from app.database.models import AIProviderConfiguration
from app.security.crypto import KeyVault
from app.utils.logger import get_logger

logger = get_logger("llm.manager")


@dataclass
class LLMCallResult:
    ok: bool
    provider_used: str
    model_used: str
    raw_text: str
    fallback_triggered: bool = False
    fallback_reason: str = ""
    error_message: str = ""


def _extract_json_block(text: str) -> str:
    cleaned = (text or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned)
    if fence:
        cleaned = fence.group(1).strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end != -1 and end > start:
        return cleaned[start : end + 1]
    return cleaned


class UnifiedLLMManager:
    """
    Unified interface for Ollama (local), Google Gemini, and Groq.
    Handles encrypted key retrieval, explicit fallback notification, and JSON repair.
    """

    def _get_provider_config(self, db: Session, provider_name: str) -> AIProviderConfiguration | None:
        return (
            db.query(AIProviderConfiguration)
            .filter(AIProviderConfiguration.provider == provider_name)
            .first()
        )

    def _get_fallback_provider(self, db: Session, exclude_provider: str) -> AIProviderConfiguration | None:
        return (
            db.query(AIProviderConfiguration)
            .filter(
                AIProviderConfiguration.is_fallback.is_(True),
                AIProviderConfiguration.provider != exclude_provider,
            )
            .first()
        )

    async def _invoke_single(
        self,
        cfg: AIProviderConfiguration,
        system_prompt: str,
        user_prompt: str,
        model_override: str = "",
    ) -> tuple[bool, str, str, str]:
        provider = cfg.provider
        model = (model_override or cfg.default_model).strip()
        vault = KeyVault()
        api_key = vault.decrypt(cfg.encrypted_api_key) if cfg.encrypted_api_key else ""

        if provider == "ollama":
            base = (cfg.base_url or "http://127.0.0.1:11434").rstrip("/")
            try:
                async with httpx.AsyncClient(timeout=45.0) as client:
                    resp = await client.post(
                        f"{base}/api/chat",
                        json={
                            "model": model or "llama3.2",
                            "stream": False,
                            "format": "json",
                            "messages": [
                                {"role": "system", "content": system_prompt},
                                {"role": "user", "content": user_prompt},
                            ],
                        },
                    )
                    if resp.status_code != 200:
                        return False, model, "", f"Ollama HTTP {resp.status_code}: {resp.text[:200]}"
                    data = resp.json()
                    content = data.get("message", {}).get("content", "")
                    return True, model, content, ""
            except Exception as exc:
                return False, model, "", f"Ollama unavailable: {exc}"

        if provider == "gemini":
            if not api_key:
                return False, model, "", "Gemini API key is not configured."
            if not model or model == "gemini-2.5-flash":
                model = "gemini-3.5-flash-lite"
            candidates = list(dict.fromkeys([model, "gemini-3.5-flash", "gemini-3.6-flash"]))
            last_err = ""
            try:
                from google import genai  # type: ignore
                from google.genai import types  # type: ignore

                client = genai.Client(api_key=api_key)
                for idx, candidate in enumerate(candidates):
                    try:
                        def _call_gemini(m: str = candidate):
                            return client.models.generate_content(
                                model=m,
                                contents=user_prompt,
                                config=types.GenerateContentConfig(
                                    system_instruction=system_prompt,
                                    response_mime_type="application/json",
                                    temperature=0.2,
                                ),
                            )

                        response = await asyncio.wait_for(asyncio.to_thread(_call_gemini), timeout=20.0)
                        return True, candidate, response.text or "", ""
                    except asyncio.TimeoutError:
                        last_err = f"Gemini request timed out on model '{candidate}'."
                        if idx < len(candidates) - 1:
                            continue
                        break
                    except Exception as exc:
                        last_err = str(exc)
                        if any(code in last_err for code in ("503", "429", "UNAVAILABLE", "NOT_FOUND")) and idx < len(candidates) - 1:
                            await asyncio.sleep(0.6)
                            continue
                        break
                return False, model, "", f"Gemini API error: {last_err}"
            except Exception as exc:
                return False, model, "", f"Gemini API error: {exc}"

        if provider == "groq":
            if not api_key:
                return False, model, "", "Groq API key is not configured."
            if not model or model == "llama-3.3-70b-versatile":
                model = "openai/gpt-oss-120b"
            candidates = list(dict.fromkeys([model, "openai/gpt-oss-120b", "openai/gpt-oss-20b"]))
            last_err = ""
            try:
                from groq import Groq  # type: ignore

                client = Groq(api_key=api_key)
                for idx, candidate in enumerate(candidates):
                    try:
                        def _call_groq(m: str = candidate):
                            return client.chat.completions.create(
                                model=m,
                                messages=[
                                    {"role": "system", "content": system_prompt},
                                    {"role": "user", "content": user_prompt},
                                ],
                                temperature=0.2,
                                response_format={"type": "json_object"},
                            )

                        completion = await asyncio.wait_for(asyncio.to_thread(_call_groq), timeout=20.0)
                        content = completion.choices[0].message.content or ""
                        return True, candidate, content, ""
                    except asyncio.TimeoutError:
                        last_err = f"Groq request timed out on model '{candidate}'."
                        if idx < len(candidates) - 1:
                            continue
                        break
                    except Exception as exc:
                        last_err = str(exc)
                        if any(code in last_err for code in ("model_not_found", "404", "429")):
                            continue
                        break
                return False, model, "", f"Groq API error: {last_err}"
            except Exception as exc:
                return False, model, "", f"Groq API error: {exc}"

        return False, model, "", f"Unsupported provider: {provider}"

    async def generate_raw(
        self,
        db: Session,
        provider_name: str,
        model_override: str,
        system_prompt: str,
        user_prompt: str,
    ) -> LLMCallResult:
        cfg = self._get_provider_config(db, provider_name)
        if cfg is None:
            return LLMCallResult(False, provider_name, model_override, "", error_message="Provider not configured.")

        ok, used_model, text, err = await self._invoke_single(cfg, system_prompt, user_prompt, model_override)
        if ok:
            return LLMCallResult(True, provider_name, used_model, text)

        # Explicit fallback attempt (always surfaced to UI via fallback_triggered=True)
        fb = self._get_fallback_provider(db, provider_name)
        if fb is not None:
            logger.warning("Primary provider %s failed (%s); trying fallback %s", provider_name, err, fb.provider)
            ok2, fb_model, fb_text, err2 = await self._invoke_single(fb, system_prompt, user_prompt, "")
            if ok2:
                return LLMCallResult(
                    ok=True,
                    provider_used=fb.provider,
                    model_used=fb_model,
                    raw_text=fb_text,
                    fallback_triggered=True,
                    fallback_reason=f"Primary '{provider_name}' unavailable ({err}); switched to '{fb.provider}'.",
                )
            err = f"{err} | Fallback '{fb.provider}' also failed: {err2}"

        return LLMCallResult(False, provider_name, used_model, "", error_message=err)

    def parse_and_validate_content(
        self,
        raw_text: str,
        session_id: str,
        timestamp_sec: float,
        verified_references: list[dict[str, Any]],
        allow_general_llm_fallback: bool,
    ) -> tuple[StructuredContentPayload | None, str]:
        """Validates LLM output against StructuredContentPayload and performs controlled repair."""
        json_str = _extract_json_block(raw_text)
        try:
            data = json.loads(json_str)
        except json.JSONDecodeError as exc:
            # Attempt simple trailing-comma repair
            repaired = re.sub(r",\s*([}\]])", r"\1", json_str)
            try:
                data = json.loads(repaired)
            except json.JSONDecodeError:
                return None, f"Invalid JSON from LLM: {exc}"

        if not isinstance(data, dict):
            return None, "LLM output root must be a JSON object."

        # Enforce server-authoritative fields and verified citations
        data["session_id"] = session_id
        data["timestamp"] = timestamp_sec
        data["references"] = [
            {
                "document_id": ref.get("document_id"),
                "document_title": ref.get("document_title", ""),
                "chapter": ref.get("chapter", ""),
                "page_number": ref.get("page_number"),
                "excerpt": (ref.get("excerpt") or "")[:360],
                "verified": True,
            }
            for ref in verified_references
        ]

        if not verified_references:
            if data.get("source_type") in ("textbook_verified", "hybrid"):
                data["source_type"] = "unverified_general" if allow_general_llm_fallback else "teacher_explanation"
        else:
            if data.get("source_type") not in ("textbook_verified", "hybrid"):
                data["source_type"] = "hybrid"

        # Coerce nullable list fields LLMs commonly emit as null
        for list_field in ("definitions", "bullet_points", "examples"):
            if data.get(list_field) is None:
                data[list_field] = []

        # Sanitize optional nested blocks if partially malformed
        if isinstance(data.get("formula"), dict) and not data["formula"].get("latex"):
            data["formula"] = None
        if isinstance(data.get("visualization"), dict) and not data["visualization"].get("code"):
            data["visualization"] = None
        if isinstance(data.get("comparison_data"), dict):
            cols = data["comparison_data"].get("columns") or []
            rows = data["comparison_data"].get("rows") or []
            if not cols or not rows:
                data["comparison_data"] = None

        try:
            validated = StructuredContentPayload.model_validate(data)
            return validated, ""
        except ValidationError as exc:
            return None, f"Pydantic validation error: {exc}"


llm_manager = UnifiedLLMManager()
