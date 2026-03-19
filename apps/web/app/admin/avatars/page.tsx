"use client";

import { useEffect, useState } from "react";
import { ActionRow, Button, Card, ErrorBanner, Field, Input, MiniBadge, PageShell } from "../ui";

function apiBase(): string {
  return process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";
}

const TOKEN_KEY = "shuziren_access_token";

type Avatar = { id: string; name: string; model_url: string; cover_url: string | null; mapping_url: string | null };

export default function AdminAvatarsPage() {
  const token = typeof window !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null;
  const [items, setItems] = useState<Avatar[]>([]);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<string>("");

  const [name, setName] = useState("新形象");
  const [modelUrl, setModelUrl] = useState("");
  const [coverUrl, setCoverUrl] = useState("");
  const [mappingUrl, setMappingUrl] = useState("");
  const [editingId, setEditingId] = useState<string>("");

  const [importBusy, setImportBusy] = useState(false);
  const [importUrl, setImportUrl] = useState(
    "https://fastly.jsdelivr.net/gh/Live2D/CubismWebSamples/Samples/Resources/Hiyori/Hiyori.model3.json",
  );
  const [importName, setImportName] = useState("Hiyori");
  const [importCoverUrl, setImportCoverUrl] = useState("");
  const [importMappingUrl, setImportMappingUrl] = useState("");
  const [importLicense, setImportLicense] = useState("CubismWebSamples");
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [zipModel3Filename, setZipModel3Filename] = useState<string>(""); // 可选

  async function load() {
    setError("");
    if (!token) {
      window.location.href = "/admin/login";
      return;
    }
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/avatars`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      setError(await resp.text());
      return;
    }
    setItems((await resp.json()) as Avatar[]);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function create() {
    setError("");
    if (!token) return;
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/avatars`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        name,
        model_url: modelUrl,
        cover_url: coverUrl || null,
        mapping_url: mappingUrl || null,
      }),
    });
    if (!resp.ok) {
      setError(await resp.text());
      return;
    }
    await load();
  }

  function startEdit(a: Avatar) {
    setEditingId(a.id);
    setName(a.name);
    setModelUrl(a.model_url);
    setCoverUrl(a.cover_url || "");
    setMappingUrl(a.mapping_url || "");
  }

  function clearEdit() {
    setEditingId("");
    setName("新形象");
    setModelUrl("");
    setCoverUrl("");
    setMappingUrl("");
  }

  async function importByUrl() {
    setError("");
    if (!token) return;
    setImportBusy(true);
    try {
      const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/avatars/live2d/import-by-url`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          name: (importName || "新形象").trim(),
          model3_url: importUrl.trim(),
          cover_url: importCoverUrl.trim() || null,
          mapping_url: importMappingUrl.trim() || null,
          license: importLicense.trim() || null,
        }),
      });
      if (!resp.ok) {
        setError(await resp.text());
        return;
      }
      const created = (await resp.json()) as Avatar;
      await load();
      // 回填到左侧表单，方便继续编辑/校验
      setEditingId(created.id);
      setName(created.name);
      setModelUrl(created.model_url);
      setCoverUrl(created.cover_url || "");
      setMappingUrl(created.mapping_url || "");
    } finally {
      setImportBusy(false);
    }
  }

  async function importZip() {
    setError("");
    if (!token) return;
    if (!zipFile) {
      setError("请选择 zip 文件");
      return;
    }
    setImportBusy(true);
    try {
      const fd = new FormData();
      fd.set("name", (importName || "新形象").trim());
      fd.set("file", zipFile);
      if (zipModel3Filename.trim()) fd.set("model3_filename", zipModel3Filename.trim());
      if (importCoverUrl.trim()) fd.set("cover_url", importCoverUrl.trim());
      if (importMappingUrl.trim()) fd.set("mapping_url", importMappingUrl.trim());
      if (importLicense.trim()) fd.set("license", importLicense.trim());

      const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/avatars/live2d/import-zip`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: fd,
      });
      if (!resp.ok) {
        setError(await resp.text());
        return;
      }
      const created = (await resp.json()) as Avatar;
      await load();
      setEditingId(created.id);
      setName(created.name);
      setModelUrl(created.model_url);
      setCoverUrl(created.cover_url || "");
      setMappingUrl(created.mapping_url || "");
    } finally {
      setImportBusy(false);
    }
  }

  async function save() {
    setError("");
    if (!token || !editingId) return;
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/avatars/${editingId}`, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        name,
        model_url: modelUrl,
        cover_url: coverUrl || null,
        mapping_url: mappingUrl || null,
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
    const resp = await fetch(`${apiBase().replace(/\/$/, "")}/admin/avatars/${id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      setError(await resp.text());
      return;
    }
    await load();
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied(""), 900);
    } catch {}
  }

  function smartWrap(s: string | null) {
    if (!s) return "-";
    return s;
  }

  return (
    <PageShell title="Avatars" subtitle="配置形象资源（Live2D model_url / cover_url / mapping_url）。未配置也能在用户端展示演示头像。">
      <ErrorBanner text={error} />

      <div style={{ display: "grid", gridTemplateColumns: "1.05fr 0.95fr", gap: 14 }}>
        <Card
          title={editingId ? "编辑形象" : "新增形象"}
          desc="建议先填 model_url（model3.json）。也可以用右侧“导入 Live2D”把整套资源上传到 MinIO 并自动生成 model_url。"
          right={editingId ? <MiniBadge text={`editing: ${editingId.slice(0, 8)}…`} /> : <MiniBadge text="new" />}
        >
          <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 12 }}>
            <Field label="name">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="新形象" />
            </Field>
            <Field label="model_url" hint="Live2D model3.json 的 URL">
              <Input value={modelUrl} onChange={(e) => setModelUrl(e.target.value)} placeholder="https://.../model3.json" />
            </Field>
            <Field label="cover_url" hint="可选，封面图 URL（渐进加载）">
              <Input value={coverUrl} onChange={(e) => setCoverUrl(e.target.value)} placeholder="https://.../cover.png" />
            </Field>
            <Field label="mapping_url" hint="可选，参数映射 mapping.json URL">
              <Input value={mappingUrl} onChange={(e) => setMappingUrl(e.target.value)} placeholder="https://.../mapping.json" />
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

        <div style={{ display: "grid", gap: 14, alignContent: "start" }}>
          <Card title="导入 Live2D（上传到 MinIO）" desc="推荐：后端抓取/校验整套资源并上传到 MinIO，避免前端直接依赖外网 CDN。">
            <div style={{ display: "grid", gap: 12 }}>
              <Field label="name" hint="将创建一个新的 Avatar 记录">
                <Input value={importName} onChange={(e) => setImportName(e.target.value)} placeholder="Hiyori" />
              </Field>
              <Field label="license" hint="可选，用于记录授权/来源（不会影响加载）">
                <Input value={importLicense} onChange={(e) => setImportLicense(e.target.value)} placeholder="CubismWebSamples" />
              </Field>
              <Field label="cover_url（可选）">
                <Input value={importCoverUrl} onChange={(e) => setImportCoverUrl(e.target.value)} placeholder="https://.../cover.png" />
              </Field>
              <Field label="mapping_url（可选）">
                <Input value={importMappingUrl} onChange={(e) => setImportMappingUrl(e.target.value)} placeholder="https://.../mapping.json" />
              </Field>

              <div style={{ height: 1, background: "rgba(255,255,255,0.10)", margin: "6px 0" }} />

              <Field label="按 URL 导入" hint="输入 model3.json URL，后端会递归下载引用文件并上传到 MinIO">
                <Input value={importUrl} onChange={(e) => setImportUrl(e.target.value)} placeholder="https://.../xxx.model3.json" />
              </Field>
              <ActionRow>
                <Button kind="primary" onClick={importByUrl} disabled={importBusy || !importUrl.trim()}>
                  {importBusy ? "导入中..." : "导入（URL）"}
                </Button>
              </ActionRow>

              <div style={{ height: 1, background: "rgba(255,255,255,0.10)", margin: "6px 0" }} />

              <Field label="上传 ZIP 导入" hint="zip 内需包含 *.model3.json 及其引用资源（moc3/png/motions/...）">
                <input
                  type="file"
                  accept=".zip,application/zip"
                  onChange={(e) => setZipFile(e.target.files?.[0] || null)}
                  style={{ width: "100%" }}
                />
              </Field>
              <Field label="model3_filename（可选）" hint="zip 内有多个 *.model3.json 时用于指定文件名">
                <Input value={zipModel3Filename} onChange={(e) => setZipModel3Filename(e.target.value)} placeholder="Hiyori.model3.json" />
              </Field>
              <ActionRow>
                <Button kind="primary" onClick={importZip} disabled={importBusy || !zipFile}>
                  {importBusy ? "导入中..." : "导入（ZIP）"}
                </Button>
              </ActionRow>
            </div>
          </Card>

          <Card title="已存在 Avatars" desc="点击编辑会把数据载入左侧表单。">
            <div style={{ display: "grid", gap: 10 }}>
              {items.map((a) => (
                <div
                  key={a.id}
                  style={{
                    border: "1px solid rgba(255,255,255,0.12)",
                    borderRadius: 14,
                    padding: 12,
                    background: "rgba(0,0,0,0.16)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
                    <div style={{ fontSize: 13, fontWeight: 900 }}>{a.name}</div>
                    <MiniBadge text="avatar" />
                  </div>
                  <div style={{ marginTop: 6, fontSize: 12, opacity: 0.75, fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>
                    id: {a.id}
                    {copied === a.id ? <span style={{ marginLeft: 8, fontSize: 11, opacity: 0.7 }}>已复制</span> : null}
                  </div>
                  <div style={{ marginTop: 10, display: "grid", gridTemplateColumns: "88px 1fr", gap: 8, alignItems: "start" }}>
                    <div style={{ fontSize: 12, opacity: 0.7 }}>model_url</div>
                    <div style={{ fontSize: 12, opacity: 0.85, wordBreak: "break-word" }}>
                      <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>{smartWrap(a.model_url)}</span>
                    </div>
                    <div style={{ fontSize: 12, opacity: 0.7 }}>cover_url</div>
                    <div style={{ fontSize: 12, opacity: 0.85, wordBreak: "break-word" }}>
                      <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>{smartWrap(a.cover_url)}</span>
                    </div>
                    <div style={{ fontSize: 12, opacity: 0.7 }}>mapping_url</div>
                    <div style={{ fontSize: 12, opacity: 0.85, wordBreak: "break-word" }}>
                      <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>{smartWrap(a.mapping_url)}</span>
                    </div>
                  </div>

                  {a.cover_url ? (
                    <div style={{ marginTop: 10 }}>
                      <img
                        alt="cover preview"
                        src={a.cover_url}
                        style={{ width: "100%", height: 120, objectFit: "cover", borderRadius: 12, border: "1px solid rgba(255,255,255,0.10)" }}
                      />
                    </div>
                  ) : null}
                  <div style={{ marginTop: 10 }}>
                    <ActionRow align="right">
                      <Button onClick={() => copy(a.id)}>复制ID</Button>
                      {a.model_url ? <Button onClick={() => window.open(a.model_url, "_blank")}>打开模型</Button> : null}
                      {a.mapping_url ? <Button onClick={() => window.open(a.mapping_url, "_blank")}>打开mapping</Button> : null}
                      <Button onClick={() => startEdit(a)}>编辑</Button>
                      <Button kind="danger" onClick={() => remove(a.id)}>删除</Button>
                    </ActionRow>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </PageShell>
  );
}
