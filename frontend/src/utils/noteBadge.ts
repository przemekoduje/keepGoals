import type { Note } from "../services/api";

export interface NoteBadgeInfo {
  label: string;
  cls: string;
  isAi: boolean;
}

const SYSTEM_NOTE_TYPES = new Set([
  "generic",
  "daily_morning",
  "daily_evening",
  "quick_voice",
  "technical_inspection",
  "strategic",
]);

/**
 * Wspólna logika obliczania etykiety (pigułki typu notatki) używana zarówno
 * na kafelku Dashboardu (NoteCard), jak i wewnątrz widoku notatki (NoteModal),
 * aby znaczek był w 100% tożsamy dla tej samej notatki.
 */
export function getNoteBadge(note: Note): NoteBadgeInfo {
  const rawType = (note.note_type || "").trim();
  if (rawType && !SYSTEM_NOTE_TYPES.has(rawType)) {
    return {
      label: rawType,
      cls: "bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300",
      isAi: false,
    };
  }

  const titleLower = (note.title || "").toLowerCase();
  const insp = (note.inspection_type || "").toLowerCase();
  const isVideo = Boolean(
    note.media_type?.startsWith("video") || note.media_url?.startsWith("data:video")
  );
  const isAudio = Boolean(
    note.note_type === "quick_voice" ||
      note.media_type?.startsWith("audio") ||
      note.media_url?.startsWith("data:audio")
  );

  if (
    insp.includes("apartment_handover") ||
    titleLower.includes("odbiór mieszkania") ||
    titleLower.includes("przegląd techniczny mieszkania")
  ) {
    return {
      label: "Odbiór mieszkania",
      cls: "bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-on-primary-container dark:text-blue-200",
      isAi: false,
    };
  }
  if (insp.includes("five_year") || titleLower.includes("5-letni")) {
    return {
      label: "5-letni przegląd",
      cls: "bg-ws-secondary-container dark:bg-indigo-950/60 text-ws-on-secondary-container dark:text-indigo-200",
      isAi: false,
    };
  }
  if (insp.includes("annual") || titleLower.includes("roczny przegląd")) {
    return {
      label: "Roczny przegląd",
      cls: "bg-ws-primary-container dark:bg-[#005BBF]/25 text-ws-on-primary-container dark:text-blue-200",
      isAi: false,
    };
  }
  if (insp.includes("gas") || titleLower.includes("gazow")) {
    return {
      label: "Przegląd gazowy",
      cls: "bg-ws-warning-container dark:bg-amber-950/50 text-ws-on-warning-container dark:text-amber-200",
      isAi: false,
    };
  }
  if (insp.includes("chimney") || titleLower.includes("kominiar")) {
    return {
      label: "Kominiarski",
      cls: "bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-200",
      isAi: false,
    };
  }
  if (insp.includes("electrical") || titleLower.includes("elektryczn")) {
    return {
      label: "Elektryczny",
      cls: "bg-ws-warning-container dark:bg-amber-950/50 text-ws-on-warning-container dark:text-amber-200",
      isAi: false,
    };
  }
  if (note.note_type === "technical_inspection" || titleLower.includes("protokół")) {
    return {
      label: "Protokół AI",
      cls: "bg-ws-success-container dark:bg-emerald-950/50 text-ws-on-success-container dark:text-emerald-200",
      isAi: true,
    };
  }
  if (isVideo) {
    return {
      label: "Notatka wideo",
      cls: "bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300",
      isAi: false,
    };
  }
  if (isAudio) {
    return {
      label: "Notatka audio",
      cls: "bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300",
      isAi: false,
    };
  }
  if (rawType === "strategic") {
    return {
      label: "Cel strategiczny",
      cls: "bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300",
      isAi: false,
    };
  }
  return {
    label: "Notatka",
    cls: "bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300",
    isAi: false,
  };
}
