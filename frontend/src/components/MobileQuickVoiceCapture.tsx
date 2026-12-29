import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, Loader2, Mic, Pause, Play, Upload, Video } from "lucide-react";
import { uploadAudio, type Note } from "../services/api";

interface MobileQuickVoiceCaptureProps {
  isOpen: boolean;
  onCloseToNotes: () => void;
  onOpenAdvancedRecorder: () => void;
  onNoteCreated: (note: Note) => void;
}

type CaptureState = "idle" | "recording" | "paused" | "uploading";

const BAR_COUNT = 15;
// Profil wysokości "wąsów" fali dźwiękowej (symetryczny, dokładnie jak w koncepcji twarzy)
const BAR_BASE_WEIGHTS = [
  0.18, 0.24, 0.34, 0.56, 0.78, 0.54, 0.44, 0.88, 0.62, 0.56, 0.4, 0.3, 0.24, 0.18, 0.16,
];
// Które słupki mają akcentowy kolor karmazynowy (środkowe pasmo głosu)
const ACCENT_BAR_INDICES = new Set([4, 6, 8, 9, 10]);

function pickBestAudioMime(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  for (const t of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(t)) return t;
    } catch {
      // ignore unsupported check
    }
  }
  return "";
}

function splitMinSec(sec: number): { mins: string; secs: string } {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return {
    mins: String(m).padStart(2, "0"),
    secs: String(s).padStart(2, "0"),
  };
}

