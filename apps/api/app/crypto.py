from __future__ import annotations

import base64
import os
from typing import Final

from cryptography.fernet import Fernet, InvalidToken


_PREFIX: Final[str] = "enc:"


def _fernet() -> Fernet:
    """
    主密钥来源：
    - ENV: APP_MASTER_KEY
    支持两种格式：
    - Fernet key（44 chars base64 urlsafe）
    - 任意字符串：会先做 urlsafe_b64encode（仅用于开发态；生产建议使用真正 Fernet key）
    """
    raw = os.environ.get("APP_MASTER_KEY", "dev-master-key-change-me").encode("utf-8")
    try:
        # 如果已经是合法 fernet key
        Fernet(raw)  # type: ignore[arg-type]
        key = raw
    except Exception:
        key = base64.urlsafe_b64encode(raw.ljust(32, b"\0")[:32])
    return Fernet(key)


def encrypt_text(plaintext: str | None) -> str | None:
    if plaintext is None:
        return None
    if plaintext.startswith(_PREFIX):
        return plaintext
    token = _fernet().encrypt(plaintext.encode("utf-8")).decode("utf-8")
    return _PREFIX + token


def decrypt_text(ciphertext: str | None) -> str | None:
    if ciphertext is None:
        return None
    if not ciphertext.startswith(_PREFIX):
        return ciphertext
    token = ciphertext[len(_PREFIX) :]
    try:
        plain = _fernet().decrypt(token.encode("utf-8")).decode("utf-8")
        return plain
    except InvalidToken:
        # 密钥不匹配时回退原文，避免直接崩溃；同时上层应记录审计
        return None

