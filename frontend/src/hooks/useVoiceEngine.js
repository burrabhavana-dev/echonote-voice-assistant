import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Manages:
 * 1. Always-active getUserMedia stream (keeps Chrome/Edge tab awake even when minimized).
 * 2. Live audio level metering via AudioContext + AnalyserNode.
 * 3. Hybrid SpeechRecognition keyword detector for wakeKeyword & stopKeyword.
 * 4. MediaRecorder capture until stopKeyword or manual stop.
 */
export function useVoiceEngine({ wakeKeyword, stopKeyword, onWakeTriggered, onRecordingComplete }) {
  const [standbyActive, setStandbyActive] = useState(false);
  const [recording, setRecording] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [lastHeard, setLastHeard] = useState('');
  const [speechSupported] = useState(
    () => Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
  );

  const streamRef = useRef(null);
  const audioCtxRef = useRef(null);
  const rafRef = useRef(null);
  const recognitionRef = useRef(null);
  const pausedForCommandRef = useRef(false);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const recStartRef = useRef(0);
  const liveTranscriptRef = useRef('');
  const recordingRef = useRef(false);
  const standbyRef = useRef(false);

  useEffect(() => {
    recordingRef.current = recording;
  }, [recording]);

  useEffect(() => {
    standbyRef.current = standbyActive;
  }, [standbyActive]);

  const startRecordingNow = useCallback(() => {
    if (!streamRef.current || recordingRef.current) return;
    chunksRef.current = [];
    liveTranscriptRef.current = '';
    const recorder = new MediaRecorder(streamRef.current, { mimeType: 'audio/webm' });
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorder.onstop = () => {
      const durationSeconds = Math.max(1, Math.round((Date.now() - recStartRef.current) / 1000));
      const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
      onRecordingComplete?.({
        blob,
        durationSeconds,
        hintTranscript: liveTranscriptRef.current.trim(),
      });
    };
    recStartRef.current = Date.now();
    recorder.start(1000);
    recorderRef.current = recorder;
    setRecording(true);
  }, [onRecordingComplete]);

  const stopRecordingNow = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setRecording(false);
  }, []);

  const startStandby = useCallback(async () => {
    if (standbyRef.current) return;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    streamRef.current = stream;

    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    audioCtxRef.current = ctx;

    const data = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      analyser.getByteFrequencyData(data);
      const avg = data.reduce((a, b) => a + b, 0) / data.length;
      setAudioLevel(Math.min(100, Math.round((avg / 128) * 100)));
      rafRef.current = requestAnimationFrame(tick);
    };
    tick();

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRec) {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';

      rec.onresult = (event) => {
        let latest = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const text = event.results[i][0].transcript.toLowerCase().trim();
          latest = text;
          if (event.results[i].isFinal && recordingRef.current) {
            liveTranscriptRef.current += ' ' + event.results[i][0].transcript;
          }
        }
        if (latest) {
          setLastHeard(latest);
          const wake = (wakeKeyword || '').toLowerCase().trim();
          const stop = (stopKeyword || '').toLowerCase().trim();
          if (!recordingRef.current && wake && latest.includes(wake)) {
            onWakeTriggered?.();
          } else if (recordingRef.current && stop && latest.includes(stop)) {
            stopRecordingNow();
          }
        }
      };

      rec.onend = () => {
        if (standbyRef.current && !pausedForCommandRef.current) {
          try {
            rec.start();
          } catch {
            // ignore restart race
          }
        }
      };

      try {
        rec.start();
      } catch {
        // ignore if already started
      }
      recognitionRef.current = rec;
    }

    setStandbyActive(true);
  }, [wakeKeyword, stopKeyword, onWakeTriggered, stopRecordingNow]);

  const stopStandby = useCallback(() => {
    setStandbyActive(false);
    if (recordingRef.current) stopRecordingNow();
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setAudioLevel(0);
  }, [stopRecordingNow]);

  const pauseRecognition = useCallback(() => {
    pausedForCommandRef.current = true;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
    }
  }, []);

  const resumeRecognition = useCallback(() => {
    pausedForCommandRef.current = false;
    if (standbyRef.current && recognitionRef.current) {
      setTimeout(() => {
        try {
          recognitionRef.current?.start();
        } catch {
          // ignore if already running
        }
      }, 250);
    }
  }, []);

  useEffect(() => {
    return () => stopStandby();
  }, [stopStandby]);

  return {
    standbyActive,
    recording,
    audioLevel,
    lastHeard,
    speechSupported,
    startStandby,
    stopStandby,
    startRecordingNow,
    stopRecordingNow,
    pauseRecognition,
    resumeRecognition,
  };
}
