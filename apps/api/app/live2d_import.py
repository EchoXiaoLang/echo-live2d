from __future__ import annotations

import asyncio
import json
import os
import posixpath
import tempfile
import zipfile
from dataclasses import dataclass
from typing import Any, Iterable
from urllib.parse import urljoin, urlparse


def _norm_rel(path: str) -> str:
    # Live2D settings 里用的是 POSIX 风格路径
    p = (path or "").replace("\\", "/").strip()
    p = posixpath.normpath(p)
    # 防止 ../ 越界
    if p.startswith("../") or p.startswith("..\\") or p.startswith(".."):
        raise ValueError(f"invalid relative path: {path!r}")
    if p == ".":
        raise ValueError(f"invalid relative path: {path!r}")
    return p


def list_live2d_referenced_files(settings_json: dict[str, Any]) -> list[str]:
    """
    解析 Cubism 3/4 的 model3.json，返回 settings 内引用的所有文件相对路径（不含 model3.json 本身）。
    """
    fr = settings_json.get("FileReferences") or {}
    files: list[str] = []

    def add(p: Any) -> None:
        if isinstance(p, str) and p.strip():
            files.append(_norm_rel(p))

    add(fr.get("Moc"))
    for t in fr.get("Textures") or []:
        add(t)
    add(fr.get("Physics"))
    add(fr.get("Pose"))
    add(fr.get("UserData"))
    add(fr.get("DisplayInfo"))

    expr = fr.get("Expressions")
    if isinstance(expr, list):
        for e in expr:
            if isinstance(e, dict):
                add(e.get("File"))
    elif isinstance(expr, dict):
        for _, e in expr.items():
            if isinstance(e, dict):
                add(e.get("File"))

    motions = fr.get("Motions")
    if isinstance(motions, dict):
        for _, arr in motions.items():
            if not isinstance(arr, list):
                continue
            for m in arr:
                if isinstance(m, dict):
                    add(m.get("File"))

    # 去重但保持顺序
    seen: set[str] = set()
    out: list[str] = []
    for f in files:
        if f in seen:
            continue
        seen.add(f)
        out.append(f)
    return out


def guess_content_type(key: str) -> str:
    k = key.lower()
    if k.endswith(".json"):
        return "application/json"
    if k.endswith(".png"):
        return "image/png"
    if k.endswith(".jpg") or k.endswith(".jpeg"):
        return "image/jpeg"
    if k.endswith(".moc3"):
        return "application/octet-stream"
    if k.endswith(".wav"):
        return "audio/wav"
    return "application/octet-stream"


@dataclass
class S3Config:
    endpoint: str
    access_key: str
    secret_key: str
    bucket: str
    public_base: str | None = None  # 例如 https://cdn.example.com


def load_s3_config_from_env() -> S3Config:
    endpoint = os.environ.get("S3_ENDPOINT", "").strip()
    access_key = os.environ.get("S3_ACCESS_KEY", "").strip()
    secret_key = os.environ.get("S3_SECRET_KEY", "").strip()
    bucket = os.environ.get("S3_BUCKET", "").strip() or "shuziren"
    public_base = (os.environ.get("S3_PUBLIC_BASE") or "").strip() or None
    if not endpoint or not access_key or not secret_key:
        raise RuntimeError("S3 未配置：需要 S3_ENDPOINT/S3_ACCESS_KEY/S3_SECRET_KEY")
    return S3Config(endpoint=endpoint, access_key=access_key, secret_key=secret_key, bucket=bucket, public_base=public_base)


def make_s3_client(cfg: S3Config):
    import boto3  # lazy import
    import botocore.config  # lazy import

    # MinIO/本地通常需要 path-style
    bcfg = botocore.config.Config(
        s3={"addressing_style": "path"},
        retries={"max_attempts": 5, "mode": "standard"},
    )
    return boto3.client(
        "s3",
        endpoint_url=cfg.endpoint,
        aws_access_key_id=cfg.access_key,
        aws_secret_access_key=cfg.secret_key,
        config=bcfg,
    )


def ensure_bucket(client, bucket: str) -> None:
    try:
        client.head_bucket(Bucket=bucket)
        return
    except Exception:
        pass
    client.create_bucket(Bucket=bucket)


def s3_public_url(cfg: S3Config, key: str) -> str:
    if cfg.public_base:
        return f"{cfg.public_base.rstrip('/')}/{cfg.bucket}/{key.lstrip('/')}"
    return f"{cfg.endpoint.rstrip('/')}/{cfg.bucket}/{key.lstrip('/')}"


async def _download_bytes(client: httpx.AsyncClient, url: str, *, timeout_sec: float = 30.0) -> bytes:
    r = await client.get(url, timeout=timeout_sec, follow_redirects=True)
    r.raise_for_status()
    return r.content


