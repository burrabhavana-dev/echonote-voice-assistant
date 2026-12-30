import json
import time
import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..config import get_settings
from ..database import CalendarEventDraft, Recording, User, get_db
from ..services.ai_service import analyze_transcript, transcribe_audio
from ..services.pdf_email_service import generate_summary_pdf, send_pdf_email

router = APIRouter(prefix="/api/recordings", tags=["recordings"])
settings = get_settings()


def _serialize_recording(rec: Recording) -> dict:
    return {
        "id": rec.id,
        "title": rec.title,
        "duration_seconds": rec.duration_seconds,
        "consent_confirmed": rec.consent_confirmed,
        "consent_statement": rec.consent_statement,
        "transcript": rec.transcript,
        "summary": rec.summary,
        "main_points": json.loads(rec.main_points_json or "[]"),
        "has_pdf": bool(rec.pdf_filename),
        "processing_ms": rec.processing_ms,
        "created_at": rec.created_at.isoformat() if rec.created_at else "",
        "calendar_drafts": [
            {
                "id": d.id,
                "title": d.title,
                "start_iso": d.start_iso,
                "end_iso": d.end_iso,
                "description": d.description,
                "source_quote": d.source_quote,
                "status": d.status,
                "google_event_id": d.google_event_id,
            }
            for d in rec.calendar_drafts
        ],
    }


def _today_usage(user_id: int, db: Session) -> tuple[int, float]:
    today_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    recs = (
        db.query(Recording)
        .filter(Recording.user_id == user_id, Recording.created_at >= today_start)
        .all()
    )
    return len(recs), sum(r.duration_seconds or 0.0 for r in recs)


@router.get("")
def list_recordings(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    recs = (
        db.query(Recording)
        .filter(Recording.user_id == current_user.id)
        .order_by(Recording.created_at.desc())
        .all()
    )
    count_today, seconds_today = _today_usage(current_user.id, db)
    return {
        "recordings": [_serialize_recording(r) for r in recs],
        "quota": {
            "recordings_today": count_today,
            "max_recordings_per_day": settings.max_recordings_per_user_per_day,
            "seconds_today": round(seconds_today, 1),
            "max_seconds_per_day": settings.max_audio_seconds_per_user_per_day,
        },
    }


@router.post("")
async def upload_recording(
    audio: UploadFile = File(...),
    duration_seconds: float = Form(0.0),
    consent_confirmed: bool = Form(False),
    consent_statement: str = Form(""),
    hint_transcript: str = Form(""),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not consent_confirmed:
        raise HTTPException(
            status_code=400,
            detail="Recording consent must be confirmed before saving.",
        )

    count_today, seconds_today = _today_usage(current_user.id, db)
    if count_today >= settings.max_recordings_per_user_per_day:
        raise HTTPException(
            status_code=429,
            detail="Daily recording limit reached for free-tier quota.",
        )
    if seconds_today + duration_seconds > settings.max_audio_seconds_per_user_per_day:
        raise HTTPException(
            status_code=429,
            detail="Daily audio duration limit reached for free-tier quota.",
        )

    content = await audio.read()
    max_bytes = settings.max_file_size_mb * 1024 * 1024
    if len(content) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"Audio file exceeds {settings.max_file_size_mb} MB limit.",
        )

    t0 = time.perf_counter()
    ext = ".webm"
    if audio.filename and "." in audio.filename:
        ext = "." + audio.filename.rsplit(".", 1)[-1].lower()
    audio_filename = f"rec_{current_user.id}_{uuid.uuid4().hex[:10]}{ext}"
    audio_path = settings.audio_dir / audio_filename
    audio_path.write_bytes(content)

    transcript, stt_provider = await transcribe_audio(audio_path, hint_transcript=hint_transcript)
    analysis = await analyze_transcript(transcript)
    elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)

    rec = Recording(
        user_id=current_user.id,
        title=analysis.get("title", "Voice Recording"),
        audio_filename=audio_filename,
        duration_seconds=duration_seconds,
        consent_confirmed=consent_confirmed,
        consent_statement=consent_statement,
        transcript=transcript,
        summary=analysis.get("summary", ""),
        main_points_json=json.dumps(analysis.get("main_points", [])),
        processing_ms=elapsed_ms,
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)

    for ev in analysis.get("calendar_events", []):
        draft = CalendarEventDraft(
            recording_id=rec.id,
            user_id=current_user.id,
            title=ev.get("title", "Scheduled Event"),
            start_iso=ev.get("start_iso", ""),
            end_iso=ev.get("end_iso", ""),
            description=ev.get("description", ""),
            source_quote=ev.get("source_quote", ""),
            status="pending",
        )
        db.add(draft)
    db.commit()
    db.refresh(rec)

    return {
        "recording": _serialize_recording(rec),
        "providers": {
            "stt": stt_provider,
            "llm": analysis.get("provider", "unknown"),
        },
    }


