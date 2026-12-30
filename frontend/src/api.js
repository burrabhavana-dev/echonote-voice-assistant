const API_BASE = '/api';

export function getToken() {
  return localStorage.getItem('echonote_token') || '';
}

export function setToken(token) {
  if (token) {
    localStorage.setItem('echonote_token', token);
  } else {
    localStorage.removeItem('echonote_token');
  }
}

async function request(path, options = {}) {
  const token = getToken();
  const headers = { ...(options.headers || {}) };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const resp = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (!resp.ok) {
    const data = await resp.json().catch(() => ({}));
    throw new Error(data.detail || `Request failed (${resp.status})`);
  }
  return resp;
}

export const api = {
  async emailLogin(email, name = '') {
    const res = await request('/auth/email-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, name }),
    });
    return res.json();
  },
  async getGoogleAuthUrl() {
    const res = await request('/auth/google/login');
    return res.json();
  },
  async getMe() {
    const res = await request('/auth/me');
    return res.json();
  },
  async updateKeywords(wake_keyword, stop_keyword) {
    const res = await request('/auth/keywords', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wake_keyword, stop_keyword }),
    });
    return res.json();
  },
  async listRecordings() {
    const res = await request('/recordings');
    return res.json();
  },
  async uploadRecording({ blob, durationSeconds, consentConfirmed, consentStatement, hintTranscript }) {
    const form = new FormData();
    form.append('audio', blob, 'recording.webm');
    form.append('duration_seconds', String(durationSeconds));
    form.append('consent_confirmed', String(consentConfirmed));
    form.append('consent_statement', consentStatement);
    form.append('hint_transcript', hintTranscript || '');
    const res = await request('/recordings', { method: 'POST', body: form });
    return res.json();
  },
  async fetchAudioBlobUrl(recordingId) {
    const res = await request(`/recordings/${recordingId}/audio`);
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },
  async downloadPdf(recordingId, title) {
    const res = await request(`/recordings/${recordingId}/pdf`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title || 'summary'}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  },
  async emailPdf(recordingId) {
    const res = await request(`/recordings/${recordingId}/email-pdf`, { method: 'POST' });
    return res.json();
  },
  async deleteRecording(recordingId) {
    const res = await request(`/recordings/${recordingId}`, { method: 'DELETE' });
    return res.json();
  },
  async createCalendarEvent(payload) {
    const res = await request('/calendar/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.json();
  },
  async confirmCalendarDraft(draftId, payload = {}) {
    const res = await request(`/calendar/drafts/${draftId}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.json();
  },
  async dismissCalendarDraft(draftId) {
    const res = await request(`/calendar/drafts/${draftId}/dismiss`, { method: 'POST' });
    return res.json();
  },
  async askAssistant(question, timezone_name = 'UTC') {
    const res = await request('/assistant/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question, timezone_name }),
    });
    return res.json();
  },
};
