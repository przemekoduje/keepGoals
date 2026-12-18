import React, { useEffect, useRef, useState } from "react";
import {
  Upload,
  FileText,
  FileSpreadsheet,
  Image as ImageIcon,
  FileCheck2,
  Bookmark,
  Trash2,
  Check,
  Loader2,
  Sparkles,
  ChevronDown,
  ChevronUp,
  FolderOpen,
  ExternalLink,
  AlertCircle,
  ClipboardCheck,
  Camera,
  X,
  Lock,
  RefreshCw,
} from "lucide-react";
import {
  uploadLiveInspectionPhoto,
  type InspectionProtocolType,
  type NoteSourceFile,
  type SourceCategory,
  type SourceScope,
} from "../services/api";
import {
  INSPECTION_PROTOCOL_LIST,
  getProtocolMeta,
} from "../services/inspectionTemplate";
import type { DocumentHeading } from "./MarkdownRenderer";

export const CATEGORY_OPTIONS: { value: SourceCategory; label: string; short: string }[] = [
  { value: "previous_protocol", label: "Poprzedni protokół", short: "Poprz. protokół" },
  { value: "template", label: "Wzór dokumentu", short: "Wzór" },
  { value: "project_pdf", label: "Projekt / PDF", short: "Projekt PDF" },
  { value: "photo", label: "Dodatkowe zdjęcie", short: "Zdjęcie" },
  { value: "other", label: "Inny załącznik", short: "Załącznik" },
];

export interface GenerateProtocolOptions {
  document_type: InspectionProtocolType;
  inspector_name: string;
  license_number: string;
  inspection_date: string;
  property_address: string;
  protocol_number: string;
  cover_photo_url: string;
  device_info: string;
  extra_param: string;
  custom_instructions: string;
}

interface NoteSourcesPanelProps {
  noteSources: NoteSourceFile[];
  globalTemplates: NoteSourceFile[];
  isLoadingSources: boolean;
  isUploading: boolean;
  uploadError: string | null;
  onUploadFiles: (
    files: FileList | File[],
    scope: SourceScope,
    templateForType?: InspectionProtocolType | null
  ) => Promise<void>;
  onToggleInclude: (source: NoteSourceFile) => Promise<void>;
  onChangeCategory: (source: NoteSourceFile, category: SourceCategory) => Promise<void>;
  onChangeTemplateTarget: (
    source: NoteSourceFile,
    targetType: InspectionProtocolType | ""
  ) => Promise<void>;
  onToggleScope: (source: NoteSourceFile) => Promise<void>;
  onDeleteSource: (source: NoteSourceFile) => Promise<void>;
  onCompileBlueprint?: (source: NoteSourceFile) => Promise<NoteSourceFile | void>;
  onSaveBlueprint?: (source: NoteSourceFile, markdown: string) => Promise<NoteSourceFile | void>;
  onPreviewImage: (src: string, alt?: string) => void;
  // Document generator
  selectedProtocolType: InspectionProtocolType;
  onChangeProtocolType: (type: InspectionProtocolType) => void;
  isGenerating: boolean;
  generateError: string | null;
  onGenerateProtocol: (options: GenerateProtocolOptions) => Promise<void>;
  defaultPropertyTitle?: string;
  notePhotos?: { src: string; alt: string }[];
  // Optional TOC
  headings?: DocumentHeading[];
  activeHeadingId?: string | null;
  onSelectHeading?: (id: string) => void;
  checklistStats?: { done: number; total: number };
}

interface SavedProtocolProfile {
  inspector_name: string;
  license_number: string;
  device_info: string;
  extra_param: string;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const STORAGE_PROFILES_KEY = "keepgoals_inspector_profiles_v2";
const LEGACY_PROFILE_KEY = "keepgoals_inspector_profile_v1";

function loadProfileForProtocol(protocolType: InspectionProtocolType): SavedProtocolProfile {
  try {
    const raw = localStorage.getItem(STORAGE_PROFILES_KEY);
    if (raw) {
      const map = JSON.parse(raw);
      if (map && map[protocolType]) {
        return {
          inspector_name: map[protocolType].inspector_name || "",
          license_number: map[protocolType].license_number || "",
          device_info: map[protocolType].device_info || "",
          extra_param: map[protocolType].extra_param || "",
        };
      }
    }
    // Fallback to legacy v1 for building inspections
    const legacyRaw = localStorage.getItem(LEGACY_PROFILE_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw);
      return {
        inspector_name: legacy.inspector_name || "",
        license_number:
          protocolType === "annual_building_inspection" ||
          protocolType === "five_year_building_inspection"
            ? legacy.license_number || ""
            : "",
        device_info: "",
        extra_param: "",
      };
    }
  } catch {}
  return { inspector_name: "", license_number: "", device_info: "", extra_param: "" };
}

