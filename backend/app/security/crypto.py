from __future__ import annotations

import os
import re
import uuid
from pathlib import Path
from typing import Iterable

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException, UploadFile

from app.config import get_settings


SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")


class KeyVault:
    """Encrypts and decrypts sensitive API keys using a local machine Fernet key."""

    def __init__(self, key_file: Path | None = None, master_key: str | None = None):
        settings = get_settings()
        self.key_file = key_file or (settings.resolved_storage_dir / "security" / "master.key")
        self._explicit_key = (master_key or settings.liveclass_master_key).strip()
        self._fernet: Fernet | None = None

    def _get_fernet(self) -> Fernet:
        if self._fernet is not None:
            return self._fernet

        if self._explicit_key:
            key_bytes = self._explicit_key.encode("utf-8")
        else:
            self.key_file.parent.mkdir(parents=True, exist_ok=True)
            if self.key_file.exists():
                key_bytes = self.key_file.read_bytes().strip()
            else:
                key_bytes = Fernet.generate_key()
                self.key_file.write_bytes(key_bytes)
                try:
                    os.chmod(self.key_file, 0o600)
                except OSError:
                    pass
        self._fernet = Fernet(key_bytes)
        return self._fernet

    def encrypt(self, plaintext: str) -> str:
        if not plaintext:
            return ""
        return self._get_fernet().encrypt(plaintext.encode("utf-8")).decode("utf-8")

    def decrypt(self, ciphertext: str) -> str:
        if not ciphertext:
            return ""
        try:
            return self._get_fernet().decrypt(ciphertext.encode("utf-8")).decode("utf-8")
        except InvalidToken:
            return ""


def mask_secret(secret: str, visible_tail: int = 4) -> str:
    if not secret:
        return ""
    if len(secret) <= visible_tail + 2:
        return "*" * len(secret)
    return f"{'*' * min(12, len(secret) - visible_tail)}{secret[-visible_tail:]}"


def sanitize_filename(filename: str) -> str:
    base = Path(filename or "document.pdf").name
    cleaned = SAFE_FILENAME_RE.sub("_", base).strip("._")
    if not cleaned:
        cleaned = f"file_{uuid.uuid4().hex[:8]}"
    return cleaned[:160]


async def validate_and_save_upload(
    upload: UploadFile,
    dest_dir: Path,
    allowed_extensions: Iterable[str],
    max_size_bytes: int,
) -> tuple[Path, int, str]:
    """Validates extension, magic bytes (for PDF), and size before persisting."""
    original_name = upload.filename or "upload"
    safe_name = sanitize_filename(original_name)
    ext = Path(safe_name).suffix.lower()
    allowed = {e.lower() for e in allowed_extensions}
    if ext not in allowed:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(allowed))}",
        )

    content = await upload.read()
    size = len(content)
    if size == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if size > max_size_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds maximum allowed size of {max_size_bytes // (1024 * 1024)} MB.",
        )

    if ext == ".pdf" and not content.startswith(b"%PDF"):
        raise HTTPException(status_code=400, detail="Invalid PDF file header.")

    dest_dir.mkdir(parents=True, exist_ok=True)
    unique_name = f"{uuid.uuid4().hex[:10]}_{safe_name}"
    dest_path = (dest_dir / unique_name).resolve()
    if dest_dir.resolve() not in dest_path.parents:
        raise HTTPException(status_code=400, detail="Invalid storage path.")

    dest_path.write_bytes(content)
    return dest_path, size, safe_name
