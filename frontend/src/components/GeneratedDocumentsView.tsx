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
} from "lucide-react";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { getProtocolMeta } from "../services/inspectionTemplate";
import type { GeneratedDocument } from "../services/api";

interface GeneratedDocumentsViewProps {
  documents: GeneratedDocument[];
  selectedDocId: string | null;
  onSelectDoc: (docId: string) => void;
  onUpdateDocument: (docId: string, updates: { title?: string; content?: string }) => Promise<void>;
  onDeleteDocument: (docId: string) => Promise<void>;
  onImageClick?: (src: string, alt?: string) => void;
  isGenerating?: boolean;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function buildPrintableHtml(title: string, bodyInnerHtml: string): string {
  return `<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4; margin: 18mm 16mm 18mm 16mm; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #111827;
      font-size: 11pt;
      line-height: 1.55;
      max-width: 190mm;
      margin: 0 auto;
      padding: 16px;
    }
    h1 { font-size: 16pt; margin: 0 0 12px; color: #111827; border-bottom: 2px solid #111827; padding-bottom: 8px; }
    h2 { font-size: 12.5pt; margin: 20px 0 8px; color: #111827; border-bottom: 1px solid #d1d5db; padding-bottom: 4px; page-break-after: avoid; }
    h3 { font-size: 11pt; margin: 14px 0 6px; color: #1f2937; page-break-after: avoid; }
    p { margin: 0 0 8px; }
    ul, ol { margin: 0 0 10px; padding-left: 22px; }
    li { margin-bottom: 4px; }
    table { width: 100%; border-collapse: collapse; margin: 10px 0 14px; font-size: 9.5pt; page-break-inside: auto; }
    tr { page-break-inside: avoid; }
    th, td { border: 1px solid #9ca3af; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #f3f4f6; font-weight: 600; }
    blockquote { border-left: 3px solid #20808D; margin: 10px 0; padding: 4px 12px; color: #374151; }
    img { max-width: 100%; max-height: 95mm; object-fit: contain; border-radius: 6px; margin: 8px 0; }
    hr { border: none; border-top: 1px solid #d1d5db; margin: 14px 0; }
    @media print {
      body { padding: 0; }
    }
  </style>
</head>
<body>
${bodyInnerHtml}
</body>
</html>`;
}

export const GeneratedDocumentsView: React.FC<GeneratedDocumentsViewProps> = ({
  documents,
  selectedDocId,
  onSelectDoc,
  onUpdateDocument,
  onDeleteDocument,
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
  const renderedDocRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setIsEditing(false);
    setDraftContent(activeDoc?.content || "");
    setDraftTitle(activeDoc?.title || "");
  }, [activeDoc?.id, activeDoc?.content, activeDoc?.title]);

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
    const html = buildPrintableHtml(activeDoc.title, renderedDocRef.current.innerHTML);
    const win = window.open("", "_blank");
    if (!win) {
      alert("Przeglądarka zablokowała nowe okno. Zezwól na wyskakujące okna, aby wydrukować PDF.");
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => {
      win.print();
    }, 350);
  };

  const handleDownloadWord = () => {
    if (!activeDoc || !renderedDocRef.current) return;
    const html = buildPrintableHtml(activeDoc.title, renderedDocRef.current.innerHTML);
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
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#20808D] dark:text-[#2AB3C6]">
              <Sparkles className="w-3 h-3" />
              <span>{activeDoc.document_type_label}</span>
            </span>
            {activeDoc.used_template_name && (
              <span className="text-[11px] px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                Wzór: {activeDoc.used_template_name}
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
                {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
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
                {copied ? <Check className="w-3.5 h-3.5 text-[#20808D]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? "Skopiowano" : "Kopiuj"}</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadWord}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-[#20808D] hover:text-[#20808D] text-xs font-medium text-neutral-700 dark:text-neutral-200 cursor-pointer"
                title="Pobierz dokument do edycji w Word / Google Docs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Word (.doc)</span>
              </button>

              <button
                type="button"
                onClick={handlePrintPdf}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#20808D] hover:bg-[#1a6b76] text-white text-xs font-medium cursor-pointer"
                title="Drukuj lub zapisz jako oficjalny PDF A4"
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

      {/* Document Body */}
      {isEditing ? (
        <textarea
          value={draftContent}
          onChange={(e) => setDraftContent(e.target.value)}
          rows={28}
          className="w-full bg-neutral-50/70 dark:bg-neutral-900/50 border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 sm:p-5 text-sm leading-7 font-sans text-neutral-800 dark:text-neutral-200 outline-none focus:border-[#20808D]"
        />
      ) : (
        <div ref={renderedDocRef} className="pb-10">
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
    </div>
  );
};
