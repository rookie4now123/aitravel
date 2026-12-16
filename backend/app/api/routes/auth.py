from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status

from app.schemas.auth import (
    AuthStatusResponse,
    AuthTokenResponse,
    AuthUserProfile,
    GoogleAuthRequest,
    RefreshTokenRequest,
)
from app.services import auth as auth_service

router = APIRouter(prefix="/auth", tags=["auth"])


@router.get("/status", response_model=AuthStatusResponse)
def read_auth_status() -> AuthStatusResponse:
    """Return whether auth is strictly required and if Google OAuth is configured."""
    return AuthStatusResponse(
        auth_required=auth_service.AUTH_REQUIRED,
        google_oauth_enabled=bool(auth_service.GOOGLE_OAUTH_CLIENT_ID),
        guest_mode_enabled=not auth_service.AUTH_REQUIRED,
        google_client_id=auth_service.GOOGLE_OAUTH_CLIENT_ID or None,
    )


@router.post("/google", response_model=AuthTokenResponse)
def authenticate_with_google(request: GoogleAuthRequest) -> AuthTokenResponse:
    """Verify a Google OAuth 2.0 ID token, upsert the user, and return signed JWTs."""
    claims = auth_service.verify_google_id_token(request.id_token)
    user = auth_service.upsert_google_user(claims)
    return auth_service.issue_token_pair(user)


@router.post("/refresh", response_model=AuthTokenResponse)
def refresh_access_token(request: RefreshTokenRequest) -> AuthTokenResponse:
    """Exchange a valid refresh JWT for a fresh access + refresh token pair."""
    payload = auth_service.decode_jwt_token(request.refresh_token, expected_type="refresh")
    user_id = str(payload["sub"])
    user = auth_service.get_user_by_id(user_id)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User associated with refresh token no longer exists.",
        )
    return auth_service.issue_token_pair(user)


@router.get("/me", response_model=AuthUserProfile)
def read_current_user(
    current_user: AuthUserProfile = Depends(auth_service.get_current_user),
) -> AuthUserProfile:
    """Return the authenticated user's profile."""
    return current_user
