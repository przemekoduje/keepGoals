import React, { useEffect, useRef, useState } from "react";
import {
  X,
  ClipboardPlus,
  FileText,
  Film,
  Image as ImageIcon,
  Upload,
  Trash2,
  Loader2,
  AlertCircle,
  CheckCircle2,
  ShieldCheck,
  Building2,
} from "lucide-react";
import {
  uploadLiveInspectionPhoto,
  uploadLiveArchiveVideo,
  saveManualInspectionReport,
  type InspectionProtocolType,
  type LiveEvidencePhotoPayload,
  type ManualInspectionVideoPayload,
  type Note,
} from "../services/api";
import { INSPECTION_PROTOCOL_LIST } from "../services/inspectionTemplate";

interface ManualInspectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (note?: Note) => void;
  projectId?: string;
}

interface LocalPhotoItem {
  id: string;
  file: File;
  previewUrl: string;
  caption: string;
  room: string;
}

interface LocalVideoItem {
  id: string;
  file: File;
  name: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const ManualInspectionModal: React.FC<ManualInspectionModalProps> = ({
  isOpen,
  onClose,
  onCreated,
  projectId,
}) => {
  const [inspectionType, setInspectionType] = useState<InspectionProtocolType>(
    "annual_building_inspection"
  );
  const [propertyLabel, setPropertyLabel] = useState("");
  const [notesText, setNotesText] = useState("");
  const [rawTranscript, setRawTranscript] = useState("");
  const [photos, setPhotos] = useState<LocalPhotoItem[]>([]);
  const [videos, setVideos] = useState<LocalVideoItem[]>([]);
  const [isRealEstate, setIsRealEstate] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const transcriptFileInputRef = useRef<HTMLInputElement>(null);
  const videoFileInputRef = useRef<HTMLInputElement>(null);
  const photoFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      photos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    };
  }, []);

  if (!isOpen) return null;

  const resetForm = () => {
    photos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setInspectionType("annual_building_inspection");
    setPropertyLabel("");
    setNotesText("");
    setRawTranscript("");
    setPhotos([]);
    setVideos([]);
    setIsRealEstate(false);
    setProgressText(null);
    setError(null);
  };

  const handleClose = () => {
    if (isSaving) return;
    resetForm();
    onClose();
  };

  const handleTranscriptFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setRawTranscript((prev) =>
        prev.trim() ? `${prev.trim()}\n\n${text.trim()}` : text.trim()
      );
      setError(null);
    } catch {
      setError("Nie udało się odczytać pliku z transkrypcją.");
    } finally {
      e.target.value = "";
    }
  };

  const handleAddVideos = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const added: LocalVideoItem[] = [];
    for (let i = 0; i < fileList.length; i += 1) {
      const file = fileList[i];
      if (!file.type.startsWith("video/") && !/\.(mp4|mov|webm|mkv|avi)$/i.test(file.name)) {
        continue;
      }
      added.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        file,
        name: file.name,
      });
    }
    if (added.length > 0) {
      setVideos((prev) => [...prev, ...added]);
      setError(null);
    }
  };

  const handleAddPhotos = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const added: LocalPhotoItem[] = [];
    for (let i = 0; i < fileList.length; i += 1) {
      const file = fileList[i];
      if (!file.type.startsWith("image/") && !/\.(jpg|jpeg|png|webp|heic)$/i.test(file.name)) {
        continue;
      }
      const baseName = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
      added.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        caption: baseName || "Zdjęcie z przeglądu",
        room: "",
      });
    }
    if (added.length > 0) {
      setPhotos((prev) => [...prev, ...added]);
      setError(null);
    }
  };

  const handleRemovePhoto = (id: string) => {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleRemoveVideo = (id: string) => {
    setVideos((prev) => prev.filter((v) => v.id !== id));
  };

  const handleUpdatePhotoField = (
    id: string,
    field: "caption" | "room",
    value: string
  ) => {
    setPhotos((prev) =>
      prev.map((p) => (p.id === id ? { ...p, [field]: value } : p))
    );
  };

  const hasAnyMaterial =
    propertyLabel.trim().length > 0 ||
    notesText.trim().length > 0 ||
    rawTranscript.trim().length > 0 ||
    photos.length > 0 ||
    videos.length > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasAnyMaterial) {
      setError("Dodaj przynajmniej nazwę obiektu, transkrypcję, wideo lub zdjęcie.");
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const uploadedPhotos: LiveEvidencePhotoPayload[] = [];
      for (let i = 0; i < photos.length; i += 1) {
        const item = photos[i];
        setProgressText(`Wysyłanie zdjęcia ${i + 1} z ${photos.length}...`);
        const res = await uploadLiveInspectionPhoto(
          item.file,
          item.caption.trim() || `Zdjęcie ${i + 1}`
        );
        uploadedPhotos.push({
          id: item.id,
          room: item.room.trim(),
          caption: res.caption || item.caption.trim() || `Zdjęcie ${i + 1}`,
          url: res.url,
          timestamp: new Date().toLocaleTimeString("pl-PL", {
            hour: "2-digit",
            minute: "2-digit",
          }),
        });
      }

      const uploadedVideos: ManualInspectionVideoPayload[] = [];
      for (let i = 0; i < videos.length; i += 1) {
        const item = videos[i];
        setProgressText(
          `Wysyłanie wideo ${i + 1} z ${videos.length} (${formatBytes(item.file.size)})...`
        );
        const res = await uploadLiveArchiveVideo(item.file);
        uploadedVideos.push({
          name: item.name,
          media_url: res.media_url,
          media_type: res.media_type,
        });
      }

      setProgressText("Tworzenie notatki z przeglądu...");
      const createdNote = await saveManualInspectionReport({
        property_label: propertyLabel.trim(),
        inspection_type: inspectionType,
        notes_text: notesText.trim(),
        raw_transcript: rawTranscript.trim(),
        photos: uploadedPhotos,
        videos: uploadedVideos,
        project_id: projectId,
        is_real_estate: isRealEstate,
      });

      resetForm();
      onCreated(createdNote);
      onClose();
    } catch (err: any) {
      setError(
        err?.message || "Nie udało się utworzyć własnej notatki z przeglądu."
      );
    } finally {
      setIsSaving(false);
      setProgressText(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-3xl bg-white dark:bg-[#1e1f22] rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between bg-slate-50/80 dark:bg-slate-900/50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 flex items-center justify-center">
              <ClipboardPlus className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                  Własna notatka z przeglądu budowlanego
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="w-3 h-3" />
                  Tryb testowy • 0 zł AI
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Wrzuć gotową transkrypcję audio, nagrania wideo i zdjęcia — bez uruchamiania Gemini Live.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={isSaving}
            className="p-2 rounded-full text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors disabled:opacity-40"
            title="Zamknij"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 space-y-5 flex-1">
          {error && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-medium">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* 1. Typ przeglądu */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-2">
              1. Rodzaj przeglądu / odbioru
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {INSPECTION_PROTOCOL_LIST.map((proto) => {
                const selected = inspectionType === proto.id;
                return (
                  <button
                    key={proto.id}
                    type="button"
                    onClick={() => {
                      setInspectionType(proto.id);
                      if (proto.id === "apartment_handover_inspection") {
                        setIsRealEstate(true);
                      }
                    }}
                    className={`text-left p-2.5 rounded-xl border transition-all cursor-pointer ${
                      selected
                        ? "border-amber-500 bg-amber-50/90 dark:bg-amber-950/30 ring-2 ring-amber-500/20"
                        : "border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {proto.shortLabel}
                      </span>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                        {proto.cycle}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {proto.legalBasis}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Obiekt / adres */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                2. Obiekt / Adres nieruchomości
              </label>
              <input
                type="text"
                value={propertyLabel}
                onChange={(e) => setPropertyLabel(e.target.value)}
                placeholder="np. ul. Słoneczna 12, Katowice — dom jednorodzinny"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                Krótka notatka / uwagi wstępne (opcjonalnie)
              </label>
              <input
                type="text"
                value={notesText}
                onChange={(e) => setNotesText(e.target.value)}
                placeholder="np. Przegląd po zimie, widoczne spękania na cokole"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>
          </div>

          {/* 3. Transkrypcja audio z przeglądu */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                <FileText className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>3. Transkrypcja audio z przeglądu</span>
              </label>
              <div className="flex items-center gap-2">
                {rawTranscript.trim().length > 0 && (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {rawTranscript.trim().length.toLocaleString("pl-PL")} znaków
                  </span>
                )}
                <input
                  ref={transcriptFileInputRef}
                  type="file"
                  accept=".txt,.md,.srt,.vtt,text/plain,text/markdown"
                  onChange={handleTranscriptFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => transcriptFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Wczytaj z pliku (.txt/.md)</span>
                </button>
              </div>
            </div>
            <textarea
              rows={6}
              value={rawTranscript}
              onChange={(e) => setRawTranscript(e.target.value)}
              placeholder="Wklej tutaj surową transkrypcję z nagrania audio podczas oględzin lub wczytaj plik tekstowy..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/40 resize-y font-normal leading-relaxed"
            />
          </div>

          {/* 4. Materiały wideo */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                <Film className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>4. Materiały wideo ({videos.length})</span>
              </label>
              <input
                ref={videoFileInputRef}
                type="file"
                accept="video/*"
                multiple
                onChange={(e) => {
                  handleAddVideos(e.target.files);
                  e.target.value = "";
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => videoFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-900/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60 transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Dodaj wideo (.mp4, .mov, .webm)</span>
              </button>
            </div>

            {videos.length === 0 ? (
              <div
                onClick={() => videoFileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleAddVideos(e.dataTransfer.files);
                }}
                className="border-2 border-dashed border-slate-200 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-600 rounded-xl p-4 text-center cursor-pointer transition-colors"
              >
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Kliknij lub przeciągnij pliki wideo z przeglądu (pierwsze wideo będzie głównym odtwarzaczem notatki)
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {videos.map((vid, idx) => (
                  <div
                    key={vid.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Film className="w-4 h-4 text-blue-500 shrink-0" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {vid.name}
                          </span>
                          {idx === 0 && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 shrink-0">
                              Główne
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatBytes(vid.file.size)}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveVideo(vid.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                      title="Usuń wideo"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 5. Zdjęcia z przeglądu */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                <ImageIcon className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>5. Zdjęcia z przeglądu ({photos.length})</span>
              </label>
              <input
                ref={photoFileInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => {
                  handleAddPhotos(e.target.files);
                  e.target.value = "";
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => photoFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Dodaj zdjęcia (.jpg, .png, .webp)</span>
              </button>
            </div>

            {photos.length === 0 ? (
              <div
                onClick={() => photoFileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleAddPhotos(e.dataTransfer.files);
                }}
                className="border-2 border-dashed border-slate-200 dark:border-slate-700 hover:border-emerald-400 dark:hover:border-emerald-600 rounded-xl p-4 text-center cursor-pointer transition-colors"
              >
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Kliknij lub przeciągnij zdjęcia z przeglądu (możesz wybrać wiele plików naraz)
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {photos.map((photo) => (
                  <div
                    key={photo.id}
                    className="flex gap-3 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700"
                  >
                    <img
                      src={photo.previewUrl}
                      alt={photo.caption}
                      className="w-20 h-20 object-cover rounded-lg shrink-0 border border-slate-200 dark:border-slate-700"
                    />
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <input
                        type="text"
                        value={photo.caption}
                        onChange={(e) =>
                          handleUpdatePhotoField(photo.id, "caption", e.target.value)
                        }
                        placeholder="Opis zdjęcia..."
                        className="w-full px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                      <input
                        type="text"
                        value={photo.room}
                        onChange={(e) =>
                          handleUpdatePhotoField(photo.id, "room", e.target.value)
                        }
                        placeholder="Element / pomieszczenie (opcjonalnie)"
                        className="w-full px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] text-slate-400">
                          {formatBytes(photo.file.size)}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemovePhoto(photo.id)}
                          className="text-[11px] font-semibold text-rose-600 hover:underline flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" />
                          Usuń
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Opcjonalna flaga Nieruchomość (AgentOS) */}
          <div className="pt-1 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setIsRealEstate((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer border ${
                isRealEstate
                  ? "bg-blue-600 text-white border-blue-600"
                  : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200/70"
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>
                {isRealEstate
                  ? "Oznaczono jako Pośrednictwo (AgentOS) ✓"
                  : "Oznacz jako Pośrednictwo (opcjonalnie)"}
              </span>
            </button>
          </div>
        </form>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/50 flex items-center justify-between gap-3">
          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 min-w-0">
            {isSaving && progressText ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-amber-600 shrink-0" />
                <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                  {progressText}
                </span>
              </>
            ) : (
              <span>Zapis trafia bezpośrednio do notatek i działa z generatorem protokołów.</span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleClose}
              disabled={isSaving}
              className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors disabled:opacity-40"
            >
              Anuluj
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={isSaving || !hasAnyMaterial}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white shadow-sm transition-colors cursor-pointer"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Zapisywanie...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Utwórz notatkę z przeglądu</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
