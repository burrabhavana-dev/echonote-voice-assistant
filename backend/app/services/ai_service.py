import json
import logging
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
import httpx

from ..config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()


def _format_provider_error(exc: Exception) -> str:
    """Format an API exception concisely without ever leaking credentials."""
    if isinstance(exc, httpx.HTTPStatusError):
        body = exc.response.text.replace("\n", " ")[:180]
        return f"HTTP {exc.response.status_code}: {body}"
    return f"{type(exc).__name__}: {str(exc)[:180]}"


async def transcribe_audio(file_path: Path, hint_transcript: str = "") -> tuple[str, str]:
    """
    Transcribe audio using Groq Whisper API.
    Returns (transcript, provider_used).
    Falls back to hint_transcript / offline notice if GROQ_API_KEY is not set.
    """
    if settings.groq_api_key:
        url = "https://api.groq.com/openai/v1/audio/transcriptions"
        headers = {"Authorization": f"Bearer {settings.groq_api_key}"}
        try:
            async with httpx.AsyncClient(timeout=90.0) as client:
                with open(file_path, "rb") as audio_file:
                    files = {"file": (file_path.name, audio_file, "audio/webm")}
                    data = {
                        "model": settings.groq_whisper_model,
                        "response_format": "json",
                    }
                    resp = await client.post(url, headers=headers, files=files, data=data)
                    if resp.status_code == 200:
                        text = resp.json().get("text", "").strip()
                        if text:
                            return text, f"groq:{settings.groq_whisper_model}"
                    logger.warning("Groq Whisper returned HTTP %s: %s", resp.status_code, resp.text[:180])
        except httpx.HTTPError as exc:
            logger.warning("Groq Whisper failed: %s", _format_provider_error(exc))

    if hint_transcript.strip():
        return hint_transcript.strip(), "browser-speech-fallback"

    return (
        "Demo transcript: Recording captured successfully. Configure GROQ_API_KEY in backend/.env for Whisper transcription.",
        "offline-demo",
    )


def _extract_json_block(raw: str) -> dict[str, Any]:
    raw = raw.strip()
    match = re.search(r"\{.*\}", raw, re.DOTALL)
    if not match:
        raise ValueError("No JSON object found in LLM output")
    return json.loads(match.group(0))


async def _call_gemini(prompt: str, json_mode: bool = False) -> str:
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{settings.gemini_model}:generateContent?key={settings.gemini_api_key}"
    )
    payload: dict[str, Any] = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.2},
    }
    if json_mode:
        payload["generationConfig"]["responseMimeType"] = "application/json"

    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(url, json=payload)
        resp.raise_for_status()
        data = resp.json()
        return data["candidates"][0]["content"]["parts"][0]["text"]


async def _call_groq_llm(prompt: str, json_mode: bool = False) -> str:
    url = "https://api.groq.com/openai/v1/chat/completions"
    headers = {
        "Authorization": f"Bearer {settings.groq_api_key}",
        "Content-Type": "application/json",
    }
    payload: dict[str, Any] = {
        "model": settings.groq_llm_model,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.2,
    }
    if json_mode:
        payload["response_format"] = {"type": "json_object"}

    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(url, headers=headers, json=payload)
        resp.raise_for_status()
        data = resp.json()
        return data["choices"][0]["message"]["content"]


async def analyze_transcript(
    transcript: str,
    reference_iso: str | None = None,
    timezone_name: str = "UTC",
) -> dict[str, Any]:
    """
    Summarize transcript, extract key points to notify, and detect any calendar appointments.
    Returns structured dict: {title, summary, main_points, calendar_events, provider}.
    """
    now_iso = reference_iso or datetime.now(timezone.utc).isoformat()
    prompt = f"""You are an AI assistant analyzing a voice recording transcript.
Current reference UTC datetime: {now_iso}
User's local timezone: {timezone_name}

Transcript:
\"\"\"{transcript}\"\"\"

Return a strict JSON object with these exact keys:
- "title": short 3-7 word title for this recording
- "summary": concise 2-3 sentence summary grounded ONLY in the transcript
- "main_points": array of 2-5 short bullet strings highlighting important points or notifications from the recording
- "calendar_events": array of any scheduled meetings, appointments, or reminders mentioned. Each item must have:
  - "title": appropriate event name
  - "start_iso": ISO-8601 datetime string in the user's local timezone ({timezone_name}) with offset (e.g. "2026-12-20T15:00:00+05:30" or "2026-12-20T15:00:00Z")
  - "end_iso": ISO-8601 datetime string (default 1 hour after start if duration not stated)
  - "description": brief context
  - "source_quote": exact phrase from transcript that mentions this appointment
  - "attendees": array of any attendee email addresses explicitly mentioned in the transcript (empty array [] if none)
  - "add_meet_link": boolean (true if the user mentions Google Meet, video call, online meeting, or virtual call; otherwise false)

If no appointment is mentioned, return "calendar_events": [].
"""
    errors: list[str] = []
    if settings.gemini_api_key:
        try:
            raw = await _call_gemini(prompt, json_mode=True)
            parsed = _extract_json_block(raw)
            parsed["provider"] = f"gemini:{settings.gemini_model}"
            return parsed
        except Exception as exc:
            msg = _format_provider_error(exc)
            logger.warning("Gemini analyze_transcript failed: %s", msg)
            errors.append(f"gemini: {msg}")

    if settings.groq_api_key:
        try:
            raw = await _call_groq_llm(prompt, json_mode=True)
            parsed = _extract_json_block(raw)
            parsed["provider"] = f"groq:{settings.groq_llm_model}"
            return parsed
        except Exception as exc:
            msg = _format_provider_error(exc)
            logger.warning("Groq analyze_transcript failed: %s", msg)
            errors.append(f"groq: {msg}")

    fallback = _offline_rule_analyze(transcript, now_iso)
    if errors:
        fallback["fallback_reason"] = " | ".join(errors)
    return fallback


