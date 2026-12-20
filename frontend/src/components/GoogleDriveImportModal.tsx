import React, { useEffect, useState, useCallback } from "react";
import {
  X,
  Search,
  FileText,
  FileSpreadsheet,
  Image as ImageIcon,
  Folder,
  ChevronRight,
  ArrowLeft,
  HardDrive,
  Users,
  Clock,
  Check,
  Loader2,
  AlertCircle,
  RefreshCw,
  ExternalLink,
  Download,
  Bookmark,
} from "lucide-react";
import {
  listGoogleDriveFiles,
  downloadGoogleDriveFileAsFile,
  isGoogleDriveFolder,
  type GoogleDriveFileItem,
  type GoogleDriveFilterType,
  type GoogleDriveBrowseLocation,
} from "../services/googleDocsExport";
import type { InspectionProtocolType, SourceScope } from "../services/api";

interface GoogleDriveImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultAsGlobalTemplate?: boolean;
  protocolShortLabel?: string;
  selectedProtocolType?: InspectionProtocolType;
  onImportFiles: (
    files: File[],
    scope: SourceScope,
    templateForType?: InspectionProtocolType | null
  ) => Promise<void>;
}

interface BreadcrumbItem {
  id: string;
  name: string;
}

const LOCATION_TABS: {
  id: GoogleDriveBrowseLocation;
  label: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: "my_drive", label: "Mój dysk", icon: HardDrive },
  { id: "shared", label: "Udostępnione", icon: Users },
  { id: "recent", label: "Ostatnie", icon: Clock },
];

const FILTER_TABS: { id: GoogleDriveFilterType; label: string }[] = [
  { id: "all", label: "Wszystkie" },
  { id: "docs", label: "Dokumenty Google" },
  { id: "sheets", label: "Excel / Arkusze (.xlsx)" },
  { id: "pdf_word", label: "PDF / Word" },
  { id: "images", label: "Zdjęcia" },
];

