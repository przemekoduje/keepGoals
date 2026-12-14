import React, { useState } from "react";
import {
  Building2,
  X,
  CheckCircle2,
  FileText,
  Video,
  Headphones,
  Image as ImageIcon,
  Sparkles,
  ExternalLink,
  Loader2,
  AlertCircle,
  ArrowRight,
  BookmarkCheck,
} from "lucide-react";
import { resolveAgentOSPropertyUrl, sendNoteToAgentOS, updateNote } from "../services/api";
import type { Note } from "../services/api";

interface AgentOSExportModalProps {
  note: Note;
  isOpen: boolean;
  onClose: () => void;
  onSynced?: (updatedNote: Note) => void;
}

function countMarkdownImages(content: string): number {
  if (!content) return 0;
  const matches = content.match(/!\[[^\]]*\]\([^)]+\)/g);
  return matches ? matches.length : 0;
}

export const AgentOSExportModal: React.FC<AgentOSExportModalProps> = ({
  note,
  isOpen,
  onClose,
  onSynced,
}) => {
  const [sending, setSending] = useState(false);
  const [markingOnly, setMarkingOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncedNote, setSyncedNote] = useState<Note | null>(
    note.agentos_property_url ? note : null
  );

  if (!isOpen) return null;

  const isVideo = Boolean(
    note.media_type?.startsWith("video") || note.media_url?.startsWith("data:video")
  );
  const isAudio = Boolean(
    !isVideo &&
      (note.media_type?.startsWith("audio") || note.media_url?.startsWith("data:audio"))
  );
  const imageCount = countMarkdownImages(note.content || "");
  const hasTranscript = Boolean(note.raw_transcript && note.raw_transcript.trim().length > 0);
  const isPendingProcessing = note.processing_status === "pending";

  const handleConfirmSend = async () => {
    setSending(true);
    setError(null);
    try {
      const updated = await sendNoteToAgentOS(note.id);
      setSyncedNote(updated);
      onSynced?.(updated);
    } catch (err: any) {
      setError(err?.message || "Nie udało się przesłać notatki do AgentOS.");
    } finally {
      setSending(false);
    }
  };

  const handleMarkOnly = async () => {
    setMarkingOnly(true);
    setError(null);
    try {
      const updated = await updateNote(note.id, { is_real_estate: true });
      onSynced?.(updated);
      onClose();
    } catch (err: any) {
      setError(err?.message || "Nie udało się zapisać oznaczenia.");
    } finally {
      setMarkingOnly(false);
    }
  };

  const effectiveSynced = syncedNote || (note.agentos_property_url ? note : null);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm"
      onClick={(e) => {
        e.stopPropagation();
        if (!sending) onClose();
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#1e2024] border border-blue-200/80 dark:border-blue-800/60 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Górny pasek architektoniczny */}
        <div className="bg-gradient-to-r from-blue-600 via-sky-600 to-indigo-600 px-6 py-5 text-white relative">
          <button
            type="button"
            disabled={sending}
            onClick={onClose}
            className="absolute top-4 right-4 p-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
            title="Zamknij"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-white/20 backdrop-blur-sm flex items-center justify-center border border-white/30 shadow-inner">
              <Building2 className="w-6 h-6 text-white" />
            </div>
            <div>
              <span className="inline-block text-[10px] font-bold uppercase tracking-widest bg-white/20 px-2 py-0.5 rounded-full mb-1">
                Pośrednictwo Nieruchomości · AgentOS
              </span>
              <h3 className="text-lg font-bold leading-tight">
                {effectiveSynced
                  ? "Nieruchomość gotowa w AgentOS"
                  : "Zatwierdź transfer do AgentOS"}
              </h3>
            </div>
          </div>
        </div>

        {/* Treść modala */}
        <div className="p-6 space-y-5">
          {effectiveSynced ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="text-sm text-emerald-900 dark:text-emerald-200">
                  <p className="font-bold">Notatka została przeniesiona w całości!</p>
                  <p className="text-xs opacity-90 mt-1">
                    Utworzono nową kartotekę nieruchomości w AgentOS wraz z transkrypcją, zdjęciami i materiałami multimedialnymi. Dalszą edycję kontynuuj już w AgentOS.
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                <a
                  href={resolveAgentOSPropertyUrl(effectiveSynced.agentos_property_id, effectiveSynced.agentos_property_url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-md shadow-blue-600/20 transition-all"
                >
                  <span>Kontynuuj edycję w AgentOS</span>
                  <ExternalLink className="w-4 h-4" />
                </a>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-semibold cursor-pointer"
                >
                  Zamknij
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Po zatwierdzeniu cała zawartość notatki{" "}
                <strong className="text-slate-900 dark:text-white">
                  „{note.title || "Bez tytułu"}”
                </strong>{" "}
                zostanie przekazana do <strong>AgentOS</strong> jako nowa nieruchomość do dalszej pracy:
              </p>

              {isPendingProcessing && (
                <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-xs text-amber-800 dark:text-amber-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Transkrypcja AI w KeepGoals nadal się generuje. Możesz zapisać samo oznaczenie i zatwierdzić wysyłkę za chwilę, gdy transkrypcja będzie gotowa.
                  </span>
                </div>
              )}

              {/* Checklista transferowanych danych */}
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
                <div className="flex items-center justify-between px-4 py-2.5">
                  <span className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
                    <FileText className="w-4 h-4 text-blue-600" />
                    Treść notatki i pełna transkrypcja
                  </span>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    {hasTranscript ? "Notatka + Transkrypcja" : "Treść tekstowa"}
                  </span>
                </div>

                <div className="flex items-center justify-between px-4 py-2.5">
                  <span className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
                    {isVideo ? (
                      <Video className="w-4 h-4 text-blue-600" />
                    ) : (
                      <Headphones className="w-4 h-4 text-blue-600" />
                    )}
                    Materiały wideo / audio
                  </span>
                  <span
                    className={`font-semibold ${
                      isVideo || isAudio
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-slate-400"
                    }`}
                  >
                    {isVideo ? "Wideo (przeniesie się)" : isAudio ? "Audio (przeniesie się)" : "Brak nagrania"}
                  </span>
                </div>

                <div className="flex items-center justify-between px-4 py-2.5">
                  <span className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
                    <ImageIcon className="w-4 h-4 text-blue-600" />
                    Zdjęcia w notatce
                  </span>
                  <span
                    className={`font-semibold ${
                      imageCount > 0
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-slate-400"
                    }`}
                  >
                    {imageCount > 0 ? `${imageCount} (trafi do Galerii)` : "Brak zdjęć"}
                  </span>
                </div>

                <div className="flex items-center justify-between px-4 py-2.5 bg-blue-50/60 dark:bg-blue-950/30">
                  <span className="flex items-center gap-2 font-semibold text-blue-800 dark:text-blue-300">
                    <Sparkles className="w-4 h-4 text-blue-600" />
                    Analiza Gemini AI w AgentOS
                  </span>
                  <span className="font-semibold text-blue-700 dark:text-blue-300">
                    Auto-uzupełnienie parametrów
                  </span>
                </div>
              </div>

              {error && (
                <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/50 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-1">
                {!note.is_real_estate && (
                  <button
                    type="button"
                    disabled={sending || markingOnly}
                    onClick={handleMarkOnly}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <BookmarkCheck className="w-4 h-4" />
                    <span>{markingOnly ? "Zapisuję..." : "Tylko oznacz"}</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={sending || markingOnly}
                  onClick={handleConfirmSend}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 disabled:opacity-60 text-white font-bold text-sm shadow-md shadow-blue-600/25 transition-all cursor-pointer"
                >
                  {sending ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Przesyłam do AgentOS...</span>
                    </>
                  ) : (
                    <>
                      <span>Zatwierdź i wyślij do AgentOS</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
