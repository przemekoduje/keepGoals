import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { fetchPublicNote, completePublicNote, updatePublicDelegationSummary } from "../services/api";
import type { PublicNote } from "../services/api";
import { MarkdownRenderer, stripDecorativeEmojis } from "../components/MarkdownRenderer";
import { EventCalendarReminderButton } from "../components/EventCalendarReminderButton";
import { useAuth } from "../context/AuthContext";
import { makeDelegatedNoteId } from "../utils/delegationNote";
import { CalendarDays, Check, CheckCircle2, Clock, Loader2, Share2, Zap } from "lucide-react";

export const SharedNoteView: React.FC = () => {
  const { shareToken } = useParams<{ shareToken: string }>();
  const { user } = useAuth();
  const [note, setNote] = useState<PublicNote | null>(null);
  const [localSummary, setLocalSummary] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [showCompleteConfirm, setShowCompleteConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!shareToken) return;

    fetchPublicNote(shareToken)
      .then((data) => {
        setNote(data);
        setLocalSummary(data.ai_summary_for_delegate || "");
        setLoading(false);
      })
      .catch((err) => {
        console.error(err);
        setError("Ta delegacja nie istnieje, wygasła lub link jest niepoprawny.");
        setLoading(false);
      });
  }, [shareToken]);

  const handleComplete = async () => {
    if (!shareToken || !note) return;
    setActionLoading(true);
    try {
      await completePublicNote(shareToken);
      setNote((prev) => (prev ? { ...prev, delegation_status: "done" } : null));
    } catch (err) {
      console.error(err);
      alert("Nie udało się oznaczyć zadania jako zrealizowane.");
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F7F9FC] dark:bg-[#13151A] flex flex-col items-center justify-center p-4">
        <Loader2 className="w-8 h-8 animate-spin text-ws-primary stroke-[1.75]" />
        <span className="text-sm font-medium text-ws-on-surface-variant mt-3">
          Ładowanie przekazanych zadań...
        </span>
      </div>
    );
  }

  if (error || !note) {
    return (
      <div className="min-h-screen bg-[#F7F9FC] dark:bg-[#13151A] flex flex-col items-center justify-center p-4">
        <div className="max-w-md w-full text-center space-y-4 bg-white dark:bg-[#1B1D22] border border-ws-outline-variant/80 dark:border-neutral-800 p-8 rounded-3xl shadow-sm">
          <div className="w-12 h-12 bg-rose-50 dark:bg-rose-950/30 text-rose-600 rounded-full flex items-center justify-center mx-auto">
            <Share2 className="w-5 h-5 stroke-[1.75]" />
          </div>
          <h2 className="font-headline text-lg font-semibold text-ws-on-surface dark:text-neutral-100">
            Link niedostępny
          </h2>
          <p className="text-sm text-ws-on-surface-variant dark:text-neutral-400 leading-relaxed">
            {error || "Nie znaleziono żądanej delegacji."}
          </p>
        </div>
      </div>
    );
  }

  const isCompleted = note.delegation_status === "done";
  const events = note.events || [];

  return (
    <div className="min-h-screen bg-[#F7F9FC] dark:bg-[#13151A] text-ws-on-surface dark:text-neutral-100 flex flex-col justify-between p-4 sm:p-6 md:p-8 font-body antialiased">
      {/* Top Brand Bar */}
      <header className="max-w-2xl w-full mx-auto flex items-center justify-between pb-4 border-b border-ws-outline-variant/65 dark:border-neutral-800">
        <div className="flex items-center gap-2">
          <Zap className="w-4 h-4 text-ws-on-surface dark:text-white fill-current" />
          <span className="font-headline font-semibold text-sm tracking-tight">KeepGoals</span>
          <span className="text-[10px] font-semibold uppercase tracking-wider bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant px-2 py-0.5 rounded-full">
            Handoff
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs text-ws-on-surface-variant">
          <span>
            Dla:{" "}
            <span className="font-semibold text-ws-on-surface dark:text-neutral-100">
              {note.delegated_to_name}
            </span>
          </span>
          {user && shareToken && (
            <Link
              to={`/?note=${encodeURIComponent(makeDelegatedNoteId(shareToken))}`}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-ws-primary-container dark:bg-[#005BBF]/25 text-ws-on-primary-container dark:text-blue-200 font-semibold hover:opacity-90 transition-opacity"
            >
              <span>Otwórz w KeepGoals</span>
            </Link>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-2xl w-full mx-auto my-auto py-6 space-y-5">
        {/* Status Pill */}
        <div className="flex justify-center">
          {isCompleted ? (
            <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/60">
              <CheckCircle2 className="w-4 h-4 stroke-[1.75]" />
              <span>Zadanie zrealizowane</span>
            </div>
          ) : (
            <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60">
              <Clock className="w-4 h-4 stroke-[1.75]" />
              <span>Do wykonania</span>
            </div>
          )}
        </div>

        {/* Task Packet Card */}
        <div className="bg-white dark:bg-[#1B1D22] rounded-3xl border border-ws-outline-variant/70 dark:border-neutral-800 p-6 sm:p-7 shadow-xs space-y-5">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ws-on-surface-variant mb-1.5">
              Przekazane zadania
            </div>
            <h1 className="font-headline text-2xl font-semibold text-ws-on-surface dark:text-neutral-50 tracking-tight leading-snug">
              {stripDecorativeEmojis(note.title || "") || "Zadania do wykonania"}
            </h1>
          </div>

          <div className="border-t border-ws-outline-variant/55 dark:border-neutral-800 pt-5">
            {localSummary ? (
              <MarkdownRenderer
                variant="document"
                content={localSummary}
                onChange={async (nextMd) => {
                  setLocalSummary(nextMd);
                  if (shareToken) {
                    try {
                      const res = await updatePublicDelegationSummary(shareToken, nextMd);
                      if (res?.delegation_status) {
                        setNote((prev) =>
                          prev ? { ...prev, delegation_status: res.delegation_status } : null
                        );
                      }
                    } catch {
                      // ignore
                    }
                  }
                }}
              />
            ) : (
              <p className="italic text-sm text-ws-on-surface-variant">
                Brak szczegółowego opisu zadań.
              </p>
            )}
          </div>
        </div>

        {/* Optional Dates Card */}
        {events.length > 0 && (
          <section className="bg-white dark:bg-[#1B1D22] rounded-3xl border border-ws-outline-variant/70 dark:border-neutral-800 px-6 py-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ws-on-surface-variant">
              <CalendarDays className="w-4 h-4 stroke-[1.75]" />
              <span>Powiązane terminy</span>
            </div>
            <div className="divide-y divide-ws-outline-variant/45 dark:divide-neutral-800">
              {events.map((ev, idx) => {
                let displayTime = "";
                if (ev.date_start) {
                  try {
                    displayTime = new Date(ev.date_start).toLocaleString("pl-PL", {
                      dateStyle: "long",
                      timeStyle: "short",
                    });
                  } catch {
                    displayTime = ev.date_start;
                  }
                }
                return (
                  <div key={idx} className="py-3 first:pt-1 last:pb-0 space-y-2">
                    <div>
                      <div className="text-sm font-semibold text-ws-on-surface dark:text-neutral-100">
                        {stripDecorativeEmojis(ev.title || "Termin")}
                      </div>
                      {displayTime && (
                        <div className="text-xs font-medium text-ws-primary dark:text-blue-300 mt-0.5">
                          {displayTime}
                        </div>
                      )}
                    </div>
                    <EventCalendarReminderButton event={ev} />
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Complete Action */}
        <div className="flex justify-center pt-2">
          {isCompleted ? (
            <div className="text-center space-y-1">
              <p className="text-sm font-medium text-ws-on-surface dark:text-neutral-200">
                Dziękujemy! Oznaczono zadanie jako zrealizowane.
              </p>
              <p className="text-xs text-ws-on-surface-variant">
                Właściciel notatki widzi zaktualizowany status w KeepGoals.
              </p>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowCompleteConfirm(true)}
              disabled={actionLoading}
              className="w-full sm:w-auto min-w-[260px] py-3.5 px-7 bg-ws-on-surface dark:bg-white text-white dark:text-neutral-900 font-semibold text-sm rounded-full shadow-sm active:scale-[0.98] transition-transform disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
            >
              {actionLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin stroke-[1.75]" />
                  <span>Zapisywanie...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4 stroke-[1.75]" />
                  <span>Oznacz jako zrealizowane</span>
                </>
              )}
            </button>
          )}
        </div>
      </main>

      {showCompleteConfirm && (
        <div
          className="fixed inset-0 z-[120] bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
          onClick={() => setShowCompleteConfirm(false)}
        >
          <div
            className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#1B1D22] border border-ws-outline-variant/80 dark:border-neutral-800 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <h3 className="font-headline text-base font-semibold text-ws-on-surface dark:text-neutral-100">
                Potwierdzić wykonanie zadania?
              </h3>
              <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 leading-relaxed">
                Status delegacji zmieni się na <strong>Zrealizowane</strong>, a twórca notatki
                zobaczy informację, że zadanie zostało wykonane przez Ciebie.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCompleteConfirm(false)}
                className="px-4 py-2.5 rounded-full text-xs sm:text-sm font-medium text-ws-on-surface-variant hover:bg-ws-surface-container dark:hover:bg-neutral-800 cursor-pointer"
              >
                Anuluj
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowCompleteConfirm(false);
                  void handleComplete();
                }}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-ws-on-surface dark:bg-white text-white dark:text-neutral-900 text-xs sm:text-sm font-semibold active:scale-95 transition-transform cursor-pointer"
              >
                <Check className="w-4 h-4 stroke-[2]" />
                <span>Tak, zrealizowane</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <footer className="max-w-2xl w-full mx-auto pt-4 border-t border-ws-outline-variant/65 dark:border-neutral-800 text-center text-[11px] text-ws-on-surface-variant">
        Przekazano bezpiecznie przez KeepGoals · przemokoduje.com/keepgoals
      </footer>
    </div>
  );
};
