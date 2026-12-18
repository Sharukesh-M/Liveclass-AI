from __future__ import annotations

import copy
from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.schemas import AIProviderUpdateRequest, ERPConfigTestRequest
from app.database.bootstrap import (
    DEFAULT_APP_SETTINGS,
    create_database_backup,
    get_storage_diagnostics,
)
from app.database.models import AIProviderConfiguration, ApplicationSettings
from app.database.session import check_db_health, get_db
from app.memory.session_cache import session_cache
from app.security.crypto import KeyVault, mask_secret
from app.utils.metrics import compute_latency_summary

router = APIRouter(prefix="/api/settings", tags=["settings"])


def _deep_merge(base: dict[str, Any], updates: dict[str, Any]) -> dict[str, Any]:
    result = copy.deepcopy(base)
    for k, v in updates.items():
        if isinstance(v, dict) and isinstance(result.get(k), dict):
            result[k] = _deep_merge(result[k], v)
        else:
            result[k] = v
    return result


@router.get("")
def get_all_settings(db: Session = Depends(get_db)):
    row = db.query(ApplicationSettings).filter(ApplicationSettings.id == 1).first()
    data = _deep_merge(DEFAULT_APP_SETTINGS, row.settings_json if row else {})
    # Never return plaintext ERP token
    erp = data.get("erp", {})
    if erp.get("encrypted_token"):
        vault = KeyVault()
        raw = vault.decrypt(erp["encrypted_token"])
        erp["token_masked"] = mask_secret(raw)
        erp["has_token"] = bool(raw)
    else:
        erp["token_masked"] = ""
        erp["has_token"] = False
    erp.pop("encrypted_token", None)
    return data


@router.put("")
def update_all_settings(payload: dict[str, Any], db: Session = Depends(get_db)):
    row = db.query(ApplicationSettings).filter(ApplicationSettings.id == 1).first()
    current = row.settings_json if row else copy.deepcopy(DEFAULT_APP_SETTINGS)

    # Handle ERP auth token encryption if provided
    erp_update = payload.get("erp")
    if isinstance(erp_update, dict) and "auth_token" in erp_update:
        token = str(erp_update.pop("auth_token") or "")
        if token:
            erp_update["encrypted_token"] = KeyVault().encrypt(token)

    merged = _deep_merge(DEFAULT_APP_SETTINGS, _deep_merge(current, payload))
    if row is None:
        row = ApplicationSettings(id=1, settings_json=merged)
        db.add(row)
    else:
        row.settings_json = merged
    db.commit()
    return get_all_settings(db)


@router.get("/providers")
def list_ai_providers(db: Session = Depends(get_db)):
    vault = KeyVault()
    rows = db.query(AIProviderConfiguration).order_by(AIProviderConfiguration.provider).all()
    items = []
    for row in rows:
        decrypted = vault.decrypt(row.encrypted_api_key) if row.encrypted_api_key else ""
        items.append(
            {
                "id": row.id,
                "provider": row.provider,
                "is_default": row.is_default,
                "is_fallback": row.is_fallback,
                "base_url": row.base_url,
                "default_model": row.default_model,
                "has_api_key": bool(decrypted),
                "api_key_masked": mask_secret(decrypted),
                "last_test_status": row.last_test_status,
                "last_test_message": row.last_test_message,
                "is_cloud": row.provider in ("gemini", "groq"),
            }
        )
    return items


@router.put("/providers")
def update_ai_provider(req: AIProviderUpdateRequest, db: Session = Depends(get_db)):
    row = (
        db.query(AIProviderConfiguration)
        .filter(AIProviderConfiguration.provider == req.provider)
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail=f"Unknown provider: {req.provider}")

    if req.is_default:
        db.query(AIProviderConfiguration).update({AIProviderConfiguration.is_default: False})
    if req.is_fallback:
        db.query(AIProviderConfiguration).update({AIProviderConfiguration.is_fallback: False})

    row.is_default = req.is_default
    row.is_fallback = req.is_fallback
    if req.base_url:
        row.base_url = req.base_url.strip()
    if req.default_model:
        row.default_model = req.default_model.strip()
    if req.api_key is not None:
        cleaned = req.api_key.strip()
        row.encrypted_api_key = KeyVault().encrypt(cleaned) if cleaned else ""

    db.commit()
    return list_ai_providers(db)


