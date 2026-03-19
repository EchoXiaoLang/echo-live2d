"use client";

import { useMemo, useState } from "react";

function apiBase(): string {
  return process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";
}

const TOKEN_KEY = "shuziren_access_token";

export default function AdminLoginPage() {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("admin@example.com");
  const [password, setPassword] = useState("admin123456");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const title = useMemo(() => (mode === "login" ? "管理员登录" : "注册账号"), [mode]);

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const path = mode === "login" ? "/auth/login" : "/auth/register";
      const resp = await fetch(`${apiBase().replace(/\/$/, "")}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!resp.ok) {
        const t = await resp.text();
        throw new Error(t || `HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as { access_token: string };
      localStorage.setItem(TOKEN_KEY, data.access_token);
      window.location.href = "/admin";
    } catch (e) {
      setError(e instanceof Error ? e.message : "未知错误");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#0b1020" }}>
      <div style={{ width: 420, padding: 20, borderRadius: 14, background: "white" }}>
        <div style={{ fontSize: 18, fontWeight: 800 }}>{title}</div>
        <div style={{ marginTop: 6, fontSize: 12, color: "#666" }}>
          token 将保存在 localStorage（开发态）。
        </div>

        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 12, color: "#666" }}>邮箱</div>
          <input
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            style={{ width: "100%", padding: 10, borderRadius: 10, border: "1px solid #ddd" }}
            placeholder="admin@example.com"
          />
        </div>
        <div style={{ marginTop: 10 }}>
          <div style={{ fontSize: 12, color: "#666" }}>密码</div>
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            type="password"
            style={{ width: "100%", padding: 10, borderRadius: 10, border: "1px solid #ddd" }}
            placeholder="至少6位"
          />
        </div>

        {error ? (
          <div style={{ marginTop: 10, fontSize: 12, color: "#b00020", whiteSpace: "pre-wrap" }}>{error}</div>
        ) : null}

        <button
          onClick={submit}
          disabled={busy}
          style={{
            marginTop: 14,
            width: "100%",
            padding: 12,
            borderRadius: 12,
            border: "1px solid #111",
            background: busy ? "#999" : "#111",
            color: "white",
            fontWeight: 700,
          }}
        >
          {busy ? "处理中..." : mode === "login" ? "登录" : "注册"}
        </button>

        <div style={{ marginTop: 10, display: "flex", justifyContent: "space-between", fontSize: 12 }}>
          <button
            onClick={() => setMode(mode === "login" ? "register" : "login")}
            style={{ border: "none", background: "transparent", color: "#2b6cb0", cursor: "pointer" }}
          >
            {mode === "login" ? "去注册" : "去登录"}
          </button>
          <a href="/" style={{ color: "#2b6cb0", textDecoration: "none" }}>
            返回首页
          </a>
        </div>
      </div>
    </div>
  );
}

