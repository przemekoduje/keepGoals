import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, Loader2, Mic, Square, Upload, Video } from "lucide-react";
import { uploadAudio, type Note } from "../services/api";

interface MobileQuickVoiceCaptureProps {
  isOpen: boolean;
  onCloseToNotes: () => void;
  onOpenAdvancedRecorder: () => void;
  onNoteCreated: (note: Note) => void;
}

type CaptureState = "idle" | "recording" | "uploading";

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

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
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
  const [error, setError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);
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
  };

  useEffect(() => {
    if (!isOpen) {
      cancelledRef.current = true;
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
    chunksRef.current = [];
    setElapsedSec(0);

    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Brak dostępu do mikrofonu w tej przeglądarce. Możesz wybrać plik audio poniżej.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      streamRef.current = stream;

      // Live visualizer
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
          const buf = new Uint8Array(analyserRef.current.frequencyBinCount);
          analyserRef.current.getByteFrequencyData(buf);
          const avg = buf.reduce((a, b) => a + b, 0) / buf.length;
          setAudioLevel(Math.min(100, Math.round(avg * 2.1)));
          animFrameRef.current = requestAnimationFrame(tick);
        };
        animFrameRef.current = requestAnimationFrame(tick);
      } catch {
        // Visualizer is optional
      }

      const mime = pickBestAudioMime();
      const recorder = mime
        ? new MediaRecorder(stream, { mimeType: mime })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const wasCancelled = cancelledRef.current;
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
        setElapsedSec((prev) => prev + 1);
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

  const stopAndSave = () => {
    cancelledRef.current = false;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
  };

  const cancelRecording = () => {
    cancelledRef.current = true;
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

  return (
    <div className="fixed inset-0 z-[60] flex flex-col justify-between bg-[#F7F9FC] dark:bg-[#13151A] text-ws-on-surface dark:text-neutral-100 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] px-5">
      {/* Minimal Top Bar */}
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex items-center gap-2 text-sm font-semibold text-ws-on-surface dark:text-neutral-100">
          <Mic className="w-4 h-4 stroke-[1.75] text-ws-on-surface-variant" />
          <span>Szybka notatka</span>
        </div>

        <button
          type="button"
          onClick={() => {
            if (state === "recording") cancelRecording();
            onCloseToNotes();
          }}
          disabled={state === "uploading"}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-800 text-xs font-medium text-ws-on-surface dark:text-neutral-200 hover:bg-ws-surface-container transition-colors cursor-pointer disabled:opacity-50"
        >
          <span>Moje notatki</span>
          <ArrowRight className="w-3.5 h-3.5 stroke-[1.75]" />
        </button>
      </div>

      {/* Central Hero Capture Area */}
      <div className="flex-1 flex flex-col items-center justify-center text-center px-2 max-w-sm mx-auto w-full">
        {state === "uploading" ? (
          <div className="space-y-4">
            <div className="w-24 h-24 mx-auto rounded-full bg-white dark:bg-neutral-900 border border-ws-outline-variant/75 dark:border-neutral-800 shadow-sm flex items-center justify-center">
              <Loader2 className="w-9 h-9 animate-spin text-ws-primary stroke-[1.75]" />
            </div>
            <div className="space-y-1">
              <h1 className="font-headline text-xl font-semibold text-ws-on-surface dark:text-neutral-50">
                Zapisywanie notatki...
              </h1>
              <p className="text-sm text-ws-on-surface-variant dark:text-neutral-400">
                AI dobiera tytuł i układa zwięzłą treść
              </p>
            </div>
          </div>
        ) : state === "recording" ? (
          <div className="w-full space-y-7">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 text-xs font-semibold">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                <span>Nagrywanie</span>
              </div>
              <div className="font-wsmono text-5xl font-semibold tracking-tight tabular-nums text-ws-on-surface dark:text-neutral-50">
                {formatSec(elapsedSec)}
              </div>
            </div>

            {/* Live Waveform */}
            <div className="flex items-center justify-center gap-1.5 h-12">
              {[0.45, 0.7, 0.9, 1, 0.9, 0.7, 0.45].map((weight, idx) => {
                const h = Math.max(8, Math.round(10 + (audioLevel / 100) * 36 * weight));
                return (
                  <div
                    key={idx}
                    style={{ height: `${h}px` }}
                    className="w-1.5 rounded-full bg-ws-on-surface dark:bg-neutral-100 transition-[height] duration-75"
                  />
                );
              })}
            </div>

            {/* Primary Stop & Save Button */}
            <div className="flex flex-col items-center gap-4 pt-2">
              <button
                type="button"
                onClick={stopAndSave}
                className="w-28 h-28 rounded-full bg-rose-600 hover:bg-rose-700 active:scale-95 text-white shadow-xl shadow-rose-600/25 flex items-center justify-center transition-transform cursor-pointer"
                aria-label="Zakończ i zapisz notatkę"
              >
                <Square className="w-9 h-9 fill-current" />
              </button>

              <button
                type="button"
                onClick={stopAndSave}
                className="w-full max-w-[240px] py-3 rounded-full bg-ws-on-surface dark:bg-white text-white dark:text-neutral-900 text-sm font-semibold active:scale-[0.98] transition-transform cursor-pointer"
              >
                Zakończ i zapisz
              </button>

              <button
                type="button"
                onClick={cancelRecording}
                className="text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400 hover:text-ws-on-surface py-1 px-3 cursor-pointer"
              >
                Anuluj nagranie
              </button>
            </div>
          </div>
        ) : (
          <div className="w-full space-y-8">
            <div className="space-y-2">
              <h1 className="font-headline text-2xl font-semibold tracking-tight text-ws-on-surface dark:text-neutral-50">
                Nagraj szybką myśl
              </h1>
              <p className="text-sm text-ws-on-surface-variant dark:text-neutral-400 leading-relaxed">
                Powiedz, co masz do zapisania — AI dobierze tytuł i ułoży zwięzłą listę lub tekst.
              </p>
            </div>

            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => void startRecording()}
                className="relative w-32 h-32 rounded-full bg-ws-on-surface dark:bg-white text-white dark:text-neutral-900 shadow-xl shadow-slate-900/15 flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
                aria-label="Rozpocznij nagrywanie notatki głosowej"
              >
                <span className="absolute inset-0 rounded-full ring-8 ring-slate-900/5 dark:ring-white/10" />
                <Mic className="w-11 h-11 stroke-[1.75]" />
              </button>
            </div>

            <div className="text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400">
              Dotknij mikrofon, aby zacząć mówić
            </div>

            {error && (
              <div className="px-4 py-2.5 rounded-2xl bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}
          </div>
        )}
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
