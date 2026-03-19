from __future__ import annotations

import os
import time
from dataclasses import dataclass

import redis


REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379/0")


def _client() -> redis.Redis:
    return redis.Redis.from_url(REDIS_URL, decode_responses=True)


@dataclass(frozen=True)
class RateLimitResult:
    allowed: bool
    retry_after_sec: int | None = None


def rate_limit(*, key: str, limit: int, window_sec: int) -> RateLimitResult:
    """
    固定窗口限流：window 内允许 limit 次。
    失败时返回 retry_after。
    """
    r = _client()
    now = int(time.time())
    window = now // window_sec
    k = f"rl:{key}:{window}"
    try:
        n = r.incr(k)
        if n == 1:
            r.expire(k, window_sec + 1)
        if n > limit:
            # 剩余窗口时间
            retry = window_sec - (now % window_sec)
            return RateLimitResult(allowed=False, retry_after_sec=max(1, retry))
        return RateLimitResult(allowed=True)
    except Exception:
        # Redis 不可用：不阻断业务
        return RateLimitResult(allowed=True)


def acquire_turn_lock(*, conversation_id: str, ttl_sec: int = 30) -> bool:
    """
    per-conversation 并发 turn 锁（背压）：同一会话同一时刻最多 1 个 turn 在生成。
    """
    r = _client()
    k = f"turnlock:{conversation_id}"
    try:
        ok = r.set(k, "1", nx=True, ex=ttl_sec)
        return bool(ok)
    except Exception:
        return True


def release_turn_lock(*, conversation_id: str) -> None:
    r = _client()
    k = f"turnlock:{conversation_id}"
    try:
        r.delete(k)
    except Exception:
        pass

