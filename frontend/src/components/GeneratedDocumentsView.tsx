import React, { useState, useEffect, useRef } from "react";
import {
  FileCheck2,
  Printer,
  Download,
  Copy,
  Check,
  Pencil,
  Trash2,
  Loader2,
  Sparkles,
  FileText,
  Camera,
  Plus,
  ArrowLeft,
  ArrowRight,
  FolderInput,
  LayoutGrid,
  Rows2,
  ExternalLink,
  RefreshCw,
  CloudDownload,
  AlertCircle,
} from "lucide-react";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { getProtocolMeta } from "../services/inspectionTemplate";
import {
  exportProtocolToGoogleDocs,
  pullMarkdownFromGoogleDoc,
  hasCachedDriveToken,
} from "../services/googleDocsExport";
import type {
  GeneratedDocument,
  NoteSourceFile,
  ProtocolPhotoAttachment,
} from "../services/api";

type GalleryPrintLayout = "grid4" | "grid6" | "large2";

interface GeneratedDocumentsViewProps {
  documents: GeneratedDocument[];
  selectedDocId: string | null;
  onSelectDoc: (docId: string) => void;
  onUpdateDocument: (
    docId: string,
    updates: {
      title?: string;
      content?: string;
      attachments?: ProtocolPhotoAttachment[];
      google_doc_id?: string | null;
      google_doc_url?: string | null;
    }
  ) => Promise<void>;
  onDeleteDocument: (docId: string) => Promise<void>;
  onUploadPhotoAttachment?: (
    docId: string,
    file: File,
    caption?: string,
    section?: string
  ) => Promise<void>;
  sourcePhotos?: NoteSourceFile[];
  onImportSourcePhotos?: (
    docId: string,
    sourcesToMove: NoteSourceFile[],
    removeFromSources: boolean
  ) => Promise<void>;
  onImageClick?: (src: string, alt?: string) => void;
  isGenerating?: boolean;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildPrintableGalleryHtml(
  attachments: ProtocolPhotoAttachment[],
  layout: GalleryPrintLayout,
  protocolTitle: string
): string {
  if (!attachments || attachments.length === 0) return "";

  const cols = layout === "large2" ? 1 : 2;
  const imgHeightMm = layout === "grid6" ? 52 : layout === "large2" ? 102 : 76;
  const rowsHtml: string[] = [];

  for (let i = 0; i < attachments.length; i += cols) {
    const slice = attachments.slice(i, i + cols);
    const cells = slice.map((att, offset) => {
      const photoNum = i + offset + 1;
      const sectionPart =
        att.section && att.section.trim() && att.section !== "Dokumentacja fotograficzna"
          ? `<span class="photo-section"> · ${escapeHtml(att.section.trim())}</span>`
          : "";
      return `
        <td class="photo-cell" style="width: ${cols === 1 ? "100%" : "50%"};">
          <div class="photo-card">
            <div class="photo-frame" style="height: ${imgHeightMm}mm;">
              <img src="${escapeHtml(att.url)}" alt="${escapeHtml(att.caption)}" style="max-height: ${imgHeightMm}mm;" />
            </div>
            <div class="photo-caption">
              <div class="photo-meta"><strong>Fot. ${photoNum}.</strong>${sectionPart}</div>
              <div class="photo-desc">${escapeHtml(att.caption)}</div>
            </div>
          </div>
        </td>`;
    });

    if (cols === 2 && slice.length === 1) {
      cells.push(`<td class="photo-cell photo-cell-empty" style="width: 50%;"></td>`);
    }

    rowsHtml.push(`<tr class="photo-row">${cells.join("")}</tr>`);
  }

  return `
  <section class="protocol-gallery-section">
    <div class="gallery-header">
      <div class="gallery-kicker">Załącznik do protokołu</div>
      <h2 class="gallery-title">Dokumentacja fotograficzna (${attachments.length} ${
    attachments.length === 1 ? "zdjęcie" : attachments.length < 5 ? "zdjęcia" : "zdjęć"
  })</h2>
      <div class="gallery-subtitle">${escapeHtml(protocolTitle)}</div>
    </div>
    <table class="photo-grid-table" cellspacing="0" cellpadding="0">
      <tbody>
        ${rowsHtml.join("\n")}
      </tbody>
    </table>
  </section>`;
}

function buildPrintableHtml(
  title: string,
  bodyInnerHtml: string,
  attachments: ProtocolPhotoAttachment[],
  layout: GalleryPrintLayout
): string {
  const galleryHtml = buildPrintableGalleryHtml(attachments, layout, title);

  return `<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4 portrait; margin: 15mm 14mm 16mm 14mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #111827;
      font-size: 10.5pt;
      line-height: 1.5;
      max-width: 182mm;
      margin: 0 auto;
      padding: 12px;
      background: #ffffff;
    }
    h1 { font-size: 15.5pt; margin: 0 0 12px; color: #111827; border-bottom: 2px solid #111827; padding-bottom: 8px; }
    h2 { font-size: 12pt; margin: 18px 0 8px; color: #111827; border-bottom: 1px solid #d1d5db; padding-bottom: 4px; page-break-after: avoid; break-after: avoid; }
    h3 { font-size: 10.5pt; margin: 13px 0 5px; color: #1f2937; page-break-after: avoid; break-after: avoid; }
    p { margin: 0 0 8px; }
    ul, ol { margin: 0 0 10px; padding-left: 20px; }
    li { margin-bottom: 3.5px; }
    table { width: 100%; border-collapse: collapse; margin: 10px 0 14px; font-size: 9.2pt; page-break-inside: auto; }
    tr { page-break-inside: avoid; break-inside: avoid; }
    th, td { border: 1px solid #9ca3af; padding: 5.5px 7.5px; text-align: left; vertical-align: top; }
    th { background: #f3f4f6; font-weight: 600; }
    blockquote { border-left: 3px solid #20808D; margin: 10px 0; padding: 4px 12px; color: #374151; }
    img { max-width: 100%; max-height: 92mm; object-fit: contain; border-radius: 4px; margin: 6px 0; }
    hr { border: none; border-top: 1px solid #d1d5db; margin: 14px 0; }
    .no-print { display: none !important; }

    /* Oficjalna galeria fotograficzna A4 */
    .protocol-gallery-section {
      page-break-before: always;
      break-before: page;
      margin-top: 0;
    }
    .gallery-header {
      border-bottom: 2px solid #111827;
      padding-bottom: 6px;
      margin-bottom: 10px;
      page-break-after: avoid;
      break-after: avoid;
    }
    .gallery-kicker {
      font-size: 8.5pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #20808D;
      margin-bottom: 2px;
    }
    .gallery-title {
      font-size: 13.5pt;
      margin: 0;
      border: none;
      padding: 0;
      color: #111827;
    }
    .gallery-subtitle {
      font-size: 9pt;
      color: #4b5563;
      margin-top: 3px;
    }
    table.photo-grid-table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 4mm;
      margin: 0 -4mm;
      width: calc(100% + 8mm);
      border: none;
    }
    tr.photo-row {
      page-break-inside: avoid;
      break-inside: avoid;
    }
    td.photo-cell {
      border: none;
      padding: 0;
      vertical-align: top;
    }
    td.photo-cell-empty {
      border: none;
      background: transparent;
    }
    .photo-card {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      overflow: hidden;
      background: #ffffff;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .photo-frame {
      width: 100%;
      background: #f8fafc;
      display: flex;
      align-items: center;
      justify-content: center;
      text-align: center;
      border-bottom: 1px solid #e2e8f0;
      overflow: hidden;
    }
    .photo-frame img {
      width: 100%;
      height: 100%;
      object-fit: contain;
      margin: 0;
      border-radius: 0;
      display: block;
    }
    .photo-caption {
      padding: 6px 8px;
      font-size: 8.8pt;
      line-height: 1.38;
      color: #1f2937;
    }
    .photo-meta {
      font-size: 8.5pt;
      color: #111827;
      margin-bottom: 2px;
    }
    .photo-section {
      color: #4b5563;
      font-weight: 500;
    }
    .photo-desc {
      color: #374151;
    }

    @media print {
      body { padding: 0; max-width: none; }
    }
  </style>
</head>
<body>
${bodyInnerHtml}
${galleryHtml}
</body>
</html>`;
}

export const GeneratedDocumentsView: React.FC<GeneratedDocumentsViewProps> = ({
  documents,
  selectedDocId,
  onSelectDoc,
  onUpdateDocument,
  onDeleteDocument,
  onUploadPhotoAttachment,
  sourcePhotos = [],
  onImportSourcePhotos,
  onImageClick,
  isGenerating = false,
}) => {
  const activeDoc =
    documents.find((d) => d.id === selectedDocId) || documents[0] || null;

  const [isEditing, setIsEditing] = useState(false);
  const [draftContent, setDraftContent] = useState(activeDoc?.content || "");
  const [draftTitle, setDraftTitle] = useState(activeDoc?.title || "");
  const [isSaving, setIsSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  // Galeria A4
  const [printLayout, setPrintLayout] = useState<GalleryPrintLayout>("grid4");
  const [editingCaptionId, setEditingCaptionId] = useState<string | null>(null);
  const [captionDraft, setCaptionDraft] = useState("");
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isImportingPhotos, setIsImportingPhotos] = useState(false);
  const [galleryError, setGalleryError] = useState<string | null>(null);

  // Google Docs integration
  const [isExportingGDoc, setIsExportingGDoc] = useState(false);
  const [isPullingGDoc, setIsPullingGDoc] = useState(false);
  const [gdocError, setGdocError] = useState<string | null>(null);
  const [gdocNotice, setGdocNotice] = useState<string | null>(null);

  const renderedDocRef = useRef<HTMLDivElement>(null);
  const addPhotoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setIsEditing(false);
    setDraftContent(activeDoc?.content || "");
    setDraftTitle(activeDoc?.title || "");
    setEditingCaptionId(null);
    setGalleryError(null);
    setGdocError(null);
    setGdocNotice(null);
  }, [activeDoc?.id, activeDoc?.content, activeDoc?.title]);

  const attachments = activeDoc?.attachments || [];
  const existingAttachmentUrls = new Set(attachments.map((a) => a.url));
  const importableSourcePhotos = sourcePhotos.filter(
    (s) => s.url && !existingAttachmentUrls.has(s.url)
  );

  const handleSave = async () => {
    if (!activeDoc) return;
    setIsSaving(true);
    try {
      await onUpdateDocument(activeDoc.id, {
        title: draftTitle.trim() || activeDoc.title,
        content: draftContent,
      });
      setIsEditing(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handlePrintPdf = () => {
    if (!activeDoc || !renderedDocRef.current) return;
    const html = buildPrintableHtml(
      activeDoc.title,
      renderedDocRef.current.innerHTML,
      attachments,
      printLayout
    );
    const win = window.open("", "_blank");
    if (!win) {
      alert("Przeglądarka zablokowała nowe okno. Zezwól na wyskakujące okna, aby wydrukować PDF.");
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();

    // Poczekaj aż wszystkie zdjęcia w galerii A4 się załadują przed uruchomieniem druku
    const triggerPrint = () => {
      const imgs = Array.from(win.document.images || []);
      if (imgs.length === 0) {
        setTimeout(() => win.print(), 250);
        return;
      }
      let done = false;
      const runOnce = () => {
        if (done) return;
        done = true;
        setTimeout(() => win.print(), 200);
      };
      Promise.all(
        imgs.map(
          (img) =>
            img.complete
              ? Promise.resolve()
              : new Promise<void>((resolve) => {
                  img.addEventListener("load", () => resolve(), { once: true });
                  img.addEventListener("error", () => resolve(), { once: true });
                })
        )
      ).then(runOnce);
      setTimeout(runOnce, 4500);
    };
    setTimeout(triggerPrint, 200);
  };

  const handleDownloadWord = () => {
    if (!activeDoc || !renderedDocRef.current) return;
    const html = buildPrintableHtml(
      activeDoc.title,
      renderedDocRef.current.innerHTML,
      attachments,
      printLayout
    );
    const blob = new Blob(["\ufeff", html], {
      type: "application/msword;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName = activeDoc.title
      .replace(/[^a-zA-Z0-9ąćęłńóśźżĄĆĘŁŃÓŚŹŻ _-]/g, "")
      .trim()
      .replace(/\s+/g, "_");
    a.href = url;
    a.download = `${safeName || "protokol_przegladu"}.doc`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportToGoogleDocs = async (forceUpdateExisting = false) => {
    if (!activeDoc || !renderedDocRef.current) return;
    setIsExportingGDoc(true);
    setGdocError(null);
    setGdocNotice(null);

    // Jeśli mamy już aktywny token Drive w pamięci, otwórz kartę od razu synchronicznie (bez blokady popupów)
    let preOpenedTab: Window | null = null;
    if (hasCachedDriveToken()) {
      preOpenedTab = window.open("", "_blank");
      if (preOpenedTab) {
        preOpenedTab.document.write(
          "<html><body style='font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;color:#374151;'>Tworzenie dokumentu w Dokumentach Google...</body></html>"
        );
      }
    }

    try {
      const result = await exportProtocolToGoogleDocs({
        title: activeDoc.title,
        bodyInnerHtml: renderedDocRef.current.innerHTML,
        attachments,
        layout: printLayout,
        existingGoogleDocId: forceUpdateExisting ? activeDoc.google_doc_id : activeDoc.google_doc_id,
      });

      await onUpdateDocument(activeDoc.id, {
        google_doc_id: result.id,
        google_doc_url: result.webViewLink,
      });

      if (preOpenedTab && !preOpenedTab.closed) {
        preOpenedTab.location.href = result.webViewLink;
        setGdocNotice(
          forceUpdateExisting
            ? "Zaktualizowano dokument w Google Docs i otwarto go w nowej karcie."
            : "Utworzono dokument w Google Docs i otwarto go w nowej karcie."
        );
      } else {
        const opened = window.open(result.webViewLink, "_blank", "noopener,noreferrer");
        if (opened) {
          setGdocNotice(
            forceUpdateExisting
              ? "Zaktualizowano dokument w Google Docs."
              : "Utworzono dokument w Google Docs i otwarto go w nowej karcie."
          );
        } else {
          setGdocNotice(
            "Dokument gotowy w Google Docs! Kliknij przycisk „Otwórz w Google Docs”, aby rozpocząć edycję."
          );
        }
      }
    } catch (err: any) {
      if (preOpenedTab && !preOpenedTab.closed) {
        preOpenedTab.close();
      }
      setGdocError(err?.message || "Nie udało się wyeksportować protokołu do Google Docs.");
    } finally {
      setIsExportingGDoc(false);
    }
  };

  const handlePullFromGoogleDocs = async () => {
    if (!activeDoc?.google_doc_id) return;
    setIsPullingGDoc(true);
    setGdocError(null);
    setGdocNotice(null);
    try {
      const updatedMarkdown = await pullMarkdownFromGoogleDoc(activeDoc.google_doc_id);
      if (!updatedMarkdown) {
        throw new Error("Dokument Google jest pusty.");
      }
      await onUpdateDocument(activeDoc.id, { content: updatedMarkdown });
      setGdocNotice("Pobrano najnowsze zmiany z Dokumentów Google do KeepGoals.");
    } catch (err: any) {
      setGdocError(err?.message || "Nie udało się pobrać zmian z Dokumentów Google.");
    } finally {
      setIsPullingGDoc(false);
    }
  };

  const handleMoveAttachment = async (index: number, delta: -1 | 1) => {
    if (!activeDoc) return;
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= attachments.length) return;
    const next = [...attachments];
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved);
    await onUpdateDocument(activeDoc.id, { attachments: next });
  };

  const handleDeleteAttachment = async (attId: string) => {
    if (!activeDoc) return;
    const next = attachments.filter((a) => a.id !== attId);
    await onUpdateDocument(activeDoc.id, { attachments: next });
  };

  const handleCommitCaption = async (attId: string) => {
    if (!activeDoc) return;
    const trimmed = captionDraft.trim();
    setEditingCaptionId(null);
    if (!trimmed) return;
    const next = attachments.map((a) =>
      a.id === attId ? { ...a, caption: trimmed } : a
    );
    await onUpdateDocument(activeDoc.id, { attachments: next });
  };

  const handleDirectPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!activeDoc || !onUploadPhotoAttachment || !e.target.files?.length) return;
    const files = Array.from(e.target.files);
    e.target.value = "";
    setIsUploadingPhoto(true);
    setGalleryError(null);
    try {
      for (const file of files) {
        await onUploadPhotoAttachment(activeDoc.id, file);
      }
    } catch (err: any) {
      setGalleryError(err?.message || "Nie udało się dodać zdjęcia do galerii.");
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handleImportFromSources = async () => {
    if (!activeDoc || !onImportSourcePhotos || importableSourcePhotos.length === 0) return;
    setIsImportingPhotos(true);
    setGalleryError(null);
    try {
      await onImportSourcePhotos(activeDoc.id, importableSourcePhotos, true);
    } catch (err: any) {
      setGalleryError(err?.message || "Nie udało się przenieść zdjęć do galerii protokołu.");
    } finally {
      setIsImportingPhotos(false);
    }
  };

  if (isGenerating && documents.length === 0) {
    return (
      <div className="py-16 flex flex-col items-center justify-center text-center space-y-3">
        <Loader2 className="w-7 h-7 text-[#20808D] animate-spin" />
        <div className="text-sm font-semibold text-neutral-800 dark:text-neutral-100">
          AI analizuje notatkę i załączone źródła...
        </div>
        <p className="text-xs text-neutral-500 max-w-md">
          Tworzenie kompletnego protokołu przeglądu budowlanego (może potrwać 15–40 s przy
          dużych plikach PDF i zdjęciach).
        </p>
      </div>
    );
  }

  if (!activeDoc) {
    return (
      <div className="py-16 flex flex-col items-center justify-center text-center space-y-3 border border-dashed border-neutral-200 dark:border-neutral-800 rounded-2xl px-6">
        <div className="w-11 h-11 rounded-xl bg-[#20808D]/10 text-[#20808D] flex items-center justify-center">
          <FileCheck2 className="w-5 h-5" />
        </div>
        <div className="text-sm font-semibold text-neutral-800 dark:text-neutral-100">
          Brak wygenerowanych dokumentów końcowych
        </div>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-md leading-relaxed">
          Wybierz typ protokołu w lewym panelu (roczny, 5-letni, gazowy, kominiarski lub
          elektryczny), opcjonalnie dodaj pliki źródłowe i kliknij{" "}
          <strong className="text-neutral-700 dark:text-neutral-200">Generuj</strong>.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Document switcher when multiple documents exist */}
      {documents.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-neutral-200/70 dark:border-neutral-800">
          {documents.map((doc) => {
            const isActive = doc.id === activeDoc.id;
            const meta = getProtocolMeta(doc.document_type);
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => onSelectDoc(doc.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer max-w-[320px] ${
                  isActive
                    ? "bg-[#20808D]/10 border-[#20808D] text-[#20808D] dark:text-[#2AB3C6]"
                    : "bg-white dark:bg-neutral-900 border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-neutral-300"
                }`}
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 shrink-0">
                  {meta.shortLabel}
                </span>
                <span className="truncate">{doc.title}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Header & Export Toolbar */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-neutral-200/80 dark:border-neutral-800">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#20808D] dark:text-[#2AB3C6]">
              <Sparkles className="w-3 h-3" />
              <span>{activeDoc.document_type_label}</span>
            </span>
            {activeDoc.used_template_name && (
              <span className="text-[11px] px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                Wzór: {activeDoc.used_template_name}
              </span>
            )}
            {attachments.length > 0 && (
              <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-medium">
                <Camera className="w-3 h-3" />
                <span>Galeria A4: {attachments.length} zdj.</span>
              </span>
            )}
          </div>

          {isEditing ? (
            <input
              type="text"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              className="w-full text-lg font-semibold bg-neutral-50 dark:bg-neutral-900 border border-[#20808D] rounded-lg px-2.5 py-1 outline-none"
            />
          ) : (
            <h2 className="text-lg sm:text-xl font-semibold text-neutral-900 dark:text-neutral-50">
              {activeDoc.title}
            </h2>
          )}

          <div className="text-xs text-neutral-500 dark:text-neutral-400 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              Wygenerowano:{" "}
              {new Date(activeDoc.created_at).toLocaleString("pl-PL", {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </span>
            {activeDoc.used_sources && activeDoc.used_sources.length > 0 && (
              <>
                <span>·</span>
                <span>
                  Użyte źródła ({activeDoc.used_sources.length}):{" "}
                  {activeDoc.used_sources.map((s) => s.name).join(", ")}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {isEditing ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setDraftContent(activeDoc.content);
                  setDraftTitle(activeDoc.title);
                  setIsEditing(false);
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                Anuluj
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#20808D] hover:bg-[#1a6b76] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
              >
                {isSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>Zapisz</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Edytuj</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(activeDoc.content);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 cursor-pointer"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-[#20808D]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copied ? "Skopiowano" : "Kopiuj"}</span>
              </button>

              {activeDoc.google_doc_url ? (
                <a
                  href={activeDoc.google_doc_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1a73e8] hover:bg-[#1557b0] text-white text-xs font-medium transition-colors"
                  title="Otwórz ten protokół bezpośrednio w Dokumentach Google"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Otwórz w Google Docs</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => handleExportToGoogleDocs(false)}
                  disabled={isExportingGDoc}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1a73e8] hover:bg-[#1557b0] disabled:opacity-60 text-white text-xs font-medium transition-colors cursor-pointer"
                  title="Utwórz natywny dokument z tabelami i galerią A4 na swoim Dysku Google i edytuj go w Google Docs"
                >
                  {isExportingGDoc ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ExternalLink className="w-3.5 h-3.5" />
                  )}
                  <span>{isExportingGDoc ? "Eksportuję do Docs..." : "Edytuj w Google Docs"}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleDownloadWord}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-[#20808D] hover:text-[#20808D] text-xs font-medium text-neutral-700 dark:text-neutral-200 cursor-pointer"
                title="Pobierz dokument wraz z galerią A4 do Word / Google Docs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Word (.doc)</span>
              </button>

              <button
                type="button"
                onClick={handlePrintPdf}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#20808D] hover:bg-[#1a6b76] text-white text-xs font-medium cursor-pointer"
                title="Drukuj lub zapisz jako oficjalny PDF A4 (z galerią fotograficzną)"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Drukuj / PDF</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (window.confirm("Usunąć ten wygenerowany dokument?")) {
                    onDeleteDocument(activeDoc.id);
                  }
                }}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                title="Usuń dokument"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Google Docs sync bar & status banners */}
      {(activeDoc.google_doc_url || gdocNotice || gdocError) && (
        <div className="space-y-2">
          {activeDoc.google_doc_url && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/25 border border-blue-200/80 dark:border-blue-900/60 text-xs">
              <div className="flex items-center gap-2 text-blue-900 dark:text-blue-200 font-medium">
                <FileText className="w-4 h-4 text-[#1a73e8] shrink-0" />
                <span>Protokół połączony z Dokumentami Google</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleExportToGoogleDocs(true)}
                  disabled={isExportingGDoc || isPullingGDoc}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-neutral-900 border border-blue-200 dark:border-blue-800 hover:border-[#1a73e8] text-blue-800 dark:text-blue-200 font-medium transition-colors cursor-pointer disabled:opacity-50"
                  title="Nadpisz Dokument Google bieżącą treścią i galerią zdjęć z KeepGoals"
                >
                  {isExportingGDoc ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3 h-3" />
                  )}
                  <span>Wyślij aktualizację do Docs</span>
                </button>

                <button
                  type="button"
                  onClick={handlePullFromGoogleDocs}
                  disabled={isPullingGDoc || isExportingGDoc}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-neutral-900 border border-blue-200 dark:border-blue-800 hover:border-[#1a73e8] text-blue-800 dark:text-blue-200 font-medium transition-colors cursor-pointer disabled:opacity-50"
                  title="Pobierz poprawki wprowadzone w Dokumentach Google z powrotem do KeepGoals"
                >
                  {isPullingGDoc ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <CloudDownload className="w-3 h-3" />
                  )}
                  <span>Pobierz poprawki z Docs</span>
                </button>
              </div>
            </div>
          )}

          {gdocNotice && (
            <div className="px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
              <span>{gdocNotice}</span>
              {activeDoc.google_doc_url && (
                <a
                  href={activeDoc.google_doc_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold underline shrink-0"
                >
                  Otwórz ↗
                </a>
              )}
            </div>
          )}

          {gdocError && (
            <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{gdocError}</span>
            </div>
          )}
        </div>
      )}

      {/* Document Body */}
      {isEditing ? (
        <textarea
          value={draftContent}
          onChange={(e) => setDraftContent(e.target.value)}
          rows={28}
          className="w-full bg-neutral-50/70 dark:bg-neutral-900/50 border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 sm:p-5 text-sm leading-7 font-sans text-neutral-800 dark:text-neutral-200 outline-none focus:border-[#20808D]"
        />
      ) : (
        <div ref={renderedDocRef} className="pb-4">
          <MarkdownRenderer
            variant="document"
            content={activeDoc.content}
            onChange={async (updatedMd) => {
              await onUpdateDocument(activeDoc.id, { content: updatedMd });
            }}
            onImageClick={onImageClick}
          />
        </div>
      )}

      {/* ── ZAŁĄCZNIK FOTOGRAFICZNY (GALERIA A4 NA KOŃCU PROTOKOŁU) ──────── */}
      <section className="mt-8 pt-6 border-t-2 border-neutral-200 dark:border-neutral-800 space-y-4 pb-12">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#20808D] dark:text-[#2AB3C6]">
              Załącznik do protokołu • Wydruk A4
            </div>
            <h3 className="text-base sm:text-lg font-semibold text-neutral-900 dark:text-neutral-50 flex items-center gap-2">
              <Camera className="w-4 h-4 text-[#20808D]" />
              <span>Dokumentacja fotograficzna ({attachments.length})</span>
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Wybór układu strony A4 */}
            <div className="inline-flex items-center rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setPrintLayout("grid4")}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  printLayout === "grid4"
                    ? "bg-white dark:bg-neutral-800 text-[#20808D] shadow-xs"
                    : "text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                }`}
                title="Układ A4: 2 kolumny, 4 wyraźne zdjęcia na stronę (zalecane)"
              >
                <LayoutGrid className="w-3 h-3" />
                <span>4 / str. A4</span>
              </button>
              <button
                type="button"
                onClick={() => setPrintLayout("grid6")}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  printLayout === "grid6"
                    ? "bg-white dark:bg-neutral-800 text-[#20808D] shadow-xs"
                    : "text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                }`}
                title="Układ A4: 2 kolumny, 6 kompaktowych zdjęć na stronę"
              >
                <span>6 / str. A4</span>
              </button>
              <button
                type="button"
                onClick={() => setPrintLayout("large2")}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  printLayout === "large2"
                    ? "bg-white dark:bg-neutral-800 text-[#20808D] shadow-xs"
                    : "text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                }`}
                title="Układ A4: 1 kolumna, 2 duże zdjęcia na stronę"
              >
                <Rows2 className="w-3 h-3" />
                <span>2 duże / A4</span>
              </button>
            </div>

            {/* Przenieś zdjęcia, które wcześniej wpadły do plików źródłowych */}
            {onImportSourcePhotos && importableSourcePhotos.length > 0 && (
              <button
                type="button"
                onClick={handleImportFromSources}
                disabled={isImportingPhotos}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300/80 dark:border-amber-800 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-xs font-medium transition-colors cursor-pointer disabled:opacity-60"
                title="Przenieś zdjęcia z lewego panelu plików źródłowych bezpośrednio do galerii protokołu A4"
              >
                {isImportingPhotos ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FolderInput className="w-3.5 h-3.5" />
                )}
                <span>
                  Przenieś z plików źródłowych ({importableSourcePhotos.length})
                </span>
              </button>
            )}

            {/* Bezpośrednie dodanie zdjęcia do galerii protokołu */}
            {onUploadPhotoAttachment && (
              <>
                <input
                  ref={addPhotoInputRef}
                  type="file"
                  accept="image/*,.heic,.heif"
                  multiple
                  onChange={handleDirectPhotoUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => addPhotoInputRef.current?.click()}
                  disabled={isUploadingPhoto}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-[#20808D] hover:text-[#20808D] text-xs font-medium text-neutral-700 dark:text-neutral-200 transition-colors cursor-pointer disabled:opacity-60"
                >
                  {isUploadingPhoto ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  <span>Dodaj zdjęcie</span>
                </button>
              </>
            )}
          </div>
        </div>

        {galleryError && (
          <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
            {galleryError}
          </div>
        )}

        {attachments.length === 0 ? (
          <div className="rounded-xl border border-dashed border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-900/30 p-6 text-center space-y-2">
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Brak zdjęć w galerii protokołu. Zatwierdź klatki w prawym panelu{" "}
              <strong className="text-neutral-700 dark:text-neutral-200">
                Załączniki zdjęciowe (AI + klatki)
              </strong>
              , dodaj zdjęcie przyciskiem powyżej lub przenieś zdjęcia z plików źródłowych —
              zostaną automatycznie ułożone na stronach A4 do druku PDF i Worda.
            </p>
          </div>
        ) : (
          <div
            className={`grid gap-4 ${
              printLayout === "large2"
                ? "grid-cols-1 max-w-2xl"
                : "grid-cols-1 sm:grid-cols-2"
            }`}
          >
            {attachments.map((att, idx) => {
              const isEditingThis = editingCaptionId === att.id;
              return (
                <figure
                  key={att.id}
                  className="group rounded-xl border border-neutral-200/90 dark:border-neutral-800 bg-white dark:bg-[#1D1E1E] overflow-hidden flex flex-col shadow-xs"
                >
                  {/* Zdjęcie */}
                  <div className="relative aspect-[4/3] bg-neutral-100/80 dark:bg-neutral-950 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-center overflow-hidden">
                    <img
                      src={att.url}
                      alt={att.caption}
                      loading="lazy"
                      onClick={() => onImageClick?.(att.url, `Fot. ${idx + 1}. ${att.caption}`)}
                      className="w-full h-full object-contain cursor-zoom-in"
                    />

                    {/* Numer zdjęcia */}
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-neutral-900/80 text-white text-[11px] font-semibold">
                      Fot. {idx + 1}
                    </span>

                    {/* Kontrolki kolejności i usuwania */}
                    <div className="absolute top-2 right-2 flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveAttachment(idx, -1)}
                        className="p-1 rounded-md bg-black/65 hover:bg-black/85 text-white disabled:opacity-30 cursor-pointer"
                        title="Przesuń wcześniej"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === attachments.length - 1}
                        onClick={() => handleMoveAttachment(idx, 1)}
                        className="p-1 rounded-md bg-black/65 hover:bg-black/85 text-white disabled:opacity-30 cursor-pointer"
                        title="Przesuń później"
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteAttachment(att.id)}
                        className="p-1 rounded-md bg-rose-600/85 hover:bg-rose-600 text-white cursor-pointer"
                        title="Usuń z galerii protokołu"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Podpis oficjalny */}
                  <figcaption className="p-3 space-y-1 flex-1 flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-neutral-900 dark:text-neutral-100">
                        Fot. {idx + 1}.
                        {att.section &&
                          att.section !== "Dokumentacja fotograficzna" && (
                            <span className="font-normal text-neutral-500 dark:text-neutral-400">
                              {" "}
                              · {att.section}
                            </span>
                          )}
                      </span>
                      {!isEditingThis && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCaptionId(att.id);
                            setCaptionDraft(att.caption);
                          }}
                          className="p-1 rounded text-neutral-400 hover:text-[#20808D] hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                          title="Edytuj podpis zdjęcia"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    {isEditingThis ? (
                      <div className="flex items-start gap-1.5 pt-0.5">
                        <textarea
                          rows={2}
                          value={captionDraft}
                          onChange={(e) => setCaptionDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              handleCommitCaption(att.id);
                            }
                            if (e.key === "Escape") setEditingCaptionId(null);
                          }}
                          autoFocus
                          className="flex-1 px-2 py-1 text-xs rounded-lg border border-[#20808D] bg-neutral-50 dark:bg-neutral-900 text-neutral-800 dark:text-neutral-100 outline-none resize-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleCommitCaption(att.id)}
                          className="p-1.5 rounded-lg bg-[#20808D] text-white hover:bg-[#1a6b76] cursor-pointer"
                          title="Zapisz podpis"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <p
                        onClick={() => {
                          setEditingCaptionId(att.id);
                          setCaptionDraft(att.caption);
                        }}
                        className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed cursor-text"
                      >
                        {att.caption}
                      </p>
                    )}
                  </figcaption>
                </figure>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
