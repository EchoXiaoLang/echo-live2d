from __future__ import annotations

import asyncio
import contextlib
from dataclasses import dataclass
from io import BytesIO
from typing import AsyncIterator

from .base import TTSProvider, TtsAudioChunk, TtsEvent


@dataclass(frozen=True)
class GttsConfig:
    """
    gTTS 配置（无需 key，但依赖外网访问 Google TTS）。

    输出约束：
    - 本项目前端播放链路固定使用 pcm_s16le/mono/16k，因此这里会把 gTTS 产物（mp3）
      通过 ffmpeg 转成 s16le。
    """

    lang: str = "zh-CN"
    tld: str = "com"
    slow: bool = False
    timeout_sec: float = 60.0
    sample_rate: int = 16000
    chunk_ms: int = 120


async def _ffmpeg_mp3_to_pcm_s16le(mp3: bytes, *, sample_rate: int, timeout_sec: float) -> bytes:
    """
    需要系统/容器内有 ffmpeg。
    """
    proc = await asyncio.create_subprocess_exec(
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-f",
        "s16le",
        "-acodec",
        "pcm_s16le",
        "-ac",
        "1",
        "-ar",
        str(int(sample_rate)),
        "pipe:1",
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        out, err = await asyncio.wait_for(proc.communicate(input=mp3), timeout=timeout_sec)
    except asyncio.TimeoutError:
        with contextlib.suppress(Exception):
            proc.kill()
        raise RuntimeError("ffmpeg 转码超时")

    if proc.returncode != 0:
        msg = (err or b"").decode("utf-8", errors="ignore")[:600]
        raise RuntimeError(f"ffmpeg 转码失败：{msg or 'unknown error'}")
    return out or b""


class GttsTTSProvider(TTSProvider):
    def __init__(self, cfg: GttsConfig | None = None) -> None:
        self.cfg = cfg or GttsConfig()

    async def stream(self, *, text: str) -> AsyncIterator[TtsEvent]:
        # lazy import：避免未安装 gTTS 时影响 API 启动
        try:
            from gtts import gTTS  # type: ignore
        except Exception as e:
            raise RuntimeError(f"gTTS 未安装或不可用：{e}")

        # gTTS 是同步网络调用，放到线程池避免卡住 event loop
        def synth_mp3() -> bytes:
            buf = BytesIO()
            tts = gTTS(text=text or "", lang=self.cfg.lang, tld=self.cfg.tld, slow=self.cfg.slow)
            tts.write_to_fp(buf)
            return buf.getvalue()

        mp3 = await asyncio.to_thread(synth_mp3)
        if not mp3:
            return

        try:
            pcm = await _ffmpeg_mp3_to_pcm_s16le(mp3, sample_rate=self.cfg.sample_rate, timeout_sec=self.cfg.timeout_sec)
        except FileNotFoundError:
            raise RuntimeError("未找到 ffmpeg：gTTS 需要 ffmpeg 将 mp3 转为 pcm_s16le（请安装 ffmpeg）")

        if not pcm:
            return

        bytes_per_sample = 2
        bytes_per_chunk = int(self.cfg.sample_rate * self.cfg.chunk_ms / 1000) * bytes_per_sample
        idx = 0
        i = 0
        while i < len(pcm):
            piece = pcm[i : i + bytes_per_chunk]
            i += bytes_per_chunk
            idx += 1
            yield TtsEvent(
                type="audio_chunk",
                audio=TtsAudioChunk(
                    chunk_id=f"gtts-{idx}",
                    format="pcm_s16le",
                    sample_rate=self.cfg.sample_rate,
                    channels=1,
                    audio=piece,
                    t_start_ms=None,
                ),
            )

