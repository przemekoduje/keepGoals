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
} from "lucide-react";

export interface NoteVideoSource {
  url: string;
  name: string;
}

interface FrameProposal {
  id: string;
  videoUrl: string;
  videoName: string;
  timeSec: number;
  thumbnailUrl: string;
  caption: string;
  approved: boolean;
}

interface VideoFramePickerPanelProps {
  videos: NoteVideoSource[];
  onApproveFrame: (file: File) => Promise<void>;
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
  return replaced
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 50) || "klatka_przeglad";
}

function seekVideoElement(video: HTMLVideoElement, targetTime: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const clamped = Math.max(0, Math.min(targetTime, Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.05) : targetTime));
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

function captureDataUrlFromVideo(video: HTMLVideoElement, maxWidth = 480, quality = 0.8): string {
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

function captureFullResBlobFromVideo(video: HTMLVideoElement, quality = 0.92): Promise<Blob> {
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

export const VideoFramePickerPanel: React.FC<VideoFramePickerPanelProps> = ({
  videos,
  onApproveFrame,
  onPreviewImage,
}) => {
  const [selectedVideoIdx, setSelectedVideoIdx] = useState(0);
  const [proposalCount, setProposalCount] = useState<number>(6);
  const [proposals, setProposals] = useState<FrameProposal[]>([]);
  const [activeProposalId, setActiveProposalId] = useState<string | null>(null);

  const [isExtracting, setIsExtracting] = useState(false);
  const [extractProgress, setExtractProgress] = useState<string | null>(null);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [editorDuration, setEditorDuration] = useState(0);
  const [editorTime, setEditorTime] = useState(0);
  const [isSeekingEditor, setIsSeekingEditor] = useState(false);

  const editorVideoRef = useRef<HTMLVideoElement | null>(null);
  const seekTokenRef = useRef(0);

  const activeVideo = videos[selectedVideoIdx] || videos[0];
  const activeProposal = proposals.find((p) => p.id === activeProposalId) || null;

  // Reset selected index if video list shrinks
  useEffect(() => {
    if (selectedVideoIdx >= videos.length) {
      setSelectedVideoIdx(0);
    }
  }, [videos.length, selectedVideoIdx]);

  // Sync editor video whenever activeProposal changes
  useEffect(() => {
    const vid = editorVideoRef.current;
    if (!vid || !activeProposal) return;

    const targetTime = activeProposal.timeSec;
    setEditorTime(targetTime);

    const syncSeek = async () => {
      if (vid.readyState < 1) return;
      try {
        setIsSeekingEditor(true);
        await seekVideoElement(vid, targetTime);
      } catch {
        // ignore abort on rapid switch
      } finally {
        setIsSeekingEditor(false);
      }
    };
    syncSeek();
  }, [activeProposalId, activeProposal?.videoUrl]);

  if (!videos || videos.length === 0) return null;

  const handleGenerateProposals = async () => {
    if (!activeVideo) return;
    setIsExtracting(true);
    setError(null);
    setExtractProgress("Wczytywanie wideo...");

    const hiddenVideo = document.createElement("video");
    hiddenVideo.crossOrigin = "anonymous";
    hiddenVideo.muted = true;
    hiddenVideo.playsInline = true;
    hiddenVideo.preload = "auto";
    hiddenVideo.src = activeVideo.url;

    try {
      await new Promise<void>((resolve, reject) => {
        const onLoaded = () => {
          cleanup();
          resolve();
        };
        const onErr = () => {
          cleanup();
          reject(new Error("Nie udało się wczytać pliku wideo (sprawdź połączenie lub format)."));
        };
        const cleanup = () => {
          hiddenVideo.removeEventListener("loadedmetadata", onLoaded);
          hiddenVideo.removeEventListener("error", onErr);
        };
        hiddenVideo.addEventListener("loadedmetadata", onLoaded, { once: true });
        hiddenVideo.addEventListener("error", onErr, { once: true });
        hiddenVideo.load();
      });

      const duration = hiddenVideo.duration;
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new Error("Nie udało się odczytać czasu trwania wideo.");
      }

      const count = Math.max(2, Math.min(proposalCount, 16));
      // Omijamy skrajne 4% na początku i końcu nagrania (często rozmazane podnoszenie telefonu)
      const startSec = duration > 4 ? duration * 0.04 : 0.1;
      const endSec = duration > 4 ? duration * 0.96 : Math.max(0.1, duration - 0.1);
      const step = count > 1 ? (endSec - startSec) / (count - 1) : 0;

      const generated: FrameProposal[] = [];
      for (let i = 0; i < count; i += 1) {
        const t = Number((startSec + i * step).toFixed(2));
        setExtractProgress(`Wycinanie propozycji ${i + 1} z ${count}...`);
        await seekVideoElement(hiddenVideo, t);
        const thumb = captureDataUrlFromVideo(hiddenVideo, 420, 0.78);
        generated.push({
          id: `${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
          videoUrl: activeVideo.url,
          videoName: activeVideo.name,
          timeSec: t,
          thumbnailUrl: thumb,
          caption: `Klatka ${i + 1} (${formatTimestamp(t).slice(0, 5)})`,
          approved: false,
        });
      }

      setProposals((prev) => {
        // Zachowaj już zatwierdzone klatki i dołącz nowe propozycje
        const kept = prev.filter((p) => p.approved || p.videoUrl !== activeVideo.url);
        return [...kept, ...generated];
      });
      if (generated.length > 0) {
        setActiveProposalId(generated[0].id);
        setEditorDuration(duration);
        setEditorTime(generated[0].timeSec);
      }
    } catch (err: any) {
      setError(
        err?.message ||
          "Nie udało się wygenerować propozycji klatek z wideo."
      );
    } finally {
      hiddenVideo.src = "";
      hiddenVideo.load();
      setIsExtracting(false);
      setExtractProgress(null);
    }
  };

  const applyTimeToActiveProposal = async (nextSec: number) => {
    const vid = editorVideoRef.current;
    if (!vid || !activeProposal) return;

    const maxDur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration - 0.04 : editorDuration || 600;
    const clamped = Number(Math.max(0, Math.min(nextSec, maxDur)).toFixed(2));
    setEditorTime(clamped);

    const token = ++seekTokenRef.current;
    setIsSeekingEditor(true);
    try {
      await seekVideoElement(vid, clamped);
      if (token !== seekTokenRef.current) return;
      const thumb = captureDataUrlFromVideo(vid, 420, 0.8);
      setProposals((prev) =>
        prev.map((p) =>
          p.id === activeProposal.id
            ? { ...p, timeSec: clamped, thumbnailUrl: thumb, approved: false }
            : p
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
    if (!activeProposal) return;
    applyTimeToActiveProposal(editorTime + deltaSec);
  };

  const handleDuplicateFrameHere = () => {
    if (!activeProposal) return;
    const copy: FrameProposal = {
      ...activeProposal,
      id: `${Date.now()}_dup_${Math.random().toString(36).slice(2, 6)}`,
      caption: `Klatka (${formatTimestamp(editorTime).slice(0, 5)})`,
      approved: false,
    };
    setProposals((prev) => [...prev, copy]);
    setActiveProposalId(copy.id);
  };

  const handleRemoveProposal = (id: string) => {
    setProposals((prev) => {
      const next = prev.filter((p) => p.id !== id);
      if (activeProposalId === id) {
        setActiveProposalId(next[0]?.id || null);
      }
      return next;
    });
  };

  const handleApproveProposal = async (proposal: FrameProposal) => {
    setApprovingId(proposal.id);
    setError(null);
    try {
      let blob: Blob;
      const vid = editorVideoRef.current;

      if (
        vid &&
        activeProposal?.id === proposal.id &&
        vid.readyState >= 2 &&
        Math.abs(vid.currentTime - proposal.timeSec) < 0.15
      ) {
        blob = await captureFullResBlobFromVideo(vid, 0.92);
      } else {
        // Wytnij pełną rozdzielczość z tymczasowego elementu wideo dla dokładnego czasu
        const tempVid = document.createElement("video");
        tempVid.crossOrigin = "anonymous";
        tempVid.muted = true;
        tempVid.playsInline = true;
        tempVid.preload = "auto";
        tempVid.src = proposal.videoUrl;
        await new Promise<void>((resolve, reject) => {
          tempVid.addEventListener("loadedmetadata", () => resolve(), { once: true });
          tempVid.addEventListener("error", () => reject(new Error("Nie udało się wczytać wideo do zapisu klatki.")), { once: true });
          tempVid.load();
        });
        await seekVideoElement(tempVid, proposal.timeSec);
        blob = await captureFullResBlobFromVideo(tempVid, 0.92);
        tempVid.src = "";
        tempVid.load();
      }

      const safeBase = sanitizeFilename(proposal.caption || "klatka_przeglad");
      const timeTag = formatTimestamp(proposal.timeSec).slice(0, 5).replace(":", "m") + "s";
      const file = new File([blob], `${safeBase}_${timeTag}.jpg`, {
        type: "image/jpeg",
      });

      await onApproveFrame(file);

      setProposals((prev) =>
        prev.map((p) => (p.id === proposal.id ? { ...p, approved: true } : p))
      );
    } catch (err: any) {
      setError(
        err?.message ||
          "Nie udało się zatwierdzić i wysłać klatki do protokołu."
      );
    } finally {
      setApprovingId(null);
    }
  };

  const approvedCount = proposals.filter((p) => p.approved).length;

  return (
    <section className="rounded-xl bg-white dark:bg-[#1D1E1E] border border-neutral-200/90 dark:border-neutral-800 p-3.5 space-y-3">
      {/* Nagłówek narzędzia */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Camera className="w-3.5 h-3.5 text-[#20808D] shrink-0" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-600 dark:text-neutral-300 truncate">
            Kadry z wideo do protokołu
          </h3>
        </div>
        {approvedCount > 0 && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 shrink-0">
            <CheckCircle2 className="w-3 h-3" />
            {approvedCount} w protokole
          </span>
        )}
      </div>

      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-snug">
        Wyselekcjonuj propozycje zdjęć z nagrania, przesuń klatkę co do ułamka sekundy i zatwierdź jako załącznik protokołu (0 zł AI).
      </p>

      {/* Wybór wideo (jeśli notatka ma więcej niż 1 film) */}
      {videos.length > 1 && (
        <div className="space-y-1">
          <label className="block text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
            Materiał wideo ({videos.length})
          </label>
          <select
            value={selectedVideoIdx}
            onChange={(e) => setSelectedVideoIdx(Number(e.target.value))}
            disabled={isExtracting}
            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-800 dark:text-neutral-100 outline-none focus:border-[#20808D] cursor-pointer"
          >
            {videos.map((v, i) => (
              <option key={v.url} value={i}>
                {i + 1}. {v.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Pasek generowania propozycji */}
      <div className="flex items-center gap-2">
        <select
          value={proposalCount}
          onChange={(e) => setProposalCount(Number(e.target.value))}
          disabled={isExtracting}
          title="Liczba propozycji klatek"
          className="px-2 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 outline-none cursor-pointer"
        >
          <option value={4}>4 klatki</option>
          <option value={6}>6 klatek</option>
          <option value={8}>8 klatek</option>
          <option value={12}>12 klatek</option>
        </select>

        <button
          type="button"
          onClick={handleGenerateProposals}
          disabled={isExtracting}
          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#20808D] hover:bg-[#1a6b76] disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer"
        >
          {isExtracting ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span className="truncate">{extractProgress || "Wycinanie..."}</span>
            </>
          ) : (
            <>
              <Sparkles className="w-3.5 h-3.5" />
              <span>Wyselekcjonuj propozycje</span>
            </>
          )}
        </button>
      </div>

      {error && (
        <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-[11px] text-rose-700 dark:text-rose-300 flex items-start gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Aktywny edytor klatki z przesuwaniem */}
      {activeProposal && (
        <div className="rounded-xl border border-[#20808D]/40 bg-neutral-50 dark:bg-neutral-900/70 p-2.5 space-y-2.5">
          <div className="relative rounded-lg overflow-hidden bg-black aspect-video border border-neutral-200 dark:border-neutral-800">
            <video
              ref={editorVideoRef}
              key={activeProposal.videoUrl}
              src={activeProposal.videoUrl}
              crossOrigin="anonymous"
              muted
              playsInline
              preload="auto"
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (Number.isFinite(v.duration)) {
                  setEditorDuration(v.duration);
                }
                seekVideoElement(v, activeProposal.timeSec).catch(() => {});
              }}
              className="w-full h-full object-contain bg-black"
            />

            {isSeekingEditor && (
              <div className="absolute inset-0 bg-black/35 flex items-center justify-center">
                <Loader2 className="w-5 h-5 animate-spin text-white" />
              </div>
            )}

            <div className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded bg-black/70 text-white text-[10px] font-mono">
              {formatTimestamp(editorTime)}
              {editorDuration > 0 ? ` / ${formatTimestamp(editorDuration)}` : ""}
            </div>

            {onPreviewImage && (
              <button
                type="button"
                onClick={() =>
                  onPreviewImage(activeProposal.thumbnailUrl, activeProposal.caption)
                }
                className="absolute top-1.5 right-1.5 p-1 rounded bg-black/65 hover:bg-black/85 text-white cursor-pointer"
                title="Powiększ podgląd klatki"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Precyzyjny suwak czasu */}
          <input
            type="range"
            min={0}
            max={editorDuration > 0 ? editorDuration : Math.max(editorTime + 1, 10)}
            step={0.04}
            value={editorTime}
            onChange={(e) => applyTimeToActiveProposal(Number(e.target.value))}
            className="w-full accent-[#20808D] h-1.5 cursor-pointer"
          />

          {/* Przyciski przesuwania klatek (wstecz / w przód) */}
          <div className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400 text-center">
              Przesuń klatkę (korekcja opóźnienia)
            </div>
            <div className="grid grid-cols-6 gap-1">
              <button
                type="button"
                onClick={() => handleNudge(-1.0)}
                className="py-1 rounded-md bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 hover:border-[#20808D] text-[10px] font-semibold text-neutral-700 dark:text-neutral-200 flex items-center justify-center cursor-pointer"
                title="Cofnij o 1 sekundę"
              >
                <ChevronsLeft className="w-3 h-3" />
                <span>1s</span>
              </button>
              <button
                type="button"
                onClick={() => handleNudge(-0.2)}
                className="py-1 rounded-md bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 hover:border-[#20808D] text-[10px] font-semibold text-neutral-700 dark:text-neutral-200 flex items-center justify-center cursor-pointer"
                title="Cofnij o 0.2 sekundy"
              >
                -0.2s
              </button>
              <button
                type="button"
                onClick={() => handleNudge(-0.04)}
                className="py-1 rounded-md bg-[#20808D]/10 border border-[#20808D]/40 hover:bg-[#20808D]/20 text-[10px] font-bold text-[#20808D] dark:text-[#2AB3C6] flex items-center justify-center cursor-pointer"
                title="Poprzednia klatka (-0.04s)"
              >
                <ChevronLeft className="w-3 h-3" />
                <span>1 kl</span>
              </button>
              <button
                type="button"
                onClick={() => handleNudge(0.04)}
                className="py-1 rounded-md bg-[#20808D]/10 border border-[#20808D]/40 hover:bg-[#20808D]/20 text-[10px] font-bold text-[#20808D] dark:text-[#2AB3C6] flex items-center justify-center cursor-pointer"
                title="Następna klatka (+0.04s)"
              >
                <span>1 kl</span>
                <ChevronRight className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => handleNudge(0.2)}
                className="py-1 rounded-md bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 hover:border-[#20808D] text-[10px] font-semibold text-neutral-700 dark:text-neutral-200 flex items-center justify-center cursor-pointer"
                title="Do przodu o 0.2 sekundy"
              >
                +0.2s
              </button>
              <button
                type="button"
                onClick={() => handleNudge(1.0)}
                className="py-1 rounded-md bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 hover:border-[#20808D] text-[10px] font-semibold text-neutral-700 dark:text-neutral-200 flex items-center justify-center cursor-pointer"
                title="Do przodu o 1 sekundę"
              >
                <span>1s</span>
                <ChevronsRight className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Opis zdjęcia do załącznika */}
          <input
            type="text"
            value={activeProposal.caption}
            onChange={(e) => {
              const val = e.target.value;
              setProposals((prev) =>
                prev.map((p) =>
                  p.id === activeProposal.id ? { ...p, caption: val } : p
                )
              );
            }}
            placeholder="Opis zdjęcia w protokole (np. Elewacja frontowa — pęknięcie)"
            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-800 dark:text-neutral-100 outline-none focus:border-[#20808D]"
          />

          {/* Akcje zatwierdzenia */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleApproveProposal(activeProposal)}
              disabled={approvingId === activeProposal.id}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                activeProposal.approved
                  ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                  : "bg-neutral-900 hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 text-white dark:text-neutral-900"
              }`}
            >
              {approvingId === activeProposal.id ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Wysyłanie...</span>
                </>
              ) : activeProposal.approved ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Zatwierdzono (wyślij ponownie)</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Zatwierdź do protokołu</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDuplicateFrameHere}
              className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-[#20808D] text-neutral-500 hover:text-[#20808D] bg-white dark:bg-neutral-800 cursor-pointer"
              title="Dodaj kolejną propozycję od tego miejsca"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Siatka propozycji klatek */}
      {proposals.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
            <span>Propozycje klatek ({proposals.length})</span>
            <span>Kliknij klatkę, aby skorygować</span>
          </div>

          <div className="grid grid-cols-2 gap-2 max-h-[260px] overflow-y-auto pr-0.5">
            {proposals.map((p) => {
              const isSelected = p.id === activeProposalId;
              return (
                <div
                  key={p.id}
                  onClick={() => setActiveProposalId(p.id)}
                  className={`group relative rounded-lg overflow-hidden border-2 transition-all cursor-pointer bg-neutral-100 dark:bg-neutral-900 ${
                    isSelected
                      ? "border-[#20808D] ring-1 ring-[#20808D]/40"
                      : p.approved
                        ? "border-emerald-500/70"
                        : "border-neutral-200 dark:border-neutral-700 hover:border-neutral-400"
                  }`}
                >
                  <div className="relative aspect-video bg-black">
                    <img
                      src={p.thumbnailUrl}
                      alt={p.caption}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/75 text-white text-[9px] font-mono">
                      {formatTimestamp(p.timeSec).slice(0, 5)}
                    </span>
                    {p.approved && (
                      <span className="absolute top-1 left-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9px] font-bold shadow">
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                        OK
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemoveProposal(p.id);
                      }}
                      className="absolute top-1 right-1 p-1 rounded bg-black/60 hover:bg-rose-600 text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                      title="Odrzuć propozycję"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </div>
                  <div className="px-1.5 py-1 flex items-center justify-between gap-1 bg-white dark:bg-[#1D1E1E]">
                    <span className="text-[10px] text-neutral-700 dark:text-neutral-200 truncate">
                      {p.caption}
                    </span>
                    {!p.approved && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleApproveProposal(p);
                        }}
                        disabled={approvingId === p.id}
                        className="shrink-0 p-0.5 rounded text-[#20808D] hover:bg-[#20808D]/15 cursor-pointer"
                        title="Szybko zatwierdź do protokołu"
                      >
                        {approvingId === p.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Check className="w-3 h-3" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {proposals.length === 0 && !isExtracting && (
        <div className="flex items-center gap-2 text-[11px] text-neutral-400 px-1">
          <Film className="w-3.5 h-3.5 shrink-0" />
          <span>Kliknij „Wyselekcjonuj propozycje”, aby wyciągnąć kadry z nagrania.</span>
        </div>
      )}
    </section>
  );
};
