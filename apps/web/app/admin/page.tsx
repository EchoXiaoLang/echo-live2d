"use client";

import { useEffect, useState } from "react";
import { Card, ErrorBanner, PageShell, QuickLink } from "./ui";

function apiBase(): string {
  return process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";
}

const TOKEN_KEY = "shuziren_access_token";

type Me = { id: string; email: string };
type ConversationItem = { conversation_id: string; created_at: string; role_id: string; avatar_id: string };

export default function AdminHome() {
  const [convs, setConvs] = useState<ConversationItem[]>([]);
  const [error, setError] = useState("");
  const token = typeof window !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null;
  const [copiedId, setCopiedId] = useState<string>("");

  useEffect(() => {
    async function load() {
      setError("");
      if (!token) {
        window.location.href = "/admin/login";
        return;
      }
      try {
        const headers = { authorization: `Bearer ${token}` };
        const cResp = await fetch(`${apiBase().replace(/\/$/, "")}/conversations`, { headers });
        if (!cResp.ok) throw new Error(await cResp.text());
        setConvs((await cResp.json()) as ConversationItem[]);
      } catch (e) {
        setError(e instanceof Error ? e.message : "未知错误");
      }
    }
    load();
  }, [token]);

  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    window.location.href = "/admin/login";
  }

  return (
    <div>
      <PageShell title="概览" subtitle="常用入口与最近会话。">
        <ErrorBanner text={error} />

        <div style={{ marginTop: 16, display: "grid", gridTemplateColumns: "1.1fr 0.9fr", gap: 14 }}>
          <Card>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
              <div style={{ fontWeight: 900 }}>我的会话</div>
              <a href="/" style={{ color: "#9ecaff", textDecoration: "none", fontSize: 12, opacity: 0.9 }}>
                去用户端首页创建会话 →
              </a>
            </div>
            <div style={{ marginTop: 10, fontSize: 12, opacity: 0.78 }}>
              {convs.length === 0 ? "暂无会话（带 token 在用户端创建会话会自动绑定到当前账号）。" : `共 ${convs.length} 条会话`}
            </div>

            {convs.length === 0 ? null : (
              <div style={{ marginTop: 12, overflow: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: 0 }}>
                  <thead>
                    <tr style={{ textAlign: "left", fontSize: 12, opacity: 0.7 }}>
                      <th style={{ padding: "10px 10px", borderBottom: "1px solid rgba(255,255,255,0.10)" }}>conversation_id</th>
                      <th style={{ padding: "10px 10px", borderBottom: "1px solid rgba(255,255,255,0.10)" }}>created_at</th>
                      <th style={{ padding: "10px 10px", borderBottom: "1px solid rgba(255,255,255,0.10)" }}>role / avatar</th>
                      <th style={{ padding: "10px 10px", borderBottom: "1px solid rgba(255,255,255,0.10)" }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {convs.slice(0, 20).map((c) => (
                      <tr key={c.conversation_id} style={{ fontSize: 12 }}>
                        <td style={{ padding: "10px 10px", borderBottom: "1px solid rgba(255,255,255,0.08)", opacity: 0.92 }}>
                          <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>
                            {c.conversation_id}
                          </span>
                          {copiedId === c.conversation_id ? (
                            <span style={{ marginLeft: 8, fontSize: 11, opacity: 0.7 }}>已复制</span>
                          ) : null}
                        </td>
                        <td style={{ padding: "10px 10px", borderBottom: "1px solid rgba(255,255,255,0.08)", opacity: 0.78 }}>
                          {c.created_at}
                        </td>
                        <td style={{ padding: "10px 10px", borderBottom: "1px solid rgba(255,255,255,0.08)", opacity: 0.78 }}>
                          <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>{c.role_id}</span>
                          <span style={{ opacity: 0.5 }}> / </span>
                          <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>{c.avatar_id}</span>
                        </td>
                        <td style={{ padding: "10px 10px", borderBottom: "1px solid rgba(255,255,255,0.08)", textAlign: "right" }}>
                          <button
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(c.conversation_id);
                                setCopiedId(c.conversation_id);
                                setTimeout(() => setCopiedId(""), 900);
                              } catch {}
                            }}
                            style={{
                              padding: "6px 10px",
                              borderRadius: 10,
                              border: "1px solid rgba(255,255,255,0.14)",
                              background: "rgba(0,0,0,0.18)",
                              color: "white",
                              cursor: "pointer",
                              fontSize: 12,
                            }}
                          >
                            复制
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {convs.length > 20 ? <div style={{ marginTop: 10, fontSize: 12, opacity: 0.7 }}>仅显示最近 20 条。</div> : null}
              </div>
            )}
          </Card>

          <Card>
            <div style={{ fontWeight: 900 }}>快速入口</div>
            <div style={{ marginTop: 8, fontSize: 12, opacity: 0.78, lineHeight: 1.6 }}>
              建议配置顺序：<b>Providers → Roles → (KB + Bindings) → Avatars</b>。
            </div>
            <div style={{ marginTop: 12, display: "grid", gap: 10 }}>
              <QuickLink href="/admin/providers" title="Agent Providers" desc="配置 LLM/Agent（stub/third_party_sse）" />
              <QuickLink href="/admin/asr-providers" title="ASR Providers" desc="配置语音识别（stub/http_json）" />
              <QuickLink href="/admin/tts-providers" title="TTS Providers" desc="配置语音合成（stub/http_json）" />
              <QuickLink href="/admin/roles" title="Roles" desc="绑定默认 Agent/ASR/TTS + system_prompt" />
              <QuickLink href="/admin/kb" title="KB Connections" desc="配置知识库连接（http_json）" />
              <QuickLink href="/admin/kb-bindings" title="KB Bindings" desc="把 KB 绑定到角色（按 role_uuid 生效）" />
              <QuickLink href="/admin/avatars" title="Avatars" desc="配置 Live2D URL（未配时将展示演示头像）" />
            </div>
          </Card>
        </div>
      </PageShell>
    </div>
  );
}
