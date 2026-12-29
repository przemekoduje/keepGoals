import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Bell,
  BellRing,
  CalendarDays,
  Check,
  Clock,
  ExternalLink,
  PenTool,
  Trash2,
  X,
} from "lucide-react";
import {
  LEAD_TIME_PRESETS,
  REMINDERS_UPDATED_EVENT,
  buildEventKey,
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
  /** Opcjonalny zapis ręcznie poprawionego terminu z powrotem do notatki w Firestore */
  onSaveEvent?: (updated: CalendarEventLike) => Promise<void> | void;
  /** Opcjonalny własny wygląd przycisku otwierającego edycję (np. cały kafelek z datą w prawej kolumnie) */
  customTrigger?: React.ReactNode;
  triggerClassName?: string;
}

function toDatetimeLocalValue(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function computeInitialDurationMinutes(event: CalendarEventLike): number {
  if (!event.date_start || !event.date_end) return 60;
  const s = new Date(event.date_start).getTime();
  const e = new Date(event.date_end).getTime();
  if (Number.isNaN(s) || Number.isNaN(e) || e <= s) return 60;
  return Math.max(15, Math.min(720, Math.round((e - s) / 60000)));
}

export const EventCalendarReminderButton: React.FC<EventCalendarReminderButtonProps> = ({
  event,
  compact = false,
  onSaveEvent,
  customTrigger,
  triggerClassName,
}) => {
  const originalEventKey = useMemo(() => buildEventKey(event), [event.title, event.date_start]);
  const [isOpen, setIsOpen] = useState(false);
  const [leadMinutes, setLeadMinutes] = useState<number>(30);
  const [customMinutes, setCustomMinutes] = useState<string>("");
  const [activeReminder, setActiveReminder] = useState<ScheduledPwaReminder | null>(() =>
    getReminderForEvent(event)
  );
  const [editedTitle, setEditedTitle] = useState<string>(event.title || "");
  const [editedDescription, setEditedDescription] = useState<string>(event.description || "");
  const [editedStartLocal, setEditedStartLocal] = useState<string>(() =>
    toDatetimeLocalValue(getReminderForEvent(event)?.eventStartIso || event.date_start)
  );
  const [durationMinutes, setDurationMinutes] = useState<number>(() =>
    computeInitialDurationMinutes(event)
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingEventOnly, setSavingEventOnly] = useState(false);

  const isEventModified = useMemo(() => {
    const origStart = toDatetimeLocalValue(event.date_start);
    const origDur = computeInitialDurationMinutes(event);
    return (
      (editedTitle.trim() || "") !== (event.title || "").trim() ||
      (editedDescription.trim() || "") !== (event.description || "").trim() ||
      editedStartLocal !== origStart ||
      durationMinutes !== origDur
    );
  }, [editedTitle, editedDescription, editedStartLocal, durationMinutes, event]);

  const handleSaveEventToNote = async () => {
    if (!onSaveEvent || !editedStartLocal) return;
    setSavingEventOnly(true);
    setStatusMessage(null);
    try {
      await onSaveEvent(effectiveEvent);
      setStatusMessage("Zapisano poprawiony termin w notatce.");
    } catch (err: any) {
      setStatusMessage(err?.message || "Nie udało się zapisać zmiany terminu.");
    } finally {
      setSavingEventOnly(false);
    }
  };

  useEffect(() => {
    const sync = () => {
      const existing = getReminderForEvent(event);
      setActiveReminder(existing);
      if (existing) {
        setLeadMinutes(existing.leadMinutes);
        setEditedTitle(existing.title || event.title || "");
        setEditedStartLocal(toDatetimeLocalValue(existing.eventStartIso));
      } else {
        setEditedTitle(event.title || "");
        setEditedStartLocal(toDatetimeLocalValue(event.date_start));
      }
      setEditedDescription(event.description || "");
      setDurationMinutes(computeInitialDurationMinutes(event));
    };
    sync();
    window.addEventListener(REMINDERS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(REMINDERS_UPDATED_EVENT, sync);
  }, [event.title, event.date_start, event.date_end, event.description]);

  const effectiveMinutes =
    customMinutes.trim() !== "" && !Number.isNaN(Number(customMinutes))
      ? Math.max(0, Math.round(Number(customMinutes)))
      : leadMinutes;

  const effectiveEvent: CalendarEventLike = useMemo(() => {
    const parsedStart = editedStartLocal ? new Date(editedStartLocal) : null;
    if (parsedStart && !Number.isNaN(parsedStart.getTime())) {
      const endDate = new Date(parsedStart.getTime() + durationMinutes * 60 * 1000);
      return {
        ...event,
        title: editedTitle.trim() || event.title || "Wydarzenie KeepGoals",
        description: editedDescription.trim(),
        date_start: parsedStart.toISOString(),
        date_end: endDate.toISOString(),
      };
    }
    return {
      ...event,
      title: editedTitle.trim() || event.title || "Wydarzenie KeepGoals",
      description: editedDescription.trim(),
    };
  }, [event, editedTitle, editedDescription, editedStartLocal, durationMinutes]);

  const isSelectedDateInPast = useMemo(() => {
    if (!effectiveEvent.date_start) return false;
    const t = new Date(effectiveEvent.date_start).getTime();
    return !Number.isNaN(t) && t < Date.now() - 60_000;
  }, [effectiveEvent.date_start]);

  const handleSchedulePwa = async () => {
    setSaving(true);
    setStatusMessage(null);
    try {
      if (onSaveEvent && isEventModified && editedStartLocal) {
        await onSaveEvent(effectiveEvent);
      }
      const { reminder, permission } = await schedulePwaReminder(
        effectiveEvent,
        effectiveMinutes,
        originalEventKey
      );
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
    downloadCalendarIcsWithAlarm(effectiveEvent, effectiveMinutes);
    setStatusMessage(
      `Pobrano wydarzenie z alarmem (${formatLeadTime(effectiveMinutes)}) — zatwierdź dodanie w kalendarzu telefonu.`
    );
  };

  const googleCalUrl = buildGoogleCalendarUrl(effectiveEvent);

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
          triggerClassName
            ? triggerClassName
            : compact
            ? "inline-flex items-center gap-1 text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 px-2.5 py-1 rounded-lg transition-colors whitespace-nowrap ml-2 cursor-pointer"
            : "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white hover:opacity-90 text-white dark:text-slate-900 text-xs font-semibold transition-opacity cursor-pointer whitespace-nowrap"
        }
        title="Edytuj termin, dodaj do kalendarza lub ustaw komunikat na telefonie"
      >
        {customTrigger ? (
          customTrigger
        ) : (
          <>
            {activeReminder ? (
              <BellRing className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <PenTool className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>
              {compact
                ? activeReminder
                  ? `Alert ${formatLeadTime(activeReminder.leadMinutes)}`
                  : "Edytuj / Dodaj"
                : activeReminder
                ? `Edytuj • Alert (${formatLeadTime(activeReminder.leadMinutes)})`
                : "Edytuj / Komunikat"}
            </span>
          </>
        )}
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
              className="w-full sm:max-w-md max-h-[92dvh] overflow-y-auto bg-white dark:bg-[#1B1D22] border border-slate-200 dark:border-neutral-800 rounded-t-3xl sm:rounded-3xl shadow-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-4 text-slate-900 dark:text-slate-100"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Nagłówek */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Kalendarz i komunikat na telefonie
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mt-0.5 line-clamp-2">
                    {effectiveEvent.title}
                  </h3>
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

              {/* Edycja terminu i tytułu (na wypadek pomyłki AI) */}
              <div className="space-y-2.5 rounded-2xl bg-slate-50 dark:bg-neutral-900/70 border border-slate-200/80 dark:border-neutral-800 p-3.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Nazwa wydarzenia
                  </label>
                  <input
                    type="text"
                    value={editedTitle}
                    onChange={(e) => setEditedTitle(e.target.value)}
                    placeholder="Tytuł wydarzenia"
                    className="w-full bg-white dark:bg-[#1B1D22] border border-slate-200 dark:border-neutral-700 rounded-xl px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-white"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                  <div className="sm:col-span-3">
                    <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                      <Clock className="w-3 h-3" />
                      <span>Data i godzina (możesz poprawić)</span>
                    </label>
                    <input
                      type="datetime-local"
                      value={editedStartLocal}
                      onChange={(e) => setEditedStartLocal(e.target.value)}
                      className="w-full bg-white dark:bg-[#1B1D22] border border-slate-200 dark:border-neutral-700 rounded-xl px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                      Czas trwania
                    </label>
                    <select
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(Number(e.target.value))}
                      className="w-full bg-white dark:bg-[#1B1D22] border border-slate-200 dark:border-neutral-700 rounded-xl px-2.5 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-white"
                    >
                      <option value={15}>15 min</option>
                      <option value={30}>30 min</option>
                      <option value={60}>1 godz.</option>
                      <option value={90}>1,5 godz.</option>
                      <option value={120}>2 godz.</option>
                      <option value={180}>3 godz.</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Opis / notatka do terminu (opcjonalnie)
                  </label>
                  <textarea
                    rows={2}
                    value={editedDescription}
                    onChange={(e) => setEditedDescription(e.target.value)}
                    placeholder="Dodatkowe szczegóły spotkania lub lokalizacja..."
                    className="w-full bg-white dark:bg-[#1B1D22] border border-slate-200 dark:border-neutral-700 rounded-xl px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-white resize-none"
                  />
                </div>

                {isSelectedDateInPast && (
                  <div className="flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>Wybrany termin jest w przeszłości — popraw datę powyżej przed zapisaniem komunikatu.</span>
                  </div>
                )}

                {onSaveEvent && (
                  <button
                    type="button"
                    onClick={handleSaveEventToNote}
                    disabled={savingEventOnly || !editedStartLocal || !isEventModified}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-40"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {savingEventOnly
                        ? "Zapisywanie..."
                        : isEventModified
                        ? "Zapisz zmieniony termin w notatce"
                        : "Zmień datę lub tytuł powyżej, aby zapisać"}
                    </span>
                  </button>
                )}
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
                  disabled={saving || !editedStartLocal}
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
                  disabled={!editedStartLocal}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 text-slate-900 dark:text-slate-100 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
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
