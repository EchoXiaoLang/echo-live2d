from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class Passage:
    id: str
    text: str
    score: float | None = None
    meta: dict[str, Any] | None = None


class KBProvider(ABC):
    @abstractmethod
    async def retrieve(self, *, query: str, user_id: str | None = None) -> list[Passage]:
        raise NotImplementedError

