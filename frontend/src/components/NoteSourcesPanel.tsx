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
import { GoogleDriveImportModal } from "./GoogleDriveImportModal";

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
  /** False dla zwykłych notatek / notatek głosowych (ukrywa generator protokołów budowlanych) */
  isInspectionMode?: boolean;
  /** Opcjonalna karta przypięta na samym dole lewej kolumny (np. Pośrednictwo Nieruchomości) */
  footerSlot?: React.ReactNode;
  /** Ponowna analiza całej notatki z uwzględnieniem dołączonych załączników */
  onReanalyzeWithSources?: () => void;
  isReanalyzing?: boolean;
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
  isInspectionMode = true,
  footerSlot,
  onReanalyzeWithSources,
  isReanalyzing = false,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const coverPhotoInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadAsGlobalTemplate, setUploadAsGlobalTemplate] = useState(false);
  const [showGoogleDriveModal, setShowGoogleDriveModal] = useState(false);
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
    if (name.endsWith(".xlsx") || name.endsWith(".xls") || name.endsWith(".csv") || mime.includes("spreadsheetml")) {
      return (
        <div className="w-7 h-7 rounded-md bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
          <FileSpreadsheet className="w-3.5 h-3.5" />
        </div>
      );
    }
    if (name.endsWith(".docx") || name.endsWith(".doc")) {
      return (
        <div className="w-7 h-7 rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
          <FileText className="w-3.5 h-3.5" />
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
        className={`group rounded-2xl border px-3 py-2.5 transition-colors ${
          source.include_in_ai && applicable
            ? "bg-ws-surface-low dark:bg-neutral-900/60 border-ws-outline-variant/70 dark:border-neutral-800"
            : "bg-ws-surface-low/40 dark:bg-neutral-900/30 border-ws-outline-variant/40 dark:border-neutral-800/50 opacity-55"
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
                ? "bg-ws-primary border-ws-primary text-white"
                : "bg-ws-surface-lowest dark:bg-neutral-900 border-ws-outline-variant dark:border-neutral-600 hover:border-ws-primary"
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
              className="block w-full text-left text-xs font-medium text-ws-on-surface dark:text-neutral-100 hover:text-ws-primary truncate cursor-pointer"
              title={source.name}
            >
              {source.name}
            </button>

            <div className="mt-1 flex items-center justify-between gap-1">
              <select
                value={source.category}
                onChange={(e) => onChangeCategory(source, e.target.value as SourceCategory)}
                className="text-[11px] bg-ws-surface-container dark:bg-neutral-800/90 text-ws-on-surface-variant dark:text-neutral-300 rounded-full px-2 py-0.5 border-none outline-none cursor-pointer max-w-[125px] truncate"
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
                  <span className="text-[10px] font-wsmono text-ws-outline mr-1 hidden xl:inline tabular-nums">
                    {formatBytes(source.size_bytes)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onToggleScope(source)}
                  className={`p-1 rounded-full hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer ${
                    source.scope === "global_template"
                      ? "text-ws-primary"
                      : "text-ws-outline hover:text-ws-primary"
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
                    className={`text-[10px] rounded-full px-2 py-0.5 border outline-none cursor-pointer flex-1 min-w-0 truncate ${
                      source.template_for_type === selectedProtocolType
                        ? "bg-ws-primary-container border-ws-primary/30 text-ws-on-primary-container dark:bg-[#005BBF]/25 dark:text-blue-200 font-medium"
                        : "bg-ws-surface-lowest dark:bg-neutral-900 border-ws-outline-variant dark:border-neutral-700 text-ws-on-surface-variant dark:text-neutral-300"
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
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-ws-success dark:text-emerald-400"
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
                          className="text-[10px] font-medium text-ws-primary hover:underline cursor-pointer"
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
                        className="inline-flex items-center gap-1 text-[10px] font-semibold text-ws-primary hover:underline cursor-pointer disabled:opacity-50"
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
    <div className="flex flex-col h-full text-ws-on-surface dark:text-neutral-100 font-body">
      <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-6">
        {/* SECTION 1: SOURCES / ATTACHMENTS */}
        <section className="space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FolderOpen className="w-[18px] h-[18px] text-ws-primary" />
              <h2 className="font-headline text-base font-semibold text-ws-on-surface dark:text-neutral-100">
                {isInspectionMode ? "Źródła dla AI" : "Załączniki"}
              </h2>
            </div>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300 text-xs font-medium tabular-nums">
              {isInspectionMode ? `${totalSelectedSources} aktyw.` : `${noteSources.length}`}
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
            className={`rounded-2xl border border-dashed p-4 text-center transition-colors cursor-pointer ${
              isDragging
                ? "border-ws-primary bg-ws-primary-container/50"
                : "border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900/60 hover:bg-ws-surface-container/70 dark:hover:bg-neutral-800/70 hover:border-ws-primary/50"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.xlsx,.xls,.txt,.md,.csv,image/*"
              onChange={handleFileChange}
              className="hidden"
            />
            {isUploading ? (
              <div className="flex items-center justify-center gap-2 py-1 text-xs font-medium text-ws-primary">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Przesyłanie plików...</span>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-1">
                <Upload className="w-5 h-5 text-ws-primary" />
                <span className="text-sm font-medium text-ws-on-surface dark:text-neutral-100">
                  {isInspectionMode ? "Dodaj pliki źródłowe" : "Dodaj załączniki"}
                </span>
                <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 leading-tight">
                  {isInspectionMode
                    ? "PDF, zdjęcia, DOCX, XLSX (Excel), wzory"
                    : "PDF, zdjęcia, DOCX, XLSX (Excel)"}
                </p>
              </div>
            )}
          </div>

          {/* Importuj z Dokumentów / Dysku Google */}
          <button
            type="button"
            disabled={isUploading}
            onClick={() => setShowGoogleDriveModal(true)}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-ws-primary-container dark:bg-[#005BBF]/25 hover:bg-ws-surface-high dark:hover:bg-[#005BBF]/35 text-ws-on-primary-container dark:text-blue-200 text-sm font-medium transition-colors cursor-pointer disabled:opacity-50"
            title="Przeglądaj katalogi Dysku Google i importuj Dokumenty Google, Excel (.xlsx), PDF i zdjęcia"
          >
            <FileText className="w-4 h-4 shrink-0" />
            <span>Importuj z Dysku / Docs Google</span>
          </button>

          {/* Toggle: upload as reusable global template (only for inspection protocols) */}
          {isInspectionMode && (
            <label className="flex items-start gap-2 text-xs text-ws-on-surface-variant dark:text-neutral-400 cursor-pointer select-none pt-0.5">
              <input
                type="checkbox"
                checked={uploadAsGlobalTemplate}
                onChange={(e) => setUploadAsGlobalTemplate(e.target.checked)}
                className="mt-0.5 rounded border-ws-outline-variant dark:border-neutral-600 accent-ws-primary w-3.5 h-3.5 cursor-pointer"
              />
              <span>Zapisz jako wspólny wzór ({protocolMeta.shortLabel})</span>
            </label>
          )}

          {uploadError && (
            <div className="p-3 rounded-2xl bg-ws-error-container dark:bg-rose-950/30 border border-ws-error/25 dark:border-rose-800 text-xs text-ws-on-error-container dark:text-rose-300 flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{uploadError}</span>
            </div>
          )}

          {isLoadingSources ? (
            <div className="flex items-center gap-2 text-xs text-ws-on-surface-variant py-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-ws-primary" />
              <span>{isInspectionMode ? "Wczytywanie źródeł..." : "Wczytywanie załączników..."}</span>
            </div>
          ) : (
            <div className="space-y-3">
              {noteSources.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-medium text-ws-on-surface-variant px-0.5">
                    {isInspectionMode
                      ? `Pliki tego przeglądu (${noteSources.length})`
                      : `Pliki tej notatki (${noteSources.length})`}
                  </div>
                  <div className="space-y-1.5">{noteSources.map(renderSourceRow)}</div>
                  {onReanalyzeWithSources && (
                    <button
                      type="button"
                      disabled={isReanalyzing}
                      onClick={onReanalyzeWithSources}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
                      title="Przeanalizuj ponownie treść notatki z uwzględnieniem dodanych załączników"
                    >
                      {isReanalyzing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isReanalyzing
                          ? "Analizowanie z załącznikami..."
                          : "Przeanalizuj notatkę z załącznikami"}
                      </span>
                    </button>
                  )}
                </div>
              )}

              {isInspectionMode && globalTemplates.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-ws-primary dark:text-blue-300 px-0.5 flex items-center gap-1">
                    <Bookmark className="w-3 h-3 fill-current" />
                    <span>Wspólne wzory ({globalTemplates.length})</span>
                  </div>
                  <div className="space-y-1.5">{globalTemplates.map(renderSourceRow)}</div>
                </div>
              )}

              {noteSources.length === 0 && (!isInspectionMode || globalTemplates.length === 0) && (
                <p className="text-xs text-ws-on-surface-variant/85 dark:text-neutral-500 leading-relaxed px-0.5">
                  {isInspectionMode
                    ? "Wrzuć poprzednie protokoły, projekty PDF, zdjęcia miernika/obiektu albo własny wzór dokumentu — AI użyje ich w wybranym protokole."
                    : "Dodaj pliki PDF, zdjęcia, dokumenty DOCX lub arkusze XLSX powiązane z tą notatką."}
                </p>
              )}
            </div>
          )}
        </section>

        {/* SECTION 2: FINAL DOCUMENT GENERATOR (5 STATUTORY PROTOCOLS — ONLY FOR INSPECTION NOTES) */}
        {isInspectionMode && (
        <section className="pt-5 border-t border-ws-outline-variant/60 dark:border-neutral-800 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="w-[18px] h-[18px] text-ws-primary" />
              <h2 className="font-headline text-base font-semibold text-ws-on-surface dark:text-neutral-100">
                Dokument końcowy AI
              </h2>
            </div>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-ws-primary-container dark:bg-[#005BBF]/25 text-ws-on-primary-container dark:text-blue-200 text-xs font-medium">
              {protocolMeta.cycle}
            </span>
          </div>

          <div className="space-y-3.5">
            {/* Protocol Type Selector */}
            <div className="space-y-1">
              <label className="block text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400">
                Typ protokołu / przeglądu
              </label>
              <select
                value={selectedProtocolType}
                onChange={(e) =>
                  onChangeProtocolType(e.target.value as InspectionProtocolType)
                }
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 outline-none focus:bg-ws-surface-lowest focus:border-ws-primary focus:ring-1 focus:ring-ws-primary cursor-pointer"
              >
                {INSPECTION_PROTOCOL_LIST.map((proto) => (
                  <option key={proto.id} value={proto.id}>
                    {proto.label}
                  </option>
                ))}
              </select>
              <div className="font-wsmono text-xs text-ws-on-surface-variant leading-snug pt-0.5">
                {protocolMeta.legalBasis}
              </div>
              {selectedProtocolType === "apartment_handover_inspection" && (
                <div className="mt-2 rounded-xl bg-ws-primary-container/55 dark:bg-[#005BBF]/20 border border-ws-primary/20 px-3 py-2 text-[11px] text-ws-on-primary-container dark:text-blue-200 leading-relaxed">
                  <strong>Auto-uzupełnianie oferty:</strong> Protokół automatycznie dołączy zdjęcia mieszkania, dopisze <strong>walory położenia wg adresu</strong> oraz wygeneruje gotowy <strong>szkic oferty sprzedaży</strong> (1 klik do AgentOS).
                </div>
              )}
            </div>

            <div className="rounded-xl bg-ws-surface-low dark:bg-neutral-900/60 px-3.5 py-2.5 text-xs text-ws-on-surface-variant dark:text-neutral-400 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span>Kontekst dla AI</span>
                <span className="font-medium text-ws-on-surface dark:text-neutral-200 tabular-nums">
                  Notatka + {totalSelectedSources}{" "}
                  {totalSelectedSources === 1 ? "plik" : "pliki"}
                </span>
              </div>
              {activeTemplate ? (
                <div className="inline-flex items-center gap-1 text-xs text-ws-primary dark:text-blue-300 font-medium truncate">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Wzór: {activeTemplate.name}</span>
                </div>
              ) : (
                <div className="text-[11px] text-ws-on-surface-variant/80">
                  Ustawowy wzór domyślny ({protocolMeta.shortLabel})
                </div>
              )}
            </div>

            {/* Expandable Per-Type Inspector & Device Details */}
            <button
              type="button"
              onClick={() => setShowGenOptions(!showGenOptions)}
              className="w-full flex items-center justify-between text-[14px] font-semibold text-ws-on-surface dark:text-neutral-100 hover:text-ws-primary py-1 cursor-pointer"
            >
              <span>
                {protocolMeta.hasDeviceField
                  ? "Dane protokołu, miernik i uwagi"
                  : "Dane protokołu, nr i miniatura"}
              </span>
              {showGenOptions ? (
                <ChevronUp className="w-4 h-4 text-ws-on-surface-variant" />
              ) : (
                <ChevronDown className="w-4 h-4 text-ws-on-surface-variant" />
              )}
            </button>

            {showGenOptions && (
              <div className="space-y-3 pt-1">
                <div>
                  <label className="block text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400 mb-1">
                    Nr protokołu
                  </label>
                  <input
                    type="text"
                    value={protocolNumber}
                    onChange={(e) => setProtocolNumber(e.target.value)}
                    placeholder="np. PB/01/2026"
                    className="w-full px-3.5 py-2 text-xs font-wsmono rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 placeholder:text-ws-outline outline-none focus:bg-ws-surface-lowest focus:border-ws-primary focus:ring-1 focus:ring-ws-primary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400 mb-1">
                    Adres / nazwa obiektu
                  </label>
                  <input
                    type="text"
                    value={propertyAddress}
                    onChange={(e) => setPropertyAddress(e.target.value)}
                    placeholder="np. Gliwice, ul. Ordona 5"
                    className="w-full px-3.5 py-2 text-sm rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 placeholder:text-ws-outline outline-none focus:bg-ws-surface-lowest focus:border-ws-primary focus:ring-1 focus:ring-ws-primary"
                  />
                </div>

                {/* Zdjęcie tytułowe (miniatura pod adresem i nr protokołu) */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400">
                      Zdjęcie na stronę tytułową
                    </label>
                    {coverPhotoUrl && (
                      <button
                        type="button"
                        onClick={() => setCoverPhotoUrl("")}
                        className="text-xs text-ws-error hover:underline cursor-pointer flex items-center gap-0.5"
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
                    accept="image/*,.heic,.heif"
                    onChange={handleCoverPhotoUpload}
                    className="hidden"
                  />

                  {coverPhotoUrl ? (
                    <div className="rounded-xl border border-ws-primary/35 bg-ws-primary-container/40 dark:bg-[#005BBF]/15 p-2 flex items-center gap-2.5">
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
                          className="w-12 h-12 rounded-lg object-cover border border-ws-outline-variant dark:border-neutral-700"
                        />
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-ws-on-primary-container dark:text-blue-200 leading-tight">
                          Wybrano na stronę tytułową
                        </div>
                        <button
                          type="button"
                          onClick={() => coverPhotoInputRef.current?.click()}
                          disabled={isUploadingCoverPhoto}
                          className="mt-1 text-xs font-medium text-ws-primary hover:underline cursor-pointer"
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
                      className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900 hover:bg-ws-surface-container dark:hover:bg-neutral-800 text-xs font-medium text-ws-on-surface dark:text-neutral-200 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isUploadingCoverPhoto ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin text-ws-primary" />
                          <span>Wgrywanie zdjęcia...</span>
                        </>
                      ) : (
                        <>
                          <Camera className="w-4 h-4 text-ws-primary" />
                          <span>Wgraj zdjęcie tytułowe</span>
                        </>
                      )}
                    </button>
                  )}

                  {coverPhotoError && (
                    <p className="mt-1 text-xs text-ws-error">{coverPhotoError}</p>
                  )}

                  {availablePhotos.length > 0 && (
                    <div className="mt-2">
                      <div className="text-[11px] text-ws-on-surface-variant mb-1.5">
                        Lub wybierz ze zdjęć notatki:
                      </div>
                      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                        {availablePhotos.map((p) => {
                          const isSelected = coverPhotoUrl === p.url;
                          return (
                            <button
                              key={p.url}
                              type="button"
                              onClick={() => setCoverPhotoUrl(p.url)}
                              title={p.label}
                              className={`relative shrink-0 rounded-lg overflow-hidden border-2 transition-all cursor-pointer ${
                                isSelected
                                  ? "border-ws-primary ring-1 ring-ws-primary"
                                  : "border-transparent hover:border-ws-outline opacity-80 hover:opacity-100"
                              }`}
                            >
                              <img
                                src={p.url}
                                alt={p.label}
                                className="w-10 h-10 object-cover"
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400 mb-1">
                    Osoba kontrolująca
                  </label>
                  <input
                    type="text"
                    value={inspectorName}
                    onChange={(e) => setInspectorName(e.target.value)}
                    placeholder={protocolMeta.inspectorPlaceholder}
                    className="w-full px-3.5 py-2 text-sm rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 placeholder:text-ws-outline outline-none focus:bg-ws-surface-lowest focus:border-ws-primary focus:ring-1 focus:ring-ws-primary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400 mb-1">
                    {protocolMeta.licenseLabel}
                  </label>
                  <input
                    type="text"
                    value={licenseNumber}
                    onChange={(e) => setLicenseNumber(e.target.value)}
                    placeholder={protocolMeta.licensePlaceholder}
                    className="w-full px-3.5 py-2 text-xs font-wsmono rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 placeholder:text-ws-outline outline-none focus:bg-ws-surface-lowest focus:border-ws-primary focus:ring-1 focus:ring-ws-primary"
                  />
                </div>

                {protocolMeta.hasDeviceField && (
                  <div>
                    <label className="block text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400 mb-1">
                      {protocolMeta.deviceLabel}
                    </label>
                    <input
                      type="text"
                      value={deviceInfo}
                      onChange={(e) => setDeviceInfo(e.target.value)}
                      placeholder={protocolMeta.devicePlaceholder}
                      className="w-full px-3.5 py-2 text-sm rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 placeholder:text-ws-outline outline-none focus:bg-ws-surface-lowest focus:border-ws-primary focus:ring-1 focus:ring-ws-primary"
                    />
                  </div>
                )}

                {protocolMeta.extraParamLabel && (
                  <div>
                    <label className="block text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400 mb-1">
                      {protocolMeta.extraParamLabel}
                    </label>
                    <input
                      type="text"
                      value={extraParam}
                      onChange={(e) => setExtraParam(e.target.value)}
                      placeholder={protocolMeta.extraParamPlaceholder}
                      className="w-full px-3.5 py-2 text-sm rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 placeholder:text-ws-outline outline-none focus:bg-ws-surface-lowest focus:border-ws-primary focus:ring-1 focus:ring-ws-primary"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400 mb-1">
                    Data kontroli
                  </label>
                  <input
                    type="date"
                    value={inspectionDate}
                    onChange={(e) => setInspectionDate(e.target.value)}
                    className="w-full px-3.5 py-2 text-xs font-wsmono tabular-nums rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 outline-none focus:bg-ws-surface-lowest focus:border-ws-primary focus:ring-1 focus:ring-ws-primary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400 mb-1">
                    Dodatkowe wytyczne (opcjonalnie)
                  </label>
                  <textarea
                    rows={2}
                    value={customInstructions}
                    onChange={(e) => setCustomInstructions(e.target.value)}
                    placeholder="np. szczególne uwagi, zalecenia inwestora..."
                    className="w-full px-3.5 py-2 text-sm rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 placeholder:text-ws-outline outline-none focus:bg-ws-surface-lowest focus:border-ws-primary focus:ring-1 focus:ring-ws-primary resize-none"
                  />
                </div>
              </div>
            )}

            {generateError && (
              <div className="p-3 rounded-2xl bg-ws-error-container dark:bg-rose-950/30 border border-ws-error/25 dark:border-rose-800 text-xs text-ws-on-error-container dark:text-rose-300">
                {generateError}
              </div>
            )}

            <button
              type="button"
              onClick={handleGenerateClick}
              disabled={isGenerating}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-ws-primary hover:bg-[#004A9F] disabled:opacity-60 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Analizuję źródła i piszę...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Generuj: {protocolMeta.shortLabel}</span>
                </>
              )}
            </button>
          </div>
        </section>
        )}

        {/* SECTION 3: COLLAPSIBLE TABLE OF CONTENTS */}
        {headings.length >= 2 && onSelectHeading && (
          <section className="pt-5 border-t border-ws-outline-variant/60 dark:border-neutral-800">
            <button
              type="button"
              onClick={() => setShowToc(!showToc)}
              className="w-full flex items-center justify-between text-xs font-semibold text-ws-on-surface-variant hover:text-ws-on-surface dark:hover:text-neutral-200 mb-2 px-0.5 cursor-pointer"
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
                      className={`w-full text-left py-1.5 rounded-full text-xs leading-snug transition-colors cursor-pointer truncate ${
                        h.level === 3 ? "pl-5 pr-3" : "px-3"
                      } ${
                        isActive
                          ? "text-ws-on-primary-container dark:text-blue-200 font-medium bg-ws-primary-container dark:bg-[#005BBF]/25"
                          : "text-ws-on-surface-variant dark:text-neutral-400 hover:text-ws-on-surface dark:hover:text-neutral-100 hover:bg-ws-surface-low dark:hover:bg-neutral-800/50"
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
          <div className="pt-4 border-t border-ws-outline-variant/60 dark:border-neutral-800 px-0.5">
            <div className="flex items-center justify-between text-xs text-ws-on-surface-variant dark:text-neutral-400 mb-1.5">
              <span>Lista kontrolna</span>
              <span className="font-semibold text-ws-on-surface dark:text-neutral-200 tabular-nums">
                {checklistStats.done}/{checklistStats.total}
              </span>
            </div>
            <div className="h-1.5 bg-ws-surface-container dark:bg-neutral-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-ws-primary rounded-full transition-all duration-300"
                style={{
                  width: `${Math.round((checklistStats.done / checklistStats.total) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Optional footer slot pinned to the bottom of the left column */}
        {footerSlot && (
          <div className="mt-auto pt-4 border-t border-ws-outline-variant/60 dark:border-neutral-800">
            {footerSlot}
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

      {/* Modal importu z Dokumentów / Dysku Google */}
      <GoogleDriveImportModal
        isOpen={showGoogleDriveModal}
        onClose={() => setShowGoogleDriveModal(false)}
        defaultAsGlobalTemplate={uploadAsGlobalTemplate}
        protocolShortLabel={protocolMeta.shortLabel}
        selectedProtocolType={selectedProtocolType}
        onImportFiles={async (files, scope, templateForType) => {
          await onUploadFiles(files, scope, templateForType);
        }}
      />
    </div>
  );
};
