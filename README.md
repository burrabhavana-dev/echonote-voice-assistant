# EchoNote — Voice-Activated AI Assistant (React + FastAPI)

A full-stack portfolio project featuring:
- **Email & Google OAuth2 Login** (with Google Calendar `offline` refresh token support)
- **Custom Wake & Stop Keywords** with an active `getUserMedia` + `AudioContext` standby stream designed to keep Chrome/Edge tabs awake when minimized
- **Open-Recording Consent Gate** requiring explicit confirmation before saving audio
- **AI Transcription, Summarization & Key Points** (Groq Whisper + Google Gemini free tiers, with offline fallback for local testing)
- **Human-in-the-Loop Google Calendar Sync** (extracts appointments and waits for user confirmation)
- **PDF Summary Generation & Email Delivery**
- **Full Data Ownership** (permanent deletion of DB rows, audio files, and PDFs)
- **Automated Evaluation Suite & Portfolio Report Generator**

---

## Developer Checklist (Important Reminders)
1. **Never expose API keys in React** — all keys live strictly in `backend/.env`.
2. **Free-tier quotas** — per-user daily limits (`MAX_RECORDINGS_PER_USER_PER_DAY`, `MAX_AUDIO_SECONDS_PER_USER_PER_DAY`) are enforced in FastAPI to protect shared free API keys.
3. **Google OAuth Verification** — for public users outside your Google Cloud test-user list, publish a Privacy Policy & Terms of Service and submit the `calendar.events` scope for verification.
4. **HTTPS in Production** — browsers require HTTPS for microphone access (`getUserMedia`) on non-localhost domains.

---

## Local Setup

### 1. Backend (FastAPI)
```powershell
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
uvicorn app.main:app --reload --port 8000
```

### 2. Frontend (React + Vite)
```powershell
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173` in Chrome or Edge.

### 3. Run Tests & Generate Portfolio Evaluation Report
```powershell
pytest backend/tests/test_system.py -v
python evaluation/run_evaluation.py
```
This generates `evaluation/EVALUATION_REPORT.md` and `evaluation/metrics.json` with verified metrics and ready-to-use Resume / LinkedIn / Portfolio bullet points.

### 4. Docker (Optional)
```powershell
docker compose up --build
```
