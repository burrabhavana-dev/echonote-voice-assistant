from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import CalendarEventDraft, User, get_db
from ..services.calendar_service import GoogleAuthExpiredError, create_google_calendar_event

router = APIRouter(prefix="/api/calendar", tags=["calendar"])


class ConfirmEventRequest(BaseModel):
    title: str | None = None
    start_iso: str | None = None
    end_iso: str | None = None
    description: str | None = None
    reminder_minutes: int = 30
    timezone_name: str = "UTC"
    attendees: list[str] = []
    add_meet_link: bool = False


class DirectEventRequest(BaseModel):
    title: str
    start_iso: str
    end_iso: str
    description: str = ""
    reminder_minutes: int = 30
    timezone_name: str = "UTC"
    attendees: list[str] = []
    add_meet_link: bool = False


@router.post("/create")
def create_direct_calendar_event(
    payload: DirectEventRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Create a Google Calendar event directly from a confirmed Voice/Text Assistant command."""
    try:
        result = create_google_calendar_event(
            user=current_user,
            db=db,
            title=payload.title,
            start_iso=payload.start_iso,
            end_iso=payload.end_iso,
            description=payload.description,
            reminder_minutes=payload.reminder_minutes,
            timezone_name=payload.timezone_name,
            attendees=payload.attendees,
            add_meet_link=payload.add_meet_link,
        )
    except GoogleAuthExpiredError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    return {**result, "status": "confirmed", "sync_status": result["status"]}


@router.post("/drafts/{draft_id}/confirm")
def confirm_calendar_draft(
    draft_id: int,
    payload: ConfirmEventRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Confirm and create the Google Calendar event (never auto-created without user action)."""
    draft = (
        db.query(CalendarEventDraft)
        .filter(CalendarEventDraft.id == draft_id, CalendarEventDraft.user_id == current_user.id)
        .first()
    )
    if not draft:
        raise HTTPException(status_code=404, detail="Calendar draft not found")

    title = payload.title or draft.title
    start_iso = payload.start_iso or draft.start_iso
    end_iso = payload.end_iso or draft.end_iso
    description = payload.description if payload.description is not None else draft.description

    try:
        result = create_google_calendar_event(
            user=current_user,
            db=db,
            title=title,
            start_iso=start_iso,
            end_iso=end_iso,
            description=description,
            reminder_minutes=payload.reminder_minutes,
            timezone_name=payload.timezone_name,
            attendees=payload.attendees,
            add_meet_link=payload.add_meet_link,
        )
    except GoogleAuthExpiredError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    draft.title = title
    draft.start_iso = start_iso
    draft.end_iso = end_iso
    draft.description = description
    draft.status = "confirmed"
    draft.google_event_id = result["event_id"]
    db.commit()

    return {"draft_id": draft.id, **result, "status": "confirmed", "sync_status": result["status"]}


@router.post("/drafts/{draft_id}/dismiss")
def dismiss_calendar_draft(
    draft_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    draft = (
        db.query(CalendarEventDraft)
        .filter(CalendarEventDraft.id == draft_id, CalendarEventDraft.user_id == current_user.id)
        .first()
    )
    if not draft:
        raise HTTPException(status_code=404, detail="Calendar draft not found")
    draft.status = "dismissed"
    db.commit()
    return {"draft_id": draft.id, "status": "dismissed"}
