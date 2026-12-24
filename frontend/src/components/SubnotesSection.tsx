import React, { useState } from "react";
import {
  Mic,
  PenTool,
  Layers,
  Trash2,
  ChevronDown,
  ChevronRight,
  FileText,
  Loader2,
  Check,
  X,
  Sparkles,
} from "lucide-react";
import type { NoteSubnote } from "../services/api";
import { MarkdownRenderer, stripDecorativeEmojis } from "./MarkdownRenderer";

const SKETCH_IMG_RE = /!\[([^\]]*)\]\(([^)\s]+)\)/;

/**
 * Checks whether a note's main Markdown still contains legacy inline subnotes/sketches
 * separated by `---` + `### Uzupełnienie...` / `### Szkic...` (or sketch images).
 */
export function hasLegacyInlineSubnotes(content: string): boolean {
  if (!content || !content.includes("\n---")) return false;
  const parts = content.split(/\n[ \t]*---[ \t]*\n/);
  if (parts.length < 2) return false;
  for (let i = 1; i < parts.length; i++) {
    const lines = parts[i]
      .trim()
      .split("\n")
      .filter((l) => l.trim().length > 0);
    if (lines.length === 0) continue;
    const first = lines[0].trim();
    if (!first.startsWith("### ")) continue;
    const heading = first.slice(4).trim();
    if (/^(?:Uzupełnienie(?:\s+głosowe)?|Szkic)\b/i.test(heading)) {
      return true;
    }
    const body = lines.slice(1).join("\n");
    const m = SKETCH_IMG_RE.exec(body);
    if (m && (m[2].includes("sketch_") || m[1].toLowerCase().includes("szkic"))) {
      return true;
    }
  }
  return false;
}

interface SubnotesSectionProps {
  subnotes: NoteSubnote[];
  onAddVoice: () => void;
  onAddSketch: () => void;
  onUpdateContent: (subnoteId: string, newContent: string) => Promise<void>;
  onDeleteSubnote: (subnoteId: string) => Promise<void>;
  onRefineSketchInEditor?: (sketchUrl: string, title: string) => void;
  onImageClick?: (src: string, alt?: string) => void;
}

function getKindMeta(kind: string): {
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
} {
  if (kind === "sketch") {
    return { label: "Szkic", Icon: PenTool };
  }
  if (kind === "voice_sketch") {
    return { label: "Głos + Szkic", Icon: Layers };
  }
  return { label: "Subnotatka AI", Icon: Mic };
}

