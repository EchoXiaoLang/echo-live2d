from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import AsyncIterator, Literal


TtsEventType = Literal["audio_chunk", "viseme"]


@dataclass(frozen=True)
class TtsAudioChunk:
    chunk_id: str
    format: Literal["pcm_s16le"]
    sample_rate: int
    channels: Literal[1]
    audio: bytes
    t_start_ms: int | None = None


@dataclass(frozen=True)
class TtsViseme:
    t_ms: int
    viseme: str
    weight: float


@dataclass(frozen=True)
class TtsEvent:
    type: TtsEventType
    audio: TtsAudioChunk | None = None
    viseme: TtsViseme | None = None


class TTSProvider(ABC):
    @abstractmethod
    async def stream(self, *, text: str) -> AsyncIterator[TtsEvent]:
        """
        输出：TTS 事件流（音频 chunk + 可选 viseme）。
        约定：音频格式统一为 pcm_s16le 单声道（阶段C先固定，后续再扩展）。
        """
        raise NotImplementedError

