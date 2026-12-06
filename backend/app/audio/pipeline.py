from __future__ import annotations

import io
import wave
from dataclasses import dataclass
from typing import Any

import numpy as np
from scipy.signal import butter, sosfilt

from app.utils.logger import get_logger

logger = get_logger("audio.pipeline")

try:
    import sounddevice as sd  # type: ignore
except Exception:
    sd = None

try:
    import torch  # type: ignore
except ImportError:
    torch = None


@dataclass
class AudioChunkMetrics:
    rms_level: float
    noise_floor: float
    snr_db: float
    vad_speech_ratio: float
    has_speech: bool
    duration_sec: float


def list_audio_input_devices() -> list[dict[str, Any]]:
    """Lists available microphone / system audio input devices via SoundDevice (WASAPI on Windows)."""
    devices: list[dict[str, Any]] = []
    if sd is None:
        return [
            {
                "id": "browser_mic",
                "name": "Default Microphone (Desktop WebAudio / Fallback)",
                "channels": 1,
                "sample_rate": 16000,
                "hostapi": "WebAudio",
                "is_default": True,
            }
        ]
    try:
        hostapis = sd.query_hostapis()
        default_in = sd.default.device[0] if isinstance(sd.default.device, (list, tuple)) else sd.default.device
        for idx, dev in enumerate(sd.query_devices()):
            if dev.get("max_input_channels", 0) > 0:
                host_idx = dev.get("hostapi", 0)
                host_name = hostapis[host_idx]["name"] if host_idx < len(hostapis) else "System"
                devices.append(
                    {
                        "id": str(idx),
                        "name": dev.get("name", f"Microphone {idx}"),
                        "channels": int(dev.get("max_input_channels", 1)),
                        "sample_rate": int(dev.get("default_samplerate", 16000)),
                        "hostapi": host_name,
                        "is_default": idx == default_in,
                    }
                )
    except Exception as exc:
        logger.warning("Failed to query audio devices: %s", exc)

    if not devices:
        devices.append(
            {
                "id": "default",
                "name": "System Default Microphone",
                "channels": 1,
                "sample_rate": 16000,
                "hostapi": "Default",
                "is_default": True,
            }
        )
    return devices


def decode_wav_bytes(wav_bytes: bytes) -> tuple[np.ndarray, int]:
    """Decodes PCM16 WAV bytes into float32 mono [-1, 1] numpy array."""
    with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
        sr = wf.getframerate()
        n_channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        frames = wf.readframes(wf.getnframes())

    if sampwidth == 2:
        data = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
    elif sampwidth == 4:
        data = np.frombuffer(frames, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        data = np.frombuffer(frames, dtype=np.uint8).astype(np.float32)
        data = (data - 128.0) / 128.0

    if n_channels > 1:
        data = data.reshape(-1, n_channels).mean(axis=1)
    return data, sr


def encode_wav_bytes(samples: np.ndarray, sample_rate: int = 16000) -> bytes:
    clipped = np.clip(samples, -1.0, 1.0)
    pcm16 = (clipped * 32767.0).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm16.tobytes())
    return buf.getvalue()


def resample_audio(samples: np.ndarray, orig_sr: int, target_sr: int = 16000) -> np.ndarray:
    if orig_sr == target_sr or len(samples) == 0:
        return samples.astype(np.float32)
    duration = len(samples) / float(orig_sr)
    target_len = max(1, int(round(duration * target_sr)))
    x_old = np.linspace(0.0, 1.0, len(samples), endpoint=False)
    x_new = np.linspace(0.0, 1.0, target_len, endpoint=False)
    return np.interp(x_new, x_old, samples).astype(np.float32)


def suppress_noise(samples: np.ndarray, sample_rate: int = 16000, enabled: bool = True) -> np.ndarray:
    """
    Lightweight classroom noise suppression:
    1. High-pass filter at 85Hz to remove projector/AC rumble.
    2. Spectral subtraction / soft-threshold noise gating in STFT domain.
    """
    if not enabled or len(samples) < 256:
        return samples.astype(np.float32)

    nyq = 0.5 * sample_rate
    if nyq > 90.0:
        sos = butter(4, 85.0 / nyq, btype="highpass", output="sos")
        filtered = sosfilt(sos, samples).astype(np.float32)
    else:
        filtered = samples.astype(np.float32)

    # Frame-wise spectral subtraction
    win_len = 512
    hop = 256
    if len(filtered) < win_len:
        return filtered

    window = np.hanning(win_len).astype(np.float32)
    n_frames = 1 + (len(filtered) - win_len) // hop
    frames = np.stack([filtered[i * hop : i * hop + win_len] * window for i in range(n_frames)])
    spec = np.fft.rfft(frames, axis=1)
    mag = np.abs(spec)
    phase = np.angle(spec)

    # Estimate noise floor from quietest 15% of frames
    frame_energy = np.mean(mag**2, axis=1)
    quiet_count = max(1, int(0.15 * len(frame_energy)))
    quiet_idx = np.argsort(frame_energy)[:quiet_count]
    noise_profile = np.mean(mag[quiet_idx], axis=0, keepdims=True)

    # Soft spectral gate
    clean_mag = np.maximum(mag - 1.15 * noise_profile, 0.12 * mag)
    clean_spec = clean_mag * np.exp(1j * phase)
    reconstructed = np.fft.irfft(clean_spec, axis=1)

    out = np.zeros(len(filtered), dtype=np.float32)
    norm = np.zeros(len(filtered), dtype=np.float32)
    for i in range(n_frames):
        start = i * hop
        out[start : start + win_len] += reconstructed[i] * window
        norm[start : start + win_len] += window**2

    mask = norm > 1e-6
    out[mask] /= norm[mask]
    return out