function saveProfileForProtocol(
  protocolType: InspectionProtocolType,
  profile: SavedProtocolProfile
) {
  try {
    const raw = localStorage.getItem(STORAGE_PROFILES_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[protocolType] = profile;
    localStorage.setItem(STORAGE_PROFILES_KEY, JSON.stringify(map));
  } catch {}
}

export const NoteSourcesPanel: React.FC<NoteSourcesPanelProps> = ({
  noteSources,
  globalTemplates,
  isLoadingSources,
  isUploading,
  uploadError,
  onUploadFiles,
  onToggleInclude,
  onChangeCategory,
  onChangeTemplateTarget,
  onToggleScope,
  onDeleteSource,
  onCompileBlueprint,
  onSaveBlueprint,
  onPreviewImage,
  selectedProtocolType,
  onChangeProtocolType,
  isGenerating,
  generateError,
  onGenerateProtocol,
  defaultPropertyTitle = "",
  notePhotos = [],
  headings = [],
  activeHeadingId,
  onSelectHeading,
  checklistStats,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const coverPhotoInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadAsGlobalTemplate, setUploadAsGlobalTemplate] = useState(false);
  const [showGenOptions, setShowGenOptions] = useState(true);
  const [showToc, setShowToc] = useState(true);

  const protocolMeta = getProtocolMeta(selectedProtocolType);

  const initialProfile = loadProfileForProtocol(selectedProtocolType);
  const [inspectorName, setInspectorName] = useState(initialProfile.inspector_name);
  const [licenseNumber, setLicenseNumber] = useState(initialProfile.license_number);
  const [deviceInfo, setDeviceInfo] = useState(initialProfile.device_info);
  const [extraParam, setExtraParam] = useState(initialProfile.extra_param);
  const [propertyAddress, setPropertyAddress] = useState(defaultPropertyTitle);
  const [protocolNumber, setProtocolNumber] = useState("");
  const [coverPhotoUrl, setCoverPhotoUrl] = useState("");
  const [isUploadingCoverPhoto, setIsUploadingCoverPhoto] = useState(false);
  const [coverPhotoError, setCoverPhotoError] = useState<string | null>(null);
  const [compilingSourceId, setCompilingSourceId] = useState<string | null>(null);
  const [blueprintModalSource, setBlueprintModalSource] = useState<NoteSourceFile | null>(null);
  const [blueprintDraft, setBlueprintDraft] = useState("");
  const [isSavingBlueprint, setIsSavingBlueprint] = useState(false);
  const [blueprintModalError, setBlueprintModalError] = useState<string | null>(null);
  const [inspectionDate, setInspectionDate] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [customInstructions, setCustomInstructions] = useState("");

  // Dostępne zdjęcia z notatki oraz ze źródeł (do szybkiego wyboru jako miniatura tytułowa)
  const availablePhotos = React.useMemo(() => {
    const list: { url: string; label: string }[] = [];
    const seen = new Set<string>();
    for (const p of notePhotos) {
      if (p.src && !seen.has(p.src)) {
        list.push({ url: p.src, label: p.alt || "Zdjęcie z notatki" });
        seen.add(p.src);
      }
    }
    for (const s of noteSources) {
      const isImg =
        (s.mime_type || "").toLowerCase().startsWith("image/") ||
        /\.(jpg|jpeg|png|webp|heic)$/i.test(s.name || "");
      if (isImg && s.url && !seen.has(s.url)) {
        list.push({ url: s.url, label: s.name || "Zdjęcie źródłowe" });
        seen.add(s.url);
      }
    }
    return list;
  }, [notePhotos, noteSources]);

  const handleCoverPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingCoverPhoto(true);
    setCoverPhotoError(null);
    try {
      const res = await uploadLiveInspectionPhoto(
        file,
        propertyAddress.trim() || "Zdjęcie tytułowe obiektu"
      );
      if (res?.url) {
        setCoverPhotoUrl(res.url);
      }
    } catch (err: any) {
      setCoverPhotoError(err?.message || "Nie udało się wgrać zdjęcia tytułowego.");
    } finally {
      setIsUploadingCoverPhoto(false);
      e.target.value = "";
    }
  };

  // Load saved profile whenever the user switches protocol type
  useEffect(() => {
    const p = loadProfileForProtocol(selectedProtocolType);
    setInspectorName(p.inspector_name);
    setLicenseNumber(p.license_number);
    setDeviceInfo(p.device_info);
    setExtraParam(p.extra_param);
  }, [selectedProtocolType]);

  const isSourceApplicable = (s: NoteSourceFile) =>
    !(
      s.category === "template" &&
      s.template_for_type &&
      s.template_for_type !== selectedProtocolType
    );

  const activeSourcesForCurrent = [...noteSources, ...globalTemplates].filter(
    (s) => s.include_in_ai && isSourceApplicable(s)
  );
  const totalSelectedSources = activeSourcesForCurrent.length;

  const activeTemplate = activeSourcesForCurrent.find((s) => s.category === "template");

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      onUploadFiles(
        e.target.files,
        uploadAsGlobalTemplate ? "global_template" : "note",
        uploadAsGlobalTemplate ? selectedProtocolType : null
      );
      e.target.value = "";
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onUploadFiles(
        e.dataTransfer.files,
        uploadAsGlobalTemplate ? "global_template" : "note",
        uploadAsGlobalTemplate ? selectedProtocolType : null
      );
    }
  };

  const handleGenerateClick = async () => {
    saveProfileForProtocol(selectedProtocolType, {
      inspector_name: inspectorName.trim(),
      license_number: licenseNumber.trim(),
      device_info: deviceInfo.trim(),
      extra_param: extraParam.trim(),
    });

    await onGenerateProtocol({
      document_type: selectedProtocolType,
      inspector_name: inspectorName.trim(),
      license_number: licenseNumber.trim(),
      inspection_date: inspectionDate,
      property_address: propertyAddress.trim(),
      protocol_number: protocolNumber.trim(),
      cover_photo_url: coverPhotoUrl.trim(),
      device_info: deviceInfo.trim(),
      extra_param: extraParam.trim(),
      custom_instructions: customInstructions.trim(),
    });
  };

  const renderFileIcon = (source: NoteSourceFile) => {
    const mime = (source.mime_type || "").toLowerCase();
    const name = (source.name || "").toLowerCase();
    if (mime.startsWith("image/") || /\.(jpg|jpeg|png|webp|heic)$/i.test(name)) {
      return (
        <img
          src={source.url}
          alt={source.name}
          className="w-7 h-7 rounded-md object-cover border border-neutral-200 dark:border-neutral-700 shrink-0 bg-neutral-100"
        />
      );
    }
    if (source.category === "template") {
      return (
        <div className="w-7 h-7 rounded-md bg-[#20808D]/12 text-[#20808D] flex items-center justify-center shrink-0">
          <FileCheck2 className="w-3.5 h-3.5" />
        </div>
      );
    }
    if (mime === "application/pdf" || name.endsWith(".pdf")) {
      return (
        <div className="w-7 h-7 rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
          <FileText className="w-3.5 h-3.5" />
        </div>
      );
    }
    if (name.endsWith(".docx") || name.endsWith(".doc") || name.endsWith(".csv")) {
      return (
        <div className="w-7 h-7 rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
          <FileSpreadsheet className="w-3.5 h-3.5" />
        </div>
      );
    }
    return (
      <div className="w-7 h-7 rounded-md bg-neutral-200/70 dark:bg-neutral-800 text-neutral-500 flex items-center justify-center shrink-0">
        <ImageIcon className="w-3.5 h-3.5" />
      </div>
    );
  };

  const renderSourceRow = (source: NoteSourceFile) => {
    const isImage =
      (source.mime_type || "").toLowerCase().startsWith("image/") ||
      /\.(jpg|jpeg|png|webp)$/i.test(source.name);
    const applicable = isSourceApplicable(source);
    const isTemplate = source.category === "template" || source.scope === "global_template";

    return (
      <div
        key={`${source.scope}-${source.id}`}
        className={`group rounded-xl border px-2.5 py-2 transition-colors ${
          source.include_in_ai && applicable
            ? "bg-white dark:bg-[#1D1E1E] border-neutral-200/90 dark:border-neutral-800"
            : "bg-neutral-50/60 dark:bg-neutral-900/30 border-neutral-200/50 dark:border-neutral-800/50 opacity-55"
        }`}
        title={
          !applicable
            ? `Ten wzór jest przypisany do: ${getProtocolMeta(source.template_for_type).shortLabel} (pominięty przy: ${protocolMeta.shortLabel})`
            : undefined
        }
      >
        <div className="flex items-start gap-2">
          {/* Include-in-AI Checkbox */}
          <button
            type="button"
            onClick={() => onToggleInclude(source)}
            className={`mt-1 w-4 h-4 rounded-[4px] border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              source.include_in_ai
                ? "bg-[#20808D] border-[#20808D] text-white"
                : "bg-white dark:bg-neutral-900 border-neutral-300 dark:border-neutral-600 hover:border-[#20808D]"
            }`}
            title={
              source.include_in_ai
                ? "Uwzględniany w analizie AI (kliknij, aby wyłączyć)"
                : "Wyłączony z analizy AI (kliknij, aby włączyć)"
            }
          >
            {source.include_in_ai && <Check className="w-3 h-3 stroke-[3]" />}
          </button>

          {/* Thumbnail / Icon */}
          <button
            type="button"
            onClick={() => {
              if (isImage) {
                onPreviewImage(source.url, source.name);
              } else if (source.url) {
                window.open(source.url, "_blank", "noopener,noreferrer");
              }
            }}
            className="shrink-0 cursor-pointer"
            title="Otwórz podgląd pliku"
          >
            {renderFileIcon(source)}
          </button>

          {/* Name & Controls */}
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => {
                if (isImage) {
                  onPreviewImage(source.url, source.name);
                } else if (source.url) {
                  window.open(source.url, "_blank", "noopener,noreferrer");
                }
              }}
              className="block w-full text-left text-xs font-medium text-neutral-800 dark:text-neutral-100 hover:text-[#20808D] truncate cursor-pointer"
              title={source.name}
            >
              {source.name}
            </button>

            <div className="mt-1 flex items-center justify-between gap-1">
              <select
                value={source.category}
                onChange={(e) => onChangeCategory(source, e.target.value as SourceCategory)}
                className="text-[11px] bg-neutral-100 dark:bg-neutral-800/90 text-neutral-600 dark:text-neutral-300 rounded-md px-1.5 py-0.5 border-none outline-none cursor-pointer max-w-[120px] truncate"
                title="Rola pliku dla AI"
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.short}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                {source.size_bytes > 0 && (
                  <span className="text-[10px] text-neutral-400 mr-1 hidden xl:inline">
                    {formatBytes(source.size_bytes)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onToggleScope(source)}
                  className={`p-1 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer ${
                    source.scope === "global_template"
                      ? "text-[#20808D]"
                      : "text-neutral-400 hover:text-[#20808D]"
                  }`}
                  title={
                    source.scope === "global_template"
                      ? "Przenieś tylko do tej notatki"
                      : "Zapisz jako wspólny wzór dla wszystkich przeglądów"
                  }
                >
                  <Bookmark
                    className={`w-3 h-3 ${source.scope === "global_template" ? "fill-current" : ""}`}
                  />
                </button>
                {source.url && (
                  <a
                    href={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-1 rounded text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    title="Otwórz plik"
                  >
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => onDeleteSource(source)}
                  className="p-1 rounded text-neutral-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                  title="Usuń plik"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>

            {/* Template-to-protocol binding dropdown & Frozen Blueprint controls */}
            {isTemplate && (
              <div className="mt-1.5 space-y-1.5">
                <div className="flex items-center gap-1">
                  <span className="text-[10px] text-neutral-400 shrink-0">Dla:</span>
                  <select
                    value={source.template_for_type || ""}
                    onChange={(e) =>
                      onChangeTemplateTarget(
                        source,
                        e.target.value as InspectionProtocolType | ""
                      )
                    }
                    className={`text-[10px] rounded px-1.5 py-0.5 border outline-none cursor-pointer flex-1 min-w-0 truncate ${
                      source.template_for_type === selectedProtocolType
                        ? "bg-[#20808D]/10 border-[#20808D]/40 text-[#20808D] dark:text-[#2AB3C6] font-medium"
                        : "bg-neutral-50 dark:bg-neutral-900 border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300"
                    }`}
                    title="Przypisz wzór do konkretnego typu przeglądu"
                  >
                    <option value="">Wszystkie typy</option>
                    {INSPECTION_PROTOCOL_LIST.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.shortLabel}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Frozen Blueprint status & trigger */}
                {onCompileBlueprint && (
                  <div className="flex items-center justify-between gap-1">
                    {source.has_blueprint ? (
                      <>
                        <span
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400"
                          title="Układ tego wzoru jest zamrożony — każdy protokół będzie w 100% powtarzalny"
                        >
                          <Lock className="w-2.5 h-2.5" />
                          <span>Zamrożony ({source.blueprint_fields_count || 0} pól)</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setBlueprintModalSource(source);
                            setBlueprintDraft(source.blueprint_markdown || "");
                            setBlueprintModalError(null);
                          }}
                          className="text-[10px] font-medium text-[#20808D] hover:underline cursor-pointer"
                        >
                          Podgląd / Edytuj
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={compilingSourceId === source.id}
                        onClick={async () => {
                          setCompilingSourceId(source.id);
                          try {
                            const updated = await onCompileBlueprint(source);
                            if (updated && updated.blueprint_markdown) {
                              setBlueprintModalSource(updated);
                              setBlueprintDraft(updated.blueprint_markdown);
                              setBlueprintModalError(null);
                            }
                          } finally {
                            setCompilingSourceId(null);
                          }
                        }}
                        className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#20808D] hover:underline cursor-pointer disabled:opacity-50"
                        title="Zamroź układ tego wzoru raz, aby każdy kolejny protokół był w 100% powtarzalny (wykonuje się też automatycznie przy 1. generowaniu)"
                      >
                        {compilingSourceId === source.id ? (
                          <>
                            <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            <span>Zamrażanie układu...</span>
                          </>
                        ) : (
                          <>
                            <Lock className="w-2.5 h-2.5" />
                            <span>Zamroź i zatwierdź układ wzoru</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full text-neutral-800 dark:text-neutral-100">
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* SECTION 1: SOURCES FOR AI */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <FolderOpen className="w-3.5 h-3.5 text-[#20808D]" />
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Źródła dla AI
              </h2>
            </div>
            <span className="text-[11px] font-medium text-neutral-400">
              {totalSelectedSources} aktyw.
            </span>
          </div>

          {/* Drag & Drop Upload Box */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => !isUploading && fileInputRef.current?.click()}
            className={`rounded-xl border border-dashed p-3 text-center transition-colors cursor-pointer ${
              isDragging
                ? "border-[#20808D] bg-[#20808D]/8"
                : "border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#1D1E1E] hover:border-[#20808D]/70"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.txt,.md,.csv,image/*"
              onChange={handleFileChange}
              className="hidden"
            />
            {isUploading ? (
              <div className="flex items-center justify-center gap-2 py-1 text-xs font-medium text-[#20808D]">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Przesyłanie plików...</span>
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center justify-center gap-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200">
                  <Upload className="w-3.5 h-3.5 text-[#20808D]" />
                  <span>Dodaj pliki źródłowe</span>
                </div>
                <p className="text-[11px] text-neutral-400 leading-tight">
                  PDF, zdjęcia, DOCX, wzory protokołów
                </p>
              </div>
            )}
          </div>

          {/* Toggle: upload as reusable global template */}
          <label className="flex items-center gap-2 text-[11px] text-neutral-500 dark:text-neutral-400 cursor-pointer select-none px-0.5">
            <input
              type="checkbox"
              checked={uploadAsGlobalTemplate}
              onChange={(e) => setUploadAsGlobalTemplate(e.target.checked)}
              className="rounded border-neutral-300 dark:border-neutral-600 accent-[#20808D] w-3.5 h-3.5 cursor-pointer"
            />
            <span>Zapisz jako wspólny wzór ({protocolMeta.shortLabel})</span>
          </label>

          {uploadError && (
            <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-[11px] text-rose-700 dark:text-rose-300 flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{uploadError}</span>
            </div>
          )}

          {isLoadingSources ? (
            <div className="flex items-center gap-2 text-xs text-neutral-400 py-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Wczytywanie źródeł...</span>
            </div>
          ) : (
            <div className="space-y-3">
              {noteSources.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400 px-0.5">
                    Pliki tego przeglądu ({noteSources.length})
                  </div>
                  <div className="space-y-1.5">{noteSources.map(renderSourceRow)}</div>
                </div>
              )}

              {globalTemplates.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#20808D] dark:text-[#2AB3C6] px-0.5 flex items-center gap-1">
                    <Bookmark className="w-3 h-3 fill-current" />
                    <span>Wspólne wzory ({globalTemplates.length})</span>
                  </div>
                  <div className="space-y-1.5">{globalTemplates.map(renderSourceRow)}</div>
                </div>
              )}

              {noteSources.length === 0 && globalTemplates.length === 0 && (
                <p className="text-[11px] text-neutral-400 dark:text-neutral-500 leading-relaxed px-0.5">
                  Wrzuć poprzednie protokoły, projekty PDF, zdjęcia miernika/obiektu albo własny
                  wzór dokumentu — AI użyje ich w wybranym protokole.
                </p>
              )}
            </div>
          )}
        </section>

        {/* SECTION 2: FINAL DOCUMENT GENERATOR (5 STATUTORY PROTOCOLS) */}
        <section className="pt-4 border-t border-neutral-200/80 dark:border-neutral-800 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <ClipboardCheck className="w-3.5 h-3.5 text-[#20808D]" />
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Dokument końcowy AI
              </h2>
            </div>
            <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-[#20808D]/10 text-[#20808D] dark:text-[#2AB3C6]">
              {protocolMeta.cycle}
            </span>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#1D1E1E] border border-neutral-200/90 dark:border-neutral-800 p-3 space-y-2.5">
            {/* Protocol Type Selector */}
            <div className="space-y-1">
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                Typ protokołu (Prawo budowlane)
              </label>
              <select
                value={selectedProtocolType}
                onChange={(e) =>
                  onChangeProtocolType(e.target.value as InspectionProtocolType)
                }
                className="w-full px-2.5 py-2 text-xs font-semibold rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 outline-none focus:border-[#20808D] cursor-pointer"
              >
                {INSPECTION_PROTOCOL_LIST.map((proto) => (
                  <option key={proto.id} value={proto.id}>
                    {proto.label}
                  </option>
                ))}
              </select>
              <div className="text-[11px] text-neutral-400 leading-snug">
                {protocolMeta.legalBasis}
              </div>
            </div>

            <div className="text-[11px] text-neutral-500 dark:text-neutral-400 space-y-1 pt-0.5">
              <div className="flex items-center justify-between">
                <span>Kontekst dla AI:</span>
                <span className="font-medium text-neutral-700 dark:text-neutral-200">
                  Notatka + {totalSelectedSources}{" "}
                  {totalSelectedSources === 1 ? "plik" : "pliki"}
                </span>
              </div>
              {activeTemplate ? (
                <div className="text-[11px] text-[#20808D] dark:text-[#2AB3C6] truncate">
                  ✓ Wzór: {activeTemplate.name}
                </div>
              ) : (
                <div className="text-[11px] text-neutral-400">
                  Ustawowy wzór domyślny ({protocolMeta.shortLabel})
                </div>
              )}
            </div>

            {/* Expandable Per-Type Inspector & Device Details */}
            <button
              type="button"
              onClick={() => setShowGenOptions(!showGenOptions)}
              className="w-full flex items-center justify-between text-[11px] font-medium text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 py-1 cursor-pointer"
            >
              <span>
                {protocolMeta.hasDeviceField
                  ? "Dane protokołu, miernik i uwagi"
                  : "Dane protokołu, nr i miniatura"}
              </span>
              {showGenOptions ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>

            {showGenOptions && (
              <div className="space-y-2 pt-1">
                <div>
                  <label className="block text-[10px] text-neutral-400 mb-0.5">
                    Nr protokołu
                  </label>
                  <input
                    type="text"
                    value={protocolNumber}
                    onChange={(e) => setProtocolNumber(e.target.value)}
                    placeholder="np. PB/01/2026"
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 outline-none focus:border-[#20808D]"
                  />
                </div>

                <div>
                  <label className="block text-[10px] text-neutral-400 mb-0.5">
                    Adres / nazwa obiektu
                  </label>
                  <input
                    type="text"
                    value={propertyAddress}
                    onChange={(e) => setPropertyAddress(e.target.value)}
                    placeholder="np. Gliwice, ul. Ordona 5"
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 outline-none focus:border-[#20808D]"
                  />
                </div>

                {/* Zdjęcie tytułowe (miniatura pod adresem i nr protokołu) */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[10px] text-neutral-400">
                      Zdjęcie na stronę tytułową (miniatura)
                    </label>
                    {coverPhotoUrl && (
                      <button
                        type="button"
                        onClick={() => setCoverPhotoUrl("")}
                        className="text-[10px] text-rose-500 hover:underline cursor-pointer flex items-center gap-0.5"
                        title="Usuń miniaturę tytułową"
                      >
                        <X className="w-3 h-3" />
                        <span>Usuń</span>
                      </button>
                    )}
                  </div>

                  <input
                    ref={coverPhotoInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleCoverPhotoUpload}
                    className="hidden"
                  />

                  {coverPhotoUrl ? (
                    <div className="rounded-lg border border-[#20808D]/40 bg-[#20808D]/5 p-1.5 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          onPreviewImage(
                            coverPhotoUrl,
                            propertyAddress.trim() || "Zdjęcie tytułowe"
                          )
                        }
                        className="shrink-0 cursor-pointer"
                        title="Powiększ zdjęcie tytułowe"
                      >
                        <img
                          src={coverPhotoUrl}
                          alt="Miniatura tytułowa"
                          className="w-12 h-12 rounded-md object-cover border border-neutral-200 dark:border-neutral-700"
                        />
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-medium text-[#20808D] dark:text-[#2AB3C6] leading-tight">
                          Wybrano na stronę tytułową
                        </div>
                        <button
                          type="button"
                          onClick={() => coverPhotoInputRef.current?.click()}
                          disabled={isUploadingCoverPhoto}
                          className="mt-1 text-[10px] font-medium text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 underline cursor-pointer"
                        >
                          {isUploadingCoverPhoto ? "Wgrywanie..." : "Wgraj inne zdjęcie"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => coverPhotoInputRef.current?.click()}
                      disabled={isUploadingCoverPhoto}
                      className="w-full flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 hover:border-[#20808D] text-[11px] font-medium text-neutral-600 dark:text-neutral-300 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isUploadingCoverPhoto ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#20808D]" />
                          <span>Wgrywanie zdjęcia...</span>
                        </>
                      ) : (
                        <>
                          <Camera className="w-3.5 h-3.5 text-[#20808D]" />
                          <span>Wgraj zdjęcie tytułowe</span>
                        </>
                      )}
                    </button>
                  )}

                  {coverPhotoError && (
                    <p className="mt-1 text-[10px] text-rose-500">{coverPhotoError}</p>
                  )}

                  {availablePhotos.length > 0 && (
                    <div className="mt-1.5">
                      <div className="text-[10px] text-neutral-400 mb-1">
                        Lub wybierz ze zdjęć notatki:
                      </div>
                      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                        {availablePhotos.slice(0, 8).map((p) => {
                          const isSelected = coverPhotoUrl === p.url;
                          return (
                            <button
                              key={p.url}
                              type="button"
                              onClick={() => setCoverPhotoUrl(p.url)}
                              title={p.label}
                              className={`relative shrink-0 rounded-md overflow-hidden border-2 transition-all cursor-pointer ${
                                isSelected
                                  ? "border-[#20808D] ring-1 ring-[#20808D]"
                                  : "border-transparent hover:border-neutral-400 opacity-80 hover:opacity-100"
                              }`}
                            >
                              <img
                                src={p.url}
                                alt={p.label}
                                className="w-9 h-9 object-cover"
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-[10px] text-neutral-400 mb-0.5">
                    Osoba kontrolująca
                  </label>
                  <input
                    type="text"
                    value={inspectorName}
                    onChange={(e) => setInspectorName(e.target.value)}
                    placeholder={protocolMeta.inspectorPlaceholder}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 outline-none focus:border-[#20808D]"
                  />
                </div>

                <div>
                  <label className="block text-[10px] text-neutral-400 mb-0.5">
                    {protocolMeta.licenseLabel}
                  </label>
                  <input
                    type="text"
                    value={licenseNumber}
                    onChange={(e) => setLicenseNumber(e.target.value)}
                    placeholder={protocolMeta.licensePlaceholder}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 outline-none focus:border-[#20808D]"
                  />
                </div>

                {protocolMeta.hasDeviceField && (
                  <div>
                    <label className="block text-[10px] text-neutral-400 mb-0.5">
                      {protocolMeta.deviceLabel}
                    </label>
                    <input
                      type="text"
                      value={deviceInfo}
                      onChange={(e) => setDeviceInfo(e.target.value)}
                      placeholder={protocolMeta.devicePlaceholder}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 outline-none focus:border-[#20808D]"
                    />
                  </div>
                )}

                {protocolMeta.extraParamLabel && (
                  <div>
                    <label className="block text-[10px] text-neutral-400 mb-0.5">
                      {protocolMeta.extraParamLabel}
                    </label>
                    <input
                      type="text"
                      value={extraParam}
                      onChange={(e) => setExtraParam(e.target.value)}
                      placeholder={protocolMeta.extraParamPlaceholder}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 outline-none focus:border-[#20808D]"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[10px] text-neutral-400 mb-0.5">
                    Data kontroli
                  </label>
                  <input
                    type="date"
                    value={inspectionDate}
                    onChange={(e) => setInspectionDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 outline-none focus:border-[#20808D]"
                  />
                </div>

                <div>
                  <label className="block text-[10px] text-neutral-400 mb-0.5">
                    Dodatkowe wytyczne (opcjonalnie)
                  </label>
                  <textarea
                    rows={2}
                    value={customInstructions}
                    onChange={(e) => setCustomInstructions(e.target.value)}
                    placeholder="np. szczególne uwagi, zalecenia inwestora..."
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 outline-none focus:border-[#20808D] resize-none"
                  />
                </div>
              </div>
            )}

            {generateError && (
              <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-[11px] text-rose-700 dark:text-rose-300">
                {generateError}
              </div>
            )}

            <button
              type="button"
              onClick={handleGenerateClick}
              disabled={isGenerating}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#20808D] hover:bg-[#1a6b76] disabled:opacity-60 text-white text-xs font-medium transition-colors cursor-pointer"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Analizuję źródła i piszę...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Generuj: {protocolMeta.shortLabel}</span>
                </>
              )}
            </button>
          </div>
        </section>

        {/* SECTION 3: COLLAPSIBLE TABLE OF CONTENTS */}
        {headings.length >= 2 && onSelectHeading && (
          <section className="pt-4 border-t border-neutral-200/80 dark:border-neutral-800">
            <button
              type="button"
              onClick={() => setShowToc(!showToc)}
              className="w-full flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 mb-2 px-0.5 cursor-pointer"
            >
              <span>Spis treści</span>
              {showToc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            {showToc && (
              <nav className="space-y-0.5">
                {headings.map((h) => {
                  const isActive = activeHeadingId === h.id;
                  return (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => onSelectHeading(h.id)}
                      className={`w-full text-left py-1 rounded-lg text-xs leading-snug transition-colors cursor-pointer truncate ${
                        h.level === 3 ? "pl-4 pr-2" : "px-2"
                      } ${
                        isActive
                          ? "text-[#20808D] dark:text-[#2AB3C6] font-medium bg-[#20808D]/8"
                          : "text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-200/50 dark:hover:bg-neutral-800/50"
                      }`}
                      title={h.text}
                    >
                      {h.text}
                    </button>
                  );
                })}
              </nav>
            )}
          </section>
        )}

        {/* Checklist mini-progress */}
        {checklistStats && checklistStats.total > 0 && (
          <div className="pt-3 border-t border-neutral-200/70 dark:border-neutral-800 px-0.5">
            <div className="flex items-center justify-between text-[11px] text-neutral-500 dark:text-neutral-400 mb-1.5">
              <span>Lista kontrolna</span>
              <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                {checklistStats.done}/{checklistStats.total}
              </span>
            </div>
            <div className="h-1.5 bg-neutral-200/70 dark:bg-neutral-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#20808D] rounded-full transition-all duration-300"
                style={{
                  width: `${Math.round((checklistStats.done / checklistStats.total) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Modal podglądu / zatwierdzenia zamrożonego szablonu (Blueprint) */}
      {blueprintModalSource && (
        <div
          className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !isSavingBlueprint && setBlueprintModalSource(null)}
        >
          <div
            className="w-full max-w-3xl max-h-[88vh] bg-white dark:bg-[#1D1E1E] rounded-2xl border border-neutral-200 dark:border-neutral-700 shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-[#20808D] shrink-0" />
                  <h3 className="text-sm font-bold text-neutral-900 dark:text-white truncate">
                    Zamrożony układ wzoru: {blueprintModalSource.name}
                  </h3>
                </div>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                  Każdy protokół generowany z tego wzoru będzie w 100% odtwarzał ten układ — AI wypełni wyłącznie pola w nawiasach {"{...}"}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBlueprintModalSource(null)}
                className="p-1.5 rounded-lg text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 flex-1 overflow-y-auto space-y-2">
              {blueprintModalError && (
                <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                  {blueprintModalError}
                </div>
              )}
              <textarea
                rows={18}
                value={blueprintDraft}
                onChange={(e) => setBlueprintDraft(e.target.value)}
                className="w-full p-3 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs font-mono leading-relaxed text-neutral-800 dark:text-neutral-100 outline-none focus:border-[#20808D] resize-y"
              />
            </div>

            <div className="px-5 py-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2 bg-neutral-50/70 dark:bg-neutral-900/40">
              {onCompileBlueprint ? (
                <button
                  type="button"
                  disabled={compilingSourceId === blueprintModalSource.id || isSavingBlueprint}
                  onClick={async () => {
                    setCompilingSourceId(blueprintModalSource.id);
                    setBlueprintModalError(null);
                    try {
                      const updated = await onCompileBlueprint(blueprintModalSource);
                      if (updated) {
                        setBlueprintModalSource(updated);
                        setBlueprintDraft(updated.blueprint_markdown || "");
                      }
                    } catch (err: any) {
                      setBlueprintModalError(err?.message || "Nie udało się przekompilować wzoru.");
                    } finally {
                      setCompilingSourceId(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:border-[#20808D] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${compilingSourceId === blueprintModalSource.id ? "animate-spin" : ""}`} />
                  <span>Przekompiluj z oryginalnego pliku</span>
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBlueprintModalSource(null)}
                  disabled={isSavingBlueprint}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer"
                >
                  Zamknij
                </button>
                {onSaveBlueprint && (
                  <button
                    type="button"
                    disabled={isSavingBlueprint || !blueprintDraft.trim()}
                    onClick={async () => {
                      setIsSavingBlueprint(true);
                      setBlueprintModalError(null);
                      try {
                        await onSaveBlueprint(blueprintModalSource, blueprintDraft);
                        setBlueprintModalSource(null);
                      } catch (err: any) {
                        setBlueprintModalError(err?.message || "Nie udało się zapisać szablonu.");
                      } finally {
                        setIsSavingBlueprint(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#20808D] hover:bg-[#1a6b76] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {isSavingBlueprint ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Zapisywanie...</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Zatwierdź układ wzoru</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
