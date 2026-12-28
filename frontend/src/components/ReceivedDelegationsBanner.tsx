import React, { useState } from "react";
import { createPortal } from "react-dom";
import {
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Inbox,
  Loader2,
} from "lucide-react";
import {
  completePublicNote,
  updatePublicDelegationSummary,
  type ReceivedDelegation,
} from "../services/api";
import { MarkdownRenderer, stripDecorativeEmojis } from "./MarkdownRenderer";
import { EventCalendarReminderButton } from "./EventCalendarReminderButton";

interface ReceivedDelegationsBannerProps {
  delegations: ReceivedDelegation[];
  onUpdated: (updated: ReceivedDelegation[]) => void;
  /** W trybie kompaktowym (Dashboard) pokazujemy aktywne zadania i możliwość rozwinięcia wykonanych */
  compact?: boolean;
}

export const ReceivedDelegationsBanner: React.FC<ReceivedDelegationsBannerProps> = ({
  delegations,
  onUpdated,
  compact = false,
}) => {
  const [completingToken, setCompletingToken] = useState<string | null>(null);
  const [confirmCompleteDel, setConfirmCompleteDel] = useState<ReceivedDelegation | null>(null);
  const [showDone, setShowDone] = useState(!compact);

  if (delegations.length === 0) return null;

  const activeItems = delegations.filter((d) => d.delegation_status !== "done");
  const doneItems = delegations.filter((d) => d.delegation_status === "done");
  const visibleItems = compact && !showDone ? activeItems : delegations;

  if (compact && activeItems.length === 0 && !showDone) {
    return (
      <div className="mb-5 flex items-center justify-between gap-2 px-4 py-2.5 rounded-2xl bg-ws-surface-lowest dark:bg-[#1B1D22] border border-ws-outline-variant/65 dark:border-neutral-800 text-xs text-ws-on-surface-variant">
        <div className="inline-flex items-center gap-2">
          <Inbox className="w-4 h-4 stroke-[1.75]" />
          <span>Przekazane do Ciebie: wszystkie ({doneItems.length}) zrealizowane</span>
        </div>
        <button
          type="button"
          onClick={() => setShowDone(true)}
          className="font-medium text-ws-primary hover:underline cursor-pointer"
        >
          Pokaż
        </button>
      </div>
    );
  }

  const handleMarkDone = async (token: string) => {
    setCompletingToken(token);
    try {
      await completePublicNote(token);
      onUpdated(
        delegations.map((d) =>
          d.share_token === token ? { ...d, delegation_status: "done" } : d
        )
      );
    } catch {
      alert("Nie udało się oznaczyć zadania jako zrealizowane.");
    } finally {
      setCompletingToken(null);
    }
  };

  const basePath = (import.meta.env.BASE_URL || "/").replace(/\/$/, "");

  return (
    <section className="mb-7 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2 text-sm font-semibold text-ws-on-surface dark:text-neutral-100">
          <Inbox className="w-4 h-4 text-ws-primary stroke-[1.75]" />
          <span>Przekazane do Ciebie</span>
          <span className="px-2 py-0.5 rounded-full bg-ws-primary-container/75 dark:bg-[#005BBF]/25 text-ws-on-primary-container dark:text-blue-200 text-[11px] font-semibold tabular-nums">
            {activeItems.length > 0 ? `${activeItems.length} do zrobienia` : delegations.length}
          </span>
        </div>

        {compact && doneItems.length > 0 && (
          <button
            type="button"
            onClick={() => setShowDone((v) => !v)}
            className="text-xs font-medium text-ws-on-surface-variant hover:text-ws-on-surface cursor-pointer"
          >
            {showDone ? "Ukryj zrealizowane" : `Pokaż zrealizowane (${doneItems.length})`}
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {visibleItems.map((del) => {
          const isDone = del.delegation_status === "done";
          const isBusy = completingToken === del.share_token;
          const shareHref = `${basePath}/shared/${del.share_token}`;

          return (
            <div
              key={del.share_token}
              className={`rounded-3xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
                isDone
                  ? "bg-ws-surface-low/65 dark:bg-neutral-900/40 border-ws-outline-variant/60 dark:border-neutral-800 opacity-80"
                  : "bg-ws-surface-lowest dark:bg-[#1B1D22] border-ws-primary/30 dark:border-[#005BBF]/40 shadow-xs"
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    {(del.sender_name || del.sender_email) && (
                      <div className="text-[11px] text-ws-on-surface-variant truncate">
                        Od:{" "}
                        <span className="font-medium text-ws-on-surface dark:text-neutral-200">
                          {del.sender_name || del.sender_email}
                        </span>
                      </div>
                    )}
                    <h3 className="font-headline text-base font-semibold text-ws-on-surface dark:text-neutral-100 leading-snug mt-0.5">
                      {stripDecorativeEmojis(del.title || "Przekazane zadanie")}
                    </h3>
                  </div>

                  {isDone ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/35 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/50 shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5 stroke-[1.75]" />
                      <span>Wykonano</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/50 shrink-0">
                      <Clock className="w-3.5 h-3.5 stroke-[1.75]" />
                      <span>Do zrobienia</span>
                    </span>
                  )}
                </div>

                {del.ai_summary_for_delegate && (
                  <div className="text-sm text-ws-on-surface dark:text-neutral-200">
                    <MarkdownRenderer
                      content={del.ai_summary_for_delegate}
                      onChange={async (nextMd) => {
                        onUpdated(
                          delegations.map((item) =>
                            item.share_token === del.share_token
                              ? { ...item, ai_summary_for_delegate: nextMd }
                              : item
                          )
                        );
                        try {
                          await updatePublicDelegationSummary(del.share_token, nextMd);
                        } catch {
                          // cicho zachowaj lokalnie
                        }
                      }}
                      groupCompletedItems={false}
                    />
                  </div>
                )}

                {del.events && del.events.length > 0 && (
                  <div className="pt-2 border-t border-ws-outline-variant/45 dark:border-neutral-800 space-y-2">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-ws-on-surface-variant">
                      <CalendarDays className="w-3.5 h-3.5 stroke-[1.75]" />
                      <span>Terminy</span>
                    </div>
                    <div className="space-y-2">
                      {del.events.map((ev, idx) => (
                        <div key={idx} className="space-y-1">
                          <div className="text-xs font-medium text-ws-on-surface dark:text-neutral-200">
                            {stripDecorativeEmojis(ev.title || "Termin")}
                          </div>
                          <EventCalendarReminderButton event={ev} compact />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-ws-outline-variant/50 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2">
                <a
                  href={shareHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-ws-on-surface-variant hover:text-ws-primary transition-colors"
                >
                  <span>Otwórz pełny widok</span>
                  <ExternalLink className="w-3.5 h-3.5 stroke-[1.75]" />
                </a>

                {!isDone && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setConfirmCompleteDel(del)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-ws-on-surface dark:bg-white text-white dark:text-neutral-900 text-xs font-semibold active:scale-95 transition-transform cursor-pointer disabled:opacity-50"
                  >
                    {isBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin stroke-[1.75]" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 stroke-[1.75]" />
                    )}
                    <span>Oznacz jako wykonane</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {confirmCompleteDel &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[120] bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
            onClick={() => setConfirmCompleteDel(null)}
          >
            <div
              className="w-full max-w-sm rounded-3xl bg-ws-surface-lowest dark:bg-[#1B1D22] border border-ws-outline-variant/80 dark:border-neutral-800 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-5 shadow-2xl space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="space-y-1.5">
                <h3 className="font-headline text-base font-semibold text-ws-on-surface dark:text-neutral-100">
                  Potwierdzić wykonanie delegacji?
                </h3>
                <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 leading-relaxed">
                  Zadanie{" "}
                  <strong className="text-ws-on-surface dark:text-neutral-100">
                    „{stripDecorativeEmojis(confirmCompleteDel.title || "Przekazane zadanie")}”
                  </strong>{" "}
                  zostanie oznaczone jako wykonane, a twórca notatki zobaczy potwierdzenie z Twoim
                  imieniem.
                </p>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmCompleteDel(null)}
                  className="px-4 py-2.5 rounded-full text-xs sm:text-sm font-medium text-ws-on-surface-variant hover:bg-ws-surface-container dark:hover:bg-neutral-800 cursor-pointer"
                >
                  Anuluj
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const tok = confirmCompleteDel.share_token;
                    setConfirmCompleteDel(null);
                    void handleMarkDone(tok);
                  }}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-ws-on-surface dark:bg-white text-white dark:text-neutral-900 text-xs sm:text-sm font-semibold active:scale-95 transition-transform cursor-pointer"
                >
                  <Check className="w-4 h-4 stroke-[2]" />
                  <span>Tak, wykonane</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </section>
  );
};
