from __future__ import annotations

import json
from typing import Any, AsyncIterator

import httpx

from .base import AgentEvent, AgentError, AgentFinal, AgentProvider, AgentRequest, AgentToken


class OpenAICompatAgentProvider(AgentProvider):
    """
    OpenAI Chat Completions 兼容适配器（支持 SSE stream）。

    适用：火山方舟（豆包）等 OpenAI 兼容网关。

    配置：
    - base_url: 例如 https://ark.cn-beijing.volces.com/api/v3
    - path: 默认 /chat/completions
    - api_key: Authorization: Bearer <key>
    - model: 模型名或 endpoint id（如 ep-xxx）
    - timeout_sec: 默认 60
    """

    def __init__(
        self,
        *,
        base_url: str,
        api_key: str | None,
        model: str,
        path: str = "/chat/completions",
        timeout_sec: float = 60.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.path = path
        self.api_key = api_key or ""
        self.model = model
        self.timeout = float(timeout_sec)

    def _headers(self) -> dict[str, str]:
        h: dict[str, str] = {"accept": "text/event-stream", "content-type": "application/json"}
        if self.api_key:
            h["authorization"] = f"Bearer {self.api_key}"
        return h

    def _messages(self, req: AgentRequest) -> list[dict[str, str]]:
        msgs: list[dict[str, str]] = []
        sys_text = (req.system or "").strip()
        if sys_text:
            msgs.append({"role": "system", "content": sys_text})

        user_text = (req.user or "").strip()
        if req.kb_context:
            kb = req.kb_context.strip()
            user_text = f"{user_text}\n\n[KB]\n{kb}".strip()
        msgs.append({"role": "user", "content": user_text})
        return msgs

    async def stream(self, *, req: AgentRequest, user_id: str | None = None) -> AsyncIterator[AgentEvent]:
        if not self.base_url:
            yield AgentEvent(type="error", error=AgentError(message="openai_compat base_url not configured"))
            return
        if not self.model:
            yield AgentEvent(type="error", error=AgentError(message="openai_compat model not configured"))
            return

        url = f"{self.base_url}{self.path}"
        body: dict[str, Any] = {
            "model": self.model,
            "messages": self._messages(req),
            "stream": True,
        }
        if user_id:
            body["user"] = user_id

        final_parts: list[str] = []

        async with httpx.AsyncClient(timeout=self.timeout) as client:
            try:
                async with client.stream("POST", url, headers=self._headers(), json=body) as resp:
                    resp.raise_for_status()
                    async for line in resp.aiter_lines():
                        if not line:
                            continue
                        if not line.startswith("data:"):
                            continue
                        data = line[len("data:") :].strip()
                        if not data:
                            continue
                        if data == "[DONE]":
                            break
                        try:
                            obj = json.loads(data)
                        except Exception:
                            continue

                        # OpenAI SSE: {"choices":[{"delta":{"content":"..."}}]}
                        delta = ""
                        try:
                            delta = obj["choices"][0]["delta"].get("content") or ""
                        except Exception:
                            delta = ""
                        if delta:
                            final_parts.append(delta)
                            yield AgentEvent(type="token", token=AgentToken(delta=delta))
            except Exception as e:
                yield AgentEvent(type="error", error=AgentError(message=str(e)))
                return

        yield AgentEvent(type="final", final=AgentFinal(text="".join(final_parts).strip(), citations=[]))