export const MobileQuickVoiceCapture: React.FC<MobileQuickVoiceCaptureProps> = ({
  isOpen,
  onCloseToNotes,
  onOpenAdvancedRecorder,
  onNoteCreated,
}) => {
  const [state, setState] = useState<CaptureState>("idle");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [barLevels, setBarLevels] = useState<number[]>(() => Array(BAR_COUNT).fill(0));
  const [error, setError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);
  const isPausedRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopResources = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch {}
      analyserRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        void audioCtxRef.current.close();
      } catch {}
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setAudioLevel(0);
    setBarLevels(Array(BAR_COUNT).fill(0));
  };

  useEffect(() => {
    if (!isOpen) {
      cancelledRef.current = true;
      isPausedRef.current = false;
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {}
      }
      recorderRef.current = null;
      stopResources();
      setState("idle");
      setElapsedSec(0);
      setError(null);
    }
    return () => {
      stopResources();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const uploadBlob = async (blob: Blob) => {
    if (!blob || blob.size === 0) {
      setState("idle");
      setError("Nagranie jest puste. Spróbuj ponownie.");
      return;
    }
    setState("uploading");
    setError(null);
    try {
      const created = await uploadAudio(blob, false, true);
      setState("idle");
      setElapsedSec(0);
      onNoteCreated(created);
    } catch (err) {
      setState("idle");
      setError(
        err instanceof Error ? err.message : "Nie udało się zapisać nagrania. Spróbuj ponownie."
      );
    }
  };

  const startRecording = async () => {
    if (state !== "idle") return;
    setError(null);
    cancelledRef.current = false;
    isPausedRef.current = false;
    chunksRef.current = [];
    setElapsedSec(0);

    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Brak dostępu do mikrofonu w tej przeglądarce. Możesz wybrać plik audio poniżej.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      streamRef.current = stream;

      // Wielopasmowy wizualizator fali głosu (reaguje indywidualnie na każdy słupek)
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        if (ctx.state === "suspended") await ctx.resume();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.72;
        ctx.createMediaStreamSource(stream).connect(analyser);
        analyserRef.current = analyser;

        const tick = () => {
          if (!analyserRef.current) return;
          if (isPausedRef.current) {
            setAudioLevel(0);
            setBarLevels(Array(BAR_COUNT).fill(0));
            animFrameRef.current = requestAnimationFrame(tick);
            return;
          }
          const buf = new Uint8Array(analyserRef.current.frequencyBinCount);
          analyserRef.current.getByteFrequencyData(buf);

          let sum = 0;
          for (let i = 0; i < 48 && i < buf.length; i++) sum += buf[i];
          const avg = sum / Math.min(48, buf.length);
          const overall = Math.min(100, Math.round(avg * 1.6));
          setAudioLevel(overall);

          const nextBars: number[] = [];
          // Mapujemy niższe/średnie pasmo ludzkiej mowy symetrycznie na 15 słupków
          const half = Math.floor(BAR_COUNT / 2);
          for (let i = 0; i < BAR_COUNT; i++) {
            const distFromCenter = Math.abs(i - half);
            const binStart = 2 + distFromCenter * 3;
            const b0 = buf[binStart] || 0;
            const b1 = buf[binStart + 1] || 0;
            const b2 = buf[binStart + 2] || 0;
            const bandVal = (b0 + b1 + b2) / 3;
            nextBars.push(Math.min(100, Math.round((bandVal / 170) * 100)));
          }
          setBarLevels(nextBars);

          animFrameRef.current = requestAnimationFrame(tick);
        };
        animFrameRef.current = requestAnimationFrame(tick);
      } catch {
        // Wizualizator jest opcjonalny
      }

      const mime = pickBestAudioMime();
      const recorder = mime
        ? new MediaRecorder(stream, { mimeType: mime })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0 && !isPausedRef.current) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const wasCancelled = cancelledRef.current;
        isPausedRef.current = false;
        const finalType = recorder.mimeType || mime || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: finalType });
        chunksRef.current = [];
        recorderRef.current = null;
        stopResources();
        if (wasCancelled) {
          setState("idle");
          setElapsedSec(0);
          return;
        }
        void uploadBlob(blob);
      };

      recorder.start(250);
      setState("recording");
      if (typeof navigator.vibrate === "function") {
        try {
          navigator.vibrate(25);
        } catch {}
      }
      timerRef.current = window.setInterval(() => {
        if (!isPausedRef.current) {
          setElapsedSec((prev) => prev + 1);
        }
      }, 1000);
    } catch (err) {
      stopResources();
      setState("idle");
      setError(
        err instanceof Error && err.name === "NotAllowedError"
          ? "Zezwól przeglądarce na dostęp do mikrofonu, aby nagrywać szybkie notatki."
          : "Nie udało się uruchomić mikrofonu. Spróbuj ponownie."
      );
    }
  };

  const pauseRecording = () => {
    if (state !== "recording") return;
    isPausedRef.current = true;
    const rec = recorderRef.current;
    if (rec && rec.state === "recording" && typeof rec.pause === "function") {
      try {
        rec.pause();
      } catch {
        // Fallback: isPausedRef blokuje dopisywanie chunków i licznik czasu
      }
    }
    setAudioLevel(0);
    setBarLevels(Array(BAR_COUNT).fill(0));
    setState("paused");
    if (typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate(18);
      } catch {}
    }
  };

  const resumeRecording = () => {
    if (state !== "paused") return;
    isPausedRef.current = false;
    const rec = recorderRef.current;
    if (rec && rec.state === "paused" && typeof rec.resume === "function") {
      try {
        rec.resume();
      } catch {
        // Fallback: isPausedRef wznawia zbieranie chunków i licznik
      }
    }
    setState("recording");
    if (typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate(20);
      } catch {}
    }
  };

  const stopAndSave = () => {
    cancelledRef.current = false;
    isPausedRef.current = false;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
  };

  const cancelRecording = () => {
    cancelledRef.current = true;
    isPausedRef.current = false;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    } else {
      stopResources();
      setState("idle");
      setElapsedSec(0);
    }
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    void uploadBlob(file);
  };

  const { mins, secs } = splitMinSec(elapsedSec);
  const isRecording = state === "recording";
  const isPaused = state === "paused";
  const isSessionActive = isRecording || isPaused;
  const isUploading = state === "uploading";
  // Brwi delikatnie unoszą się w rytm głosu, kiedy użytkownik mówi
  const browLiftPx = isRecording ? Math.min(5, Math.round((audioLevel / 100) * 5)) : 0;
  // Rumieńce ożywiają się delikatnie podczas mówienia
  const blushOpacity = isRecording ? 0.35 + (audioLevel / 100) * 0.35 : isPaused ? 0.16 : 0.22;
  // Nos (przycisk REC/PAUZA) subtelnie pulsuje z głosem
  const noseScale = isRecording ? 1 + (audioLevel / 100) * 0.045 : 1;

  return (
    <div className="fixed inset-0 z-[60] flex flex-col justify-between bg-gradient-to-b from-white via-[#F9FAFC] to-[#EFF2F7] dark:from-[#13151A] dark:via-[#161920] dark:to-[#101217] text-ws-on-surface dark:text-neutral-100 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] px-5 select-none">
      {/* Minimal Top Bar */}
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex items-center gap-2 text-sm font-semibold text-ws-on-surface dark:text-neutral-100">
          <Mic className="w-4 h-4 stroke-[1.75] text-ws-on-surface-variant" />
          <span>Szybka notatka</span>
        </div>

        <button
          type="button"
          onClick={() => {
            if (isSessionActive) cancelRecording();
            onCloseToNotes();
          }}
          disabled={isUploading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-800 shadow-[0_1px_4px_rgba(15,23,42,0.05)] text-xs font-medium text-ws-on-surface dark:text-neutral-200 hover:bg-ws-surface-container transition-colors cursor-pointer disabled:opacity-50"
        >
          <span>Moje notatki</span>
          <ArrowRight className="w-3.5 h-3.5 stroke-[1.75]" />
        </button>
      </div>

      {/* Central Face-Inspired Capture Composition */}
      <div className="flex-1 flex flex-col items-center justify-center text-center max-w-sm mx-auto w-full py-2">
        {/* 1. Status pill ponad brwiami */}
        <div className="mb-4">
          {isUploading ? (
            <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-blue-50 dark:bg-blue-950/40 border border-blue-200/70 dark:border-blue-900/60 text-ws-primary dark:text-blue-300 text-xs font-semibold">
              <Loader2 className="w-3.5 h-3.5 animate-spin stroke-[2]" />
              <span>AI zapisuje notatkę...</span>
            </div>
          ) : isRecording ? (
            <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-rose-50/95 dark:bg-rose-950/45 border border-rose-200/70 dark:border-rose-900/50 text-rose-600 dark:text-rose-300 text-xs font-semibold">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
              <span>Nagrywanie</span>
            </div>
          ) : isPaused ? (
            <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-900/60 text-amber-700 dark:text-amber-300 text-xs font-semibold">
              <Pause className="w-3 h-3 fill-current" />
              <span>Wstrzymano (pauza)</span>
            </div>
          ) : (
            <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-slate-100/90 dark:bg-neutral-800/80 border border-slate-200/70 dark:border-neutral-700/70 text-slate-600 dark:text-neutral-300 text-xs font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-neutral-500" />
              <span>Gotowy na szybką myśl</span>
            </div>
          )}
        </div>

        {/* 2. OCZY (Timer 01 : 33) + BRWI + RUMIEŃCE */}
        <div className="relative flex flex-col items-center">
          {/* Delikatne rumieńce po bokach pod oczami */}
          <div
            style={{ opacity: blushOpacity }}
            className="pointer-events-none absolute -left-8 top-[76px] w-16 h-12 rounded-full bg-rose-300/60 dark:bg-rose-500/25 blur-xl transition-opacity duration-150"
          />
          <div
            style={{ opacity: blushOpacity }}
            className="pointer-events-none absolute -right-8 top-[76px] w-16 h-12 rounded-full bg-rose-300/60 dark:bg-rose-500/25 blur-xl transition-opacity duration-150"
          />

          {/* Brwi + Oczy */}
          <div className="relative flex items-center justify-center gap-2.5">
            {/* Lewe oko (Minuty) */}
            <div className="flex flex-col items-center">
              <svg
                viewBox="0 0 80 18"
                className="w-[78px] h-[18px] mb-1 text-[#191D26] dark:text-neutral-200 transition-transform duration-100"
                style={{ transform: `translateY(${-browLiftPx}px)` }}
                aria-hidden="true"
              >
                <path
                  d="M 8 14 Q 38 1 70 11"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="4.4"
                  strokeLinecap="round"
                />
              </svg>
              <div className="w-[90px] h-[90px] rounded-full bg-white dark:bg-[#1C2029] border-[3px] border-[#191D26] dark:border-neutral-200 shadow-[0_6px_16px_rgba(15,23,42,0.08),inset_0_2px_6px_rgba(15,23,42,0.06)] flex items-center justify-center">
                <span className="font-headline text-[38px] leading-none font-bold tracking-tight tabular-nums text-[#191D26] dark:text-neutral-50">
                  {mins}
                </span>
              </div>
            </div>

            {/* Dwukropek między oczami */}
            <div
              className={`flex flex-col items-center justify-center gap-2.5 pt-5 ${
                isRecording ? "animate-pulse" : "opacity-80"
              }`}
              aria-hidden="true"
            >
              <span className="w-[7px] h-[7px] rounded-full bg-[#191D26] dark:bg-neutral-200" />
              <span className="w-[7px] h-[7px] rounded-full bg-[#191D26] dark:bg-neutral-200" />
            </div>

            {/* Prawe oko (Sekundy) */}
            <div className="flex flex-col items-center">
              <svg
                viewBox="0 0 80 18"
                className="w-[78px] h-[18px] mb-1 text-[#191D26] dark:text-neutral-200 transition-transform duration-100"
                style={{ transform: `translateY(${-browLiftPx}px)` }}
                aria-hidden="true"
              >
                <path
                  d="M 10 11 Q 42 1 72 14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="4.4"
                  strokeLinecap="round"
                />
              </svg>
              <div className="w-[90px] h-[90px] rounded-full bg-white dark:bg-[#1C2029] border-[3px] border-[#191D26] dark:border-neutral-200 shadow-[0_6px_16px_rgba(15,23,42,0.08),inset_0_2px_6px_rgba(15,23,42,0.06)] flex items-center justify-center">
                <span className="font-headline text-[38px] leading-none font-bold tracking-tight tabular-nums text-[#191D26] dark:text-neutral-50">
                  {secs}
                </span>
              </div>
            </div>
          </div>

          {/* 3. FALA GŁOSU (jak wąsy pod oczami) */}
          <div className="mt-4 flex items-center justify-center gap-1.5 h-11">
            {/* Subtelne łuki rozchodzenia fali po lewej */}
            <svg
              viewBox="0 0 18 24"
              className={`w-4 h-6 text-slate-400/75 dark:text-neutral-500 transition-opacity duration-150 ${
                isRecording ? "opacity-90" : "opacity-45"
              }`}
              aria-hidden="true"
            >
              <path
                d="M 14 5 Q 8 12 14 19"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
              <path
                d="M 9 7 Q 4 12 9 17"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>

            {/* 15 słupków reagujących na głos */}
            <div className="flex items-center justify-center gap-[5px] h-10">
              {BAR_BASE_WEIGHTS.map((weight, idx) => {
                const liveBand = barLevels[idx] ?? 0;
                const heightPx = isRecording
                  ? Math.max(
                      6,
                      Math.round(6 + weight * 16 + (liveBand / 100) * (10 + weight * 22))
                    )
                  : Math.max(5, Math.round(5 + weight * 18));
                const isAccent = ACCENT_BAR_INDICES.has(idx);
                return (
                  <span
                    key={idx}
                    style={{ height: `${heightPx}px` }}
                    className={`w-[4.5px] rounded-full transition-[height] duration-75 ${
                      isAccent
                        ? isRecording
                          ? "bg-[#D93047] dark:bg-rose-400"
                          : "bg-[#D93047]/65 dark:bg-rose-400/65"
                        : isRecording
                          ? "bg-[#191D26] dark:bg-neutral-100"
                          : "bg-[#191D26]/65 dark:bg-neutral-300/60"
                    }`}
                  />
                );
              })}
            </div>

            {/* Subtelne łuki rozchodzenia fali po prawej */}
            <svg
              viewBox="0 0 18 24"
              className={`w-4 h-6 text-slate-400/75 dark:text-neutral-500 transition-opacity duration-150 ${
                isRecording ? "opacity-90" : "opacity-45"
              }`}
              aria-hidden="true"
            >
              <path
                d="M 4 5 Q 10 12 4 19"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
              <path
                d="M 9 7 Q 14 12 9 17"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </div>

          <p className="mt-1 text-[11px] font-medium text-slate-500 dark:text-neutral-400">
            {isUploading
              ? "AI dobiera tytuł i układa zwięzłą treść"
              : isRecording
                ? "Fala reaguje na głos · dotknij nos, aby zapauzować"
                : isPaused
                  ? "Nagranie wstrzymane · dotknij nos, aby wznowić"
                  : "Dotknij przycisk, aby nagrać szybką myśl"}
          </p>

          {/* 4. BŁYSZCZĄCY CZERWONY NOS = START / PAUZA / WZNÓW (nigdy nie kończy nagrania!) */}
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              disabled={isUploading}
              onClick={() => {
                if (isRecording) pauseRecording();
                else if (isPaused) resumeRecording();
                else void startRecording();
              }}
              style={{
                transform: `scale(${noseScale})`,
                background:
                  "radial-gradient(circle at 34% 28%, #FF6B70 0%, #E72536 52%, #B81422 100%)",
              }}
              className="relative w-[112px] h-[112px] rounded-full text-white ring-[3px] ring-amber-200/80 dark:ring-rose-400/35 shadow-[0_0_26px_rgba(245,176,120,0.45),0_12px_26px_rgba(220,38,38,0.3)] active:scale-95 transition-transform duration-100 flex items-center justify-center cursor-pointer disabled:opacity-75"
              aria-label={
                isRecording
                  ? "Wstrzymaj nagrywanie (pauza)"
                  : isPaused
                    ? "Wznów nagrywanie"
                    : "Rozpocznij nagrywanie"
              }
            >
              {/* Szklany odblask na górnej krawędzi "nosa" */}
              <svg
                viewBox="0 0 100 100"
                className="pointer-events-none absolute inset-0 w-full h-full"
                aria-hidden="true"
              >
                <path
                  d="M 22 44 A 34 34 0 0 1 56 17"
                  fill="none"
                  stroke="rgba(255,255,255,0.42)"
                  strokeWidth="6.5"
                  strokeLinecap="round"
                />
                <circle cx="24" cy="54" r="3" fill="rgba(255,255,255,0.32)" />
              </svg>

              {isUploading ? (
                <Loader2 className="w-10 h-10 animate-spin stroke-[2] relative z-10" />
              ) : isRecording ? (
                <Pause className="w-10 h-10 fill-current stroke-[1.5] relative z-10 drop-shadow-xs" />
              ) : isPaused ? (
                <Play className="w-10 h-10 fill-current stroke-[1.5] ml-1 relative z-10 drop-shadow-xs" />
              ) : (
                <Mic className="w-10 h-10 stroke-[2] relative z-10 drop-shadow-xs" />
              )}
            </button>
          </div>

          {/* 5. UŚMIECH (USTA) = JEDYNY PRZYCISK KOŃCZĄCY I ZAPISUJĄCY NAGRANIE */}
          <div className="mt-4 flex flex-col items-center">
            <button
              type="button"
              disabled={isUploading}
              onClick={() => {
                if (isSessionActive) stopAndSave();
                else void startRecording();
              }}
              className="group relative w-[274px] h-[68px] flex items-center justify-center active:scale-[0.97] transition-transform cursor-pointer disabled:opacity-65 focus:outline-none"
              aria-label={isSessionActive ? "Zakończ i zapisz" : "Rozpocznij nagrywanie"}
            >
              <svg
                viewBox="0 0 284 74"
                className="w-full h-full overflow-visible drop-shadow-[0_8px_16px_rgba(15,23,42,0.16)]"
              >
                <defs>
                  {/* Ścieżka tekstu biegnąca dokładnie wzdłuż łuku uśmiechu */}
                  <path id="kg-smile-text-path" d="M 30 28 Q 142 56 254 28" />
                </defs>
                {/* Ciemny uśmiechnięty przycisk */}
                <path
                  d="M 30 22 Q 142 50 254 22"
                  fill="none"
                  className="stroke-[#181C25] group-hover:stroke-[#232936] dark:stroke-white dark:group-hover:stroke-neutral-100 transition-colors"
                  strokeWidth="40"
                  strokeLinecap="round"
                />
                <text
                  className="fill-white dark:fill-[#13151A] font-headline text-[15px] font-semibold tracking-[0.01em]"
                  dominantBaseline="middle"
                >
                  <textPath
                    href="#kg-smile-text-path"
                    startOffset="50%"
                    textAnchor="middle"
                  >
                    {isUploading
                      ? "Zapisywanie..."
                      : isSessionActive
                        ? "Zakończ i zapisz"
                        : "Rozpocznij nagrywanie"}
                  </textPath>
                </text>
              </svg>
            </button>

            {/* Anuluj nagranie pod uśmiechem (albo krótka podpowiedź w stanie gotowości) */}
            <div className="h-7 mt-1 flex items-center justify-center">
              {isSessionActive ? (
                <button
                  type="button"
                  onClick={cancelRecording}
                  className="text-xs font-medium text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-white py-1 px-3 cursor-pointer"
                >
                  Anuluj nagranie
                </button>
              ) : !isUploading ? (
                <span className="text-[11px] text-slate-400 dark:text-neutral-500">
                  AI dobierze tytuł, listę zadań, terminy i delegacje
                </span>
              ) : null}
            </div>
          </div>

          {error && (
            <div className="mt-3 px-4 py-2.5 rounded-2xl bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-700 dark:text-rose-300 max-w-xs">
              {error}
            </div>
          )}
        </div>
      </div>

      {/* Subtle Secondary Footer Actions */}
      <div className="flex items-center justify-center gap-3 pt-2">
        <button
          type="button"
          disabled={state !== "idle"}
          onClick={() => {
            onCloseToNotes();
            onOpenAdvancedRecorder();
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400 hover:text-ws-on-surface hover:bg-white/80 dark:hover:bg-neutral-800/80 transition-colors cursor-pointer disabled:opacity-40"
        >
          <Video className="w-3.5 h-3.5 stroke-[1.75]" />
          <span>Wideo / Inspekcja</span>
        </button>

        <span className="text-ws-outline-variant dark:text-neutral-700">·</span>

        <button
          type="button"
          disabled={state !== "idle"}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400 hover:text-ws-on-surface hover:bg-white/80 dark:hover:bg-neutral-800/80 transition-colors cursor-pointer disabled:opacity-40"
        >
          <Upload className="w-3.5 h-3.5 stroke-[1.75]" />
          <span>Plik audio</span>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*"
          onChange={handleFilePick}
          className="hidden"
        />
      </div>
    </div>
  );
};
