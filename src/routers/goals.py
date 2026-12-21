from fastapi import APIRouter, Depends, HTTPException, status, Query
from typing import List, Optional
from src.auth import verify_token
from src.database import get_db
from src.schemas import GoalCreate, GoalUpdate, GoalResponse, AxisTileItem, AxisTilesPayload, GoalChatRequest, GoalChatResponse, SuggestTilesResponse
from src import crud
from src.services.ai_service import chat_with_ai_about_goals, suggest_tiles_for_goal
from src.services.ai_guard import enforce_ai_quota

router = APIRouter(prefix="/api/v1/goals", tags=["goals"])

@router.post("/{goal_id}/suggest-tiles", response_model=SuggestTilesResponse)
def get_suggested_tiles_for_goal(
    goal_id: str,
    current_user: dict = Depends(verify_token),
    db=Depends(get_db)
):
    """
    Generuje sugestie kafelków dla podanego celu wykorzystując AI.
    """
    uid = current_user["uid"]
    goal = crud.get_goal(db, uid, goal_id)
    if not goal:
        raise HTTPException(status_code=404, detail="Cel strategiczny nie został znaleziony")
    
    title = goal.get("title", "")
    description = goal.get("description", "")
    
    enforce_ai_quota(db, current_user, category="llm", feature="goal_suggest_tiles")
    suggestions = suggest_tiles_for_goal(title, description)
    return SuggestTilesResponse(suggestions=suggestions)

@router.post("/ai-chat", response_model=GoalChatResponse)
def goal_ai_chat(
    request: GoalChatRequest,
    current_user: dict = Depends(verify_token),
    db=Depends(get_db)
):
    """
    Prowadzi konwersację z doradcą AI na temat kafelków osi 2D, kolejnych kroków i realizacji celów.
    """
    uid = current_user["uid"]
    goals = crud.get_goals(db, uid)
    strategic_titles = [g.get("title") for g in goals if g.get("title")]
    enforce_ai_quota(db, current_user, category="llm", feature="goal_ai_chat")
    reply = chat_with_ai_about_goals(
        messages=[m.model_dump() for m in request.messages],
        current_tiles=[t.model_dump() for t in request.current_tiles] if request.current_tiles else None,
        strategic_goals=strategic_titles
    )
    return GoalChatResponse(response=reply)

@router.get("/{goal_id}/axis-tiles", response_model=List[AxisTileItem])
def read_axis_tiles(
    goal_id: str,
    current_user: dict = Depends(verify_token),
    db=Depends(get_db)
):
    """
    Pobiera zapisane kafelki osi 2D dla konkretnego celu.
    """
    uid = current_user["uid"]
    return crud.get_axis_tiles(db, uid, goal_id)

@router.put("/{goal_id}/axis-tiles", response_model=List[AxisTileItem])
def update_axis_tiles(
    goal_id: str,
    payload: AxisTilesPayload,
    current_user: dict = Depends(verify_token),
    db=Depends(get_db)
):
    """
    Trwale zapisuje kafelki osi 2D dla konkretnego celu.
    """
    uid = current_user["uid"]
    return crud.save_axis_tiles(db, uid, goal_id, payload.tiles)

@router.get("", response_model=List[GoalResponse])
def read_goals(
    horizon: Optional[str] = Query(None, description="Filtruj wg horyzontu (long_term, quarterly, monthly)"),
    is_completed: Optional[bool] = Query(None, description="Filtruj wg statusu realizacji"),
    current_user: dict = Depends(verify_token),
    db=Depends(get_db)
):
    """
    Pobiera listę celów strategicznych zalogowanego użytkownika.
    """
    uid = current_user["uid"]
    return crud.get_goals(db, uid, horizon=horizon, is_completed=is_completed)

@router.post("", response_model=GoalResponse, status_code=status.HTTP_201_CREATED)
def create_new_goal(
    goal_in: GoalCreate,
    current_user: dict = Depends(verify_token),
    db=Depends(get_db)
):
    """
    Tworzy nowy cel strategiczny dla zalogowanego użytkownika.
    """
    uid = current_user["uid"]
    return crud.create_goal(db, uid, goal_in)

@router.get("/{goal_id}", response_model=GoalResponse)
def read_goal_details(
    goal_id: str,
    current_user: dict = Depends(verify_token),
    db=Depends(get_db)
):
    """
    Pobiera szczegóły danego celu strategicznego.
    """
    uid = current_user["uid"]
    goal = crud.get_goal(db, uid, goal_id)
    if not goal:
        raise HTTPException(status_code=404, detail="Cel strategiczny nie został znaleziony")
    return goal

@router.patch("/{goal_id}", response_model=GoalResponse)
def update_existing_goal(
    goal_id: str,
    goal_update: GoalUpdate,
    current_user: dict = Depends(verify_token),
    db=Depends(get_db)
):
    """
    Aktualizuje cel strategiczny (w tym postęp Key Results, horyzont, status ukończenia).
    """
    uid = current_user["uid"]
    updated = crud.update_goal(db, uid, goal_id, goal_update)
    if not updated:
        raise HTTPException(status_code=404, detail="Cel strategiczny nie został znaleziony")
    return updated

@router.delete("/{goal_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_goal(
    goal_id: str,
    current_user: dict = Depends(verify_token),
    db=Depends(get_db)
):
    """
    Usuwa podany cel strategiczny użytkownika.
    """
    uid = current_user["uid"]
    success = crud.delete_goal(db, uid, goal_id)
    if not success:
        raise HTTPException(status_code=404, detail="Cel strategiczny nie został znaleziony")
    return None
