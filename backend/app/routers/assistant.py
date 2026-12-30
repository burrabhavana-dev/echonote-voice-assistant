import re
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import Recording, User, get_db
from ..services.ai_service import analyze_transcript, answer_user_question

router = APIRouter(prefix="/api/assistant", tags=["assistant"])

REMINDER_INTENT_RE = re.compile(
    r"\b(remind|reminder|schedule|calendar|appointment|meeting|book|set a|event)\b",
    re.IGNORECASE,
)


class AskRequest(BaseModel):
    question: str
    timezone_name: str = "UTC"


@router.post("/ask")
async def ask_assistant(
    payload: AskRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    question = payload.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question cannot be empty")

    recs = (
        db.query(Recording)
        .filter(Recording.user_id == current_user.id)
        .order_by(Recording.created_at.desc())
        .limit(5)
        .all()
    )
    context = [
        {
            "title": r.title,
            "summary": r.summary,
            "transcript": r.transcript,
            "created_at": r.created_at.isoformat() if r.created_at else "",
        }
        for r in recs
    ]
    result = await answer_user_question(question, context)

    suggested_events = []
    if REMINDER_INTENT_RE.search(question):
        analysis = await analyze_transcript(question, timezone_name=payload.timezone_name)
        suggested_events = analysis.get("calendar_events", [])

    result["suggested_events"] = suggested_events
    return result
