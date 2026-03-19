from __future__ import annotations

from typing import Any, Literal, TypedDict


WsState = Literal["idle", "listening", "thinking", "speaking", "error"]

WsErrorCode = Literal[
    "UNSUPPORTED_EVENT",
    "BAD_REQUEST",
    "UNAUTHORIZED",
    "RATE_LIMITED",
    "INTERNAL",
]


class WsEnvelope(TypedDict, total=False):
    type: str
    conversation_id: str | None
    turn_id: str | None
    seq: int | None
    payload: dict[str, Any]


class AudioAppendPayload(TypedDict):
    mime: str
    b64: str
    bytes_len: int


class TtsAudioChunkPayload(TypedDict):
    chunk_id: str
    format: Literal["pcm_s16le"]
    sample_rate: int
    channels: Literal[1]
    b64: str
    bytes_len: int
    t_start_ms: int | None


class TtsVisemePayload(TypedDict):
    t_ms: int
    viseme: str
    weight: float


