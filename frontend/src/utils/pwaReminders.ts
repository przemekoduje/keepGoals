export interface CalendarEventLike {
  title: string;
  date_start?: string;
  date_end?: string;
  description?: string;
}

export interface ScheduledPwaReminder {
  id: string;
  eventKey: string;
  title: string;
  description?: string;
  eventStartIso: string;
  eventEndIso?: string;
  leadMinutes: number;
  fireAtMs: number;
  fired: boolean;
  createdAtMs: number;
}

const STORAGE_KEY = "keepgoals_pwa_reminders_v1";
export const REMINDER_FIRED_EVENT = "keepgoals:reminder-fired";
export const REMINDERS_UPDATED_EVENT = "keepgoals:reminders-updated";

export const LEAD_TIME_PRESETS: Array<{ minutes: number; label: string; shortLabel: string }> = [
  { minutes: 0, label: "W chwili wydarzenia", shortLabel: "0 min" },
  { minutes: 15, label: "15 minut przed", shortLabel: "15 min" },
  { minutes: 30, label: "30 minut przed", shortLabel: "30 min" },
  { minutes: 60, label: "1 godzinę przed", shortLabel: "1 godz." },
  { minutes: 180, label: "3 godziny przed", shortLabel: "3 godz." },
  { minutes: 1440, label: "1 dzień przed", shortLabel: "1 dzień" },
];

export function buildEventKey(event: CalendarEventLike): string {
  return `${(event.title || "").trim().toLowerCase()}::${(event.date_start || "").trim()}`;
}

export function formatLeadTime(minutes: number): string {
  if (minutes <= 0) return "w chwili wydarzenia";
  if (minutes < 60) return `${minutes} min przed`;
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return days === 1 ? "1 dzień przed" : `${days} dni przed`;
  }
  if (minutes % 60 === 0) {
    const hrs = minutes / 60;
    return hrs === 1 ? "1 godz. przed" : `${hrs} godz. przed`;
  }
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h} godz. ${m} min przed`;
}

export function loadScheduledReminders(): ScheduledPwaReminder[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveScheduledReminders(items: ScheduledPwaReminder[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent(REMINDERS_UPDATED_EVENT));
  } catch {
    // ignoruj błędy storage w trybie prywatnym
  }
}

export function getReminderForEvent(event: CalendarEventLike): ScheduledPwaReminder | null {
  const key = buildEventKey(event);
  return loadScheduledReminders().find((r) => r.eventKey === key) || null;
}

export async function requestNotificationPermissionSafe(): Promise<NotificationPermission | "unsupported"> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  if (Notification.permission === "granted") return "granted";
  if (Notification.permission === "denied") return "denied";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function schedulePwaReminder(
  event: CalendarEventLike,
  leadMinutes: number,
  eventKeyOverride?: string
): Promise<{
  reminder: ScheduledPwaReminder;
  permission: NotificationPermission | "unsupported";
}> {
  const startDate = event.date_start ? new Date(event.date_start) : null;
  if (!startDate || Number.isNaN(startDate.getTime())) {
    throw new Error("Brak poprawnej daty rozpoczęcia wydarzenia.");
  }

  const permission = await requestNotificationPermissionSafe();
  const safeLead = Math.max(0, Math.round(leadMinutes));
  const fireAtMs = startDate.getTime() - safeLead * 60 * 1000;
  const eventKey = eventKeyOverride || buildEventKey(event);

  const reminder: ScheduledPwaReminder = {
    id: `rem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    eventKey,
    title: event.title || "Wydarzenie KeepGoals",
    description: event.description,
    eventStartIso: startDate.toISOString(),
    eventEndIso: event.date_end,
    leadMinutes: safeLead,
    fireAtMs,
    fired: false,
    createdAtMs: Date.now(),
  };

  const existing = loadScheduledReminders().filter((r) => r.eventKey !== eventKey);
  existing.push(reminder);
  saveScheduledReminders(existing);

  // Jeśli termin komunikatu już nadszedł (np. wyprzedzenie przekracza pozostały czas), nie odpalaj w pętli
  if (fireAtMs <= Date.now()) {
    await triggerSingleNotification(reminder);
    markReminderFired(reminder.id);
  }

  return { reminder, permission };
}

export function removePwaReminder(event: CalendarEventLike): void {
  const key = buildEventKey(event);
  const next = loadScheduledReminders().filter((r) => r.eventKey !== key);
  saveScheduledReminders(next);
}

function markReminderFired(id: string) {
  const items = loadScheduledReminders().map((r) =>
    r.id === id ? { ...r, fired: true } : r
  );
  saveScheduledReminders(items);
}