def _offline_rule_analyze(transcript: str, reference_iso: str) -> dict[str, Any]:
    """Deterministic local analyzer used when no external LLM API keys are configured."""
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", transcript.strip()) if s.strip()]
    summary = " ".join(sentences[:2]) if sentences else transcript[:200]
    main_points = sentences[:4] if sentences else ["Recording saved."]

    events: list[dict[str, str]] = []
    schedule_pattern = re.compile(
        r"\b(meet|meeting|appointment|schedule|call|sync|dentist|doctor|interview|demo)\b",
        re.IGNORECASE,
    )
    time_pattern = re.compile(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b", re.IGNORECASE)

    base_dt = datetime.fromisoformat(reference_iso.replace("Z", "+00:00"))
    for sent in sentences:
        if schedule_pattern.search(sent):
            hour, minute = 10, 0
            tm = time_pattern.search(sent)
            if tm:
                hour = int(tm.group(1))
                minute = int(tm.group(2) or 0)
                ampm = tm.group(3).lower()
                if ampm == "pm" and hour != 12:
                    hour += 12
                elif ampm == "am" and hour == 12:
                    hour = 0

            day_offset = 1 if "tomorrow" in sent.lower() else 0
            start_dt = (base_dt + timedelta(days=day_offset)).replace(
                hour=hour, minute=minute, second=0, microsecond=0
            )
            end_dt = start_dt + timedelta(hours=1)
            title = "Scheduled Appointment"
            if "dentist" in sent.lower():
                title = "Dentist Appointment"
            elif "doctor" in sent.lower():
                title = "Doctor Appointment"
            elif "interview" in sent.lower():
                title = "Interview"
            elif "demo" in sent.lower():
                title = "Project Demo"
            elif "meeting" in sent.lower() or "sync" in sent.lower():
                title = "Team Sync Meeting"

            events.append(
                {
                    "title": title,
                    "start_iso": start_dt.isoformat(),
                    "end_iso": end_dt.isoformat(),
                    "description": f"Extracted from recording: {sent}",
                    "source_quote": sent,
                }
            )

    title = "Voice Note Summary"
    if sentences:
        words = sentences[0].split()[:6]
        title = " ".join(words).rstrip(".,!?")

    return {
        "title": title or "Voice Note",
        "summary": summary,
        "main_points": main_points,
        "calendar_events": events,
        "provider": "offline-rule-engine",
    }


async def answer_user_question(question: str, recordings_context: list[dict[str, str]]) -> dict[str, str]:
    """Answer a user voice/text command using their recordings context or general knowledge."""
    context_text = "\n\n".join(
        f"[{r['created_at']}] {r['title']}\nSummary: {r['summary']}\nTranscript: {r['transcript'][:1500]}"
        for r in recordings_context[:5]
    )
    prompt = f"""You are EchoNote, a helpful voice-enabled AI assistant.
Answer the user's question concisely and accurately. If the question refers to their recordings, use the context below.

IMPORTANT CAPABILITY: EchoNote DOES support scheduling Google Calendar events, sending guest email invites, setting reminder alerts, and creating Google Meet links through a confirmation card displayed right below your reply.
If the user asks to schedule a meeting or set a reminder, NEVER say you cannot schedule events or that they must set it up manually. Instead, briefly confirm the details and tell them to review the confirmation card below and click "Confirm & Add".

User's Recent Recordings:
{context_text if context_text else "No recordings yet."}

User Question: {question}
"""
    errors: list[str] = []
    if settings.gemini_api_key:
        try:
            ans = await _call_gemini(prompt, json_mode=False)
            return {"answer": ans.strip(), "provider": f"gemini:{settings.gemini_model}"}
        except Exception as exc:
            msg = _format_provider_error(exc)
            logger.warning("Gemini answer_user_question failed: %s", msg)
            errors.append(f"gemini: {msg}")

    if settings.groq_api_key:
        try:
            ans = await _call_groq_llm(prompt, json_mode=False)
            return {"answer": ans.strip(), "provider": f"groq:{settings.groq_llm_model}"}
        except Exception as exc:
            msg = _format_provider_error(exc)
            logger.warning("Groq answer_user_question failed: %s", msg)
            errors.append(f"groq: {msg}")

    fallback_reason = " | ".join(errors) if errors else "no API keys configured"
    if recordings_context:
        latest = recordings_context[0]
        return {
            "answer": (
                f"Offline fallback ({fallback_reason}). Based on your latest recording "
                f"'{latest['title']}': {latest['summary']}"
            ),
            "provider": "offline-fallback",
            "fallback_reason": fallback_reason,
        }
    return {
        "answer": f"Offline fallback ({fallback_reason}). Configure valid GEMINI_API_KEY or GROQ_API_KEY in backend/.env to enable full AI Q&A.",
        "provider": "offline-fallback",
        "fallback_reason": fallback_reason,
    }
