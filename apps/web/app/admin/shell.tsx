"use client";

import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";

function apiBase(): string {
  return process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8000";
}

const TOKEN_KEY = "shuziren_access_token";

type Me = { id: string; email: string };

type NavItem = { href: string; label: string; group: "overview" | "config" | "ops" };

const NAV: NavItem[] = [
  { href: "/admin", label: "概览", group: "overview" },
  { href: "/admin/audit", label: "审计日志", group: "ops" },
  { href: "/admin/providers", label: "Agent", group: "config" },
  { href: "/admin/asr-providers", label: "ASR", group: "config" },
  { href: "/admin/tts-providers", label: "TTS", group: "config" },
  { href: "/admin/roles", label: "Roles", group: "config" },
  { href: "/admin/avatars", label: "Avatars", group: "config" },
  { href: "/admin/kb", label: "KB", group: "config" },
  { href: "/admin/kb-bindings", label: "KB Bindings", group: "config" },
];

export function AdminShell(props: { children: ReactNode }) {
  const pathname = usePathname();
  const token = typeof window !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null;
  const [me, setMe] = useState<Me | null>(null);
  const [meError, setMeError] = useState<string>("");
  const isLoginPage = pathname === "/admin/login";

  const groups = useMemo(() => {
    const g: Record<string, NavItem[]> = { overview: [], config: [], ops: [] };
    for (const it of NAV) g[it.group].push(it);
    return g as Record<NavItem["group"], NavItem[]>;
  }, []);

  useEffect(() => {
    async function loadMe() {
      setMeError("");
      if (isLoginPage) return;
      if (!token) {
        window.location.href = "/admin/login";
        return;
      }
      try {
        const headers = { authorization: `Bearer ${token}` };
        const meResp = await fetch(`${apiBase().replace(/\/$/, "")}/me`, { headers });
        if (!meResp.ok) throw new Error(await meResp.text());
        setMe((await meResp.json()) as Me);
      } catch (e) {
        setMeError(e instanceof Error ? e.message : "未知错误");
      }
    }
    loadMe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, isLoginPage]);

  useEffect(() => {
    // 已登录用户不应停留在登录页
    if (!isLoginPage) return;
    if (token) window.location.href = "/admin";
  }, [isLoginPage, token]);

  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    window.location.href = "/admin/login";
  }

  if (isLoginPage) {
    // 登录页：不套后台壳子（避免重定向/布局干扰）
    return <div style={{ minHeight: "100vh" }}>{props.children}</div>;
  }

  return (
    <div style={{ minHeight: "100vh", color: "white", background: "radial-gradient(1400px 600px at 30% 0%, #17224a, #0b1020)" }}>
      <div style={{ maxWidth: 1240, margin: "0 auto", padding: 18 }}>
        <div style={{ display: "grid", gridTemplateColumns: "260px 1fr", gap: 14, alignItems: "start" }}>
          <aside
            style={{
              position: "sticky",
              top: 18,
              borderRadius: 18,
              border: "1px solid rgba(255,255,255,0.10)",
              background: "rgba(11,16,32,0.55)",
              backdropFilter: "blur(10px)",
              padding: 14,
              boxShadow: "0 14px 50px rgba(0,0,0,0.25)",
            }}
          >
            <div style={{ fontSize: 14, fontWeight: 950, letterSpacing: 0.2 }}>shuziren Admin</div>
            <div style={{ marginTop: 6, fontSize: 12, opacity: 0.72, lineHeight: 1.5 }}>
              配置链路与排障入口。
              <div style={{ marginTop: 4 }}>
                <a href="/" style={{ color: "#cfe2ff", textDecoration: "none" }}>
                  打开用户端 →
                </a>
              </div>
            </div>

            <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid rgba(255,255,255,0.10)" }}>
              <div style={{ fontSize: 12, opacity: 0.78 }}>当前账号</div>
              <div style={{ marginTop: 6, fontSize: 12, opacity: 0.92 }}>{me?.email || "-"}</div>
              {meError ? <div style={{ marginTop: 6, fontSize: 12, color: "#ffb4ab", whiteSpace: "pre-wrap" }}>{meError}</div> : null}
              <button
                onClick={logout}
                style={{
                  marginTop: 10,
                  width: "100%",
                  padding: "9px 10px",
                  borderRadius: 12,
                  border: "1px solid rgba(255,255,255,0.14)",
                  background: "rgba(0,0,0,0.20)",
                  color: "white",
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 900,
                }}
              >
                退出登录
              </button>
            </div>

            <NavGroup title="概览" items={groups.overview} pathname={pathname} />
            <NavGroup title="配置" items={groups.config} pathname={pathname} />
            <NavGroup title="运维" items={groups.ops} pathname={pathname} />
          </aside>

          <main style={{ minWidth: 0 }}>
            <div
              style={{
                borderRadius: 18,
                border: "1px solid rgba(255,255,255,0.10)",
                background: "rgba(255,255,255,0.04)",
                boxShadow: "0 14px 50px rgba(0,0,0,0.20)",
                padding: 16,
                minHeight: "calc(100vh - 36px)",
              }}
            >
              {props.children}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}

function NavGroup(props: { title: string; items: NavItem[]; pathname: string }) {
  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ fontSize: 11, opacity: 0.65, letterSpacing: 0.6, textTransform: "uppercase" }}>{props.title}</div>
      <div style={{ marginTop: 8, display: "grid", gap: 8 }}>
        {props.items.map((it) => {
          const active = props.pathname === it.href;
          return (
            <a
              key={it.href}
              href={it.href}
              style={{
                textDecoration: "none",
                color: active ? "white" : "rgba(255,255,255,0.86)",
                padding: "10px 10px",
                borderRadius: 14,
                border: active ? "1px solid rgba(158,202,255,0.35)" : "1px solid rgba(255,255,255,0.10)",
                background: active ? "linear-gradient(135deg, rgba(158,202,255,0.22), rgba(82,140,255,0.12))" : "rgba(0,0,0,0.12)",
                fontSize: 12,
                fontWeight: active ? 950 : 700,
              }}
            >
              {it.label}
            </a>
          );
        })}
      </div>
    </div>
  );
}

