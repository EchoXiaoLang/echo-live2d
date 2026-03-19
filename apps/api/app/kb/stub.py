from __future__ import annotations

from .base import KBProvider, Passage


class StubKBProvider(KBProvider):
    async def retrieve(self, *, query: str, user_id: str | None = None) -> list[Passage]:
        return []

