import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useOutletContext, useSearchParams } from "react-router-dom";
import { ArrowUpDown, BookOpen, Building2, Video, Mic, Image as ImageIcon, RefreshCw, Sparkles, X, Archive, ClipboardCheck, KeyRound, SlidersHorizontal, Check, ChevronDown } from "lucide-react";
import { fetchNotes, fetchProjects, fetchReceivedDelegations, updateNote, deleteNote, restoreNote, reorderNotes, reanalyzeNote, completePublicNote, updatePublicDelegationSummary } from "../services/api";
import type { Note, Project, ReceivedDelegation } from "../services/api";
import { DELEGATED_NOTE_ID_PREFIX, makeDelegatedNoteId, receivedDelegationToNote } from "../utils/delegationNote";
import { DndContext, closestCenter, PointerSensor, KeyboardSensor, useSensor, useSensors, DragOverlay } from "@dnd-kit/core";
import type { DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { KeepInputBar } from "../components/KeepInputBar";
import { NoteCard, NoteCardSkeleton } from "../components/NoteCard";
import type { MainLayoutContextType } from "../layouts/MainLayout";
import { useAuth } from "../context/AuthContext";
import { useUserProfiles } from "../contexts/UserProfilesContext";
import { buildNotesFingerprint, useAutoSync } from "../hooks/useAutoSync";
import { readNotesCache, writeNotesCache, readProjectsCache, writeProjectsCache } from "../utils/notesCache";

const NoteModal = lazy(() =>
  import("../components/NoteModal").then((m) => ({ default: m.NoteModal }))
);

type SortOption = "newest" | "oldest" | "updated" | "title_asc" | "title_desc" | "custom";
type FilterKey = "inspections" | "handovers" | "real_estate" | "video" | "audio" | "photos" | "archived";

const FILTER_OPTIONS: { key: FilterKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: "inspections", label: "Przeglądy", icon: ClipboardCheck },
  { key: "handovers", label: "Odbiory", icon: KeyRound },
  { key: "real_estate", label: "Nieruchomości", icon: Building2 },
  { key: "video", label: "Wideo", icon: Video },
  { key: "audio", label: "Audio", icon: Mic },
  { key: "photos", label: "Ze zdjęciami", icon: ImageIcon },
  { key: "archived", label: "Archiwum", icon: Archive },
];

function isHandoverNote(n: Note): boolean {
  const insp = (n.inspection_type || "").toLowerCase();
  const title = (n.title || "").toLowerCase();
  return (
    insp.includes("apartment_handover") ||
    title.includes("odbiór mieszkania") ||
    title.includes("odbior mieszkania") ||
    title.includes("przegląd techniczny mieszkania") ||
    title.includes("przeglad techniczny mieszkania") ||
    title.includes("odbiór lokalu") ||
    title.includes("odbior lokalu")
  );
}

function isInspectionNote(n: Note): boolean {
  if (isHandoverNote(n)) return false;
  const insp = (n.inspection_type || "").toLowerCase();
  const title = (n.title || "").toLowerCase();
  const typeLower = (n.note_type || "").toLowerCase();
  const head = (n.content || "").slice(0, 260).toLowerCase();
  return (
    Boolean(insp) ||
    title.includes("przegląd") ||
    title.includes("przeglad") ||
    title.includes("protokół") ||
    title.includes("protokol") ||
    typeLower.includes("przegląd") ||
    typeLower.includes("przeglad") ||
    typeLower.includes("protokół") ||
    typeLower.includes("protokol") ||
    head.includes("protokół przeglądu") ||
    head.includes("roczny przegląd budowlany") ||
    head.includes("5-letni przegląd budowlany")
  );
}

const SORT_STORAGE_KEY = "keepgoals_notes_sort";

const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: "newest", label: "Od najnowszych" },
  { value: "oldest", label: "Od najstarszych" },
  { value: "updated", label: "Ostatnio edytowane" },
  { value: "title_asc", label: "Tytuł A → Z" },
  { value: "title_desc", label: "Tytuł Z → A" },
  { value: "custom", label: "Własna kolejność" },
];

function getTimestamp(dateStr?: string | null): number {
  if (!dateStr) return 0;
  const ts = Date.parse(dateStr);
  return Number.isNaN(ts) ? 0 : ts;
}


