from __future__ import annotations

import json
from typing import Any

import httpx

from .base import KBProvider, Passage


class HttpJsonKBProvider(KBProvider):
    """
    第三方知识库 HTTP JSON 适配器（最小实现）。

    约定请求：
      POST {base_url}{path}
      body: {"query": "...", "user_id": "...", "filters": {...}}
    约定响应：
      {"passages": [{"id":"", "text":"", "score":0.12, "meta": {...}}, ...]}
    """

    def __init__(
        self,
        *,
        base_url: str,
        path: str = "/retrieve",
        api_key: str | None = None,
        timeout_sec: float = 20,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.path = path
        self.api_key = api_key
        self.timeout_sec = timeout_sec
        self.extra_headers = extra_headers or {}

    async def retrieve(self, *, query: str, user_id: str | None = None) -> list[Passage]:
        url = f"{self.base_url}{self.path}"
        headers: dict[str, str] = {"content-type": "application/json"}
        headers.update(self.extra_headers)
        if self.api_key:
            headers["authorization"] = f"Bearer {self.api_key}"

        body: dict[str, Any] = {"query": query}
        if user_id:
            body["user_id"] = user_id

        async with httpx.AsyncClient(timeout=self.timeout_sec) as client:
            resp = await client.post(url, headers=headers, json=body)
            resp.raise_for_status()
            data = resp.json()

        passages = data.get("passages") or []
        out: list[Passage] = []
        for p in passages:
            if not isinstance(p, dict):
                continue
            pid = str(p.get("id") or "")
            text = str(p.get("text") or "")
            if not text:
                continue
            score = p.get("score")
            meta = p.get("meta")
            out.append(
                Passage(
                    id=pid or text[:16],
                    text=text,
                    score=float(score) if score is not None else None,
                    meta=meta if isinstance(meta, dict) else None,
                )
            )
        return out

