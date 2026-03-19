from __future__ import annotations

import asyncio
import math
import uuid
from typing import AsyncIterator

from .base import TTSProvider, TtsAudioChunk, TtsEvent


class StubTTSProvider(TTSProvider):
    """
    占位 TTS：
    - 不做真正语音合成
    - 生成一段可播放的 pcm_s16le 音频（正弦音 + 间隔），用于验证“流式播放/打断/嘴型RMS”链路
    """

    def __init__(self, *, sample_rate: int = 16000, chunk_ms: int = 120) -> None:
        self.sample_rate = sample_rate
        self.chunk_ms = chunk_ms

    async def stream(self, *, text: str) -> AsyncIterator[TtsEvent]:
        # 用文本长度模拟语音时长：最短 0.8s，最长 6s
        seconds = min(6.0, max(0.8, 0.08 * max(1, len(text))))
        total_samples = int(seconds * self.sample_rate)

        chunk_samples = max(1, int(self.sample_rate * (self.chunk_ms / 1000.0)))
        base_freq = 220.0
        amp = 0.20

        idx = 0
        while idx < total_samples:
            n = min(chunk_samples, total_samples - idx)
            pcm = bytearray()
            for i in range(n):
                t = (idx + i) / self.sample_rate
                # 简单包络：每秒切一次“发声/停顿”，制造口型变化
                gate = 1.0 if int(t * 2) % 2 == 0 else 0.15
                sample = amp * gate * math.sin(2 * math.pi * base_freq * t)
                s16 = int(max(-1.0, min(1.0, sample)) * 32767)
                pcm += int.to_bytes(s16 & 0xFFFF, length=2, byteorder="little", signed=False)

            chunk = TtsAudioChunk(
                chunk_id=str(uuid.uuid4()),
                format="pcm_s16le",
                sample_rate=self.sample_rate,
                channels=1,
                audio=bytes(pcm),
                t_start_ms=None,
            )
            yield TtsEvent(type="audio_chunk", audio=chunk)
            idx += n

            # 模拟生成延迟：让前端必须用缓冲+调度才能听起来连续
            await asyncio.sleep(self.chunk_ms / 1000.0 * 0.35)