@router.post("/providers/{provider}/test")
async def test_ai_provider(provider: str, db: Session = Depends(get_db)):
    row = (
        db.query(AIProviderConfiguration)
        .filter(AIProviderConfiguration.provider == provider)
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail=f"Unknown provider: {provider}")

    vault = KeyVault()
    api_key = vault.decrypt(row.encrypted_api_key) if row.encrypted_api_key else ""
    status = "unavailable"
    message = ""
    models: list[str] = []

    if provider == "ollama":
        base = (row.base_url or "http://127.0.0.1:11434").rstrip("/")
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                resp = await client.get(f"{base}/api/tags")
                if resp.status_code == 200:
                    data = resp.json()
                    models = [m.get("name", "") for m in data.get("models", []) if m.get("name")]
                    status = "connected"
                    message = f"Ollama reachable ({len(models)} local models)."
                else:
                    message = f"Ollama returned HTTP {resp.status_code}."
        except Exception as exc:
            message = f"Ollama server unreachable at {base}: {exc}"

    elif provider == "gemini":
        if not api_key:
            status = "unconfigured"
            message = "Gemini API key is not configured."
        else:
            try:
                from google import genai  # type: ignore

                client = genai.Client(api_key=api_key)
                listed = list(client.models.list())
                models = [getattr(m, "name", "").replace("models/", "") for m in listed[:15]]
                status = "connected"
                message = "Gemini API verified successfully."
            except Exception as exc:
                status = "error"
                message = f"Gemini verification failed: {exc}"

    elif provider == "groq":
        if not api_key:
            status = "unconfigured"
            message = "Groq API key is not configured."
        else:
            try:
                async with httpx.AsyncClient(timeout=6.0) as client:
                    resp = await client.get(
                        f"{(row.base_url or 'https://api.groq.com/openai/v1').rstrip('/')}/models",
                        headers={"Authorization": f"Bearer {api_key}"},
                    )
                    if resp.status_code == 200:
                        data = resp.json()
                        models = [m.get("id", "") for m in data.get("data", []) if m.get("id")]
                        status = "connected"
                        message = f"Groq API verified ({len(models)} models)."
                    else:
                        status = "error"
                        message = f"Groq API returned HTTP {resp.status_code}."
            except Exception as exc:
                status = "error"
                message = f"Groq verification failed: {exc}"

    row.last_test_status = status
    row.last_test_message = message
    db.commit()
    return {"provider": provider, "status": status, "message": message, "models": models}


@router.get("/diagnostics")
def get_system_diagnostics(db: Session = Depends(get_db)):
    db_health = check_db_health()
    storage = get_storage_diagnostics()
    providers = list_ai_providers(db)
    return {
        "database": db_health,
        "cache": {"mode": session_cache.backend_mode()},
        "storage": storage,
        "providers": providers,
        "latency_metrics": compute_latency_summary(db),
    }


@router.post("/backup")
def trigger_backup():
    dest = create_database_backup()
    return {"backup_path": str(dest), "filename": dest.name}


@router.post("/erp/test")
async def test_erp_connection(req: ERPConfigTestRequest):
    if not req.endpoint_url.strip():
        raise HTTPException(status_code=400, detail="ERP endpoint URL is required.")
    try:
        headers = {"Authorization": f"Bearer {req.auth_token}"} if req.auth_token else {}
        async with httpx.AsyncClient(timeout=4.0) as client:
            resp = await client.head(req.endpoint_url.strip(), headers=headers)
        return {"reachable": resp.status_code < 500, "status_code": resp.status_code}
    except Exception as exc:
        return {"reachable": False, "status_code": None, "detail": str(exc)}
