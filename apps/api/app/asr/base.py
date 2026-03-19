from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import AsyncIterator, Literal


AsrEventType = Literal["partial", "final"]


@dataclass(frozen=True)
class AsrEvent:
    type: AsrEventType
    text: str
    stability: float | None = None


class ASRProvider(ABC):
    @abstractmethod
    async def partial(self, *, mime: str, audio_chunk: bytes) -> AsrEvent | None:
        """输入：音频分片。输出：可选 partial 事件。"""
        raise NotImplementedError

    @abstractmethod
    async def final(self, *, mime: str, audio: bytes) -> AsrEvent:
        """输入：完整音频。输出：final 事件。"""
        raise NotImplementedError

