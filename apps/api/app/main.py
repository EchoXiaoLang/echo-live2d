from __future__ import annotations

import asyncio
import base64
import json
import os
import sys
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile, WebSocket, WebSocketDisconnect, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.orm import Session

# 本地运行时：确保 monorepo 的 packages/ 在 import path 中（用于 protocol 包）
_repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
_packages_dir = os.path.join(_repo_root, "packages")
if _packages_dir not in sys.path:
    sys.path.insert(0, _packages_dir)

from protocol.ws_v1 import WsErrorCode, WsState

from app.agent.base import AgentRequest
from app.agent.openai_compat import OpenAICompatAgentProvider
from app.agent.sse import ThirdPartySseAgentProvider
from app.agent.stub import StubAgentProvider
from app.asr.http_json import HttpJsonASRProvider, HttpJsonAsrConfig
from app.asr.stub import StubASRProvider
from app.auth import get_current_user, require_admin
from app.crypto import decrypt_text, encrypt_text
from app.db import get_db
from app.kb.http_json import HttpJsonKBProvider
from app.limits import acquire_turn_lock, rate_limit, release_turn_lock
from app.models import ASRProviderConfig, AgentProviderConfig, AuditLog, Avatar, Conversation, Message, Role, TTSProviderConfig, Turn, User
from app.models import KBBinding, KBConnection
from app.security import create_access_token, decode_token, hash_password, verify_password
from app.tts.http_json import HttpJsonTTSProvider, HttpJsonTtsConfig
from app.tts.edge_tts import EdgeTTSProvider, EdgeTtsConfig
from app.tts.gtts_provider import GttsTTSProvider, GttsConfig
from app.tts.stub import StubTTSProvider


load_dotenv(override=False)

APP_ENV = os.getenv("APP_ENV", "dev")
JWT_SECRET = os.getenv("JWT_SECRET", "dev-secret-change-me")


app = FastAPI(title="shuziren-api", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if APP_ENV == "dev" else [],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/healthz")
def healthz() -> dict[str, str]:
    return {"status": "ok"}


class CreateConversationResp(BaseModel):
    conversation_id: str


@app.post("/conversations", response_model=CreateConversationResp)
def create_conversation(
    req: Request,
    db: Session = Depends(get_db),
) -> CreateConversationResp:
    # 允许匿名创建会话；如带 Bearer token，则绑定 user_id，支持多用户隔离
    user: User | None = None
    try:
        user = get_current_user(req, db)  # type: ignore[arg-type]
    except HTTPException:
        user = None

    # 默认绑定：若 DB 有 role/avatar，则写入 role_uuid/avatar_uuid（用于按角色加载 provider）
    role = db.execute(select(Role).order_by(Role.created_at.asc()).limit(1)).scalar_one_or_none()
    avatar = db.execute(select(Avatar).order_by(Avatar.created_at.asc()).limit(1)).scalar_one_or_none()
    conv = Conversation(
        user_id=(user.id if user else None),
        role_id="demo",
        avatar_id="demo",
        role_uuid=(role.id if role else None),
        avatar_uuid=(avatar.id if avatar else None),
        status="active",
    )
    db.add(conv)
    db.commit()
    db.refresh(conv)
    return CreateConversationResp(conversation_id=str(conv.id))


class AuthRegisterReq(BaseModel):
    email: str
    password: str


class AuthLoginReq(BaseModel):
    email: str
    password: str


class AuthTokenResp(BaseModel):
    access_token: str
    token_type: str = "bearer"


@app.post("/auth/register", response_model=AuthTokenResp)
def auth_register(body: AuthRegisterReq, db: Session = Depends(get_db)) -> AuthTokenResp:
    email = body.email.strip().lower()
    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="invalid email")
    if not body.password or len(body.password) < 6:
        raise HTTPException(status_code=400, detail="password too short")

    exists = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if exists:
        raise HTTPException(status_code=409, detail="email already registered")

    user = User(email=email, password_hash=hash_password(body.password), status="active")
    db.add(user)
    db.commit()
    db.refresh(user)

    token = create_access_token(user_id=user.id, email=user.email, ttl_sec=3600)
    return AuthTokenResp(access_token=token)


@app.post("/auth/login", response_model=AuthTokenResp)
def auth_login(body: AuthLoginReq, db: Session = Depends(get_db)) -> AuthTokenResp:
    email = body.email.strip().lower()
    user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if not user or user.status != "active":
        raise HTTPException(status_code=401, detail="invalid credentials")
    if not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="invalid credentials")

    token = create_access_token(user_id=user.id, email=user.email, ttl_sec=3600)
    return AuthTokenResp(access_token=token)


class MeResp(BaseModel):
    id: str
    email: str


@app.get("/me", response_model=MeResp)
def me(user: User = Depends(get_current_user)) -> MeResp:
    return MeResp(id=str(user.id), email=user.email)


class ConversationItem(BaseModel):
    conversation_id: str
    created_at: str
    role_id: str
    avatar_id: str


