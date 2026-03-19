from __future__ import annotations

import os
import subprocess
from dataclasses import dataclass

import boto3
from dotenv import load_dotenv
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import SessionLocal
from app.models import User
from app.security import hash_password


load_dotenv(override=False)

@dataclass(frozen=True)
class Settings:
    s3_endpoint: str
    s3_access_key: str
    s3_secret_key: str
    s3_bucket: str


def _settings() -> Settings:
    return Settings(
        s3_endpoint=os.environ["S3_ENDPOINT"],
        s3_access_key=os.environ["S3_ACCESS_KEY"],
        s3_secret_key=os.environ["S3_SECRET_KEY"],
        s3_bucket=os.environ.get("S3_BUCKET", "shuziren"),
    )


def ensure_bucket() -> None:
    s = _settings()
    client = boto3.client(
        "s3",
        endpoint_url=s.s3_endpoint,
        aws_access_key_id=s.s3_access_key,
        aws_secret_access_key=s.s3_secret_key,
        region_name="us-east-1",
    )
    buckets = client.list_buckets().get("Buckets", [])
    if any(b.get("Name") == s.s3_bucket for b in buckets):
        return
    client.create_bucket(Bucket=s.s3_bucket)


def run_alembic_upgrade() -> None:
    env = os.environ.copy()
    # alembic.ini 里使用 %(DATABASE_URL)s 占位，这里直接依赖 env DATABASE_URL
    subprocess.check_call(["alembic", "-c", "alembic.ini", "upgrade", "head"], env=env)


def seed_admin() -> None:
    email = os.environ.get("INIT_ADMIN_EMAIL", "admin@example.com").strip().lower()
    password = os.environ.get("INIT_ADMIN_PASSWORD", "admin123456")
    if not email or not password:
        return

    db: Session = SessionLocal()
    try:
        existing = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
        if existing:
            # 确保管理员标记
            if not existing.is_admin:
                existing.is_admin = True
                db.commit()
            return
        user = User(email=email, password_hash=hash_password(password), status="active", is_admin=True)
        db.add(user)
        db.commit()
    finally:
        db.close()


def seed_defaults() -> None:
    # 最小默认数据：1个 agent provider、1个 role、1个 avatar（URL 占位）
    db: Session = SessionLocal()
    try:
        # agent_providers
        from app.models import AgentProviderConfig, Avatar, Role  # local import avoid circular
        from app.models import ASRProviderConfig, TTSProviderConfig

        existing_provider = db.execute(select(AgentProviderConfig).limit(1)).scalar_one_or_none()
        if not existing_provider:
            provider = AgentProviderConfig(type="stub", name="Stub Agent", base_url=None, auth_json=None, config_json=None, enabled=True)
            db.add(provider)
            db.commit()
            db.refresh(provider)
            provider_id = provider.id
        else:
            provider_id = existing_provider.id

        existing_asr = db.execute(select(ASRProviderConfig).limit(1)).scalar_one_or_none()
        if not existing_asr:
            asr = ASRProviderConfig(type="stub", name="Stub ASR", base_url=None, auth_json=None, config_json=None, enabled=True)
            db.add(asr)
            db.commit()
            db.refresh(asr)
            asr_id = asr.id
        else:
            asr_id = existing_asr.id

        existing_tts = db.execute(select(TTSProviderConfig).limit(1)).scalar_one_or_none()
        if not existing_tts:
            tts = TTSProviderConfig(type="stub", name="Stub TTS", base_url=None, auth_json=None, config_json=None, enabled=True)
            db.add(tts)
            db.commit()
            db.refresh(tts)
            tts_id = tts.id
        else:
            tts_id = existing_tts.id

        # role
        existing_role = db.execute(select(Role).limit(1)).scalar_one_or_none()
        if not existing_role:
            db.add(
                Role(
                    name="默认角色",
                    system_prompt="你是一个友好且简洁的数字人助手。",
                    default_agent_provider_id=provider_id,
                    default_asr_provider_id=asr_id,
                    default_tts_provider_id=tts_id,
                )
            )
            db.commit()

        # avatar
        existing_avatar = db.execute(select(Avatar).limit(1)).scalar_one_or_none()
        # 默认形象：优先使用本项目 web/public 内置的 Hiyori（避免依赖外网 CDN 波动）
        default_model_url = "/live2d/Hiyori/Hiyori.model3.json"
        default_cover_url = "/live2d/Hiyori/Hiyori.2048/texture_00.png"
        default_mapping_url = "/mappings/hiyori.json"
        default_license = "CubismWebSamples"

        if not existing_avatar:
            db.add(
                Avatar(
                    name="默认形象",
                    model_url=default_model_url,
                    cover_url=default_cover_url,
                    mapping_url=default_mapping_url,
                    license=default_license,
                )
            )
            db.commit()
        else:
            # 若历史数据还是外网 URL 或缺字段，则自动纠正为本地默认值（确保开箱可用）
            old = (existing_avatar.model_url or "").strip()
            should_fix = (not old) or ("CubismWebSamples" in old) or ("Hiyori.model3.json" in old)
            if should_fix:
                existing_avatar.name = existing_avatar.name or "默认形象"
                existing_avatar.model_url = default_model_url
                if not existing_avatar.cover_url:
                    existing_avatar.cover_url = default_cover_url
                if not existing_avatar.mapping_url:
                    existing_avatar.mapping_url = default_mapping_url
                if not existing_avatar.license:
                    existing_avatar.license = default_license
                db.commit()
    finally:
        db.close()


def main() -> None:
    ensure_bucket()
    run_alembic_upgrade()
    seed_admin()
    seed_defaults()
    print("migrate: ok")


if __name__ == "__main__":
    main()

