from __future__ import annotations

from pydantic import BaseModel, Field


class GoogleAuthRequest(BaseModel):
    """Request payload carrying a Google OAuth 2.0 ID token."""

    id_token: str = Field(..., min_length=10)


class RefreshTokenRequest(BaseModel):
    """Request payload carrying a signed JWT refresh token."""

    refresh_token: str = Field(..., min_length=10)


class AuthUserProfile(BaseModel):
    """Authenticated user profile derived from Google OAuth / JWT."""

    user_id: str
    email: str
    name: str
    picture: str | None = None
    provider: str = "google"


class AuthTokenResponse(BaseModel):
    """Access + refresh JWT pair issued after authentication."""

    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    user: AuthUserProfile


class AuthStatusResponse(BaseModel):
    """Public authentication configuration status for client discovery."""

    auth_required: bool
    google_oauth_enabled: bool
    guest_mode_enabled: bool = True
    google_client_id: str | None = None
