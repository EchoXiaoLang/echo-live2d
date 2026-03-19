"use client";

import { useEffect, useState } from "react";
import { Card, ErrorBanner, PageShell } from "../ui";

function apiBase(): string {
  return process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";
}

const TOKEN_KEY = "shuziren_access_token";

type AuditItem = {
  id: string;
  created_at: string;
  event_type: string;
  conversation_id: string | null;
  payload_json: string | null;
};

export default function AdminAuditPage() {
  const [items, setItems] = useState<AuditItem[]>([]);
  const [error, setError] = useState("");
  const token = typeof window !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null;

  useEffect(() => {
    async function load() {
      setError("");
      if (!token) {
        window.location.href = "/admin/login";
        return;
      }
      try {
        const headers = { authorization: `Bearer ${token}` };
        const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/audit`, { headers });
        if (!resp.ok) throw new Error(await resp.text());
        setItems((await resp.json()) as AuditItem[]);
      } catch (e) {
        setError(e instanceof Error ? e.message : "未知错误");
      }
    }
    load();
  }, [token]);

  return (
    <PageShell title="审计日志" subtitle="展示最近 200 条（按创建时间倒序）。">
      <ErrorBanner text={error} />
      <div style={{ marginTop: 14, display: "grid", gap: 10 }}>
        {items.map((it) => (
          <Card key={it.id}>
            <div style={{ fontSize: 12, opacity: 0.92 }}>
              <b>{it.event_type}</b> · {it.created_at}
            </div>
            <div style={{ fontSize: 12, opacity: 0.75, marginTop: 6 }}>
              conversation_id：{" "}
              <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>
                {it.conversation_id || "-"}
              </span>
            </div>
            {it.payload_json ? (
              <pre
                style={{
                  marginTop: 10,
                  padding: 10,
                  borderRadius: 12,
                  background: "rgba(0,0,0,0.18)",
                  border: "1px solid rgba(255,255,255,0.10)",
                  fontSize: 12,
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  color: "rgba(255,255,255,0.86)",
                }}
              >
                {it.payload_json}
              </pre>
            ) : null}
          </Card>
        ))}
      </div>
    </PageShell>
  );
}