def detect_voice_activity(samples: np.ndarray, sample_rate: int = 16000) -> AudioChunkMetrics:
    """
    Detects voice activity using frame-level energy & zero-crossing speech bands,
    reporting RMS, noise floor, SNR, and speech ratio.
    """
    duration_sec = len(samples) / float(max(1, sample_rate))
    if len(samples) == 0:
        return AudioChunkMetrics(0.0, 0.0, 0.0, 0.0, False, 0.0)

    rms_total = float(np.sqrt(np.mean(samples**2)))
    frame_len = max(160, int(0.03 * sample_rate))  # 30ms frames
    n_frames = max(1, len(samples) // frame_len)
    trimmed = samples[: n_frames * frame_len].reshape(n_frames, frame_len)
    frame_rms = np.sqrt(np.mean(trimmed**2, axis=1))

    noise_floor = float(np.percentile(frame_rms, 15))
    speech_thresh = max(0.008, noise_floor * 2.2)
    speech_frames = frame_rms > speech_thresh
    speech_ratio = float(np.mean(speech_frames))

    snr_db = float(20.0 * np.log10((rms_total + 1e-6) / (noise_floor + 1e-6)))
    has_speech = speech_ratio >= 0.06 and rms_total >= 0.005

    return AudioChunkMetrics(
        rms_level=round(rms_total, 5),
        noise_floor=round(noise_floor, 5),
        snr_db=round(max(0.0, snr_db), 2),
        vad_speech_ratio=round(speech_ratio, 3),
        has_speech=has_speech,
        duration_sec=round(duration_sec, 2),
    )


class OverlappingChunkBuffer:
    """
    Maintains a continuous audio ring buffer and yields ~10s overlapping chunks (2s overlap)
    with accurate session timestamps.
    """

    def __init__(self, sample_rate: int = 16000, chunk_sec: float = 10.0, overlap_sec: float = 2.0):
        self.sample_rate = sample_rate
        self.chunk_samples = int(chunk_sec * sample_rate)
        self.overlap_samples = int(overlap_sec * sample_rate)
        self.step_samples = max(sample_rate, self.chunk_samples - self.overlap_samples)
        self._buffer = np.zeros(0, dtype=np.float32)
        self._processed_samples = 0
        self._chunk_index = 0

    def push(self, samples: np.ndarray) -> list[tuple[int, float, float, np.ndarray]]:
        if len(samples) == 0:
            return []
        self._buffer = np.concatenate([self._buffer, samples.astype(np.float32)])
        emitted: list[tuple[int, float, float, np.ndarray]] = []
        while len(self._buffer) >= self.chunk_samples:
            chunk = self._buffer[: self.chunk_samples].copy()
            start_sec = self._processed_samples / float(self.sample_rate)
            end_sec = (self._processed_samples + self.chunk_samples) / float(self.sample_rate)
            emitted.append((self._chunk_index, round(start_sec, 2), round(end_sec, 2), chunk))
            self._chunk_index += 1
            self._processed_samples += self.step_samples
            self._buffer = self._buffer[self.step_samples :]
        return emitted

    def flush(self) -> tuple[int, float, float, np.ndarray] | None:
        if len(self._buffer) < int(0.5 * self.sample_rate):
            return None
        chunk = self._buffer.copy()
        start_sec = self._processed_samples / float(self.sample_rate)
        end_sec = (self._processed_samples + len(chunk)) / float(self.sample_rate)
        idx = self._chunk_index
        self._chunk_index += 1
        self._processed_samples += len(chunk)
        self._buffer = np.zeros(0, dtype=np.float32)
        return (idx, round(start_sec, 2), round(end_sec, 2), chunk)
