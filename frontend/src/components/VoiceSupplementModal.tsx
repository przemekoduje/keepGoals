import React, { useEffect, useRef, useState } from "react";
import {
  Mic,
  Square,
  Pause,
  Play,
  Upload,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  Check,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  X,
  Loader2,
  Plus,
  Layers,
  FileText,
  Pencil,
  PenTool,
} from "lucide-react";
import {
  analyzeVoiceSupplement,
  applyVoiceSupplement,
  refineSketchWithAi,
  type EditableDiagramScene,
  type Note,
  type VoiceSupplementAnalysisResponse,
} from "../services/api";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { SketchPad, type SketchPadHandle } from "./SketchPad";
import { EditableAiDiagram, type EditableAiDiagramHandle } from "./EditableAiDiagram";

interface VoiceSupplementModalProps {
  note: Note;
  onClose: () => void;
  onApplied: (updatedNote: Note, revisionId: string, mode: "append" | "merge") => void;
  initialSketchBlob?: Blob | null;
  initialExtraText?: string;
}

type Step = "record" | "analyzing" | "preview";
type RecordState = "idle" | "recording" | "paused" | "ready";

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export const VoiceSupplementModal: React.FC<VoiceSupplementModalProps> = ({
  note,
  onClose,
  onApplied,
  initialSketchBlob = null,
  initialExtraText = "",
}) => {
  const [step, setStep] = useState<Step>("record");
  const [recordState, setRecordState] = useState<RecordState>("idle");
  const [durationSec, setDurationSec] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [extraText, setExtraText] = useState(initialExtraText);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [showSketchPad, setShowSketchPad] = useState(false);
  const [hasSketchDrawing, setHasSketchDrawing] = useState(false);
  const [sketchSubView, setSketchSubView] = useState<"sketch" | "ai">("sketch");
  const [aiDiagramScene, setAiDiagramScene] = useState<EditableDiagramScene | null>(null);
  const [aiSceneGenId, setAiSceneGenId] = useState(0);
  const [isRefiningSketchAi, setIsRefiningSketchAi] = useState(false);
  const [attachedSketchBlob, setAttachedSketchBlob] = useState<Blob | null>(initialSketchBlob);
  const [attachedSketchPreviewUrl, setAttachedSketchPreviewUrl] = useState<string | null>(() =>
    initialSketchBlob ? URL.createObjectURL(initialSketchBlob) : null
  );
  const sketchPadRef = useRef<SketchPadHandle>(null);
  const aiDiagramRef = useRef<EditableAiDiagramHandle>(null);

  const [analysis, setAnalysis] = useState<VoiceSupplementAnalysisResponse | null>(null);
  const [mode, setMode] = useState<"append" | "merge">("append");
  const [editedAppendMd, setEditedAppendMd] = useState("");
  const [isEditingAppend, setIsEditingAppend] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [mergeConsent, setMergeConsent] = useState(false);
  const [modificationsConsent, setModificationsConsent] = useState(false);
  const [isApplying, setIsApplying] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const stopMediaResources = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (analyserRafRef.current !== null) {
      window.cancelAnimationFrame(analyserRafRef.current);
      analyserRafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setAudioLevel(0);
  };

  useEffect(() => {
    return () => {
      stopMediaResources();
      if (recordedAudioUrl) {
        URL.revokeObjectURL(recordedAudioUrl);
      }
      if (attachedSketchPreviewUrl) {
        URL.revokeObjectURL(attachedSketchPreviewUrl);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startRecording = async () => {
    setErrorMsg(null);
    if (recordedAudioUrl) {
      URL.revokeObjectURL(recordedAudioUrl);
      setRecordedAudioUrl(null);
    }
    setRecordedBlob(null);
    setUploadedFileName(null);
    chunksRef.current = [];

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      // Live microphone volume meter
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const dataArray = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteTimeDomainData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) {
            const v = (dataArray[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / dataArray.length);
          setAudioLevel(Math.min(1, rms * 4.5));
          analyserRafRef.current = window.requestAnimationFrame(tick);
        };
        tick();
      } catch {
        // Ignore visualizer failure; recording still works
      }

      const preferredTypes = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
        "audio/ogg",
      ];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || "";
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const finalType = recorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: finalType });
        stopMediaResources();
        if (blob.size > 0) {
          setRecordedBlob(blob);
          setRecordedAudioUrl(URL.createObjectURL(blob));
          setRecordState("ready");
        } else {
          setRecordState("idle");
        }
      };

      recorder.start(250);
      setDurationSec(0);
      setRecordState("recording");
      timerRef.current = window.setInterval(() => {
        setDurationSec((s) => s + 1);
      }, 1000);
    } catch (err) {
      stopMediaResources();
      setErrorMsg(
        err instanceof Error
          ? `Brak dostępu do mikrofonu: ${err.message}`
          : "Nie udało się uruchomić mikrofonu. Sprawdź uprawnienia w przeglądarce."
      );
    }
  };

  const pauseRecording = () => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state === "recording") {
      rec.pause();
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setRecordState("paused");
    }
  };

  const resumeRecording = () => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state === "paused") {
      rec.resume();
      timerRef.current = window.setInterval(() => {
        setDurationSec((s) => s + 1);
      }, 1000);
      setRecordState("recording");
    }
  };

  const stopRecording = () => {
    const rec = mediaRecorderRef.current;
    if (rec && (rec.state === "recording" || rec.state === "paused")) {
      rec.stop();
    }
  };

  const getActiveSketchBlob = async (): Promise<Blob | null> => {
    if (sketchSubView === "ai" && aiDiagramRef.current) {
      return await aiDiagramRef.current.exportPngBlob();
    }
    if (sketchPadRef.current && !sketchPadRef.current.isEmpty()) {
      return await sketchPadRef.current.exportPngBlob();
    }
    return attachedSketchBlob;
  };

  const handleRefineLiveSketchWithAi = async () => {
    const rawBlob =
      (sketchPadRef.current && !sketchPadRef.current.isEmpty()
        ? await sketchPadRef.current.exportPngBlob()
        : attachedSketchBlob) ?? null;
    if (!rawBlob) {
      setErrorMsg("Narysuj najpierw szkic na płótnie.");
      return;
    }
    setIsRefiningSketchAi(true);
    setErrorMsg(null);
    try {
      const scene = await refineSketchWithAi(note.id, rawBlob, extraText);
      setAiDiagramScene(scene);
      setAiSceneGenId((n) => n + 1);
      setSketchSubView("ai");
      setShowSketchPad(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Nie udało się wygenerować edytowalnej wersji szkicu."
      );
    } finally {
      setIsRefiningSketchAi(false);
    }
  };

  const handleStopAndAnalyze = async () => {
    const rec = mediaRecorderRef.current;
    const sketchBlob = await getActiveSketchBlob();
    if (rec && (rec.state === "recording" || rec.state === "paused")) {
      setErrorMsg(null);
      const blobPromise = new Promise<Blob>((resolve) => {
        rec.onstop = () => {
          const finalType = rec.mimeType || "audio/webm";
          const blob = new Blob(chunksRef.current, { type: finalType });
          stopMediaResources();
          resolve(blob);
        };
      });
      rec.stop();
      const blob = await blobPromise;
      if (blob.size === 0 && !extraText.trim() && !sketchBlob) {
        setRecordState("idle");
        setErrorMsg("Nagranie jest puste. Spróbuj nagrać ponownie lub narysuj szkic.");
        return;
      }
      setRecordedBlob(blob);
      setRecordedAudioUrl(URL.createObjectURL(blob));
      setRecordState("ready");
      await runAnalyze(blob.size > 0 ? blob : null, extraText, sketchBlob);
    } else {
      await runAnalyze(recordedBlob, extraText, sketchBlob);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    if (recordedAudioUrl) {
      URL.revokeObjectURL(recordedAudioUrl);
    }
    setRecordedBlob(file);
    setRecordedAudioUrl(URL.createObjectURL(file));
    setUploadedFileName(file.name);
    setRecordState("ready");
    e.target.value = "";
  };

  const resetRecording = () => {
    stopMediaResources();
    if (recordedAudioUrl) {
      URL.revokeObjectURL(recordedAudioUrl);
      setRecordedAudioUrl(null);
    }
    setRecordedBlob(null);
    setUploadedFileName(null);
    setDurationSec(0);
    setRecordState("idle");
    setAnalysis(null);
    setMergeConsent(false);
    setModificationsConsent(false);
    setIsEditingAppend(false);
    setErrorMsg(null);
    setStep("record");
  };

  const runAnalyze = async (blob: Blob | null, text: string, sketchBlob: Blob | null = null) => {
    const resolvedSketch = sketchBlob ?? (await getActiveSketchBlob());
    if (!blob && !text.trim() && !resolvedSketch) {
      setErrorMsg("Nagraj głosówkę, naszkicuj coś na płótnie lub wpisz treść subnotatki.");
      return;
    }
    setErrorMsg(null);
    setStep("analyzing");
    try {
      const res = await analyzeVoiceSupplement(note.id, blob, text, resolvedSketch);
      setAnalysis(res);
      setEditedAppendMd(res.append_markdown);
      setMode("append");
      setMergeConsent(false);
      setModificationsConsent(false);
      setIsEditingAppend(false);
      setStep("preview");
    } catch (err) {
      setStep("record");
      setErrorMsg(
        err instanceof Error ? err.message : "Nie udało się przeanalizować subnotatki."
      );
    }
  };

  const handleApply = async () => {
    if (!analysis) return;
    if (mode === "merge") {
      if (!mergeConsent) return;
      if (!analysis.integrity.all_original_lines_preserved && !modificationsConsent) return;
    }

    setIsApplying(true);
    setErrorMsg(null);
    try {
      const res = await applyVoiceSupplement(note.id, {
        mode,
        base_content_hash: analysis.base_content_hash,
        subnote_title: analysis.subnote_title,
        summary: analysis.summary,
        append_markdown: editedAppendMd.trim() || analysis.append_markdown,
        merged_markdown: mode === "merge" ? analysis.merged_markdown : undefined,
        raw_transcript: analysis.raw_transcript,
        audio_url: analysis.audio_url ?? null,
        audio_type: analysis.audio_type ?? null,
        sketch_url: analysis.sketch_url ?? null,
        sketch_scene:
          sketchSubView === "ai" && aiDiagramScene
            ? (aiDiagramRef.current?.getScene() ?? aiDiagramScene)
            : null,
        events: analysis.events,
        replace_events: Boolean(analysis.replace_events),
        suggested_assignees: analysis.suggested_assignees,
        explicit_consent: mode === "merge" ? mergeConsent : true,
        allow_modifications_consent:
          mode === "merge" && !analysis.integrity.all_original_lines_preserved
            ? modificationsConsent
            : false,
      });
      onApplied(res.note, res.revision_id, res.mode);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Nie udało się zapisać uzupełnienia notatki."
      );
    } finally {
      setIsApplying(false);
    }
  };

  const canSubmitPreview =
    Boolean(analysis) &&
    !isApplying &&
    (mode === "append"
      ? (editedAppendMd.trim() || analysis?.append_markdown || "").length > 0
      : mergeConsent &&
        (analysis?.integrity.all_original_lines_preserved || modificationsConsent));

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && recordState !== "recording" && !isApplying) {
          onClose();
        }
      }}
    >
      <div
        className={`w-full ${
          showSketchPad && step === "record"
            ? sketchSubView === "ai"
              ? "max-w-6xl"
              : "max-w-4xl"
            : "max-w-3xl"
        } max-h-[92vh] flex flex-col rounded-3xl bg-ws-surface-lowest dark:bg-[#191B20] border border-ws-outline-variant/85 dark:border-neutral-800 shadow-2xl overflow-hidden transition-[max-width] duration-200`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-ws-outline-variant/70 dark:border-neutral-800 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-ws-surface-container dark:bg-neutral-800 flex items-center justify-center text-ws-on-surface dark:text-neutral-100 shrink-0">
              <Mic className="w-4 h-4 stroke-[1.75]" />
            </div>
            <div className="min-w-0">
              <h2 className="font-headline text-base sm:text-lg font-semibold text-ws-on-surface dark:text-neutral-50 truncate">
                Uzupełnij notatkę głosowo (Subnotatka AI)
              </h2>
              <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 truncate">
                {note.title || "Wybrana notatka"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopMediaResources();
              onClose();
            }}
            disabled={isApplying}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-ws-on-surface-variant hover:text-ws-on-surface hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
            title="Zamknij"
          >
            <X className="w-4 h-4 stroke-[1.75]" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Protection banner */}
          <div className="flex items-start gap-3 px-4 py-3 rounded-2xl bg-ws-surface-low dark:bg-neutral-900/70 border border-ws-outline-variant/70 dark:border-neutral-800">
            <ShieldCheck className="w-4 h-4 text-ws-primary dark:text-blue-300 mt-0.5 shrink-0 stroke-[1.75]" />
            <p className="text-xs leading-relaxed text-ws-on-surface-variant dark:text-neutral-300">
              <strong className="font-semibold text-ws-on-surface dark:text-neutral-100">
                Ochrona istniejącej treści:
              </strong>{" "}
              Twoja dotychczasowa notatka nie zostanie zmieniona bez Twojej zgody. Najpierw zobaczysz
              wynik analizy AI, a przed każdym zapisem automatycznie tworzona jest kopia bezpieczeństwa
              z możliwością cofnięcia 1 kliknięciem.
            </p>
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2.5 px-4 py-3 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-700 dark:text-rose-300">
              <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 stroke-[1.75]" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* STEP 1: RECORD / INPUT */}
          {step === "record" && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-ws-outline-variant/80 dark:border-neutral-800 bg-ws-surface-low/60 dark:bg-neutral-900/40 p-6 flex flex-col items-center text-center gap-4">
                {/* Live mic level visualizer */}
                <div className="flex items-center justify-center gap-1 h-8">
                  {[0.35, 0.65, 1, 0.8, 0.5, 0.9, 0.45].map((mult, idx) => {
                    const activeHeight =
                      recordState === "recording"
                        ? Math.max(6, Math.round(6 + audioLevel * 26 * mult))
                        : 6;
                    return (
                      <span
                        key={idx}
                        style={{ height: `${activeHeight}px` }}
                        className={`w-1.5 rounded-full transition-all duration-100 ${
                          recordState === "recording"
                            ? "bg-ws-primary dark:bg-blue-400"
                            : "bg-ws-outline-variant dark:bg-neutral-700"
                        }`}
                      />
                    );
                  })}
                </div>

                <div className="font-wsmono text-2xl font-semibold tracking-tight text-ws-on-surface dark:text-neutral-100 tabular-nums">
                  {formatDuration(durationSec)}
                </div>

                <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 max-w-md">
                  {recordState === "idle" &&
                    "Kliknij poniżej i podyktuj nowe ustalenia, zadania lub uzupełnienia do tej notatki."}
                  {recordState === "recording" &&
                    "Nagrywanie aktywne — mów swobodnie. Po zakończeniu AI przeanalizuje nagranie w kontekście notatki."}
                  {recordState === "paused" && "Nagrywanie wstrzymane — możesz wznowić lub przejść do analizy AI."}
                  {recordState === "ready" &&
                    (uploadedFileName
                      ? `Załączono plik audio: ${uploadedFileName}`
                      : "Nagranie gotowe — odsłuchaj poniżej lub wyślij do analizy AI.")}
                </p>

                {/* Controls */}
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  {recordState === "idle" && (
                    <>
                      <button
                        type="button"
                        onClick={startRecording}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-sm font-medium transition-colors cursor-pointer"
                      >
                        <Mic className="w-4 h-4 stroke-[1.75]" />
                        <span>Rozpocznij nagrywanie</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-xs sm:text-sm font-medium text-ws-on-surface dark:text-neutral-200 hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                      >
                        <Upload className="w-4 h-4 stroke-[1.75]" />
                        <span>Wgraj plik audio</span>
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="audio/*"
                        onChange={handleFileUpload}
                        className="hidden"
                      />
                    </>
                  )}

                  {recordState === "recording" && (
                    <>
                      <button
                        type="button"
                        onClick={pauseRecording}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-sm font-medium text-ws-on-surface dark:text-neutral-100 hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                      >
                        <Pause className="w-4 h-4 stroke-[1.75]" />
                        <span>Pauza</span>
                      </button>
                      <button
                        type="button"
                        onClick={stopRecording}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-sm font-medium text-ws-on-surface dark:text-neutral-100 hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                      >
                        <Square className="w-3.5 h-3.5 stroke-[1.75]" />
                        <span>Zatrzymaj</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleStopAndAnalyze}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-sm font-medium transition-colors cursor-pointer"
                      >
                        <Sparkles className="w-4 h-4 stroke-[1.75]" />
                        <span>Zakończ i analizuj AI</span>
                      </button>
                    </>
                  )}

                  {recordState === "paused" && (
                    <>
                      <button
                        type="button"
                        onClick={resumeRecording}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-sm font-medium text-ws-on-surface dark:text-neutral-100 hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                      >
                        <Play className="w-4 h-4 stroke-[1.75]" />
                        <span>Wznów</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleStopAndAnalyze}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-sm font-medium transition-colors cursor-pointer"
                      >
                        <Sparkles className="w-4 h-4 stroke-[1.75]" />
                        <span>Zakończ i analizuj AI</span>
                      </button>
                    </>
                  )}

                  {recordState === "ready" && (
                    <>
                      <button
                        type="button"
                        onClick={resetRecording}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-sm font-medium text-ws-on-surface dark:text-neutral-200 hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4 stroke-[1.75]" />
                        <span>Nagraj ponownie</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => runAnalyze(recordedBlob, extraText)}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-sm font-medium transition-colors cursor-pointer"
                      >
                        <Sparkles className="w-4 h-4 stroke-[1.75]" />
                        <span>Przeanalizuj przez AI</span>
                      </button>
                    </>
                  )}
                </div>

                {recordedAudioUrl && recordState === "ready" && (
                  <audio controls src={recordedAudioUrl} className="w-full max-w-md h-9 mt-1" />
                )}

                {/* Toggle live sketchpad during recording */}
                <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSketchPad((v) => !v)}
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                      showSketchPad || hasSketchDrawing
                        ? "bg-ws-primary-container/70 dark:bg-[#005BBF]/25 border-ws-primary/40 text-ws-primary dark:text-blue-200"
                        : "bg-ws-surface-lowest dark:bg-neutral-900 border-ws-outline-variant dark:border-neutral-700 text-ws-on-surface-variant dark:text-neutral-300 hover:text-ws-on-surface hover:bg-ws-surface-container dark:hover:bg-neutral-800"
                    }`}
                  >
                    <PenTool className="w-3.5 h-3.5 stroke-[1.75]" />
                    <span>
                      {showSketchPad
                        ? "Ukryj szkicownik (szkic zostanie zachowany)"
                        : hasSketchDrawing
                          ? "Edytuj szkic (gotowy do analizy AI)"
                          : "Szkicuj podczas mówienia"}
                    </span>
                  </button>
                </div>
              </div>

              {/* Pre-attached sketch from standalone NoteSketchModal */}
              {attachedSketchPreviewUrl && !hasSketchDrawing && (
                <div className="rounded-2xl border border-ws-outline-variant/80 dark:border-neutral-800 bg-ws-surface-low/60 dark:bg-neutral-900/40 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ws-on-surface dark:text-neutral-200">
                      <PenTool className="w-3.5 h-3.5 stroke-[1.75]" />
                      <span>Załączony szkic (AI przeanalizuje go razem z Twoim głosem)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        URL.revokeObjectURL(attachedSketchPreviewUrl);
                        setAttachedSketchPreviewUrl(null);
                        setAttachedSketchBlob(null);
                      }}
                      className="text-xs text-ws-on-surface-variant hover:text-rose-600 cursor-pointer"
                    >
                      Usuń szkic
                    </button>
                  </div>
                  <img
                    src={attachedSketchPreviewUrl}
                    alt="Załączony szkic"
                    className="max-h-48 rounded-xl border border-ws-outline-variant/70 bg-white object-contain"
                  />
                </div>
              )}

              {/* Live SketchPad + Editable AI Version (kept mounted while hidden so strokes are never lost during recording) */}
              <div className={showSketchPad ? "space-y-2.5" : "hidden"}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400">
                    {sketchSubView === "ai"
                      ? "Edytowalna wersja AI — przesuwaj, poprawiaj napisy lub poproś AI o korektę"
                      : "Szkicownik na żywo — rysuj w trakcie mówienia lub wygeneruj czystą wersję AI"}
                  </span>
                  <div className="flex items-center gap-2">
                    {aiDiagramScene && (
                      <div className="inline-flex items-center rounded-full bg-ws-surface-container dark:bg-neutral-800 p-0.5">
                        <button
                          type="button"
                          onClick={() => setSketchSubView("ai")}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer ${
                            sketchSubView === "ai"
                              ? "bg-white dark:bg-neutral-950 text-ws-on-surface dark:text-white shadow-xs"
                              : "text-ws-on-surface-variant"
                          }`}
                        >
                          Wersja AI
                        </button>
                        <button
                          type="button"
                          onClick={() => setSketchSubView("sketch")}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer ${
                            sketchSubView === "sketch"
                              ? "bg-white dark:bg-neutral-950 text-ws-on-surface dark:text-white shadow-xs"
                              : "text-ws-on-surface-variant"
                          }`}
                        >
                          Odręczny
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={handleRefineLiveSketchWithAi}
                      disabled={(!hasSketchDrawing && !attachedSketchBlob) || isRefiningSketchAi}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-primary dark:text-blue-200 hover:bg-ws-surface-high disabled:opacity-45 disabled:cursor-not-allowed text-[11px] font-medium transition-colors cursor-pointer"
                    >
                      {isRefiningSketchAi ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin stroke-[1.75]" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5 stroke-[1.75]" />
                      )}
                      <span>
                        {isRefiningSketchAi ? "AI porządkuje..." : "Zaproponuj wersję AI (edytowalną)"}
                      </span>
                    </button>
                  </div>
                </div>

                <div className={sketchSubView === "sketch" ? "" : "hidden"}>
                  <SketchPad
                    ref={sketchPadRef}
                    height={280}
                    compact
                    onHasDrawingChange={setHasSketchDrawing}
                  />
                </div>

                {sketchSubView === "ai" && aiDiagramScene && (
                  <EditableAiDiagram
                    key={aiSceneGenId}
                    ref={aiDiagramRef}
                    noteId={note.id}
                    initialScene={aiDiagramScene}
                    onSceneChange={setAiDiagramScene}
                    compact
                  />
                )}
              </div>

              {/* Optional text supplement / hint */}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400">
                  Opcjonalna subnotatka tekstowa lub wskazówka dla AI (możesz też wysłać sam tekst)
                </label>
                <textarea
                  value={extraText}
                  onChange={(e) => setExtraText(e.target.value)}
                  rows={3}
                  placeholder="Np. dodaj nowe punkty do listy zadań albo wpisz dodatkowy komentarz do analizy AI..."
                  className="w-full rounded-2xl bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-800 px-4 py-3 text-sm text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary resize-none"
                />
              </div>
            </div>
          )}

          {/* STEP 2: ANALYZING */}
          {step === "analyzing" && (
            <div className="py-16 flex flex-col items-center justify-center text-center gap-3">
              <Loader2 className="w-8 h-8 animate-spin text-ws-primary stroke-[1.75]" />
              <div className="font-headline text-base font-semibold text-ws-on-surface dark:text-neutral-100">
                Analizuję subnotatkę głosową przez AI...
              </div>
              <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 max-w-md">
                Transkrybuję nagranie, porządkuję nowe wątki i zadania oraz sprawdzam integralność
                istniejącej notatki. Żadne zmiany nie zostały jeszcze zapisane.
              </p>
            </div>
          )}

          {/* STEP 3: PREVIEW & EXPLICIT CONSENT */}
          {step === "preview" && analysis && (
            <div className="space-y-4">
              {/* AI Summary & Collapsible Transcript */}
              <div className="rounded-2xl border border-ws-outline-variant/75 dark:border-neutral-800 bg-ws-surface-low/60 dark:bg-neutral-900/40 p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-semibold uppercase tracking-wider text-ws-on-surface-variant dark:text-neutral-400">
                      Podsumowanie subnotatki AI
                    </div>
                    <div className="text-sm font-semibold text-ws-on-surface dark:text-neutral-100">
                      {analysis.subnote_title}
                    </div>
                    {analysis.summary && (
                      <p className="text-xs text-ws-on-surface-variant dark:text-neutral-300 leading-relaxed">
                        {analysis.summary}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowTranscript((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-ws-on-surface-variant hover:text-ws-on-surface bg-ws-surface-lowest dark:bg-neutral-800 border border-ws-outline-variant/70 dark:border-neutral-700 cursor-pointer shrink-0"
                  >
                    <FileText className="w-3.5 h-3.5 stroke-[1.75]" />
                    <span>Transkrypcja</span>
                    {showTranscript ? (
                      <ChevronUp className="w-3.5 h-3.5 stroke-[1.75]" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 stroke-[1.75]" />
                    )}
                  </button>
                </div>

                {showTranscript && (
                  <div className="pt-2.5 border-t border-ws-outline-variant/60 dark:border-neutral-800 text-xs leading-relaxed text-ws-on-surface-variant dark:text-neutral-300 whitespace-pre-wrap">
                    {analysis.raw_transcript}
                  </div>
                )}
              </div>

              {/* Mode Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setMode("append")}
                  className={`text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                    mode === "append"
                      ? "border-ws-primary bg-ws-primary-container/35 dark:bg-[#005BBF]/20 ring-1 ring-ws-primary/30"
                      : "border-ws-outline-variant/80 dark:border-neutral-800 bg-ws-surface-lowest dark:bg-neutral-900/50 hover:border-ws-outline"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-ws-on-surface dark:text-neutral-100">
                      <Plus className="w-4 h-4 stroke-[1.75]" />
                      <span>Dopisz jako nową subnotatkę</span>
                    </span>
                    <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300">
                      Zalecane
                    </span>
                  </div>
                  <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 leading-relaxed">
                    100% gwarancji: dotychczasowa treść ({analysis.integrity.original_lines_count}{" "}
                    linii, {analysis.integrity.original_tasks_count} zadań) pozostaje nietknięta, a
                    nowa sekcja zostaje dopisana pod spodem.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setMode("merge")}
                  className={`text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                    mode === "merge"
                      ? "border-ws-primary bg-ws-primary-container/35 dark:bg-[#005BBF]/20 ring-1 ring-ws-primary/30"
                      : "border-ws-outline-variant/80 dark:border-neutral-800 bg-ws-surface-lowest dark:bg-neutral-900/50 hover:border-ws-outline"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-ws-on-surface dark:text-neutral-100">
                      <Layers className="w-4 h-4 stroke-[1.75]" />
                      <span>Wpleć w istniejące sekcje</span>
                    </span>
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300">
                      Wymaga zgody
                    </span>
                  </div>
                  <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 leading-relaxed">
                    AI wplata nowe wpisy w pasujące sekcje istniejącej notatki. Walidator sprawdza,
                    czy nie usunięto żadnej starej linii ani zadania.
                  </p>
                </button>
              </div>

              {/* MODE 1: APPEND PREVIEW */}
              {mode === "append" && (
                <div className="rounded-2xl border border-ws-outline-variant/80 dark:border-neutral-800 bg-ws-surface-lowest dark:bg-[#14161A] overflow-hidden">
                  <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-ws-surface-low dark:bg-neutral-900/70 border-b border-ws-outline-variant/70 dark:border-neutral-800">
                    <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                      <ShieldCheck className="w-4 h-4 stroke-[1.75]" />
                      <span>Podgląd nowej sekcji do dopisania pod oryginałem</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsEditingAppend((v) => !v)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-ws-on-surface-variant hover:text-ws-on-surface cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 stroke-[1.75]" />
                      <span>{isEditingAppend ? "Podgląd" : "Popraw tekst"}</span>
                    </button>
                  </div>
                  <div className="p-4 sm:p-5 max-h-[300px] overflow-y-auto">
                    {isEditingAppend ? (
                      <textarea
                        value={editedAppendMd}
                        onChange={(e) => setEditedAppendMd(e.target.value)}
                        rows={8}
                        className="w-full rounded-xl bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 p-3 text-sm text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary"
                      />
                    ) : (
                      <div className="space-y-4">
                        <MarkdownRenderer
                          variant="document"
                          content={editedAppendMd}
                          groupCompletedItems={false}
                        />
                        {analysis.sketch_url && (
                          <figure className="pt-2">
                            <img
                              src={analysis.sketch_url}
                              alt={`Szkic: ${analysis.subnote_title}`}
                              className="max-h-64 rounded-xl border border-ws-outline-variant/80 bg-white object-contain"
                            />
                            <figcaption className="mt-1 text-xs text-ws-on-surface-variant">
                              Szkic: {analysis.subnote_title}
                            </figcaption>
                          </figure>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* MODE 2: MERGE INTEGRITY REPORT + DIFF + MANDATORY CONSENT */}
              {mode === "merge" && (
                <div className="space-y-3">
                  {analysis.integrity.all_original_lines_preserved ? (
                    <div className="flex items-start gap-2.5 px-4 py-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-800 dark:text-emerald-300">
                      <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 stroke-[1.75]" />
                      <span>
                        <strong>Zweryfikowano integralność (100%):</strong> wszystkie{" "}
                        {analysis.integrity.original_lines_count} dotychczasowych linii i{" "}
                        {analysis.integrity.original_tasks_count} zadań pozostały bez zmian.
                        Dopisano {analysis.integrity.added_lines_count} nowych linii.
                      </span>
                    </div>
                  ) : (
                    <div className="px-4 py-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800/70 space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                          <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 stroke-[1.75]" />
                          <div>
                            <strong>Wykryto zmianę w oryginalnej treści!</strong> AI zmodyfikowało
                            lub pominęło {analysis.integrity.missing_original_lines_count} linii z
                            oryginału (w tym {analysis.integrity.missing_original_tasks_count}{" "}
                            zadań). Zalecamy użycie bezpiecznego trybu „Dopisz jako nową
                            subnotatkę”.
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setMode("append")}
                          className="px-3 py-1.5 rounded-full bg-amber-900 text-white text-[11px] font-medium hover:bg-amber-800 cursor-pointer shrink-0"
                        >
                          Przełącz na bezpieczny tryb
                        </button>
                      </div>
                      <ul className="pl-6 space-y-1 text-[11px] font-wsmono text-rose-700 dark:text-rose-300 max-h-28 overflow-y-auto">
                        {analysis.integrity.missing_original_lines.map((line, i) => (
                          <li key={i} className="truncate">
                            − {line}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Added lines summary */}
                  {analysis.integrity.added_lines.length > 0 && (
                    <div className="rounded-2xl border border-ws-outline-variant/80 dark:border-neutral-800 bg-ws-surface-lowest dark:bg-[#14161A] overflow-hidden">
                      <div className="px-4 py-2 bg-ws-surface-low dark:bg-neutral-900/70 border-b border-ws-outline-variant/70 dark:border-neutral-800 text-xs font-medium text-ws-on-surface-variant dark:text-neutral-300">
                        Nowe wpisy dodane przez AI (+{analysis.integrity.added_lines_count})
                      </div>
                      <ul className="p-3.5 space-y-1.5 max-h-40 overflow-y-auto text-xs">
                        {analysis.integrity.added_lines.map((line, idx) => (
                          <li
                            key={idx}
                            className="px-2.5 py-1 rounded-lg bg-emerald-50/90 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 font-body"
                          >
                            + {line}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Full merged preview */}
                  <div className="rounded-2xl border border-ws-outline-variant/80 dark:border-neutral-800 bg-ws-surface-lowest dark:bg-[#14161A] overflow-hidden">
                    <div className="px-4 py-2 bg-ws-surface-low dark:bg-neutral-900/70 border-b border-ws-outline-variant/70 dark:border-neutral-800 text-xs font-medium text-ws-on-surface-variant dark:text-neutral-300">
                      Podgląd scalonej notatki przed zapisem
                    </div>
                    <div className="p-4 sm:p-5 max-h-[260px] overflow-y-auto space-y-4">
                      <MarkdownRenderer
                        variant="document"
                        content={analysis.merged_markdown}
                        groupCompletedItems={false}
                      />
                      {analysis.sketch_url && !analysis.merged_markdown.includes(analysis.sketch_url) && (
                        <figure className="pt-2">
                          <img
                            src={analysis.sketch_url}
                            alt={`Szkic: ${analysis.subnote_title}`}
                            className="max-h-56 rounded-xl border border-ws-outline-variant/80 bg-white object-contain"
                          />
                          <figcaption className="mt-1 text-xs text-ws-on-surface-variant">
                            Szkic: {analysis.subnote_title}
                          </figcaption>
                        </figure>
                      )}
                    </div>
                  </div>

                  {/* Mandatory explicit consent checkboxes */}
                  <div className="space-y-2 pt-1">
                    <label className="flex items-start gap-2.5 p-3 rounded-xl bg-ws-surface-low dark:bg-neutral-900/60 border border-ws-outline-variant/80 dark:border-neutral-800 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={mergeConsent}
                        onChange={(e) => setMergeConsent(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded accent-ws-primary cursor-pointer shrink-0"
                      />
                      <span className="text-xs leading-relaxed text-ws-on-surface dark:text-neutral-200">
                        Sprawdziłem powyższy podgląd i wyrażam zgodę na wplecenie nowych wpisów do
                        istniejącej notatki (poprzednia wersja zostanie zapisana jako kopia
                        bezpieczeństwa).
                      </span>
                    </label>

                    {!analysis.integrity.all_original_lines_preserved && (
                      <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800/70 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={modificationsConsent}
                          onChange={(e) => setModificationsConsent(e.target.checked)}
                          className="mt-0.5 w-4 h-4 rounded accent-amber-700 cursor-pointer shrink-0"
                        />
                        <span className="text-xs leading-relaxed text-amber-950 dark:text-amber-200">
                          Świadomie akceptuję modyfikację wymienionych wyżej{" "}
                          {analysis.integrity.missing_original_lines_count} linii z oryginalnej
                          notatki.
                        </span>
                      </label>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-ws-outline-variant/70 dark:border-neutral-800 bg-ws-surface-low/60 dark:bg-neutral-900/40 shrink-0">
          <div>
            {step === "preview" && (
              <button
                type="button"
                onClick={resetRecording}
                disabled={isApplying}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium text-ws-on-surface-variant hover:text-ws-on-surface hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 stroke-[1.75]" />
                <span>Nagraj jeszcze raz</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                stopMediaResources();
                onClose();
              }}
              disabled={isApplying}
              className="px-4 py-2 rounded-full text-xs sm:text-sm font-medium text-ws-on-surface-variant hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer"
            >
              Anuluj
            </button>

            {step === "record" &&
              (recordedBlob || extraText.trim().length > 0 || hasSketchDrawing || Boolean(attachedSketchBlob)) &&
              recordState !== "recording" && (
              <button
                type="button"
                onClick={() => runAnalyze(recordedBlob, extraText)}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer"
              >
                <Sparkles className="w-4 h-4 stroke-[1.75]" />
                <span>Przeanalizuj przez AI</span>
              </button>
            )}

            {step === "preview" && (
              <button
                type="button"
                onClick={handleApply}
                disabled={!canSubmitPreview}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-ws-primary hover:bg-[#004A9F] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer"
              >
                {isApplying ? (
                  <Loader2 className="w-4 h-4 animate-spin stroke-[1.75]" />
                ) : (
                  <Check className="w-4 h-4 stroke-[2]" />
                )}
                <span>
                  {isApplying
                    ? "Zapisywanie..."
                    : mode === "append"
                      ? "Dopisz subnotatkę"
                      : "Zatwierdź scalenie"}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
