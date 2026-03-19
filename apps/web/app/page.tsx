"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ServerToClientEvent, WsEnvelope } from "protocol/ws_v1";
import { isWsEnvelope } from "protocol/ws_v1";
import { Live2DStage, type StageState } from "live2d/stage";
import { PcmStreamPlayer } from "./audioPlayer";

type SessionAckPayload = {
  role_uuid?: string | null;
  avatar_uuid?: string | null;
  agent_provider_type?: string;
  asr_provider_type?: string;
  tts_provider_type?: string;
  kb_bindings?: number;
};

function wsBase(): string {
  return process.env.NEXT_PUBLIC_WS_BASE || "ws://localhost:8000";
}

function apiBase(): string {
  return process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";
}

export default function Home() {
  const [status, setStatus] = useState<string>("disconnected");
  const [conversationId, setConversationId] = useState<string>("");
  const [input, setInput] = useState<string>("你好");
  const [streamText, setStreamText] = useState<string>("");
  const [messages, setMessages] = useState<Array<{ role: "user" | "assistant"; text: string }>>([]);
  const stageState: StageState = status === "thinking" ? "thinking" : streamText ? "speaking" : "idle";
  const [roles, setRoles] = useState<Array<{ id: string; name: string }>>([]);
  const [avatars, setAvatars] = useState<
    Array<{ id: string; name: string; model_url: string; cover_url: string | null; mapping_url: string | null }>
  >([]);
  const [selectedRoleUuid, setSelectedRoleUuid] = useState<string>("");
  const [selectedAvatarUuid, setSelectedAvatarUuid] = useState<string>("");

  const wsRef = useRef<WebSocket | null>(null);
  const currentTurnIdRef = useRef<string | null>(null);
  const manualCloseRef = useRef<boolean>(false);
  const reconnectRef = useRef<{ attempts: number; timer: any | null }>({ attempts: 0, timer: null });
  const [reconnectAttempts, setReconnectAttempts] = useState<number>(0);
  const [nextReconnectAt, setNextReconnectAt] = useState<number>(0);
  const [nowTick, setNowTick] = useState<number>(Date.now());
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const [recording, setRecording] = useState(false);
  const [asrText, setAsrText] = useState<string>("");
  const playerRef = useRef<PcmStreamPlayer | null>(null);
  const [mouthOpen, setMouthOpen] = useState<number>(0);
  const [ttsBuffered, setTtsBuffered] = useState<number>(0);
  const [citations, setCitations] = useState<any[]>([]);
  const [sessionAck, setSessionAck] = useState<SessionAckPayload | null>(null);
  const [lastError, setLastError] = useState<string>("");
  const [lastAckTs, setLastAckTs] = useState<number>(0);
  const [autoSendAsrFinal, setAutoSendAsrFinal] = useState<boolean>(true);
  const [stageDebug, setStageDebug] = useState<boolean>(false);
  const messagesHostRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const MAX_MESSAGES = 60;
  function pushMessage(m: { role: "user" | "assistant"; text: string }) {
    setMessages((prev) => {
      const next = [...prev, m];
      return next.length > MAX_MESSAGES ? next.slice(next.length - MAX_MESSAGES) : next;
    });
  }

  function isStubAsrText(t: string): boolean {
    const s = (t || "").trim();
    return s.startsWith("[stub-asr]") || s.startsWith("[stub-asr-final]");
  }

  const wsUrl = useMemo(() => {
    const base = wsBase().replace(/\/$/, "");
    const cid = conversationId ? `?conversation_id=${encodeURIComponent(conversationId)}` : "";
    return `${base}/ws${cid}`;
  }, [conversationId]);

  const selectedAvatar = useMemo(
    () => avatars.find((a) => a.id === selectedAvatarUuid) || null,
    [avatars, selectedAvatarUuid],
  );

  function sendSessionStart(partial?: { role_uuid?: string; avatar_uuid?: string }) {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(
      JSON.stringify({
        type: "session.start",
        payload: {
          role_id: "demo",
          avatar_id: "demo",
          role_uuid: partial?.role_uuid ?? (selectedRoleUuid || null),
          avatar_uuid: partial?.avatar_uuid ?? (selectedAvatarUuid || null),
        },
      }),
    );
    return true;
  }

  async function ensureConversation() {
    if (conversationId) return conversationId;
    const token = typeof window !== "undefined" ? localStorage.getItem("shuziren_access_token") : null;
    const headers: Record<string, string> = {};
    if (token) headers["authorization"] = `Bearer ${token}`;
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/conversations`, { method: "POST", headers });
    const data = (await resp.json()) as { conversation_id: string };
    setConversationId(data.conversation_id);
    return data.conversation_id;
  }

  function connect() {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) return;
    if (wsRef.current && wsRef.current.readyState === WebSocket.CONNECTING) return;
    manualCloseRef.current = false;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      setStatus("connected");
      reconnectRef.current.attempts = 0;
      setReconnectAttempts(0);
      setNextReconnectAt(0);
      // 每次连接成功都重发一次绑定（断线重连不丢）
      sendSessionStart();
    };

    ws.onclose = () => {
      setStatus("disconnected");
      // 断线时清理播放/嘴型，避免残留
      playerRef.current?.stop();
      setMouthOpen(0);
      setTtsBuffered(0);
      if (manualCloseRef.current) return;
      // 自动重连：指数退避（上限 10s）
      const { attempts } = reconnectRef.current;
      const nextAttempts = Math.min(10, attempts + 1);
      reconnectRef.current.attempts = nextAttempts;
      setReconnectAttempts(nextAttempts);
      const delay = Math.min(10000, 300 * Math.pow(2, nextAttempts) + Math.floor(Math.random() * 200));
      setNextReconnectAt(Date.now() + delay);
      if (reconnectRef.current.timer) clearTimeout(reconnectRef.current.timer);
      reconnectRef.current.timer = setTimeout(() => {
        connect();
      }, delay);
    };
    ws.onerror = () => {
      setStatus("error");
      setLastError("websocket error");
    };

    ws.onmessage = (evt) => {
      const parsed = JSON.parse(evt.data) as unknown;
      if (!isWsEnvelope(parsed)) return;
      const msg = parsed as ServerToClientEvent;
      if (msg.type === "state") {
        const st = (msg.payload?.["state"] as string) || "unknown";
        setStatus(st);
        return;
      }
      if (msg.type === "session.ack") {
        setSessionAck((msg.payload || {}) as SessionAckPayload);
        setLastAckTs(Date.now());
        return;
      }
      if (msg.type === "agent.token") {
        const delta = (msg.payload?.["delta"] as string) || "";
        setStreamText((t) => t + delta);
        currentTurnIdRef.current = msg.turn_id || null;
        return;
      }
      if (msg.type === "agent.final") {
        const text = (msg.payload?.["text"] as string) || "";
        const cits = (msg.payload?.["citations"] as any[]) || [];
        pushMessage({ role: "assistant", text });
        setCitations(cits);
        setStreamText("");
        currentTurnIdRef.current = null;
        return;
      }
      if (msg.type === "tts.audio.chunk") {
        const p = msg.payload || {};
        const b64 = (p["b64"] as string) || "";
        const sampleRate = (p["sample_rate"] as number) || 16000;
        const bytesLen = (p["bytes_len"] as number) || 0;
        if (!b64 || bytesLen <= 0) return;
        const bin = atob(b64);
        const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        if (playerRef.current) playerRef.current.push({ sampleRate, channels: 1, pcmS16le: u8 });
        setTtsBuffered((x) => x + bytesLen);
        return;
      }
      if (msg.type === "asr.partial") {
        const text = (msg.payload?.["text"] as string) || "";
        setAsrText(text);
        return;
      }
      if (msg.type === "asr.final") {
        const text = (msg.payload?.["text"] as string) || "";
        setAsrText(text);
        // stub-asr 会返回调试字符串（bytes/codec），不要污染输入框/自动发送
        if (!isStubAsrText(text)) {
          setInput(text);
        }
        if (autoSendAsrFinal && text.trim() && !isStubAsrText(text)) {
          setTimeout(() => {
            sendText().catch(() => {});
          }, 0);
        }
        return;
      }
      if (msg.type === "error") {
        const message = (msg.payload?.["message"] as string) || "unknown";
        setStatus(`error: ${message}`);
        setLastError(message);
      }
    };
  }

  function abToB64(buf: ArrayBuffer): string {
    const bytes = new Uint8Array(buf);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  async function startMic() {
    await ensureConversation();
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) connect();
    const ws = wsRef.current;
    if (!ws) return;

    // barge-in：一开口就打断播报
    interrupt();
    playerRef.current?.stop();
    setTtsBuffered(0);

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const rec = new MediaRecorder(stream);
    mediaRecorderRef.current = rec;

    rec.ondataavailable = async (evt) => {
      if (!evt.data || evt.data.size === 0) return;
      const buf = await evt.data.arrayBuffer();
      const b64 = abToB64(buf);
      const env: WsEnvelope = {
        type: "audio.append",
        payload: { mime: evt.data.type || "audio/webm", b64, bytes_len: buf.byteLength },
      };
      ws.send(JSON.stringify(env));
    };

    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const env: WsEnvelope = { type: "audio.end", payload: {} };
      ws.send(JSON.stringify(env));
    };

    rec.start(250); // 每 250ms 一个 chunk（占位方案）
    setRecording(true);
  }

  function stopMic() {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    if (rec.state !== "inactive") rec.stop();
    mediaRecorderRef.current = null;
    setRecording(false);
  }

  async function sendText() {
    await ensureConversation();
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) connect();
    const ws = wsRef.current;
    if (!ws) return;

    pushMessage({ role: "user", text: input });
    const env: WsEnvelope = { type: "text.user", payload: { text: input } };
    ws.send(JSON.stringify(env));
  }

  function clearMessages() {
    setMessages([]);
    setStreamText("");
    setCitations([]);
  }

  useEffect(() => {
    // 新消息/流式输出时自动滚动到底部
    const t = setTimeout(() => {
      try {
        bottomRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
      } catch {}
    }, 0);
    return () => clearTimeout(t);
  }, [messages.length, streamText]);

  function interrupt() {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const env: WsEnvelope = { type: "interrupt", turn_id: currentTurnIdRef.current };
    ws.send(JSON.stringify(env));
    playerRef.current?.stop();
    setTtsBuffered(0);
  }

  useEffect(() => {
    ensureConversation().then(() => connect());
    (async () => {
      try {
        const [r1, r2] = await Promise.all([
          fetch(`${apiBase().replace(/\/$/, "")}/public/roles`),
          fetch(`${apiBase().replace(/\/$/, "")}/public/avatars`),
        ]);
        if (r1.ok) {
          const data = (await r1.json()) as Array<{ id: string; name: string }>;
          setRoles(data);
          if (!selectedRoleUuid && data[0]?.id) {
            const v = data[0].id;
            setSelectedRoleUuid(v);
            // roles/avatars 初次加载时，ws 可能已经 onopen 并发送过一次空绑定；这里补发一次绑定
            if (!sendSessionStart({ role_uuid: v })) connect();
          }
        }
        if (r2.ok) {
          const data = (await r2.json()) as Array<{
            id: string;
            name: string;
            model_url: string;
            cover_url: string | null;
            mapping_url: string | null;
          }>;
          setAvatars(data);
          if (!selectedAvatarUuid && data.length) {
            // 默认优先选“可渲染 Live2D”的形象，避免选到未配置导致回退丑脸占位
            const preferred =
              data.find((a) => (a.model_url || "").includes(".model3.json")) ||
              data.find((a) => (a.model_url || "").startsWith("/live2d/")) ||
              data.find((a) => !!(a.model_url || "").trim()) ||
              null;
            const v = (preferred || data[0]).id;
            setSelectedAvatarUuid(v);
            if (!sendSessionStart({ avatar_uuid: v })) connect();
          }
        }
      } catch {}
    })();
    const player = new PcmStreamPlayer({
      initialBufferSec: 0.14,
      scheduleAheadSec: 0.18,
      // 嘴型驱动调强：避免 RMS 很小导致“看不出来动”
      mouthFloor: 0.006,
      mouthGain: 8.8,
      mouthGamma: 1.1,
      mouthAttackMs: 25,
      mouthReleaseMs: 165,
    });
    player.setRmsCallback((rms) => setMouthOpen(rms));
    playerRef.current = player;
    player.ensureContext().catch(() => {});
    return () => {
      stopMic();
      playerRef.current?.stop();
      manualCloseRef.current = true;
      if (reconnectRef.current.timer) clearTimeout(reconnectRef.current.timer);
      reconnectRef.current.timer = null;
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!nextReconnectAt) return;
    const t = setInterval(() => setNowTick(Date.now()), 500);
    return () => clearInterval(t);
  }, [nextReconnectAt]);

  return (
    <div
      style={{
        height: "100vh",
        background: "radial-gradient(1400px 600px at 30% 0%, #17224a, #0b1020)",
        color: "white",
      }}
    >
      <div style={{ maxWidth: 1320, margin: "0 auto", padding: 18, height: "100%" }}>
        <div style={{ display: "grid", gridTemplateColumns: "460px 1fr", gap: 14, height: "100%" }}>
          <div
            style={{
              borderRadius: 18,
              border: "1px solid rgba(255,255,255,0.10)",
              background: "rgba(11,16,32,0.55)",
              backdropFilter: "blur(10px)",
              boxShadow: "0 14px 50px rgba(0,0,0,0.25)",
              padding: 14,
              display: "grid",
              gridTemplateRows: "auto auto auto 1fr auto auto",
              gap: 12,
              minWidth: 0,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 950, letterSpacing: 0.2 }}>shuziren</div>
                <div style={{ fontSize: 12, opacity: 0.78, marginTop: 2 }}>数字人对话 · 语音 · Live2D</div>
              </div>
              <div
                style={{
                  fontSize: 12,
                  opacity: 0.92,
                  padding: "6px 10px",
                  borderRadius: 999,
                  border: "1px solid rgba(255,255,255,0.12)",
                  background: "rgba(0,0,0,0.16)",
                }}
              >
                状态：<b>{status}</b>
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div>
                <div style={{ fontSize: 12, opacity: 0.78 }}>角色</div>
                <select
                  value={selectedRoleUuid}
                  onChange={(e) => {
                    const v = e.target.value;
                    setSelectedRoleUuid(v);
                    if (!sendSessionStart({ role_uuid: v })) connect();
                  }}
                  style={{
                    width: "100%",
                    marginTop: 8,
                    padding: 10,
                    borderRadius: 12,
                    border: "1px solid rgba(255,255,255,0.14)",
                    background: "rgba(0,0,0,0.22)",
                    color: "white",
                    outline: "none",
                  }}
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div style={{ fontSize: 12, opacity: 0.78 }}>形象</div>
                <select
                  value={selectedAvatarUuid}
                  onChange={(e) => {
                    const v = e.target.value;
                    setSelectedAvatarUuid(v);
                    if (!sendSessionStart({ avatar_uuid: v })) connect();
                  }}
                  style={{
                    width: "100%",
                    marginTop: 8,
                    padding: 10,
                    borderRadius: 12,
                    border: "1px solid rgba(255,255,255,0.14)",
                    background: "rgba(0,0,0,0.22)",
                    color: "white",
                    outline: "none",
                  }}
                >
                  {avatars.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <button
                onClick={interrupt}
                style={{
                  height: 38,
                  borderRadius: 14,
                  border: "1px solid rgba(255,255,255,0.14)",
                  background: "rgba(0,0,0,0.20)",
                  color: "white",
                  fontSize: 12,
                  fontWeight: 900,
                  cursor: "pointer",
                }}
              >
                打断播报
              </button>
              {!recording ? (
                <button
                  onClick={startMic}
                  style={{
                    height: 38,
                    borderRadius: 14,
                    border: "1px solid rgba(158,202,255,0.35)",
                    background: "linear-gradient(135deg, rgba(158,202,255,0.22), rgba(82,140,255,0.12))",
                    color: "white",
                    fontSize: 12,
                    fontWeight: 950,
                    cursor: "pointer",
                  }}
                >
                  开始说话
                </button>
              ) : (
                <button
                  onClick={stopMic}
                  style={{
                    height: 38,
                    borderRadius: 14,
                    border: "1px solid rgba(255,180,171,0.35)",
                    background: "rgba(120,35,35,0.25)",
                    color: "white",
                    fontSize: 12,
                    fontWeight: 950,
                    cursor: "pointer",
                  }}
                >
                  结束说话
                </button>
              )}
            </div>

            <div
              style={{
                borderRadius: 16,
                border: "1px solid rgba(255,255,255,0.10)",
                background: "rgba(0,0,0,0.16)",
                padding: 12,
                overflow: "auto",
                minHeight: 0,
              }}
              ref={messagesHostRef}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
                <div style={{ fontWeight: 950, fontSize: 13 }}>对话</div>
                <div style={{ fontSize: 12, opacity: 0.75 }}>ASR：{asrText || "-"}</div>
              </div>
              <div style={{ marginTop: 8, display: "flex", justifyContent: "flex-end" }}>
                <button
                  onClick={clearMessages}
                  style={{
                    height: 28,
                    padding: "0 10px",
                    borderRadius: 12,
                    border: "1px solid rgba(255,255,255,0.12)",
                    background: "rgba(0,0,0,0.16)",
                    color: "rgba(255,255,255,0.86)",
                    fontSize: 12,
                    fontWeight: 900,
                    cursor: "pointer",
                  }}
                >
                  清空对话
                </button>
              </div>
              <div style={{ marginTop: 10, display: "grid", gap: 10 }}>
                {messages.map((m, i) => (
                  <div
                    key={i}
                    style={{
                      display: "flex",
                      justifyContent: m.role === "user" ? "flex-end" : "flex-start",
                    }}
                  >
                    <div
                      style={{
                        maxWidth: "92%",
                        padding: "10px 12px",
                        borderRadius: 16,
                        border: "1px solid rgba(255,255,255,0.10)",
                        background:
                          m.role === "user"
                            ? "linear-gradient(135deg, rgba(158,202,255,0.22), rgba(82,140,255,0.12))"
                            : "rgba(255,255,255,0.06)",
                        whiteSpace: "pre-wrap",
                        fontSize: 13,
                        lineHeight: 1.6,
                      }}
                    >
                      {m.text}
                    </div>
                  </div>
                ))}
                {streamText ? (
                  <div style={{ display: "flex", justifyContent: "flex-start" }}>
                    <div
                      style={{
                        maxWidth: "92%",
                        padding: "10px 12px",
                        borderRadius: 16,
                        border: "1px solid rgba(255,255,255,0.10)",
                        background: "rgba(255,255,255,0.06)",
                        whiteSpace: "pre-wrap",
                        fontSize: 13,
                        lineHeight: 1.6,
                        opacity: 0.92,
                      }}
                    >
                      {streamText}
                    </div>
                  </div>
                ) : null}
                <div ref={bottomRef} />
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 10, alignItems: "center" }}>
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                style={{
                  width: "100%",
                  boxSizing: "border-box",
                  height: 40,
                  padding: "0 12px",
                  borderRadius: 14,
                  border: "1px solid rgba(255,255,255,0.14)",
                  background: "rgba(0,0,0,0.22)",
                  color: "white",
                  outline: "none",
                }}
                placeholder="输入文本…"
              />
              <button
                onClick={sendText}
                style={{
                  height: 40,
                  padding: "0 14px",
                  borderRadius: 14,
                  border: "1px solid rgba(255,255,255,0.14)",
                  background: "rgba(0,0,0,0.20)",
                  color: "white",
                  fontSize: 12,
                  fontWeight: 950,
                  cursor: "pointer",
                  minWidth: 84,
                }}
              >
                发送
              </button>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, opacity: 0.78 }}>
                <input type="checkbox" checked={autoSendAsrFinal} onChange={(e) => setAutoSendAsrFinal(e.target.checked)} />
                ASR final 自动发送
              </label>
              <div style={{ fontSize: 12, opacity: 0.72 }}>
                buffered={ttsBuffered} · last_error={lastError || "-"}
              </div>
            </div>

            <details style={{ marginTop: 2 }}>
              <summary style={{ cursor: "pointer", fontSize: 12, opacity: 0.78 }}>高级信息（连接/引用/调试）</summary>
            <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, opacity: 0.78, marginTop: 10 }}>
              <input type="checkbox" checked={stageDebug} onChange={(e) => setStageDebug(e.target.checked)} />
              显示舞台调试信息（Live2D URL / 报错）
            </label>
              <div style={{ marginTop: 10, fontSize: 12, opacity: 0.78, whiteSpace: "pre-wrap" }}>
                conversation_id: {conversationId || "-"}
                {"\n"}session.role_uuid: {sessionAck?.role_uuid || "-"}
                {"\n"}session.avatar_uuid: {sessionAck?.avatar_uuid || "-"}
                {"\n"}agent_provider: {sessionAck?.agent_provider_type || "-"}
                {"\n"}asr_provider: {sessionAck?.asr_provider_type || "-"}
                {"\n"}tts_provider: {sessionAck?.tts_provider_type || "-"}
                {"\n"}kb_bindings: {sessionAck?.kb_bindings ?? "-"}
                {"\n"}last_ack: {lastAckTs ? new Date(lastAckTs).toLocaleTimeString() : "-"}
                {"\n"}reconnect_attempts: {reconnectAttempts}
                {"\n"}next_reconnect_in_ms: {nextReconnectAt ? Math.max(0, nextReconnectAt - nowTick) : "-"}
              </div>
              <div
                style={{
                  marginTop: 10,
                  padding: 10,
                  borderRadius: 14,
                  border: "1px solid rgba(255,255,255,0.10)",
                  background: "rgba(0,0,0,0.16)",
                  fontSize: 12,
                  maxHeight: 220,
                  overflow: "auto",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  color: "rgba(255,255,255,0.86)",
                }}
              >
                {JSON.stringify(citations || [], null, 2)}
              </div>
            </details>
          </div>

          <div
            style={{
              borderRadius: 18,
              border: "1px solid rgba(255,255,255,0.10)",
              background: "rgba(255,255,255,0.04)",
              boxShadow: "0 14px 50px rgba(0,0,0,0.20)",
              overflow: "hidden",
              position: "relative",
            }}
          >
            <Live2DStage
              state={stageState}
              debug={stageDebug}
              coverUrl={selectedAvatar?.cover_url || undefined}
              mappingUrl={selectedAvatar?.mapping_url || undefined}
              modelUrl={selectedAvatar?.model_url || undefined}
              mouthOpen={mouthOpen}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

