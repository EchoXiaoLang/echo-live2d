from __future__ import annotations

import os
import time
import uuid
from dataclasses import dataclass

import jwt
from passlib.context import CryptContext


JWT_SECRET = os.environ.get("JWT_SECRET", "dev-secret-change-me")
JWT_ISSUER = os.environ.get("JWT_ISSUER", "shuziren")

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    return pwd_context.verify(password, password_hash)


@dataclass(frozen=True)
class JwtClaims:
    sub: str
    email: str
    exp: int
    iat: int
    iss: str


def create_access_token(*, user_id: uuid.UUID, email: str, ttl_sec: int = 3600) -> str:
    now = int(time.time())
    payload = {
        "sub": str(user_id),
        "email": email,
        "iat": now,
        "exp": now + ttl_sec,
        "iss": JWT_ISSUER,
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def decode_token(token: str) -> JwtClaims:
    payload = jwt.decode(token, JWT_SECRET, algorithms=["HS256"], issuer=JWT_ISSUER)
    return JwtClaims(
        sub=str(payload["sub"]),
        email=str(payload.get("email", "")),
        exp=int(payload["exp"]),
        iat=int(payload["iat"]),
        iss=str(payload["iss"]),
    )

