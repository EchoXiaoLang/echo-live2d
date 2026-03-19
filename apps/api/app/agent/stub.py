from __future__ import annotations

import asyncio
from typing import AsyncIterator

from .base import AgentEvent, AgentFinal, AgentProvider, AgentRequest, AgentToken


class StubAgentProvider(AgentProvider):
    async def stream(self, *, req: AgentRequest, user_id: str | None = None) -> AsyncIterator[AgentEvent]:
        # stub：只回显 user 文本，方便验证链路；system/kb 不参与生成
        parts = (req.user.strip() or "你好").split()
        out: list[str] = []
        for p in parts:
            delta = p + " "
            out.append(delta)
            yield AgentEvent(type="token", token=AgentToken(delta=delta))
            await asyncio.sleep(0.03)
        yield AgentEvent(type="final", final=AgentFinal(text="".join(out).strip(), citations=req.citations or []))

