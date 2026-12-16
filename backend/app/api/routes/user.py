from fastapi import APIRouter, Depends, HTTPException, Request

from app.schemas.auth import AuthUserProfile
from app.schemas.user import (
    UserMemoryCreateRequest,
    UserMemoryItem,
    UserMemoryListResponse,
)
from app.services.auth import get_current_user_optional
from app.services.memory_service import (
    add_user_memory,
    clear_user_memories,
    delete_user_memory,
    list_user_memories,
)
from app.services.quota_service import enforce_and_consume_chat_quota, extract_client_ip

router = APIRouter(prefix="/user", tags=["user-memory"])


def _assert_user_access(user_id: str, current_user: AuthUserProfile | None) -> str:
    clean_id = user_id.strip()
    if current_user is not None and clean_id != current_user.user_id:
        raise HTTPException(
            status_code=403,
            detail="Authenticated user cannot access another user's memories.",
        )
    return current_user.user_id if current_user is not None else clean_id


@router.get("/{user_id}/memories", response_model=UserMemoryListResponse)
def get_memories(
    user_id: str,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> UserMemoryListResponse:
    """List all long-term memories stored for a user."""
    effective_user_id = _assert_user_access(user_id, current_user)
    return list_user_memories(effective_user_id)


@router.post("/{user_id}/memories", response_model=UserMemoryItem)
def create_memory(
    user_id: str,
    request: UserMemoryCreateRequest,
    http_request: Request,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> UserMemoryItem:
    """Manually add a long-term preference or fact for a user."""
    effective_user_id = _assert_user_access(user_id, current_user)
    quota_subject = (
        f"user:{current_user.user_id}"
        if current_user is not None
        else extract_client_ip(http_request)
    )
    enforce_and_consume_chat_quota(quota_subject)
    return add_user_memory(
        user_id=effective_user_id,
        content=request.content,
        category=request.category,
    )


@router.delete("/{user_id}/memories/{memory_id}")
def remove_memory(
    user_id: str,
    memory_id: str,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> dict[str, str]:
    """Delete a single user memory."""
    effective_user_id = _assert_user_access(user_id, current_user)
    deleted = delete_user_memory(effective_user_id, memory_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Memory not found.")
    return {"message": "Memory deleted successfully.", "memory_id": memory_id}


@router.delete("/{user_id}/memories")
def remove_all_memories(
    user_id: str,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> dict[str, str | int]:
    """Clear all stored memories for a user."""
    effective_user_id = _assert_user_access(user_id, current_user)
    deleted_count = clear_user_memories(effective_user_id)
    return {"message": "All user memories cleared.", "deleted_count": deleted_count}