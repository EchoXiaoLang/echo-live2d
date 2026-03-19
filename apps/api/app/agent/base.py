from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any, AsyncIterator, Literal


AgentEventType = Literal["token", "final", "error"]


@dataclass(frozen=True)
class AgentToken:
    delta: str


@dataclass(frozen=True)
class AgentFinal:
    text: str
    citations: list[dict[str, Any]]


@dataclass(frozen=True)
class AgentError:
    message: str


@dataclass(frozen=True)
class AgentEvent:
    type: AgentEventType
    token: AgentToken | None = None
    final: AgentFinal | None = None
    error: AgentError | None = None


@dataclass(frozen=True)
class AgentRequest:
    system: str
    user: str
    kb_context: str | None = None
    citations: list[dict[str, Any]] | None = None


class AgentProvider(ABC):
    @abstractmethod
    async def stream(self, *, req: AgentRequest, user_id: str | None = None) -> AsyncIterator[AgentEvent]:
        raise NotImplementedError