@app.get("/conversations", response_model=list[ConversationItem])
def list_conversations(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> list[ConversationItem]:
    rows = (
        db.execute(select(Conversation).where(Conversation.user_id == user.id).order_by(Conversation.created_at.desc()))
        .scalars()
        .all()
    )
    return [
        ConversationItem(
            conversation_id=str(r.id),
            created_at=r.created_at.isoformat(),
            role_id=r.role_id,
            avatar_id=r.avatar_id,
        )
        for r in rows
    ]


class AuditItem(BaseModel):
    id: str
    created_at: str
    event_type: str
    conversation_id: str | None
    payload_json: str | None


@app.get("/admin/audit", response_model=list[AuditItem])
def admin_audit(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> list[AuditItem]:
    user = require_admin(user)  # type: ignore[call-arg]
    rows = db.execute(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(200)).scalars().all()
    return [
        AuditItem(
            id=str(r.id),
            created_at=r.created_at.isoformat(),
            event_type=r.event_type,
            conversation_id=(str(r.conversation_id) if r.conversation_id else None),
            payload_json=r.payload_json,
        )
        for r in rows
    ]


class AgentProviderItem(BaseModel):
    id: str
    type: str
    name: str
    base_url: str | None
    enabled: bool
    config_json: str | None


class AgentProviderUpsertReq(BaseModel):
    type: str
    name: str
    base_url: str | None = None
    enabled: bool = True
    config_json: str | None = None
    auth_json: str | None = None


class AgentProviderTestReq(BaseModel):
    type: str
    base_url: str | None = None
    config_json: str | None = None
    auth_json: str | None = None


class AgentProviderTestResp(BaseModel):
    ok: bool
    ms: int
    detail: str | None = None
    sample: str | None = None


@app.get("/admin/agent-providers", response_model=list[AgentProviderItem])
def admin_list_agent_providers(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> list[AgentProviderItem]:
    user = require_admin(user)  # type: ignore[call-arg]
    rows = db.execute(select(AgentProviderConfig).order_by(AgentProviderConfig.created_at.desc())).scalars().all()
    return [
        AgentProviderItem(
            id=str(r.id),
            type=r.type,
            name=r.name,
            base_url=r.base_url,
            enabled=r.enabled,
            config_json=r.config_json,
        )
        for r in rows
    ]


@app.post("/admin/agent-providers", response_model=AgentProviderItem)
def admin_create_agent_provider(
    body: AgentProviderUpsertReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> AgentProviderItem:
    user = require_admin(user)  # type: ignore[call-arg]
    row = AgentProviderConfig(
        type=body.type.strip(),
        name=body.name.strip(),
        base_url=body.base_url,
        enabled=body.enabled,
        config_json=body.config_json,
        auth_json=encrypt_text(body.auth_json),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return AgentProviderItem(id=str(row.id), type=row.type, name=row.name, base_url=row.base_url, enabled=row.enabled, config_json=row.config_json)


@app.put("/admin/agent-providers/{provider_id}", response_model=AgentProviderItem)
def admin_update_agent_provider(
    provider_id: str, body: AgentProviderUpsertReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> AgentProviderItem:
    user = require_admin(user)  # type: ignore[call-arg]
    row = db.get(AgentProviderConfig, uuid.UUID(provider_id))
    if not row:
        raise HTTPException(status_code=404, detail="not found")
    row.type = body.type.strip()
    row.name = body.name.strip()
    row.base_url = body.base_url
    row.enabled = body.enabled
    row.config_json = body.config_json
    # auth_json：允许留空表示“不修改”
    if body.auth_json is not None:
        row.auth_json = encrypt_text(body.auth_json)
    db.commit()
    db.refresh(row)
    return AgentProviderItem(id=str(row.id), type=row.type, name=row.name, base_url=row.base_url, enabled=row.enabled, config_json=row.config_json)


@app.delete("/admin/agent-providers/{provider_id}")
def admin_delete_agent_provider(provider_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict[str, str]:
    user = require_admin(user)  # type: ignore[call-arg]
    row = db.get(AgentProviderConfig, uuid.UUID(provider_id))
    if not row:
        raise HTTPException(status_code=404, detail="not found")
    db.delete(row)
    db.commit()
    return {"status": "ok"}


@app.post("/admin/agent-providers/test", response_model=AgentProviderTestResp)
async def admin_test_agent_provider(body: AgentProviderTestReq, user: User = Depends(get_current_user)) -> AgentProviderTestResp:
    user = require_admin(user)  # type: ignore[call-arg]
    t0 = time.time()
    typ = (body.type or "").strip().lower()
    if typ != "openai_compat":
        return AgentProviderTestResp(ok=False, ms=int((time.time() - t0) * 1000), detail="仅支持 openai_compat 测试（豆包/火山方舟）")

    base_url = (body.base_url or "").strip().rstrip("/")
    if not base_url:
        return AgentProviderTestResp(ok=False, ms=int((time.time() - t0) * 1000), detail="base_url 不能为空")

    api_key = None
    if body.auth_json:
        try:
            auth = json.loads(body.auth_json)
            api_key = auth.get("api_key")
        except Exception:
            api_key = None

    path = "/chat/completions"
    timeout_sec = 20.0
    model = ""
    if body.config_json:
        try:
            cfg = json.loads(body.config_json)
            path = str(cfg.get("path") or path)
            timeout_sec = float(cfg.get("timeout_sec") or timeout_sec)
            model = str(cfg.get("model") or "").strip()
        except Exception:
            pass
    if not model:
        return AgentProviderTestResp(ok=False, ms=int((time.time() - t0) * 1000), detail="config_json 需要包含 model")

    url = f"{base_url}{path}"
    headers: dict[str, str] = {"content-type": "application/json", "accept": "application/json"}
    if api_key:
        headers["authorization"] = f"Bearer {api_key}"
    payload: dict[str, Any] = {
        "model": model,
        "messages": [{"role": "user", "content": "ping"}],
        "stream": False,
        "max_tokens": 16,
        "temperature": 0,
    }

    try:
        async with httpx.AsyncClient(timeout=timeout_sec) as client:
            resp = await client.post(url, headers=headers, json=payload)
            text = resp.text
            if resp.status_code >= 400:
                return AgentProviderTestResp(
                    ok=False,
                    ms=int((time.time() - t0) * 1000),
                    detail=f"HTTP {resp.status_code}: {text[:600]}",
                )
            try:
                data = resp.json()
                sample = ""
                try:
                    sample = (data.get("choices") or [{}])[0].get("message", {}).get("content") or ""
                except Exception:
                    sample = ""
                return AgentProviderTestResp(ok=True, ms=int((time.time() - t0) * 1000), detail="ok", sample=sample[:200] if sample else None)
            except Exception:
                return AgentProviderTestResp(ok=True, ms=int((time.time() - t0) * 1000), detail="ok（非 JSON 响应）", sample=text[:200])
    except Exception as e:
        return AgentProviderTestResp(ok=False, ms=int((time.time() - t0) * 1000), detail=str(e))


class RoleItem(BaseModel):
    id: str
    name: str
    system_prompt: str
    default_agent_provider_id: str | None
    default_asr_provider_id: str | None = None
    default_tts_provider_id: str | None = None


class RoleUpsertReq(BaseModel):
    name: str
    system_prompt: str = ""
    default_agent_provider_id: str | None = None
    default_asr_provider_id: str | None = None
    default_tts_provider_id: str | None = None


@app.get("/admin/roles", response_model=list[RoleItem])
def admin_list_roles(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> list[RoleItem]:
    user = require_admin(user)  # type: ignore[call-arg]
    rows = db.execute(select(Role).order_by(Role.created_at.desc())).scalars().all()
    return [
        RoleItem(
            id=str(r.id),
            name=r.name,
            system_prompt=r.system_prompt,
            default_agent_provider_id=(str(r.default_agent_provider_id) if r.default_agent_provider_id else None),
            default_asr_provider_id=(str(r.default_asr_provider_id) if r.default_asr_provider_id else None),
            default_tts_provider_id=(str(r.default_tts_provider_id) if r.default_tts_provider_id else None),
        )
        for r in rows
    ]


@app.post("/admin/roles", response_model=RoleItem)
def admin_create_role(body: RoleUpsertReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> RoleItem:
    user = require_admin(user)  # type: ignore[call-arg]
    dap = uuid.UUID(body.default_agent_provider_id) if body.default_agent_provider_id else None
    dasr = uuid.UUID(body.default_asr_provider_id) if body.default_asr_provider_id else None
    dtts = uuid.UUID(body.default_tts_provider_id) if body.default_tts_provider_id else None
    row = Role(
        name=body.name.strip(),
        system_prompt=body.system_prompt,
        default_agent_provider_id=dap,
        default_asr_provider_id=dasr,
        default_tts_provider_id=dtts,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return RoleItem(
        id=str(row.id),
        name=row.name,
        system_prompt=row.system_prompt,
        default_agent_provider_id=(str(row.default_agent_provider_id) if row.default_agent_provider_id else None),
        default_asr_provider_id=(str(row.default_asr_provider_id) if row.default_asr_provider_id else None),
        default_tts_provider_id=(str(row.default_tts_provider_id) if row.default_tts_provider_id else None),
    )


@app.put("/admin/roles/{role_id}", response_model=RoleItem)
def admin_update_role(role_id: str, body: RoleUpsertReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> RoleItem:
    user = require_admin(user)  # type: ignore[call-arg]
    row = db.get(Role, uuid.UUID(role_id))
    if not row:
        raise HTTPException(status_code=404, detail="not found")
    row.name = body.name.strip()
    row.system_prompt = body.system_prompt
    row.default_agent_provider_id = uuid.UUID(body.default_agent_provider_id) if body.default_agent_provider_id else None
    row.default_asr_provider_id = uuid.UUID(body.default_asr_provider_id) if body.default_asr_provider_id else None
    row.default_tts_provider_id = uuid.UUID(body.default_tts_provider_id) if body.default_tts_provider_id else None
    db.commit()
    db.refresh(row)
    return RoleItem(
        id=str(row.id),
        name=row.name,
        system_prompt=row.system_prompt,
        default_agent_provider_id=(str(row.default_agent_provider_id) if row.default_agent_provider_id else None),
        default_asr_provider_id=(str(row.default_asr_provider_id) if row.default_asr_provider_id else None),
        default_tts_provider_id=(str(row.default_tts_provider_id) if row.default_tts_provider_id else None),
    )


class AsrProviderItem(BaseModel):
    id: str
    type: str
    name: str
    base_url: str | None
    enabled: bool
    config_json: str | None


class AsrProviderUpsertReq(BaseModel):
    type: str
    name: str
    base_url: str | None = None
    enabled: bool = True
    config_json: str | None = None
    auth_json: str | None = None


class AsrProviderTestReq(BaseModel):
    type: str
    base_url: str | None = None
    config_json: str | None = None
    auth_json: str | None = None


class AsrProviderTestResp(BaseModel):
    ok: bool
    ms: int
    detail: str | None = None
    sample: str | None = None


@app.get("/admin/asr-providers", response_model=list[AsrProviderItem])
def admin_list_asr_providers(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> list[AsrProviderItem]:
    user = require_admin(user)  # type: ignore[call-arg]
    rows = db.execute(select(ASRProviderConfig).order_by(ASRProviderConfig.created_at.desc())).scalars().all()
    return [
        AsrProviderItem(id=str(r.id), type=r.type, name=r.name, base_url=r.base_url, enabled=r.enabled, config_json=r.config_json)
        for r in rows
    ]


@app.post("/admin/asr-providers", response_model=AsrProviderItem)
def admin_create_asr_provider(
    body: AsrProviderUpsertReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> AsrProviderItem:
    user = require_admin(user)  # type: ignore[call-arg]
    row = ASRProviderConfig(
        type=body.type.strip(),
        name=body.name.strip(),
        base_url=body.base_url,
        enabled=body.enabled,
        config_json=body.config_json,
        auth_json=encrypt_text(body.auth_json),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return AsrProviderItem(id=str(row.id), type=row.type, name=row.name, base_url=row.base_url, enabled=row.enabled, config_json=row.config_json)


@app.put("/admin/asr-providers/{provider_id}", response_model=AsrProviderItem)
def admin_update_asr_provider(
    provider_id: str, body: AsrProviderUpsertReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> AsrProviderItem:
    user = require_admin(user)  # type: ignore[call-arg]
    row = db.get(ASRProviderConfig, uuid.UUID(provider_id))
    if not row:
        raise HTTPException(status_code=404, detail="not found")
    row.type = body.type.strip()
    row.name = body.name.strip()
    row.base_url = body.base_url
    row.enabled = body.enabled
    row.config_json = body.config_json
    if body.auth_json is not None:
        row.auth_json = encrypt_text(body.auth_json)
    db.commit()
    db.refresh(row)
    return AsrProviderItem(id=str(row.id), type=row.type, name=row.name, base_url=row.base_url, enabled=row.enabled, config_json=row.config_json)


@app.delete("/admin/asr-providers/{provider_id}")
def admin_delete_asr_provider(provider_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict[str, str]:
    user = require_admin(user)  # type: ignore[call-arg]
    row = db.get(ASRProviderConfig, uuid.UUID(provider_id))
    if not row:
        raise HTTPException(status_code=404, detail="not found")
    db.delete(row)
    db.commit()
    return {"status": "ok"}


@app.post("/admin/asr-providers/test", response_model=AsrProviderTestResp)
async def admin_test_asr_provider(body: AsrProviderTestReq, user: User = Depends(get_current_user)) -> AsrProviderTestResp:
    user = require_admin(user)  # type: ignore[call-arg]
    t0 = time.time()
    typ = (body.type or "").strip().lower()
    if typ == "stub":
        return AsrProviderTestResp(ok=True, ms=int((time.time() - t0) * 1000), detail="stub ok")
    if typ != "http_json":
        return AsrProviderTestResp(ok=False, ms=int((time.time() - t0) * 1000), detail="仅支持 stub/http_json 测试")

    base_url = (body.base_url or "").strip().rstrip("/")
    if not base_url:
        return AsrProviderTestResp(ok=False, ms=int((time.time() - t0) * 1000), detail="base_url 不能为空")

    api_key = None
    if body.auth_json:
        try:
            auth = json.loads(body.auth_json)
            api_key = auth.get("api_key")
        except Exception:
            api_key = None

    partial_path = "/asr/partial"
    final_path = "/asr/final"
    timeout_sec = 20.0
    if body.config_json:
        try:
            cfg = json.loads(body.config_json)
            partial_path = str(cfg.get("partial_path") or partial_path)
            final_path = str(cfg.get("final_path") or final_path)
            timeout_sec = float(cfg.get("timeout_sec") or timeout_sec)
        except Exception:
            pass

    # 最小探测：向 final_path 发一个很小的音频 payload（服务端可自行容错）
    url = f"{base_url}{final_path}"
    headers: dict[str, str] = {"content-type": "application/json", "accept": "application/json"}
    if api_key:
        headers["authorization"] = f"Bearer {api_key}"
    audio = b"\x00"
    payload: dict[str, Any] = {
        "mime": "audio/webm",
        "audio_b64": base64.b64encode(audio).decode("ascii"),
        "bytes_len": len(audio),
        "probe": True,
    }

    try:
        async with httpx.AsyncClient(timeout=timeout_sec) as client:
            resp = await client.post(url, headers=headers, json=payload)
            text = resp.text
            if resp.status_code >= 400:
                return AsrProviderTestResp(
                    ok=False,
                    ms=int((time.time() - t0) * 1000),
                    detail=f"HTTP {resp.status_code}: {text[:600]}",
                )
            try:
                data = resp.json()
                sample = str(data.get("text") or "").strip()
                return AsrProviderTestResp(ok=True, ms=int((time.time() - t0) * 1000), detail="ok", sample=sample[:200] if sample else None)
            except Exception:
                return AsrProviderTestResp(ok=True, ms=int((time.time() - t0) * 1000), detail="ok（非 JSON 响应）", sample=text[:200])
    except Exception as e:
        return AsrProviderTestResp(ok=False, ms=int((time.time() - t0) * 1000), detail=str(e))


class TtsProviderItem(BaseModel):
    id: str
    type: str
    name: str
    base_url: str | None
    enabled: bool
    config_json: str | None


class TtsProviderUpsertReq(BaseModel):
    type: str
    name: str
    base_url: str | None = None
    enabled: bool = True
    config_json: str | None = None
    auth_json: str | None = None


@app.get("/admin/tts-providers", response_model=list[TtsProviderItem])
def admin_list_tts_providers(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> list[TtsProviderItem]:
    user = require_admin(user)  # type: ignore[call-arg]
    rows = db.execute(select(TTSProviderConfig).order_by(TTSProviderConfig.created_at.desc())).scalars().all()
    return [
        TtsProviderItem(id=str(r.id), type=r.type, name=r.name, base_url=r.base_url, enabled=r.enabled, config_json=r.config_json)
        for r in rows
    ]


@app.post("/admin/tts-providers", response_model=TtsProviderItem)
def admin_create_tts_provider(
    body: TtsProviderUpsertReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> TtsProviderItem:
    user = require_admin(user)  # type: ignore[call-arg]
    row = TTSProviderConfig(
        type=body.type.strip(),
        name=body.name.strip(),
        base_url=body.base_url,
        enabled=body.enabled,
        config_json=body.config_json,
        auth_json=encrypt_text(body.auth_json),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return TtsProviderItem(id=str(row.id), type=row.type, name=row.name, base_url=row.base_url, enabled=row.enabled, config_json=row.config_json)


@app.put("/admin/tts-providers/{provider_id}", response_model=TtsProviderItem)
def admin_update_tts_provider(
    provider_id: str, body: TtsProviderUpsertReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> TtsProviderItem:
    user = require_admin(user)  # type: ignore[call-arg]
    row = db.get(TTSProviderConfig, uuid.UUID(provider_id))
    if not row:
        raise HTTPException(status_code=404, detail="not found")
    row.type = body.type.strip()
    row.name = body.name.strip()
    row.base_url = body.base_url
    row.enabled = body.enabled
    row.config_json = body.config_json
    if body.auth_json is not None:
        row.auth_json = encrypt_text(body.auth_json)
    db.commit()
    db.refresh(row)
    return TtsProviderItem(id=str(row.id), type=row.type, name=row.name, base_url=row.base_url, enabled=row.enabled, config_json=row.config_json)


@app.delete("/admin/tts-providers/{provider_id}")
def admin_delete_tts_provider(provider_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict[str, str]:
    user = require_admin(user)  # type: ignore[call-arg]
    pid = uuid.UUID(provider_id)
    row = db.get(TTSProviderConfig, pid)
    if not row:
        raise HTTPException(status_code=404, detail="not found")

    # 安全删除：先解绑所有引用该 provider 的 Role，避免外键约束失败
    try:
        db.execute(update(Role).where(Role.default_tts_provider_id == pid).values(default_tts_provider_id=None))
    except Exception:
        pass

    db.delete(row)
    db.commit()
    return {"status": "ok"}


@app.delete("/admin/roles/{role_id}")
def admin_delete_role(role_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict[str, str]:
    user = require_admin(user)  # type: ignore[call-arg]
    row = db.get(Role, uuid.UUID(role_id))
    if not row:
        raise HTTPException(status_code=404, detail="not found")
    db.delete(row)
    db.commit()
    return {"status": "ok"}


class AvatarItem(BaseModel):
    id: str
    name: str
    model_url: str
    cover_url: str | None
    mapping_url: str | None


class AvatarUpsertReq(BaseModel):
    name: str
    model_url: str
    cover_url: str | None = None
    mapping_url: str | None = None
    license: str | None = None


class AvatarLive2DImportUrlReq(BaseModel):
    name: str
    model3_url: str = Field(..., description="model3.json 的 URL（Cubism 3/4）")
    cover_url: str | None = None
    mapping_url: str | None = None
    license: str | None = None


@app.get("/admin/avatars", response_model=list[AvatarItem])
def admin_list_avatars(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> list[AvatarItem]:
    user = require_admin(user)  # type: ignore[call-arg]
    rows = db.execute(select(Avatar).order_by(Avatar.created_at.desc())).scalars().all()
    return [
        AvatarItem(id=str(r.id), name=r.name, model_url=r.model_url, cover_url=r.cover_url, mapping_url=r.mapping_url)
        for r in rows
    ]


@app.post("/admin/avatars", response_model=AvatarItem)
def admin_create_avatar(body: AvatarUpsertReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> AvatarItem:
    user = require_admin(user)  # type: ignore[call-arg]
    row = Avatar(
        name=body.name.strip(),
        model_url=body.model_url.strip(),
        cover_url=body.cover_url,
        mapping_url=body.mapping_url,
        license=body.license,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return AvatarItem(id=str(row.id), name=row.name, model_url=row.model_url, cover_url=row.cover_url, mapping_url=row.mapping_url)


@app.post("/admin/avatars/live2d/import-by-url", response_model=AvatarItem)
async def admin_import_avatar_live2d_by_url(
    body: AvatarLive2DImportUrlReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> AvatarItem:
    """
    管理端导入 Live2D（Cubism 3/4）：
    - 输入 model3.json URL
    - 后端下载整套资源并上传到 MinIO（S3）
    - 创建 Avatar 记录并返回
    """
    user = require_admin(user)  # type: ignore[call-arg]
    avatar_id = uuid.uuid4()
    prefix = f"live2d/{avatar_id}"
    try:
        from app.live2d_import import import_live2d_from_url

        out = await import_live2d_from_url(model3_url=body.model3_url.strip(), s3_prefix=prefix)
        model_url = out["model_url"]
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"import failed: {e}")

    row = Avatar(
        id=avatar_id,
        name=body.name.strip(),
        model_url=model_url,
        cover_url=body.cover_url,
        mapping_url=body.mapping_url,
        license=body.license,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return AvatarItem(id=str(row.id), name=row.name, model_url=row.model_url, cover_url=row.cover_url, mapping_url=row.mapping_url)


@app.post("/admin/avatars/live2d/import-zip", response_model=AvatarItem)
async def admin_import_avatar_live2d_zip(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    name: str = Form(...),
    file: UploadFile = File(...),
    model3_filename: str | None = Form(None),
    cover_url: str | None = Form(None),
    mapping_url: str | None = Form(None),
    license: str | None = Form(None),
) -> AvatarItem:
    """
    管理端导入 Live2D（ZIP 上传）：
    - 上传一个 zip（包含 *.model3.json 及其引用文件）
    - 后端校验引用文件完整性并上传到 MinIO
    - 创建 Avatar 记录并返回
    """
    user = require_admin(user)  # type: ignore[call-arg]
    if not file.filename or not file.filename.lower().endswith(".zip"):
        raise HTTPException(status_code=400, detail="file must be .zip")
    avatar_id = uuid.uuid4()
    prefix = f"live2d/{avatar_id}"
    try:
        from app.live2d_import import import_live2d_from_zip

        raw = await file.read()
        out = await import_live2d_from_zip(zip_bytes=raw, s3_prefix=prefix, model3_filename=model3_filename)
        model_url = out["model_url"]
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"import failed: {e}")

    row = Avatar(
        id=avatar_id,
        name=name.strip(),
        model_url=model_url,
        cover_url=cover_url,
        mapping_url=mapping_url,
        license=license,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return AvatarItem(id=str(row.id), name=row.name, model_url=row.model_url, cover_url=row.cover_url, mapping_url=row.mapping_url)


@app.get("/public/roles", response_model=list[RoleItem])
def public_list_roles(db: Session = Depends(get_db)) -> list[RoleItem]:
    rows = db.execute(select(Role).order_by(Role.created_at.desc())).scalars().all()
    return [
        RoleItem(
            id=str(r.id),
            name=r.name,
            system_prompt=r.system_prompt,
            default_agent_provider_id=(str(r.default_agent_provider_id) if r.default_agent_provider_id else None),
        )
        for r in rows
    ]


@app.get("/public/avatars", response_model=list[AvatarItem])
def public_list_avatars(db: Session = Depends(get_db)) -> list[AvatarItem]:
    rows = db.execute(select(Avatar).order_by(Avatar.created_at.desc())).scalars().all()
    return [
        AvatarItem(id=str(r.id), name=r.name, model_url=r.model_url, cover_url=r.cover_url, mapping_url=r.mapping_url)
        for r in rows
    ]


@app.put("/admin/avatars/{avatar_id}", response_model=AvatarItem)
def admin_update_avatar(
    avatar_id: str, body: AvatarUpsertReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> AvatarItem:
    user = require_admin(user)  # type: ignore[call-arg]
    row = db.get(Avatar, uuid.UUID(avatar_id))
    if not row:
        raise HTTPException(status_code=404, detail="not found")
    row.name = body.name.strip()
    row.model_url = body.model_url.strip()
    row.cover_url = body.cover_url
    row.mapping_url = body.mapping_url
    row.license = body.license
    db.commit()
    db.refresh(row)
    return AvatarItem(id=str(row.id), name=row.name, model_url=row.model_url, cover_url=row.cover_url, mapping_url=row.mapping_url)


@app.delete("/admin/avatars/{avatar_id}")
def admin_delete_avatar(avatar_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict[str, str]:
    user = require_admin(user)  # type: ignore[call-arg]
    aid = uuid.UUID(avatar_id)
    row = db.get(Avatar, aid)
    if not row:
        raise HTTPException(status_code=404, detail="not found")

    # 安全删除：先解绑所有引用该 avatar 的会话/回合，避免外键约束失败
    try:
        db.execute(update(Conversation).where(Conversation.avatar_uuid == aid).values(avatar_uuid=None))
    except Exception:
        pass
    try:
        db.execute(update(Turn).where(Turn.avatar_uuid == aid).values(avatar_uuid=None))
    except Exception:
        pass

    db.delete(row)
    db.commit()
    return {"status": "ok"}


class KBConnectionItem(BaseModel):
    id: str
    type: str
    name: str
    base_url: str | None
    enabled: bool
    config_json: str | None


class KBConnectionUpsertReq(BaseModel):
    type: str
    name: str
    base_url: str | None = None
    enabled: bool = True
    config_json: str | None = None
    auth_json: str | None = None


@app.get("/admin/kb-connections", response_model=list[KBConnectionItem])
def admin_list_kb_connections(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> list[KBConnectionItem]:
    user = require_admin(user)  # type: ignore[call-arg]
    rows = db.execute(select(KBConnection).order_by(KBConnection.created_at.desc())).scalars().all()
    return [
        KBConnectionItem(
            id=str(r.id),
            type=r.type,
            name=r.name,
            base_url=r.base_url,
            enabled=r.enabled,
            config_json=r.config_json,
        )
        for r in rows
    ]


@app.post("/admin/kb-connections", response_model=KBConnectionItem)
def admin_create_kb_connection(
    body: KBConnectionUpsertReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> KBConnectionItem:
    user = require_admin(user)  # type: ignore[call-arg]
    row = KBConnection(
        type=body.type.strip(),
        name=body.name.strip(),
        base_url=body.base_url,
        enabled=body.enabled,
        config_json=body.config_json,
        auth_json=encrypt_text(body.auth_json),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return KBConnectionItem(id=str(row.id), type=row.type, name=row.name, base_url=row.base_url, enabled=row.enabled, config_json=row.config_json)


@app.put("/admin/kb-connections/{kb_id}", response_model=KBConnectionItem)
def admin_update_kb_connection(
    kb_id: str, body: KBConnectionUpsertReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> KBConnectionItem:
    user = require_admin(user)  # type: ignore[call-arg]
    row = db.get(KBConnection, uuid.UUID(kb_id))
    if not row:
        raise HTTPException(status_code=404, detail="not found")
    row.type = body.type.strip()
    row.name = body.name.strip()
    row.base_url = body.base_url
    row.enabled = body.enabled
    row.config_json = body.config_json
    if body.auth_json is not None:
        row.auth_json = encrypt_text(body.auth_json)
    db.commit()
    db.refresh(row)
    return KBConnectionItem(id=str(row.id), type=row.type, name=row.name, base_url=row.base_url, enabled=row.enabled, config_json=row.config_json)


@app.delete("/admin/kb-connections/{kb_id}")
def admin_delete_kb_connection(kb_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict[str, str]:
    user = require_admin(user)  # type: ignore[call-arg]
    row = db.get(KBConnection, uuid.UUID(kb_id))
    if not row:
        raise HTTPException(status_code=404, detail="not found")
    db.delete(row)
    db.commit()
    return {"status": "ok"}


class KBBindingItem(BaseModel):
    id: str
    role_id: str
    kb_connection_id: str
    filter_json: str | None


class KBBindingUpsertReq(BaseModel):
    role_id: str
    kb_connection_id: str
    filter_json: str | None = None


@app.get("/admin/kb-bindings", response_model=list[KBBindingItem])
def admin_list_kb_bindings(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> list[KBBindingItem]:
    user = require_admin(user)  # type: ignore[call-arg]
    rows = db.execute(select(KBBinding).order_by(KBBinding.created_at.desc())).scalars().all()
    return [
        KBBindingItem(
            id=str(r.id),
            role_id=str(r.role_id),
            kb_connection_id=str(r.kb_connection_id),
            filter_json=r.filter_json,
        )
        for r in rows
    ]


@app.post("/admin/kb-bindings", response_model=KBBindingItem)
def admin_create_kb_binding(
    body: KBBindingUpsertReq, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> KBBindingItem:
    user = require_admin(user)  # type: ignore[call-arg]
    row = KBBinding(
        role_id=uuid.UUID(body.role_id),
        kb_connection_id=uuid.UUID(body.kb_connection_id),
        filter_json=body.filter_json,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return KBBindingItem(id=str(row.id), role_id=str(row.role_id), kb_connection_id=str(row.kb_connection_id), filter_json=row.filter_json)


@app.delete("/admin/kb-bindings/{binding_id}")
def admin_delete_kb_binding(
    binding_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> dict[str, str]:
    user = require_admin(user)  # type: ignore[call-arg]
    row = db.get(KBBinding, uuid.UUID(binding_id))
    if not row:
        raise HTTPException(status_code=404, detail="not found")
    db.delete(row)
    db.commit()
    return {"status": "ok"}


class WsEnvelope(BaseModel):
    type: str
    conversation_id: str | None = None
    turn_id: str | None = None
    seq: int | None = None
    payload: dict[str, Any] = Field(default_factory=dict)


class SessionStartPayload(BaseModel):
    role_uuid: str | None = None
    avatar_uuid: str | None = None


def _as_state(x: WsState) -> str:
    return x


def _as_error_code(x: WsErrorCode) -> str:
    return x


def _now_ms() -> int:
    return int(time.time() * 1000)


def _ws_bearer_token(ws: WebSocket) -> str | None:
    h = ws.headers.get("authorization") or ws.headers.get("Authorization")
    if not h:
        return None
    parts = h.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1].strip() or None


def _ws_user(db: Session, ws: WebSocket) -> User | None:
    token = _ws_bearer_token(ws)
    if not token:
        return None
    try:
        claims = decode_token(token)
        user_id = uuid.UUID(claims.sub)
    except Exception:
        return None
    user = db.get(User, user_id)
    if not user or user.status != "active":
        return None
    return user


@dataclass
class TurnContext:
    conversation_id: str
    turn_id: str
    seq_out: int = 0

    def next_seq(self) -> int:
        self.seq_out += 1
        return self.seq_out


async def ws_send(ws: WebSocket, env: WsEnvelope) -> None:
    await ws.send_text(env.model_dump_json())


async def stream_fake_agent(text: str):
    # 兼容旧逻辑占位（保留，后续会删除）
    for token in (text.strip() or "你好").split():
        yield token + " "
        await asyncio.sleep(0.05)


def _agent_provider_from_db(db: Session, *, role_uuid: uuid.UUID | None) -> StubAgentProvider | ThirdPartySseAgentProvider:
    """
    智能体 provider 选择顺序：
    1) 若 role 绑定了 default_agent_provider_id，则用该 provider 配置
    2) 否则回退到 env（AGENT_PROVIDER=...）
    """
    if role_uuid:
        role = db.get(Role, role_uuid)
        if role and role.default_agent_provider_id:
            p = db.get(AgentProviderConfig, role.default_agent_provider_id)
            if p and p.enabled:
                if p.type == "third_party_sse":
                    api_key = None
                    path = None
                    timeout_sec = None
                    if p.auth_json:
                        try:
                            auth_plain = decrypt_text(p.auth_json) or "{}"
                            auth = json.loads(auth_plain)
                            api_key = auth.get("api_key")
                        except Exception:
                            pass
                    if p.config_json:
                        try:
                            cfg = json.loads(p.config_json)
                            path = cfg.get("path")
                            timeout_sec = cfg.get("timeout_sec")
                        except Exception:
                            pass
                    return ThirdPartySseAgentProvider(base_url=p.base_url, path=path, api_key=api_key, timeout_sec=timeout_sec)
                if p.type == "openai_compat":
                    api_key = None
                    path = None
                    timeout_sec = None
                    model = None
                    if p.auth_json:
                        try:
                            auth_plain = decrypt_text(p.auth_json) or "{}"
                            auth = json.loads(auth_plain)
                            api_key = auth.get("api_key")
                        except Exception:
                            pass
                    if p.config_json:
                        try:
                            cfg = json.loads(p.config_json)
                            path = cfg.get("path")
                            timeout_sec = cfg.get("timeout_sec")
                            model = cfg.get("model")
                        except Exception:
                            pass
                    return OpenAICompatAgentProvider(
                        base_url=(p.base_url or "").rstrip("/"),
                        path=path or "/chat/completions",
                        api_key=api_key,
                        model=str(model or "").strip(),
                        timeout_sec=float(timeout_sec) if timeout_sec else 60.0,
                    )
                return StubAgentProvider()

    mode = os.environ.get("AGENT_PROVIDER", "stub").strip().lower()
    if mode == "third_party_sse":
        return ThirdPartySseAgentProvider()
    if mode == "openai_compat":
        # env 方式（可选）：便于快速试用
        return OpenAICompatAgentProvider(
            base_url=os.environ.get("OPENAI_COMPAT_BASE_URL", "").strip(),
            api_key=os.environ.get("OPENAI_COMPAT_API_KEY") or None,
            model=os.environ.get("OPENAI_COMPAT_MODEL", "").strip(),
            path=os.environ.get("OPENAI_COMPAT_PATH", "/chat/completions"),
            timeout_sec=float(os.environ.get("OPENAI_COMPAT_TIMEOUT_SEC", "60")),
        )
    return StubAgentProvider()


def _agent_provider_type_from_db(db: Session, *, role_uuid: uuid.UUID | None) -> str:
    if role_uuid:
        role = db.get(Role, role_uuid)
        if role and role.default_agent_provider_id:
            p = db.get(AgentProviderConfig, role.default_agent_provider_id)
            if p:
                return p.type
    return os.environ.get("AGENT_PROVIDER", "stub").strip().lower() or "stub"


def _asr_provider_from_db(db: Session, *, role_uuid: uuid.UUID | None):
    """
    ASR provider 选择顺序：
    1) 若 role 绑定了 default_asr_provider_id，则用该 provider 配置（enabled 才生效）
    2) 否则回退到 env（ASR_PROVIDER=...）
    """
    if role_uuid:
        role = db.get(Role, role_uuid)
        if role and role.default_asr_provider_id:
            p = db.get(ASRProviderConfig, role.default_asr_provider_id)
            if p and p.enabled:
                if p.type == "http_json":
                    api_key = None
                    partial_path = None
                    final_path = None
                    timeout_sec = None
                    if p.auth_json:
                        try:
                            auth_plain = decrypt_text(p.auth_json) or "{}"
                            auth = json.loads(auth_plain)
                            api_key = auth.get("api_key")
                        except Exception:
                            pass
                    if p.config_json:
                        try:
                            cfg = json.loads(p.config_json)
                            partial_path = cfg.get("partial_path")
                            final_path = cfg.get("final_path")
                            timeout_sec = cfg.get("timeout_sec")
                        except Exception:
                            pass
                    return HttpJsonASRProvider(
                        HttpJsonAsrConfig(
                            base_url=p.base_url or "",
                            partial_path=partial_path or "/asr/partial",
                            final_path=final_path or "/asr/final",
                            api_key=api_key,
                            timeout_sec=float(timeout_sec) if timeout_sec else 30.0,
                        )
                    )
                return StubASRProvider()

    mode = os.environ.get("ASR_PROVIDER", "stub").strip().lower()
    if mode == "http_json":
        return HttpJsonASRProvider(
            HttpJsonAsrConfig(
                base_url=os.environ.get("ASR_HTTP_BASE_URL", ""),
                partial_path=os.environ.get("ASR_HTTP_PARTIAL_PATH", "/asr/partial"),
                final_path=os.environ.get("ASR_HTTP_FINAL_PATH", "/asr/final"),
                api_key=os.environ.get("ASR_HTTP_API_KEY") or None,
                timeout_sec=float(os.environ.get("ASR_HTTP_TIMEOUT_SEC", "30")),
            )
        )
    return StubASRProvider()


def _asr_provider_type_from_db(db: Session, *, role_uuid: uuid.UUID | None) -> str:
    if role_uuid:
        role = db.get(Role, role_uuid)
        if role and role.default_asr_provider_id:
            p = db.get(ASRProviderConfig, role.default_asr_provider_id)
            if p:
                return p.type
    return os.environ.get("ASR_PROVIDER", "stub").strip().lower() or "stub"


def _tts_provider_from_db(db: Session, *, role_uuid: uuid.UUID | None):
    """
    TTS provider 选择顺序：
    1) 若 role 绑定了 default_tts_provider_id，则用该 provider 配置（enabled 才生效）
    2) 否则回退到 env（TTS_PROVIDER=...）
    """
    if role_uuid:
        role = db.get(Role, role_uuid)
        if role and role.default_tts_provider_id:
            p = db.get(TTSProviderConfig, role.default_tts_provider_id)
            if p and p.enabled:
                if p.type == "http_json":
                    api_key = None
                    path = None
                    timeout_sec = None
                    sample_rate = None
                    if p.auth_json:
                        try:
                            auth_plain = decrypt_text(p.auth_json) or "{}"
                            auth = json.loads(auth_plain)
                            api_key = auth.get("api_key")
                        except Exception:
                            pass
                    if p.config_json:
                        try:
                            cfg = json.loads(p.config_json)
                            path = cfg.get("path")
                            timeout_sec = cfg.get("timeout_sec")
                            sample_rate = cfg.get("sample_rate")
                        except Exception:
                            pass
                    return HttpJsonTTSProvider(
                        HttpJsonTtsConfig(
                            base_url=p.base_url or "",
                            path=path or "/tts",
                            api_key=api_key,
                            timeout_sec=float(timeout_sec) if timeout_sec else 60.0,
                            sample_rate=int(sample_rate) if sample_rate else 16000,
                        )
                    )
                if p.type == "edge_tts":
                    voice = None
                    rate = None
                    pitch = None
                    timeout_sec = None
                    sample_rate = None
                    output_format = None
                    if p.config_json:
                        try:
                            cfg = json.loads(p.config_json)
                            voice = cfg.get("voice")
                            rate = cfg.get("rate")
                            pitch = cfg.get("pitch")
                            timeout_sec = cfg.get("timeout_sec")
                            sample_rate = cfg.get("sample_rate")
                            output_format = cfg.get("output_format")
                        except Exception:
                            pass
                    return EdgeTTSProvider(
                        EdgeTtsConfig(
                            voice=str(voice or "zh-CN-XiaoxiaoNeural"),
                            rate=str(rate or "+0%"),
                            pitch=str(pitch or "+0Hz"),
                            timeout_sec=float(timeout_sec) if timeout_sec else 60.0,
                            sample_rate=int(sample_rate) if sample_rate else 16000,
                            output_format=str(output_format or "riff-16khz-16bit-mono-pcm"),
                        )
                    )
                if p.type == "gtts":
                    lang = None
                    tld = None
                    slow = None
                    timeout_sec = None
                    sample_rate = None
                    chunk_ms = None
                    if p.config_json:
                        try:
                            cfg = json.loads(p.config_json)
                            lang = cfg.get("lang")
                            tld = cfg.get("tld")
                            slow = cfg.get("slow")
                            timeout_sec = cfg.get("timeout_sec")
                            sample_rate = cfg.get("sample_rate")
                            chunk_ms = cfg.get("chunk_ms")
                        except Exception:
                            pass
                    return GttsTTSProvider(
                        GttsConfig(
                            lang=str(lang or "zh-CN"),
                            tld=str(tld or "com"),
                            slow=bool(slow) if slow is not None else False,
                            timeout_sec=float(timeout_sec) if timeout_sec else 60.0,
                            sample_rate=int(sample_rate) if sample_rate else 16000,
                            chunk_ms=int(chunk_ms) if chunk_ms else 120,
                        )
                    )
                return StubTTSProvider()

    mode = os.environ.get("TTS_PROVIDER", "stub").strip().lower()
    if mode == "http_json":
        return HttpJsonTTSProvider(
            HttpJsonTtsConfig(
                base_url=os.environ.get("TTS_HTTP_BASE_URL", ""),
                path=os.environ.get("TTS_HTTP_PATH", "/tts"),
                api_key=os.environ.get("TTS_HTTP_API_KEY") or None,
                timeout_sec=float(os.environ.get("TTS_HTTP_TIMEOUT_SEC", "60")),
                sample_rate=int(os.environ.get("TTS_HTTP_SAMPLE_RATE", "16000")),
            )
        )
    if mode == "edge_tts":
        return EdgeTTSProvider(EdgeTtsConfig())
    if mode == "gtts":
        return GttsTTSProvider(GttsConfig())
    return StubTTSProvider()


def _tts_provider_type_from_db(db: Session, *, role_uuid: uuid.UUID | None) -> str:
    if role_uuid:
        role = db.get(Role, role_uuid)
        if role and role.default_tts_provider_id:
            p = db.get(TTSProviderConfig, role.default_tts_provider_id)
            if p:
                return p.type
    return os.environ.get("TTS_PROVIDER", "stub").strip().lower() or "stub"


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket) -> None:
    await ws.accept()

    # WebSocket 会话归属校验（D-01）：
    # - 匿名 WS：只能访问匿名会话（user_id is NULL）
    # - 带 token WS：只能访问自己的会话（user_id == self）
    raw_conversation_id = ws.query_params.get("conversation_id") or ""
    conversation_id: str = raw_conversation_id
    turn: TurnContext | None = None
    agent = None
    asr = StubASRProvider()
    tts = StubTTSProvider()
    interrupt_flag = False
    ws_user_id: uuid.UUID | None = None
    conv_role_uuid: uuid.UUID | None = None
    audio_buf = bytearray()
    audio_mime: str = "audio/webm"
    last_asr_final_text: str | None = None

    db = next(get_db())
    try:
        user = _ws_user(db, ws)
        ws_user_id = user.id if user else None

        if raw_conversation_id:
            try:
                conv_id = uuid.UUID(raw_conversation_id)
            except Exception:
                await ws_send(
                    ws,
                    WsEnvelope(
                        type="error",
                        conversation_id=None,
                        turn_id=None,
                        seq=0,
                        payload={"code": _as_error_code("BAD_REQUEST"), "message": "invalid conversation_id"},
                    ),
                )
                await ws.close(code=status.WS_1008_POLICY_VIOLATION)
                return

            conv = db.get(Conversation, conv_id)
            if not conv:
                await ws_send(
                    ws,
                    WsEnvelope(
                        type="error",
                        conversation_id=raw_conversation_id,
                        turn_id=None,
                        seq=0,
                        payload={"code": _as_error_code("BAD_REQUEST"), "message": "conversation not found"},
                    ),
                )
                await ws.close(code=status.WS_1008_POLICY_VIOLATION)
                return

            if conv.user_id is None:
                pass
            else:
                if not user:
                    await ws_send(
                        ws,
                        WsEnvelope(
                            type="error",
                            conversation_id=raw_conversation_id,
                            turn_id=None,
                            seq=0,
                            payload={"code": _as_error_code("UNAUTHORIZED"), "message": "auth required"},
                        ),
                    )
                    await ws.close(code=status.WS_1008_POLICY_VIOLATION)
                    return
                if conv.user_id != user.id:
                    await ws_send(
                        ws,
                        WsEnvelope(
                            type="error",
                            conversation_id=raw_conversation_id,
                            turn_id=None,
                            seq=0,
                            payload={"code": _as_error_code("UNAUTHORIZED"), "message": "forbidden"},
                        ),
                    )
                    await ws.close(code=status.WS_1008_POLICY_VIOLATION)
                    return

            conversation_id = str(conv.id)
            conv_role_uuid = conv.role_uuid
        else:
            conv = Conversation(
                user_id=(user.id if user else None),
                role_id="demo",
                avatar_id="demo",
                status="active",
            )
            db.add(conv)
            db.commit()
            db.refresh(conv)
            conversation_id = str(conv.id)
            conv_role_uuid = conv.role_uuid

        # 审计：ws_connect
        db.add(
            AuditLog(
                user_id=(user.id if user else None),
                conversation_id=uuid.UUID(conversation_id),
                event_type="ws_connect",
                payload_json=json.dumps({"has_token": bool(_ws_bearer_token(ws))}),
            )
        )
        db.commit()
    finally:
        db.close()

    # 根据 role 选择 agent provider（DB 驱动，回退 env）
    db = next(get_db())
    try:
        agent = _agent_provider_from_db(db, role_uuid=conv_role_uuid)
        asr = _asr_provider_from_db(db, role_uuid=conv_role_uuid)
        tts = _tts_provider_from_db(db, role_uuid=conv_role_uuid)
    finally:
        db.close()

    await ws_send(
        ws,
        WsEnvelope(
            type="state",
            conversation_id=conversation_id,
            turn_id=None,
            seq=0,
            payload={"state": _as_state("idle"), "t_ms": _now_ms()},
        ),
    )

    try:
        while True:
            raw = await ws.receive_text()
            msg = WsEnvelope.model_validate_json(raw)

            if msg.type == "client.ping":
                await ws_send(
                    ws,
                    WsEnvelope(
                        type="server.pong",
                        conversation_id=conversation_id,
                        turn_id=msg.turn_id,
                        seq=(turn.next_seq() if turn else 0),
                        payload={"t_ms": _now_ms()},
                    ),
                )
                continue

            if msg.type == "session.start":
                # 允许前端在 session.start 指定 role/avatar（DB UUID），用于动态切换 provider 与形象
                try:
                    payload = SessionStartPayload.model_validate(msg.payload or {})
                except Exception:
                    payload = SessionStartPayload()

                if payload.role_uuid or payload.avatar_uuid:
                    db = next(get_db())
                    try:
                        conv = db.get(Conversation, uuid.UUID(conversation_id))
                        if conv:
                            if payload.role_uuid:
                                try:
                                    conv.role_uuid = uuid.UUID(payload.role_uuid)
                                except Exception:
                                    await ws_send(
                                        ws,
                                        WsEnvelope(
                                            type="error",
                                            conversation_id=conversation_id,
                                            turn_id=None,
                                            seq=(turn.next_seq() if turn else 1),
                                            payload={
                                                "code": _as_error_code("BAD_REQUEST"),
                                                "message": "invalid role_uuid",
                                            },
                                        ),
                                    )
                                    continue
                            if payload.avatar_uuid:
                                try:
                                    conv.avatar_uuid = uuid.UUID(payload.avatar_uuid)
                                except Exception:
                                    await ws_send(
                                        ws,
                                        WsEnvelope(
                                            type="error",
                                            conversation_id=conversation_id,
                                            turn_id=None,
                                            seq=(turn.next_seq() if turn else 1),
                                            payload={
                                                "code": _as_error_code("BAD_REQUEST"),
                                                "message": "invalid avatar_uuid",
                                            },
                                        ),
                                    )
                                    continue
                            db.commit()
                            conv_role_uuid = conv.role_uuid
                    finally:
                        db.close()

                    # 更新 agent provider（按新 role）
                    db = next(get_db())
                    try:
                        agent = _agent_provider_from_db(db, role_uuid=conv_role_uuid)
                        asr = _asr_provider_from_db(db, role_uuid=conv_role_uuid)
                        tts = _tts_provider_from_db(db, role_uuid=conv_role_uuid)
                    finally:
                        db.close()

                # session.ack：把当前绑定状态回传给前端
                db = next(get_db())
                try:
                    kb_count = 0
                    if conv_role_uuid:
                        kb_count = len(
                            db.execute(select(KBBinding).where(KBBinding.role_id == conv_role_uuid)).scalars().all()
                        )
                    provider_type = _agent_provider_type_from_db(db, role_uuid=conv_role_uuid)
                    asr_provider_type = _asr_provider_type_from_db(db, role_uuid=conv_role_uuid)
                    tts_provider_type = _tts_provider_type_from_db(db, role_uuid=conv_role_uuid)
                    conv = db.get(Conversation, uuid.UUID(conversation_id))
                    role_uuid_actual = str(conv.role_uuid) if conv and conv.role_uuid else None
                    avatar_uuid_actual = str(conv.avatar_uuid) if conv and conv.avatar_uuid else None
                finally:
                    db.close()

                await ws_send(
                    ws,
                    WsEnvelope(
                        type="session.ack",
                        conversation_id=conversation_id,
                        turn_id=None,
                        seq=(turn.next_seq() if turn else 1),
                        payload={
                            "role_uuid": role_uuid_actual,
                            "avatar_uuid": avatar_uuid_actual,
                            "agent_provider_type": provider_type,
                            "asr_provider_type": asr_provider_type,
                            "tts_provider_type": tts_provider_type,
                            "kb_bindings": kb_count,
                        },
                    ),
                )

                await ws_send(
                    ws,
                    WsEnvelope(
                        type="state",
                        conversation_id=conversation_id,
                        turn_id=None,
                        seq=1,
                        payload={"state": _as_state("listening"), "t_ms": _now_ms()},
                    ),
                )
                continue

            if msg.type == "interrupt":
                # 占位：后续应取消 Agent/TTS 任务并清理 turn 状态
                interrupt_flag = True
                await ws_send(
                    ws,
                    WsEnvelope(
                        type="state",
                        conversation_id=conversation_id,
                        turn_id=msg.turn_id,
                        seq=(turn.next_seq() if turn else 0),
                        payload={"state": _as_state("listening"), "t_ms": _now_ms()},
                    ),
                )
                continue

            if msg.type == "audio.append":
                # 阶段 B 占位：接收音频 chunk（base64），后续接入 ASRProvider.stream()。
                payload = msg.payload or {}
                b64 = payload.get("b64")
                mime = payload.get("mime")
                if not isinstance(b64, str) or not isinstance(mime, str):
                    await ws_send(
                        ws,
                        WsEnvelope(
                            type="error",
                            conversation_id=conversation_id,
                            turn_id=msg.turn_id,
                            seq=(turn.next_seq() if turn else 0),
                            payload={"code": _as_error_code("BAD_REQUEST"), "message": "invalid audio.append payload"},
                        ),
                    )
                    continue

                try:
                    audio_bytes = base64.b64decode(b64)
                except Exception:
                    await ws_send(
                        ws,
                        WsEnvelope(
                            type="error",
                            conversation_id=conversation_id,
                            turn_id=msg.turn_id,
                            seq=(turn.next_seq() if turn else 0),
                            payload={"code": _as_error_code("BAD_REQUEST"), "message": "audio b64 decode failed"},
                        ),
                    )
                    continue

                audio_mime = mime
                audio_buf.extend(audio_bytes)

                evt = await asr.partial(mime=mime, audio_chunk=audio_bytes)
                if evt:
                    await ws_send(
                        ws,
                        WsEnvelope(
                            type="asr.partial",
                            conversation_id=conversation_id,
                            turn_id=msg.turn_id,
                            seq=(turn.next_seq() if turn else 0),
                            payload={"text": evt.text, "stability": evt.stability, "t_ms": _now_ms()},
                        ),
                    )
                continue

            if msg.type == "audio.end":
                if not audio_buf:
                    continue
                evt = await asr.final(mime=audio_mime, audio=bytes(audio_buf))
                audio_buf.clear()
                last_asr_final_text = evt.text
                await ws_send(
                    ws,
                    WsEnvelope(
                        type="asr.final",
                        conversation_id=conversation_id,
                        turn_id=msg.turn_id,
                        seq=(turn.next_seq() if turn else 0),
                        payload={"text": evt.text, "t_ms": _now_ms()},
                    ),
                )
                # 审计：记录 ASR final（不创建 turn，仅记录事件；turn 在 text.user 时创建）
                db = next(get_db())
                try:
                    db.add(
                        AuditLog(
                            user_id=ws_user_id,
                            conversation_id=uuid.UUID(conversation_id),
                            event_type="asr_final",
                            payload_json=json.dumps({"text": evt.text[:2000]}),
                        )
                    )
                    db.commit()
                finally:
                    db.close()
                continue

            if msg.type == "text.user":
                interrupt_flag = False
                user_text = (msg.payload.get("text") or "").strip()
                turn = TurnContext(conversation_id=conversation_id, turn_id=str(uuid.uuid4()))

                # 限流与背压（D-06）
                # 1) per-conversation 并发锁
                if not acquire_turn_lock(conversation_id=conversation_id, ttl_sec=45):
                    await ws_send(
                        ws,
                        WsEnvelope(
                            type="error",
                            conversation_id=conversation_id,
                            turn_id=turn.turn_id,
                            seq=turn.next_seq(),
                            payload={
                                "code": _as_error_code("RATE_LIMITED"),
                                "message": "会话正在生成中，请稍后或打断",
                                "retriable": True,
                            },
                        ),
                    )
                    continue

                lock_acquired = True
                kb_ms: int | None = None
                kb_citations: list[dict[str, Any]] = []
                kb_context = ""

                # KB 检索（按 role_uuid 绑定）
                kb_start = time.time()
                if conv_role_uuid:
                    db = next(get_db())
                    try:
                        bindings = (
                            db.execute(select(KBBinding).where(KBBinding.role_id == conv_role_uuid).order_by(KBBinding.created_at.desc()))
                            .scalars()
                            .all()
                        )
                        for b in bindings[:3]:
                            conn = db.get(KBConnection, b.kb_connection_id)
                            if not conn or not conn.enabled:
                                continue
                            if conn.type != "http_json" or not conn.base_url:
                                continue
                            path = "/retrieve"
                            api_key = None
                            timeout_sec = 20
                            if conn.config_json:
                                try:
                                    cfg = json.loads(conn.config_json)
                                    path = cfg.get("path") or path
                                    timeout_sec = float(cfg.get("timeout_sec") or timeout_sec)
                                except Exception:
                                    pass
                            if conn.auth_json:
                                try:
                                    auth_plain = decrypt_text(conn.auth_json) or "{}"
                                    auth = json.loads(auth_plain)
                                    api_key = auth.get("api_key")
                                except Exception:
                                    pass

                            provider = HttpJsonKBProvider(base_url=conn.base_url, path=path, api_key=api_key, timeout_sec=timeout_sec)
                            passages = await provider.retrieve(query=user_text, user_id=(str(ws_user_id) if ws_user_id else None))
                            for p in passages[:5]:
                                kb_citations.append({"id": p.id, "score": p.score, "meta": p.meta})
                                kb_context += f"\n[KB:{conn.name}] {p.text}\n"
                    finally:
                        db.close()

                kb_ms = int((time.time() - kb_start) * 1000)
                if kb_context.strip():
                    kb_context = "以下是可能相关的知识库片段（仅供参考，回答需引用/遵循事实）：\n" + kb_context.strip()

                # 2) per-user 速率限流（未登录用 anonymous）
                rl_key = f"user:{ws_user_id}" if ws_user_id else "user:anonymous"
                rl = rate_limit(key=rl_key, limit=30, window_sec=60)
                if not rl.allowed:
                    release_turn_lock(conversation_id=conversation_id)
                    await ws_send(
                        ws,
                        WsEnvelope(
                            type="error",
                            conversation_id=conversation_id,
                            turn_id=turn.turn_id,
                            seq=turn.next_seq(),
                            payload={
                                "code": _as_error_code("RATE_LIMITED"),
                                "message": "请求过于频繁，请稍后再试",
                                "retriable": True,
                                "retry_after_sec": rl.retry_after_sec,
                            },
                        ),
                    )
                    continue

                # DB：创建 turn + message（user）
                db = next(get_db())
                t0 = time.time()
                agent_ms = None
                tts_ms = None
                turn_row: Turn | None = None
                try:
                    conv_id = uuid.UUID(conversation_id)
                    conv_db = db.get(Conversation, conv_id)
                    role_uuid_for_turn = conv_db.role_uuid if conv_db else None
                    avatar_uuid_for_turn = conv_db.avatar_uuid if conv_db else None

                    role_prompt = ""
                    if role_uuid_for_turn:
                        role = db.get(Role, role_uuid_for_turn)
                        role_prompt = (role.system_prompt if role else "") or ""

                    turn_row = Turn(
                        id=uuid.UUID(turn.turn_id),
                        conversation_id=conv_id,
                        turn_index=0,
                        role_uuid=role_uuid_for_turn,
                        avatar_uuid=avatar_uuid_for_turn,
                        asr_text=last_asr_final_text,
                        user_text=user_text,
                    )
                    db.add(turn_row)
                    db.add(
                        Message(
                            conversation_id=conv_id,
                            turn_id=turn_row.id,
                            speaker="user",
                            content=user_text,
                            meta_json=None,
                        )
                    )
                    db.add(
                        AuditLog(
                            user_id=ws_user_id,
                            conversation_id=conv_id,
                            event_type="turn_start",
                            payload_json=json.dumps({"turn_id": turn.turn_id, "asr_text": (last_asr_final_text or "")[:500]}),
                        )
                    )
                    db.commit()
                finally:
                    db.close()

                await ws_send(
                    ws,
                    WsEnvelope(
                        type="state",
                        conversation_id=conversation_id,
                        turn_id=turn.turn_id,
                        seq=turn.next_seq(),
                        payload={"state": _as_state("thinking"), "t_ms": _now_ms()},
                    ),
                )

                final_text = ""
                citations: list[dict[str, Any]] = []
                agent_start = time.time()
                req = AgentRequest(
                    system=role_prompt.strip(),
                    user=(user_text or "你好 我 是 数字人"),
                    kb_context=kb_context if kb_context else None,
                    citations=kb_citations,
                )

                async for evt in agent.stream(req=req, user_id=(str(ws_user_id) if ws_user_id else None)):
                    if interrupt_flag:
                        break
                    if evt.type == "token" and evt.token:
                        await ws_send(
                            ws,
                            WsEnvelope(
                                type="agent.token",
                                conversation_id=conversation_id,
                                turn_id=turn.turn_id,
                                seq=turn.next_seq(),
                                payload={"delta": evt.token.delta},
                            ),
                        )
                        continue
                    if evt.type == "final" and evt.final:
                        final_text = evt.final.text
                        provider_cits = evt.final.citations or []
                        # DEC-004：provider 优先，KB 兜底；provider 非空则与 KB 合并去重
                        if not provider_cits:
                            citations = kb_citations
                        else:
                            merged: list[dict[str, Any]] = []
                            seen: set[str] = set()
                            for c in provider_cits + kb_citations:
                                cid = str(c.get("id") or "")
                                key = cid or json.dumps(c, sort_keys=True, ensure_ascii=False)[:200]
                                if key in seen:
                                    continue
                                seen.add(key)
                                merged.append(c)
                            citations = merged
                        break
                    if evt.type == "error" and evt.error:
                        await ws_send(
                            ws,
                            WsEnvelope(
                                type="error",
                                conversation_id=conversation_id,
                                turn_id=turn.turn_id,
                                seq=turn.next_seq(),
                                payload={"code": _as_error_code("INTERNAL"), "message": evt.error.message},
                            ),
                        )
                        final_text = ""
                        citations = []
                        break

                agent_ms = int((time.time() - agent_start) * 1000)

                await ws_send(
                    ws,
                    WsEnvelope(
                        type="agent.final",
                        conversation_id=conversation_id,
                        turn_id=turn.turn_id,
                        seq=turn.next_seq(),
                        payload={"text": final_text, "citations": citations},
                    ),
                )

                # TTS 流式播报（阶段C：stub provider）
                await ws_send(
                    ws,
                    WsEnvelope(
                        type="state",
                        conversation_id=conversation_id,
                        turn_id=turn.turn_id,
                        seq=turn.next_seq(),
                        payload={"state": _as_state("speaking"), "t_ms": _now_ms()},
                    ),
                )

                tts_start = time.time()
                async for evt in tts.stream(text=final_text):
                    if interrupt_flag:
                        break
                    if evt.type == "audio_chunk" and evt.audio:
                        b64 = base64.b64encode(evt.audio.audio).decode("ascii")
                        await ws_send(
                            ws,
                            WsEnvelope(
                                type="tts.audio.chunk",
                                conversation_id=conversation_id,
                                turn_id=turn.turn_id,
                                seq=turn.next_seq(),
                                payload={
                                    "chunk_id": evt.audio.chunk_id,
                                    "format": evt.audio.format,
                                    "sample_rate": evt.audio.sample_rate,
                                    "channels": evt.audio.channels,
                                    "b64": b64,
                                    "bytes_len": len(evt.audio.audio),
                                    "t_start_ms": evt.audio.t_start_ms,
                                },
                            ),
                        )
                    if evt.type == "viseme" and evt.viseme:
                        await ws_send(
                            ws,
                            WsEnvelope(
                                type="tts.viseme",
                                conversation_id=conversation_id,
                                turn_id=turn.turn_id,
                                seq=turn.next_seq(),
                                payload={
                                    "t_ms": evt.viseme.t_ms,
                                    "viseme": evt.viseme.viseme,
                                    "weight": evt.viseme.weight,
                                },
                            ),
                        )

                tts_ms = int((time.time() - tts_start) * 1000)

                # DB：更新 turn + message（assistant）+ 审计（D-05）
                db = next(get_db())
                try:
                    conv_id = uuid.UUID(conversation_id)
                    tr = db.get(Turn, uuid.UUID(turn.turn_id))
                    if tr:
                        tr.assistant_text = final_text
                        tr.finished_at = datetime.now(timezone.utc)
                        tr.latency_json = json.dumps({"kb_ms": kb_ms, "agent_ms": agent_ms, "tts_ms": tts_ms})
                    db.add(
                        Message(
                            conversation_id=conv_id,
                            turn_id=uuid.UUID(turn.turn_id),
                            speaker="assistant",
                            content=final_text,
                            meta_json=json.dumps({"citations": citations}),
                        )
                    )
                    db.add(
                        AuditLog(
                            user_id=ws_user_id,
                            conversation_id=conv_id,
                            event_type="turn_end",
                            payload_json=json.dumps(
                                {"turn_id": turn.turn_id, "agent_ms": agent_ms, "tts_ms": tts_ms, "interrupted": interrupt_flag}
                            ),
                        )
                    )
                    db.commit()
                finally:
                    db.close()
                    release_turn_lock(conversation_id=conversation_id)

                await ws_send(
                    ws,
                    WsEnvelope(
                        type="state",
                        conversation_id=conversation_id,
                        turn_id=turn.turn_id,
                        seq=turn.next_seq(),
                        payload={"state": _as_state("listening"), "t_ms": _now_ms()},
                    ),
                )
                continue

            await ws_send(
                ws,
                WsEnvelope(
                    type="error",
                    conversation_id=conversation_id,
                    turn_id=msg.turn_id,
                    seq=(turn.next_seq() if turn else 0),
                    payload={
                        "code": _as_error_code("UNSUPPORTED_EVENT"),
                        "message": f"unsupported type: {msg.type}",
                    },
                ),
            )

    except WebSocketDisconnect:
        return
    except Exception as e:
        try:
            await ws_send(
                ws,
                WsEnvelope(
                    type="error",
                    conversation_id=conversation_id,
                    turn_id=(turn.turn_id if turn else None),
                    seq=(turn.next_seq() if turn else 0),
                    payload={"code": _as_error_code("INTERNAL"), "message": str(e)},
                ),
            )
        except Exception:
            pass