function formatFileSize(sizeStr?: string): string {
  const bytes = Number(sizeStr || 0);
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileTypeMeta(mimeType: string, name = ""): {
  label: string;
  colorClass: string;
  kind: "folder" | "doc" | "pdf" | "sheet" | "image" | "other";
} {
  const m = (mimeType || "").toLowerCase();
  const n = (name || "").toLowerCase();
  if (m === "application/vnd.google-apps.folder") {
    return {
      label: "Katalog",
      colorClass: "text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40",
      kind: "folder",
    };
  }
  if (m === "application/vnd.google-apps.document") {
    return {
      label: "Google Docs → .docx",
      colorClass: "text-[#1a73e8] bg-blue-50 dark:bg-blue-950/40",
      kind: "doc",
    };
  }
  if (m === "application/vnd.google-apps.spreadsheet") {
    return {
      label: "Arkusz Google → .xlsx",
      colorClass: "text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40",
      kind: "sheet",
    };
  }
  if (m.includes("spreadsheetml") || m === "application/vnd.ms-excel" || n.endsWith(".xlsx") || n.endsWith(".xls")) {
    return {
      label: n.endsWith(".xls") ? "Excel (.xls)" : "Excel (.xlsx)",
      colorClass: "text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40",
      kind: "sheet",
    };
  }
  if (m === "text/csv" || n.endsWith(".csv")) {
    return {
      label: "CSV",
      colorClass: "text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40",
      kind: "sheet",
    };
  }
  if (m === "application/vnd.google-apps.presentation") {
    return {
      label: "Prezentacja → .pdf",
      colorClass: "text-amber-700 bg-amber-50 dark:bg-amber-950/40",
      kind: "pdf",
    };
  }
  if (m === "application/pdf" || n.endsWith(".pdf")) {
    return {
      label: "PDF",
      colorClass: "text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40",
      kind: "pdf",
    };
  }
  if (m.includes("wordprocessingml") || n.endsWith(".docx")) {
    return {
      label: "Word (.docx)",
      colorClass: "text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40",
      kind: "doc",
    };
  }
  if (m.startsWith("image/")) {
    return {
      label: "Zdjęcie",
      colorClass: "text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/40",
      kind: "image",
    };
  }
  return {
    label: "Plik",
    colorClass: "text-neutral-600 bg-neutral-100 dark:bg-neutral-800",
    kind: "other",
  };
}

export const GoogleDriveImportModal: React.FC<GoogleDriveImportModalProps> = ({
  isOpen,
  onClose,
  defaultAsGlobalTemplate = false,
  protocolShortLabel = "Roczny budowlany",
  selectedProtocolType = "annual_building_inspection",
  onImportFiles,
}) => {
  const [browseLocation, setBrowseLocation] = useState<GoogleDriveBrowseLocation>("my_drive");
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([]);
  const [filter, setFilter] = useState<GoogleDriveFilterType>("all");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [searchInFolderOnly, setSearchInFolderOnly] = useState(false);

  const [files, setFiles] = useState<GoogleDriveFileItem[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [selectedMap, setSelectedMap] = useState<Record<string, GoogleDriveFileItem>>({});
  const [saveAsTemplate, setSaveAsTemplate] = useState(defaultAsGlobalTemplate);

  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importProgressText, setImportProgressText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasConnectedOnce, setHasConnectedOnce] = useState(false);

  const currentFolder = breadcrumbs.length > 0 ? breadcrumbs[breadcrumbs.length - 1] : null;
  const selectedItems = Object.values(selectedMap);

  useEffect(() => {
    setSaveAsTemplate(defaultAsGlobalTemplate);
  }, [defaultAsGlobalTemplate, isOpen]);

  const loadFiles = useCallback(
    async (opts?: {
      append?: boolean;
      token?: string;
      overrideQuery?: string;
      overrideFilter?: GoogleDriveFilterType;
      overrideLocation?: GoogleDriveBrowseLocation;
      overrideFolderId?: string | null;
      overrideSearchInFolder?: boolean;
    }) => {
      const isAppend = Boolean(opts?.append);
      if (isAppend) setIsLoadingMore(true);
      else setIsLoading(true);
      setError(null);

      const q = opts?.overrideQuery !== undefined ? opts.overrideQuery : appliedSearch;
      const f = opts?.overrideFilter !== undefined ? opts.overrideFilter : filter;
      const loc = opts?.overrideLocation !== undefined ? opts.overrideLocation : browseLocation;
      const fid =
        opts?.overrideFolderId !== undefined ? opts.overrideFolderId : currentFolder?.id || null;
      const inFolder =
        opts?.overrideSearchInFolder !== undefined
          ? opts.overrideSearchInFolder
          : searchInFolderOnly;

      try {
        const res = await listGoogleDriveFiles({
          query: q,
          filter: f,
          browseLocation: loc,
          folderId: fid,
          searchInCurrentFolderOnly: inFolder,
          pageToken: opts?.token,
        });
        setHasConnectedOnce(true);
        setNextPageToken(res.nextPageToken);

        // Jeśli wklejono link bezpośrednio do katalogu, wejdź w niego w ścieżce okruszków
        if (res.resolvedFolder) {
          setBrowseLocation("my_drive");
          setBreadcrumbs([{ id: res.resolvedFolder.id, name: res.resolvedFolder.name }]);
          setSearchInput("");
          setAppliedSearch("");
        }

        if (isAppend) {
          setFiles((prev) => {
            const seen = new Set(prev.map((item) => item.id));
            const merged = [...prev];
            for (const item of res.files) {
              if (!seen.has(item.id)) merged.push(item);
            }
            return merged;
          });
        } else {
          setFiles(res.files);
        }
      } catch (err: any) {
        setError(err?.message || "Nie udało się pobrać plików z Dysku Google.");
      } finally {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    },
    [appliedSearch, filter, browseLocation, currentFolder?.id, searchInFolderOnly]
  );

  // Ładuj przy otwarciu lub zmianie katalogu / lokalizacji / filtra / zapytania
  useEffect(() => {
    if (!isOpen) return;
    loadFiles();
  }, [isOpen, browseLocation, currentFolder?.id, filter, appliedSearch, searchInFolderOnly]);

  // Reset zaznaczenia przy ponownym otwarciu
  useEffect(() => {
    if (isOpen) {
      setSelectedMap({});
    }
  }, [isOpen]);

  // Obsługa Escape
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isImporting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, isImporting, onClose]);

  if (!isOpen) return null;

  const handleSelectLocation = (loc: GoogleDriveBrowseLocation) => {
    setBrowseLocation(loc);
    setBreadcrumbs([]);
    setSearchInput("");
    setAppliedSearch("");
    setSearchInFolderOnly(false);
  };

  const handleOpenFolder = (folder: GoogleDriveFileItem) => {
    // Jeśli weszliśmy w folder z wyników wyszukiwania albo z "Ostatnie"
    if (appliedSearch) {
      setSearchInput("");
      setAppliedSearch("");
      setBrowseLocation("my_drive");
      setBreadcrumbs((prev) => {
        if (prev.some((b) => b.id === folder.id)) {
          return prev.slice(0, prev.findIndex((b) => b.id === folder.id) + 1);
        }
        return [{ id: folder.id, name: folder.name }];
      });
      return;
    }

    setBreadcrumbs((prev) => {
      if (prev.some((b) => b.id === folder.id)) return prev;
      return [...prev, { id: folder.id, name: folder.name }];
    });
  };

  const handleBreadcrumbClick = (index: number) => {
    setSearchInput("");
    setAppliedSearch("");
    if (index < 0) {
      setBreadcrumbs([]);
      setSearchInFolderOnly(false);
    } else {
      setBreadcrumbs((prev) => prev.slice(0, index + 1));
    }
  };

  const toggleSelectFile = (item: GoogleDriveFileItem) => {
    if (isGoogleDriveFolder(item)) {
      handleOpenFolder(item);
      return;
    }
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[item.id]) delete next[item.id];
      else next[item.id] = item;
      return next;
    });
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedSearch(searchInput.trim());
  };

  const handleClearSearch = () => {
    setSearchInput("");
    setAppliedSearch("");
  };

  const handleImportSelected = async () => {
    if (selectedItems.length === 0) return;

    setIsImporting(true);
    setError(null);
    try {
      const downloadedFiles: File[] = [];
      for (let i = 0; i < selectedItems.length; i += 1) {
        const item = selectedItems[i];
        setImportProgressText(
          `Pobieranie ${i + 1} z ${selectedItems.length}: ${item.name}...`
        );
        const fileObj = await downloadGoogleDriveFileAsFile(item);
        downloadedFiles.push(fileObj);
      }

      setImportProgressText(
        `Zapisywanie ${downloadedFiles.length} ${
          downloadedFiles.length === 1 ? "pliku" : "plików"
        } w KeepGoals...`
      );

      await onImportFiles(
        downloadedFiles,
        saveAsTemplate ? "global_template" : "note",
        saveAsTemplate ? selectedProtocolType : null
      );

      setSelectedMap({});
      onClose();
    } catch (err: any) {
      setError(err?.message || "Błąd importowania wybranych plików z Dysku Google.");
    } finally {
      setIsImporting(false);
      setImportProgressText(null);
    }
  };

  const rootLabel =
    browseLocation === "shared"
      ? "Udostępnione"
      : browseLocation === "recent"
        ? "Ostatnie"
        : "Mój dysk";

  return (
    <div
      onClick={() => !isImporting && onClose()}
      className="fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-6 bg-black/55 backdrop-blur-sm animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88vh] bg-white dark:bg-[#191A1A] border border-neutral-200 dark:border-neutral-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-200/80 dark:border-neutral-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-50 flex items-center gap-2">
              <span className="inline-flex w-6 h-6 rounded-md bg-[#1a73e8]/12 text-[#1a73e8] items-center justify-center shrink-0">
                <HardDrive className="w-3.5 h-3.5" />
              </span>
              <span>Dysk Google i Dokumenty Google</span>
            </h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Przeglądaj katalogi, szukaj folderów i importuj Dokumenty Google, Excel (.xlsx), PDF i zdjęcia.
            </p>
          </div>
          <button
            type="button"
            onClick={() => !isImporting && onClose()}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer shrink-0"
            title="Zamknij"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Location + Search + Filter Bar */}
        <div className="px-5 pt-3 pb-3 border-b border-neutral-200/70 dark:border-neutral-800 space-y-2.5 bg-[#FAFAFA] dark:bg-[#141515]">
          {/* Root location switcher */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="inline-flex items-center rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-0.5">
              {LOCATION_TABS.map((loc) => {
                const Icon = loc.icon;
                const isActive = browseLocation === loc.id && !appliedSearch;
                return (
                  <button
                    key={loc.id}
                    type="button"
                    onClick={() => handleSelectLocation(loc.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      isActive
                        ? "bg-[#20808D] text-white"
                        : "text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{loc.label}</span>
                  </button>
                );
              })}
            </div>

            {selectedItems.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedMap({})}
                className="text-[11px] font-medium text-neutral-500 hover:text-rose-600 cursor-pointer"
              >
                Wyczyść zaznaczone ({selectedItems.length})
              </button>
            )}
          </div>

          {/* Search bar */}
          <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Szukaj katalogu/pliku lub wklej link Google Drive / Docs..."
                className="w-full pl-9 pr-8 py-2 text-xs sm:text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 outline-none focus:border-[#20808D]"
              />
              {(searchInput || appliedSearch) && (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-neutral-400 hover:text-neutral-700 cursor-pointer"
                  title="Wyczyść wyszukiwanie"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={isLoading}
              className="px-3.5 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer shrink-0"
            >
              Szukaj
            </button>
            <button
              type="button"
              onClick={() => loadFiles()}
              disabled={isLoading}
              className="p-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer shrink-0"
              title="Odśwież"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />
            </button>
          </form>

          {/* Search scope toggle when inside a folder */}
          {currentFolder && (searchInput.trim() || appliedSearch) && (
            <label className="flex items-center gap-2 text-[11px] text-neutral-600 dark:text-neutral-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={searchInFolderOnly}
                onChange={(e) => setSearchInFolderOnly(e.target.checked)}
                className="rounded border-neutral-300 accent-[#20808D] w-3.5 h-3.5 cursor-pointer"
              />
              <span>
                Szukaj tylko wewnątrz katalogu <strong>„{currentFolder.name}”</strong>
              </span>
            </label>
          )}

          {/* File type filter pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {FILTER_TABS.map((tab) => {
              const isActive = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    isActive
                      ? "bg-[#20808D]/15 text-[#20808D] dark:text-[#2AB3C6] border border-[#20808D]/40 font-semibold"
                      : "bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:border-neutral-300"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Folder Breadcrumb Navigation Bar */}
        <div className="px-5 py-2 border-b border-neutral-200/70 dark:border-neutral-800 bg-white dark:bg-[#191A1A] flex items-center gap-1.5 text-xs overflow-x-auto no-scrollbar shrink-0">
          {breadcrumbs.length > 0 && !appliedSearch && (
            <button
              type="button"
              onClick={() => handleBreadcrumbClick(breadcrumbs.length - 2)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-300 font-medium cursor-pointer shrink-0 mr-1"
              title="Poziom wyżej"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Wstecz</span>
            </button>
          )}

          {appliedSearch ? (
            <div className="flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
              <Search className="w-3.5 h-3.5 text-[#20808D]" />
              <span>
                Wyniki wyszukiwania dla: <strong>„{appliedSearch}”</strong>
                {searchInFolderOnly && currentFolder ? ` w katalogu ${currentFolder.name}` : " (cały Dysk Google)"}
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-1 min-w-0">
              <button
                type="button"
                onClick={() => handleBreadcrumbClick(-1)}
                className={`px-1.5 py-0.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer shrink-0 ${
                  breadcrumbs.length === 0
                    ? "font-semibold text-neutral-900 dark:text-white"
                    : "text-neutral-500 dark:text-neutral-400"
                }`}
              >
                {rootLabel}
              </button>
              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <React.Fragment key={crumb.id}>
                    <ChevronRight className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                    <button
                      type="button"
                      onClick={() => handleBreadcrumbClick(idx)}
                      className={`px-1.5 py-0.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer truncate max-w-[180px] ${
                        isLast
                          ? "font-semibold text-neutral-900 dark:text-white"
                          : "text-neutral-500 dark:text-neutral-400"
                      }`}
                      title={crumb.name}
                    >
                      {crumb.name}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </div>

        {/* File & Folder List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2 min-h-[240px]">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => loadFiles()}
                className="text-xs font-semibold underline shrink-0 cursor-pointer"
              >
                Ponów
              </button>
            </div>
          )}

          {isLoading ? (
            <div className="py-14 flex flex-col items-center justify-center gap-2.5 text-neutral-500">
              <Loader2 className="w-6 h-6 animate-spin text-[#20808D]" />
              <span className="text-xs font-medium">
                {hasConnectedOnce
                  ? "Wczytywanie zawartości z Dysku Google..."
                  : "Łączenie z Dyskiem Google (potwierdź okno Google)..."}
              </span>
            </div>
          ) : files.length === 0 && !error ? (
            <div className="py-14 text-center space-y-1.5">
              <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
                {appliedSearch
                  ? "Brak katalogów ani plików pasujących do zapytania"
                  : "Ten katalog jest pusty (dla wybranego filtra)"}
              </p>
              <p className="text-xs text-neutral-400">
                Zmień filtr typów plików, cofnij się poziom wyżej lub wyszukaj po nazwie.
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                {files.map((item) => {
                  const isFolder = isGoogleDriveFolder(item);
                  const isSelected = Boolean(selectedMap[item.id]);
                  const meta = getFileTypeMeta(item.mimeType, item.name);
                  const modifiedStr = item.modifiedTime
                    ? new Date(item.modifiedTime).toLocaleDateString("pl-PL", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                      })
                    : "";
                  const sizeStr = formatFileSize(item.size);

                  return (
                    <div
                      key={item.id}
                      onClick={() => !isImporting && toggleSelectFile(item)}
                      className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                        isFolder
                          ? "bg-amber-50/35 dark:bg-amber-950/15 border-amber-200/60 dark:border-amber-900/40 hover:border-amber-400/70"
                          : isSelected
                            ? "bg-[#20808D]/8 border-[#20808D]"
                            : "bg-white dark:bg-[#1D1E1E] border-neutral-200/80 dark:border-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700"
                      }`}
                    >
                      {/* Checkbox (dla plików) lub puste wyrównanie / ikona wejścia (dla folderu) */}
                      {isFolder ? (
                        <div className="w-8 h-8 rounded-lg bg-amber-100/90 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                          <Folder className="w-4 h-4 fill-current/20" />
                        </div>
                      ) : (
                        <>
                          <span
                            className={`w-4.5 h-4.5 rounded-[5px] border flex items-center justify-center shrink-0 transition-colors ${
                              isSelected
                                ? "bg-[#20808D] border-[#20808D] text-white"
                                : "bg-white dark:bg-neutral-900 border-neutral-300 dark:border-neutral-600"
                            }`}
                          >
                            {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                          </span>

                          <div className="w-8 h-8 rounded-lg bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center shrink-0">
                            {meta.kind === "sheet" ? (
                              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                            ) : meta.kind === "image" ? (
                              <ImageIcon className="w-4 h-4 text-purple-600" />
                            ) : meta.kind === "pdf" ? (
                              <FileText className="w-4 h-4 text-rose-600" />
                            ) : (
                              <FileText className="w-4 h-4 text-[#1a73e8]" />
                            )}
                          </div>
                        </>
                      )}

                      {/* Name & meta */}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs sm:text-sm font-medium text-neutral-900 dark:text-neutral-100 truncate">
                          {item.name}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${meta.colorClass}`}
                          >
                            {meta.label}
                          </span>
                          {modifiedStr && (
                            <span className="text-[11px] text-neutral-400">
                              Zmieniono: {modifiedStr}
                            </span>
                          )}
                          {!isFolder && sizeStr && (
                            <span className="text-[11px] text-neutral-400">· {sizeStr}</span>
                          )}
                        </div>
                      </div>

                      {/* Right indicator */}
                      {isFolder ? (
                        <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
                      ) : (
                        item.webViewLink && (
                          <a
                            href={item.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="p-1.5 rounded-lg text-neutral-400 hover:text-[#1a73e8] hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0"
                            title="Podgląd w Google Drive"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )
                      )}
                    </div>
                  );
                })}
              </div>

              {nextPageToken && (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    disabled={isLoadingMore}
                    onClick={() => loadFiles({ append: true, token: nextPageToken })}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:border-[#20808D] hover:text-[#20808D] cursor-pointer disabled:opacity-50"
                  >
                    {isLoadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Załaduj więcej</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-neutral-200/80 dark:border-neutral-800 bg-[#FAFAFA] dark:bg-[#141515] flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={saveAsTemplate}
              onChange={(e) => setSaveAsTemplate(e.target.checked)}
              className="rounded border-neutral-300 dark:border-neutral-600 accent-[#20808D] w-3.5 h-3.5 cursor-pointer"
            />
            <Bookmark className="w-3.5 h-3.5 text-[#20808D]" />
            <span>Zapisz jako wspólny wzór ({protocolShortLabel})</span>
          </label>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={isImporting}
              className="px-3.5 py-2 rounded-xl text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/60 dark:hover:bg-neutral-800 cursor-pointer disabled:opacity-50"
            >
              Anuluj
            </button>
            <button
              type="button"
              onClick={handleImportSelected}
              disabled={selectedItems.length === 0 || isImporting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#20808D] hover:bg-[#1a6b76] disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              {isImporting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span className="max-w-[220px] truncate">
                    {importProgressText || "Importowanie..."}
                  </span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    Importuj zaznaczone{selectedItems.length > 0 ? ` (${selectedItems.length})` : ""}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