export const Dashboard: React.FC = () => {
  const context = useOutletContext<MainLayoutContextType | null>();
  const { user } = useAuth();
  const { fetchProfiles } = useUserProfiles();
  const searchQuery = context?.searchQuery || "";
  const isGridView = context?.isGridView ?? true;
  const refreshTrigger = context?.refreshTrigger || 0;

  const [searchParams, setSearchParams] = useSearchParams();
  const initialCachedNotes = useMemo(() => readNotesCache(user?.uid), [user?.uid]);
  const initialCachedProjects = useMemo(() => readProjectsCache(user?.uid), [user?.uid]);
  const [notes, setNotes] = useState<Note[]>(() => initialCachedNotes ?? []);
  const [projects, setProjects] = useState<Project[]>(() => initialCachedProjects ?? []);
  const [receivedDelegations, setReceivedDelegations] = useState<ReceivedDelegation[]>([]);
  const [hasFetchedReceived, setHasFetchedReceived] = useState<boolean>(false);
  const receivedDelegationsRef = useRef<ReceivedDelegation[]>([]);
  const [loading, setLoading] = useState<boolean>(() => initialCachedNotes === null);
  const [hasFetchedFresh, setHasFetchedFresh] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const selectedNoteId = searchParams.get("note");
  const setSelectedNoteId = useCallback(
    (nextId: string | null) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (nextId) {
            next.set("note", nextId);
          } else {
            next.delete("note");
            next.delete("tab");
          }
          return next;
        },
        { replace: false }
      );
    },
    [setSearchParams]
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<SortOption>(() => {
    try {
      const saved = localStorage.getItem(SORT_STORAGE_KEY) as SortOption | null;
      if (saved && SORT_OPTIONS.some((opt) => opt.value === saved)) {
        return saved;
      }
    } catch {}
    return "newest";
  });
  const [selectedFilters, setSelectedFilters] = useState<FilterKey[]>([]);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const filterDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isFilterOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (filterDropdownRef.current && !filterDropdownRef.current.contains(e.target as Node)) {
        setIsFilterOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [isFilterOpen]);

  const toggleFilter = (key: FilterKey) => {
    setSelectedFilters((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };
  const [syncNotice, setSyncNotice] = useState<{
    message: string;
    noteId?: string;
    action?: { label: string; onClick: () => void };
  } | null>(null);
  const notesRef = useRef<Note[]>([]);
  const syncToastTimerRef = useRef<number | null>(null);
  const mutationVersionRef = useRef(0);
  const pendingDeletesRef = useRef<Set<string>>(new Set());
  const recentlyDeletedRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    notesRef.current = notes;
    if (hasFetchedFresh || notes.length > 0) {
      writeNotesCache(user?.uid, notes);
    }
  }, [notes, hasFetchedFresh, user?.uid]);

  useEffect(() => {
    if (hasFetchedFresh || projects.length > 0) {
      writeProjectsCache(user?.uid, projects);
    }
  }, [projects, hasFetchedFresh, user?.uid]);

  const filterOutDeletedNotes = useCallback((list: Note[]) => {
    const now = Date.now();
    recentlyDeletedRef.current.forEach((ts, id) => {
      if (now - ts > 15000) {
        recentlyDeletedRef.current.delete(id);
      }
    });
    if (pendingDeletesRef.current.size === 0 && recentlyDeletedRef.current.size === 0) {
      return list;
    }
    return list.filter(
      (n) => !pendingDeletesRef.current.has(n.id) && !recentlyDeletedRef.current.has(n.id)
    );
  }, []);

  const showSyncToast = useCallback(
    (
      message: string,
      noteId?: string,
      action?: { label: string; onClick: () => void },
      durationMs = 6000
    ) => {
      setSyncNotice({ message, noteId, action });
      if (syncToastTimerRef.current) {
        window.clearTimeout(syncToastTimerRef.current);
      }
      if (durationMs > 0) {
        syncToastTimerRef.current = window.setTimeout(() => {
          setSyncNotice(null);
        }, durationMs);
      }
    },
    []
  );

  useEffect(() => {
    return () => {
      if (syncToastTimerRef.current) {
        window.clearTimeout(syncToastTimerRef.current);
      }
    };
  }, []);

  const handleSortChange = (nextSort: SortOption) => {
    setSortBy(nextSort);
    try {
      localStorage.setItem(SORT_STORAGE_KEY, nextSort);
    } catch {}
  };

  useEffect(() => {
    receivedDelegationsRef.current = receivedDelegations;
  }, [receivedDelegations]);

  const receivedDelegationNotes = useMemo(
    () => receivedDelegations.map(receivedDelegationToNote),
    [receivedDelegations]
  );

  const allNotes = useMemo(
    () => [...notes, ...receivedDelegationNotes],
    [notes, receivedDelegationNotes]
  );

  const selectedNote = allNotes.find((n) => n.id === selectedNoteId) || null;

  // Natychmiast dopisz nowo nagraną szybką notatkę głosową z MobileQuickVoiceCapture,
  // zanim zakończy się asynchroniczny fetchNotes (brak migotania i wyścigu z ?note=)
  const lastQuickVoiceNote = context?.lastQuickVoiceNote ?? null;
  const clearLastQuickVoiceNote = context?.clearLastQuickVoiceNote;
  useEffect(() => {
    if (!lastQuickVoiceNote) return;
    setNotes((prev) => {
      if (prev.some((n) => n.id === lastQuickVoiceNote.id)) {
        return prev.map((n) => (n.id === lastQuickVoiceNote.id ? lastQuickVoiceNote : n));
      }
      return [lastQuickVoiceNote, ...prev];
    });
    clearLastQuickVoiceNote?.();
  }, [lastQuickVoiceNote, clearLastQuickVoiceNote]);

  // Clean up stale ?note= param only after fresh network fetch completes (both own notes & received delegations)
  useEffect(() => {
    if (
      hasFetchedFresh &&
      hasFetchedReceived &&
      !loading &&
      selectedNoteId &&
      !lastQuickVoiceNote &&
      !allNotes.some((n) => n.id === selectedNoteId)
    ) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("note");
          next.delete("tab");
          return next;
        },
        { replace: true }
      );
    }
  }, [hasFetchedFresh, hasFetchedReceived, loading, selectedNoteId, lastQuickVoiceNote, allNotes, setSearchParams]);

  const loadNotes = () => {
    if (notesRef.current.length === 0 && initialCachedNotes === null) {
      setLoading(true);
    }
    fetchProjects()
      .then((projs) => {
        setProjects(projs);
        writeProjectsCache(user?.uid, projs);
      })
      .catch(console.error);
    fetchReceivedDelegations()
      .then((dels) => {
        setReceivedDelegations(dels);
        receivedDelegationsRef.current = dels;
        setHasFetchedReceived(true);
      })
      .catch(() => {
        setHasFetchedReceived(true);
      });
    fetchNotes()
      .then((data) => {
        const cleaned = filterOutDeletedNotes(data);
        setNotes(cleaned);
        writeNotesCache(user?.uid, cleaned);
        setHasFetchedFresh(true);
        setLoading(false);
        setError(null);
      })
      .catch((err) => {
        console.error(err);
        if (notesRef.current.length === 0) {
          setError("Nie udało się pobrać notatek. Upewnij się, że backend jest połączony.");
        }
        setHasFetchedFresh(true);
        setLoading(false);
      });
  };

  useEffect(() => {
    loadNotes();
  }, [refreshTrigger]);

  // Automatyczne sprawdzanie nowych danych z chmury (np. wideo wgrane z telefonu / zakończona transkrypcja AI / wykonane delegacje)
  const hasPendingProcessing = useMemo(
    () => notes.some((n) => n.processing_status === "pending"),
    [notes]
  );
  const hasOpenDelegations = useMemo(
    () =>
      notes.some((n) =>
        (n.delegations || []).some((d) => d.delegation_status !== "done")
      ),
    [notes]
  );

  const checkForNewData = useCallback(async () => {
    if (pendingDeletesRef.current.size > 0) {
      return false;
    }
    const versionAtStart = mutationVersionRef.current;
    const [rawLatestNotes, latestReceived] = await Promise.all([
      fetchNotes(),
      fetchReceivedDelegations().catch(() => null),
    ]);

    let newReceivedDelegation: ReceivedDelegation | null = null;
    if (latestReceived !== null) {
      const prevTokens = new Set(receivedDelegationsRef.current.map((d) => d.share_token));
      const addedDels = latestReceived.filter((d) => !prevTokens.has(d.share_token));
      if (addedDels.length > 0 && hasFetchedReceived) {
        newReceivedDelegation = addedDels[0];
      }
      setReceivedDelegations(latestReceived);
      receivedDelegationsRef.current = latestReceived;
      setHasFetchedReceived(true);
    }

    // Odrzuć nieaktualną odpowiedź z tła, jeśli w trakcie jej pobierania wykonano lokalną mutację (np. usunięcie)
    if (mutationVersionRef.current !== versionAtStart || pendingDeletesRef.current.size > 0) {
      return false;
    }

    const latestNotes = filterOutDeletedNotes(rawLatestNotes);
    const prevNotes = notesRef.current;
    const prevFp = buildNotesFingerprint(prevNotes);
    const nextFp = buildNotesFingerprint(latestNotes);
    if (prevFp === nextFp) {
      if (newReceivedDelegation) {
        const sender = newReceivedDelegation.sender_name || newReceivedDelegation.sender_email || "współpracownika";
        showSyncToast(
          `Nowa delegacja od ${sender}: „${newReceivedDelegation.title || "Zadanie"}”`,
          makeDelegatedNoteId(newReceivedDelegation.share_token),
          undefined,
          9000
        );
        return true;
      }
      return false;
    }

    // Wykryj delegacje, które właśnie zostały oznaczone jako wykonane lub wyświetlone przez odbiorcę
    const prevDelStatusByKey = new Map<string, string>();
    prevNotes.forEach((n) => {
      (n.delegations || []).forEach((d) => {
        prevDelStatusByKey.set(`${n.id}:${d.id}`, d.delegation_status || "");
      });
    });

    let completedDelegationEvent: { name: string; title: string; noteId: string } | null = null;
    let viewedDelegationEvent: { name: string; title: string; noteId: string } | null = null;
    for (const n of latestNotes) {
      for (const d of n.delegations || []) {
        const prevStatus = prevDelStatusByKey.get(`${n.id}:${d.id}`);
        if (prevStatus && prevStatus !== "done" && d.delegation_status === "done") {
          completedDelegationEvent = {
            name: d.delegated_to_name || "Odbiorca",
            title: n.title?.trim() || "Notatka",
            noteId: n.id,
          };
        } else if (prevStatus === "sent" && d.delegation_status === "viewed") {
          viewedDelegationEvent = {
            name: d.delegated_to_name || "Odbiorca",
            title: n.title?.trim() || "Notatka",
            noteId: n.id,
          };
        }
      }
    }

    const prevIds = new Set(prevNotes.map((n) => n.id));
    const addedNotes = latestNotes.filter((n) => !prevIds.has(n.id));

    setNotes(latestNotes);
    fetchProjects().then(setProjects).catch(() => {});

    if (completedDelegationEvent) {
      showSyncToast(
        `${completedDelegationEvent.name} oznaczył delegację jako wykonaną: „${completedDelegationEvent.title}”`,
        completedDelegationEvent.noteId,
        undefined,
        9000
      );
    } else if (viewedDelegationEvent) {
      showSyncToast(
        `${viewedDelegationEvent.name} wyświetlił delegację: „${viewedDelegationEvent.title}”`,
        viewedDelegationEvent.noteId,
        undefined,
        6000
      );
    } else if (addedNotes.length === 1) {
      const newest = addedNotes[0];
      const label = newest.title?.trim() || (newest.media_type?.startsWith("video") ? "Nowe wideo" : "Nowa notatka");
      showSyncToast(`Nowy materiał z chmury: „${label}”`, newest.id);
    } else if (addedNotes.length > 1) {
      showSyncToast(`Zsynchronizowano ${addedNotes.length} nowe materiały z chmury`, addedNotes[0].id);
    } else {
      showSyncToast("Zaktualizowano notatki z chmury");
    }
    return true;
  }, [showSyncToast, filterOutDeletedNotes]);

  const { isSyncing, checkNow, pauseFor: pauseAutoSync } = useAutoSync({
    enabled: !loading && !activeId,
    intervalMs: hasPendingProcessing ? 4000 : hasOpenDelegations ? 6000 : 12000,
    onCheck: checkForNewData,
  });

  useEffect(() => {
    const uids = new Set<string>();
    notes.forEach((note) => {
      if (note.user_id) uids.add(note.user_id);
      note.assigned_user_ids?.forEach((uid) => uids.add(uid));
      note.pending_user_ids?.forEach((uid) => uids.add(uid));
    });
    fetchProfiles(Array.from(uids));
  }, [notes, fetchProfiles]);

  const handleCompleteDelegation = useCallback(
    async (shareToken: string) => {
      mutationVersionRef.current += 1;
      pauseAutoSync(4000);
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
      showSyncToast("Oznaczono delegację jako wykonaną — twórca notatki widzi status", undefined, undefined, 5000);
    },
    [pauseAutoSync, showSyncToast]
  );

  const handleDelegationViewed = useCallback((shareToken: string) => {
    setReceivedDelegations((prev) =>
      prev.map((d) =>
        d.share_token === shareToken && d.delegation_status === "sent"
          ? { ...d, delegation_status: "viewed" }
          : d
      )
    );
  }, []);

  const handleNoteContentChange = async (noteId: string, newContent: string) => {
    mutationVersionRef.current += 1;
    pauseAutoSync(3000);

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
          if (res.delegation_status === "done") {
            showSyncToast("Wszystkie zadania odhaczone — twórca notatki widzi status Wykonano", undefined, undefined, 5000);
          }
        }
      } catch (e) {
        console.error("Failed to update delegated note progress:", e);
        loadNotes();
      }
      return;
    }

    // Optimistic UI update
    setNotes((prevNotes) =>
      prevNotes.map((n) => (n.id === noteId ? { ...n, content: newContent } : n))
    );
    try {
      await updateNote(noteId, { content: newContent });
    } catch (e) {
      console.error("Failed to update note content:", e);
      loadNotes(); // rollback
    }
  };

  const handleTogglePin = async (noteId: string, currentPinned: boolean) => {
    mutationVersionRef.current += 1;
    pauseAutoSync(3000);
    const newPinned = !currentPinned;
    setNotes((prevNotes) =>
      prevNotes.map((n) => (n.id === noteId ? { ...n, is_pinned: newPinned } : n))
    );
    showSyncToast(newPinned ? "Przypięto notatkę na górze" : "Odpięto notatkę", undefined, undefined, 3500);
    try {
      await updateNote(noteId, { is_pinned: newPinned });
    } catch (e) {
      console.error("Failed to toggle pin status:", e);
      loadNotes(); // rollback
      showSyncToast("Nie udało się zmienić przypięcia notatki");
    }
  };

  const handleRestoreFromToast = useCallback(
    async (noteToRestore: Note) => {
      mutationVersionRef.current += 1;
      pauseAutoSync(5000);
      recentlyDeletedRef.current.delete(noteToRestore.id);
      pendingDeletesRef.current.delete(noteToRestore.id);
      setSyncNotice(null);

      setNotes((prevNotes) => {
        if (prevNotes.some((n) => n.id === noteToRestore.id)) return prevNotes;
        const next = [noteToRestore, ...prevNotes];
        notesRef.current = next;
        return next;
      });
      showSyncToast("Przywracanie notatki z kosza…", undefined, undefined, 0);

      try {
        await restoreNote(noteToRestore.id);
        showSyncToast("Przywrócono notatkę z kosza", noteToRestore.id, undefined, 4500);
      } catch (e) {
        console.error("Failed to restore note:", e);
        loadNotes();
        showSyncToast("Nie udało się przywrócić notatki");
      }
    },
    [pauseAutoSync, showSyncToast]
  );

  const handleDeleteNote = async (noteId: string) => {
    // Zatrzymaj auto-sync PRZED window.confirm, bo zamknięcie okna dialogowego wywołuje window.focus!
    pauseAutoSync(6000);
    if (!window.confirm("Czy na pewno chcesz usunąć tę notatkę?")) return;

    const deletedNote = notesRef.current.find((n) => n.id === noteId);
    const label = deletedNote?.title?.trim();

    mutationVersionRef.current += 1;
    pendingDeletesRef.current.add(noteId);
    recentlyDeletedRef.current.set(noteId, Date.now());
    pauseAutoSync(6000);

    // Optimistic UI update
    setNotes((prevNotes) => {
      const next = prevNotes.filter((n) => n.id !== noteId);
      notesRef.current = next;
      return next;
    });
    if (selectedNoteId === noteId) {
      setSelectedNoteId(null);
    }

    showSyncToast(
      label ? `Przenoszenie notatki „${label}” do kosza…` : "Przenoszenie notatki do kosza…",
      undefined,
      undefined,
      0
    );

    try {
      await deleteNote(noteId);
      recentlyDeletedRef.current.set(noteId, Date.now());
      showSyncToast(
        label ? `Przeniesiono do kosza: „${label}”` : "Przeniesiono notatkę do kosza",
        undefined,
        deletedNote
          ? {
              label: "Cofnij",
              onClick: () => {
                void handleRestoreFromToast(deletedNote);
              },
            }
          : undefined,
        6500
      );
    } catch (e) {
      console.error("Failed to delete note:", e);
      recentlyDeletedRef.current.delete(noteId);
      pendingDeletesRef.current.delete(noteId);
      loadNotes(); // rollback
      showSyncToast("Nie udało się usunąć notatki — przywrócono na listę");
      return;
    } finally {
      pendingDeletesRef.current.delete(noteId);
    }
  };

  const handleUpdateTitle = async (noteId: string, newTitle: string) => {
    setNotes((prevNotes) => prevNotes.map((n) => (n.id === noteId ? { ...n, title: newTitle } : n)));
    try {
      await updateNote(noteId, { title: newTitle });
    } catch (e) {
      console.error("Failed to update title:", e);
      loadNotes();
    }
  };

  const handleUpdateLabel = async (noteId: string, newLabel: string) => {
    setNotes((prevNotes) => prevNotes.map((n) => (n.id === noteId ? { ...n, note_type: newLabel } : n)));
    try {
      await updateNote(noteId, { note_type: newLabel });
    } catch (e) {
      console.error("Failed to update label:", e);
      loadNotes();
    }
  };

  const handleUpdateProject = async (noteId: string, projectId: string | null) => {
    const pids = projectId ? [projectId] : [];
    setNotes((prevNotes) =>
      prevNotes.map((n) => (n.id === noteId ? { ...n, project_ids: pids, project_id: projectId || undefined } : n))
    );
    try {
      await updateNote(noteId, { project_id: projectId, project_ids: pids });
      fetchProjects().then(setProjects).catch(console.error);
    } catch (e) {
      console.error("Failed to update note project:", e);
      loadNotes();
    }
  };

  const handleUpdateProjects = async (noteId: string, projectIds: string[]) => {
    setNotes((prevNotes) =>
      prevNotes.map((n) => (n.id === noteId ? { ...n, project_ids: projectIds, project_id: projectIds[0] || undefined } : n))
    );
    try {
      await updateNote(noteId, { project_ids: projectIds, project_id: projectIds[0] || null });
      fetchProjects().then(setProjects).catch(console.error);
    } catch (e) {
      console.error("Failed to update note projects:", e);
      loadNotes();
    }
  };

  const handleReanalyzeNote = async (noteId: string) => {
    setNotes((prevNotes) =>
      prevNotes.map((n) => (n.id === noteId ? { ...n, processing_status: "pending" } : n))
    );
    try {
      await reanalyzeNote(noteId);
      setTimeout(() => loadNotes(), 2500);
    } catch (e) {
      console.error("Failed to reanalyze note:", e);
      loadNotes();
    }
  };

  const handleNoteUpdated = useCallback(
    (updatedNote: Note) => {
      mutationVersionRef.current += 1;
      pauseAutoSync(5000);
      setNotes((prevNotes) => {
        const next = prevNotes.map((n) =>
          n.id === updatedNote.id ? { ...n, ...updatedNote } : n
        );
        notesRef.current = next;
        writeNotesCache(user?.uid, next);
        return next;
      });
    },
    [pauseAutoSync, user?.uid]
  );

  const formatNoteDate = (dateStr: string): string => {
    try {
      const date = new Date(dateStr);
      return date.toLocaleDateString("pl-PL", {
        day: "numeric",
        month: "long",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch (e) {
      return dateStr;
    }
  };

  // Quick notes: exclude strategic goals and AI-generated morning/evening plans/reflections
  const quickNotes = useMemo(() => {
    return allNotes.filter((n) => {
      const isStrategic = n.note_type === "strategic";
      const isAiPlan = n.note_type === "daily_morning" && n.title === "Plan Poranny";
      const isAiReflection = n.note_type === "daily_evening" && n.title === "Refleksja Wieczorna";
      return !isStrategic && !isAiPlan && !isAiReflection;
    });
  }, [allNotes]);

  const filterCounts = useMemo(() => {
    let activeAll = 0;
    let inspections = 0;
    let handovers = 0;
    let realEstate = 0;
    let video = 0;
    let audio = 0;
    let photos = 0;
    let archived = 0;
    quickNotes.forEach((n) => {
      if (n.is_archived) {
        archived += 1;
        return;
      }
      activeAll += 1;
      if (isInspectionNote(n)) inspections += 1;
      if (isHandoverNote(n)) handovers += 1;
      if (n.is_real_estate || n.agentos_property_url) realEstate += 1;
      if (n.media_type?.startsWith("video")) video += 1;
      if (n.media_type?.startsWith("audio")) audio += 1;
      if (/!\[[^\]]*\]\([^)]+\)/.test(n.content || "")) photos += 1;
    });
    return { all: activeAll, inspections, handovers, real_estate: realEstate, video, audio, photos, archived };
  }, [quickNotes]);

  // Apply search query, multiselect category filters, and selected sort order
  const filteredNotes = useMemo(() => {
    const wantsArchived = selectedFilters.includes("archived");
    const categoryFilters = selectedFilters.filter((f) => f !== "archived");

    const matched = quickNotes.filter((n) => {
      if (wantsArchived) {
        if (!n.is_archived) return false;
      } else {
        if (n.is_archived) return false;
      }

      if (categoryFilters.length > 0) {
        const matchesAny = categoryFilters.some((f) => {
          if (f === "inspections") return isInspectionNote(n);
          if (f === "handovers") return isHandoverNote(n);
          if (f === "real_estate") return Boolean(n.is_real_estate || n.agentos_property_url);
          if (f === "video") return Boolean(n.media_type?.startsWith("video"));
          if (f === "audio") return Boolean(n.media_type?.startsWith("audio"));
          if (f === "photos") return /!\[[^\]]*\]\([^)]+\)/.test(n.content || "");
          return false;
        });
        if (!matchesAny) return false;
      }

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      const titleMatch = n.title ? n.title.toLowerCase().includes(q) : false;
      const contentMatch = n.content.toLowerCase().includes(q);
      return titleMatch || contentMatch;
    });

    if (sortBy === "custom") return matched;

    return [...matched].sort((a, b) => {
      switch (sortBy) {
        case "newest":
          return getTimestamp(b.created_at) - getTimestamp(a.created_at);
        case "oldest":
          return getTimestamp(a.created_at) - getTimestamp(b.created_at);
        case "updated":
          return (
            getTimestamp(b.updated_at || b.created_at) -
            getTimestamp(a.updated_at || a.created_at)
          );
        case "title_asc":
          return (a.title || a.content || "").localeCompare(b.title || b.content || "", "pl", {
            sensitivity: "base",
          });
        case "title_desc":
          return (b.title || b.content || "").localeCompare(a.title || a.content || "", "pl", {
            sensitivity: "base",
          });
        default:
          return 0;
      }
    });
  }, [quickNotes, selectedFilters, searchQuery, sortBy]);

  // Separate pinned and unpinned notes
  const pinnedNotes = filteredNotes.filter((n) => n.is_pinned);
  const otherNotes = filteredNotes.filter((n) => !n.is_pinned);

  const listClass = "flex flex-col max-w-2xl mx-auto gap-4";

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(event.active.id as string);
  };

  const handleDragCancel = () => {
    setActiveId(null);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setActiveId(null);
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    if (sortBy !== "custom") {
      setSortBy("custom");
      try {
        localStorage.setItem(SORT_STORAGE_KEY, "custom");
      } catch {}
    }

    setNotes((prevNotes) => {
      const oldIndex = prevNotes.findIndex((n) => n.id === active.id);
      const newIndex = prevNotes.findIndex((n) => n.id === over.id);

      if (oldIndex === -1 || newIndex === -1) return prevNotes;

      const newNotes = [...prevNotes];
      const [movedNote] = newNotes.splice(oldIndex, 1);
      newNotes.splice(newIndex, 0, movedNote);

      // Re-assign order based on new array indices
      const updates = newNotes.map((n, idx) => ({ id: n.id, order: idx }));
      
      // Update state optimistically
      const updatedNotesState = newNotes.map((n, idx) => ({ ...n, order: idx }));
      
      // Send API request in background
      reorderNotes(updates).catch((err) => {
        console.error("Failed to reorder notes on server:", err);
        loadNotes(); // Revert on failure
      });

      return updatedNotesState;
    });
  };

  return (
    <main className="w-full max-w-[1400px] mx-auto p-4 sm:p-6 lg:p-8 font-body">
      {/* Keep input bar mounted at the top center */}
      <KeepInputBar onSuccess={loadNotes} />

      {/* Pasek filtrowania i sortowania nad notatkami */}
      {!loading && !error && quickNotes.length > 0 && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          {/* Rozwijana lista filtrów z multizaznaczeniem */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative" ref={filterDropdownRef}>
              <button
                type="button"
                onClick={() => setIsFilterOpen((v) => !v)}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-medium transition-colors cursor-pointer border ${
                  selectedFilters.length > 0
                    ? "bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white"
                    : "bg-ws-surface-lowest dark:bg-[#1B1D22] border-ws-outline-variant dark:border-neutral-700 text-ws-on-surface dark:text-slate-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800"
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>
                  {selectedFilters.length > 0
                    ? `Filtry (${selectedFilters.length})`
                    : `Wszystkie (${filterCounts.all})`}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-150 ${
                    isFilterOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {isFilterOpen && (
                <div className="absolute left-0 top-full mt-2 w-64 rounded-2xl bg-ws-surface-lowest dark:bg-[#1E2028] border border-ws-outline-variant dark:border-neutral-700 shadow-xl py-2 z-50 animate-in fade-in zoom-in-95 duration-100">
                  <div className="px-3.5 py-1.5 flex items-center justify-between border-b border-ws-outline-variant/50 dark:border-neutral-800 mb-1">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-ws-on-surface-variant dark:text-slate-400">
                      Wybierz kategorie
                    </span>
                    {selectedFilters.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedFilters([])}
                        className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                      >
                        Wyczyść
                      </button>
                    )}
                  </div>

                  {FILTER_OPTIONS.map((opt) => {
                    const count = filterCounts[opt.key] ?? 0;
                    const checked = selectedFilters.includes(opt.key);
                    const IconComp = opt.icon;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => toggleFilter(opt.key)}
                        className="w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left text-xs hover:bg-ws-surface-low dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                      >
                        <span className="flex items-center gap-2.5 text-ws-on-surface dark:text-slate-200">
                          <span
                            className={`w-4 h-4 rounded flex items-center justify-center border transition-colors ${
                              checked
                                ? "bg-slate-900 border-slate-900 text-white dark:bg-white dark:border-white dark:text-slate-900"
                                : "border-slate-300 dark:border-neutral-600"
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                          </span>
                          <IconComp className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                          <span className={checked ? "font-semibold" : "font-normal"}>
                            {opt.label}
                          </span>
                        </span>
                        <span className="text-[11px] tabular-nums text-ws-on-surface-variant dark:text-slate-400">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Aktywne chipy filtrów do szybkiego odklikania */}
            {selectedFilters.map((key) => {
              const opt = FILTER_OPTIONS.find((o) => o.key === key);
              if (!opt) return null;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => toggleFilter(key)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-slate-100 dark:bg-neutral-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-neutral-700 hover:bg-slate-200 dark:hover:bg-neutral-700 transition-colors cursor-pointer"
                  title="Usuń filtr"
                >
                  <span>{opt.label}</span>
                  <X className="w-3 h-3 text-slate-500" />
                </button>
              );
            })}
          </div>

          {/* Sortowanie wyświetlania + status auto-synchronizacji */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void checkNow()}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-ws-surface-lowest dark:bg-[#1B1D22] border border-ws-outline-variant dark:border-neutral-700 text-ws-on-surface-variant dark:text-slate-300 hover:bg-ws-surface-low hover:border-ws-primary/50 text-xs font-medium transition-colors cursor-pointer disabled:opacity-60"
              title="Automatyczna synchronizacja aktywna (co 12 s oraz po powrocie do karty). Kliknij, aby sprawdzić teraz."
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin text-ws-primary" : ""}`} />
              <span className="hidden sm:inline">{isSyncing ? "Sprawdzam..." : "Odśwież"}</span>
            </button>

            <label
              htmlFor="notes-sort-select"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-ws-on-surface-variant dark:text-slate-400"
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
              <span>Sortuj:</span>
            </label>
            <select
              id="notes-sort-select"
              value={sortBy}
              onChange={(e) => handleSortChange(e.target.value as SortOption)}
              className="bg-ws-surface-lowest dark:bg-[#1B1D22] border border-ws-outline-variant dark:border-neutral-700 text-ws-on-surface dark:text-slate-100 text-xs font-medium rounded-full px-3.5 py-2 outline-none focus:border-ws-primary focus:ring-1 focus:ring-ws-primary cursor-pointer"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {loading ? (
        isGridView ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 mt-6">
            {[...Array(8)].map((_, i) => (
              <NoteCardSkeleton key={i} />
            ))}
          </div>
        ) : (
          <div className={listClass + " mt-6"}>
            {[...Array(6)].map((_, i) => (
              <NoteCardSkeleton key={i} />
            ))}
          </div>
        )
      ) : error ? (
        <div className="bg-ws-error-container dark:bg-rose-950/30 border border-ws-error/25 dark:border-rose-900/50 rounded-[24px] p-6 text-center max-w-lg mx-auto mt-8">
          <p className="text-ws-on-error-container dark:text-rose-300 font-semibold mb-2">Błąd pobierania danych</p>
          <p className="text-sm text-ws-on-error-container/80 dark:text-rose-400">{error}</p>
        </div>
      ) : filteredNotes.length === 0 ? (
        <div className="bg-ws-surface-lowest dark:bg-[#1B1D22] rounded-[24px] p-12 border border-ws-outline-variant/70 dark:border-neutral-800 text-center text-ws-on-surface-variant mt-8">
          <BookOpen className="w-11 h-11 mx-auto mb-4 text-slate-400" strokeWidth={1.5} />
          <p className="font-headline text-lg font-semibold text-ws-on-surface dark:text-slate-100">
            {searchQuery || selectedFilters.length > 0
              ? "Brak notatek pasujących do wybranych filtrów."
              : "Brak notatek. Wpisz coś powyżej, aby utworzyć szybką notatkę."}
          </p>
          {selectedFilters.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedFilters([])}
              className="mt-4 px-5 py-2 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer transition-colors"
            >
              Pokaż wszystkie notatki
            </button>
          )}
        </div>
      ) : (
        <section className="space-y-8 mt-4">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={handleDragStart}
            onDragCancel={handleDragCancel}
            onDragEnd={handleDragEnd}
          >
            {/* Pinned Section */}
            {pinnedNotes.length > 0 && (
              <div className="space-y-3.5">
                <div className="flex items-center justify-between gap-4 px-0.5">
                  <h2 className="text-xs font-medium uppercase tracking-wider text-ws-on-surface-variant dark:text-slate-400">
                    Przypięte
                  </h2>
                  <span className="text-xs text-ws-on-surface-variant dark:text-slate-400 tabular-nums">
                    {pinnedNotes.length}{" "}
                    {pinnedNotes.length === 1
                      ? "dokument"
                      : pinnedNotes.length < 5
                        ? "dokumenty"
                        : "dokumentów"}
                  </span>
                </div>
                <SortableContext items={pinnedNotes.map((n) => n.id)} strategy={rectSortingStrategy}>
                  {isGridView ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-5 pt-2 items-start w-full">
                      {pinnedNotes.map((note) => (
                        <NoteCard
                          key={note.id}
                          note={note}
                          projects={projects}
                          formatNoteDate={formatNoteDate}
                          handleNoteContentChange={handleNoteContentChange}
                          onTogglePin={handleTogglePin}
                          onDelete={handleDeleteNote}
                          onUpdateTitle={handleUpdateTitle}
                          onUpdateLabel={handleUpdateLabel}
                          onUpdateProject={handleUpdateProject}
                          onUpdateProjects={handleUpdateProjects}
                          onReanalyze={handleReanalyzeNote}
                          onHandoffSuccess={loadNotes}
                          onNoteUpdated={handleNoteUpdated}
                          onClick={(id) => setSelectedNoteId(id)}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className={listClass}>
                      {pinnedNotes.map((note) => (
                        <NoteCard
                          key={note.id}
                          note={note}
                          projects={projects}
                          formatNoteDate={formatNoteDate}
                          handleNoteContentChange={handleNoteContentChange}
                          onTogglePin={handleTogglePin}
                          onDelete={handleDeleteNote}
                          onUpdateTitle={handleUpdateTitle}
                          onUpdateLabel={handleUpdateLabel}
                          onUpdateProject={handleUpdateProject}
                          onUpdateProjects={handleUpdateProjects}
                          onReanalyze={handleReanalyzeNote}
                          onHandoffSuccess={loadNotes}
                          onNoteUpdated={handleNoteUpdated}
                          onClick={(id) => setSelectedNoteId(id)}
                        />
                      ))}
                    </div>
                  )}
                </SortableContext>
              </div>
            )}

            {/* Unpinned / Other Notes Section */}
            {otherNotes.length > 0 && (
              <div className="space-y-3.5">
                {pinnedNotes.length > 0 && (
                  <div className="flex items-center justify-between gap-4 px-0.5 pt-1">
                    <h2 className="text-xs font-medium uppercase tracking-wider text-ws-on-surface-variant dark:text-slate-400">
                      Inne
                    </h2>
                    <span className="text-xs text-ws-on-surface-variant dark:text-slate-400 tabular-nums">
                      {otherNotes.length}{" "}
                      {otherNotes.length === 1
                        ? "notatka"
                        : otherNotes.length < 5
                          ? "notatki"
                          : "notatek"}
                    </span>
                  </div>
                )}
                <SortableContext items={otherNotes.map((n) => n.id)} strategy={rectSortingStrategy}>
                  {isGridView ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-5 pt-2 items-start w-full">
                      {otherNotes.map((note) => (
                        <NoteCard
                          key={note.id}
                          note={note}
                          projects={projects}
                          formatNoteDate={formatNoteDate}
                          handleNoteContentChange={handleNoteContentChange}
                          onTogglePin={handleTogglePin}
                          onDelete={handleDeleteNote}
                          onUpdateTitle={handleUpdateTitle}
                          onUpdateLabel={handleUpdateLabel}
                          onUpdateProject={handleUpdateProject}
                          onUpdateProjects={handleUpdateProjects}
                          onReanalyze={handleReanalyzeNote}
                          onHandoffSuccess={loadNotes}
                          onNoteUpdated={handleNoteUpdated}
                          onClick={(id) => setSelectedNoteId(id)}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className={listClass}>
                      {otherNotes.map((note) => (
                        <NoteCard
                          key={note.id}
                          note={note}
                          projects={projects}
                          formatNoteDate={formatNoteDate}
                          handleNoteContentChange={handleNoteContentChange}
                          onTogglePin={handleTogglePin}
                          onDelete={handleDeleteNote}
                          onUpdateTitle={handleUpdateTitle}
                          onUpdateLabel={handleUpdateLabel}
                          onUpdateProject={handleUpdateProject}
                          onUpdateProjects={handleUpdateProjects}
                          onReanalyze={handleReanalyzeNote}
                          onHandoffSuccess={loadNotes}
                          onNoteUpdated={handleNoteUpdated}
                          onClick={(id) => setSelectedNoteId(id)}
                        />
                      ))}
                    </div>
                  )}
                </SortableContext>
              </div>
            )}

            <DragOverlay adjustScale={true}>
              {activeId ? (
                (() => {
                  const activeNote = allNotes.find((n) => n.id === activeId);
                  if (!activeNote) return null;
                  return (
                    <div className="w-[320px] md:w-[360px] opacity-90 rotate-1 scale-105 pointer-events-none shadow-2xl">
                      <NoteCard
                        note={activeNote}
                        projects={projects}
                        formatNoteDate={formatNoteDate}
                        handleNoteContentChange={handleNoteContentChange}
                      />
                    </div>
                  );
                })()
              ) : null}
            </DragOverlay>
          </DndContext>
        </section>
      )}

      {/* Subtelne powiadomienie o akcjach i synchronizacji w prawym dolnym rogu */}
      {syncNotice && (
        <div className="fixed bottom-5 right-5 z-[65] max-w-sm rounded-2xl bg-[#191C23] text-white shadow-2xl border border-white/10 px-4 py-3 flex items-center gap-3 animate-in fade-in slide-in-from-bottom-2 duration-200">
          <Sparkles className="w-4 h-4 text-[#8AB4F8] shrink-0" />
          <span className="text-xs font-medium leading-snug flex-1">
            {syncNotice.message}
          </span>
          {syncNotice.action && (
            <button
              type="button"
              onClick={syncNotice.action.onClick}
              className="px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-semibold shrink-0 cursor-pointer transition-colors"
            >
              {syncNotice.action.label}
            </button>
          )}
          {syncNotice.noteId && !selectedNote && (
            <button
              type="button"
              onClick={() => {
                setSelectedNoteId(syncNotice.noteId!);
                setSyncNotice(null);
              }}
              className="px-2.5 py-1 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-xs font-semibold shrink-0 cursor-pointer transition-colors"
            >
              Otwórz
            </button>
          )}
          <button
            type="button"
            onClick={() => setSyncNotice(null)}
            className="p-1 rounded-full text-neutral-400 hover:text-white cursor-pointer shrink-0"
            aria-label="Zamknij powiadomienie"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Loading overlay when refreshing directly on a note URL */}
      {selectedNoteId && (!hasFetchedFresh || loading) && !selectedNote && (
        <div className="fixed inset-0 z-50 bg-ws-surface-lowest dark:bg-[#121316] flex flex-col items-center justify-center gap-3">
          <div className="animate-spin rounded-full h-8 w-8 border-2 border-ws-outline-variant border-t-ws-primary dark:border-neutral-700 dark:border-t-blue-400" />
          <p className="text-sm font-medium text-ws-on-surface-variant dark:text-neutral-400">
            Wczytywanie notatki...
          </p>
        </div>
      )}

      {/* Note Modal */}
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
            projects={projects}
            onClose={() => setSelectedNoteId(null)}
            formatNoteDate={formatNoteDate}
            handleNoteContentChange={handleNoteContentChange}
            onTogglePin={handleTogglePin}
            onDelete={handleDeleteNote}
            onUpdateTitle={handleUpdateTitle}
            onUpdateLabel={handleUpdateLabel}
            onUpdateProject={handleUpdateProject}
            onUpdateProjects={handleUpdateProjects}
            onReanalyze={handleReanalyzeNote}
            onNoteUpdated={handleNoteUpdated}
            onCompleteDelegation={handleCompleteDelegation}
            onDelegationViewed={handleDelegationViewed}
          />
        </Suspense>
      )}
    </main>
  );
};
