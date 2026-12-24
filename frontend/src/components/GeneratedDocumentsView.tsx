import React, { Suspense, lazy, useState, useEffect, useRef, useMemo } from "react";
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
  Image as ImageIcon,
  Upload,
  X,
  Star,
  Building2,
} from "lucide-react";
import { MarkdownRenderer, type MarkdownMediaLinkPayload } from "./MarkdownRenderer";
const RichMarkdownEditor = lazy(() =>
  import("./RichMarkdownEditor").then((m) => ({ default: m.RichMarkdownEditor }))
);
import { FloorPlanEditor, buildStandaloneFloorPlanSvg } from "./FloorPlanEditor";
import { getProtocolMeta } from "../services/inspectionTemplate";
import {
  exportProtocolToGoogleDocs,
  pullMarkdownFromGoogleDoc,
  hasCachedDriveToken,
} from "../services/googleDocsExport";
import type {
  FloorPlanData,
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
      cover_photo_url?: string | null;
      attachments?: ProtocolPhotoAttachment[];
      google_doc_id?: string | null;
      google_doc_url?: string | null;
      floor_plan?: FloorPlanData | null;
    }
  ) => Promise<void>;
  onDeleteDocument: (docId: string) => Promise<void>;
  onUploadCoverPhoto?: (docId: string, file: File) => Promise<void>;
  onGenerateFloorPlan?: (
    docId: string,
    refinementInstruction?: string,
    currentPlan?: FloorPlanData | null
  ) => Promise<void>;
  onRenderVisualFloorPlan?: (
    docId: string,
    options: {
      floorPlan: FloorPlanData;
      sketchDataUrl: string;
      style: "2d_furnished" | "3d_isometric";
      extraNotes?: string;
      addToGallery: boolean;
    }
  ) => Promise<void>;
  onSaveFloorPlanPng?: (docId: string, pngDataUrl: string, caption?: string) => Promise<void>;
  onUploadPhotoAttachment?: (
    docId: string,
    file: File,
    caption?: string,
    section?: string
  ) => Promise<void>;
  notePhotos?: { src: string; alt: string }[];
  sourcePhotos?: NoteSourceFile[];
  onImportSourcePhotos?: (
    docId: string,
    sourcesToMove: NoteSourceFile[],
    removeFromSources: boolean
  ) => Promise<void>;
  onImageClick?: (src: string, alt?: string) => void;
  onMediaLinkClick?: (media: MarkdownMediaLinkPayload) => void;
  activeMediaUrl?: string | null;
  isGenerating?: boolean;
  isSyncedToAgentOS?: boolean;
  agentOSPropertyUrl?: string | null;
  onConvertToSalesOffer?: () => void;
}

