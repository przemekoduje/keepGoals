import type { Note, Project } from "../services/api";

const NOTES_CACHE_PREFIX = "kg_swr_notes_v1_";
const PROJECTS_CACHE_PREFIX = "kg_swr_projects_v1_";
const MAX_INLINE_DATA_URL_LEN = 32_000;

function sanitizeNoteForCache(note: Note): Note {
  // Avoid blowing up localStorage quota with legacy base64 data: URLs;
  // fresh network revalidation will hydrate them in the background.
  const hasHugeMedia =
    typeof note.media_url === "string" &&
    note.media_url.startsWith("data:") &&
    note.media_url.length > MAX_INLINE_DATA_URL_LEN;
  if (!hasHugeMedia) return note;
  return { ...note, media_url: undefined };
}

export function readNotesCache(uid?: string | null): Note[] | null {
  if (!uid) return null;
  try {
    const raw = localStorage.getItem(NOTES_CACHE_PREFIX + uid);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Note[]) : null;
  } catch {
    return null;
  }
}

export function writeNotesCache(uid: string | null | undefined, notes: Note[]): void {
  if (!uid) return;
  try {
    const payload = notes.map(sanitizeNoteForCache);
    localStorage.setItem(NOTES_CACHE_PREFIX + uid, JSON.stringify(payload));
  } catch {
    // Quota exceeded or private mode — silently skip caching
    try {
      localStorage.removeItem(NOTES_CACHE_PREFIX + uid);
    } catch {
      // ignore
    }
  }
}

export function readProjectsCache(uid?: string | null): Project[] | null {
  if (!uid) return null;
  try {
    const raw = localStorage.getItem(PROJECTS_CACHE_PREFIX + uid);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Project[]) : null;
  } catch {
    return null;
  }
}

export function writeProjectsCache(uid: string | null | undefined, projects: Project[]): void {
  if (!uid) return;
  try {
    localStorage.setItem(PROJECTS_CACHE_PREFIX + uid, JSON.stringify(projects));
  } catch {
    try {
      localStorage.removeItem(PROJECTS_CACHE_PREFIX + uid);
    } catch {
      // ignore
    }
  }
}

export function clearUserDataCache(uid?: string | null): void {
  try {
    if (uid) {
      localStorage.removeItem(NOTES_CACHE_PREFIX + uid);
      localStorage.removeItem(PROJECTS_CACHE_PREFIX + uid);
      return;
    }
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith(NOTES_CACHE_PREFIX) || k.startsWith(PROJECTS_CACHE_PREFIX))) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }
}