async function triggerSingleNotification(reminder: ScheduledPwaReminder): Promise<void> {
  const startFormatted = (() => {
    try {
      return new Date(reminder.eventStartIso).toLocaleString("pl-PL", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return reminder.eventStartIso;
    }
  })();

  const body = `Termin: ${startFormatted} (${formatLeadTime(reminder.leadMinutes)})${
    reminder.description ? ` — ${reminder.description.slice(0, 120)}` : ""
  }`;

  // 1. Zawsze wyślij zdarzenie in-app (toast na ekranie jeśli aplikacja jest otwarta)
  try {
    window.dispatchEvent(
      new CustomEvent(REMINDER_FIRED_EVENT, {
        detail: {
          id: reminder.id,
          title: reminder.title,
          body,
          eventStartIso: reminder.eventStartIso,
        },
      })
    );
  } catch {
    // ignoruj
  }

  // 2. Natywne powiadomienie systemowe przez Service Worker (PWA) lub Notification API
  if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
    const options: NotificationOptions = {
      body,
      icon: `${import.meta.env.BASE_URL}pwa-192x192.png`,
      badge: `${import.meta.env.BASE_URL}pwa-192x192.png`,
      tag: reminder.eventKey,
      data: { url: `${import.meta.env.BASE_URL}` },
    };
    try {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.ready;
        if (reg && typeof reg.showNotification === "function") {
          await reg.showNotification(`KeepGoals: ${reminder.title}`, options);
          return;
        }
      }
      new Notification(`KeepGoals: ${reminder.title}`, options);
    } catch {
      // fallback in-app już wyemitowany
    }
  }
}

export async function checkAndFireDueReminders(): Promise<void> {
  const now = Date.now();
  const items = loadScheduledReminders();
  let changed = false;

  for (const item of items) {
    if (!item.fired && item.fireAtMs <= now) {
      // Nie odpalaj starych, przeterminowanych komunikatów sprzed > 24h
      if (now - item.fireAtMs <= 24 * 60 * 60 * 1000) {
        await triggerSingleNotification(item);
      }
      item.fired = true;
      changed = true;
    }
  }

  // Czyść powiadomienia starsze niż 7 dni po terminie
  const cleaned = items.filter((item) => now - item.fireAtMs < 7 * 24 * 60 * 60 * 1000);
  if (changed || cleaned.length !== items.length) {
    saveScheduledReminders(cleaned);
  }
}

let schedulerIntervalId: number | null = null;

export function startReminderScheduler(): () => void {
  if (typeof window === "undefined") return () => {};
  void checkAndFireDueReminders();

  if (schedulerIntervalId !== null) {
    window.clearInterval(schedulerIntervalId);
  }
  schedulerIntervalId = window.setInterval(() => {
    void checkAndFireDueReminders();
  }, 20_000);

  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") {
      void checkAndFireDueReminders();
    }
  };
  document.addEventListener("visibilitychange", onVisibilityChange);

  return () => {
    if (schedulerIntervalId !== null) {
      window.clearInterval(schedulerIntervalId);
      schedulerIntervalId = null;
    }
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}

function toIcsUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function escapeIcsText(text: string): string {
  return (text || "")
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

export function buildGoogleCalendarUrl(event: CalendarEventLike): string {
  const start = event.date_start ? new Date(event.date_start) : null;
  if (!start || Number.isNaN(start.getTime())) {
    return "https://calendar.google.com/calendar/render?action=TEMPLATE";
  }
  const endCandidate = event.date_end ? new Date(event.date_end) : null;
  const end =
    endCandidate && !Number.isNaN(endCandidate.getTime()) && endCandidate > start
      ? endCandidate
      : new Date(start.getTime() + 60 * 60 * 1000);

  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(
    event.title || "Wydarzenie KeepGoals"
  )}&dates=${toIcsUtc(start)}/${toIcsUtc(end)}${
    event.description ? `&details=${encodeURIComponent(event.description)}` : ""
  }`;
}

export function downloadCalendarIcsWithAlarm(
  event: CalendarEventLike,
  leadMinutes: number
): void {
  const start = event.date_start ? new Date(event.date_start) : null;
  if (!start || Number.isNaN(start.getTime())) return;
  const endCandidate = event.date_end ? new Date(event.date_end) : null;
  const end =
    endCandidate && !Number.isNaN(endCandidate.getTime()) && endCandidate > start
      ? endCandidate
      : new Date(start.getTime() + 60 * 60 * 1000);

  const safeLead = Math.max(0, Math.round(leadMinutes));
  const uid = `keepgoals-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@przemokoduje.com`;
  const nowUtc = toIcsUtc(new Date());

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//KeepGoals//PWA Reminder//PL",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${nowUtc}`,
    `DTSTART:${toIcsUtc(start)}`,
    `DTEND:${toIcsUtc(end)}`,
    `SUMMARY:${escapeIcsText(event.title || "Wydarzenie KeepGoals")}`,
    event.description ? `DESCRIPTION:${escapeIcsText(event.description)}` : null,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeIcsText(event.title || "Przypomnienie KeepGoals")}`,
    `TRIGGER:-PT${safeLead}M`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean);

  const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const slug = (event.title || "wydarzenie")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, "_")
    .slice(0, 40);
  a.download = `keepgoals_${slug || "wydarzenie"}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
