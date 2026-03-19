"use client";

import { useEffect, useState } from "react";
import { ActionRow, Button, Card, ErrorBanner, Field, MiniBadge, PageShell, Textarea } from "../ui";

function apiBase(): string {
  return process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";
}

const TOKEN_KEY = "shuziren_access_token";

type Role = { id: string; name: string };
type KBConnection = { id: string; name: string; type: string };
type Binding = { id: string; role_id: string; kb_connection_id: string; filter_json: string | null };

export default function AdminKbBindingsPage() {
  const token = typeof window !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null;
  const [roles, setRoles] = useState<Role[]>([]);
  const [kbs, setKbs] = useState<KBConnection[]>([]);
  const [items, setItems] = useState<Binding[]>([]);
  const [error, setError] = useState("");

  const [roleId, setRoleId] = useState("");
  const [kbId, setKbId] = useState("");
  const [filterJson, setFilterJson] = useState("");

  async function loadAll() {
    setError("");
    if (!token) {
      window.location.href = "/admin/login";
      return;
    }
    const headers = { authorization: `Bearer ${token}` };
    const [r1, r2, r3] = await Promise.all([
      fetch(`${apiBase().replace(/\/$/, "")}/admin/roles`, { headers }),
      fetch(`${apiBase().replace(/\/$/, "")}/admin/kb-connections`, { headers }),
      fetch(`${apiBase().replace(/\/$/, "")}/admin/kb-bindings`, { headers }),
    ]);
    if (!r1.ok) throw new Error(await r1.text());
    if (!r2.ok) throw new Error(await r2.text());
    if (!r3.ok) throw new Error(await r3.text());
    const rs = (await r1.json()) as any[];
    const ks = (await r2.json()) as any[];
    const bs = (await r3.json()) as Binding[];
    setRoles(rs.map((x) => ({ id: x.id, name: x.name })));
    setKbs(ks.map((x) => ({ id: x.id, name: x.name, type: x.type })));
    setItems(bs);
    if (!roleId && rs[0]?.id) setRoleId(rs[0].id);
    if (!kbId && ks[0]?.id) setKbId(ks[0].id);
  }

  useEffect(() => {
    loadAll().catch((e) => setError(e instanceof Error ? e.message : "未知错误"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function create() {
    setError("");
    if (!token) return;
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/kb-bindings`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        role_id: roleId,
        kb_connection_id: kbId,
        filter_json: filterJson || null,
      }),
    });
    if (!resp.ok) {
      setError(await resp.text());
      return;
    }
    await loadAll().catch(() => {});
  }

  async function remove(id: string) {
    setError("");
    if (!token) return;
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/kb-bindings/${id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      setError(await resp.text());
      return;
    }
    await loadAll().catch(() => {});
  }

  return (
    <PageShell title="KB Bindings" subtitle="把 KB Connection 绑定到角色（对话时按 role_uuid 生效）。">
      <ErrorBanner text={error} />

      <div style={{ display: "grid", gridTemplateColumns: "1.05fr 0.95fr", gap: 14 }}>
        <Card title="新增 Binding" desc="选择一个角色与 KB Connection；filter_json 可选。">
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Field label="role">
              <select
                value={roleId}
                onChange={(e) => setRoleId(e.target.value)}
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
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="kb_connection">
              <select
                value={kbId}
                onChange={(e) => setKbId(e.target.value)}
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
                {kbs.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name} ({k.type})
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div style={{ marginTop: 12 }}>
            <Field label="filter_json" hint="可选（JSON 字符串）">
              <Textarea value={filterJson} onChange={(e) => setFilterJson(e.target.value)} placeholder='{"department":"support"}' rows={5} />
            </Field>
          </div>

          <div style={{ marginTop: 14 }}>
            <ActionRow>
              <Button kind="primary" onClick={create}>
                创建
              </Button>
            </ActionRow>
          </div>
        </Card>

        <Card title="已存在 Bindings" desc="当前仅支持删除（避免重复绑定）。">
          <div style={{ display: "grid", gap: 10 }}>
            {items.map((b) => (
              <div
                key={b.id}
                style={{
                  border: "1px solid rgba(255,255,255,0.12)",
                  borderRadius: 14,
                  padding: 12,
                  background: "rgba(0,0,0,0.16)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
                  <div style={{ fontSize: 13, fontWeight: 900 }}>binding</div>
                  <MiniBadge text={`id=${b.id.slice(0, 8)}…`} />
                </div>
                <div style={{ marginTop: 6, fontSize: 12, opacity: 0.75, fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>
                  role_id: {b.role_id}
                </div>
                <div style={{ marginTop: 6, fontSize: 12, opacity: 0.75, fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>
                  kb_connection_id: {b.kb_connection_id}
                </div>
                <div style={{ marginTop: 6, fontSize: 12, opacity: 0.75, whiteSpace: "pre-wrap" }}>
                  filter_json: <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>{b.filter_json || "-"}</span>
                </div>
                <div style={{ marginTop: 10 }}>
                  <ActionRow align="right">
                    <Button kind="danger" onClick={() => remove(b.id)}>
                      删除
                    </Button>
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

