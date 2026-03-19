"use client";

import { useEffect, useState } from "react";
import { ActionRow, Button, Card, ErrorBanner, Field, Input, MiniBadge, PageShell, Textarea, Toggle } from "../ui";

function apiBase(): string {
  return process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";
}

const TOKEN_KEY = "shuziren_access_token";

type KBConnection = {
  id: string;
  type: string;
  name: string;
  base_url: string | null;
  enabled: boolean;
  config_json: string | null;
};

export default function AdminKbConnectionsPage() {
  const token = typeof window !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null;
  const [items, setItems] = useState<KBConnection[]>([]);
  const [error, setError] = useState("");

  const [type, setType] = useState("http_json");
  const [name, setName] = useState("Third-party KB");
  const [baseUrl, setBaseUrl] = useState("https://example.com");
  const [enabled, setEnabled] = useState(true);
  const [configJson, setConfigJson] = useState('{"path":"/retrieve"}');
  const [editingId, setEditingId] = useState<string>("");
  const [apiKey, setApiKey] = useState<string>("");

  async function load() {
    setError("");
    if (!token) {
      window.location.href = "/admin/login";
      return;
    }
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/kb-connections`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      setError(await resp.text());
      return;
    }
    setItems((await resp.json()) as KBConnection[]);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function create() {
    setError("");
    if (!token) return;
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/kb-connections`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        type,
        name,
        base_url: baseUrl || null,
        enabled,
        config_json: configJson || null,
        auth_json: apiKey ? JSON.stringify({ api_key: apiKey }) : null,
      }),
    });
    if (!resp.ok) {
      setError(await resp.text());
      return;
    }
    await load();
  }

  function startEdit(p: KBConnection) {
    setEditingId(p.id);
    setType(p.type);
    setName(p.name);
    setBaseUrl(p.base_url || "");
    setEnabled(!!p.enabled);
    setConfigJson(p.config_json || "");
    setApiKey("");
  }

  function clearEdit() {
    setEditingId("");
    setType("http_json");
    setName("Third-party KB");
    setBaseUrl("https://example.com");
    setEnabled(true);
    setConfigJson('{"path":"/retrieve"}');
    setApiKey("");
  }

  async function save() {
    setError("");
    if (!token || !editingId) return;
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/kb-connections/${editingId}`, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        type,
        name,
        base_url: baseUrl || null,
        enabled,
        config_json: configJson || null,
        auth_json: apiKey ? JSON.stringify({ api_key: apiKey }) : null,
      }),
    });
    if (!resp.ok) {
      setError(await resp.text());
      return;
    }
    await load();
    clearEdit();
  }

  async function remove(id: string) {
    setError("");
    if (!token) return;
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/kb-connections/${id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      setError(await resp.text());
      return;
    }
    await load();
  }

  return (
    <PageShell title="KB Connections" subtitle="配置知识库连接（http_json）。在 KB Bindings 里绑定到角色后才会在对话中生效。">
      <ErrorBanner text={error} />

      <div style={{ display: "grid", gridTemplateColumns: "1.05fr 0.95fr", gap: 14 }}>
        <Card
          title={editingId ? "编辑 KB Connection" : "新增 KB Connection"}
          desc="`api_key` 仅写入不回显；编辑时留空表示不修改。"
          right={editingId ? <MiniBadge text={`editing: ${editingId.slice(0, 8)}…`} /> : <MiniBadge text="new" />}
        >
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="type" hint="http_json">
              <Input value={type} onChange={(e) => setType(e.target.value)} placeholder="http_json" />
            </Field>
            <Field label="name">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Third-party KB" />
            </Field>
            <Field label="base_url" hint="可选">
              <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://..." />
            </Field>
            <Field label="enabled">
              <Toggle checked={enabled} onChange={setEnabled} label={enabled ? "true" : "false"} />
            </Field>
          </div>

          <div style={{ marginTop: 12 }}>
            <Field label="config_json" hint="可选（JSON 字符串）">
              <Textarea value={configJson} onChange={(e) => setConfigJson(e.target.value)} placeholder='{"path":"/retrieve","timeout_sec":20}' rows={5} />
            </Field>
          </div>

          <div style={{ marginTop: 12 }}>
            <Field label="api_key" hint="可选，仅写入不回显">
              <Input value={apiKey} onChange={(e) => setApiKey(e.target.value)} type="password" placeholder={editingId ? "留空表示不修改" : "可留空"} />
            </Field>
          </div>

          <div style={{ marginTop: 14 }}>
            <ActionRow>
              {!editingId ? <Button kind="primary" onClick={create}>创建</Button> : null}
              {editingId ? (
                <>
                  <Button kind="primary" onClick={save}>保存修改</Button>
                  <Button onClick={clearEdit}>取消</Button>
                </>
              ) : null}
            </ActionRow>
          </div>
        </Card>

        <Card title="已存在 Connections" desc="点击编辑会把数据载入左侧表单。">
          <div style={{ display: "grid", gap: 10 }}>
            {items.map((p) => (
              <div
                key={p.id}
                style={{
                  border: "1px solid rgba(255,255,255,0.12)",
                  borderRadius: 14,
                  padding: 12,
                  background: "rgba(0,0,0,0.16)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
                  <div style={{ fontSize: 13, fontWeight: 900 }}>
                    {p.name} <span style={{ fontWeight: 700, opacity: 0.8 }}>· {p.type}</span>
                  </div>
                  <MiniBadge text={`enabled=${String(p.enabled)}`} />
                </div>
                <div style={{ marginTop: 6, fontSize: 12, opacity: 0.75, fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>
                  id: {p.id}
                </div>
                <div style={{ marginTop: 6, fontSize: 12, opacity: 0.75 }}>
                  base_url: <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>{p.base_url || "-"}</span>
                </div>
                <div style={{ marginTop: 6, fontSize: 12, opacity: 0.75, whiteSpace: "pre-wrap" }}>
                  config_json: <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>{p.config_json || "-"}</span>
                </div>
                <div style={{ marginTop: 10 }}>
                  <ActionRow align="right">
                    <Button onClick={() => startEdit(p)}>编辑</Button>
                    <Button kind="danger" onClick={() => remove(p.id)}>删除</Button>
                  </ActionRow>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </PageShell>
  );
}
