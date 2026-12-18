from __future__ import annotations

import shutil
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.models import AIProviderConfiguration, ApplicationSettings, LectureSession
from app.security.crypto import KeyVault
from app.utils.logger import get_logger

logger = get_logger("bootstrap")


DEFAULT_APP_SETTINGS = {
    "general": {
        "institution_name": "LIVECLASS Academic Institution",
        "institution_code": "",
        "institution_logo_path": "",
        "department": "Computer Science & Engineering",
        "default_teacher_name": "Professor",
        "default_language": "en",
        "date_format": "YYYY-MM-DD",
        "time_format": "24h",
        "auto_save_interval_sec": 15,
    },
    "audio": {
        "selected_device_id": "default",
        "capture_mode": "microphone",
        "noise_suppression_enabled": True,
        "vad_enabled": True,
        "teacher_voice_filtering": True,
        "voice_confidence_threshold": 0.62,
        "chunk_duration_sec": 10.0,
        "chunk_overlap_sec": 2.0,
        "store_local_audio": False,
    },
    "rag": {
        "embedding_model": "all-MiniLM-L6-v2",
        "top_k_bm25": 6,
        "top_k_vector": 6,
        "rerank_top_k": 4,
        "reranking_enabled": True,
        "allow_general_llm_fallback": True,
        "chunk_size_chars": 900,
        "chunk_overlap_chars": 150,
    },
    "projector": {
        "auto_select_external": True,
        "fullscreen_on_open": True,
        "font_scale": 1.0,
        "show_references": True,
        "show_page_indicator": True,
    },
    "document": {
        "page_size": "A4",
        "font_family": "Helvetica",
        "include_cover": True,
        "include_footer": True,
        "export_dir": "",
    },
    "erp": {
        "enabled": False,
        "endpoint_url": "",
        "auth_type": "bearer",
        "encrypted_token": "",
        "require_teacher_approval": True,
    },
    "privacy": {
        "require_voice_consent": True,
        "cloud_ai_warning": True,
        "store_transcript_history": True,
    },
    "teacher_preferences": {
        "visualization_mode": "automatic",
        "preferred_viz_style": "concept_map",
        "auto_zoom_enabled": True,
        "content_density": "balanced",
        "text_size": "large",
        "display_layout": "hybrid",
        "voice_command_sensitivity": 0.72,
        "transition_speed": "smooth",
        "auto_confirm_concept_completion": False,
    },
}


def seed_defaults(db: Session) -> None:
    settings = get_settings()
    vault = KeyVault()

    app_settings = db.query(ApplicationSettings).filter(ApplicationSettings.id == 1).first()
    if app_settings is None:
        app_settings = ApplicationSettings(id=1, settings_json=DEFAULT_APP_SETTINGS)
        db.add(app_settings)

    provider_defaults = [
        {
            "provider": "ollama",
            "is_default": True,
            "is_fallback": False,
            "base_url": settings.ollama_base_url,
            "default_model": settings.ollama_default_model,
            "api_key": "",
        },
        {
            "provider": "gemini",
            "is_default": False,
            "is_fallback": True,
            "base_url": "https://generativelanguage.googleapis.com",
            "default_model": settings.gemini_default_model,
            "api_key": settings.gemini_api_key,
        },
        {
            "provider": "groq",
            "is_default": False,
            "is_fallback": False,
            "base_url": "https://api.groq.com/openai/v1",
            "default_model": settings.groq_default_model,
            "api_key": settings.groq_api_key,
        },
    ]

    for item in provider_defaults:
        existing = (
            db.query(AIProviderConfiguration)
            .filter(AIProviderConfiguration.provider == item["provider"])
            .first()
        )
        if existing is None:
            enc_key = vault.encrypt(item["api_key"]) if item["api_key"] else ""
            db.add(
                AIProviderConfiguration(
                    provider=item["provider"],
                    is_default=item["is_default"],
                    is_fallback=item["is_fallback"],
                    base_url=item["base_url"],
                    default_model=item["default_model"],
                    encrypted_api_key=enc_key,
                )
            )
        else:
            if not existing.encrypted_api_key and item["api_key"]:
                existing.encrypted_api_key = vault.encrypt(item["api_key"])
            if item["provider"] == "gemini" and existing.default_model == "gemini-2.5-flash":
                existing.default_model = "gemini-3.5-flash-lite"
            if item["provider"] == "groq" and existing.default_model == "llama-3.3-70b-versatile":
                existing.default_model = "openai/gpt-oss-120b"

    # Upgrade deprecated Gemini/Groq models on existing sessions automatically
    db.query(LectureSession).filter(
        LectureSession.ai_provider == "gemini",
        LectureSession.ai_model == "gemini-2.5-flash",
    ).update({LectureSession.ai_model: "gemini-3.5-flash-lite"})
    db.query(LectureSession).filter(
        LectureSession.ai_provider == "groq",
        LectureSession.ai_model == "llama-3.3-70b-versatile",
    ).update({LectureSession.ai_model: "openai/gpt-oss-120b"})
    db.commit()


def create_database_backup() -> Path:
    settings = get_settings()
    storage = settings.resolved_storage_dir
    db_file = storage / "liveclass.db"
    backup_dir = storage / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    dest = backup_dir / f"liveclass_backup_{ts}.db"
    if db_file.exists():
        shutil.copy2(db_file, dest)
    else:
        dest.write_text("PostgreSQL external database; use pg_dump for full snapshot.", encoding="utf-8")
    return dest


def get_storage_diagnostics() -> dict[str, object]:
    settings = get_settings()
    storage = settings.resolved_storage_dir
    usage = shutil.disk_usage(storage)
    total_bytes = 0
    for path in storage.rglob("*"):
        if path.is_file():
            total_bytes += path.stat().st_size
    return {
        "storage_dir": str(storage),
        "used_by_liveclass_mb": round(total_bytes / (1024 * 1024), 2),
        "disk_free_gb": round(usage.free / (1024**3), 2),
        "disk_total_gb": round(usage.total / (1024**3), 2),
        "low_disk_warning": usage.free < 2 * (1024**3),
    }
