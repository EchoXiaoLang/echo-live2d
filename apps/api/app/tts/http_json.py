from __future__ import annotations

import base64
from dataclasses import dataclass
from typing import Any, AsyncIterator

import httpx

from .base import TTSProvider, TtsAudioChunk, TtsEvent


@dataclass(frozen=True)
class HttpJsonTtsConfig:
    base_url: str
    path: str = "/tts"
    api_key: str | None = None
    timeout_sec: float = 60
    sample_rate: int = 16000


class HttpJsonTTSProvider(TTSProvider):
    """
    第三方 TTS HTTP JSON 适配器（最小实现，返回整段音频，再由服务端切片成 chunk 流）。

    约定请求：
      POST {base_url}{path}
      body: {"text":"...", "format":"pcm_s16le", "sample_rate":16000}

    约定响应：
      {"format":"pcm_s16le","sample_rate":16000,"channels":1,"audio_b64":"..."}
    """

    def __init__(self, cfg: HttpJsonTtsConfig) -> None:
        self.cfg = cfg

    def _headers(self) -> dict[str, str]:
        h = {"content-type": "application/json"}
        if self.cfg.api_key:
            h["authorization"] = f"Bearer {self.cfg.api_key}"
        return h

    async def stream(self, *, text: str) -> AsyncIterator[TtsEvent]:
        url = self.cfg.base_url.rstrip("/") + self.cfg.path
        body: dict[str, Any] = {"text": text, "format": "pcm_s16le", "sample_rate": self.cfg.sample_rate}
        async with httpx.AsyncClient(timeout=self.cfg.timeout_sec) as client:
            resp = await client.post(url, headers=self._headers(), json=body)
            resp.raise_for_status()
            data = resp.json()

        fmt = str(data.get("format") or "pcm_s16le")
        sr = int(data.get("sample_rate") or self.cfg.sample_rate)
        ch = int(data.get("channels") or 1)
        b64 = str(data.get("audio_b64") or "")
        audio = base64.b64decode(b64) if b64 else b""

        if fmt != "pcm_s16le" or ch != 1 or not audio:
            return

        # 切片：每 120ms 一片
        chunk_ms = 120
        bytes_per_sample = 2
        samples_per_chunk = int(sr * chunk_ms / 1000)
        bytes_per_chunk = samples_per_chunk * bytes_per_sample

        i = 0
        idx = 0
        while i < len(audio):
            piece = audio[i : i + bytes_per_chunk]
            i += bytes_per_chunk
            idx += 1
            yield TtsEvent(
                type="audio_chunk",
                audio=TtsAudioChunk(
                    chunk_id=f"http-{idx}",
                    format="pcm_s16le",
                    sample_rate=sr,
                    channels=1,
                    audio=piece,
                    t_start_ms=None,
                ),
            )

