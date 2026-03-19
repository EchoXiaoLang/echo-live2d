"use client";

import React from "react";

export function PageShell(props: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 18, fontWeight: 950, letterSpacing: 0.2 }}>{props.title}</div>
          {props.subtitle ? <div style={{ fontSize: 12, opacity: 0.78, marginTop: 2 }}>{props.subtitle}</div> : null}
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>{props.right}</div>
      </div>
      <div style={{ marginTop: 14 }}>{props.children}</div>
    </div>
  );
}

export function Card(props: { title?: string; desc?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div
      style={{
        padding: 14,
        borderRadius: 16,
        background: "rgba(255,255,255,0.06)",
        border: "1px solid rgba(255,255,255,0.10)",
        boxShadow: "0 14px 50px rgba(0,0,0,0.25)",
      }}
    >
      {props.title ? (
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
          <div>
            <div style={{ fontWeight: 950 }}>{props.title}</div>
            {props.desc ? <div style={{ marginTop: 4, fontSize: 12, opacity: 0.78 }}>{props.desc}</div> : null}
          </div>
          {props.right}
        </div>
      ) : null}
      <div style={{ marginTop: props.title ? 12 : 0 }}>{props.children}</div>
    </div>
  );
}

export function QuickLink(props: { href: string; title: string; desc: string }) {
  return (
    <a
      href={props.href}
      style={{
        padding: 12,
        borderRadius: 14,
        border: "1px solid rgba(255,255,255,0.12)",
        background: "rgba(0,0,0,0.16)",
        textDecoration: "none",
        color: "white",
      }}
    >
      <div style={{ fontWeight: 900, fontSize: 13 }}>{props.title}</div>
      <div style={{ fontSize: 12, opacity: 0.78, marginTop: 4 }}>{props.desc}</div>
    </a>
  );
}

export function ErrorBanner(props: { text?: string }) {
  if (!props.text) return null;
  return (
    <div
      style={{
        marginTop: 12,
        padding: 12,
        borderRadius: 14,
        border: "1px solid rgba(255,180,171,0.35)",
        background: "rgba(120,35,35,0.25)",
        color: "#ffb4ab",
        whiteSpace: "pre-wrap",
        fontSize: 12,
      }}
    >
      {props.text}
    </div>
  );
}

export function Field(props: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      {/* 固定标题区高度：避免有/无 hint 导致输入框上下错位 */}
      <div style={{ lineHeight: 1.2, minHeight: 34 }}>
        <div style={{ fontSize: 12, opacity: 0.85, minHeight: 14 }}>{props.label}</div>
        <div style={{ marginTop: 2, fontSize: 12, opacity: 0.6, minHeight: 14, visibility: props.hint ? "visible" : "hidden" }}>
          {props.hint || "—"}
        </div>
      </div>
      <div style={{ marginTop: 8 }}>{props.children}</div>
    </div>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      style={{
        width: "100%",
        boxSizing: "border-box",
        padding: 10,
        borderRadius: 12,
        border: "1px solid rgba(255,255,255,0.14)",
        background: "rgba(0,0,0,0.22)",
        color: "white",
        outline: "none",
        ...(props.style || {}),
      }}
    />
  );
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      style={{
        width: "100%",
        boxSizing: "border-box",
        padding: 10,
        borderRadius: 12,
        border: "1px solid rgba(255,255,255,0.14)",
        background: "rgba(0,0,0,0.22)",
        color: "white",
        outline: "none",
        ...(props.style || {}),
      }}
    />
  );
}

export function Toggle(props: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      <span style={{ fontSize: 12, opacity: 0.85 }}>{props.label || (props.checked ? "enabled" : "disabled")}</span>
    </label>
  );
}

export function Button(props: { kind?: "primary" | "ghost" | "danger"; onClick?: () => void; children: React.ReactNode; disabled?: boolean }) {
  const kind = props.kind || "ghost";
  const bg =
    kind === "primary"
      ? "linear-gradient(135deg, rgba(158,202,255,0.25), rgba(82,140,255,0.16))"
      : kind === "danger"
        ? "rgba(120,35,35,0.25)"
        : "rgba(0,0,0,0.20)";
  const border =
    kind === "primary" ? "1px solid rgba(158,202,255,0.35)" : kind === "danger" ? "1px solid rgba(255,180,171,0.35)" : "1px solid rgba(255,255,255,0.14)";
  return (
    <button
      onClick={props.onClick}
      disabled={props.disabled}
      style={{
        height: 36,
        padding: "0 12px",
        minWidth: 88,
        lineHeight: "36px",
        borderRadius: 12,
        border,
        background: bg,
        color: "white",
        cursor: props.disabled ? "not-allowed" : "pointer",
        opacity: props.disabled ? 0.6 : 1,
        fontSize: 12,
        fontWeight: 900,
        letterSpacing: 0.2,
      }}
    >
      {props.children}
    </button>
  );
}

export function ActionRow(props: { children: React.ReactNode; align?: "left" | "right"; wrap?: boolean }) {
  const align = props.align || "right";
  return (
    <div
      style={{
        display: "flex",
        gap: 10,
        flexWrap: props.wrap === false ? "nowrap" : "wrap",
        justifyContent: align === "right" ? "flex-end" : "flex-start",
        alignItems: "center",
      }}
    >
      {props.children}
    </div>
  );
}

export function MiniBadge(props: { text: string }) {
  return (
    <span
      style={{
        fontSize: 11,
        padding: "4px 8px",
        borderRadius: 999,
        border: "1px solid rgba(255,255,255,0.12)",
        background: "rgba(0,0,0,0.16)",
        opacity: 0.9,
      }}
    >
      {props.text}
    </span>
  );
}

