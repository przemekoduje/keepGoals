import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import {
  completePublicNote,
  fetchNotes,
  fetchReceivedDelegations,
  updateNote,
  updatePublicDelegationSummary,
} from "../services/api";
import type { Note, Delegation, ReceivedDelegation } from "../services/api";
import { MarkdownRenderer } from "../components/MarkdownRenderer";
import { NoteCard } from "../components/NoteCard";
import {
  DELEGATED_NOTE_ID_PREFIX,
  receivedDelegationToNote,
} from "../utils/delegationNote";
import { Share2, Copy, Check, Clock, Eye, CheckCircle2, Inbox, Send } from "lucide-react";

const NoteModal = lazy(() =>
  import("../components/NoteModal").then((m) => ({ default: m.NoteModal }))
);

interface FlatDelegation {
  note: Note;
  delegation: Delegation;
}

export const Delegated: React.FC = () => {
  const [tab, setTab] = useState<"received" | "sent">("received");
  const [receivedDelegations, setReceivedDelegations] = useState<ReceivedDelegation[]>([]);
  const [delegations, setDelegations] = useState<FlatDelegation[]>([]);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadData = useCallback(() => {
    setLoading(true);
    Promise.all([fetchReceivedDelegations(), fetchNotes()])
      .then(([received, data]) => {
        const flat: FlatDelegation[] = [];
        data.forEach((n) => {
          if (n.delegations && n.delegations.length > 0) {
            n.delegations.forEach((del) => {
              flat.push({ note: n, delegation: del });
            });
          }
        });
        setReceivedDelegations(received);
        setDelegations(flat);
        if (received.length === 0 && flat.length > 0) {
          setTab("sent");
        } else {
          setTab("received");
        }
        setLoading(false);
      })
      .catch((err) => {
        console.error(err);
        setError("Nie udało się pobrać delegacji.");
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const receivedNotes = useMemo(
    () => receivedDelegations.map(receivedDelegationToNote),
    [receivedDelegations]
  );

  const selectedNote = useMemo(() => {
    if (!selectedNoteId) return null;
    const fromReceived = receivedNotes.find((n) => n.id === selectedNoteId);
    if (fromReceived) return fromReceived;
    const fromSent = delegations.find((d) => d.note.id === selectedNoteId)?.note;
    return fromSent || null;
  }, [selectedNoteId, receivedNotes, delegations]);

  const formatNoteDate = (dateStr: string): string => {
    try {
      const date = new Date(dateStr);
      return date.toLocaleDateString("pl-PL", {
        day: "numeric",
        month: "long",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return dateStr;
    }
  };

  const handleNoteContentChange = async (noteId: string, newContent: string) => {
    if (noteId.startsWith(DELEGATED_NOTE_ID_PREFIX)) {
      const shareToken = noteId.slice(DELEGATED_NOTE_ID_PREFIX.length);
      setReceivedDelegations((prev) =>
        prev.map((d) =>
          d.share_token === shareToken ? { ...d, ai_summary_for_delegate: newContent } : d
        )
      );
      try {
        const res = await updatePublicDelegationSummary(shareToken, newContent);
        if (res?.delegation_status) {
          setReceivedDelegations((prev) =>
            prev.map((d) =>
              d.share_token === shareToken
                ? { ...d, delegation_status: res.delegation_status, completed_at: res.completed_at ?? d.completed_at }
                : d
            )
          );
        }
      } catch {
        loadData();
      }
      return;
    }

    setDelegations((prev) =>
      prev.map((item) =>
        item.note.id === noteId
          ? { ...item, note: { ...item.note, content: newContent } }
          : item
      )
    );
    try {
      await updateNote(noteId, { content: newContent });
    } catch {
      loadData();
    }
  };

  const handleCompleteDelegation = async (shareToken: string) => {
    await completePublicNote(shareToken);
    setReceivedDelegations((prev) =>
      prev.map((d) =>
        d.share_token === shareToken
          ? {
              ...d,
              delegation_status: "done",
              ai_summary_for_delegate: (d.ai_summary_for_delegate || "").replace(
                /^(\s*[-*]\s+)\[ \](\s+)/gm,
                "$1[x]$2"
              ),
            }
          : d
      )
    );
  };

  const handleDelegationViewed = useCallback((shareToken: string) => {
    setReceivedDelegations((prev) =>
      prev.map((d) =>
        d.share_token === shareToken && d.delegation_status === "sent"
          ? { ...d, delegation_status: "viewed" }
          : d
      )
    );
  }, []);

  const handleCopyLink = (shareToken: string, delegationId: string) => {
    const basePath = (import.meta.env.BASE_URL || "/").replace(/\/$/, "");
    const magicLink = `${window.location.origin}${basePath}/shared/${shareToken}`;
    navigator.clipboard.writeText(magicLink).then(() => {
      setCopiedId(delegationId);
      setTimeout(() => setCopiedId(null), 2000);
    });
  };

  const getStatusBadge = (status?: string) => {
    switch (status) {
      case "sent":
        return (
          <span className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/20 dark:text-amber-400 dark:border-amber-900/50">
            <Clock className="w-3.5 h-3.5 stroke-[1.75]" />
            <span>Przekazane</span>
          </span>
        );
      case "viewed":
        return (
          <span className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/20 dark:text-blue-400 dark:border-blue-900/50">
            <Eye className="w-3.5 h-3.5 stroke-[1.75]" />
            <span>Wyświetlone</span>
          </span>
        );
      case "done":
        return (
          <span className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/20 dark:text-emerald-400 dark:border-emerald-900/50">
            <CheckCircle2 className="w-3.5 h-3.5 stroke-[1.75]" />
            <span>Zrealizowane</span>
          </span>
        );
      default:
        return null;
    }
  };

  const pendingReceivedCount = receivedDelegations.filter(
    (d) => d.delegation_status !== "done"
  ).length;

  return (
    <main className="w-full max-w-[1400px] mx-auto p-4 sm:p-6 md:p-8 font-body">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div className="space-y-1">
          <h1 className="font-headline text-2xl font-semibold tracking-tight text-ws-on-surface dark:text-slate-100 flex items-center gap-2">
            <Share2 className="w-5 h-5 text-ws-primary stroke-[1.75]" />
            <span>Delegacje</span>
          </h1>
          <p className="text-sm text-ws-on-surface-variant dark:text-slate-400">
            Zadania przekazane do Ciebie oraz wydelegowane innym osobom wraz ze śledzeniem statusu.
          </p>
        </div>

        {/* Przełącznik: Przekazane do Ciebie / Wysłane do innych */}
        <div className="inline-flex items-center gap-1 p-1 rounded-full bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/75 dark:border-neutral-800 self-start">
          <button
            type="button"
            onClick={() => setTab("received")}
            className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
              tab === "received"
                ? "bg-ws-primary text-white"
                : "text-ws-on-surface-variant hover:text-ws-on-surface"
            }`}
          >
            <Inbox className="w-3.5 h-3.5 stroke-[1.75]" />
            <span>Przekazane do Ciebie</span>
            {pendingReceivedCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-white/20 text-[10px] tabular-nums">
                {pendingReceivedCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setTab("sent")}
            className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
              tab === "sent"
                ? "bg-ws-primary text-white"
                : "text-ws-on-surface-variant hover:text-ws-on-surface"
            }`}
          >
            <Send className="w-3.5 h-3.5 stroke-[1.75]" />
            <span>Delegowane u innych ({delegations.length})</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 mt-6">
          {[...Array(4)].map((_, i) => (
            <div
              key={i}
              className="animate-pulse bg-white dark:bg-[#202124] h-48 rounded-[24px] border border-slate-100 dark:border-slate-800"
            />
          ))}
        </div>
      ) : error ? (
        <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-100 dark:border-rose-900/50 rounded-2xl p-6 text-center max-w-lg mx-auto mt-8">
          <p className="text-rose-700 dark:text-rose-300 font-semibold mb-2">{error}</p>
        </div>
      ) : tab === "received" ? (
        receivedNotes.length === 0 ? (
          <div className="bg-ws-surface-lowest dark:bg-[#1B1D22] rounded-3xl p-12 border border-ws-outline-variant/70 dark:border-neutral-800 text-center max-w-lg mx-auto mt-8">
            <Inbox className="w-10 h-10 mx-auto mb-3 text-ws-on-surface-variant/60 stroke-[1.5]" />
            <p className="text-base font-semibold text-ws-on-surface dark:text-slate-200">
              Brak delegacji przekazanych do Ciebie
            </p>
            <p className="text-xs text-ws-on-surface-variant mt-2 leading-relaxed">
              Gdy ktoś wyśle delegację (Handoff) na Twój adres e-mail, zadania pojawią się tutaj i na Twoim ekranie głównym.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-5 pt-2 items-start w-full">
            {receivedNotes.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                formatNoteDate={formatNoteDate}
                handleNoteContentChange={handleNoteContentChange}
                onClick={(id) => setSelectedNoteId(id)}
              />
            ))}
          </div>
        )
      ) : delegations.length === 0 ? (
        <div className="bg-ws-surface-lowest dark:bg-[#1B1D22] rounded-3xl p-12 border border-ws-outline-variant/70 dark:border-neutral-800 text-center max-w-lg mx-auto mt-8">
          <Share2 className="w-10 h-10 mx-auto mb-3 text-ws-on-surface-variant/60 stroke-[1.5]" />
          <p className="text-base font-semibold text-ws-on-surface dark:text-slate-200">
            Brak wydelegowanych notatek
          </p>
          <p className="text-xs text-ws-on-surface-variant mt-2">
            Otwórz notatkę i kliknij „Przekaż”, aby wydelegować zadanie innej osobie.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mt-4">
          {delegations.map(({ note, delegation }) => (
            <div
              key={delegation.id}
              onClick={() => setSelectedNoteId(note.id)}
              className="bg-ws-surface-lowest dark:bg-[#1B1D22] rounded-[24px] border border-ws-outline-variant/70 dark:border-neutral-800 p-5 flex flex-col justify-between shadow-xs hover:border-slate-400 dark:hover:border-neutral-600 transition-colors h-fit cursor-pointer"
            >
              <div>
                <div className="flex justify-between items-start mb-4 gap-2">
                  <div className="flex flex-col min-w-0">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-ws-on-surface-variant">
                      Odbiorca:
                    </span>
                    <span className="text-sm font-semibold text-ws-on-surface dark:text-slate-200 truncate">
                      {delegation.delegated_to_name}
                    </span>
                    {delegation.delegated_to_email && (
                      <span className="text-[11px] text-ws-on-surface-variant truncate">
                        {delegation.delegated_to_email}
                      </span>
                    )}
                  </div>
                  {getStatusBadge(delegation.delegation_status)}
                </div>

                {note.title && (
                  <h3 className="font-headline text-base font-semibold text-ws-on-surface dark:text-slate-100 mb-2">
                    {note.title}
                  </h3>
                )}

                {delegation.ai_summary_for_delegate ? (
                  <div className="p-3 bg-ws-surface-low dark:bg-neutral-900/60 rounded-2xl border border-ws-outline-variant/55 dark:border-neutral-800">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-ws-on-surface-variant block mb-1.5">
                      Zadania przekazane odbiorcy:
                    </span>
                    <MarkdownRenderer
                      content={delegation.ai_summary_for_delegate}
                      onChange={() => Promise.resolve()}
                      groupCompletedItems={false}
                    />
                  </div>
                ) : (
                  <div className="prose prose-sm dark:prose-invert max-h-40 overflow-hidden relative">
                    <MarkdownRenderer content={note.content} onChange={() => Promise.resolve()} />
                  </div>
                )}
              </div>

              {delegation.share_token && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="mt-4 pt-3 border-t border-ws-outline-variant/50 dark:border-neutral-800 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedNoteId(note.id)}
                    className="text-xs font-medium text-ws-primary hover:underline cursor-pointer"
                  >
                    Otwórz notatkę →
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopyLink(delegation.share_token, delegation.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-ws-surface-low hover:bg-ws-surface-container dark:bg-neutral-800 dark:hover:bg-neutral-700 border border-ws-outline-variant/75 dark:border-neutral-700 text-ws-on-surface dark:text-slate-200 text-xs font-semibold rounded-full transition-colors cursor-pointer"
                    title="Kopiuj link do przekazania"
                  >
                    {copiedId === delegation.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600 stroke-[2]" />
                        <span>Skopiowano!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 stroke-[1.75]" />
                        <span>Kopiuj Magic Link</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {selectedNote && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 bg-ws-surface-lowest dark:bg-[#121316] flex flex-col items-center justify-center gap-3">
              <div className="animate-spin rounded-full h-8 w-8 border-2 border-ws-outline-variant border-t-ws-primary dark:border-neutral-700 dark:border-t-blue-400" />
              <p className="text-sm font-medium text-ws-on-surface-variant dark:text-neutral-400">
                Otwieranie notatki...
              </p>
            </div>
          }
        >
          <NoteModal
            note={selectedNote}
            onClose={() => setSelectedNoteId(null)}
            formatNoteDate={formatNoteDate}
            handleNoteContentChange={handleNoteContentChange}
            onNoteUpdated={(updated) => {
              setDelegations((prev) =>
                prev.map((item) =>
                  item.note.id === updated.id ? { ...item, note: updated } : item
                )
              );
            }}
            onCompleteDelegation={handleCompleteDelegation}
            onDelegationViewed={handleDelegationViewed}
          />
        </Suspense>
      )}
    </main>
  );
};
