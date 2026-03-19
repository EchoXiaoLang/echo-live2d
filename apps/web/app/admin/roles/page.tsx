"use client";

import { useEffect, useState } from "react";
import { ActionRow, Button, Card, ErrorBanner, Field, Input, MiniBadge, PageShell, Textarea } from "../ui";

function apiBase(): string {
  return process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";
}

const TOKEN_KEY = "shuziren_access_token";

type Role = {
  id: string;
  name: string;
  system_prompt: string;
  default_agent_provider_id: string | null;
  default_asr_provider_id?: string | null;
  default_tts_provider_id?: string | null;
};
type Provider = { id: string; name: string; type: string };

export default function AdminRolesPage() {
  const token = typeof window !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null;
  const [items, setItems] = useState<Role[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [asrProviders, setAsrProviders] = useState<Provider[]>([]);
  const [ttsProviders, setTtsProviders] = useState<Provider[]>([]);
  const [error, setError] = useState("");

  const [name, setName] = useState("新角色");
  const [systemPrompt, setSystemPrompt] = useState("你是一个友好且简洁的数字人助手。");
  const [providerId, setProviderId] = useState<string>("");
  const [asrProviderId, setAsrProviderId] = useState<string>("");
  const [ttsProviderId, setTtsProviderId] = useState<string>("");
  const [editingId, setEditingId] = useState<string>("");

  async function load() {
    setError("");
    if (!token) {
      window.location.href = "/admin/login";
      return;
    }
    const headers = { authorization: `Bearer ${token}` };
    const [r1, r2, r3, r4] = await Promise.all([
      fetch(`${apiBase().replace(/\/$/, "")}/admin/roles`, { headers }),
      fetch(`${apiBase().replace(/\/$/, "")}/admin/agent-providers`, { headers }),
      fetch(`${apiBase().replace(/\/$/, "")}/admin/asr-providers`, { headers }),
      fetch(`${apiBase().replace(/\/$/, "")}/admin/tts-providers`, { headers }),
    ]);
    if (!r1.ok) throw new Error(await r1.text());
    if (!r2.ok) throw new Error(await r2.text());
    if (!r3.ok) throw new Error(await r3.text());
    if (!r4.ok) throw new Error(await r4.text());
    setItems((await r1.json()) as Role[]);
    const ps = (await r2.json()) as any[];
    setProviders(ps.map((p) => ({ id: p.id, name: p.name, type: p.type })));
    const asrs = (await r3.json()) as any[];
    setAsrProviders(asrs.map((p) => ({ id: p.id, name: p.name, type: p.type })));
    const ttss = (await r4.json()) as any[];
    setTtsProviders(ttss.map((p) => ({ id: p.id, name: p.name, type: p.type })));
  }

  useEffect(() => {
    load().catch((e) => setError(e instanceof Error ? e.message : "未知错误"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function create() {
    setError("");
    if (!token) return;
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/roles`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        name,
        system_prompt: systemPrompt,
        default_agent_provider_id: providerId || null,
        default_asr_provider_id: asrProviderId || null,
        default_tts_provider_id: ttsProviderId || null,
      }),
    });
    if (!resp.ok) {
      setError(await resp.text());
      return;
    }
    await load().catch(() => {});
  }

  function startEdit(r: Role) {
    setEditingId(r.id);
    setName(r.name);
    setSystemPrompt(r.system_prompt);
    setProviderId(r.default_agent_provider_id || "");
    setAsrProviderId((r.default_asr_provider_id as string) || "");
    setTtsProviderId((r.default_tts_provider_id as string) || "");
  }

  function clearEdit() {
    setEditingId("");
    setName("新角色");
    setSystemPrompt("你是一个友好且简洁的数字人助手。");
    setProviderId("");
    setAsrProviderId("");
    setTtsProviderId("");
  }

  async function save() {
    setError("");
    if (!token || !editingId) return;
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/roles/${editingId}`, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        name,
        system_prompt: systemPrompt,
        default_agent_provider_id: providerId || null,
        default_asr_provider_id: asrProviderId || null,
        default_tts_provider_id: ttsProviderId || null,
      }),
    });
    if (!resp.ok) {
      setError(await resp.text());
      return;
    }
    await load().catch(() => {});
    clearEdit();
  }

  async function remove(id: string) {
    setError("");
    if (!token) return;
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/roles/${id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` }
    });
    if (!resp.ok) {
      setError(await resp.text());
      return;
    }
    await load().catch(() => {});
  }

  return (
    <PageShell title="Roles" subtitle="创建/编辑/删除角色，并绑定默认 Agent/ASR/TTS Provider。">
      <ErrorBanner text={error} />

      <div style={{ display: "grid", gridTemplateColumns: "1.05fr 0.95fr", gap: 14 }}>
        <Card
          title={editingId ? "编辑角色" : "新增角色"}
          desc="配置建议：先建 Provider，再在这里绑定默认 provider。"
          right={editingId ? <MiniBadge text={`editing: ${editingId.slice(0, 8)}…`} /> : <MiniBadge text="new" />}
        >
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="name">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="新角色" />
            </Field>
            <div />
            <Field label="default_agent_provider">
              <select
                value={providerId}
                onChange={(e) => setProviderId(e.target.value)}
                style={{
                  width: "100%",
                  padding: 10,
                  borderRadius: 12,
                  border: "1px solid rgba(255,255,255,0.14)",
                  background: "rgba(0,0,0,0.22)",
                  color: "white",
                  outline: "none",
                }}
              >
                <option value="">（不指定）</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.type})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="default_asr_provider">
              <select
                value={asrProviderId}
                onChange={(e) => setAsrProviderId(e.target.value)}
                style={{
                  width: "100%",
                  padding: 10,
                  borderRadius: 12,
                  border: "1px solid rgba(255,255,255,0.14)",
                  background: "rgba(0,0,0,0.22)",
                  color: "white",
                  outline: "none",
                }}
              >
                <option value="">（不指定）</option>
                {asrProviders.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.type})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="default_tts_provider">
              <select
                value={ttsProviderId}
                onChange={(e) => setTtsProviderId(e.target.value)}
                style={{
                  width: "100%",
                  padding: 10,
                  borderRadius: 12,
                  border: "1px solid rgba(255,255,255,0.14)",
                  background: "rgba(0,0,0,0.22)",
                  color: "white",
                  outline: "none",
                }}
              >
                <option value="">（不指定）</option>
                {ttsProviders.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.type})
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div style={{ marginTop: 12 }}>
            <Field label="system_prompt" hint="会注入到对话编排的 SYSTEM 消息">
              <Textarea value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} rows={7} />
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

        <Card title="已存在 Roles" desc="点击编辑会把数据载入左侧表单。">
          <div style={{ display: "grid", gap: 10 }}>
            {items.map((r) => (
              <div
                key={r.id}
                style={{
                  border: "1px solid rgba(255,255,255,0.12)",
                  borderRadius: 14,
                  padding: 12,
                  background: "rgba(0,0,0,0.16)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
                  <div style={{ fontSize: 13, fontWeight: 900 }}>{r.name}</div>
                  <MiniBadge text="role" />
                </div>
                <div style={{ marginTop: 6, fontSize: 12, opacity: 0.75, fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>
                  id: {r.id}
                </div>
                <div style={{ marginTop: 6, fontSize: 12, opacity: 0.75 }}>
                  agent: <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>{r.default_agent_provider_id || "-"}</span>
                </div>
                <div style={{ marginTop: 6, fontSize: 12, opacity: 0.75 }}>
                  asr: <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>{(r.default_asr_provider_id as string) || "-"}</span>
                </div>
                <div style={{ marginTop: 6, fontSize: 12, opacity: 0.75 }}>
                  tts: <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>{(r.default_tts_provider_id as string) || "-"}</span>
                </div>
                <div style={{ marginTop: 10, fontSize: 12, opacity: 0.75, whiteSpace: "pre-wrap" }}>{r.system_prompt}</div>
                <div style={{ marginTop: 10 }}>
                  <ActionRow align="right">
                    <Button onClick={() => startEdit(r)}>编辑</Button>
                    <Button kind="danger" onClick={() => remove(r.id)}>删除</Button>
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
