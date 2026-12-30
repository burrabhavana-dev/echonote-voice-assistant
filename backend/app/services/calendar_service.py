import uuid
from datetime import datetime, timezone
from google.auth.exceptions import RefreshError
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from sqlalchemy.orm import Session

from ..config import get_settings
from ..database import User

settings = get_settings()

GOOGLE_SCOPES = [
    "openid",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
    "https://www.googleapis.com/auth/calendar.events",
]


class GoogleAuthExpiredError(Exception):
    """Raised when stored Google OAuth tokens have expired or been revoked."""


def create_google_calendar_event(
    user: User,
    db: Session,
    title: str,
    start_iso: str,
    end_iso: str,
    description: str = "",
    reminder_minutes: int = 30,
    timezone_name: str = "UTC",
    attendees: list[str] | None = None,
    add_meet_link: bool = False,
) -> dict[str, str]:
    """
    Create an event in the user's primary Google Calendar after explicit confirmation.
    Automatically refreshes expired OAuth access tokens using the stored refresh token.
    """
    if not user.google_access_token:
        return {
            "status": "simulated",
            "event_id": f"demo-cal-{int(datetime.now(timezone.utc).timestamp())}",
            "message": (
                "Event confirmed locally (Demo mode: sign in with Google OAuth to sync to live Google Calendar)."
            ),
        }

    creds = Credentials(
        token=user.google_access_token,
        refresh_token=user.google_refresh_token or None,
        token_uri="https://oauth2.googleapis.com/token",
        client_id=settings.google_client_id,
        client_secret=settings.google_client_secret,
        scopes=GOOGLE_SCOPES,
    )

    if creds.expired and creds.refresh_token:
        try:
            creds.refresh(Request())
        except RefreshError as exc:
            # Clear stale tokens so the user sees they need to reconnect Google Calendar
            user.google_access_token = ""
            user.google_refresh_token = ""
            user.google_token_expiry = None
            db.commit()
            raise GoogleAuthExpiredError(
                "Your Google Calendar login has expired or been revoked (Google Testing tokens expire after 7 days). Please Logout and Sign in with Google again."
            ) from exc
        user.google_access_token = creds.token
        if creds.expiry:
            user.google_token_expiry = creds.expiry
        db.commit()

    service = build("calendar", "v3", credentials=creds)
    overrides = [{"method": "popup", "minutes": max(1, int(reminder_minutes))}]
    if reminder_minutes > 10:
        overrides.append({"method": "popup", "minutes": 10})
    event_body: dict = {
        "summary": title,
        "description": description,
        "start": {"dateTime": start_iso, "timeZone": timezone_name or "UTC"},
        "end": {"dateTime": end_iso, "timeZone": timezone_name or "UTC"},
        "reminders": {
            "useDefault": False,
            "overrides": overrides,
        },
    }
    clean_attendees = [e.strip() for e in (attendees or []) if e and "@" in e]
    if clean_attendees:
        event_body["attendees"] = [{"email": email} for email in clean_attendees]

    insert_kwargs: dict = {"calendarId": "primary", "body": event_body}
    if clean_attendees:
        insert_kwargs["sendUpdates"] = "all"
    if add_meet_link:
        event_body["conferenceData"] = {
            "createRequest": {
                "requestId": f"echonote-{uuid.uuid4().hex[:12]}",
                "conferenceSolutionKey": {"type": "hangoutsMeet"},
            }
        }
        insert_kwargs["conferenceDataVersion"] = 1

    try:
        created = service.events().insert(**insert_kwargs).execute()
    except RefreshError as exc:
        user.google_access_token = ""
        user.google_refresh_token = ""
        user.google_token_expiry = None
        db.commit()
        raise GoogleAuthExpiredError(
            "Your Google Calendar login has expired or been revoked. Please Logout and Sign in with Google again."
        ) from exc
    except HttpError as exc:
        raise RuntimeError(f"Google Calendar API error ({exc.resp.status}): {exc._get_reason()}") from exc

    return {
        "status": "synced",
        "event_id": created.get("id", ""),
        "html_link": created.get("htmlLink", ""),
        "meet_link": created.get("hangoutLink", ""),
        "message": "Event added to your Google Calendar.",
    }
