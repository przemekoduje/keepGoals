import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, BellRing, CalendarDays, Check, ExternalLink, Trash2, X } from "lucide-react";
import {
  LEAD_TIME_PRESETS,
  REMINDERS_UPDATED_EVENT,
  buildGoogleCalendarUrl,
  downloadCalendarIcsWithAlarm,
  formatLeadTime,
  getReminderForEvent,
  removePwaReminder,
  schedulePwaReminder,
  type CalendarEventLike,
  type ScheduledPwaReminder,
} from "../utils/pwaReminders";

interface EventCalendarReminderButtonProps {
  event: CalendarEventLike;
  compact?: boolean;
}

export const EventCalendarReminderButton: React.FC<EventCalendarReminderButtonProps> = ({
  event,
  compact = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [leadMinutes, setLeadMinutes] = useState<number>(30);
  const [customMinutes, setCustomMinutes] = useState<string>("");
  const [activeReminder, setActiveReminder] = useState<ScheduledPwaReminder | null>(() =>
    getReminderForEvent(event)
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const sync = () => {
      const existing = getReminderForEvent(event);
      setActiveReminder(existing);
      if (existing) setLeadMinutes(existing.leadMinutes);
    };
    sync();
    window.addEventListener(REMINDERS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(REMINDERS_UPDATED_EVENT, sync);
  }, [event.title, event.date_start]);

  const effectiveMinutes =
    customMinutes.trim() !== "" && !Number.isNaN(Number(customMinutes))
      ? Math.max(0, Math.round(Number(customMinutes)))
      : leadMinutes;

  const formattedStart = (() => {
    if (!event.date_start) return "";
    try {
      return new Date(event.date_start).toLocaleString("pl-PL", {
        dateStyle: "medium",
        timeStyle: "short",
      });
    } catch {
      return event.date_start;
    }
  })();

  const handleSchedulePwa = async () => {
    setSaving(true);
    setStatusMessage(null);
    try {
      const { reminder, permission } = await schedulePwaReminder(event, effectiveMinutes);
      setActiveReminder(reminder);
      if (permission === "granted") {
        setStatusMessage(
          `Komunikat w telefonie ustawiony (${formatLeadTime(effectiveMinutes)}).`
        );
      } else if (permission === "denied") {
        setStatusMessage(
          `Zapisano alert w aplikacji (${formatLeadTime(effectiveMinutes)}), ale przeglądarka ma zablokowane powiadomienia systemowe. Dodaj też do kalendarza (.ics), aby mieć gwarantowany alarm.`
        );
      } else {
        setStatusMessage(
          `Zapisano komunikat w aplikacji (${formatLeadTime(effectiveMinutes)}). Dla pełnej niezawodności przy zamkniętej aplikacji możesz też dodać alarm .ics poniżej.`
        );
      }
    } catch (err: any) {
      setStatusMessage(err?.message || "Nie udało się zaplanować komunikatu.");
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveReminder = () => {
    removePwaReminder(event);
    setActiveReminder(null);
    setStatusMessage("Usunięto komunikat dla tego wydarzenia.");
  };

  const handleDownloadIcs = () => {
    downloadCalendarIcsWithAlarm(event, effectiveMinutes);
    setStatusMessage(
      `Pobrano wydarzenie z alarmem (${formatLeadTime(effectiveMinutes)}) — zatwierdź dodanie w kalendarzu telefonu.`
    );
  };

  const googleCalUrl = buildGoogleCalendarUrl(event);

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setStatusMessage(null);
          setIsOpen(true);
        }}
        className={
          compact
            ? "inline-flex items-center gap-1 text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 px-2.5 py-1 rounded-lg transition-colors whitespace-nowrap ml-2 cursor-pointer"
            : "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white hover:opacity-90 text-white dark:text-slate-900 text-xs font-semibold transition-opacity cursor-pointer whitespace-nowrap"
        }
        title="Dodaj do kalendarza lub ustaw komunikat na telefonie"
      >
        {activeReminder ? (
          <BellRing className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <CalendarDays className="w-3.5 h-3.5 shrink-0" />
        )}
        <span>
          {compact
            ? activeReminder
              ? `Alert ${formatLeadTime(activeReminder.leadMinutes)}`
              : "Dodaj"
            : activeReminder
            ? `Kalendarz • Alert (${formatLeadTime(activeReminder.leadMinutes)})`
            : "Kalendarz / Komunikat"}
        </span>
      </button>

      {isOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4"
            onClick={(e) => {
              e.stopPropagation();
              setIsOpen(false);
            }}
          >
            <div
              className="w-full sm:max-w-md bg-white dark:bg-[#1B1D22] border border-slate-200 dark:border-neutral-800 rounded-t-3xl sm:rounded-3xl shadow-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-4 text-slate-900 dark:text-slate-100"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Nagłówek */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Kalendarz i komunikat na telefonie
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mt-0.5 line-clamp-2">
                    {event.title}
                  </h3>
                  {formattedStart && (
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-300 mt-1">
                      Termin: {formattedStart}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="p-1.5 rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
                  aria-label="Zamknij"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Wybór wyprzedzenia */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Wyprzedzenie komunikatu / alarmu:
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {LEAD_TIME_PRESETS.map((preset) => {
                    const selected = customMinutes.trim() === "" && leadMinutes === preset.minutes;
                    return (
                      <button
                        key={preset.minutes}
                        type="button"
                        onClick={() => {
                          setCustomMinutes("");
                          setLeadMinutes(preset.minutes);
                        }}
                        className={`px-2.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                          selected
                            ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white"
                            : "bg-slate-50 dark:bg-neutral-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-neutral-700 hover:bg-slate-100 dark:hover:bg-neutral-800"
                        }`}
                      >
                        {preset.shortLabel}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="number"
                    min={0}
                    max={43200}
                    inputMode="numeric"
                    value={customMinutes}
                    onChange={(e) => setCustomMinutes(e.target.value)}
                    placeholder="Inne wyprzedzenie (w minutach, np. 45)"
                    className="w-full bg-slate-50 dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-white"
                  />
                </div>
              </div>

              {/* Akcje */}
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={handleSchedulePwa}
                  disabled={saving}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
                >
                  <Bell className="w-4 h-4" />
                  <span>
                    {saving
                      ? "Zapisywanie..."
                      : `Ustaw komunikat w PWA (${formatLeadTime(effectiveMinutes)})`}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadIcs}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 text-slate-900 dark:text-slate-100 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <CalendarDays className="w-4 h-4" />
                  <span>
                    Dodaj do kalendarza telefonu (.ics z alarmem {formatLeadTime(effectiveMinutes)})
                  </span>
                </button>

                <a
                  href={googleCalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl border border-slate-200 dark:border-neutral-700 hover:bg-slate-50 dark:hover:bg-neutral-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Otwórz w Kalendarzu Google</span>
                </a>

                {activeReminder && (
                  <button
                    type="button"
                    onClick={handleRemoveReminder}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Usuń ustawiony komunikat PWA</span>
                  </button>
                )}
              </div>

              {statusMessage && (
                <div className="flex items-start gap-2 rounded-2xl bg-slate-50 dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200">
                  <Check className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{statusMessage}</span>
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
