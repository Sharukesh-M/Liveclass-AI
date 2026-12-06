from __future__ import annotations

import hashlib
import importlib.util
import io
from dataclasses import dataclass
from typing import Any

import numpy as np
from PIL import Image

from app.utils.logger import get_logger

logger = get_logger("ocr.screen")


def _has_pkg(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


@dataclass
class OCRFrameResult:
    changed: bool
    extracted_text: str
    headings: list[str]
    math_candidates: list[str]
    engine: str
    available: bool
    message: str = ""


class ScreenOCREngine:
    """
    Optional authorized presentation/screen capture OCR module.
    Uses frame hashing/diffing to skip unchanged slides and OpenCV + PaddleOCR when installed.
    Does not claim physical blackboard handwriting recognition without a dedicated camera pipeline.
    """

    def __init__(self):
        self._ocr = None
        self._last_frame_sig: dict[str, str] = {}

    def status(self) -> dict[str, Any]:
        has_cv2 = _has_pkg("cv2")
        has_paddle = _has_pkg("paddleocr")
        return {
            "opencv_installed": has_cv2,
            "paddleocr_installed": has_paddle,
            "available": has_paddle,
        }

    def _compute_dhash(self, image: Image.Image) -> str:
        gray = image.convert("L").resize((9, 8), Image.Resampling.LANCZOS)
        arr = np.asarray(gray, dtype=np.int16)
        diff = arr[:, 1:] > arr[:, :-1]
        bits = "".join("1" if b else "0" for b in diff.flatten())
        return hashlib.sha1(bits.encode()).hexdigest()[:16]

    def process_frame(self, session_id: str, image_bytes: bytes) -> OCRFrameResult:
        try:
            img = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        except Exception as exc:
            return OCRFrameResult(False, "", [], [], "none", False, f"Invalid image frame: {exc}")

        sig = self._compute_dhash(img)
        if self._last_frame_sig.get(session_id) == sig:
            return OCRFrameResult(False, "", [], [], "frame_diff_skip", True, "Slide unchanged; skipped OCR.")
        self._last_frame_sig[session_id] = sig

        if not _has_pkg("paddleocr"):
            return OCRFrameResult(
                changed=True,
                extracted_text="",
                headings=[],
                math_candidates=[],
                engine="paddleocr_uninstalled",
                available=False,
                message="PaddleOCR is not installed in the base environment. Install backend/requirements-ml.txt to enable slide OCR.",
            )

        try:
            if self._ocr is None:
                from paddleocr import PaddleOCR  # type: ignore

                self._ocr = PaddleOCR(use_angle_cls=True, lang="en", show_log=False)
            np_img = np.array(img)
            if _has_pkg("cv2"):
                import cv2  # type: ignore

                np_img = cv2.cvtColor(np_img, cv2.COLOR_RGB2BGR)
            result = self._ocr.ocr(np_img, cls=True)
            lines: list[str] = []
            for block in result or []:
                for item in block or []:
                    if len(item) >= 2 and isinstance(item[1], (list, tuple)):
                        text = str(item[1][0]).strip()
                        if text:
                            lines.append(text)
            full_text = "\n".join(lines)
            headings = [ln for ln in lines[:4] if 3 <= len(ln) <= 90]
            math_candidates = [ln for ln in lines if any(sym in ln for sym in ("=", "∑", "∫", "√", "^", "/"))]
            return OCRFrameResult(
                changed=True,
                extracted_text=full_text,
                headings=headings,
                math_candidates=math_candidates,
                engine="paddleocr",
                available=True,
            )
        except Exception as exc:
            logger.warning("OCR execution failed: %s", exc)
            return OCRFrameResult(True, "", [], [], "paddleocr", False, str(exc))


screen_ocr = ScreenOCREngine()
