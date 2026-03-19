from __future__ import annotations

import json
import base64
from dataclasses import dataclass
from typing import Any

import httpx

from .base import ASRProvider, AsrEvent


@dataclass(frozen=True)
class HttpJsonAsrConfig:
    base_url: str
    partial_path: str = "/asr/partial"
    final_path: str = "/asr/final"
    api_key: str | None = None
    timeout_sec: float = 30


class HttpJsonASRProvider(ASRProvider):
    """
    第三方 ASR HTTP JSON 适配器（最小实现，支持 partial/final）。

    约定请求：
      POST {base_url}{partial_path}
      body: {"mime":"audio/webm", "audio_b64":"...", "bytes_len":123}

      POST {base_url}{final_path}
      body: {"mime":"audio/webm", "audio_b64":"...", "bytes_len":123}

    约定响应：
      {"text":"...", "stability":0.6}
    """

    def __init__(self, cfg: HttpJsonAsrConfig) -> None:
        self.cfg = cfg

    def _headers(self) -> dict[str, str]:
        h = {"content-type": "application/json"}
        if self.cfg.api_key:
            h["authorization"] = f"Bearer {self.cfg.api_key}"
        return h

    async def partial(self, *, mime: str, audio_chunk: bytes) -> AsrEvent | None:
        url = self.cfg.base_url.rstrip("/") + self.cfg.partial_path
        body: dict[str, Any] = {
            "mime": mime,
            "audio_b64": base64.b64encode(audio_chunk).decode("ascii"),
            "bytes_len": len(audio_chunk),
        }
        async with httpx.AsyncClient(timeout=self.cfg.timeout_sec) as client:
            resp = await client.post(url, headers=self._headers(), json=body)
            resp.raise_for_status()
            data = resp.json()
        text = str(data.get("text") or "").strip()
        if not text:
            return None
        stability = data.get("stability")
        return AsrEvent(type="partial", text=text, stability=float(stability) if stability is not None else None)

    async def final(self, *, mime: str, audio: bytes) -> AsrEvent:
        url = self.cfg.base_url.rstrip("/") + self.cfg.final_path
        body: dict[str, Any] = {
            "mime": mime,
            "audio_b64": base64.b64encode(audio).decode("ascii"),
            "bytes_len": len(audio),
        }
        async with httpx.AsyncClient(timeout=self.cfg.timeout_sec) as client:
            resp = await client.post(url, headers=self._headers(), json=body)
            resp.raise_for_status()
            data = resp.json()
        text = str(data.get("text") or "").strip()
        stability = data.get("stability")
        return AsrEvent(type="final", text=text, stability=float(stability) if stability is not None else None)

