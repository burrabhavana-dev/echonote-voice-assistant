import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

# Ensure backend/ is importable
BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_voicenotes.db")
os.environ.setdefault("STORAGE_DIR", str(BACKEND_DIR / "test_storage"))

from app.main import app  # noqa: E402
from app.database import Base, engine  # noqa: E402


@pytest.fixture(autouse=True)
def reset_db():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    yield


client = TestClient(app)


def test_health():
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"


def test_auth_and_consent_and_ownership_and_deletion():
    # Unauthenticated blocked
    assert client.get("/api/recordings").status_code == 401

    # Login User A & User B
    tok_a = client.post("/api/auth/email-login", json={"email": "alice@example.com"}).json()[
        "access_token"
    ]
    tok_b = client.post("/api/auth/email-login", json={"email": "bob@example.com"}).json()[
        "access_token"
    ]
    headers_a = {"Authorization": f"Bearer {tok_a}"}
    headers_b = {"Authorization": f"Bearer {tok_b}"}

    # Consent gate enforced
    bad = client.post(
        "/api/recordings",
        headers=headers_a,
        files={"audio": ("test.webm", b"RIFFdemo", "audio/webm")},
        data={"duration_seconds": "5", "consent_confirmed": "false"},
    )
    assert bad.status_code == 400

    # Valid upload with appointment phrase
    ok = client.post(
        "/api/recordings",
        headers=headers_a,
        files={"audio": ("meeting.webm", b"RIFFdemoaudio", "audio/webm")},
        data={
            "duration_seconds": "12",
            "consent_confirmed": "true",
            "consent_statement": "I am recording openly.",
            "hint_transcript": "Let's schedule a team sync meeting tomorrow at 3 pm to review the launch.",
        },
    )
    assert ok.status_code == 200
    rec = ok.json()["recording"]
    rec_id = rec["id"]
    assert len(rec["calendar_drafts"]) >= 1
    assert rec["calendar_drafts"][0]["status"] == "pending"

    # Cross-user isolation
    assert client.get(f"/api/recordings/{rec_id}/pdf", headers=headers_b).status_code == 404
    assert client.delete(f"/api/recordings/{rec_id}", headers=headers_b).status_code == 404

    # PDF generation & download
    pdf_resp = client.get(f"/api/recordings/{rec_id}/pdf", headers=headers_a)
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"] == "application/pdf"

    # Calendar confirmation
    draft_id = rec["calendar_drafts"][0]["id"]
    conf = client.post(
        f"/api/calendar/drafts/{draft_id}/confirm",
        headers=headers_a,
        json={},
    )
    assert conf.status_code == 200
    assert conf.json()["status"] == "confirmed"

    # Q&A assistant
    qa = client.post(
        "/api/assistant/ask",
        headers=headers_a,
        json={"question": "What meeting did we schedule?"},
    )
    assert qa.status_code == 200
    assert "answer" in qa.json()

    # Permanent deletion removes DB row & files
    del_resp = client.delete(f"/api/recordings/{rec_id}", headers=headers_a)
    assert del_resp.status_code == 200
    assert del_resp.json()["deleted"] is True
    assert client.get(f"/api/recordings/{rec_id}/audio", headers=headers_a).status_code == 404
