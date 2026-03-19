from __future__ import annotations

from dataclasses import dataclass
from typing import AsyncIterator

from .base import TTSProvider, TtsAudioChunk, TtsEvent


@dataclass(frozen=True)
class EdgeTtsConfig:
    """
    edge-tts 配置（无需申请 key，适合开发/小规模测试）。

    说明：
    - output_format 使用 edge-tts 支持的格式名
    - 默认直接请求 16k/16bit/mono PCM（riff-wav），避免额外转码
    """

    voice: str = "zh-CN-XiaoxiaoNeural"
    rate: str = "+0%"
    pitch: str = "+0Hz"
    output_format: str = "riff-16khz-16bit-mono-pcm"
    timeout_sec: float = 60.0
    sample_rate: int = 16000


class EdgeTTSProvider(TTSProvider):
    def __init__(self, cfg: EdgeTtsConfig | None = None) -> None:
        self.cfg = cfg or EdgeTtsConfig()

    async def stream(self, *, text: str) -> AsyncIterator[TtsEvent]:
        """
        通过 edge-tts 拉取音频流，并切片成与前端一致的 chunk（120ms）。
        输出格式：pcm_s16le / mono / 16k
        """
        # lazy import：避免未安装 edge-tts 时影响 API 启动
        import asyncio

        try:
            import edge_tts  # type: ignore
        except Exception as e:
            raise RuntimeError(f"edge-tts 未安装或不可用：{e}")

        # edge-tts 返回 riff wav（含 44 字节头），需要剥离头再按 pcm 切片
        # 注意：edge-tts 6.x 的 output_format 是在 Communicate 构造函数里配置；
        # Communicate.stream() 不接受 output_format 参数（否则会报 unexpected keyword）。
        kwargs = {
            "text": text or "",
            "voice": self.cfg.voice,
            "rate": self.cfg.rate,
            "pitch": self.cfg.pitch,
        }
        try:
            kwargs["output_format"] = self.cfg.output_format  # type: ignore[assignment]
        except Exception:
            pass
        try:
            communicate = edge_tts.Communicate(**kwargs)
        except TypeError:
            # 兼容少数版本不支持 output_format 的情况：退回默认格式
            kwargs.pop("output_format", None)
            communicate = edge_tts.Communicate(**kwargs)

        # 每 120ms 一片
        chunk_ms = 120
        bytes_per_sample = 2
        bytes_per_chunk = int(self.cfg.sample_rate * chunk_ms / 1000) * bytes_per_sample

        buf = bytearray()
        wav_header_stripped = False
        idx = 0

        async def _iterate():
            async for msg in communicate.stream():
                yield msg

        it = _iterate()

        # timeout：粗粒度保护（避免请求卡死）
        async def next_msg():
            return await asyncio.wait_for(it.__anext__(), timeout=self.cfg.timeout_sec)

        while True:
            try:
                msg = await next_msg()
            except StopAsyncIteration:
                break

            if not isinstance(msg, dict):
                continue
            if msg.get("type") != "audio":
                continue
            chunk = msg.get("data")
            if not isinstance(chunk, (bytes, bytearray)):
                continue
            buf.extend(chunk)

            if not wav_header_stripped and len(buf) >= 44:
                # 简化处理：直接剥离前 44 字节 wav header
                buf = buf[44:]
                wav_header_stripped = True

            while wav_header_stripped and len(buf) >= bytes_per_chunk:
                piece = bytes(buf[:bytes_per_chunk])
                del buf[:bytes_per_chunk]
                idx += 1
                yield TtsEvent(
                    type="audio_chunk",
                    audio=TtsAudioChunk(
                        chunk_id=f"edge-{idx}",
                        format="pcm_s16le",
                        sample_rate=self.cfg.sample_rate,
                        channels=1,
                        audio=piece,
                        t_start_ms=None,
                    ),
                )

        # flush 尾巴
        if wav_header_stripped and buf:
            idx += 1
            yield TtsEvent(
                type="audio_chunk",
                audio=TtsAudioChunk(
                    chunk_id=f"edge-{idx}",
                    format="pcm_s16le",
                    sample_rate=self.cfg.sample_rate,
                    channels=1,
                    audio=bytes(buf),
                    t_start_ms=None,
                ),
            )

