from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from functools import lru_cache
import hashlib
import hmac
import os
import secrets
from typing import Annotated
from uuid import NAMESPACE_URL, UUID, uuid5

import jwt
from fastapi import Header, HTTPException
from jwt import PyJWKClient


LOCAL_TENANT_ID = "00000000-0000-0000-0000-000000000001"
LOCAL_TOKEN_ISSUER = "sysnet-mail-monitor-local"
LOCAL_TOKEN_AUDIENCE = "sysnet-mail-monitor-api"
LOCAL_TOKEN_LIFETIME = timedelta(hours=8)


@dataclass(frozen=True)
class EntraSettings:
    tenant_id: str
    audience: str
    required_scope: str
    require_mfa: bool = False

    @property
    def issuer(self) -> str:
        return f"https://login.microsoftonline.com/{self.tenant_id}/v2.0"

    @property
    def jwks_uri(self) -> str:
        return f"https://login.microsoftonline.com/{self.tenant_id}/discovery/v2.0/keys"


@dataclass(frozen=True)
class DirectAuthSettings:
    signing_key: str


def get_auth_mode() -> str:
    mode = os.getenv("AUTH_MODE", "entra").strip().lower()
    if mode not in {"entra", "direct", "dual"}:
        raise RuntimeError("AUTH_MODE must be 'entra', 'direct', or 'dual'.")
    if mode in {"direct", "dual"} and os.getenv("APP_ENV", "development").strip().lower() != "development":
        raise RuntimeError("Direct and dual authentication are only available when APP_ENV=development.")
    return mode


def is_direct_auth_enabled(mode: str | None = None) -> bool:
    current = mode or get_auth_mode()
    return current in {"direct", "dual"}


def is_entra_auth_enabled(mode: str | None = None) -> bool:
    current = mode or get_auth_mode()
    return current in {"entra", "dual"}


def get_direct_auth_settings() -> DirectAuthSettings:
    if not is_direct_auth_enabled():
        raise RuntimeError("Direct authentication is not enabled.")
    signing_key = os.getenv("DIRECT_AUTH_SIGNING_KEY", "")
    if not signing_key:
        raise RuntimeError("DIRECT_AUTH_SIGNING_KEY is required in direct or dual auth mode.")
    if len(signing_key.encode("utf-8")) < 32:
        raise RuntimeError("DIRECT_AUTH_SIGNING_KEY must be at least 32 bytes.")
    return DirectAuthSettings(signing_key)


def _env_flag(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def get_entra_settings() -> EntraSettings | None:
    tenant_id = os.getenv("ENTRA_TENANT_ID", "").strip()
    audience = os.getenv("ENTRA_API_AUDIENCE", "").strip()
    if not tenant_id and not audience:
        return None
    if not tenant_id or not audience:
        raise RuntimeError("ENTRA_TENANT_ID and ENTRA_API_AUDIENCE must both be configured.")
    try:
        tenant_id = str(UUID(tenant_id))
    except ValueError as error:
        raise RuntimeError("ENTRA_TENANT_ID must be a Microsoft Entra tenant UUID.") from error
    required_scope = os.getenv("ENTRA_API_SCOPE", "access_as_user").strip()
    if not required_scope:
        raise RuntimeError("ENTRA_API_SCOPE must name the delegated API scope.")
    return EntraSettings(
        tenant_id=tenant_id,
        audience=audience,
        required_scope=required_scope,
        require_mfa=_env_flag("ENTRA_REQUIRE_MFA", False),
    )


@lru_cache(maxsize=8)
def _jwks_client(jwks_uri: str) -> PyJWKClient:
    return PyJWKClient(jwks_uri, cache_keys=True, timeout=5)


def _unauthorized(detail: str = "A valid Microsoft Entra access token is required.") -> HTTPException:
    return HTTPException(
        status_code=401,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def issue_local_access_token(username: str, password: str) -> dict:
    raise RuntimeError("Environment-backed local login has been removed.")


def issue_local_access_token_for_identity(
    username: str,
    display_name: str,
    user_id: str,
) -> dict:
    settings = get_direct_auth_settings()
    now = datetime.now(timezone.utc)
    claims = {
        "iss": LOCAL_TOKEN_ISSUER,
        "aud": LOCAL_TOKEN_AUDIENCE,
        "iat": now,
        "nbf": now,
        "exp": now + LOCAL_TOKEN_LIFETIME,
        "tid": LOCAL_TENANT_ID,
        "oid": user_id,
        "sub": user_id,
        "ver": "2.0",
        "scp": "access_as_user",
        "groups": [],
        "auth_mode": "local",
        "preferred_username": username,
        "name": display_name,
    }
    return {
        "accessToken": jwt.encode(claims, settings.signing_key, algorithm="HS256"),
        "tokenType": "Bearer",
        "expiresIn": int(LOCAL_TOKEN_LIFETIME.total_seconds()),
        "user": {
            "id": user_id,
            "username": username,
            "name": display_name,
        },
    }


def hash_local_password(password: str) -> tuple[str, str]:
    salt = secrets.token_hex(16)
    password_hash = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("ascii"),
        200_000,
    ).hex()
    return salt, password_hash


def verify_local_password(password: str, salt: str, password_hash: str) -> bool:
    try:
        candidate = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            salt.encode("ascii"),
            200_000,
        ).hex()
    except (UnicodeEncodeError, ValueError):
        return False
    return hmac.compare_digest(candidate, password_hash)
