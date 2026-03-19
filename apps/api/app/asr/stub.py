from __future__ import annotations

from .base import ASRProvider, AsrEvent


class StubASRProvider(ASRProvider):
    async def partial(self, *, mime: str, audio_chunk: bytes) -> AsrEvent | None:
        return AsrEvent(type="partial", text=f"[stub-asr] +{len(audio_chunk)} bytes ({mime})", stability=0.2)

    async def final(self, *, mime: str, audio: bytes) -> AsrEvent:
        return AsrEvent(type="final", text=f"[stub-asr-final] total {len(audio)} bytes ({mime})", stability=1.0)

