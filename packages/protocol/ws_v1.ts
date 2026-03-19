export type WsState = "idle" | "listening" | "thinking" | "speaking" | "error";

export type WsErrorCode =
  | "UNSUPPORTED_EVENT"
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "RATE_LIMITED"
  | "INTERNAL";

export type WsEnvelope<TPayload extends Record<string, unknown> = Record<string, unknown>> = {
  type: string;
  conversation_id?: string | null;
  turn_id?: string | null;
  seq?: number | null;
  payload?: TPayload;
};

export type ClientToServerEvent =
  | WsEnvelope<{
      role_id?: string;
      avatar_id?: string;
      role_uuid?: string;
      avatar_uuid?: string;
      asr_cfg?: unknown;
      tts_cfg?: unknown;
      agent_cfg?: unknown;
    }> & {
      type: "session.start";
    }
  | WsEnvelope<{ text: string }> & { type: "text.user" }
  | WsEnvelope<{ mime: string; b64: string; bytes_len: number }> & { type: "audio.append" }
  | WsEnvelope<{}> & { type: "client.ping" }
  | WsEnvelope<{}> & { type: "audio.end" }
  | WsEnvelope<{}> & { type: "interrupt" };

export type ServerToClientEvent =
  | WsEnvelope<{ state: WsState; t_ms?: number }> & { type: "state" }
  | WsEnvelope<{
      role_uuid?: string | null;
      avatar_uuid?: string | null;
      agent_provider_type?: string;
      asr_provider_type?: string;
      tts_provider_type?: string;
      kb_bindings?: number;
    }> & { type: "session.ack" }
  | WsEnvelope<{ text: string; stability?: number; t_ms?: number }> & { type: "asr.partial" }
  | WsEnvelope<{ text: string; t_ms?: number }> & { type: "asr.final" }
  | WsEnvelope<{ delta: string }> & { type: "agent.token" }
  | WsEnvelope<{ text: string; citations: unknown[] }> & { type: "agent.final" }
  | WsEnvelope<{
      chunk_id: string;
      format: "pcm_s16le";
      sample_rate: number;
      channels: 1;
      b64: string;
      bytes_len: number;
      t_start_ms?: number;
    }> & { type: "tts.audio.chunk" }
  | WsEnvelope<{ t_ms: number; viseme: string; weight: number }> & { type: "tts.viseme" }
  | WsEnvelope<{ code: WsErrorCode; message: string; retriable?: boolean }> & { type: "error" }
  | WsEnvelope<{ t_ms?: number }> & { type: "server.pong" };

export function isWsEnvelope(x: unknown): x is WsEnvelope {
  if (!x || typeof x !== "object") return false;
  const t = (x as any).type;
  return typeof t === "string" && t.length > 0;
}