def _get_local_current_user(token: str) -> dict:
    settings = get_direct_auth_settings()
    try:
        claims = jwt.decode(
            token,
            settings.signing_key,
            algorithms=["HS256"],
            audience=LOCAL_TOKEN_AUDIENCE,
            issuer=LOCAL_TOKEN_ISSUER,
            options={"require": ["exp", "iat", "nbf", "oid", "tid", "scp", "ver", "auth_mode"]},
        )
    except jwt.InvalidTokenError as error:
        raise _unauthorized("The local development access token is invalid or expired.") from error

    preferred_username = claims.get("preferred_username")
    if not isinstance(preferred_username, str) or not preferred_username:
        raise _unauthorized("The local development access token is invalid or expired.")
    expected_user_id = str(uuid5(
        NAMESPACE_URL,
        f"sysnet-mail-monitor-local:{preferred_username.casefold()}",
    ))
    if (
        claims.get("auth_mode") != "local"
        or claims.get("tid") != LOCAL_TENANT_ID
        or claims.get("oid") != expected_user_id
        or claims.get("sub") != expected_user_id
        or claims.get("scp") != "access_as_user"
        or claims.get("ver") != "2.0"
    ):
        raise _unauthorized("The local development access token is invalid or expired.")
    claims["groups"] = []
    return claims




def _has_mfa_claim(claims: dict) -> bool:
    amr = claims.get("amr")
    if isinstance(amr, list) and any(str(method).strip().lower() == "mfa" for method in amr):
        return True
    acrs = claims.get("acrs")
    if isinstance(acrs, list) and any(str(value).strip() for value in acrs):
        return True
    if isinstance(acrs, str) and acrs.strip():
        return True
    return False


def _get_entra_current_user(token: str) -> dict:
    settings = get_entra_settings()
    if settings is None:
        raise HTTPException(
            status_code=503,
            detail="Microsoft Entra API authentication is not configured.",
        )

    try:
        signing_key = _jwks_client(settings.jwks_uri).get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            audience=settings.audience,
            issuer=settings.issuer,
            options={"require": ["exp", "iat", "nbf", "oid", "tid", "scp", "ver"]},
        )
    except jwt.PyJWKClientError as error:
        raise HTTPException(
            status_code=503,
            detail="Microsoft Entra signing keys could not be retrieved.",
        ) from error
    except jwt.InvalidTokenError as error:
        raise _unauthorized("The Microsoft Entra access token is invalid or expired.") from error

    if claims.get("tid") != settings.tenant_id or claims.get("ver") != "2.0":
        raise _unauthorized("The access token was not issued by the configured Entra tenant.")
    scopes = claims.get("scp")
    if not isinstance(scopes, str) or settings.required_scope not in scopes.split():
        raise HTTPException(status_code=403, detail="The access token does not include the required API scope.")
    if settings.require_mfa and not _has_mfa_claim(claims):
        raise HTTPException(
            status_code=403,
            detail="Multi-factor authentication (MFA) is required.",
        )
    try:
        claims["oid"] = str(UUID(claims["oid"]))
        claims["tid"] = str(UUID(claims["tid"]))
    except (ValueError, TypeError) as error:
        raise _unauthorized() from error
    group_ids = claims.get("groups", [])
    if group_ids is None:
        group_ids = []
    if not isinstance(group_ids, list):
        raise _unauthorized()
    try:
        claims["groups"] = [str(UUID(group_id)) for group_id in group_ids]
    except (ValueError, TypeError) as error:
        raise _unauthorized() from error
    return claims


def _is_local_token_candidate(token: str) -> bool:
    try:
        header = jwt.get_unverified_header(token)
    except jwt.InvalidTokenError as error:
        raise _unauthorized("The access token is malformed.") from error
    return header.get("alg") == "HS256"


def get_current_user(
    authorization: Annotated[str | None, Header()] = None,
) -> dict:
    mode = get_auth_mode()
    if not authorization:
        detail = (
            "A local development access token is required."
            if mode == "direct"
            else "A valid Microsoft Entra access token is required."
        )
        raise _unauthorized(detail)
    scheme, separator, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not separator or not token.strip():
        detail = (
            "A local development access token is required."
            if mode == "direct"
            else "A valid Microsoft Entra access token is required."
        )
        raise _unauthorized(detail)

    clean_token = token.strip()
    if mode == "direct":
        return _get_local_current_user(clean_token)
    if mode == "entra":
        return _get_entra_current_user(clean_token)
    if _is_local_token_candidate(clean_token):
        return _get_local_current_user(clean_token)
    return _get_entra_current_user(clean_token)


def audit_actor(user: dict) -> str:
    actor = user.get("preferred_username") or user.get("name") or user["oid"]
    return str(actor)[:200]
