import React, { useRef, useState } from "react";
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
} from "lucide-react";
import type { NoteSourceFile, SourceCategory, SourceScope } from "../services/api";
import type { DocumentHeading } from "./MarkdownRenderer";

export const CATEGORY_OPTIONS: { value: SourceCategory; label: string; short: string }[] = [
  { value: "previous_protocol", label: "Poprzedni protokół", short: "Poprz. protokół" },
  { value: "template", label: "Wzór dokumentu", short: "Wzór" },
  { value: "project_pdf", label: "Projekt / PDF", short: "Projekt PDF" },
  { value: "photo", label: "Dodatkowe zdjęcie", short: "Zdjęcie" },
  { value: "other", label: "Inny załącznik", short: "Załącznik" },
];

export interface GenerateProtocolOptions {
  inspector_name: string;
  license_number: string;
  inspection_date: string;
  property_address: string;
  custom_instructions: string;
}

interface NoteSourcesPanelProps {
  noteSources: NoteSourceFile[];
  globalTemplates: NoteSourceFile[];
  isLoadingSources: boolean;
  isUploading: boolean;
  uploadError: string | null;
  onUploadFiles: (files: FileList | File[], scope: SourceScope) => Promise<void>;
  onToggleInclude: (source: NoteSourceFile) => Promise<void>;
  onChangeCategory: (source: NoteSourceFile, category: SourceCategory) => Promise<void>;
  onToggleScope: (source: NoteSourceFile) => Promise<void>;
  onDeleteSource: (source: NoteSourceFile) => Promise<void>;
  onPreviewImage: (src: string, alt?: string) => void;
  // Document generator
  isGenerating: boolean;
  generateError: string | null;
  onGenerateAnnualProtocol: (options: GenerateProtocolOptions) => Promise<void>;
  defaultPropertyTitle?: string;
  // Optional TOC
  headings?: DocumentHeading[];
  activeHeadingId?: string | null;
  onSelectHeading?: (id: string) => void;
  checklistStats?: { done: number; total: number };
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const STORAGE_INSPECTOR_KEY = "keepgoals_inspector_profile_v1";

function loadInspectorDefaults(): { inspector_name: string; license_number: string } {
  try {
    const raw = localStorage.getItem(STORAGE_INSPECTOR_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        inspector_name: parsed.inspector_name || "",
        license_number: parsed.license_number || "",
      };
    }
  } catch {}
  return { inspector_name: "", license_number: "" };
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
  onToggleScope,
  onDeleteSource,
  onPreviewImage,
  isGenerating,
  generateError,
  onGenerateAnnualProtocol,
  defaultPropertyTitle = "",
  headings = [],
  activeHeadingId,
  onSelectHeading,
  checklistStats,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadAsGlobalTemplate, setUploadAsGlobalTemplate] = useState(false);
  const [showGenOptions, setShowGenOptions] = useState(false);
  const [showToc, setShowToc] = useState(true);

  const savedProfile = loadInspectorDefaults();
  const [inspectorName, setInspectorName] = useState(savedProfile.inspector_name);
  const [licenseNumber, setLicenseNumber] = useState(savedProfile.license_number);
  const [propertyAddress, setPropertyAddress] = useState(defaultPropertyTitle);
  const [inspectionDate, setInspectionDate] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [customInstructions, setCustomInstructions] = useState("");

  const selectedNoteCount = noteSources.filter((s) => s.include_in_ai).length;
  const selectedGlobalCount = globalTemplates.filter((t) => t.include_in_ai).length;
  const totalSelectedSources = selectedNoteCount + selectedGlobalCount;
  const activeTemplate = [...noteSources, ...globalTemplates].find(
    (s) => s.include_in_ai && s.category === "template"
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      onUploadFiles(e.target.files, uploadAsGlobalTemplate ? "global_template" : "note");
      e.target.value = "";
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onUploadFiles(e.dataTransfer.files, uploadAsGlobalTemplate ? "global_template" : "note");
    }
  };

  const handleGenerateClick = async () => {
    try {
      localStorage.setItem(
        STORAGE_INSPECTOR_KEY,
        JSON.stringify({
          inspector_name: inspectorName.trim(),
          license_number: licenseNumber.trim(),
        })
      );
    } catch {}

    await onGenerateAnnualProtocol({
      inspector_name: inspectorName.trim(),
      license_number: licenseNumber.trim(),
      inspection_date: inspectionDate,
      property_address: propertyAddress.trim(),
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

    return (
      <div
        key={`${source.scope}-${source.id}`}
        className={`group rounded-xl border px-2.5 py-2 transition-colors ${
          source.include_in_ai
            ? "bg-white dark:bg-[#1D1E1E] border-neutral-200/90 dark:border-neutral-800"
            : "bg-neutral-50/60 dark:bg-neutral-900/30 border-neutral-200/50 dark:border-neutral-800/50 opacity-65"
        }`}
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

          {/* Name & Meta */}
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
                className="text-[11px] bg-neutral-100 dark:bg-neutral-800/90 text-neutral-600 dark:text-neutral-300 rounded-md px-1.5 py-0.5 border-none outline-none cursor-pointer max-w-[125px] truncate"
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
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full text-neutral-800 dark:text-neutral-100">
      {/* Scrollable Sources & TOC area */}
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
            <span>Zapisz wrzucane jako wspólny wzór</span>
          </label>

          {uploadError && (
            <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-[11px] text-rose-700 dark:text-rose-300 flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{uploadError}</span>
            </div>
          )}

          {/* Note-specific sources */}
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
                  Wrzuć poprzedni protokół, projekt budowlany PDF, dodatkowe zdjęcia albo własny wzór
                  dokumentu — AI uwzględni je przy tworzeniu protokołu.
                </p>
              )}
            </div>
          )}
        </section>

        {/* SECTION 2: FINAL DOCUMENT GENERATOR */}
        <section className="pt-4 border-t border-neutral-200/80 dark:border-neutral-800 space-y-2.5">
          <div className="flex items-center gap-1.5">
            <ClipboardCheck className="w-3.5 h-3.5 text-[#20808D]" />
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              Dokument końcowy AI
            </h2>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#1D1E1E] border border-neutral-200/90 dark:border-neutral-800 p-3 space-y-2.5">
            <div>
              <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 leading-snug">
                Roczny protokół przeglądu budowlanego
              </div>
              <div className="text-[11px] text-neutral-400 mt-0.5">
                art. 62 ust. 1 pkt 1 Prawa budowlanego
              </div>
            </div>

            <div className="text-[11px] text-neutral-500 dark:text-neutral-400 space-y-1">
              <div className="flex items-center justify-between">
                <span>Kontekst dla AI:</span>
                <span className="font-medium text-neutral-700 dark:text-neutral-200">
                  Notatka + {totalSelectedSources} {totalSelectedSources === 1 ? "plik" : "pliki"}
                </span>
              </div>
              {activeTemplate && (
                <div className="text-[11px] text-[#20808D] dark:text-[#2AB3C6] truncate">
                  ✓ Wzór: {activeTemplate.name}
                </div>
              )}
            </div>

            {/* Expandable Inspector Details */}
            <button
              type="button"
              onClick={() => setShowGenOptions(!showGenOptions)}
              className="w-full flex items-center justify-between text-[11px] font-medium text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 py-1 cursor-pointer"
            >
              <span>Dane inspektora i uwagi</span>
              {showGenOptions ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>

            {showGenOptions && (
              <div className="space-y-2 pt-1">
                <input
                  type="text"
                  value={propertyAddress}
                  onChange={(e) => setPropertyAddress(e.target.value)}
                  placeholder="Adres / nazwa obiektu"
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 outline-none focus:border-[#20808D]"
                />
                <input
                  type="text"
                  value={inspectorName}
                  onChange={(e) => setInspectorName(e.target.value)}
                  placeholder="Imię i nazwisko kontrolującego"
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 outline-none focus:border-[#20808D]"
                />
                <input
                  type="text"
                  value={licenseNumber}
                  onChange={(e) => setLicenseNumber(e.target.value)}
                  placeholder="Nr uprawnień budowlanych / OIIB"
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 outline-none focus:border-[#20808D]"
                />
                <input
                  type="date"
                  value={inspectionDate}
                  onChange={(e) => setInspectionDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 outline-none focus:border-[#20808D]"
                />
                <textarea
                  rows={2}
                  value={customInstructions}
                  onChange={(e) => setCustomInstructions(e.target.value)}
                  placeholder="Dodatkowe wytyczne dla AI (opcjonalnie)..."
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 outline-none focus:border-[#20808D] resize-none"
                />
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
                  <span>Generuj roczny protokół</span>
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
    </div>
  );
};
