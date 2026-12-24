import React, { Suspense, lazy, useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, FolderKanban, Layers, AlertCircle, CalendarDays, Sparkles, X } from "lucide-react";
import { fetchProjectDetails, fetchProjects, updateNote, deleteNote, restoreNote, reanalyzeNote } from "../services/api";
import type { Project, Note } from "../services/api";
import { KeepInputBar } from "../components/KeepInputBar";
import { NoteCard } from "../components/NoteCard";
import { ProjectTimelineDrawer } from "../components/ProjectTimelineDrawer";
import Masonry from "react-masonry-css";
import { buildNotesFingerprint, useAutoSync } from "../hooks/useAutoSync";
import { useAuth } from "../context/AuthContext";
import { readNotesCache, readProjectsCache, writeProjectsCache } from "../utils/notesCache";

const NoteModal = lazy(() =>
  import("../components/NoteModal").then((m) => ({ default: m.NoteModal }))
);

const breakpointColumnsObj = {
  default: 6,
  1536: 5, // 2xl
  1280: 4, // xl
  1024: 3, // lg
  768: 2,  // md
  640: 1   // sm
};

export const ProjectDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialProjects = useMemo(() => readProjectsCache(user?.uid) ?? [], [user?.uid]);
  const initialProject = useMemo(
    () => (id ? initialProjects.find((p) => p.id === id) ?? null : null),
    [id, initialProjects]
  );
  const initialProjectNotes = useMemo(() => {
    if (!id) return null;
    const cached = readNotesCache(user?.uid);
    if (!cached) return null;
    return cached.filter(
      (n) => n.project_id === id || (Array.isArray(n.project_ids) && n.project_ids.includes(id))
    );
  }, [id, user?.uid]);

  const [project, setProject] = useState<Project | null>(() => initialProject);
  const [allProjects, setAllProjects] = useState<Project[]>(() => initialProjects);
  const [notes, setNotes] = useState<Note[]>(() => initialProjectNotes ?? []);
  const [loading, setLoading] = useState<boolean>(() => !initialProject);
  const [hasFetchedFresh, setHasFetchedFresh] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isTimelineOpen, setIsTimelineOpen] = useState(false);

  // Selected note for detail modal (persisted in URL ?note=<id> across page refresh)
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
  const [syncNotice, setSyncNotice] = useState<{
    message: string;
    noteId?: string;
    action?: { label: string; onClick: () => void };
  } | null>(null);
  const notesRef = useRef<Note[]>([]);
  const syncToastTimerRef = useRef<number | null>(null);

  const showSyncToast = useCallback(
    (
      message: string,
      noteId?: string,
      action?: { label: string; onClick: () => void },
      durationMs = 6000
    ) => {
      setSyncNotice({ message, noteId, action });
      if (syncToastTimerRef.current) window.clearTimeout(syncToastTimerRef.current);
      if (durationMs > 0) {
        syncToastTimerRef.current = window.setTimeout(() => setSyncNotice(null), durationMs);
      }
    },
    []
  );
  const mutationVersionRef = useRef(0);
  const pendingDeletesRef = useRef<Set<string>>(new Set());
  const recentlyDeletedRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  const filterOutDeletedNotes = useCallback((list: Note[]) => {
    const now = Date.now();
    recentlyDeletedRef.current.forEach((ts, nid) => {
      if (now - ts > 15000) {
        recentlyDeletedRef.current.delete(nid);
      }
    });
    if (pendingDeletesRef.current.size === 0 && recentlyDeletedRef.current.size === 0) {
      return list;
    }
    return list.filter(
      (n) => !pendingDeletesRef.current.has(n.id) && !recentlyDeletedRef.current.has(n.id)
    );
  }, []);

  useEffect(() => {
    return () => {
      if (syncToastTimerRef.current) window.clearTimeout(syncToastTimerRef.current);
    };
  }, []);

  const loadProjectData = async () => {
    if (!id) return;
    try {
      if (!project) setLoading(true);
      setError(null);
      fetchProjects()
        .then((projs) => {
          setAllProjects(projs);
          writeProjectsCache(user?.uid, projs);
        })
        .catch(console.error);
      const data = await fetchProjectDetails(id);
      setProject(data);
      setNotes(data.notes || []);
      setHasFetchedFresh(true);
    } catch (err: any) {
      if (!project) setError(err.message || "Błąd pobierania danych projektu.");
      setHasFetchedFresh(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProjectData();
  }, [id]);

  const hasPendingProcessing = useMemo(
    () => notes.some((n) => n.processing_status === "pending"),
    [notes]
  );

  const checkProjectUpdates = useCallback(async () => {
    if (!id || pendingDeletesRef.current.size > 0) return false;
    const versionAtStart = mutationVersionRef.current;
    const data = await fetchProjectDetails(id);
    if (mutationVersionRef.current !== versionAtStart || pendingDeletesRef.current.size > 0) {
      return false;
    }
    const latestNotes = filterOutDeletedNotes(data.notes || []);
    const prevNotes = notesRef.current;
    if (buildNotesFingerprint(prevNotes) === buildNotesFingerprint(latestNotes)) {
      return false;
    }

    const prevIds = new Set(prevNotes.map((n) => n.id));
    const added = latestNotes.filter((n) => !prevIds.has(n.id));

    setProject(data);
    setNotes(latestNotes);
    fetchProjects().then(setAllProjects).catch(() => {});

    const message =
      added.length === 1
        ? `Nowy materiał w projekcie: „${added[0].title || "Nagranie"}”`
        : added.length > 1
          ? `Zsynchronizowano ${added.length} nowe materiały w projekcie`
          : "Zaktualizowano notatki w projekcie";
    setSyncNotice({ message, noteId: added[0]?.id });
    if (syncToastTimerRef.current) window.clearTimeout(syncToastTimerRef.current);
    syncToastTimerRef.current = window.setTimeout(() => setSyncNotice(null), 6000);
    return true;
  }, [id, filterOutDeletedNotes]);

  const { pauseFor: pauseAutoSync } = useAutoSync({
    enabled: Boolean(id) && !loading,
    intervalMs: hasPendingProcessing ? 4000 : 12000,
    onCheck: checkProjectUpdates,
  });

  const handleReanalyzeNote = async (noteId: string) => {
    setNotes((prevNotes) =>
      prevNotes.map((n) => (n.id === noteId ? { ...n, processing_status: "pending" } : n))
    );
    try {
      await reanalyzeNote(noteId);
      setTimeout(() => loadProjectData(), 2500);
    } catch (e) {
      console.error("Failed to reanalyze note:", e);
      loadProjectData();
    }
  };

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

  const handleNoteContentChange = async (noteId: string, newContent: string) => {
    try {
      await updateNote(noteId, { content: newContent });
      setNotes((prev) =>
        prev.map((n) => (n.id === noteId ? { ...n, content: newContent } : n))
      );
    } catch (e) {
      console.error("Failed to update note content:", e);
      loadProjectData();
    }
  };

  const handleTogglePin = async (noteId: string, currentPinStatus: boolean) => {
    try {
      await updateNote(noteId, { is_pinned: !currentPinStatus });
      setNotes((prev) =>
        prev.map((n) => (n.id === noteId ? { ...n, is_pinned: !currentPinStatus } : n))
      );
    } catch (e) {
      console.error("Failed to toggle pin:", e);
      loadProjectData();
    }
  };

  const handleRestoreFromToast = useCallback(
    async (noteToRestore: Note) => {
      mutationVersionRef.current += 1;
      pauseAutoSync(5000);
      recentlyDeletedRef.current.delete(noteToRestore.id);
      pendingDeletesRef.current.delete(noteToRestore.id);
      setSyncNotice(null);

      setNotes((prev) => {
        if (prev.some((n) => n.id === noteToRestore.id)) return prev;
        const next = [noteToRestore, ...prev];
        notesRef.current = next;
        return next;
      });
      showSyncToast("Przywracanie notatki z kosza…", undefined, undefined, 0);

      try {
        await restoreNote(noteToRestore.id);
        showSyncToast("Przywrócono notatkę z kosza", noteToRestore.id, undefined, 4500);
      } catch (e) {
        console.error("Failed to restore note:", e);
        loadProjectData();
        showSyncToast("Nie udało się przywrócić notatki");
      }
    },
    [pauseAutoSync, showSyncToast]
  );

  const handleDeleteNote = async (noteId: string) => {
    pauseAutoSync(6000);
    if (!window.confirm("Czy na pewno chcesz usunąć tę notatkę?")) return;

    const deletedNote = notesRef.current.find((n) => n.id === noteId);
    const label = deletedNote?.title?.trim();

    mutationVersionRef.current += 1;
    pendingDeletesRef.current.add(noteId);
    recentlyDeletedRef.current.set(noteId, Date.now());
    pauseAutoSync(6000);

    setNotes((prev) => {
      const next = prev.filter((n) => n.id !== noteId);
      notesRef.current = next;
      return next;
    });
    if (selectedNoteId === noteId) setSelectedNoteId(null);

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
      loadProjectData();
      showSyncToast("Nie udało się usunąć notatki — przywrócono na listę");
    } finally {
      pendingDeletesRef.current.delete(noteId);
    }
  };

  const handleUpdateTitle = async (noteId: string, newTitle: string) => {
    try {
      await updateNote(noteId, { title: newTitle });
      setNotes((prev) =>
        prev.map((n) => (n.id === noteId ? { ...n, title: newTitle } : n))
      );
    } catch (e) {
      console.error("Failed to update title:", e);
      loadProjectData();
    }
  };

  const handleUpdateLabel = async (noteId: string, newLabel: string) => {
    try {
      await updateNote(noteId, { note_type: newLabel });
      setNotes((prev) =>
        prev.map((n) => (n.id === noteId ? { ...n, note_type: newLabel } : n))
      );
    } catch (e) {
      console.error("Failed to update label:", e);
      loadProjectData();
    }
  };

  const handleUpdateProject = async (noteId: string, projectId: string | null) => {
    setNotes((prev) => prev.filter((n) => n.id !== noteId || projectId === id));
    try {
      await updateNote(noteId, { project_id: projectId });
      await loadProjectData();
    } catch (e) {
      console.error("Failed to update project:", e);
      loadProjectData();
    }
  };

  const handleUpdateProjects = async (noteId: string, projectIds: string[]) => {
    setNotes((prev) => prev.filter((n) => n.id !== noteId || (id && projectIds.includes(id))));
    try {
      await updateNote(noteId, { project_ids: projectIds, project_id: projectIds[0] || null });
      await loadProjectData();
    } catch (e) {
      console.error("Failed to update projects:", e);
      loadProjectData();
    }
  };

  const selectedNote = notes.find((n) => n.id === selectedNoteId);

  useEffect(() => {
    if (hasFetchedFresh && !loading && selectedNoteId && !notes.some((n) => n.id === selectedNoteId)) {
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
  }, [hasFetchedFresh, loading, selectedNoteId, notes, setSearchParams]);
  const pinnedNotes = notes.filter((n) => n.is_pinned);
  const unpinnedNotes = notes.filter((n) => !n.is_pinned);

  const displayProjects = allProjects.length > 0 ? allProjects : (project ? [project] : []);

  return (
    <main className="w-full max-w-[1800px] mx-auto p-4 sm:p-6 md:p-8 space-y-6">
      {/* Back & Header */}
      <div className="space-y-4">
        <button
          onClick={() => navigate("/projects")}
          className="inline-flex items-center space-x-2 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Powrót do projektów</span>
        </button>

        {loading ? (
          <div className="h-20 bg-white dark:bg-[#202124] rounded-2xl p-4 border border-slate-200 dark:border-slate-800 animate-pulse"></div>
        ) : error || !project ? (
          <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-100 dark:border-rose-900/50 rounded-2xl p-6 text-center max-w-lg mx-auto">
            <AlertCircle className="w-8 h-8 text-rose-500 mx-auto mb-2" />
            <p className="text-rose-700 dark:text-rose-300 font-semibold mb-1">Błąd ładownia projektu</p>
            <p className="text-xs text-rose-500 dark:text-rose-400">{error || "Projekt nie istnieje"}</p>
          </div>
        ) : (
          <div 
            style={{ borderLeftColor: project.color || "#3b82f6" }}
            className="bg-white dark:bg-[#202124] rounded-2xl border border-slate-200/80 dark:border-slate-800 border-l-4 p-5 sm:p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div>
              <div className="flex items-center space-x-2.5 mb-1.5">
                <FolderKanban className="w-6 h-6" style={{ color: project.color || "#3b82f6" }} />
                <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">{project.name}</h1>
              </div>
              {project.description && (
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-3xl">
                  {project.description}
                </p>
              )}
            </div>

            <div className="flex items-center space-x-3 self-start sm:self-auto flex-wrap gap-y-2">
              <button
                type="button"
                onClick={() => setIsTimelineOpen(true)}
                className="inline-flex items-center space-x-1.5 text-xs font-semibold text-[#143109] dark:text-[#AAAE7F] bg-[#D0D6B3]/40 hover:bg-[#D0D6B3]/70 border border-[#AAAE7F]/40 px-3.5 py-1.5 rounded-xl transition-all cursor-pointer active:scale-95 shadow-sm"
                title="Otwórz oś czasu wydarzeń projektu"
              >
                <CalendarDays className="w-4 h-4 text-[#143109] dark:text-[#AAAE7F]" />
                <span>Oś czasu</span>
              </button>

              <div className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-[#EFEFEF] dark:bg-slate-800 px-3 py-1.5 rounded-xl">
                <Layers className="w-4 h-4 text-slate-500" />
                <span>{notes.length} notatek</span>
              </div>
              <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-[#D0D6B3] text-[#143109] border border-[#AAAE7F]/40">
                Aktywny
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Input Bar pre-configured for this project */}
      {project && (
        <KeepInputBar onSuccess={loadProjectData} projectId={project.id} />
      )}

      {/* Notes Grid */}
      {!loading && project && (
        notes.length === 0 ? (
          <div className="bg-white dark:bg-[#202124] rounded-3xl p-12 border border-slate-200/80 dark:border-slate-800 text-center text-slate-400 dark:text-slate-500 shadow-sm max-w-lg mx-auto my-8">
            <p className="text-base font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Brak notatek w tym projekcie
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Wpisz wiadomość lub utwórz nagranie w powyższym formularzu, aby dodać pierwszą notatkę do projektu.
            </p>
          </div>
        ) : (
          <section className="space-y-6 mt-6">
            {/* Pinned Notes */}
            {pinnedNotes.length > 0 && (
              <div className="space-y-3">
                <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-1">
                  PRZYPIĘTE
                </h3>
                <Masonry
                  breakpointCols={breakpointColumnsObj}
                  className="flex w-auto -ml-4 pt-2"
                  columnClassName="pl-4 bg-clip-padding space-y-5"
                >
                  {pinnedNotes.map((note) => (
                    <NoteCard
                      key={note.id}
                      note={note}
                      projects={displayProjects}
                      formatNoteDate={formatNoteDate}
                      handleNoteContentChange={handleNoteContentChange}
                      onTogglePin={handleTogglePin}
                      onDelete={handleDeleteNote}
                      onUpdateTitle={handleUpdateTitle}
                      onUpdateLabel={handleUpdateLabel}
                      onUpdateProject={handleUpdateProject}
                      onUpdateProjects={handleUpdateProjects}
                      onReanalyze={handleReanalyzeNote}
                      onHandoffSuccess={loadProjectData}
                      onNoteUpdated={(updated) =>
                        setNotes((prev) =>
                          prev.map((n) => (n.id === updated.id ? { ...n, ...updated } : n))
                        )
                      }
                      onClick={(id) => setSelectedNoteId(id)}
                    />
                  ))}
                </Masonry>
              </div>
            )}

            {/* Unpinned Notes */}
            {unpinnedNotes.length > 0 && (
              <div className="space-y-3">
                {pinnedNotes.length > 0 && (
                  <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-1 pt-2">
                    INNE NOTATKI PROJEKTOWE
                  </h3>
                )}
                <Masonry
                  breakpointCols={breakpointColumnsObj}
                  className="flex w-auto -ml-4 pt-2"
                  columnClassName="pl-4 bg-clip-padding space-y-5"
                >
                  {unpinnedNotes.map((note) => (
                    <NoteCard
                      key={note.id}
                      note={note}
                      projects={displayProjects}
                      formatNoteDate={formatNoteDate}
                      handleNoteContentChange={handleNoteContentChange}
                      onTogglePin={handleTogglePin}
                      onDelete={handleDeleteNote}
                      onUpdateTitle={handleUpdateTitle}
                      onUpdateLabel={handleUpdateLabel}
                      onUpdateProject={handleUpdateProject}
                      onUpdateProjects={handleUpdateProjects}
                      onReanalyze={handleReanalyzeNote}
                      onHandoffSuccess={loadProjectData}
                      onNoteUpdated={(updated) =>
                        setNotes((prev) =>
                          prev.map((n) => (n.id === updated.id ? { ...n, ...updated } : n))
                        )
                      }
                      onClick={(id) => setSelectedNoteId(id)}
                    />
                  ))}
                </Masonry>
              </div>
            )}
          </section>
        )
      )}

      {syncNotice && (
        <div className="fixed bottom-5 right-5 z-[65] max-w-sm rounded-2xl bg-[#191C23] text-white shadow-2xl border border-white/10 px-4 py-3 flex items-center gap-3 animate-in fade-in slide-in-from-bottom-2 duration-200">
          <Sparkles className="w-4 h-4 text-[#8AB4F8] shrink-0" />
          <span className="text-xs font-medium leading-snug flex-1">{syncNotice.message}</span>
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

      {/* Note Detail Modal */}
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
            projects={displayProjects}
            onClose={() => setSelectedNoteId(null)}
            formatNoteDate={formatNoteDate}
            handleNoteContentChange={handleNoteContentChange}
            onTogglePin={handleTogglePin}
            onDelete={(id) => {
              handleDeleteNote(id);
              setSelectedNoteId(null);
            }}
            onUpdateTitle={handleUpdateTitle}
            onUpdateLabel={handleUpdateLabel}
            onUpdateProject={handleUpdateProject}
            onUpdateProjects={handleUpdateProjects}
            onReanalyze={handleReanalyzeNote}
            onNoteUpdated={(updated) => {
              mutationVersionRef.current += 1;
              pauseAutoSync(5000);
              setNotes((prev) => {
                const next = prev.map((n) => (n.id === updated.id ? { ...n, ...updated } : n));
                notesRef.current = next;
                return next;
              });
            }}
          />
        </Suspense>
      )}

      {/* Project Timeline Drawer */}
      {project && (
        <ProjectTimelineDrawer
          isOpen={isTimelineOpen}
          onClose={() => setIsTimelineOpen(false)}
          project={project}
          notes={notes}
          onSelectNote={(noteId) => setSelectedNoteId(noteId)}
        />
      )}
    </main>
  );
};