function extractSalesOfferDraft(markdown: string): string {
  if (!markdown) return "";
  const match = markdown.match(
    /##\s+[^\n]*(?:SZKIC OFERTY SPRZEDAŻY|OFERTY SPRZEDAŻY)[^\n]*\n([\s\S]*?)(?=\n##\s+\d+\.|\n##\s+PODSUMOWANIE|$)/i
  );
  if (!match || !match[1]) return "";
  return match[1]
    .replace(/^###\s+/gm, "")
    .replace(/\*\*/g, "")
    .trim();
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

function buildPrintableFloorPlanHtml(floorPlan?: FloorPlanData | null): string {
  if (!floorPlan || !floorPlan.rooms || floorPlan.rooms.length === 0) return "";
  const svgStr = buildStandaloneFloorPlanSvg(floorPlan);
  return `
  <section class="floor-plan-print-section" style="page-break-before: always; break-before: page; margin-top: 12px;">
    <div class="gallery-header">
      <div class="gallery-kicker">Załącznik graficzny do protokołu</div>
      <h2 class="gallery-title">Rzut poglądowy mieszkania (2D)</h2>
      <div class="gallery-subtitle">${escapeHtml(floorPlan.scale_note || "Wymiary orientacyjne w metrach")}</div>
    </div>
    <div style="border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; background: #ffffff; text-align: center;">
      ${svgStr}
    </div>
  </section>`;
}

function buildPrintableHtml(
  title: string,
  bodyInnerHtml: string,
  attachments: ProtocolPhotoAttachment[],
  layout: GalleryPrintLayout,
  floorPlan?: FloorPlanData | null
): string {
  const floorPlanHtml = buildPrintableFloorPlanHtml(floorPlan);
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
${floorPlanHtml}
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
  onUploadCoverPhoto,
  onGenerateFloorPlan,
  onRenderVisualFloorPlan,
  onSaveFloorPlanPng,
  onUploadPhotoAttachment,
  notePhotos = [],
  sourcePhotos = [],
  onImportSourcePhotos,
  onImageClick,
  onMediaLinkClick,
  activeMediaUrl,
  isGenerating = false,
  isSyncedToAgentOS = false,
  agentOSPropertyUrl = null,
  onConvertToSalesOffer,
}) => {
  const activeDoc =
    documents.find((d) => d.id === selectedDocId) || documents[0] || null;

  const [isEditing, setIsEditing] = useState(false);
  const [draftContent, setDraftContent] = useState(activeDoc?.content || "");
  const [draftTitle, setDraftTitle] = useState(activeDoc?.title || "");
  const [isSaving, setIsSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedOffer, setCopiedOffer] = useState(false);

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

  // Zdjęcie na stronę tytułową
  const [isCoverPickerOpen, setIsCoverPickerOpen] = useState(false);
  const [isUpdatingCover, setIsUpdatingCover] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);

  const renderedDocRef = useRef<HTMLDivElement>(null);
  const addPhotoInputRef = useRef<HTMLInputElement>(null);
  const coverPhotoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setIsEditing(false);
    setDraftContent(activeDoc?.content || "");
    setDraftTitle(activeDoc?.title || "");
    setEditingCaptionId(null);
    setGalleryError(null);
    setGdocError(null);
    setGdocNotice(null);
    setCoverError(null);
    setIsCoverPickerOpen(false);
  }, [activeDoc?.id, activeDoc?.content, activeDoc?.title]);

  const attachments = activeDoc?.attachments || [];
  const existingAttachmentUrls = new Set(attachments.map((a) => a.url));
  const importableSourcePhotos = sourcePhotos.filter(
    (s) => s.url && !existingAttachmentUrls.has(s.url)
  );

  // Wykryj bieżące zdjęcie tytułowe (z pola cover_photo_url lub z części tytułowej Markdown)
  const effectiveCoverPhotoUrl = useMemo(() => {
    if (activeDoc?.cover_photo_url && activeDoc.cover_photo_url.trim()) {
      return activeDoc.cover_photo_url.trim();
    }
    if (!activeDoc?.content) return "";
    const firstSecIdx = activeDoc.content.search(/\n##\s+/);
    const titleHead =
      firstSecIdx > 0 ? activeDoc.content.slice(0, firstSecIdx) : activeDoc.content.slice(0, 1800);
    const m = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/.exec(titleHead);
    return m ? m[1] : "";
  }, [activeDoc?.cover_photo_url, activeDoc?.content]);

  // Wszystkie zdjęcia dostępne do wyboru na stronę tytułową (Galeria A4 + Notatka + Źródła)
  const coverPhotoCandidates = useMemo(() => {
    const list: { url: string; label: string; origin: string }[] = [];
    const seen = new Set<string>();
    const addCandidate = (url: string | undefined, label: string, origin: string) => {
      const clean = (url || "").trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      list.push({ url: clean, label: label || "Zdjęcie", origin });
    };
    for (const att of attachments) {
      addCandidate(att.url, att.caption || "Zdjęcie z galerii A4", "Galeria A4");
    }
    for (const p of notePhotos) {
      addCandidate(p.src, p.alt || "Zdjęcie z notatki", "Notatka");
    }
    for (const s of sourcePhotos) {
      addCandidate(s.url, s.name || "Zdjęcie źródłowe", "Źródła");
    }
    return list;
  }, [attachments, notePhotos, sourcePhotos]);

  const handleSelectCoverPhoto = async (newUrl: string) => {
    if (!activeDoc) return;
    setIsUpdatingCover(true);
    setCoverError(null);
    try {
      await onUpdateDocument(activeDoc.id, { cover_photo_url: newUrl });
      setIsCoverPickerOpen(false);
      if (activeDoc.google_doc_url) {
        setGdocNotice(
          newUrl
            ? "Zmieniono zdjęcie na stronie tytułowej. Kliknij „Wyślij aktualizację do Docs”, aby odświeżyć plik w Dokumentach Google."
            : "Usunięto zdjęcie ze strony tytułowej. Kliknij „Wyślij aktualizację do Docs”, aby odświeżyć plik w Dokumentach Google."
        );
      }
    } catch (err: any) {
      setCoverError(err?.message || "Nie udało się zmienić zdjęcia na stronie tytułowej.");
    } finally {
      setIsUpdatingCover(false);
    }
  };

  const handleCoverPhotoFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !activeDoc || !onUploadCoverPhoto) return;
    setIsUpdatingCover(true);
    setCoverError(null);
    try {
      await onUploadCoverPhoto(activeDoc.id, file);
      setIsCoverPickerOpen(false);
      if (activeDoc.google_doc_url) {
        setGdocNotice(
          "Wgrano nowe zdjęcie na stronę tytułową. Kliknij „Wyślij aktualizację do Docs”, aby odświeżyć plik w Dokumentach Google."
        );
      }
    } catch (err: any) {
      setCoverError(err?.message || "Nie udało się wgrać nowego zdjęcia na stronę tytułową.");
    } finally {
      setIsUpdatingCover(false);
    }
  };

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
      printLayout,
      activeDoc.floor_plan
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
      printLayout,
      activeDoc.floor_plan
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
      <div className="py-16 flex flex-col items-center justify-center text-center space-y-3 rounded-2xl bg-ws-surface-low dark:bg-neutral-900/40 px-6">
        <Loader2 className="w-7 h-7 text-ws-primary animate-spin" />
        <div className="font-headline text-base font-semibold text-ws-on-surface dark:text-neutral-100">
          AI analizuje notatkę i załączone źródła...
        </div>
        <p className="text-xs text-ws-on-surface-variant max-w-md">
          Tworzenie kompletnego protokołu przeglądu budowlanego (może potrwać 15–40 s przy
          dużych plikach PDF i zdjęciach).
        </p>
      </div>
    );
  }

  if (!activeDoc) {
    return (
      <div className="py-16 flex flex-col items-center justify-center text-center space-y-3 bg-ws-surface-low dark:bg-neutral-900/40 border border-dashed border-ws-outline-variant dark:border-neutral-800 rounded-2xl px-6">
        <div className="w-12 h-12 rounded-full bg-ws-primary-container dark:bg-[#005BBF]/25 text-ws-primary flex items-center justify-center">
          <FileCheck2 className="w-5 h-5" />
        </div>
        <div className="font-headline text-base font-semibold text-ws-on-surface dark:text-neutral-100">
          Brak wygenerowanych dokumentów końcowych
        </div>
        <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 max-w-md leading-relaxed">
          Wybierz typ protokołu w lewym panelu (roczny, 5-letni, gazowy, kominiarski,
          elektryczny lub <strong>odbiór mieszkania</strong>), opcjonalnie dodaj pliki źródłowe i kliknij{" "}
          <strong className="text-ws-on-surface dark:text-neutral-200">Generuj</strong>.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5 font-body">
      {/* Document switcher when multiple documents exist */}
      {documents.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-ws-outline-variant/60 dark:border-neutral-800">
          {documents.map((doc) => {
            const isActive = doc.id === activeDoc.id;
            const meta = getProtocolMeta(doc.document_type);
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => onSelectDoc(doc.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer max-w-[320px] ${
                  isActive
                    ? "bg-ws-primary-container border-ws-primary/40 text-ws-on-primary-container dark:bg-[#005BBF]/25 dark:text-blue-200"
                    : "bg-ws-surface-low dark:bg-neutral-900 border-ws-outline-variant dark:border-neutral-800 text-ws-on-surface-variant dark:text-neutral-300 hover:bg-ws-surface-container"
                }`}
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded-full bg-ws-surface-lowest/90 dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300 shrink-0">
                  {meta.shortLabel}
                </span>
                <span className="truncate">{doc.title}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Header & Export Toolbar */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-ws-outline-variant/70 dark:border-neutral-800">
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-ws-primary-container dark:bg-[#005BBF]/25 text-ws-on-primary-container dark:text-blue-200 text-xs font-medium">
              <Sparkles className="w-3 h-3" />
              <span>{activeDoc.document_type_label}</span>
            </span>
            {activeDoc.used_template_name && (
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300">
                Wzór: {activeDoc.used_template_name}
              </span>
            )}
            {attachments.length > 0 && (
              <span className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-ws-success-container dark:bg-emerald-950/40 text-ws-on-success-container dark:text-emerald-300 font-medium tabular-nums">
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
              className="w-full font-headline text-lg font-semibold bg-ws-surface-low dark:bg-neutral-900 border border-ws-primary rounded-xl px-3 py-1.5 outline-none"
            />
          ) : (
            <h2 className="font-headline text-lg sm:text-xl font-semibold text-ws-on-surface dark:text-neutral-50">
              {activeDoc.title}
            </h2>
          )}

          <div className="text-xs text-ws-on-surface-variant dark:text-neutral-400 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="tabular-nums">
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
                className="px-3.5 py-1.5 rounded-full text-xs font-medium text-ws-on-surface-variant dark:text-neutral-300 hover:bg-ws-surface-container dark:hover:bg-neutral-800 cursor-pointer"
              >
                Anuluj
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 hover:bg-ws-surface-low dark:hover:bg-neutral-800 text-xs font-medium text-ws-on-surface dark:text-neutral-200 cursor-pointer"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 hover:bg-ws-surface-low dark:hover:bg-neutral-800 text-xs font-medium text-ws-on-surface dark:text-neutral-200 cursor-pointer"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-ws-primary" />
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
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-xs font-medium transition-colors"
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
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-ws-primary hover:bg-[#004A9F] disabled:opacity-60 text-white text-xs font-medium transition-colors cursor-pointer"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary hover:text-ws-primary text-xs font-medium text-ws-on-surface dark:text-neutral-200 cursor-pointer"
                title="Pobierz dokument wraz z galerią A4 do Word / Google Docs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Word (.doc)</span>
              </button>

              <button
                type="button"
                onClick={handlePrintPdf}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-ws-primary-container dark:bg-[#005BBF]/25 hover:bg-ws-surface-high text-ws-on-primary-container dark:text-blue-200 text-xs font-medium cursor-pointer transition-colors"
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
                className="p-2 rounded-full text-ws-on-surface-variant hover:text-ws-error hover:bg-ws-error-container/60 dark:hover:bg-rose-950/30 cursor-pointer"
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
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 rounded-2xl bg-ws-primary-container/70 dark:bg-blue-950/25 border border-ws-primary/20 dark:border-blue-900/60 text-xs">
              <div className="flex items-center gap-2 text-ws-on-primary-container dark:text-blue-200 font-medium">
                <FileText className="w-4 h-4 text-ws-primary shrink-0" />
                <span>Protokół połączony z Dokumentami Google</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleExportToGoogleDocs(true)}
                  disabled={isExportingGDoc || isPullingGDoc}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-primary/25 dark:border-blue-800 hover:border-ws-primary text-ws-on-primary-container dark:text-blue-200 font-medium transition-colors cursor-pointer disabled:opacity-50"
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
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-primary/25 dark:border-blue-800 hover:border-ws-primary text-ws-on-primary-container dark:text-blue-200 font-medium transition-colors cursor-pointer disabled:opacity-50"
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
            <div className="px-4 py-2.5 rounded-2xl bg-ws-success-container dark:bg-emerald-950/30 border border-ws-success/20 dark:border-emerald-800/60 text-xs text-ws-on-success-container dark:text-emerald-200 flex items-center justify-between gap-2">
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
            <div className="px-4 py-2.5 rounded-2xl bg-ws-error-container dark:bg-rose-950/30 border border-ws-error/25 dark:border-rose-800 text-xs text-ws-on-error-container dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{gdocError}</span>
            </div>
          )}
        </div>
      )}

      {/* Baner 1-klikowej konwersji protokołu odbioru mieszkania w ofertę sprzedaży AgentOS */}
      {activeDoc.document_type === "apartment_handover_inspection" && (
        <div className="rounded-2xl border border-ws-primary/25 dark:border-blue-800/60 bg-ws-primary-container/55 dark:bg-[#005BBF]/15 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-full bg-ws-primary text-white flex items-center justify-center shrink-0 mt-0.5">
              <Building2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-ws-on-primary-container dark:text-blue-100">
                {isSyncedToAgentOS
                  ? "Mieszkanie przeniesione do AgentOS jako oferta nieruchomości"
                  : "Zamień przegląd mieszkania w ofertę sprzedaży nieruchomości"}
              </div>
              <p className="text-[11px] text-ws-on-primary-container/80 dark:text-blue-200/80 leading-relaxed mt-0.5">
                {isSyncedToAgentOS
                  ? "Opis lokalu, stan techniczny, walory położenia, zdjęcia i wideo są już w kartotece AgentOS."
                  : "1 kliknięciem wyślesz do AgentOS komplet materiałów: zdjęcia mieszkania, wideo, ocenę techniczną, walory położenia i gotowy szkic oferty."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={async () => {
                const draft =
                  extractSalesOfferDraft(activeDoc.content || "") || activeDoc.content || "";
                try {
                  await navigator.clipboard.writeText(draft);
                  setCopiedOffer(true);
                  setTimeout(() => setCopiedOffer(false), 2200);
                } catch {}
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-primary/25 dark:border-blue-800 hover:border-ws-primary text-ws-on-primary-container dark:text-blue-200 text-xs font-medium transition-colors cursor-pointer"
              title="Skopiuj gotowy tekst ogłoszenia sprzedaży (sekcja 7) do schowka"
            >
              {copiedOffer ? (
                <Check className="w-3.5 h-3.5 text-ws-success" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedOffer ? "Skopiowano ofertę" : "Kopiuj opis oferty"}</span>
            </button>

            {isSyncedToAgentOS && agentOSPropertyUrl ? (
              <a
                href={agentOSPropertyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-ws-primary hover:bg-ws-primary-hover text-white text-xs font-medium transition-colors"
              >
                <span>Otwórz ofertę w AgentOS</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            ) : (
              onConvertToSalesOffer && (
                <button
                  type="button"
                  onClick={onConvertToSalesOffer}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-ws-primary hover:bg-ws-primary-hover text-white text-xs font-medium transition-colors cursor-pointer"
                >
                  <Building2 className="w-3.5 h-3.5" />
                  <span>Zamień w ofertę sprzedaży (AgentOS)</span>
                </button>
              )
            )}
          </div>
        </div>
      )}

      {/* Pasek zarządzania zdjęciem na stronie tytułowej (poza wydrukiem) */}
      <div className="rounded-2xl border border-ws-outline-variant/75 dark:border-neutral-800 bg-ws-surface-low dark:bg-neutral-900/40 px-4 py-3 space-y-2.5">
        <input
          ref={coverPhotoInputRef}
          type="file"
          accept="image/*,.heic,.heif"
          onChange={handleCoverPhotoFileUpload}
          className="hidden"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {effectiveCoverPhotoUrl ? (
              <button
                type="button"
                onClick={() =>
                  onImageClick?.(
                    effectiveCoverPhotoUrl,
                    `Zdjęcie tytułowe — ${activeDoc.title}`
                  )
                }
                className="shrink-0 rounded-xl overflow-hidden border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary transition-colors cursor-zoom-in"
                title="Powiększ zdjęcie tytułowe"
              >
                <img
                  src={effectiveCoverPhotoUrl}
                  alt="Zdjęcie tytułowe"
                  className="w-14 h-10 object-cover block"
                />
              </button>
            ) : (
              <div className="w-14 h-10 rounded-xl border border-dashed border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-lowest dark:bg-neutral-900 flex items-center justify-center shrink-0 text-ws-outline">
                <ImageIcon className="w-4 h-4" />
              </div>
            )}

            <div className="min-w-0">
              <div className="text-xs font-semibold text-ws-on-surface dark:text-neutral-100 flex items-center gap-1.5">
                <span>Zdjęcie na stronie tytułowej</span>
                {effectiveCoverPhotoUrl && (
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-ws-success-container dark:bg-emerald-950/50 text-ws-on-success-container dark:text-emerald-300">
                    Aktywne
                  </span>
                )}
              </div>
              <div className="text-[11px] text-ws-on-surface-variant dark:text-neutral-400 truncate">
                {effectiveCoverPhotoUrl
                  ? "Zmień w dowolnym momencie — aktualizuje podgląd, PDF, Word i Google Docs"
                  : "Brak zdjęcia tytułowego — wgraj z dysku lub wybierz z notatki / galerii"}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {onUploadCoverPhoto && (
              <button
                type="button"
                onClick={() => coverPhotoInputRef.current?.click()}
                disabled={isUpdatingCover}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary hover:text-ws-primary text-xs font-medium text-ws-on-surface dark:text-neutral-200 transition-colors cursor-pointer disabled:opacity-50"
                title="Wgraj nowe zdjęcie z dysku lub telefonu (JPG, PNG, WebP, HEIC)"
              >
                {isUpdatingCover ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-ws-primary" />
                ) : (
                  <Upload className="w-3.5 h-3.5 text-ws-primary" />
                )}
                <span>{effectiveCoverPhotoUrl ? "Zmień z dysku" : "Wgraj z dysku"}</span>
              </button>
            )}

            {coverPhotoCandidates.length > 0 && (
              <button
                type="button"
                onClick={() => setIsCoverPickerOpen((prev) => !prev)}
                disabled={isUpdatingCover}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  isCoverPickerOpen
                    ? "bg-ws-primary-container border-ws-primary/40 text-ws-on-primary-container dark:bg-[#005BBF]/25 dark:text-blue-200"
                    : "bg-ws-surface-lowest dark:bg-neutral-900 border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary hover:text-ws-primary text-ws-on-surface dark:text-neutral-200"
                }`}
                title="Wybierz zdjęcie tytułowe spośród zdjęć z notatki, źródeł i galerii A4"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Wybierz ze zdjęć ({coverPhotoCandidates.length})</span>
              </button>
            )}

            {effectiveCoverPhotoUrl && (
              <button
                type="button"
                onClick={() => handleSelectCoverPhoto("")}
                disabled={isUpdatingCover}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-medium text-ws-on-surface-variant hover:text-ws-error hover:bg-ws-error-container/60 dark:hover:bg-rose-950/30 transition-colors cursor-pointer disabled:opacity-50"
                title="Usuń zdjęcie ze strony tytułowej"
              >
                <X className="w-3.5 h-3.5" />
                <span>Usuń</span>
              </button>
            )}
          </div>
        </div>

        {coverError && (
          <div className="px-3 py-1.5 rounded-xl bg-ws-error-container dark:bg-rose-950/30 border border-ws-error/25 dark:border-rose-800 text-[11px] text-ws-on-error-container dark:text-rose-300">
            {coverError}
          </div>
        )}

        {isCoverPickerOpen && coverPhotoCandidates.length > 0 && (
          <div className="pt-2.5 border-t border-ws-outline-variant/60 dark:border-neutral-800">
            <div className="text-[11px] text-ws-on-surface-variant dark:text-neutral-400 mb-2">
              Kliknij wybrane zdjęcie, aby ustawić je na stronie tytułowej protokołu:
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 gap-2 max-h-56 overflow-y-auto pr-0.5">
              {coverPhotoCandidates.map((cand) => {
                const isSelected = effectiveCoverPhotoUrl === cand.url;
                return (
                  <button
                    key={cand.url}
                    type="button"
                    disabled={isUpdatingCover}
                    onClick={() => handleSelectCoverPhoto(cand.url)}
                    title={`${cand.label} (${cand.origin})`}
                    className={`group relative rounded-xl overflow-hidden border-2 text-left transition-all cursor-pointer bg-ws-surface-lowest dark:bg-neutral-900 ${
                      isSelected
                        ? "border-ws-primary ring-2 ring-ws-primary/25"
                        : "border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary"
                    }`}
                  >
                    <div className="aspect-[4/3] bg-ws-surface-low dark:bg-neutral-950 overflow-hidden">
                      <img
                        src={cand.url}
                        alt={cand.label}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-150"
                      />
                    </div>
                    <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded-full bg-ws-on-surface/75 text-white text-[9px] font-medium leading-none">
                      {cand.origin}
                    </span>
                    {isSelected && (
                      <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-ws-primary text-white flex items-center justify-center">
                        <Check className="w-2.5 h-2.5" />
                      </span>
                    )}
                    <div className="px-1.5 py-1 text-[10px] text-ws-on-surface-variant dark:text-neutral-300 truncate">
                      {cand.label}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Document Body */}
      {isEditing ? (
        <Suspense
          fallback={
            <div className="min-h-[520px] rounded-2xl border border-ws-outline-variant/80 dark:border-neutral-800 bg-ws-surface-low/60 dark:bg-neutral-900/40 flex items-center justify-center text-sm text-ws-on-surface-variant">
              Ładowanie edytora...
            </div>
          }
        >
          <RichMarkdownEditor
            value={draftContent}
            onChange={setDraftContent}
            autoFocus
            minHeightClass="min-h-[520px]"
            placeholder="Edytuj treść dokumentu..."
          />
        </Suspense>
      ) : (
        <div ref={renderedDocRef} className="pb-4">
          <MarkdownRenderer
            variant="document"
            content={activeDoc.content}
            groupCompletedItems={false}
            onChange={async (updatedMd) => {
              await onUpdateDocument(activeDoc.id, { content: updatedMd });
            }}
            onImageClick={onImageClick}
            onMediaLinkClick={onMediaLinkClick}
            activeMediaUrl={activeMediaUrl}
          />
        </div>
      )}

      {/* ── EDYTOWALNY RZUT MIESZKANIA (AI 2D + WIZUALIZACJA Z MEBLAMI) ──── */}
      {(activeDoc.document_type === "apartment_handover_inspection" || activeDoc.floor_plan) &&
        onGenerateFloorPlan &&
        onRenderVisualFloorPlan &&
        onSaveFloorPlanPng && (
          <div className="mt-6">
            <FloorPlanEditor
              floorPlan={activeDoc.floor_plan}
              protocolTitle={activeDoc.title}
              onSaveFloorPlan={async (updatedPlan) => {
                await onUpdateDocument(activeDoc.id, { floor_plan: updatedPlan });
              }}
              onGenerateFloorPlan={async (refinementInstruction, currentPlan) => {
                await onGenerateFloorPlan(activeDoc.id, refinementInstruction, currentPlan);
              }}
              onRenderVisualFloorPlan={async (options) => {
                await onRenderVisualFloorPlan(activeDoc.id, options);
              }}
              onSavePngToGallery={async (pngDataUrl, caption) => {
                await onSaveFloorPlanPng(activeDoc.id, pngDataUrl, caption);
              }}
              onImageClick={onImageClick}
            />
          </div>
        )}

      {/* ── ZAŁĄCZNIK FOTOGRAFICZNY (GALERIA A4 NA KOŃCU PROTOKOŁU) ──────── */}
      <section className="mt-8 pt-6 border-t border-ws-outline-variant/80 dark:border-neutral-800 space-y-4 pb-12">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-medium text-ws-primary dark:text-blue-300">
              Załącznik do protokołu · Wydruk A4
            </div>
            <h3 className="font-headline text-base sm:text-lg font-semibold text-ws-on-surface dark:text-neutral-50 flex items-center gap-2">
              <Camera className="w-4 h-4 text-ws-primary" />
              <span>Dokumentacja fotograficzna ({attachments.length})</span>
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Wybór układu strony A4 */}
            <div className="inline-flex items-center rounded-full border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setPrintLayout("grid4")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium transition-colors cursor-pointer ${
                  printLayout === "grid4"
                    ? "bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-on-primary-container dark:text-blue-200"
                    : "text-ws-on-surface-variant hover:text-ws-on-surface dark:hover:text-neutral-200"
                }`}
                title="Układ A4: 2 kolumny, 4 wyraźne zdjęcia na stronę (zalecane)"
              >
                <LayoutGrid className="w-3 h-3" />
                <span>4 / str. A4</span>
              </button>
              <button
                type="button"
                onClick={() => setPrintLayout("grid6")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium transition-colors cursor-pointer ${
                  printLayout === "grid6"
                    ? "bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-on-primary-container dark:text-blue-200"
                    : "text-ws-on-surface-variant hover:text-ws-on-surface dark:hover:text-neutral-200"
                }`}
                title="Układ A4: 2 kolumny, 6 kompaktowych zdjęć na stronę"
              >
                <span>6 / str. A4</span>
              </button>
              <button
                type="button"
                onClick={() => setPrintLayout("large2")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium transition-colors cursor-pointer ${
                  printLayout === "large2"
                    ? "bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-on-primary-container dark:text-blue-200"
                    : "text-ws-on-surface-variant hover:text-ws-on-surface dark:hover:text-neutral-200"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-warning-container dark:bg-amber-950/40 border border-ws-warning/25 dark:border-amber-800 text-ws-on-warning-container dark:text-amber-200 hover:opacity-90 text-xs font-medium transition-opacity cursor-pointer disabled:opacity-60"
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary hover:text-ws-primary text-xs font-medium text-ws-on-surface dark:text-neutral-200 transition-colors cursor-pointer disabled:opacity-60"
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
          <div className="p-3 rounded-2xl bg-ws-error-container dark:bg-rose-950/30 border border-ws-error/25 dark:border-rose-800 text-xs text-ws-on-error-container dark:text-rose-300">
            {galleryError}
          </div>
        )}

        {attachments.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-ws-outline-variant dark:border-neutral-800 bg-ws-surface-low dark:bg-neutral-900/30 p-6 text-center space-y-2">
            <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400">
              Brak zdjęć w galerii protokołu. Zatwierdź klatki w prawym panelu{" "}
              <strong className="text-ws-on-surface dark:text-neutral-200">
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
                  className="group rounded-2xl border border-ws-outline-variant/80 dark:border-neutral-800 bg-ws-surface-low dark:bg-[#1D1E1E] overflow-hidden flex flex-col"
                >
                  {/* Zdjęcie */}
                  <div className="relative aspect-[4/3] bg-ws-surface-container/60 dark:bg-neutral-950 border-b border-ws-outline-variant/60 dark:border-neutral-800 flex items-center justify-center overflow-hidden">
                    <img
                      src={att.url}
                      alt={att.caption}
                      loading="lazy"
                      onClick={() => onImageClick?.(att.url, `Fot. ${idx + 1}. ${att.caption}`)}
                      className="w-full h-full object-contain cursor-zoom-in"
                    />

                    {/* Numer zdjęcia */}
                    <div className="absolute top-2 left-2 flex items-center gap-1">
                      <span className="px-2.5 py-0.5 rounded-full bg-ws-on-surface/80 text-white text-[11px] font-wsmono font-medium tabular-nums">
                        Fot. {idx + 1}
                      </span>
                      {effectiveCoverPhotoUrl === att.url && (
                        <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-ws-primary text-white text-[10px] font-medium">
                          <Star className="w-2.5 h-2.5 fill-current" />
                          <span>Tytułowe</span>
                        </span>
                      )}
                    </div>

                    {/* Kontrolki kolejności, strony tytułowej i usuwania */}
                    <div className="absolute top-2 right-2 flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                      <button
                        type="button"
                        disabled={isUpdatingCover || effectiveCoverPhotoUrl === att.url}
                        onClick={() => handleSelectCoverPhoto(att.url)}
                        className={`p-1.5 rounded-full text-white cursor-pointer disabled:opacity-40 ${
                          effectiveCoverPhotoUrl === att.url
                            ? "bg-ws-primary"
                            : "bg-ws-on-surface/70 hover:bg-ws-primary"
                        }`}
                        title={
                          effectiveCoverPhotoUrl === att.url
                            ? "To zdjęcie jest ustawione na stronie tytułowej"
                            : "Ustaw jako zdjęcie na stronie tytułowej"
                        }
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${
                            effectiveCoverPhotoUrl === att.url ? "fill-current" : ""
                          }`}
                        />
                      </button>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveAttachment(idx, -1)}
                        className="p-1.5 rounded-full bg-ws-on-surface/70 hover:bg-ws-on-surface text-white disabled:opacity-30 cursor-pointer"
                        title="Przesuń wcześniej"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === attachments.length - 1}
                        onClick={() => handleMoveAttachment(idx, 1)}
                        className="p-1.5 rounded-full bg-ws-on-surface/70 hover:bg-ws-on-surface text-white disabled:opacity-30 cursor-pointer"
                        title="Przesuń później"
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteAttachment(att.id)}
                        className="p-1.5 rounded-full bg-ws-error/85 hover:bg-ws-error text-white cursor-pointer"
                        title="Usuń z galerii protokołu"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Podpis oficjalny */}
                  <figcaption className="p-3.5 space-y-1 flex-1 flex flex-col justify-between bg-ws-surface-lowest dark:bg-[#1D1E1E]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-ws-on-surface dark:text-neutral-100">
                        Fot. {idx + 1}.
                        {att.section &&
                          att.section !== "Dokumentacja fotograficzna" && (
                            <span className="font-normal text-ws-on-surface-variant dark:text-neutral-400">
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
                          className="p-1 rounded-full text-ws-outline hover:text-ws-primary hover:bg-ws-surface-container dark:hover:bg-neutral-800 cursor-pointer"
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
                          className="flex-1 px-2.5 py-1.5 text-xs rounded-xl border border-ws-primary bg-ws-surface-low dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 outline-none resize-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleCommitCaption(att.id)}
                          className="p-1.5 rounded-full bg-ws-primary text-white hover:bg-[#004A9F] cursor-pointer"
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
                        className="text-xs text-ws-on-surface-variant dark:text-neutral-300 leading-relaxed cursor-text"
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
