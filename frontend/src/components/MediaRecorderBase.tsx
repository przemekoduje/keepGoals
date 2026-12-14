import React, { useState, useRef, useEffect } from 'react';
import { uploadAudio, uploadVideo, uploadNotePhotos } from '../services/api';
import { Loader2, Video, Eye, Camera, X } from 'lucide-react';
import { GeminiLiveInspector } from './GeminiLiveInspector';

type MediaType = 'audio' | 'video';
type RecordState = 'inactive' | 'recording' | 'paused' | 'uploading';

interface LocalCapturedPhoto {
  id: string;
  blob: Blob;
  previewUrl: string;
  timestampSec: number;
}

interface MediaRecorderBaseProps {
  onUploadSuccess?: () => void;
  isOpenExternal?: boolean;
  onCloseExternal?: () => void;
}

// ─── Stała konfiguracja ────────────────────────────────────────────────────
const TIMESLICE_MS = 250; // granulacja chunk-ów MediaRecorder

/** Wybiera najlepszy obsługiwany MIME type audio dla MediaRecorder */
function bestAudioMime(): string {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  for (const t of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) return t;
  }
  return '';
}

export const MediaRecorderBase: React.FC<MediaRecorderBaseProps> = ({
  onUploadSuccess,
  isOpenExternal,
  onCloseExternal,
}) => {
  // ─── UI State ─────────────────────────────────────────────────────────────
  const [isOpen, setIsOpen]               = useState(false);
  const [isLiveInspectorOpen, setIsLiveInspectorOpen] = useState(false);
  const [mode, setMode]                   = useState<MediaType>('audio');
  const [recordState, setRecordState]     = useState<RecordState>('inactive');
  const [recordingTime, setRecordingTime] = useState(0);
  const [error, setError]                 = useState<string | null>(null);
  const [isVideoExpanded, setIsVideoExpanded] = useState(false);
  const [isWarmingUp, setIsWarmingUp]     = useState(false);
  const [audioLevel, setAudioLevel]       = useState(0);
  const [capturedPhotos, setCapturedPhotos] = useState<LocalCapturedPhoto[]>([]);
  const [isShutterFlash, setIsShutterFlash] = useState(false);
  const [uploadStatusText, setUploadStatusText] = useState('Wysyłanie...');

  // ─── Video refs ───────────────────────────────────────────────────────────
  const videoRecorderRef  = useRef<MediaRecorder | null>(null);
  const videoChunksRef    = useRef<Blob[]>([]);
  const videoStreamRef    = useRef<MediaStream | null>(null);
  const videoRef          = useRef<HTMLVideoElement>(null);
  const capturedPhotosRef = useRef<LocalCapturedPhoto[]>([]);
  const recordingTimeRef  = useRef<number>(0);

  // ─── Audio recorder refs ──────────────────────────────────────────────────
  const audioRecorderRef      = useRef<MediaRecorder | null>(null);
  const audioStreamRef        = useRef<MediaStream | null>(null);
  const mainChunksRef         = useRef<Blob[]>([]);

  // ─── Audio level analysis refs ────────────────────────────────────────────
  const audioCtxRef     = useRef<AudioContext | null>(null);
  const analyserRef     = useRef<AnalyserNode | null>(null);
  const animFrameRef    = useRef<number | null>(null);

  // ─── Timer / warmup ───────────────────────────────────────────────────────
  const timerRef        = useRef<number | null>(null);
  const warmupTimeoutRef = useRef<number | null>(null);
  const fileInputRef    = useRef<HTMLInputElement>(null);

  // ─── Obsługa pliku z dysku ─────────────────────────────────────────────────
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const targetMode = file.type.startsWith('video/') ? 'video' : 'audio';
    await performUpload(file, targetMode);
  };

  // ─── External open/close sync ─────────────────────────────────────────────
  useEffect(() => {
    if (isOpenExternal !== undefined) {
      setIsOpen(isOpenExternal);
      if (isOpenExternal) setMode('audio');
    }
  }, [isOpenExternal]);

  // ─── Inicjalizacja warmup przy otwarciu modalu w trybie audio ─────────────
  useEffect(() => {
    if (isOpen && mode === 'audio') {
      initAudioWarmup();
    } else {
      cleanupAudioWarmup();
    }
  }, [isOpen, mode]);

  // ─── Cleanup przy odmontowaniu komponentu ─────────────────────────────────
  useEffect(() => {
    return () => {
      cleanupAudioWarmup();
      stopVideoTracks();
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  // ═══════════════════════════════════════════════════════════════════════════
  // AUDIO WARMUP — MediaRecorder + AnalyserNode (bez ScriptProcessorNode)
  // ═══════════════════════════════════════════════════════════════════════════

  const initAudioWarmup = async (): Promise<MediaStream | null> => {
    try {
      cleanupAudioWarmup();

      if (!navigator.mediaDevices?.getUserMedia) {
        if (!window.isSecureContext && window.location.hostname !== 'localhost') {
          setError('Przeglądarka mobilna blokuje dostęp do mikrofonu przez HTTP. Użyj przycisku "Wybierz plik z telefonu" poniżej, aby nagrać głos aparatem/dyktafonem iOS.');
        }
        return null;
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      audioStreamRef.current = stream;

      // Poziom głośności — AnalyserNode + rAF
      const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtxClass();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') await ctx.resume();

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.75;
      ctx.createMediaStreamSource(stream).connect(analyser);
      analyserRef.current = analyser;

      const tick = () => {
        if (!analyserRef.current) return;
        const buf = new Uint8Array(analyserRef.current.frequencyBinCount);
        analyserRef.current.getByteFrequencyData(buf);
        const avg = buf.reduce((a, b) => a + b, 0) / buf.length;
        setAudioLevel(Math.min(100, Math.round(avg * 2)));
        animFrameRef.current = requestAnimationFrame(tick);
      };
      animFrameRef.current = requestAnimationFrame(tick);
      return stream;
    } catch (err) {
      console.error('initAudioWarmup failed:', err);
      return null;
    }
  };

  const cleanupAudioWarmup = () => {
    // Zatrzymaj warmupTimeout
    if (warmupTimeoutRef.current) {
      clearTimeout(warmupTimeoutRef.current);
      warmupTimeoutRef.current = null;
    }

    // Zatrzymaj animację poziomu głośności
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    // Rozłącz analyser
    if (analyserRef.current) {
      try { analyserRef.current.disconnect(); } catch {}
      analyserRef.current = null;
    }

    // Zamknij AudioContext
    if (audioCtxRef.current) {
      try { audioCtxRef.current.close(); } catch {}
      audioCtxRef.current = null;
    }

    // Zatrzymaj MediaRecorder (cichy stop — bez await)
    if (audioRecorderRef.current && audioRecorderRef.current.state !== 'inactive') {
      try { audioRecorderRef.current.stop(); } catch {}
    }
    audioRecorderRef.current = null;

    // Zatrzymaj strumień
    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach(t => t.stop());
      audioStreamRef.current = null;
    }

    // Wyczyść bufory
    mainChunksRef.current = [];
    setAudioLevel(0);
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // VIDEO helpers
  // ═══════════════════════════════════════════════════════════════════════════

  const stopVideoTracks = () => {
    if (videoStreamRef.current) {
      videoStreamRef.current.getTracks().forEach(t => t.stop());
      videoStreamRef.current = null;
    }
  };

  const clearCapturedPhotos = () => {
    capturedPhotosRef.current.forEach((p) => {
      try { URL.revokeObjectURL(p.previewUrl); } catch {}
    });
    capturedPhotosRef.current = [];
    setCapturedPhotos([]);
  };

  const removeCapturedPhoto = (id: string) => {
    const target = capturedPhotosRef.current.find((p) => p.id === id);
    if (target) {
      try { URL.revokeObjectURL(target.previewUrl); } catch {}
    }
    const next = capturedPhotosRef.current.filter((p) => p.id !== id);
    capturedPhotosRef.current = next;
    setCapturedPhotos(next);
  };

  const capturePhotoDuringVideo = async () => {
    const videoEl = videoRef.current;
    if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = videoEl.videoWidth;
    canvas.height = videoEl.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);

    // Natychmiastowy efekt migawki + delikatna wibracja (bez przerywania nagrania wideo!)
    setIsShutterFlash(true);
    window.setTimeout(() => setIsShutterFlash(false), 160);
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try { navigator.vibrate(35); } catch {}
    }

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9);
    });

    let finalBlob = blob;
    if (!finalBlob) {
      // Fallback dla starszych przeglądarek mobilnych
      try {
        const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        const res = await fetch(dataUrl);
        finalBlob = await res.blob();
      } catch {
        return;
      }
    }

    if (!finalBlob || finalBlob.size === 0) return;

    const previewUrl = URL.createObjectURL(finalBlob);
    const entry: LocalCapturedPhoto = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      blob: finalBlob,
      previewUrl,
      timestampSec: recordingTimeRef.current,
    };

    const next = [...capturedPhotosRef.current, entry];
    capturedPhotosRef.current = next;
    setCapturedPhotos(next);
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // START RECORDING
  // ═══════════════════════════════════════════════════════════════════════════

  const startRecording = async (targetMode: MediaType) => {
    setError(null);
    setMode(targetMode);

    if (targetMode === 'audio') {
      try {
        setIsWarmingUp(true);
        setRecordState('recording');
        setRecordingTime(0);

        let stream = audioStreamRef.current;
        const hasActiveTrack = stream?.getAudioTracks().some((t) => t.readyState === 'live');
        if (!stream || !hasActiveTrack) {
          stream = await initAudioWarmup();
        }
        if (!stream) {
          throw new Error('Brak dostępu do mikrofonu.');
        }

        const mime = bestAudioMime();
        let mr: MediaRecorder;
        try {
          mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 128000 } : { audioBitsPerSecond: 128000 });
        } catch {
          mr = new MediaRecorder(stream);
        }
        audioRecorderRef.current = mr;
        mainChunksRef.current = [];

        mr.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            mainChunksRef.current.push(e.data);
          }
        };

        mr.start(TIMESLICE_MS);
        setIsWarmingUp(false);

        if (timerRef.current) clearInterval(timerRef.current);
        timerRef.current = window.setInterval(() => {
          setRecordingTime(prev => prev + 1);
        }, 1000);
      } catch (err: any) {
        setIsWarmingUp(false);
        setRecordState('inactive');
        setError(err?.message || 'Brak dostępu do mikrofonu.');
      }

    } else {
      // ── Nagrywanie wideo (bez zmian) ──
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Brak dostępu do API mediów. Upewnij się, że używasz HTTPS lub localhost.');
        }

        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280, max: 1920 },
              height: { ideal: 720, max: 1080 },
              frameRate: { ideal: 24, max: 30 }
            },
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: true,
          });
        }
        videoStreamRef.current = stream;

        const videoTypes = [
          'video/mp4;codecs=avc1,mp4a.40.2',
          'video/mp4',
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=vp8,opus',
          'video/webm',
        ];
        const mime = videoTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';

        const mrOptions: MediaRecorderOptions = {};
        if (mime) mrOptions.mimeType = mime;
        mrOptions.videoBitsPerSecond = 1500000;

        let mr: MediaRecorder;
        try {
          mr = new MediaRecorder(stream, Object.keys(mrOptions).length > 0 ? mrOptions : undefined);
        } catch {
          mr = new MediaRecorder(stream);
        }
        videoRecorderRef.current = mr;

        mr.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) videoChunksRef.current.push(e.data);
        };
        mr.onstop = async () => {
          stopVideoTracks();
          if (videoChunksRef.current.length === 0) {
            setError('Nie udało się zarejestrować obrazu wideo. Sprawdź uprawnienia kamery.');
            setRecordState('inactive');
            return;
          }
          const blob = new Blob(videoChunksRef.current, { type: mr.mimeType || mime || 'video/mp4' });
          if (blob.size === 0) {
            setError('Plik nagrania wideo ma 0 B. Spróbuj nagrać ponownie.');
            setRecordState('inactive');
            return;
          }
          await performUpload(blob, 'video');
        };

        videoChunksRef.current = [];
        clearCapturedPhotos();
        mr.start(1000);

        // Na urządzeniach mobilnych automatycznie otwieramy wygodny pełnoekranowy podgląd kamery z przyciskiem aparatu
        setIsVideoExpanded(true);
        setRecordState('recording');
        setRecordingTime(0);
        recordingTimeRef.current = 0;
        timerRef.current = window.setInterval(() => {
          recordingTimeRef.current += 1;
          setRecordingTime(recordingTimeRef.current);
        }, 1000);

      } catch (err: any) {
        if (!window.isSecureContext && window.location.hostname !== 'localhost') {
          setError('Przeglądarki mobilne (Safari/Chrome) wymagają połączenia HTTPS lub localhost do transmisji na żywo z kamery/mikrofonu. Kliknij "Wybierz plik z telefonu" poniżej, aby nagrać aparatem iOS!');
        } else {
          setError(
            err.name === 'NotSupportedError'
              ? 'Format nagrywania nie jest wspierany na Twoim urządzeniu.'
              : 'Brak dostępu do mikrofonu/kamery.'
          );
        }
      }
    }
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // STOP RECORDING
  // ═══════════════════════════════════════════════════════════════════════════

  const stopRecording = async () => {
    if (timerRef.current) clearInterval(timerRef.current);

    if (mode === 'audio') {
      setRecordState('uploading');

      // Zapamiętaj MIME przed zatrzymaniem
      const mimeType = audioRecorderRef.current?.mimeType || bestAudioMime() || 'audio/webm';

      // Zatrzymaj MediaRecorder i poczekaj na ostatni ondataavailable
      await new Promise<void>((resolve) => {
        const mr = audioRecorderRef.current;
        if (mr && mr.state !== 'inactive') {
          mr.addEventListener('stop', () => resolve(), { once: true });
          mr.stop();
        } else {
          resolve();
        }
      });

      const allBlobs = [...mainChunksRef.current];

      if (allBlobs.length === 0) {
        setError('Nie udało się nagrać dźwięku. Sprawdź uprawnienia mikrofonu.');
        setRecordState('inactive');
        return;
      }

      const combinedBlob = new Blob(allBlobs, { type: mimeType });

      // Cleanup zasobów PRZED uploadem (nie będą już potrzebne)
      cleanupAudioWarmup();
      await performUpload(combinedBlob, 'audio');

    } else {
      // Wideo - zatrzymujemy recorder; stopVideoTracks() wykona się w onstop!
      if (videoRecorderRef.current?.state === 'recording') {
        videoRecorderRef.current.stop();
      }
    }
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // CANCEL RECORDING
  // ═══════════════════════════════════════════════════════════════════════════

  const cancelRecording = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    cleanupAudioWarmup();

    if (videoRecorderRef.current?.state === 'recording') {
      videoRecorderRef.current.onstop = null;
      try {
        videoRecorderRef.current.stop();
      } catch {}
      stopVideoTracks();
    }

    setRecordState('inactive');
    setIsOpen(false);
    videoChunksRef.current = [];
    clearCapturedPhotos();
    setRecordingTime(0);
    recordingTimeRef.current = 0;
    setIsVideoExpanded(false);
    if (onCloseExternal) onCloseExternal();
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // UPLOAD
  // ═══════════════════════════════════════════════════════════════════════════

  const performUpload = async (blob: Blob, uploadMode: MediaType) => {
    setRecordState('uploading');
    setUploadStatusText(uploadMode === 'video' ? 'Wysyłanie wideo...' : 'Wysyłanie audio...');
    try {
      if (uploadMode === 'audio') {
        await uploadAudio(blob);
      } else {
        const createdNote = await uploadVideo(blob);
        const photosToUpload = [...capturedPhotosRef.current];
        if (photosToUpload.length > 0 && createdNote?.id) {
          setUploadStatusText(`Zapisywanie zdjęć (${photosToUpload.length})...`);
          try {
            await uploadNotePhotos(
              createdNote.id,
              photosToUpload.map((p) => ({ blob: p.blob, timestampSec: p.timestampSec }))
            );
          } catch (photoErr) {
            console.error('Błąd zapisu zdjęć z nagrania wideo:', photoErr);
          }
        }
      }
      setRecordState('inactive');
      setIsOpen(false);
      setRecordingTime(0);
      recordingTimeRef.current = 0;
      videoChunksRef.current = [];
      clearCapturedPhotos();
      setIsVideoExpanded(false);
      if (onCloseExternal) onCloseExternal();
      if (onUploadSuccess) onUploadSuccess();
    } catch (err: any) {
      console.error(err);
      const rawMsg = err?.message || '';
      if (rawMsg.includes('Load failed') || rawMsg.includes('Failed to fetch')) {
        setError('Błąd połączenia z serwerem podczas wysyłania (Load failed). Spróbuj ponownie.');
      } else {
        setError(rawMsg || 'Wystąpił błąd podczas wysyłania.');
      }
      setRecordState('inactive');
    }
  };

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════════════════════

  if (isOpenExternal !== undefined && !isOpen && !isLiveInspectorOpen) return null;

  return (
    <>
    <div className="fixed bottom-6 right-6 flex-col items-end z-50 flex md:hidden">
      {isOpen && (
        <div className={`bg-white dark:bg-slate-800 shadow-xl border border-slate-100 dark:border-slate-700 p-4 mb-4 flex flex-col animate-in slide-in-from-bottom-5 transition-all duration-300 ${isVideoExpanded ? 'fixed inset-0 w-full h-full z-[100] m-0 rounded-none' : 'w-72 rounded-3xl'}`}>
          <div className="flex justify-between items-center mb-3">
            <span className="text-sm font-bold text-slate-800 dark:text-slate-200">
              {mode === 'audio' ? 'Nagranie Głosowe' : 'Notatka Wideo'}
            </span>
            <button onClick={cancelRecording} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300">
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {error && (
            <div className="text-xs text-rose-500 bg-rose-50 dark:bg-rose-950/30 p-2 rounded-xl mb-3">
              {error}
            </div>
          )}

          <div className={`bg-slate-50 dark:bg-slate-900 rounded-2xl p-4 flex flex-col items-center justify-center mb-4 relative overflow-hidden transition-all duration-300 ${isVideoExpanded ? 'flex-1 bg-black' : 'min-h-32'}`}>
            {mode === 'video' && (
              <>
                <video
                  ref={(el) => {
                    videoRef.current = el;
                    if (el && videoStreamRef.current && el.srcObject !== videoStreamRef.current) {
                      el.srcObject = videoStreamRef.current;
                      el.play().catch(() => {});
                    }
                  }}
                  className={`absolute inset-0 w-full h-full ${isVideoExpanded ? 'object-cover' : 'object-cover'}`}
                  muted
                  playsInline
                  autoPlay
                />
                {/* Błysk migawki przy wykonaniu zdjęcia */}
                {isShutterFlash && (
                  <div className="absolute inset-0 bg-white/85 z-30 pointer-events-none transition-opacity duration-150" />
                )}
                {/* Wskaźnik REC + licznik zrobionych zdjęć */}
                {recordState === 'recording' && (
                  <div className={`absolute ${isVideoExpanded ? 'top-4 left-4' : 'top-2 left-2'} z-20 flex items-center gap-2`}>
                    <span className="bg-black/60 backdrop-blur-sm text-white text-xs px-2.5 py-1 rounded-full font-mono font-bold flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                      {formatTime(recordingTime)}
                    </span>
                    {capturedPhotos.length > 0 && (
                      <span className="bg-blue-600/90 backdrop-blur-sm text-white text-xs px-2.5 py-1 rounded-full font-bold flex items-center gap-1 shadow">
                        <Camera className="w-3.5 h-3.5" />
                        {capturedPhotos.length}
                      </span>
                    )}
                  </div>
                )}
                <button
                  onClick={() => setIsVideoExpanded(!isVideoExpanded)}
                  className={`absolute ${isVideoExpanded ? 'top-4 right-4' : 'top-2 right-2'} z-20 bg-black/50 p-2 rounded-full text-white hover:bg-black/70 transition-colors`}
                >
                  {isVideoExpanded ? (
                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 9V4.5M9 9H4.5M9 9L3.75 3.75M9 15v4.5M9 15H4.5M9 15l-5.25 5.25M15 9h4.5M15 9V4.5M15 9l5.25-5.25M15 15h4.5M15 15v4.5m0-4.5l5.25 5.25" />
                    </svg>
                  ) : (
                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" />
                    </svg>
                  )}
                </button>
                {/* Pasek miniaturek zrobionych zdjęć na dole podglądu */}
                {recordState === 'recording' && capturedPhotos.length > 0 && (
                  <div className="absolute bottom-3 left-3 right-3 z-20 flex items-center gap-2 overflow-x-auto pb-0.5">
                    {capturedPhotos.map((photo) => (
                      <div
                        key={photo.id}
                        className="relative shrink-0 w-14 h-14 rounded-xl overflow-hidden border-2 border-white/90 shadow-lg bg-black"
                      >
                        <img
                          src={photo.previewUrl}
                          alt={`Zdjęcie ${formatTime(photo.timestampSec)}`}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute bottom-0 inset-x-0 bg-black/65 text-white text-[9px] text-center font-mono leading-tight py-0.5">
                          {formatTime(photo.timestampSec)}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeCapturedPhoto(photo.id);
                          }}
                          className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/75 text-white flex items-center justify-center"
                          title="Usuń zdjęcie"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {mode === 'audio' && recordState === 'recording' && (
              <div className="flex flex-col items-center justify-center space-y-3">
                {isWarmingUp ? (
                  <div className="flex flex-col items-center space-y-2">
                    <Loader2 className="w-6 h-6 animate-spin text-[#143109]" />
                    <span className="text-xs text-slate-500 font-bold animate-pulse">Rozgrzewanie mikrofonu...</span>
                  </div>
                ) : (
                  <>
                    <div className="flex items-end justify-center space-x-1 h-12 w-full px-4">
                      {[...Array(9)].map((_, i) => {
                        const factor = 1 - Math.abs(i - 4) * 0.15;
                        const height = Math.max(6, Math.round((audioLevel / 100) * 40 * factor));
                        return (
                          <div
                            key={i}
                            style={{ height: `${height}px` }}
                            className="w-1.5 bg-[#143109] rounded-full transition-all duration-75"
                          />
                        );
                      })}
                    </div>
                    <span className="text-xs text-emerald-600 font-extrabold tracking-wider uppercase animate-pulse flex items-center space-x-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                      <span>Mów teraz</span>
                    </span>
                  </>
                )}
              </div>
            )}

            {mode === 'audio' && recordState === 'inactive' && (
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1} stroke="currentColor" className="w-12 h-12 text-slate-300 dark:text-slate-700">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 0 0 6-6v-1.5m-6 7.5a6 6 0 0 1-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 0 1-3-3V4.5a3 3 0 1 1 6 0v8.25a3 3 0 0 1-3 3Z" />
              </svg>
            )}

            {recordState === 'uploading' && (
              <div className="absolute inset-0 bg-white/85 dark:bg-slate-900/85 backdrop-blur-sm flex flex-col items-center justify-center z-30">
                <div className="animate-spin rounded-full h-8 w-8 border-2 border-[#143109] border-t-transparent"></div>
                <span className="text-xs font-bold mt-2 text-[#143109] dark:text-slate-100">{uploadStatusText}</span>
              </div>
            )}

            {mode === 'audio' && (recordState === 'recording' || recordState === 'uploading') && (
              <div className="absolute bottom-2 right-2 bg-black/50 text-white text-[10px] px-2 py-1 rounded-full font-mono font-bold z-10">
                {formatTime(recordingTime)}
              </div>
            )}
          </div>

          {recordState === 'inactive' && (
            <div className="flex flex-col space-y-2">
              <button
                type="button"
                onClick={() => {
                  cleanupAudioWarmup();
                  setIsOpen(false);
                  setIsLiveInspectorOpen(true);
                }}
                className="w-full py-3 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-500 hover:to-teal-600 text-white rounded-xl text-xs font-extrabold shadow-md transition-all flex items-center justify-center space-x-2 active:scale-95"
              >
                <Eye className="w-4 h-4 text-emerald-200" />
                <span>Gemini Live • Inspekcja Nieruchomości</span>
              </button>

              <div className="flex space-x-2">
                <button
                  onClick={() => { setMode('audio'); startRecording('audio'); }}
                  className="flex-1 py-2.5 bg-[#D0D6B3] hover:bg-[#D0D6B3]/80 text-[#143109] rounded-xl text-xs font-bold transition-colors"
                >
                  Głos
                </button>
                <button
                  onClick={() => { setMode('video'); startRecording('video'); }}
                  className="flex-1 py-2.5 bg-[#AAAE7F] hover:bg-[#AAAE7F]/80 text-[#143109] rounded-xl text-xs font-bold transition-colors flex items-center justify-center space-x-1"
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>Wideo</span>
                </button>
              </div>

              <button
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-2.5 bg-[#EFEFEF] hover:bg-[#D0D6B3]/40 dark:bg-slate-700 dark:hover:bg-slate-600 text-[#143109] dark:text-slate-200 rounded-xl text-xs font-semibold transition-colors flex items-center justify-center space-x-2 border border-[#AAAE7F]/30"
              >
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 12 4.5M12 3v13.5" />
                </svg>
                <span>Wybierz plik z telefonu</span>
              </button>
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileChange}
                accept="audio/*,video/*"
                className="hidden"
              />
            </div>
          )}

          {recordState === 'recording' && mode === 'video' ? (
            <div className="flex items-center gap-3 pb-[env(safe-area-inset-bottom)]">
              <button
                type="button"
                onClick={capturePhotoDuringVideo}
                className="flex-shrink-0 flex items-center justify-center gap-2 px-4 py-3 bg-white dark:bg-slate-700 text-slate-900 dark:text-white border-2 border-[#143109]/25 dark:border-slate-500 rounded-2xl text-sm font-bold shadow-md active:scale-95 transition-transform"
                title="Zrób zdjęcie bez przerywania nagrywania wideo"
              >
                <Camera className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <span>Zdjęcie</span>
                {capturedPhotos.length > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-blue-600 text-white text-[11px] font-extrabold leading-none">
                    {capturedPhotos.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={stopRecording}
                className="flex-1 py-3 bg-[#143109] text-[#F7F7F7] rounded-2xl text-sm font-bold flex justify-center items-center space-x-2 shadow-md hover:bg-[#143109]/90 active:scale-95 transition-transform"
              >
                <div className="w-3 h-3 bg-rose-500 rounded-sm"></div>
                <span>
                  {capturedPhotos.length > 0
                    ? `Zakończ (+${capturedPhotos.length} zdj.)`
                    : 'Zakończ i Wyślij'}
                </span>
              </button>
            </div>
          ) : recordState === 'recording' ? (
            <button
              onClick={stopRecording}
              className="w-full py-3 bg-[#143109] text-[#F7F7F7] rounded-xl text-sm font-bold flex justify-center items-center space-x-2 shadow-sm hover:bg-[#143109]/90"
            >
              <div className="w-3 h-3 bg-rose-500 rounded-sm"></div>
              <span>Zakończ i Wyślij</span>
            </button>
          ) : null}
        </div>
      )}

      {/* Przycisk aktywacji panelu (tylko gdy komponent nie jest sterowany z zewnątrz) */}
      {!isOpen && !isLiveInspectorOpen && isOpenExternal === undefined && (
        <button
          onClick={() => { setIsOpen(true); setMode('audio'); }}
          className="w-14 h-14 bg-[#143109] text-[#F7F7F7] hover:scale-105 transition-transform duration-200 rounded-full shadow-lg flex items-center justify-center border-2 border-white dark:border-slate-800"
        >
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-6 h-6">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 0 0 6-6v-1.5m-6 7.5a6 6 0 0 1-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 0 1-3-3V4.5a3 3 0 1 1 6 0v8.25a3 3 0 0 1-3 3Z" />
          </svg>
        </button>
      )}
    </div>

    {/* Dedykowany tryb inspekcji na żywo Gemini 4 Live (poza md:hidden, żeby obrót telefonu go nie ukrywał!) */}
    <GeminiLiveInspector
      isOpen={isLiveInspectorOpen}
      onClose={() => {
        setIsLiveInspectorOpen(false);
        if (onCloseExternal) onCloseExternal();
      }}
      onReportCreated={() => {
        if (onUploadSuccess) onUploadSuccess();
      }}
    />
    </>
  );
};
