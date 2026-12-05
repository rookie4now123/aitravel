from fastapi import APIRouter, HTTPException, Request

from app.schemas.user import (
    UserMemoryCreateRequest,
    UserMemoryItem,
    UserMemoryListResponse,
)
from app.services.memory_service import (
    add_user_memory,
    clear_user_memories,
    delete_user_memory,
    list_user_memories,
)
from app.services.quota_service import enforce_and_consume_chat_quota, extract_client_ip

router = APIRouter(prefix="/user", tags=["user-memory"])


@router.get("/{user_id}/memories", response_model=UserMemoryListResponse)
def get_memories(user_id: str) -> UserMemoryListResponse:
    """List all long-term memories stored for a user."""
    return list_user_memories(user_id)


@router.post("/{user_id}/memories", response_model=UserMemoryItem)
def create_memory(
    user_id: str,
    request: UserMemoryCreateRequest,
    http_request: Request,
) -> UserMemoryItem:
    """Manually add a long-term preference or fact for a user."""
    enforce_and_consume_chat_quota(extract_client_ip(http_request))
    return add_user_memory(
        user_id=user_id,
        content=request.content,
        category=request.category,
    )


@router.delete("/{user_id}/memories/{memory_id}")
def remove_memory(user_id: str, memory_id: str) -> dict[str, str]:
    """Delete a single user memory."""
    deleted = delete_user_memory(user_id, memory_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Memory not found.")
    return {"message": "Memory deleted successfully.", "memory_id": memory_id}


@router.delete("/{user_id}/memories")
def remove_all_memories(user_id: str) -> dict[str, str | int]:
    """Clear all stored memories for a user."""
    deleted_count = clear_user_memories(user_id)
    return {"message": "All user memories cleared.", "deleted_count": deleted_count}