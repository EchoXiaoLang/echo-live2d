from __future__ import annotations

import json
import os
from typing import Any, AsyncIterator

import httpx

from .base import AgentEvent, AgentError, AgentFinal, AgentProvider, AgentRequest, AgentToken


class ThirdPartySseAgentProvider(AgentProvider):
    """
    通用 SSE 智能体适配器（最小实现）：
    - 通过 env 配置 third-party endpoint
    - 约定服务端返回 SSE：多行 `data: ...`
      - data 为 JSON：{"type":"token","delta":"..."} 或 {"type":"final","text":"...","citations":[]}
      - 或 OpenAI 风格：{"choices":[{"delta":{"content":"..."}}]} / done 标记
    """

    def __init__(
        self,
        *,
        base_url: str | None = None,
        path: str | None = None,
        api_key: str | None = None,
        timeout_sec: float | None = None,
    ) -> None:
        # 允许从 DB 注入配置；未提供则回退到 env
        self.base_url = (base_url or os.environ.get("THIRD_PARTY_AGENT_BASE_URL", "")).rstrip("/")
        self.path = path or os.environ.get("THIRD_PARTY_AGENT_SSE_PATH", "/sse")
        self.api_key = api_key if api_key is not None else os.environ.get("THIRD_PARTY_AGENT_API_KEY", "")
        self.timeout = float(timeout_sec) if timeout_sec is not None else float(os.environ.get("THIRD_PARTY_AGENT_TIMEOUT_SEC", "60"))

    def _headers(self) -> dict[str, str]:
        h: dict[str, str] = {"accept": "text/event-stream"}
        if self.api_key:
            h["authorization"] = f"Bearer {self.api_key}"
        return h

    async def stream(self, *, req: AgentRequest, user_id: str | None = None) -> AsyncIterator[AgentEvent]:
        if not self.base_url:
            yield AgentEvent(type="error", error=AgentError(message="third-party agent base url not configured"))
            return

        url = f"{self.base_url}{self.path}"
        # 统一组装：把 system/user/kb 拼成一个 input（最小兼容）
        input_text = ""
        if req.system.strip():
            input_text += f"[SYSTEM]\\n{req.system.strip()}\\n\\n"
        input_text += f"[USER]\\n{req.user.strip()}\\n"
        if req.kb_context:
            input_text += f"\\n[KB]\\n{req.kb_context.strip()}\\n"

        body: dict[str, Any] = {"input": input_text}
        if user_id:
            body["user_id"] = user_id

        final_text_parts: list[str] = []
        citations: list[dict[str, Any]] = []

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
                            # 非 JSON：直接当 token
                            final_text_parts.append(data)
                            yield AgentEvent(type="token", token=AgentToken(delta=data))
                            continue

                        # 自定义协议：{"type":"token","delta":...} / {"type":"final",...}
                        t = obj.get("type")
                        if t == "token":
                            delta = str(obj.get("delta", ""))
                            final_text_parts.append(delta)
                            yield AgentEvent(type="token", token=AgentToken(delta=delta))
                            continue
                        if t == "final":
                            text0 = str(obj.get("text", ""))
                            citations = obj.get("citations") or []
                            yield AgentEvent(type="final", final=AgentFinal(text=text0, citations=citations))
                            return

                        # OpenAI 风格 SSE
                        if "choices" in obj:
                            try:
                                delta = obj["choices"][0]["delta"].get("content") or ""
                            except Exception:
                                delta = ""
                            if delta:
                                final_text_parts.append(delta)
                                yield AgentEvent(type="token", token=AgentToken(delta=delta))
                            continue

                        # 兜底：忽略未知结构

            except Exception as e:
                yield AgentEvent(type="error", error=AgentError(message=str(e)))
                return

        # 若第三方未显式返回 final，则合并 token 作为 final
        yield AgentEvent(type="final", final=AgentFinal(text="".join(final_text_parts).strip(), citations=citations))

