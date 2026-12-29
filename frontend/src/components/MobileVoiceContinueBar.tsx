import React, { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square, X } from "lucide-react";
import {
  analyzeVoiceSupplement,
  applyVoiceSupplement,
  type Note,
} from "../services/api";

interface MobileVoiceContinueBarProps {
  noteId: string;
  disabled?: boolean;
  onApplied: (updatedNote: Note, revisionId: string) => void;
}

type BarState = "idle" | "recording" | "processing";

function pickAudioMime(): string {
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
    } catch {}
  }
  return "";
}

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * Minimalistyczny, przypięty u dołu ekranu pasek dogrywania dalszego ciągu notatki
 * (wyłącznie w wersji mobilnej i PWA — 1 klik nagrywa, 1 klik analizuje i bezpiecznie dopisuje).
 */
export const MobileVoiceContinueBar: React.FC<MobileVoiceContinueBarProps> = ({
  noteId,
  disabled = false,
  onApplied,
}) => {
  const [state, setState] = useState<BarState>("idle");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);

  const stopResources = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {}
      }
      stopResources();
    };
  }, []);

  const processAndAppend = async (blob: Blob) => {
    if (!blob || blob.size === 0) {
      setState("idle");
      setError("Nagranie jest puste. Spróbuj ponownie.");
      return;
    }
    setState("processing");
    setError(null);
    try {
      const analysis = await analyzeVoiceSupplement(noteId, blob, "", null);
      const applied = await applyVoiceSupplement(noteId, {
        mode: "append",
        base_content_hash: analysis.base_content_hash,
        subnote_title: analysis.subnote_title || "Ciąg dalszy",
        summary: analysis.summary,
        append_markdown: analysis.append_markdown,
        raw_transcript: analysis.raw_transcript,
        audio_url: analysis.audio_url ?? null,
        audio_type: analysis.audio_type ?? null,
        sketch_url: null,
        events: analysis.events,
        replace_events: Boolean(analysis.replace_events),
        suggested_assignees: analysis.suggested_assignees,
        explicit_consent: true,
        allow_modifications_consent: false,
      });
      setState("idle");
      setElapsedSec(0);
      onApplied(applied.note, applied.revision_id);
    } catch (err) {
      setState("idle");
      setError(
        err instanceof Error
          ? err.message
          : "Nie udało się dopisać nagrania. Spróbuj ponownie."
      );
    }
  };

  const startRecording = async () => {
    if (disabled || state !== "idle") return;
    setError(null);
    cancelledRef.current = false;
    chunksRef.current = [];
    setElapsedSec(0);

    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Brak dostępu do mikrofonu w tej przeglądarce.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      streamRef.current = stream;

      const mime = pickAudioMime();
      const recorder = mime
        ? new MediaRecorder(stream, { mimeType: mime })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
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
        void processAndAppend(blob);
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
          ? "Zezwól przeglądarce na dostęp do mikrofonu."
          : "Nie udało się uruchomić mikrofonu."
      );
    }
  };

  const stopAndAppend = () => {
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

  return (
    <div className="shrink-0 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] bg-ws-surface-lowest/95 dark:bg-[#1B1D22]/95 backdrop-blur-md border-t border-ws-outline-variant/65 dark:border-neutral-800">
      {error && (
        <div className="mb-2.5 px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="p-0.5 text-rose-600 cursor-pointer"
            aria-label="Zamknij komunikat"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {state === "processing" ? (
        <div className="w-full py-3.5 px-5 rounded-full bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/75 dark:border-neutral-800 flex items-center justify-center gap-2.5 text-sm font-medium text-ws-on-surface dark:text-neutral-200">
          <Loader2 className="w-4 h-4 animate-spin text-ws-primary stroke-[1.75]" />
          <span>AI dopisuje ciąg dalszy...</span>
        </div>
      ) : state === "recording" ? (
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={cancelRecording}
            className="w-11 h-11 rounded-full bg-ws-surface-low dark:bg-neutral-800 text-ws-on-surface-variant hover:text-ws-on-surface flex items-center justify-center shrink-0 cursor-pointer"
            aria-label="Anuluj nagrywanie"
          >
            <X className="w-5 h-5 stroke-[1.75]" />
          </button>

          <div className="flex-1 flex items-center justify-center gap-2 px-3 py-2.5 rounded-full bg-rose-50 dark:bg-rose-950/35 text-rose-700 dark:text-rose-300 text-sm font-wsmono font-semibold tabular-nums">
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
            <span>{formatSec(elapsedSec)}</span>
          </div>

          <button
            type="button"
            onClick={stopAndAppend}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-full bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-sm font-semibold shadow-sm transition-transform cursor-pointer shrink-0"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>Dopisz</span>
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={() => void startRecording()}
          className="w-full py-3.5 px-5 rounded-full bg-ws-on-surface dark:bg-white text-white dark:text-neutral-900 text-sm font-semibold flex items-center justify-center gap-2.5 shadow-sm active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-45"
        >
          <Mic className="w-4 h-4 stroke-[1.75]" />
          <span>Dograj ciąg dalszy</span>
        </button>
      )}
    </div>
  );
};
