import secrets
from urllib.parse import urlencode
import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, EmailStr
from sqlalchemy.orm import Session

from ..auth import create_access_token, get_current_user
from ..config import get_settings
from ..database import User, get_db
from ..services.calendar_service import GOOGLE_SCOPES

router = APIRouter(prefix="/api/auth", tags=["auth"])
settings = get_settings()


class EmailLoginRequest(BaseModel):
    email: EmailStr
    name: str = ""


class KeywordsUpdateRequest(BaseModel):
    wake_keyword: str
    stop_keyword: str


def _serialize_user(user: User) -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name or user.email.split("@")[0],
        "wake_keyword": user.wake_keyword,
        "stop_keyword": user.stop_keyword,
        "google_calendar_connected": bool(user.google_access_token),
    }


@router.post("/email-login")
def email_login(payload: EmailLoginRequest, db: Session = Depends(get_db)):
    """Email-based login for quick demo/testing (or when Google OAuth is not configured)."""
    email = payload.email.lower().strip()
    user = db.query(User).filter(User.email == email).first()
    if not user:
        user = User(email=email, name=payload.name.strip() or email.split("@")[0])
        db.add(user)
        db.commit()
        db.refresh(user)
    token = create_access_token(user.id, user.email)
    return {"access_token": token, "user": _serialize_user(user)}


@router.get("/google/login")
def google_login():
    """Redirect user to Google OAuth consent screen (Email + Google Calendar)."""
    if not (settings.google_client_id and settings.google_client_secret):
        raise HTTPException(
            status_code=400,
            detail="Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in backend/.env.",
        )
    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": settings.google_redirect_uri,
        "response_type": "code",
        "scope": " ".join(GOOGLE_SCOPES),
        "access_type": "offline",
        "prompt": "consent",
        "state": secrets.token_urlsafe(16),
    }
    return {"auth_url": f"https://accounts.google.com/o/oauth2/v2/auth?{urlencode(params)}"}


@router.get("/google/callback")
async def google_callback(code: str, db: Session = Depends(get_db)):
    """Exchange Google OAuth code for tokens, save refresh token, and redirect to frontend."""
    if not (settings.google_client_id and settings.google_client_secret):
        raise HTTPException(status_code=400, detail="Google OAuth not configured")

    async with httpx.AsyncClient(timeout=30.0) as client:
        token_resp = await client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "redirect_uri": settings.google_redirect_uri,
                "grant_type": "authorization_code",
            },
        )
        token_resp.raise_for_status()
        tokens = token_resp.json()

        userinfo_resp = await client.get(
            "https://www.googleapis.com/oauth2/v2/userinfo",
            headers={"Authorization": f"Bearer {tokens['access_token']}"},
        )
        userinfo_resp.raise_for_status()
        info = userinfo_resp.json()

    email = info["email"].lower().strip()
    user = db.query(User).filter(User.email == email).first()
    if not user:
        user = User(email=email, name=info.get("name", ""))
        db.add(user)

    user.google_access_token = tokens.get("access_token", "")
    if tokens.get("refresh_token"):
        user.google_refresh_token = tokens["refresh_token"]
    db.commit()
    db.refresh(user)

    jwt_token = create_access_token(user.id, user.email)
    return RedirectResponse(url=f"{settings.frontend_url}/?token={jwt_token}")


@router.get("/me")
def get_me(current_user: User = Depends(get_current_user)):
    return _serialize_user(current_user)


@router.patch("/keywords")
def update_keywords(
    payload: KeywordsUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    wake = payload.wake_keyword.strip().lower()
    stop = payload.stop_keyword.strip().lower()
    if not wake or not stop:
        raise HTTPException(status_code=400, detail="Both wake and stop keywords are required.")
    if wake == stop:
        raise HTTPException(status_code=400, detail="Wake and stop keywords must be different.")
    current_user.wake_keyword = wake
    current_user.stop_keyword = stop
    db.commit()
    return _serialize_user(current_user)