@router.get("/{recording_id}/audio")
def get_audio(
    recording_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rec = (
        db.query(Recording)
        .filter(Recording.id == recording_id, Recording.user_id == current_user.id)
        .first()
    )
    if not rec:
        raise HTTPException(status_code=404, detail="Recording not found")
    path = settings.audio_dir / rec.audio_filename
    if not path.exists():
        raise HTTPException(status_code=404, detail="Audio file missing")
    return FileResponse(path)


def _ensure_pdf(rec: Recording, db: Session):
    if rec.pdf_filename:
        existing = settings.pdf_dir / rec.pdf_filename
        if existing.exists():
            return existing
    pdf_name = f"summary_{rec.id}_{uuid.uuid4().hex[:8]}.pdf"
    pdf_path = settings.pdf_dir / pdf_name
    generate_summary_pdf(
        output_path=pdf_path,
        title=rec.title,
        created_at=rec.created_at.isoformat() if rec.created_at else "",
        summary=rec.summary,
        main_points=json.loads(rec.main_points_json or "[]"),
        transcript=rec.transcript,
    )
    rec.pdf_filename = pdf_name
    db.commit()
    return pdf_path


@router.get("/{recording_id}/pdf")
def download_pdf(
    recording_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rec = (
        db.query(Recording)
        .filter(Recording.id == recording_id, Recording.user_id == current_user.id)
        .first()
    )
    if not rec:
        raise HTTPException(status_code=404, detail="Recording not found")
    pdf_path = _ensure_pdf(rec, db)
    return FileResponse(pdf_path, media_type="application/pdf", filename=f"{rec.title}.pdf")


@router.post("/{recording_id}/email-pdf")
def email_recording_pdf(
    recording_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rec = (
        db.query(Recording)
        .filter(Recording.id == recording_id, Recording.user_id == current_user.id)
        .first()
    )
    if not rec:
        raise HTTPException(status_code=404, detail="Recording not found")
    pdf_path = _ensure_pdf(rec, db)
    result = send_pdf_email(
        to_email=current_user.email,
        subject=f"EchoNote Summary: {rec.title}",
        body=f"Attached is the PDF summary for your recording '{rec.title}'.\n\nSummary:\n{rec.summary}",
        pdf_path=pdf_path,
    )
    return result


@router.delete("/{recording_id}")
def delete_recording(
    recording_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Permanently delete recording, audio file, PDF file, and calendar drafts."""
    rec = (
        db.query(Recording)
        .filter(Recording.id == recording_id, Recording.user_id == current_user.id)
        .first()
    )
    if not rec:
        raise HTTPException(status_code=404, detail="Recording not found")

    audio_path = settings.audio_dir / rec.audio_filename
    if audio_path.exists():
        audio_path.unlink()

    if rec.pdf_filename:
        pdf_path = settings.pdf_dir / rec.pdf_filename
        if pdf_path.exists():
            pdf_path.unlink()

    db.delete(rec)
    db.commit()
    return {"deleted": True, "recording_id": recording_id}
