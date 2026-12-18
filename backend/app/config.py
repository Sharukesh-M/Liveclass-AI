from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent
DEFAULT_STORAGE_DIR = PROJECT_ROOT / "storage"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(PROJECT_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "LIVECLASS AI"
    app_version: str = "1.0.0"
    app_env: str = Field(default="development")
    app_host: str = Field(default="127.0.0.1")
    app_port: int = Field(default=8765)
    wireless_mic_gateway_enabled: bool = Field(default=True)
    wireless_mic_port: int = Field(default=8766)
    log_level: str = Field(default="INFO")

    storage_dir: Path = Field(default=DEFAULT_STORAGE_DIR)
    database_url: str = Field(default="")
    redis_url: str = Field(default="redis://localhost:6379/0")

    # Local & Cloud LLM Defaults
    ollama_base_url: str = Field(default="http://127.0.0.1:11434")
    ollama_default_model: str = Field(default="llama3.2")
    gemini_api_key: str = Field(default="")
    gemini_default_model: str = Field(default="gemini-3.5-flash-lite")
    groq_api_key: str = Field(default="")
    groq_default_model: str = Field(default="openai/gpt-oss-120b")

    # Speech-to-Text
    whisper_model_size: str = Field(default="base")
    whisper_device: str = Field(default="auto")
    whisper_compute_type: str = Field(default="int8")

    # RAG & Vector Store
    embedding_model_name: str = Field(default="all-MiniLM-L6-v2")
    chroma_persist_dir: str = Field(default="")

    # Upload Limits
    max_pdf_size_mb: int = Field(default=100)
    max_audio_chunk_mb: int = Field(default=25)

    # Security
    liveclass_master_key: str = Field(default="")

    # Optional ERP
    erp_endpoint_url: str = Field(default="")
    erp_auth_token: str = Field(default="")

    @property
    def resolved_storage_dir(self) -> Path:
        path = Path(self.storage_dir)
        if not path.is_absolute():
            path = (BACKEND_DIR / path).resolve()
        for sub in (
            "textbooks",
            "sessions",
            "generated_pdfs",
            "reports",
            "models",
            "backups",
            "security",
            "chroma",
            "voice_profiles",
        ):
            (path / sub).mkdir(parents=True, exist_ok=True)
        return path

    @property
    def resolved_database_url(self) -> str:
        if self.database_url.strip():
            return self.database_url.strip()
        db_file = self.resolved_storage_dir / "liveclass.db"
        return f"sqlite:///{db_file}"

    @property
    def resolved_chroma_dir(self) -> Path:
        if self.chroma_persist_dir.strip():
            p = Path(self.chroma_persist_dir)
            if not p.is_absolute():
                p = (BACKEND_DIR / p).resolve()
            p.mkdir(parents=True, exist_ok=True)
            return p
        return self.resolved_storage_dir / "chroma"


@lru_cache
def get_settings() -> Settings:
    return Settings()
