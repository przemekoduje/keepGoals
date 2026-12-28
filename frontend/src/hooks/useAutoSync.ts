import { useCallback, useEffect, useRef, useState } from "react";
import type { Note } from "../services/api";

/**
 * Buduje deterministyczny odcisk (fingerprint) listy notatek,
 * dzięki czemu UI odświeża stan TYLKO wtedy, gdy na serwerze faktycznie
 * pojawiły się nowe lub zmodyfikowane dane (np. nowe wideo wrzucone z telefonu
 * albo zakończona transkrypcja AI w tle).
 */
export function buildNotesFingerprint(notes: Note[]): string {
  if (!notes || notes.length === 0) return "empty";
  return [...notes]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((n) => {
      const content = n.content || "";
      const tail = content.slice(-64);
      const pids = (n.project_ids || []).join(",");
      const subSig = (n.subnotes || [])
        .map((s) => `${s.id}:${(s.content || "").length}:${s.sketch_url || ""}`)
        .join(",");
      const delSig = (n.delegations || [])
        .map(
          (d) =>
            `${d.id}:${d.delegation_status || ""}:${d.completed_at || ""}:${(d.ai_summary_for_delegate || "").length}:${(d.ai_summary_for_delegate || "").slice(0, 48)}`
        )
        .join(",");
      return [
        n.id,
        n.updated_at || "",
        n.created_at || "",
        n.processing_status || "",
        n.title || "",
        content.length,
        tail,
        n.media_url || "",
        n.media_type || "",
        n.is_pinned ? "1" : "0",
        n.project_id || "",
        pids,
        n.agentos_property_id || "",
        n.order ?? "",
        n.color || "",
        n.is_archived ? "1" : "0",
        n.reminder_at || "",
        subSig,
        delSig,
      ].join("|");
    })
    .join("\n");
}

interface UseAutoSyncOptions {
  /** Czy auto-sync ma być aktywny (np. wyłączony podczas przeciągania kart). */
  enabled?: boolean;
  /** Co ile ms sprawdzać nowe dane w tle, gdy karta przeglądarki jest widoczna. */
  intervalMs?: number;
  /** Minimalny odstęp między kolejnymi sprawdzeniami wywołanymi przez focus/visibility. */
  minFocusGapMs?: number;
  /** Funkcja sprawdzająca serwer (powinna zwrócić true, jeśli wykryto nowe dane). */
  onCheck: () => Promise<boolean | void>;
}

export function useAutoSync({
  enabled = true,
  intervalMs = 12000,
  minFocusGapMs = 2500,
  onCheck,
}: UseAutoSyncOptions) {
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);

  const onCheckRef = useRef(onCheck);
  onCheckRef.current = onCheck;

  const inFlightRef = useRef(false);
  const lastCheckTsRef = useRef(0);
  const pausedUntilRef = useRef(0);

  const pauseFor = useCallback((ms: number) => {
    const until = Date.now() + Math.max(0, ms);
    if (until > pausedUntilRef.current) {
      pausedUntilRef.current = until;
    }
  }, []);

  const runCheck = useCallback(async (force = false) => {
    if (inFlightRef.current) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (!force && typeof document !== "undefined" && document.visibilityState !== "visible") {
      return;
    }

    const now = Date.now();
    if (!force && now < pausedUntilRef.current) {
      return;
    }
    if (!force && now - lastCheckTsRef.current < minFocusGapMs) {
      return;
    }

    inFlightRef.current = true;
    lastCheckTsRef.current = now;
    setIsSyncing(true);
    try {
      await onCheckRef.current();
      setLastSyncedAt(new Date());
    } catch {
      // Ciche niepowodzenie w tle — nie przerywamy pracy użytkownika
    } finally {
      inFlightRef.current = false;
      setIsSyncing(false);
    }
  }, [minFocusGapMs]);

  useEffect(() => {
    if (!enabled) return;

    const timer = window.setInterval(() => {
      void runCheck(false);
    }, intervalMs);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void runCheck(false);
      }
    };

    const handleFocus = () => {
      void runCheck(false);
    };

    const handleOnline = () => {
      void runCheck(true);
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("online", handleOnline);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("online", handleOnline);
    };
  }, [enabled, intervalMs, runCheck]);

  return {
    isSyncing,
    lastSyncedAt,
    checkNow: () => runCheck(true),
    pauseFor,
  };
}