async def import_live2d_from_url(
    *,
    model3_url: str,
    s3_prefix: str,
    timeout_sec: float = 30.0,
    max_concurrency: int = 6,
) -> dict[str, str]:
    """
    下载 model3.json 及其引用资源，上传到 S3（MinIO），返回可公开访问的 model_url。

    返回：
    - model_url: 公开 URL（指向上传后的 model3.json）
    - settings_key: S3 key（方便调试）
    """
    cfg = load_s3_config_from_env()
    s3 = make_s3_client(cfg)
    ensure_bucket(s3, cfg.bucket)

    # 规范化 prefix
    pfx = s3_prefix.strip().strip("/")
    if not pfx:
        raise ValueError("s3_prefix 不能为空")

    parsed = urlparse(model3_url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("model3_url 必须是 http/https")

    base = model3_url.rsplit("/", 1)[0].rstrip("/") + "/"

    import httpx  # lazy import

    async with httpx.AsyncClient() as hc:
        settings_bytes = await _download_bytes(hc, model3_url, timeout_sec=timeout_sec)
        settings_json = json.loads(settings_bytes.decode("utf-8"))
        files = list_live2d_referenced_files(settings_json)

        sem = asyncio.Semaphore(max(1, int(max_concurrency)))

        async def one(rel: str) -> tuple[str, bytes]:
            url = urljoin(base, rel)
            async with sem:
                data = await _download_bytes(hc, url, timeout_sec=timeout_sec)
                return rel, data

        downloaded = await asyncio.gather(*[one(f) for f in files])

    # 先上传资源，再上传 settings（保持原始相对路径引用即可）
    for rel, data in downloaded:
        key = f"{pfx}/{rel}"
        s3.put_object(
            Bucket=cfg.bucket,
            Key=key,
            Body=data,
            ContentType=guess_content_type(key),
            CacheControl="public, max-age=31536000, immutable",
        )

    settings_key = f"{pfx}/{posixpath.basename(model3_url)}"
    s3.put_object(
        Bucket=cfg.bucket,
        Key=settings_key,
        Body=settings_bytes,
        ContentType="application/json",
        CacheControl="public, max-age=31536000, immutable",
    )

    return {"model_url": s3_public_url(cfg, settings_key), "settings_key": settings_key}


async def import_live2d_from_zip(
    *,
    zip_bytes: bytes,
    s3_prefix: str,
    model3_filename: str | None = None,
) -> dict[str, str]:
    """
    从 zip 导入：解压 -> 找 model3.json -> 校验引用文件都存在 -> 上传到 S3。
    """
    cfg = load_s3_config_from_env()
    s3 = make_s3_client(cfg)
    ensure_bucket(s3, cfg.bucket)

    pfx = s3_prefix.strip().strip("/")
    if not pfx:
        raise ValueError("s3_prefix 不能为空")

    with tempfile.TemporaryDirectory(prefix="live2d_zip_") as td:
        zpath = os.path.join(td, "upload.zip")
        with open(zpath, "wb") as f:
            f.write(zip_bytes)

        with zipfile.ZipFile(zpath, "r") as z:
            z.extractall(td)

        # 找 model3.json
        candidates: list[str] = []
        for root, _, names in os.walk(td):
            for n in names:
                if n.endswith(".model3.json"):
                    candidates.append(os.path.join(root, n))
        if not candidates:
            raise ValueError("zip 内未找到 *.model3.json")

        chosen: str | None = None
        if model3_filename:
            for c in candidates:
                if os.path.basename(c) == model3_filename:
                    chosen = c
                    break
        if not chosen:
            chosen = candidates[0]

        with open(chosen, "rb") as f:
            settings_bytes = f.read()
        settings_json = json.loads(settings_bytes.decode("utf-8"))
        files = list_live2d_referenced_files(settings_json)

        # model3.json 相对根目录：以它所在目录作为基准
        settings_dir = os.path.dirname(chosen)

        def read_rel(rel: str) -> bytes:
            abs_path = os.path.join(settings_dir, rel.replace("/", os.sep))
            if not os.path.isfile(abs_path):
                raise ValueError(f"zip 缺少引用文件：{rel}")
            with open(abs_path, "rb") as f:
                return f.read()

        for rel in files:
            data = read_rel(rel)
            key = f"{pfx}/{rel}"
            s3.put_object(
                Bucket=cfg.bucket,
                Key=key,
                Body=data,
                ContentType=guess_content_type(key),
                CacheControl="public, max-age=31536000, immutable",
            )

        settings_name = os.path.basename(chosen)
        settings_key = f"{pfx}/{settings_name}"
        s3.put_object(
            Bucket=cfg.bucket,
            Key=settings_key,
            Body=settings_bytes,
            ContentType="application/json",
            CacheControl="public, max-age=31536000, immutable",
        )

    return {"model_url": s3_public_url(cfg, settings_key), "settings_key": settings_key}

