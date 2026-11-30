from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


MemoryCategory = Literal["dietary", "style", "preference", "budget", "episodic"]


class UserMemoryCreateRequest(BaseModel):
    """Manually add a long-term preference/fact for a user."""

    category: MemoryCategory = Field(default="preference", description="Memory category")
    content: str = Field(..., min_length=2, max_length=400, description="Compact preference or fact to remember")


class UserMemoryItem(BaseModel):
    """Single stored user memory."""

    memory_id: str
    user_id: str
    category: str
    content: str
    created_at: datetime | None = None
    updated_at: datetime | None = None


class UserMemoryListResponse(BaseModel):
    """List of long-term memories stored for a user."""

    user_id: str
    total: int = Field(..., ge=0)
    items: list[UserMemoryItem] = Field(default_factory=list)