export const SubnotesSection: React.FC<SubnotesSectionProps> = ({
  subnotes,
  onAddVoice,
  onAddSketch,
  onUpdateContent,
  onDeleteSubnote,
  onRefineSketchInEditor,
  onImageClick,
}) => {
  const [sectionOpen, setSectionOpen] = useState(true);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [transcriptOpenIds, setTranscriptOpenIds] = useState<Set<string>>(() => new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const toggleCard = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleTranscript = (id: string) => {
    setTranscriptOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirmDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeleteSubnote(id);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  if (subnotes.length === 0) {
    return (
      <div className="mt-8 pt-5 border-t border-ws-outline-variant/50 dark:border-neutral-800/80 flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={onAddVoice}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-700 text-xs sm:text-sm font-medium text-ws-on-surface-variant dark:text-neutral-300 hover:text-ws-on-surface dark:hover:text-white hover:border-ws-primary/50 hover:bg-ws-surface-container/60 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
        >
          <Mic className="w-4 h-4 stroke-[1.75]" />
          <span>Dodaj subnotatkę głosową (AI)</span>
        </button>

        <button
          type="button"
          onClick={onAddSketch}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-700 text-xs sm:text-sm font-medium text-ws-on-surface-variant dark:text-neutral-300 hover:text-ws-on-surface dark:hover:text-white hover:border-ws-primary/50 hover:bg-ws-surface-container/60 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
        >
          <PenTool className="w-4 h-4 stroke-[1.75]" />
          <span>Dodaj szkic</span>
        </button>
      </div>
    );
  }

  return (
    <section className="mt-9 pt-6 border-t border-ws-outline-variant/65 dark:border-neutral-800">
      {/* Section Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <button
          type="button"
          onClick={() => setSectionOpen((v) => !v)}
          className="inline-flex items-center gap-2 text-ws-on-surface dark:text-neutral-100 hover:opacity-80 transition-opacity cursor-pointer select-none"
        >
          {sectionOpen ? (
            <ChevronDown className="w-4 h-4 text-ws-on-surface-variant stroke-[1.75]" />
          ) : (
            <ChevronRight className="w-4 h-4 text-ws-on-surface-variant stroke-[1.75]" />
          )}
          <Layers className="w-4 h-4 text-ws-on-surface-variant stroke-[1.75]" />
          <span className="font-headline text-sm font-semibold tracking-tight">
            Subnotatki i szkice
          </span>
          <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-ws-surface-container dark:bg-neutral-800 text-[11px] font-semibold text-ws-on-surface-variant dark:text-neutral-300 tabular-nums">
            {subnotes.length}
          </span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onAddVoice}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-700 text-xs font-medium text-ws-on-surface-variant dark:text-neutral-300 hover:text-ws-on-surface dark:hover:text-white hover:border-ws-primary/50 transition-colors cursor-pointer"
          >
            <Mic className="w-3.5 h-3.5 stroke-[1.75]" />
            <span>+ Głosowa</span>
          </button>
          <button
            type="button"
            onClick={onAddSketch}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-700 text-xs font-medium text-ws-on-surface-variant dark:text-neutral-300 hover:text-ws-on-surface dark:hover:text-white hover:border-ws-primary/50 transition-colors cursor-pointer"
          >
            <PenTool className="w-3.5 h-3.5 stroke-[1.75]" />
            <span>+ Szkic</span>
          </button>
        </div>
      </div>

      {/* Organized Subnote Cards */}
      {sectionOpen && (
        <div className="space-y-3">
          {subnotes.map((sub) => {
            const { label: kindLabel, Icon: KindIcon } = getKindMeta(sub.kind);
            const isCollapsed = collapsedIds.has(sub.id);
            const isConfirming = confirmDeleteId === sub.id;
            const isDeleting = deletingId === sub.id;
            const showTranscript = transcriptOpenIds.has(sub.id);

            return (
              <div
                key={sub.id}
                className="rounded-2xl border border-ws-outline-variant/80 dark:border-neutral-800 bg-ws-surface-low/55 dark:bg-neutral-900/45 overflow-hidden transition-colors"
              >
                {/* Card Header */}
                <div className="flex items-center justify-between gap-3 px-4 py-3 bg-ws-surface-low/85 dark:bg-neutral-900/75 border-b border-ws-outline-variant/55 dark:border-neutral-800/80">
                  <button
                    type="button"
                    onClick={() => toggleCard(sub.id)}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="w-4 h-4 text-ws-on-surface-variant shrink-0 stroke-[1.75]" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-ws-on-surface-variant shrink-0 stroke-[1.75]" />
                    )}
                    <KindIcon className="w-4 h-4 text-ws-on-surface-variant shrink-0 stroke-[1.75]" />
                    <span className="text-sm font-semibold text-ws-on-surface dark:text-neutral-100 truncate">
                      {stripDecorativeEmojis(sub.title) || kindLabel}
                    </span>
                    <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full bg-ws-surface-container dark:bg-neutral-800 text-[10px] font-medium text-ws-on-surface-variant dark:text-neutral-400 shrink-0">
                      {kindLabel}
                    </span>
                    {sub.created_at && (
                      <span className="text-[11px] font-wsmono text-ws-on-surface-variant dark:text-neutral-500 shrink-0 hidden sm:inline">
                        {sub.created_at}
                      </span>
                    )}
                  </button>

                  {/* Delete / Confirm Inline Actions */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    {sub.sketch_url && onRefineSketchInEditor && !isCollapsed && (
                      <button
                        type="button"
                        onClick={() => onRefineSketchInEditor(sub.sketch_url!, sub.title || "Szkic")}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border bg-white dark:bg-neutral-900 border-ws-outline-variant/75 dark:border-neutral-700 text-ws-on-surface-variant hover:text-ws-primary hover:border-ws-primary/50 transition-colors cursor-pointer"
                        title="Otwórz w edytorze wektorowym AI, aby dopracować grafikę"
                      >
                        <Sparkles className="w-3 h-3 stroke-[1.75]" />
                        <span className="hidden md:inline">Edytuj grafikę AI</span>
                      </button>
                    )}

                    {sub.raw_transcript && !isCollapsed && (
                      <button
                        type="button"
                        onClick={() => toggleTranscript(sub.id)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                          showTranscript
                            ? "bg-ws-primary-container/60 dark:bg-[#005BBF]/25 border-ws-primary/35 text-ws-primary dark:text-blue-200"
                            : "bg-white dark:bg-neutral-900 border-ws-outline-variant/75 dark:border-neutral-700 text-ws-on-surface-variant hover:text-ws-on-surface"
                        }`}
                        title="Pokaż lub ukryj transkrypcję tej subnotatki"
                      >
                        <FileText className="w-3 h-3 stroke-[1.75]" />
                        <span className="hidden md:inline">Transkrypcja</span>
                      </button>
                    )}

                    {isConfirming ? (
                      <div className="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-full pl-2.5 pr-1 py-0.5">
                        <span className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
                          Usunąć?
                        </span>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void handleConfirmDelete(sub.id)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-medium cursor-pointer disabled:opacity-50"
                        >
                          {isDeleting ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Check className="w-3 h-3 stroke-[2]" />
                          )}
                          <span>Tak</span>
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteId(null)}
                          className="p-1 rounded-full text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/40 cursor-pointer"
                          title="Anuluj"
                        >
                          <X className="w-3 h-3 stroke-[1.75]" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(sub.id)}
                        className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ws-on-surface-variant hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                        title="Usuń tę subnotatkę / ten szkic"
                      >
                        <Trash2 className="w-3.5 h-3.5 stroke-[1.75]" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Card Body */}
                {!isCollapsed && (
                  <div className="px-4 sm:px-5 py-4 space-y-3.5 bg-ws-surface-lowest/75 dark:bg-[#16181D]">
                    {showTranscript && sub.raw_transcript && (
                      <div className="px-3.5 py-2.5 rounded-xl bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/60 dark:border-neutral-800 text-xs leading-relaxed text-ws-on-surface-variant dark:text-neutral-300 whitespace-pre-wrap">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-ws-on-surface-variant/80 mb-1">
                          Transkrypcja głosowa
                        </div>
                        {sub.raw_transcript}
                      </div>
                    )}

                    {sub.content && sub.content.trim().length > 0 && (
                      <MarkdownRenderer
                        variant="document"
                        content={sub.content}
                        onChange={(newMd) => void onUpdateContent(sub.id, newMd)}
                        onImageClick={onImageClick}
                      />
                    )}

                    {sub.sketch_url && (
                      <figure className="pt-1">
                        <img
                          src={sub.sketch_url}
                          alt={sub.title || "Szkic"}
                          onClick={() => onImageClick?.(sub.sketch_url!, sub.title || "Szkic")}
                          className="max-w-full max-h-[380px] w-auto h-auto rounded-2xl border border-ws-outline-variant/80 dark:border-neutral-800 bg-white object-contain cursor-zoom-in hover:border-ws-primary/60 transition-colors"
                          loading="lazy"
                        />
                      </figure>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
