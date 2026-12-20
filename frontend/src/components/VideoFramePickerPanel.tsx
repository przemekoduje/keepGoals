import React, { useEffect, useRef, useState } from "react";
import {
  Film,
  Sparkles,
  Check,
  CheckCircle2,
  Loader2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Trash2,
  Plus,
  AlertCircle,
  Maximize2,
  Camera,
  Image as ImageIcon,
  Search,
  RefreshCw,
} from "lucide-react";
import {
  suggestProtocolPhotoTopics,
  matchProtocolPhotoTopics,
  type ProtocolPhotoTopic,
  type FrameCandidatePayload,
  type PhotoTopicMatchItem,
  type InspectionProtocolType,
  type ProtocolPhotoAttachment,
} from "../services/api";

export interface NoteVideoSource {
  url: string;
  name: string;
}

export interface NotePhotoSource {
  url: string;
  label: string;
}

export interface ApprovedFramePayload {
  file: File;
  caption: string;
  section: string;
  topicId: string;
}

interface CandidateFrame {
  id: string;
  sourceType: "video" | "photo";
  videoUrl?: string;
  imageUrl?: string;
  sourceName: string;
  timeSec?: number;
  thumbnailUrl: string;
}

interface VideoFramePickerPanelProps {
  noteId: string;
  protocolContent?: string;
  protocolType?: InspectionProtocolType;
  hasActiveProtocol?: boolean;
  existingAttachments?: ProtocolPhotoAttachment[];
  videos: NoteVideoSource[];
  existingPhotos?: NotePhotoSource[];
  onApproveFrame: (payload: ApprovedFramePayload) => Promise<void>;
  onPreviewImage?: (src: string, alt?: string) => void;
}

function formatTimestamp(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00.00";
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  const wholeSecs = Math.floor(rem);
  const hundredths = Math.floor((rem - wholeSecs) * 100);
  return `${String(mins).padStart(2, "0")}:${String(wholeSecs).padStart(2, "0")}.${String(hundredths).padStart(2, "0")}`;
}

function sanitizeFilename(text: string): string {
  const plMap: Record<string, string> = {
    ą: "a", ć: "c", ę: "e", ł: "l", ń: "n", ó: "o", ś: "s", ź: "z", ż: "z",
    Ą: "A", Ć: "C", Ę: "E", Ł: "L", Ń: "N", Ó: "O", Ś: "S", Ź: "Z", Ż: "Z",
  };
  const replaced = text.replace(/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g, (ch) => plMap[ch] || ch);
  return (
    replaced
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 65) || "zalacznik_protokol"
  );
}

function seekVideoElement(video: HTMLVideoElement, targetTime: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const clamped = Math.max(
      0,
      Math.min(
        targetTime,
        Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.05) : targetTime
      )
    );
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Nie udało się przejść do wybranej klatki wideo."));
    };
    const cleanup = () => {
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
    };
    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    try {
      video.currentTime = clamped;
    } catch (err) {
      cleanup();
      reject(err);
    }
  });
}

function captureDataUrlFromVideo(
  video: HTMLVideoElement,
  maxWidth = 360,
  quality = 0.72
): string {
  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  const scale = vw > maxWidth ? maxWidth / vw : 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(vw * scale));
  canvas.height = Math.max(1, Math.round(vh * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Brak kontekstu 2D Canvas.");
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}

function captureFullResBlobFromVideo(
  video: HTMLVideoElement,
  quality = 0.92
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    const canvas = document.createElement("canvas");
    canvas.width = vw;
    canvas.height = vh;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      reject(new Error("Brak kontekstu 2D Canvas."));
      return;
    }
    try {
      ctx.drawImage(video, 0, 0, vw, vh);
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error("Nie udało się zapisać klatki jako JPEG."));
        },
        "image/jpeg",
        quality
      );
    } catch (err) {
      reject(err);
    }
  });
}

interface PersistedVideoPickerState {
  topics: ProtocolPhotoTopic[];
  candidates: CandidateFrame[];
  topicMatches: Record<string, PhotoTopicMatchItem[]>;
  hasSearchedFrames: boolean;
  activeTopicId: string | null;
  activeCandidateId: string | null;
  approvedTopics: Record<string, { caption: string; thumb: string }>;
  updatedAt: number;
}

const IDB_NAME = "keepgoals_video_picker_v1";
const IDB_STORE = "picker_states";

function openPickerDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadPickerState(noteId: string): Promise<PersistedVideoPickerState | null> {
  try {
    const db = await openPickerDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(noteId);
      req.onsuccess = () => resolve((req.result as PersistedVideoPickerState) || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function savePickerState(noteId: string, state: PersistedVideoPickerState): Promise<void> {
  try {
    const db = await openPickerDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(state, noteId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore storage errors
  }
}

const PRIORITY_BADGE: Record<string, { label: string; cls: string }> = {
  high: {
    label: "Pilne",
    cls: "bg-ws-error-container dark:bg-rose-950/60 text-ws-on-error-container dark:text-rose-300",
  },
  medium: {
    label: "Ważne",
    cls: "bg-ws-warning-container dark:bg-amber-950/60 text-ws-on-warning-container dark:text-amber-300",
  },
  low: {
    label: "Poglądowe",
    cls: "bg-neutral-200/80 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300",
  },
};

export const VideoFramePickerPanel: React.FC<VideoFramePickerPanelProps> = ({
  noteId,
  protocolContent,
  protocolType,
  hasActiveProtocol = false,
  existingAttachments = [],
  videos,
  existingPhotos = [],
  onApproveFrame,
  onPreviewImage,
}) => {
  // Krok 1: Lista tematów zdjęć proponowanych przez AI na podstawie protokołu
  const [topics, setTopics] = useState<ProtocolPhotoTopic[]>([]);
  const [isSuggestingTopics, setIsSuggestingTopics] = useState(false);
  const [newTopicTitle, setNewTopicTitle] = useState("");
  const [showAddTopic, setShowAddTopic] = useState(false);

  // Krok 2: Pula kandydatów ze wszystkich wideo i zdjęć + dopasowania AI per temat
  const [candidates, setCandidates] = useState<CandidateFrame[]>([]);
  const [topicMatches, setTopicMatches] = useState<Record<string, PhotoTopicMatchItem[]>>({});
  const [isMatchingFrames, setIsMatchingFrames] = useState(false);
  const [matchStatusText, setMatchStatusText] = useState<string | null>(null);
  const [hasSearchedFrames, setHasSearchedFrames] = useState(false);

  // Krok 3: Aktywny temat + aktywny kandydat w edytorze przesuwania klatek + zatwierdzone tematy
  const [activeTopicId, setActiveTopicId] = useState<string | null>(null);
  const [activeCandidateId, setActiveCandidateId] = useState<string | null>(null);
  const [showAllCandidatesPool, setShowAllCandidatesPool] = useState(false);
  const [approvedTopics, setApprovedTopics] = useState<Record<string, { caption: string; thumb: string }>>({});
  const [isApproving, setIsApproving] = useState(false);

  const [editorDuration, setEditorDuration] = useState(0);
  const [editorTime, setEditorTime] = useState(0);
  const [isSeekingEditor, setIsSeekingEditor] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const editorVideoRef = useRef<HTMLVideoElement | null>(null);
  const seekTokenRef = useRef(0);
  const hydratedNoteIdRef = useRef<string | null>(null);

  // Przywróć zapisany stan wyszukiwania klatek dla tej notatki po przeładowaniu / ponownym otwarciu
  useEffect(() => {
    let cancelled = false;
    hydratedNoteIdRef.current = null;

    loadPickerState(noteId).then((saved) => {
      if (cancelled) return;
      if (saved) {
        setTopics(Array.isArray(saved.topics) ? saved.topics : []);
        setCandidates(Array.isArray(saved.candidates) ? saved.candidates : []);
        setTopicMatches(saved.topicMatches || {});
        setHasSearchedFrames(Boolean(saved.hasSearchedFrames));
        setActiveTopicId(saved.activeTopicId || null);
        setActiveCandidateId(saved.activeCandidateId || null);
        setApprovedTopics(saved.approvedTopics || {});
      } else {
        setTopics([]);
        setCandidates([]);
        setTopicMatches({});
        setHasSearchedFrames(false);
        setActiveTopicId(null);
        setActiveCandidateId(null);
        setApprovedTopics({});
      }
      hydratedNoteIdRef.current = noteId;
    });

    return () => {
      cancelled = true;
    };
  }, [noteId]);

  // Automatyczny zapis stanu do IndexedDB przy każdej zmianie (tematy, dopasowania, przesunięte klatki, zatwierdzenia)
  useEffect(() => {
    if (hydratedNoteIdRef.current !== noteId) return;
    const timer = window.setTimeout(() => {
      savePickerState(noteId, {
        topics,
        candidates,
        topicMatches,
        hasSearchedFrames,
        activeTopicId,
        activeCandidateId,
        approvedTopics,
        updatedAt: Date.now(),
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    noteId,
    topics,
    candidates,
    topicMatches,
    hasSearchedFrames,
    activeTopicId,
    activeCandidateId,
    approvedTopics,
  ]);

  const activeTopic = topics.find((t) => t.id === activeTopicId) || null;
  const activeCandidate = candidates.find((c) => c.id === activeCandidateId) || null;

  // Synchronizuj edytor wideo po wyborze kandydata
  useEffect(() => {
    const vid = editorVideoRef.current;
    if (!vid || !activeCandidate || activeCandidate.sourceType !== "video") return;
    const t = activeCandidate.timeSec ?? 0;
    setEditorTime(t);
    const sync = async () => {
      if (vid.readyState < 1) return;
      try {
        setIsSeekingEditor(true);
        await seekVideoElement(vid, t);
      } catch {
        // ignore rapid switch
      } finally {
        setIsSeekingEditor(false);
      }
    };
    sync();
  }, [activeCandidateId, activeCandidate?.videoUrl]);

  if (videos.length === 0 && existingPhotos.length === 0) return null;

  // ── KROK 1: Zaproponuj tematy zdjęć na podstawie protokołu ──────────────────
  const handleSuggestTopics = async () => {
    setIsSuggestingTopics(true);
    setError(null);
    try {
      const res = await suggestProtocolPhotoTopics(noteId, {
        protocol_content: protocolContent || "",
        document_type: protocolType || "annual_building_inspection",
        max_topics: 10,
      });
      setTopics(res.topics || []);
      setCandidates([]);
      setHasSearchedFrames(false);
      setTopicMatches({});
      setApprovedTopics({});
      setActiveTopicId(res.topics?.[0]?.id || null);
      setActiveCandidateId(null);
    } catch (err: any) {
      setError(err?.message || "Nie udało się zaproponować tematów zdjęć.");
    } finally {
      setIsSuggestingTopics(false);
    }
  };

  const handleDeleteTopic = (id: string) => {
    setTopics((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (activeTopicId === id) {
        setActiveTopicId(next[0]?.id || null);
      }
      return next;
    });
  };

  const handleAddCustomTopic = () => {
    const trimmed = newTopicTitle.trim();
    if (!trimmed) return;
    const newItem: ProtocolPhotoTopic = {
      id: `custom_${Date.now()}`,
      title: trimmed,
      section: "Własny temat",
      auto_caption: trimmed,
      reason: "Dodane ręcznie przez inspektora",
      priority: "medium",
    };
    setTopics((prev) => [...prev, newItem]);
    setNewTopicTitle("");
    setShowAddTopic(false);
    if (!activeTopicId) setActiveTopicId(newItem.id);
  };

  const handleUpdateTopicCaption = (topicId: string, caption: string) => {
    setTopics((prev) =>
      prev.map((t) => (t.id === topicId ? { ...t, auto_caption: caption } : t))
    );
  };

  // ── KROK 2: Wytnij klatki ze WSZYSTKICH wideo + dodaj zdjęcia i dopasuj AI ──
  const handleMatchFramesAcrossAllMedia = async () => {
    if (topics.length === 0) {
      setError("Najpierw wygeneruj lub dodaj przynajmniej jeden temat zdjęcia.");
      return;
    }

    setIsMatchingFrames(true);
    setError(null);
    setMatchStatusText("Przygotowywanie materiałów wideo i zdjęć...");

    try {
      const extracted: CandidateFrame[] = [];

      // 1) Wycinki klatek ze wszystkich dostępnych wideo (po 3–5 klatek na film, max ~20 łącznie)
      const framesPerVideo =
        videos.length <= 2 ? 6 : videos.length <= 4 ? 4 : 3;

      for (let vIdx = 0; vIdx < videos.length; vIdx += 1) {
        const videoSrc = videos[vIdx];
        setMatchStatusText(
          `Analiza wideo ${vIdx + 1} z ${videos.length}: ${videoSrc.name}...`
        );

        const hiddenVideo = document.createElement("video");
        hiddenVideo.crossOrigin = "anonymous";
        hiddenVideo.muted = true;
        hiddenVideo.playsInline = true;
        hiddenVideo.preload = "auto";
        hiddenVideo.src = videoSrc.url;

        try {
          await new Promise<void>((resolve, reject) => {
            const onLoaded = () => {
              cleanup();
              resolve();
            };
            const onErr = () => {
              cleanup();
              reject(new Error(`Błąd wczytywania ${videoSrc.name}`));
            };
            const cleanup = () => {
              hiddenVideo.removeEventListener("loadedmetadata", onLoaded);
              hiddenVideo.removeEventListener("error", onErr);
            };
            hiddenVideo.addEventListener("loadedmetadata", onLoaded, { once: true });
            hiddenVideo.addEventListener("error", onErr, { once: true });
            hiddenVideo.load();
          });

          const dur = hiddenVideo.duration;
          if (Number.isFinite(dur) && dur > 0) {
            const startSec = dur > 4 ? dur * 0.05 : 0.1;
            const endSec = dur > 4 ? dur * 0.95 : Math.max(0.1, dur - 0.1);
            const step =
              framesPerVideo > 1 ? (endSec - startSec) / (framesPerVideo - 1) : 0;

            for (let i = 0; i < framesPerVideo; i += 1) {
              const t = Number((startSec + i * step).toFixed(2));
              await seekVideoElement(hiddenVideo, t);
              const thumb = captureDataUrlFromVideo(hiddenVideo, 360, 0.7);
              extracted.push({
                id: `vid_${vIdx}_${i}`,
                sourceType: "video",
                videoUrl: videoSrc.url,
                sourceName: videoSrc.name,
                timeSec: t,
                thumbnailUrl: thumb,
              });
            }
          }
        } catch (vidErr) {
          console.warn("[VideoFramePicker] Pominięto wideo:", videoSrc.name, vidErr);
        } finally {
          hiddenVideo.src = "";
          hiddenVideo.load();
        }
      }

      // 2) Dodaj istniejące zdjęcia z notatki jako kandydatów
      existingPhotos.slice(0, 8).forEach((p, idx) => {
        extracted.push({
          id: `photo_${idx}`,
          sourceType: "photo",
          imageUrl: p.url,
          sourceName: p.label || `Zdjęcie ${idx + 1}`,
          thumbnailUrl: p.url,
        });
      });

      if (extracted.length === 0) {
        throw new Error("Nie udało się wyciąć klatek z żadnego materiału wideo ani zdjęcia.");
      }

      setCandidates(extracted);
      setMatchStatusText(
        `AI dopasowuje ${extracted.length} kadrów do ${topics.length} zatwierdzonych tematów...`
      );

      // 3) Dopasowanie multimodalne po stronie backendu
      const payloadCandidates: FrameCandidatePayload[] = extracted.map((c) => ({
        id: c.id,
        source_type: c.sourceType,
        label: c.sourceName,
        time_sec: c.timeSec,
        data_url: c.sourceType === "video" ? c.thumbnailUrl : undefined,
        image_url: c.sourceType === "photo" ? c.imageUrl : undefined,
      }));

      const matchRes = await matchProtocolPhotoTopics(noteId, {
        topics,
        candidates: payloadCandidates,
      });

      const matchesMap = matchRes.matches || {};
      setTopicMatches(matchesMap);
      setHasSearchedFrames(true);

      // Automatycznie wybierz pierwszy temat i jego najlepszą klatkę
      const firstTopic = topics[0];
      if (firstTopic) {
        setActiveTopicId(firstTopic.id);
        const firstMatch = matchesMap[firstTopic.id]?.[0];
        setActiveCandidateId(firstMatch?.candidate_id || extracted[0]?.id || null);
      }
    } catch (err: any) {
      setError(
        err?.message || "Nie udało się dopasować klatek do zatwierdzonych tematów."
      );
    } finally {
      setIsMatchingFrames(false);
      setMatchStatusText(null);
    }
  };

  // ── KROK 3: Przesuwanie klatki (korekcja opóźnienia) ───────────────────────
  const applyTimeToActiveCandidate = async (nextSec: number) => {
    const vid = editorVideoRef.current;
    if (!vid || !activeCandidate || activeCandidate.sourceType !== "video") return;

    const maxDur =
      Number.isFinite(vid.duration) && vid.duration > 0
        ? vid.duration - 0.04
        : editorDuration || 600;
    const clamped = Number(Math.max(0, Math.min(nextSec, maxDur)).toFixed(2));
    setEditorTime(clamped);

    const token = ++seekTokenRef.current;
    setIsSeekingEditor(true);
    try {
      await seekVideoElement(vid, clamped);
      if (token !== seekTokenRef.current) return;
      const thumb = captureDataUrlFromVideo(vid, 360, 0.78);
      setCandidates((prev) =>
        prev.map((c) =>
          c.id === activeCandidate.id
            ? { ...c, timeSec: clamped, thumbnailUrl: thumb }
            : c
        )
      );
    } catch (err: any) {
      if (token === seekTokenRef.current) {
        setError(err?.message || "Błąd przesuwania klatki.");
      }
    } finally {
      if (token === seekTokenRef.current) {
        setIsSeekingEditor(false);
      }
    }
  };

  const handleNudge = (deltaSec: number) => {
    if (!activeCandidate || activeCandidate.sourceType !== "video") return;
    applyTimeToActiveCandidate(editorTime + deltaSec);
  };

  // ── KROK 4: Zatwierdzenie klatki do protokołu z automatycznym opisem ───────
  const handleApproveCurrentForTopic = async () => {
    if (!activeTopic || !activeCandidate) return;
    setIsApproving(true);
    setError(null);

    try {
      const autoCaption =
        activeTopic.auto_caption.trim() || activeTopic.title.trim() || "Zdjęcie z przeglądu";
      const approvedNumber = Object.keys(approvedTopics).length + (approvedTopics[activeTopic.id] ? 0 : 1);
      const safeName = sanitizeFilename(`Fot_${approvedNumber}_${autoCaption}`);

      let fileToUpload: File;

      if (activeCandidate.sourceType === "video") {
        const vid = editorVideoRef.current;
        let blob: Blob;
        if (
          vid &&
          vid.readyState >= 2 &&
          Math.abs(vid.currentTime - (activeCandidate.timeSec ?? 0)) < 0.15
        ) {
          blob = await captureFullResBlobFromVideo(vid, 0.92);
        } else {
          const tempVid = document.createElement("video");
          tempVid.crossOrigin = "anonymous";
          tempVid.muted = true;
          tempVid.playsInline = true;
          tempVid.preload = "auto";
          tempVid.src = activeCandidate.videoUrl || "";
          await new Promise<void>((resolve, reject) => {
            tempVid.addEventListener("loadedmetadata", () => resolve(), { once: true });
            tempVid.addEventListener("error", () => reject(new Error("Nie udało się wczytać wideo.")), { once: true });
            tempVid.load();
          });
          await seekVideoElement(tempVid, activeCandidate.timeSec ?? 0);
          blob = await captureFullResBlobFromVideo(tempVid, 0.92);
          tempVid.src = "";
          tempVid.load();
        }
        fileToUpload = new File([blob], `${safeName}.jpg`, { type: "image/jpeg" });
      } else {
        // Istniejące zdjęcie z notatki — pobierz jako Blob i wyślij jako załącznik z automatycznym opisem
        const resp = await fetch(activeCandidate.imageUrl || "");
        if (!resp.ok) throw new Error("Nie udało się pobrać wybranego zdjęcia.");
        const blob = await resp.blob();
        fileToUpload = new File([blob], `${safeName}.jpg`, {
          type: blob.type || "image/jpeg",
        });
      }

      await onApproveFrame({
        file: fileToUpload,
        caption: autoCaption,
        section: activeTopic.section || "Dokumentacja fotograficzna",
        topicId: activeTopic.id,
      });

      setApprovedTopics((prev) => ({
        ...prev,
        [activeTopic.id]: {
          caption: autoCaption,
          thumb: activeCandidate.thumbnailUrl,
        },
      }));
    } catch (err: any) {
      setError(
        err?.message || "Nie udało się zatwierdzić i wysłać klatki do protokołu."
      );
    } finally {
      setIsApproving(false);
    }
  };

  const isTopicApproved = (topicId: string) =>
    Boolean(approvedTopics[topicId]) ||
    existingAttachments.some((a) => a.topic_id === topicId);

  const approvedCount = topics.filter((t) => isTopicApproved(t.id)).length;

  // Kandydaci dla aktywnego tematu (dopasowane przez AI na górze)
  const activeTopicMatchList = activeTopic ? topicMatches[activeTopic.id] || [] : [];
  const matchedCandidateIds = new Set(activeTopicMatchList.map((m) => m.candidate_id));
  const matchedCandidates = activeTopicMatchList
    .map((m) => {
      const cand = candidates.find((c) => c.id === m.candidate_id);
      return cand ? { cand, match: m } : null;
    })
    .filter(Boolean) as { cand: CandidateFrame; match: PhotoTopicMatchItem }[];

  return (
    <section className="space-y-3.5 font-body">
      {/* Nagłówek narzędzia */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Camera className="w-[18px] h-[18px] text-ws-primary shrink-0" />
          <h3 className="font-headline text-base font-semibold text-ws-on-surface dark:text-neutral-100 truncate">
            Załączniki zdjęciowe
          </h3>
        </div>
        {approvedCount > 0 && (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-ws-success-container dark:bg-emerald-900/40 text-ws-on-success-container dark:text-emerald-300 tabular-nums shrink-0">
            <CheckCircle2 className="w-3 h-3" />
            {approvedCount}/{topics.length}
          </span>
        )}
      </div>

      {/* Informacja o dostępnych mediach */}
      <div className="flex items-center gap-2 text-xs text-ws-on-surface-variant dark:text-neutral-400 tabular-nums">
        <span className="inline-flex items-center gap-1">
          <Film className="w-3.5 h-3.5 text-ws-primary" />
          {videos.length} wideo
        </span>
        <span>·</span>
        <span className="inline-flex items-center gap-1">
          <ImageIcon className="w-3.5 h-3.5 text-ws-primary" />
          {existingPhotos.length} zdjęć
        </span>
        <span>·</span>
        <span>AI + klatki</span>
      </div>

      {error && (
        <div className="p-3 rounded-2xl bg-ws-error-container dark:bg-rose-950/30 border border-ws-error/25 dark:border-rose-800 text-xs text-ws-on-error-container dark:text-rose-300 flex items-start gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* ── KROK 1: PROPOZYCJE TEMATÓW Z PROTOKOŁU ────────────────────────── */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400">
            Krok 1 · Tematy do wyszukania
          </span>
          {topics.length > 0 && (
            <button
              type="button"
              onClick={handleSuggestTopics}
              disabled={isSuggestingTopics}
              className="text-xs font-medium text-ws-primary hover:underline inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              title="Wygeneruj listę tematów ponownie"
            >
              <RefreshCw className={`w-3 h-3 ${isSuggestingTopics ? "animate-spin" : ""}`} />
              <span>Odśwież</span>
            </button>
          )}
        </div>

        {topics.length === 0 ? (
          <button
            type="button"
            onClick={handleSuggestTopics}
            disabled={isSuggestingTopics}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-ws-primary hover:bg-[#004A9F] disabled:opacity-50 text-white text-xs font-medium transition-colors cursor-pointer"
          >
            {isSuggestingTopics ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>AI analizuje protokół i notatkę...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                <span>Zaproponuj tematy zdjęć z protokołu</span>
              </>
            )}
          </button>
        ) : (
          <>
            <div className="space-y-2 max-h-[240px] overflow-y-auto pr-0.5">
              {topics.map((topic, idx) => {
                const isSelected = topic.id === activeTopicId;
                const isApproved = isTopicApproved(topic.id);
                const matchCount = (topicMatches[topic.id] || []).length;
                const prio = PRIORITY_BADGE[topic.priority] || PRIORITY_BADGE.medium;

                return (
                  <div
                    key={topic.id}
                    onClick={() => {
                      setActiveTopicId(topic.id);
                      const best = topicMatches[topic.id]?.[0];
                      if (best) setActiveCandidateId(best.candidate_id);
                    }}
                    className={`group rounded-2xl border p-3 transition-all cursor-pointer ${
                      isSelected && hasSearchedFrames
                        ? "border-ws-primary bg-ws-primary-container/45 dark:bg-[#005BBF]/15"
                        : isApproved
                          ? "border-ws-success/35 dark:border-emerald-800 bg-ws-success-container/35 dark:bg-emerald-950/20"
                          : "border-ws-outline-variant/75 dark:border-neutral-700/80 bg-ws-surface-low dark:bg-neutral-900/40 hover:border-ws-outline"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-[13px] font-semibold text-ws-on-surface dark:text-neutral-100 leading-snug">
                          {idx + 1}. {topic.title}
                        </div>
                        <div className="text-xs text-ws-on-surface-variant dark:text-neutral-400 truncate">
                          {topic.section}
                          {hasSearchedFrames && (
                            <span>
                              {" "}
                              · {matchCount} {matchCount === 1 ? "propozycja" : "propozycje"}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 pt-0.5 flex-wrap">
                          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium ${prio.cls}`}>
                            {prio.label}
                          </span>
                          {isApproved && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-ws-success-container dark:bg-emerald-900/40 text-ws-on-success-container dark:text-emerald-300">
                              <Check className="w-3 h-3 stroke-[2.5]" />
                              W protokole
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteTopic(topic.id);
                        }}
                        className="p-1 rounded-full text-ws-on-surface-variant hover:text-ws-error hover:bg-ws-error-container/60 dark:hover:bg-rose-950/40 transition-colors cursor-pointer shrink-0"
                        title="Usuń ten temat z listy (pierwsza selekcja)"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Dodaj własny temat */}
            {showAddTopic ? (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newTopicTitle}
                  onChange={(e) => setNewTopicTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddCustomTopic();
                    }
                  }}
                  placeholder="Wpisz własny temat zdjęcia..."
                  className="flex-1 px-3 py-1.5 text-xs rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900 outline-none focus:bg-ws-surface-lowest focus:border-ws-primary"
                />
                <button
                  type="button"
                  onClick={handleAddCustomTopic}
                  className="px-3.5 py-1.5 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-xs font-medium cursor-pointer"
                >
                  Dodaj
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowAddTopic(true)}
                className="text-xs font-medium text-ws-primary hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Dodaj własny temat zdjęcia</span>
              </button>
            )}

            {/* ── KROK 2: ZNAJDŹ KLATKI ZE WSZYSTKICH WIDEO I ZDJĘĆ ─────────── */}
            <button
              type="button"
              onClick={handleMatchFramesAcrossAllMedia}
              disabled={isMatchingFrames || topics.length === 0}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white disabled:opacity-50 text-xs font-medium transition-colors cursor-pointer"
            >
              {isMatchingFrames ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span className="truncate">{matchStatusText || "Szukanie klatek..."}</span>
                </>
              ) : (
                <>
                  <Search className="w-3.5 h-3.5" />
                  <span>
                    {hasSearchedFrames
                      ? `Ponów wyszukiwanie (${topics.length} tematów)`
                      : `Krok 2 · Znajdź klatki (${topics.length} tematów)`}
                  </span>
                </>
              )}
            </button>
          </>
        )}
      </div>

      {/* ── KROK 2b + 3: PODŚWIETLONE PROPOZYCJE KLATEK + PRZESUWANIE + OPIS ── */}
      {hasSearchedFrames && activeTopic && (
        <div className="pt-4 border-t border-ws-outline-variant/60 dark:border-neutral-800 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-ws-on-surface-variant dark:text-neutral-300 truncate">
              Krok 3 · {activeTopic.title}
            </span>
            <button
              type="button"
              onClick={() => setShowAllCandidatesPool((v) => !v)}
              className="text-xs font-medium text-ws-primary hover:underline shrink-0 cursor-pointer"
            >
              {showAllCandidatesPool
                ? "Tylko dopasowane"
                : `Wszystkie (${candidates.length})`}
            </button>
          </div>

          {/* Pasek podświetlonych propozycji klatek dla tego tematu */}
          {!showAllCandidatesPool ? (
            matchedCandidates.length > 0 ? (
              <div className="grid grid-cols-2 gap-2">
                {matchedCandidates.map(({ cand, match }) => {
                  const isSel = cand.id === activeCandidateId;
                  return (
                    <button
                      key={cand.id}
                      type="button"
                      onClick={() => setActiveCandidateId(cand.id)}
                      className={`text-left rounded-2xl overflow-hidden border-2 transition-all cursor-pointer bg-ws-surface-low dark:bg-neutral-900 ${
                        isSel
                          ? "border-ws-primary ring-2 ring-ws-primary/20"
                          : "border-ws-outline-variant/80 hover:border-ws-primary/70"
                      }`}
                    >
                      <div className="relative aspect-[4/3] bg-ws-on-surface">
                        <img
                          src={cand.thumbnailUrl}
                          alt={cand.sourceName}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded-full bg-ws-on-surface/80 text-white text-[10px] font-wsmono tabular-nums">
                          {cand.sourceType === "video"
                            ? formatTimestamp(cand.timeSec ?? 0).slice(0, 5)
                            : "Zdjęcie"}
                        </span>
                      </div>
                      <div className="p-2 bg-ws-surface-low dark:bg-[#1D1E1E]">
                        <div className="text-[11px] font-wsmono text-ws-on-surface dark:text-neutral-200 truncate">
                          {cand.sourceName}
                        </div>
                        {match.reason && (
                          <div className="text-[10px] text-ws-on-surface-variant truncate mt-0.5" title={match.reason}>
                            {match.reason}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="p-3 rounded-2xl bg-ws-surface-low dark:bg-neutral-900/50 border border-ws-outline-variant/70 dark:border-neutral-800 text-xs text-ws-on-surface-variant">
                AI nie znalazło idealnej klatki dla tego tematu — kliknij{" "}
                <button
                  type="button"
                  onClick={() => setShowAllCandidatesPool(true)}
                  className="text-ws-primary font-medium underline cursor-pointer"
                >
                  Wszystkie ({candidates.length})
                </button>{" "}
                aby wybrać ręcznie.
              </div>
            )
          ) : (
            <div className="grid grid-cols-3 gap-1.5 max-h-[160px] overflow-y-auto pr-0.5">
              {candidates.map((cand) => {
                const isSel = cand.id === activeCandidateId;
                const isMatched = matchedCandidateIds.has(cand.id);
                return (
                  <button
                    key={cand.id}
                    type="button"
                    onClick={() => setActiveCandidateId(cand.id)}
                    className={`relative rounded-xl overflow-hidden border-2 cursor-pointer bg-black aspect-video ${
                      isSel
                        ? "border-ws-primary"
                        : isMatched
                          ? "border-ws-warning"
                          : "border-transparent opacity-80 hover:opacity-100"
                    }`}
                    title={`${cand.sourceName}${cand.timeSec !== undefined ? ` (${formatTimestamp(cand.timeSec).slice(0, 5)})` : ""}`}
                  >
                    <img
                      src={cand.thumbnailUrl}
                      alt={cand.sourceName}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded-full bg-ws-on-surface/80 text-white text-[9px] font-wsmono tabular-nums">
                      {cand.sourceType === "video"
                        ? formatTimestamp(cand.timeSec ?? 0).slice(0, 5)
                        : "IMG"}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Edytor aktywnej klatki z przesuwaniem + automatyczny opis */}
          {activeCandidate && (
            <div className="rounded-2xl border border-ws-primary/30 bg-ws-surface-low dark:bg-neutral-900/70 p-3 space-y-2.5">
              <div className="relative rounded-xl overflow-hidden bg-black aspect-video border border-ws-outline-variant/60 dark:border-neutral-800">
                {activeCandidate.sourceType === "video" ? (
                  <video
                    ref={editorVideoRef}
                    key={activeCandidate.videoUrl}
                    src={activeCandidate.videoUrl}
                    crossOrigin="anonymous"
                    muted
                    playsInline
                    preload="auto"
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      if (Number.isFinite(v.duration)) {
                        setEditorDuration(v.duration);
                      }
                      seekVideoElement(v, activeCandidate.timeSec ?? 0).catch(() => {});
                    }}
                    className="w-full h-full object-contain bg-black"
                  />
                ) : (
                  <img
                    src={activeCandidate.imageUrl || activeCandidate.thumbnailUrl}
                    alt={activeTopic.title}
                    className="w-full h-full object-contain bg-black"
                  />
                )}

                {isSeekingEditor && (
                  <div className="absolute inset-0 bg-black/35 flex items-center justify-center">
                    <Loader2 className="w-5 h-5 animate-spin text-white" />
                  </div>
                )}

                <div className="absolute top-2 left-2 px-2.5 py-0.5 rounded-full bg-ws-on-surface/80 text-white text-[10px] font-wsmono tabular-nums">
                  {activeCandidate.sourceType === "video"
                    ? `${formatTimestamp(editorTime)}${editorDuration > 0 ? ` / ${formatTimestamp(editorDuration)}` : ""}`
                    : activeCandidate.sourceName}
                </div>

                {onPreviewImage && (
                  <button
                    type="button"
                    onClick={() =>
                      onPreviewImage(
                        activeCandidate.thumbnailUrl,
                        activeTopic.auto_caption || activeTopic.title
                      )
                    }
                    className="absolute top-2 right-2 p-1.5 rounded-full bg-ws-on-surface/75 hover:bg-ws-on-surface text-white cursor-pointer"
                    title="Powiększ podgląd"
                  >
                    <Maximize2 className="w-3 h-3" />
                  </button>
                )}
              </div>

              {/* Suwak i przesuwanie klatek (tylko dla wideo) */}
              {activeCandidate.sourceType === "video" && (
                <>
                  <input
                    type="range"
                    min={0}
                    max={editorDuration > 0 ? editorDuration : Math.max(editorTime + 1, 10)}
                    step={0.04}
                    value={editorTime}
                    onChange={(e) => applyTimeToActiveCandidate(Number(e.target.value))}
                    className="w-full accent-ws-primary h-1.5 cursor-pointer"
                  />

                  <div className="grid grid-cols-6 gap-1">
                    <button
                      type="button"
                      onClick={() => handleNudge(-1.0)}
                      className="py-1 rounded-full bg-ws-surface-lowest dark:bg-neutral-800 border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary text-[10px] font-medium flex items-center justify-center cursor-pointer"
                      title="Cofnij 1s"
                    >
                      <ChevronsLeft className="w-3 h-3" />
                      <span>1s</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleNudge(-0.2)}
                      className="py-1 rounded-full bg-ws-surface-lowest dark:bg-neutral-800 border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary text-[10px] font-medium flex items-center justify-center cursor-pointer"
                      title="Cofnij 0.2s"
                    >
                      -0.2s
                    </button>
                    <button
                      type="button"
                      onClick={() => handleNudge(-0.04)}
                      className="py-1 rounded-full bg-ws-primary-container dark:bg-[#005BBF]/25 border border-ws-primary/30 hover:bg-ws-surface-high text-[10px] font-semibold text-ws-on-primary-container dark:text-blue-200 flex items-center justify-center cursor-pointer"
                      title="Poprzednia klatka (-0.04s)"
                    >
                      <ChevronLeft className="w-3 h-3" />
                      <span>1 kl</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleNudge(0.04)}
                      className="py-1 rounded-full bg-ws-primary-container dark:bg-[#005BBF]/25 border border-ws-primary/30 hover:bg-ws-surface-high text-[10px] font-semibold text-ws-on-primary-container dark:text-blue-200 flex items-center justify-center cursor-pointer"
                      title="Następna klatka (+0.04s)"
                    >
                      <span>1 kl</span>
                      <ChevronRight className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleNudge(0.2)}
                      className="py-1 rounded-full bg-ws-surface-lowest dark:bg-neutral-800 border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary text-[10px] font-medium flex items-center justify-center cursor-pointer"
                      title="Do przodu 0.2s"
                    >
                      +0.2s
                    </button>
                    <button
                      type="button"
                      onClick={() => handleNudge(1.0)}
                      className="py-1 rounded-full bg-ws-surface-lowest dark:bg-neutral-800 border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary text-[10px] font-medium flex items-center justify-center cursor-pointer"
                      title="Do przodu 1s"
                    >
                      <span>1s</span>
                      <ChevronsRight className="w-3 h-3" />
                    </button>
                  </div>
                </>
              )}

              {/* Automatycznie nadany opis zdjęcia (edytowalny) */}
              <div>
                <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1">
                  Automatyczny opis zdjęcia w protokole
                </label>
                <textarea
                  rows={2}
                  value={activeTopic.auto_caption}
                  onChange={(e) =>
                    handleUpdateTopicCaption(activeTopic.id, e.target.value)
                  }
                  className="w-full px-3 py-2 text-xs rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-lowest dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary focus:ring-1 focus:ring-ws-primary resize-none"
                />
              </div>

              {!hasActiveProtocol && (
                <div className="p-2.5 rounded-xl bg-ws-warning-container dark:bg-amber-950/30 border border-ws-warning/25 dark:border-amber-800/60 text-[11px] text-ws-on-warning-container dark:text-amber-300 leading-snug">
                  Najpierw wygeneruj protokół w lewym panelu, aby zdjęcia trafiały prosto do jego
                  galerii A4.
                </div>
              )}

              {/* Przycisk zatwierdzenia klatki do protokołu */}
              <button
                type="button"
                onClick={handleApproveCurrentForTopic}
                disabled={isApproving}
                className={`w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  isTopicApproved(activeTopic.id)
                    ? "bg-ws-success hover:bg-[#0D652D] text-white"
                    : "bg-ws-primary hover:bg-[#004A9F] text-white"
                }`}
              >
                {isApproving ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Dodaję do galerii protokołu...</span>
                  </>
                ) : isTopicApproved(activeTopic.id) ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>W galerii protokołu (podmień klatkę)</span>
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {hasActiveProtocol
                        ? "Dodaj do galerii protokołu (A4)"
                        : "Zatwierdź klatkę i zapisz"}
                    </span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
