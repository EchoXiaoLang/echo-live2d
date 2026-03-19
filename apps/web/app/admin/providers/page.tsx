"use client";

import { useEffect, useState } from "react";
import { ActionRow, Button, Card, ErrorBanner, Field, Input, MiniBadge, PageShell, Textarea, Toggle } from "../ui";

function apiBase(): string {
  return process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";
}

const TOKEN_KEY = "shuziren_access_token";

type Provider = {
  id: string;
  type: string;
  name: string;
  base_url: string | null;
  enabled: boolean;
  config_json: string | null;
};

export default function AdminProvidersPage() {
  const token = typeof window !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null;
  const [items, setItems] = useState<Provider[]>([]);
  const [error, setError] = useState("");
  const [testMsg, setTestMsg] = useState<string>("");
  const [testing, setTesting] = useState(false);

  const [type, setType] = useState("stub");
  const [name, setName] = useState("Stub Agent");
  const [baseUrl, setBaseUrl] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [configJson, setConfigJson] = useState("");
  const [editingId, setEditingId] = useState<string>("");
  const [apiKey, setApiKey] = useState<string>("");

  async function load() {
    setError("");
    if (!token) {
      window.location.href = "/admin/login";
      return;
    }
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/agent-providers`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      setError(await resp.text());
      return;
    }
    setItems((await resp.json()) as Provider[]);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function create() {
    setError("");
    setTestMsg("");
    if (!token) return;
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/agent-providers`, {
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

  function startEdit(p: Provider) {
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
    setType("stub");
    setName("Stub Agent");
    setBaseUrl("");
    setEnabled(true);
    setConfigJson("");
    setApiKey("");
  }

  async function save() {
    setError("");
    setTestMsg("");
    if (!token || !editingId) return;
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/agent-providers/${editingId}`, {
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
    setTestMsg("");
    if (!token) return;
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/agent-providers/${id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      setError(await resp.text());
      return;
    }
    await load();
  }

  async function testConnection() {
    setError("");
    setTestMsg("");
    if (!token) return;
    setTesting(true);
    try {
      const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/agent-providers/test`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          type,
          base_url: baseUrl || null,
          config_json: configJson || null,
          auth_json: apiKey ? JSON.stringify({ api_key: apiKey }) : null,
        }),
      });
      const txt = await resp.text();
      if (!resp.ok) {
        setTestMsg(`测试失败：HTTP ${resp.status}\n${txt}`);
        return;
      }
      const data = JSON.parse(txt) as { ok: boolean; ms: number; detail?: string; sample?: string };
      if (!data.ok) {
        setTestMsg(`测试失败：${data.detail || "unknown"}（${data.ms}ms）`);
      } else {
        setTestMsg(`测试成功：${data.detail || "ok"}（${data.ms}ms）${data.sample ? `\nsample: ${data.sample}` : ""}`);
      }
    } catch (e) {
      setTestMsg(`测试失败：${e instanceof Error ? e.message : "未知错误"}`);
    } finally {
      setTesting(false);
    }
  }

  return (
    <PageShell title="Agent Providers" subtitle="配置智能体 Provider（stub / third_party_sse / openai_compat），并在 Roles 里绑定默认 Provider。">
      <ErrorBanner text={error} />
      {testMsg ? <ErrorBanner text={testMsg} /> : null}

      <div style={{ display: "grid", gridTemplateColumns: "1.05fr 0.95fr", gap: 14 }}>
        <Card
          title={editingId ? "编辑 Provider" : "新增 Provider"}
          desc="`api_key` 仅写入不回显；编辑时留空表示不修改。"
          right={
            editingId ? (
              <MiniBadge text={`editing: ${editingId.slice(0, 8)}…`} />
            ) : (
              <MiniBadge text="new" />
            )
          }
        >
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="type" hint="stub / third_party_sse / openai_compat">
              <Input value={type} onChange={(e) => setType(e.target.value)} placeholder="stub / openai_compat" />
            </Field>
            <Field label="name" hint="显示名称">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Stub Agent" />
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
              <Textarea
                value={configJson}
                onChange={(e) => setConfigJson(e.target.value)}
                placeholder={'openai_compat 示例：{"model":"doubao-pro-32k-xxx","path":"/chat/completions","timeout_sec":60}\nthird_party_sse 示例：{"path":"/sse","timeout_sec":60}'}
                rows={5}
              />
            </Field>
          </div>

          <div style={{ marginTop: 12 }}>
            <Field label="api_key" hint="可选，仅写入不回显">
              <Input
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                type="password"
                placeholder={editingId ? "留空表示不修改" : "可留空"}
              />
            </Field>
          </div>

          <div style={{ marginTop: 14, display: "flex", gap: 10, flexWrap: "wrap" }}>
            <ActionRow>
              <Button onClick={testConnection} disabled={testing}>
                {testing ? "测试中..." : "测试连接"}
              </Button>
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

        <Card title="已存在 Providers" desc="点击编辑会把数据载入左侧表单。">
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
                <div style={{ marginTop: 10, display: "flex", gap: 10, flexWrap: "wrap" }}>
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
