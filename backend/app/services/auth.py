from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token
import jwt

from app.core.config import (
    AUTH_REQUIRED,
    GOOGLE_OAUTH_CERTS_URL,
    GOOGLE_OAUTH_CLIENT_ID,
    JWT_ACCESS_TOKEN_EXPIRE_MINUTES,
    JWT_ALGORITHM,
    JWT_REFRESH_TOKEN_EXPIRE_DAYS,
    JWT_SECRET_KEY,
)
from app.models.user import UserRecord
from app.schemas.auth import AuthTokenResponse, AuthUserProfile
from app.services import storage_service

_bearer_scheme = HTTPBearer(auto_error=False)
_GOOGLE_VALID_ISSUERS = ("accounts.google.com", "https://accounts.google.com")


def _record_to_profile(record: UserRecord) -> AuthUserProfile:
    return AuthUserProfile(
        user_id=record.user_id,
        email=record.email,
        name=record.name,
        picture=record.picture,
        provider="google",
    )


def verify_google_id_token(raw_id_token: str) -> dict[str, Any]:
    """Verify a Google OAuth 2.0 ID token against GOOGLE_OAUTH_CLIENT_ID."""
    if not GOOGLE_OAUTH_CLIENT_ID:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google OAuth is not configured on the server (GOOGLE_OAUTH_CLIENT_ID missing).",
        )

    request_adapter = google_requests.Request()
    try:
        if GOOGLE_OAUTH_CERTS_URL:
            idinfo = google_id_token.verify_token(
                raw_id_token,
                request_adapter,
                audience=GOOGLE_OAUTH_CLIENT_ID,
                certs_url=GOOGLE_OAUTH_CERTS_URL,
            )
            if idinfo.get("iss") not in _GOOGLE_VALID_ISSUERS:
                raise ValueError("Invalid Google token issuer.")
        else:
            idinfo = google_id_token.verify_oauth2_token(
                raw_id_token,
                request_adapter,
                audience=GOOGLE_OAUTH_CLIENT_ID,
            )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid Google ID token: {exc}",
        ) from exc

    sub = str(idinfo.get("sub") or "").strip()
    email = str(idinfo.get("email") or "").strip()
    if not sub or not email:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google ID token is missing required user claims (sub/email).",
        )
    if idinfo.get("email_verified") is False:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google account email is not verified.",
        )

    return dict(idinfo)


def upsert_google_user(claims: dict[str, Any]) -> AuthUserProfile:
    """Create or update a UserRecord from verified Google OAuth claims."""
    sub = str(claims["sub"]).strip()
    email = str(claims["email"]).strip().lower()
    name = str(claims.get("name") or email.split("@", 1)[0]).strip()
    picture_raw = claims.get("picture")
    picture = str(picture_raw).strip() if picture_raw else None
    canonical_user_id = f"google:{sub}"
    now = datetime.now(timezone.utc)

    with storage_service.session_scope() as session:
        record = (
            session.query(UserRecord)
            .filter(UserRecord.google_sub == sub)
            .first()
        )
        if record is None:
            record = UserRecord(
                user_id=canonical_user_id,
                google_sub=sub,
                email=email,
                name=name,
                picture=picture,
                created_at=now,
                updated_at=now,
                last_login_at=now,
            )
            session.add(record)
        else:
            record.email = email
            record.name = name
            record.picture = picture
            record.updated_at = now
            record.last_login_at = now

        session.commit()
        session.refresh(record)
        return _record_to_profile(record)


def get_user_by_id(user_id: str) -> AuthUserProfile | None:
    """Lookup a registered user profile by user_id."""
    clean_id = user_id.strip()
    if not clean_id:
        return None
    with storage_service.session_scope() as session:
        record = (
            session.query(UserRecord)
            .filter(UserRecord.user_id == clean_id)
            .first()
        )
        return _record_to_profile(record) if record is not None else None


def create_access_token(user: AuthUserProfile) -> str:
    now = datetime.now(timezone.utc)
    exp = now + timedelta(minutes=JWT_ACCESS_TOKEN_EXPIRE_MINUTES)
    payload = {
        "sub": user.user_id,
        "email": user.email,
        "name": user.name,
        "picture": user.picture,
        "provider": user.provider,
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    return str(jwt.encode(payload, JWT_SECRET_KEY, algorithm=JWT_ALGORITHM))


def create_refresh_token(user: AuthUserProfile) -> str:
    now = datetime.now(timezone.utc)
    exp = now + timedelta(days=JWT_REFRESH_TOKEN_EXPIRE_DAYS)
    payload = {
        "sub": user.user_id,
        "type": "refresh",
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    return str(jwt.encode(payload, JWT_SECRET_KEY, algorithm=JWT_ALGORITHM))


def decode_jwt_token(token: str, expected_type: str = "access") -> dict[str, Any]:
    try:
        payload = jwt.decode(
            token,
            JWT_SECRET_KEY,
            algorithms=[JWT_ALGORITHM],
        )
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid or expired authentication token: {exc}",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    if payload.get("type") != expected_type or not payload.get("sub"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token type or subject.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return dict(payload)


def issue_token_pair(user: AuthUserProfile) -> AuthTokenResponse:
    return AuthTokenResponse(
        access_token=create_access_token(user),
        refresh_token=create_refresh_token(user),
        token_type="bearer",
        expires_in=JWT_ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        user=user,
    )


def _profile_from_access_payload(payload: dict[str, Any]) -> AuthUserProfile:
    user_id = str(payload["sub"])
    db_user = get_user_by_id(user_id)
    if db_user is not None:
        return db_user
    return AuthUserProfile(
        user_id=user_id,
        email=str(payload.get("email") or ""),
        name=str(payload.get("name") or user_id),
        picture=payload.get("picture"),
        provider=str(payload.get("provider") or "google"),
    )


def get_current_user_optional(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> AuthUserProfile | None:
    """
    Resolve Bearer JWT if provided. When absent, return None in guest mode
    (`AUTH_REQUIRED=false`) or raise 401 when `AUTH_REQUIRED=true`.
    """
    if credentials is None or not credentials.credentials:
        if AUTH_REQUIRED:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication is required.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        return None

    payload = decode_jwt_token(credentials.credentials, expected_type="access")
    return _profile_from_access_payload(payload)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> AuthUserProfile:
    """Strict FastAPI dependency requiring a valid Bearer access JWT."""
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication credentials were not provided.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_jwt_token(credentials.credentials, expected_type="access")
    return _profile_from_access_payload(payload)
