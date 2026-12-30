import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AudioLines,
  Calendar,
  Check,
  Download,
  FileAudio,
  LayoutDashboard,
  LogOut,
  Mail,
  MessageSquare,
  Mic,
  MicOff,
  Moon,
  Search,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  Square,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { api, getToken, setToken } from './api';
import { useVoiceEngine } from './hooks/useVoiceEngine';

function AudioVisualizer({ level, active, recording }) {
  const weights = [0.35, 0.55, 0.78, 0.92, 0.65, 1, 0.82, 0.58, 0.95, 0.72, 0.48, 0.86, 0.62, 0.9, 0.52, 0.75, 0.4];
  return (
    <div className="visualizer" aria-label="Live audio level visualizer">
      {weights.map((w, i) => {
        const base = active ? Math.max(8, level * w * 0.48) : 6;
        const height = Math.min(44, Math.max(6, base));
        return (
          <div
            key={i}
            className={`vis-bar ${recording ? 'recording' : ''}`}
            style={{
              height: `${height}px`,
              opacity: active ? 0.55 + Math.min(0.45, level / 120) : 0.28,
            }}
          />
        );
      })}
    </div>
  );
}

export default function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem('echonote_theme') || 'dark');
  const [activeTab, setActiveTab] = useState('overview');
  const [user, setUser] = useState(null);
  const [emailInput, setEmailInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [recordings, setRecordings] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [quota, setQuota] = useState(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Keywords
  const [wakeInput, setWakeInput] = useState('hey nova');
  const [stopInput, setStopInput] = useState('stop recording');

  // Consent Gate
  const [showConsentModal, setShowConsentModal] = useState(false);
  const [consentText, setConsentText] = useState(
    'I am openly recording this conversation with EchoNote.'
  );

  // Command Mic / Q&A
  const userTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const [question, setQuestion] = useState('');
  const [qaHistory, setQaHistory] = useState([]);
  const [reminderMinutes, setReminderMinutes] = useState(30);
  const [eventExtras, setEventExtras] = useState({});
  const [asking, setAsking] = useState(false);
  const [listeningCmd, setListeningCmd] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(
    () => localStorage.getItem('echonote_speak_replies') === 'true'
  );
  const [cmdRecRef] = useState({ current: null });
  const [audioUrls, setAudioUrls] = useState({});

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('echonote_theme', theme);
  }, [theme]);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  const refreshData = useCallback(async () => {
    try {
      const me = await api.getMe();
      setUser(me);
      setWakeInput(me.wake_keyword);
      setStopInput(me.stop_keyword);
      const data = await api.listRecordings();
      setRecordings(data.recordings);
      setQuota(data.quota);
    } catch {
      setToken('');
      setUser(null);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('token');
    if (urlToken) {
      setToken(urlToken);
      window.history.replaceState({}, '', '/');
    }
    if (getToken()) {
      refreshData();
    }
  }, [refreshData]);

  const handleRecordingComplete = useCallback(
    async ({ blob, durationSeconds, hintTranscript }) => {
      setStatusMsg('Transcribing, summarizing, and checking for calendar events...');
      setErrorMsg('');
      try {
        await api.uploadRecording({
          blob,
          durationSeconds,
          consentConfirmed: true,
          consentStatement: consentText,
          hintTranscript,
        });
        setStatusMsg('Recording processed and saved!');
        await refreshData();
        setActiveTab('recordings');
      } catch (err) {
        setErrorMsg(err.message);
      }
    },
    [consentText, refreshData]
  );

  const engine = useVoiceEngine({
    wakeKeyword: user?.wake_keyword || wakeInput,
    stopKeyword: user?.stop_keyword || stopInput,
    onWakeTriggered: () => {
      setShowConsentModal(true);
    },
    onRecordingComplete: handleRecordingComplete,
  });

  const pendingDraftsCount = useMemo(
    () =>
      recordings.reduce(
        (acc, r) => acc + (r.calendar_drafts || []).filter((d) => d.status === 'pending').length,
        0
      ),
    [recordings]
  );

  const filteredRecordings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return recordings;
    return recordings.filter(
      (r) =>
        (r.title || '').toLowerCase().includes(q) ||
        (r.summary || '').toLowerCase().includes(q) ||
        (r.transcript || '').toLowerCase().includes(q)
    );
  }, [recordings, searchQuery]);

  const handleEmailLogin = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    try {
      const res = await api.emailLogin(emailInput, nameInput);
      setToken(res.access_token);
      await refreshData();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMsg('');
    try {
      const { auth_url } = await api.getGoogleAuthUrl();
      window.location.href = auth_url;
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleSaveKeywords = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    try {
      const updated = await api.updateKeywords(wakeInput, stopInput);
      setUser(updated);
      setStatusMsg('Wake and stop keywords updated.');
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleStartWithConsent = async () => {
    if (!engine.standbyActive) {
      await engine.startStandby();
    }
    setShowConsentModal(true);
  };

  const confirmConsentAndRecord = () => {
    setShowConsentModal(false);
    engine.startRecordingNow();
  };

  const handleAsk = async (textToAsk) => {
    const q = (textToAsk ?? question).trim();
    if (!q) return;
    setAsking(true);
    setErrorMsg('');
    try {
      const res = await api.askAssistant(q, userTimezone);
      setQaHistory((prev) => [
        { q, a: res.answer, provider: res.provider, suggested_events: res.suggested_events || [] },
        ...prev,
      ]);
      setQuestion('');
      if (speakReplies && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(res.answer);
        window.speechSynthesis.speak(utter);
      }
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setAsking(false);
    }
  };

  const handleVoiceCommand = () => {
    if (listeningCmd && cmdRecRef.current) {
      try {
        cmdRecRef.current.stop();
      } catch {
        // ignore
      }
      return;
    }

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      setErrorMsg('Browser SpeechRecognition is only supported in Chrome/Edge.');
      return;
    }

    setErrorMsg('');
    setStatusMsg('Listening for your voice command... speak now.');
    const wasStandby = engine.standbyActive;
    if (wasStandby) {
      engine.pauseRecognition();
    }

    const startRec = () => {
      const rec = new SpeechRec();
      rec.lang = 'en-US';
      rec.interimResults = true;
      rec.continuous = false;
      cmdRecRef.current = rec;
      let capturedFinal = '';

      rec.onstart = () => setListeningCmd(true);

      rec.onresult = (e) => {
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const chunk = e.results[i][0].transcript;
          if (e.results[i].isFinal) {
            capturedFinal += ' ' + chunk;
          } else {
            interim += chunk;
          }
        }
        const display = (capturedFinal + ' ' + interim).trim();
        if (display) setQuestion(display);
      };

      rec.onerror = (e) => {
        const msgMap = {
          'not-allowed': 'Microphone permission denied. Allow mic access in Chrome/Edge settings.',
          'no-speech': 'No speech detected. Try speaking closer to the mic.',
          'audio-capture': 'No microphone found on this device.',
          network: 'Browser speech service network error.',
        };
        if (e.error !== 'aborted') {
          setErrorMsg(msgMap[e.error] || `Voice command error: ${e.error}`);
        }
        setStatusMsg('');
      };

      rec.onend = () => {
        setListeningCmd(false);
        cmdRecRef.current = null;
        if (wasStandby) {
          engine.resumeRecognition();
        }
        const finalText = capturedFinal.trim();
        if (finalText) {
          setQuestion(finalText);
          setStatusMsg('Voice captured. Review or edit, then click Ask (or press Enter).');
        } else {
          setStatusMsg('');
        }
      };

      try {
        rec.start();
      } catch (err) {
        setListeningCmd(false);
        setErrorMsg(`Could not start mic: ${err.message}`);
        if (wasStandby) engine.resumeRecognition();
      }
    };

    if (wasStandby) {
      setTimeout(startRec, 300);
    } else {
      startRec();
    }
  };

  const handlePlayAudio = async (id) => {
    if (audioUrls[id]) return;
    try {
      const url = await api.fetchAudioBlobUrl(id);
      setAudioUrls((prev) => ({ ...prev, [id]: url }));
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleConfirmCalendar = async (draftId) => {
    setErrorMsg('');
    try {
      const res = await api.confirmCalendarDraft(draftId, {
        reminder_minutes: reminderMinutes,
        timezone_name: userTimezone,
      });
      setStatusMsg(res.message);
      await refreshData();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleConfirmDirectEvent = async (qaIndex, evIndex, ev) => {
    setErrorMsg('');
    const key = `${qaIndex}-${evIndex}`;
    const extra = eventExtras[key] || {};
    const attendeesRaw = extra.attendeesText ?? (ev.attendees || []).join(', ');
    const attendees = attendeesRaw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.includes('@'));
    const addMeet = extra.addMeet ?? Boolean(ev.add_meet_link);
    try {
      const res = await api.createCalendarEvent({
        title: ev.title,
        start_iso: ev.start_iso,
        end_iso: ev.end_iso,
        description: ev.description || '',
        reminder_minutes: reminderMinutes,
        timezone_name: userTimezone,
        attendees,
        add_meet_link: addMeet,
      });
      setStatusMsg(`${res.message} (${userTimezone}, alert: ${reminderMinutes} min before)`);
      setQaHistory((prev) =>
        prev.map((item, i) =>
          i === qaIndex
            ? {
                ...item,
                suggested_events: item.suggested_events.map((e, j) =>
                  j === evIndex
                    ? {
                        ...e,
                        status: 'confirmed',
                        meet_link: res.meet_link || '',
                        html_link: res.html_link || '',
                      }
                    : e
                ),
              }
            : item
        )
      );
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleDismissCalendar = async (draftId) => {
    await api.dismissCalendarDraft(draftId);
    await refreshData();
  };

  const handleEmailPdf = async (id) => {
    setErrorMsg('');
    try {
      const res = await api.emailPdf(id);
      setStatusMsg(res.message);
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Permanently delete this recording, audio, transcript, and PDF?')) return;
    await api.deleteRecording(id);
    setStatusMsg('Recording and all associated files permanently deleted.');
    await refreshData();
  };

  const toggleSpeakReplies = () => {
    const next = !speakReplies;
    setSpeakReplies(next);
    localStorage.setItem('echonote_speak_replies', String(next));
    if (!next && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  };

  const renderRecordingCard = (rec) => (
    <div className="card card-interactive" key={rec.id}>
      <div className="between">
        <div>
          <h3 style={{ margin: 0, fontSize: 17 }}>{rec.title}</h3>
          <div className="row" style={{ marginTop: 6, gap: 8 }}>
            <span className="muted">{new Date(rec.created_at).toLocaleString()}</span>
            <span className="badge">{rec.duration_seconds}s</span>
            <span className="badge badge-accent">{rec.processing_ms} ms</span>
          </div>
        </div>
        <div className="row">
          <button className="btn-secondary" onClick={() => handlePlayAudio(rec.id)}>
            <Volume2 size={14} /> Audio
          </button>
          <button className="btn-secondary" onClick={() => api.downloadPdf(rec.id, rec.title)}>
            <Download size={14} /> PDF
          </button>
          <button className="btn-primary" onClick={() => handleEmailPdf(rec.id)}>
            <Mail size={14} /> Email
          </button>
          <button className="btn-danger btn-icon" onClick={() => handleDelete(rec.id)} title="Delete permanently">
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {audioUrls[rec.id] && (
        <audio controls src={audioUrls[rec.id]} style={{ width: '100%', marginTop: 12 }} />
      )}

      <div style={{ marginTop: 14 }}>
        <div className="muted" style={{ fontWeight: 600, marginBottom: 4 }}>
          Summary
        </div>
        <p style={{ margin: '0 0 10px', fontSize: 14 }}>{rec.summary}</p>
        {rec.main_points?.length > 0 && (
          <>
            <div className="muted" style={{ fontWeight: 600, marginBottom: 4 }}>
              Main Points
            </div>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5 }}>
              {rec.main_points.map((pt, i) => (
                <li key={i} style={{ marginBottom: 3 }}>
                  {pt}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {rec.calendar_drafts?.length > 0 && (
        <div style={{ marginTop: 12 }}>
          {rec.calendar_drafts.map((draft) => (
            <div key={draft.id} className="event-card">
              <div className="between">
                <div className="row">
                  <Calendar size={15} color="#38bdf8" />
                  <strong style={{ fontSize: 13.5 }}>{draft.title}</strong>
                  <span className={`badge ${draft.status === 'confirmed' ? 'badge-live' : ''}`}>
                    {draft.status.toUpperCase()}
                  </span>
                </div>
                {draft.status === 'pending' && (
                  <div className="row">
                    <button
                      className="btn-success"
                      style={{ fontSize: 12, padding: '6px 10px' }}
                      onClick={() => handleConfirmCalendar(draft.id)}
                    >
                      <Check size={13} /> Confirm &amp; Add
                    </button>
                    <button
                      className="btn-secondary"
                      style={{ fontSize: 12, padding: '6px 10px' }}
                      onClick={() => handleDismissCalendar(draft.id)}
                    >
                      <X size={13} /> Dismiss
                    </button>
                  </div>
                )}
              </div>
              <div className="muted" style={{ fontSize: 12, marginTop: 5 }}>
                {draft.start_iso} → {draft.end_iso}
              </div>
              {draft.source_quote && (
                <div className="muted" style={{ fontStyle: 'italic', fontSize: 12, marginTop: 3 }}>
                  &ldquo;{draft.source_quote}&rdquo;
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  // Login Screen
  if (!user) {
    return (
      <div className="login-shell">
        <div className="login-card">
          <div className="between" style={{ marginBottom: 18 }}>
            <div className="row">
              <div className="brand-mark">
                <AudioLines size={20} />
              </div>
              <div>
                <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.02em' }}>EchoNote</div>
                <div className="brand-sub">Voice AI Studio &amp; Calendar Assistant</div>
              </div>
            </div>
            <button
              className="btn-secondary btn-icon"
              onClick={toggleTheme}
              title="Toggle light/dark mode"
            >
              {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
            </button>
          </div>

          <p className="muted" style={{ marginTop: 0, marginBottom: 18 }}>
            Record with custom wake words, summarize meetings with Gemini/Groq, schedule Google Meet invites, and email PDF reports.
          </p>

          {errorMsg && (
            <div className="toast toast-error" style={{ marginBottom: 12 }}>
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="button"
            className="btn-primary"
            style={{ width: '100%', padding: '11px 14px', marginBottom: 14 }}
            onClick={handleGoogleLogin}
          >
            <Calendar size={16} /> Sign in with Google (Live Calendar &amp; Meet)
          </button>

          <div className="muted" style={{ textAlign: 'center', margin: '10px 0', fontSize: 12 }}>
            or continue with email (demo calendar)
          </div>

          <form onSubmit={handleEmailLogin} style={{ display: 'grid', gap: 10 }}>
            <input
              type="email"
              required
              placeholder="Email address"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
            />
            <input
              type="text"
              placeholder="Your name (optional)"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
            />
            <button type="submit" className="btn-secondary" style={{ width: '100%' }}>
              Sign in with Email
            </button>
          </form>
        </div>
      </div>
    );
  }

  const userInitial = (user.name || user.email || 'U')[0].toUpperCase();

  return (
    <div className="app-shell">
      {/* Sidebar */}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <AudioLines size={19} />
          </div>
          <div>
            <div className="brand-title">EchoNote</div>
            <div className="brand-sub">Voice AI Studio</div>
          </div>
        </div>

        <nav className="nav-list">
          <button
            className={`nav-btn ${activeTab === 'overview' ? 'active' : ''}`}
            onClick={() => setActiveTab('overview')}
          >
            <LayoutDashboard size={16} /> Overview
          </button>
          <button
            className={`nav-btn ${activeTab === 'assistant' ? 'active' : ''}`}
            onClick={() => setActiveTab('assistant')}
          >
            <MessageSquare size={16} /> Assistant
            {qaHistory.length > 0 && <span className="nav-pill">{qaHistory.length}</span>}
          </button>
          <button
            className={`nav-btn ${activeTab === 'recordings' ? 'active' : ''}`}
            onClick={() => setActiveTab('recordings')}
          >
            <FileAudio size={16} /> Recordings
            {recordings.length > 0 && <span className="nav-pill">{recordings.length}</span>}
          </button>
          <button
            className={`nav-btn ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            <Settings size={16} /> Settings
          </button>
        </nav>

        <div className="sidebar-footer">
          <button className="btn-secondary" onClick={toggleTheme} style={{ justifyContent: 'flex-start' }}>
            {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
            {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
          </button>

          <div className="user-chip">
            <div className="avatar">{userInitial}</div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {user.name || 'User'}
              </div>
              <div className="muted" style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {user.email}
              </div>
            </div>
          </div>

          <button
            className="btn-secondary"
            style={{ justifyContent: 'flex-start' }}
            onClick={() => {
              engine.stopStandby();
              setToken('');
              setUser(null);
            }}
          >
            <LogOut size={15} /> Logout
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <main className="main-area">
        {statusMsg && (
          <div className="toast toast-info">
            <span>{statusMsg}</span>
            <button
              className="btn-secondary btn-icon"
              style={{ padding: '3px 6px' }}
              onClick={() => setStatusMsg('')}
            >
              <X size={13} />
            </button>
          </div>
        )}
        {errorMsg && (
          <div className="toast toast-error">
            <span>{errorMsg}</span>
            <button
              className="btn-secondary btn-icon"
              style={{ padding: '3px 6px' }}
              onClick={() => setErrorMsg('')}
            >
              <X size={13} />
            </button>
          </div>
        )}

        {/* OVERVIEW TAB */}
        {activeTab === 'overview' && (
          <>
            <div className="page-header">
              <div>
                <h1 className="page-title">Studio Overview</h1>
                <div className="muted">
                  Minimized-safe voice capture, AI summaries, and Google Calendar automation.
                </div>
              </div>
              <span className={`badge ${user.google_calendar_connected ? 'badge-live' : ''}`}>
                <Calendar size={12} />
                {user.google_calendar_connected ? 'Google Calendar Connected' : 'Demo Calendar Mode'}
              </span>
            </div>

            <div className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">
                  <FileAudio size={14} /> Total Recordings
                </div>
                <div className="kpi-value">{recordings.length}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">
                  <Sparkles size={14} /> Daily Quota Used
                </div>
                <div className="kpi-value">
                  {quota ? `${quota.recordings_today}/${quota.max_recordings_per_day}` : '—'}
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">
                  <Calendar size={14} /> Pending Events
                </div>
                <div className="kpi-value">{pendingDraftsCount}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">
                  <Mic size={14} /> Wake Keyword
                </div>
                <div className="kpi-value" style={{ fontSize: 18 }}>
                  &ldquo;{user.wake_keyword}&rdquo;
                </div>
              </div>
            </div>

            {/* Hero Live Studio Recorder */}
            <div className="card card-hero">
              <div className="between" style={{ marginBottom: 14 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 20 }}>Live Voice Recorder</h2>
                  <div className="muted">
                    Wake word: <strong>&ldquo;{user.wake_keyword}&rdquo;</strong> • Stop word:{' '}
                    <strong>&ldquo;{user.stop_keyword}&rdquo;</strong>
                  </div>
                </div>
                <span
                  className={`badge ${
                    engine.recording ? 'badge-rec' : engine.standbyActive ? 'badge-live' : ''
                  }`}
                >
                  {engine.recording
                    ? '● RECORDING'
                    : engine.standbyActive
                    ? '● STANDBY (Minimized-Safe)'
                    : 'IDLE'}
                </span>
              </div>

              <AudioVisualizer
                level={engine.audioLevel}
                active={engine.standbyActive || engine.recording}
                recording={engine.recording}
              />

              {engine.lastHeard && (
                <div className="muted" style={{ marginTop: 10 }}>
                  Live heard: &ldquo;{engine.lastHeard}&rdquo;
                </div>
              )}

              <div className="row" style={{ marginTop: 16 }}>
                {!engine.standbyActive ? (
                  <button className="btn-primary" onClick={engine.startStandby}>
                    <Mic size={16} /> Enable Standby Listener
                  </button>
                ) : (
                  <button className="btn-secondary" onClick={engine.stopStandby}>
                    <MicOff size={16} /> Disable Standby
                  </button>
                )}

                {!engine.recording ? (
                  <button className="btn-success" onClick={handleStartWithConsent}>
                    <AudioLines size={16} /> Start Recording
                  </button>
                ) : (
                  <button className="btn-danger" onClick={engine.stopRecordingNow}>
                    <Square size={15} /> Stop &amp; Summarize
                  </button>
                )}

                <button
                  className="btn-secondary"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => setActiveTab('assistant')}
                >
                  <MessageSquare size={15} /> Open Assistant Chat
                </button>
              </div>
            </div>

            {/* Recent Recordings Preview */}
            <div className="between" style={{ margin: '22px 0 12px' }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>Recent Recordings</h2>
              {recordings.length > 0 && (
                <button className="btn-secondary" onClick={() => setActiveTab('recordings')}>
                  View All ({recordings.length})
                </button>
              )}
            </div>
            {recordings.length === 0 ? (
              <div className="card muted">
                No recordings yet. Enable Standby or click <strong>Start Recording</strong> above to create your first note.
              </div>
            ) : (
              recordings.slice(0, 2).map(renderRecordingCard)
            )}
          </>
        )}

        {/* ASSISTANT TAB */}
        {activeTab === 'assistant' && (
          <>
            <div className="page-header">
              <div>
                <h1 className="page-title">AI Command Assistant</h1>
                <div className="muted">
                  Ask about your recordings or schedule Google Calendar &amp; Meet invites ({userTimezone}).
                </div>
              </div>
              <button
                type="button"
                className={speakReplies ? 'btn-primary' : 'btn-secondary'}
                onClick={toggleSpeakReplies}
              >
                {speakReplies ? <Volume2 size={15} /> : <VolumeX size={15} />}
                Voice Reply: {speakReplies ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="card chat-panel">
              <div className="chat-feed">
                {qaHistory.length === 0 && (
                  <div className="muted" style={{ padding: '24px 8px', textAlign: 'center' }}>
                    Try asking: <em>&ldquo;Schedule a Google Meet call with Alex tomorrow at 4 pm, invite alex@example.com&rdquo;</em> or <em>&ldquo;Summarize my latest recording.&rdquo;</em>
                  </div>
                )}

                {qaHistory.map((item, idx) => (
                  <div key={idx} style={{ display: 'grid', gap: 8 }}>
                    <div className="chat-bubble chat-user">{item.q}</div>
                    <div className="chat-bubble chat-ai">
                      <div className="between" style={{ marginBottom: 4 }}>
                        <span className="badge badge-accent">
                          <Sparkles size={11} /> EchoNote
                        </span>
                        {item.provider && <span className="muted" style={{ fontSize: 11 }}>{item.provider}</span>}
                      </div>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{item.a}</div>

                      {item.suggested_events?.map((ev, evIdx) => {
                        const key = `${idx}-${evIdx}`;
                        const extra = eventExtras[key] || {};
                        const attendeesText = extra.attendeesText ?? (ev.attendees || []).join(', ');
                        const addMeet = extra.addMeet ?? Boolean(ev.add_meet_link);
                        return (
                          <div key={evIdx} className="event-card">
                            <div className="between">
                              <div className="row">
                                <Calendar size={14} color="#38bdf8" />
                                <strong style={{ fontSize: 13.5 }}>{ev.title}</strong>
                                <span className="badge">{userTimezone}</span>
                              </div>
                              {ev.status === 'confirmed' ? (
                                <span className="badge badge-live">ADDED TO CALENDAR</span>
                              ) : (
                                <div className="row">
                                  <select
                                    value={reminderMinutes}
                                    onChange={(e) => setReminderMinutes(Number(e.target.value))}
                                    style={{ width: 'auto', padding: '5px 8px', fontSize: 12 }}
                                  >
                                    <option value={10}>Alert: 10m before</option>
                                    <option value={30}>Alert: 30m before</option>
                                    <option value={60}>Alert: 1h before</option>
                                  </select>
                                  <button
                                    className="btn-success"
                                    style={{ fontSize: 12, padding: '6px 10px' }}
                                    onClick={() => handleConfirmDirectEvent(idx, evIdx, ev)}
                                  >
                                    <Check size={13} /> Confirm &amp; Add
                                  </button>
                                </div>
                              )}
                            </div>
                            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                              {ev.start_iso} → {ev.end_iso}
                            </div>

                            {ev.status !== 'confirmed' ? (
                              <div className="row" style={{ marginTop: 8 }}>
                                <input
                                  placeholder="Invite guests (comma-separated emails)"
                                  value={attendeesText}
                                  onChange={(e) =>
                                    setEventExtras((prev) => ({
                                      ...prev,
                                      [key]: { ...prev[key], attendeesText: e.target.value },
                                    }))
                                  }
                                  style={{ flex: 1, fontSize: 12, padding: '6px 9px' }}
                                />
                                <label
                                  className="muted"
                                  style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={addMeet}
                                    onChange={(e) =>
                                      setEventExtras((prev) => ({
                                        ...prev,
                                        [key]: { ...prev[key], addMeet: e.target.checked },
                                      }))
                                    }
                                    style={{ width: 'auto' }}
                                  />
                                  Google Meet
                                </label>
                              </div>
                            ) : (
                              <div className="row" style={{ marginTop: 8, gap: 12, fontSize: 12.5 }}>
                                {ev.meet_link && (
                                  <a
                                    href={ev.meet_link}
                                    target="_blank"
                                    rel="noreferrer"
                                    style={{ color: 'var(--accent)', fontWeight: 600 }}
                                  >
                                    Join Google Meet
                                  </a>
                                )}
                                {ev.html_link && (
                                  <a
                                    href={ev.html_link}
                                    target="_blank"
                                    rel="noreferrer"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    Open in Calendar
                                  </a>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              <div className="chat-composer">
                <input
                  placeholder="Speak or type your command, review it, then press Enter or Ask..."
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAsk()}
                />
                <button
                  className={listeningCmd ? 'btn-danger' : 'btn-secondary'}
                  onClick={handleVoiceCommand}
                  title={listeningCmd ? 'Stop listening' : 'Speak command'}
                >
                  {listeningCmd ? <MicOff size={15} /> : <Mic size={15} />}
                  {listeningCmd ? 'Listening...' : ''}
                </button>
                <button className="btn-primary" onClick={() => handleAsk()} disabled={asking}>
                  <Send size={15} /> {asking ? '...' : 'Ask'}
                </button>
              </div>
            </div>
          </>
        )}

        {/* RECORDINGS TAB */}
        {activeTab === 'recordings' && (
          <>
            <div className="page-header">
              <div>
                <h1 className="page-title">Saved Recordings</h1>
                <div className="muted">
                  Review transcripts, key points, calendar drafts, PDF exports, and permanent deletion.
                </div>
              </div>
              <div className="row" style={{ minWidth: 260 }}>
                <div style={{ position: 'relative', flex: 1 }}>
                  <Search
                    size={15}
                    style={{
                      position: 'absolute',
                      left: 11,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: 'var(--muted)',
                    }}
                  />
                  <input
                    placeholder="Search recordings..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    style={{ paddingLeft: 34 }}
                  />
                </div>
              </div>
            </div>

            {filteredRecordings.length === 0 ? (
              <div className="card muted">
                {searchQuery ? 'No recordings match your search.' : 'No recordings yet.'}
              </div>
            ) : (
              filteredRecordings.map(renderRecordingCard)
            )}
          </>
        )}

        {/* SETTINGS TAB */}
        {activeTab === 'settings' && (
          <>
            <div className="page-header">
              <div>
                <h1 className="page-title">Settings</h1>
                <div className="muted">Customize keywords, reminders, voice feedback, and appearance.</div>
              </div>
            </div>

            <div className="grid-2">
              <div className="card">
                <h3 style={{ marginTop: 0 }}>Wake &amp; Stop Keywords</h3>
                <form onSubmit={handleSaveKeywords} style={{ display: 'grid', gap: 12 }}>
                  <div>
                    <label className="muted">Wake Keyword</label>
                    <input value={wakeInput} onChange={(e) => setWakeInput(e.target.value)} />
                  </div>
                  <div>
                    <label className="muted">Stop Keyword</label>
                    <input value={stopInput} onChange={(e) => setStopInput(e.target.value)} />
                  </div>
                  <button type="submit" className="btn-primary">
                    Save Keywords
                  </button>
                </form>
              </div>

              <div className="card">
                <h3 style={{ marginTop: 0 }}>Preferences &amp; Integrations</h3>
                <div style={{ display: 'grid', gap: 14 }}>
                  <div>
                    <label className="muted">Default Google Calendar Reminder Alert</label>
                    <select
                      value={reminderMinutes}
                      onChange={(e) => setReminderMinutes(Number(e.target.value))}
                    >
                      <option value={10}>10 minutes before</option>
                      <option value={30}>30 minutes before</option>
                      <option value={60}>1 hour before</option>
                    </select>
                  </div>

                  <div className="between">
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>Voice Reply Readout</div>
                      <div className="muted">Speak assistant replies aloud</div>
                    </div>
                    <button
                      className={speakReplies ? 'btn-primary' : 'btn-secondary'}
                      onClick={toggleSpeakReplies}
                    >
                      {speakReplies ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  <div className="between">
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>Theme</div>
                      <div className="muted">Switch between dark studio and light workspace</div>
                    </div>
                    <button className="btn-secondary" onClick={toggleTheme}>
                      {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
                      {theme === 'dark' ? 'Light' : 'Dark'}
                    </button>
                  </div>

                  <div className="between">
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>Detected Timezone</div>
                      <div className="muted">{userTimezone}</div>
                    </div>
                    <span className={`badge ${user.google_calendar_connected ? 'badge-live' : ''}`}>
                      {user.google_calendar_connected ? 'Calendar Live' : 'Demo Mode'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </main>

      {/* Consent Gate Modal */}
      {showConsentModal && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="row" style={{ marginBottom: 10 }}>
              <ShieldAlert size={22} color="#f59e0b" />
              <h3 style={{ margin: 0 }}>Open Recording Consent Required</h3>
            </div>
            <p className="muted">
              Before recording begins, please openly announce to everyone present that you are recording this conversation.
            </p>
            <label className="muted">Spoken / Logged Consent Statement:</label>
            <textarea
              rows={2}
              value={consentText}
              onChange={(e) => setConsentText(e.target.value)}
              style={{ margin: '6px 0 14px' }}
            />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn-secondary" onClick={() => setShowConsentModal(false)}>
                Cancel
              </button>
              <button className="btn-success" onClick={confirmConsentAndRecord}>
                I Have Announced Openly — Start Recording
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
