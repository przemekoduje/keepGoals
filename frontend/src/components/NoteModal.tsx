import React, { useEffect, useState, useRef, useMemo } from "react";
import {
  ArrowLeft,
  Share2,
  MoreVertical,
  Pin,
  Trash2,
  Type,
  Tag,
  Bold,
  Italic,
  Underline,
  Eraser,
  List,
  ListOrdered,
  ListTodo,
  Sparkles,
  CalendarDays,
  X,
  Mail,
  FileText,
  AlignLeft,
  Copy,
  Check,
  Send,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FolderKanban,
  RotateCw,
  Loader2,
  AlertCircle,
  Clock,
  Eye,
  CheckCircle2,
  Building2,
  ExternalLink,
  Pencil,
  Video,
  Mic,
  Images,
  Download,
  ArrowUpRight,
  FileCheck2,
  FolderOpen,
} from "lucide-react";
import { MarkdownRenderer, extractDocumentHeadings } from "./MarkdownRenderer";
import { NoteAIChatModal } from "./NoteAIChatModal";
import { HandoffModal } from "./HandoffModal";
import { AgentOSExportModal } from "./AgentOSExportModal";
import { NoteSourcesPanel } from "./NoteSourcesPanel";
import type { GenerateProtocolOptions } from "./NoteSourcesPanel";
import { GeneratedDocumentsView } from "./GeneratedDocumentsView";
import {
  VideoFramePickerPanel,
  type NoteVideoSource,
  type ApprovedFramePayload,
} from "./VideoFramePickerPanel";
import { getProtocolMeta } from "../services/inspectionTemplate";
import { useAuth } from "../context/AuthContext";
import {
  resolveAgentOSPropertyUrl,
  sendNoteEmail,
  fetchNoteSources,
  uploadNoteSourceFile,
  updateNoteSourceFile,
  compileNoteSourceBlueprint,
  deleteNoteSourceFile,
  fetchGeneratedDocuments,
  generateFinalDocument,
  updateGeneratedDocument,
  uploadProtocolAttachment,
  deleteGeneratedDocument,
} from "../services/api";
import type {
  Note,
  Project,
  NoteSourceFile,
  SourceCategory,
  SourceScope,
  GeneratedDocument,
  ProtocolPhotoAttachment,
  InspectionProtocolType,
} from "../services/api";

const API_URL = import.meta.env.VITE_API_URL || "";

interface NoteModalProps {
  note: Note;
  onClose: () => void;
  formatNoteDate: (dateStr: string) => string;
  handleNoteContentChange: (noteId: string, newContent: string) => Promise<void>;
  onTogglePin?: (noteId: string, currentPinStatus: boolean) => void;
  onDelete?: (noteId: string) => void;
  onUpdateTitle?: (noteId: string, newTitle: string) => void;
  onUpdateLabel?: (noteId: string, newLabel: string) => void;
  onUpdateProject?: (noteId: string, projectId: string | null) => void;
  onUpdateProjects?: (noteId: string, projectIds: string[]) => void;
  onHandoffSuccess?: () => void;
  onReanalyze?: (noteId: string) => void;
  projects?: Project[];
}

interface ExtractedImage {
  src: string;
  alt: string;
}

type ActiveTab = "document" | "generated" | "sources" | "transcript" | "photos" | "events";

function extractMarkdownImages(markdown: string): ExtractedImage[] {
  const results: ExtractedImage[] = [];
  const seen = new Set<string>();
  const regex = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    const alt = (match[1] || "").trim();
    const src = (match[2] || "").trim();
    if (src && !seen.has(src)) {
      seen.add(src);
      results.push({ src, alt: alt || `Zdjęcie ${results.length + 1}` });
    }
  }
  return results;
}

function getChecklistStats(markdown: string): { done: number; total: number } {
  const lines = markdown.split("\n");
  let done = 0;
  let total = 0;
  for (const line of lines) {
    const match = /^\s*[-*]\s+\[([ xX])\]\s*/.exec(line);
    if (match) {
      total += 1;
      if (match[1].toLowerCase() === "x") done += 1;
    }
  }
  return { done, total };
}

function formatNoteTypeLabel(noteType: string): string {
  if (!noteType || noteType === "daily_morning" || noteType === "generic") {
    return "Szybka notatka";
  }
  if (noteType === "technical_inspection") {
    return "Przegląd techniczny";
  }
  return noteType;
}

export const NoteModal: React.FC<NoteModalProps> = ({
  note,
  onClose,
  formatNoteDate,
  handleNoteContentChange,
  onTogglePin,
  onDelete,
  onUpdateTitle,
  onUpdateLabel,
  onUpdateProject,
  onUpdateProjects,
  onHandoffSuccess,
  onReanalyze,
  projects = [],
}) => {
  const { user } = useAuth();
  const isAudio = Boolean(
    note.media_type?.startsWith("audio") || note.media_url?.startsWith("data:audio")
  );
  const isVideo = Boolean(
    note.media_type?.startsWith("video") || note.media_url?.startsWith("data:video")
  );
  const resolvedMediaUrl = note.media_url
    ? note.media_url.startsWith("data:") || note.media_url.startsWith("http")
      ? note.media_url
      : `${API_URL}${note.media_url}`
    : "";

  const currentProjectIds =
    note.project_ids && note.project_ids.length > 0
      ? note.project_ids
      : note.project_id
        ? [note.project_id]
        : [];

  const assignedProjects = useMemo(
    () => projects.filter((p) => currentProjectIds.includes(p.id)),
    [projects, currentProjectIds]
  );

  const [activeTab, setActiveTab] = useState<ActiveTab>("document");
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const [isProjectDropdownOpen, setIsProjectDropdownOpen] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(note.title || "");
  const [showAiChat, setShowAiChat] = useState(false);
  const [editContent, setEditContent] = useState(note.content);
  const [isSaving, setIsSaving] = useState(false);
  const [copiedNote, setCopiedNote] = useState(false);
  const [dismissedEvents, setDismissedEvents] = useState<number[]>([]);
  const [isHandoffOpen, setIsHandoffOpen] = useState(false);
  const [isAgentOSModalOpen, setIsAgentOSModalOpen] = useState(false);
  const [handoffPrefillName, setHandoffPrefillName] = useState("");
  const isRealEstate = Boolean(note.is_real_estate || note.agentos_property_id);
  const isSyncedToAgentOS = Boolean(note.agentos_property_url);
  const [selectedDelegationId, setSelectedDelegationId] = useState<string | null>(null);
  const selectedDelegation = note.delegations?.find((d) => d.id === selectedDelegationId);

  const [copiedTranscript, setCopiedTranscript] = useState(false);
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [recipientEmail, setRecipientEmail] = useState(user?.email || "");
  const [isSendingEmail, setIsSendingEmail] = useState(false);
  const [emailStatusMessage, setEmailStatusMessage] = useState<string | null>(null);

  // Extracted content metadata
  const extractedImages = useMemo(() => extractMarkdownImages(note.content), [note.content]);
  const noteVideos = useMemo<NoteVideoSource[]>(() => {
    const list: NoteVideoSource[] = [];
    const seen = new Set<string>();
    if (isVideo && resolvedMediaUrl) {
      list.push({ url: resolvedMediaUrl, name: "Główne nagranie wideo" });
      seen.add(resolvedMediaUrl);
    }
    const regex = /\[([^\]]+)\]\((https?:\/\/[^)\s]+\.(?:mp4|mov|webm|m4v)(?:\?[^)\s]*)?)\)/gi;
    let match: RegExpExecArray | null;
    const text = note.content || "";
    while ((match = regex.exec(text)) !== null) {
      const label = (match[1] || "").trim() || `Wideo ${list.length + 1}`;
      const url = (match[2] || "").trim();
      if (url && !seen.has(url)) {
        list.push({ url, name: label });
        seen.add(url);
      }
    }
    return list;
  }, [isVideo, resolvedMediaUrl, note.content]);
  const documentHeadings = useMemo(() => extractDocumentHeadings(note.content), [note.content]);
  const checklistStats = useMemo(() => getChecklistStats(note.content), [note.content]);
  const hasTranscript = Boolean(isAudio || isVideo || note.raw_transcript);

  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [customLightboxImage, setCustomLightboxImage] = useState<ExtractedImage | null>(null);

  // Left panel sources & AI-generated final documents
  const [selectedProtocolType, setSelectedProtocolType] = useState<InspectionProtocolType>(
    () => getProtocolMeta(note.inspection_type).id
  );
  const [noteSources, setNoteSources] = useState<NoteSourceFile[]>([]);
  const [globalTemplates, setGlobalTemplates] = useState<NoteSourceFile[]>([]);
  const [isLoadingSources, setIsLoadingSources] = useState(true);
  const [isUploadingSource, setIsUploadingSource] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [generatedDocs, setGeneratedDocs] = useState<GeneratedDocument[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [isGeneratingDoc, setIsGeneratingDoc] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedProtocolType(getProtocolMeta(note.inspection_type).id);
  }, [note.id, note.inspection_type]);

  useEffect(() => {
    let cancelled = false;
    setIsLoadingSources(true);
    setUploadError(null);
    setGenerateError(null);

    Promise.all([
      fetchNoteSources(note.id).catch(() => ({ note_sources: [], global_templates: [] })),
      fetchGeneratedDocuments(note.id).catch(() => []),
    ]).then(([sourcesRes, docsRes]) => {
      if (cancelled) return;
      setNoteSources(sourcesRes.note_sources || []);
      setGlobalTemplates(sourcesRes.global_templates || []);
      setGeneratedDocs(docsRes || []);
      setSelectedDocId((docsRes && docsRes[0]?.id) || null);
      setIsLoadingSources(false);
    });

    return () => {
      cancelled = true;
    };
  }, [note.id]);

  const handleUploadSourceFiles = async (
    files: FileList | File[],
    scope: SourceScope,
    templateForType?: InspectionProtocolType | null
  ) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    setIsUploadingSource(true);
    setUploadError(null);
    try {
      for (const file of list) {
        const created = await uploadNoteSourceFile(note.id, file, {
          scope,
          category: scope === "global_template" ? "template" : undefined,
          template_for_type: templateForType || undefined,
        });
        if (created.scope === "global_template") {
          setGlobalTemplates((prev) => [created, ...prev]);
        } else {
          setNoteSources((prev) => [created, ...prev]);
        }
      }
    } catch (err: any) {
      setUploadError(err?.message || "Nie udało się przesłać pliku.");
    } finally {
      setIsUploadingSource(false);
    }
  };

  const activeGeneratedDoc =
    generatedDocs.find((d) => d.id === selectedDocId) || generatedDocs[0] || null;

  const handleApproveVideoFrame = async ({
    file,
    caption,
    section,
    topicId,
  }: ApprovedFramePayload) => {
    if (activeGeneratedDoc) {
      const updatedDoc = await uploadProtocolAttachment(note.id, activeGeneratedDoc.id, file, {
        caption,
        section,
        topic_id: topicId,
      });
      setGeneratedDocs((prev) =>
        prev.map((d) => (d.id === updatedDoc.id ? updatedDoc : d))
      );
      setActiveTab("generated");
      return;
    }

    // Fallback tylko jeśli użytkownik nie wygenerował jeszcze żadnego protokołu
    const created = await uploadNoteSourceFile(note.id, file, {
      scope: "note",
      category: "photo",
    });
    setNoteSources((prev) => [created, ...prev]);
  };

  const handleUploadProtocolPhoto = async (
    docId: string,
    file: File,
    caption?: string,
    section?: string
  ) => {
    const updatedDoc = await uploadProtocolAttachment(note.id, docId, file, {
      caption: caption || file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "),
      section: section || "Dokumentacja fotograficzna",
    });
    setGeneratedDocs((prev) =>
      prev.map((d) => (d.id === updatedDoc.id ? updatedDoc : d))
    );
  };

  const handleMoveSourcePhotosToProtocol = async (
    docId: string,
    sourcesToMove: NoteSourceFile[],
    removeFromSources: boolean
  ) => {
    const targetDoc = generatedDocs.find((d) => d.id === docId);
    if (!targetDoc || sourcesToMove.length === 0) return;

    const existing = targetDoc.attachments || [];
    const existingUrls = new Set(existing.map((a) => a.url));

    const newAttachments: ProtocolPhotoAttachment[] = [...existing];
    for (const src of sourcesToMove) {
      if (!src.url || existingUrls.has(src.url)) continue;
      // Zamień nazwy w stylu "Fot_1_Stan_dachu_i_rynien.jpg" na czytelny opis
      const cleanCaption = src.name
        .replace(/\.[^.]+$/, "")
        .replace(/^Fot_\d+_/i, "")
        .replace(/[_]+/g, " ")
        .trim();
      newAttachments.push({
        id: `src_${src.id}_${Date.now()}`,
        url: src.url,
        caption: cleanCaption || src.name,
        section: "Dokumentacja fotograficzna",
      });
      existingUrls.add(src.url);
    }

    const updated = await updateGeneratedDocument(note.id, docId, {
      attachments: newAttachments,
    });
    setGeneratedDocs((prev) => prev.map((d) => (d.id === docId ? updated : d)));

    if (removeFromSources) {
      for (const src of sourcesToMove) {
        try {
          await deleteNoteSourceFile(note.id, src.id, src.scope);
        } catch (err) {
          console.error("Nie udało się usunąć przeniesionego zdjęcia ze źródeł:", err);
        }
      }
      const movedIds = new Set(sourcesToMove.map((s) => s.id));
      setNoteSources((prev) => prev.filter((s) => !movedIds.has(s.id)));
    }
  };

  const handleToggleSourceInclude = async (source: NoteSourceFile) => {
    const nextVal = !source.include_in_ai;
    const applyLocal = (list: NoteSourceFile[]) =>
      list.map((s) => (s.id === source.id ? { ...s, include_in_ai: nextVal } : s));

    if (source.scope === "global_template") setGlobalTemplates(applyLocal);
    else setNoteSources(applyLocal);

    try {
      await updateNoteSourceFile(note.id, source.id, source.scope, { include_in_ai: nextVal });
    } catch (err) {
      console.error("Błąd przełączania źródła AI:", err);
    }
  };

  const handleChangeSourceCategory = async (source: NoteSourceFile, category: SourceCategory) => {
    const applyLocal = (list: NoteSourceFile[]) =>
      list.map((s) => (s.id === source.id ? { ...s, category } : s));

    if (source.scope === "global_template") setGlobalTemplates(applyLocal);
    else setNoteSources(applyLocal);

    try {
      await updateNoteSourceFile(note.id, source.id, source.scope, { category });
    } catch (err) {
      console.error("Błąd zmiany kategorii źródła:", err);
    }
  };

  const handleChangeTemplateTarget = async (
    source: NoteSourceFile,
    targetType: InspectionProtocolType | ""
  ) => {
    const resolved = targetType || null;
    const applyLocal = (list: NoteSourceFile[]) =>
      list.map((s) => (s.id === source.id ? { ...s, template_for_type: resolved } : s));

    if (source.scope === "global_template") setGlobalTemplates(applyLocal);
    else setNoteSources(applyLocal);

    try {
      await updateNoteSourceFile(note.id, source.id, source.scope, {
        template_for_type: targetType,
      });
    } catch (err) {
      console.error("Błąd przypisania typu wzoru:", err);
    }
  };

  const handleToggleSourceScope = async (source: NoteSourceFile) => {
    const targetScope: SourceScope =
      source.scope === "global_template" ? "note" : "global_template";
    try {
      const updated = await updateNoteSourceFile(note.id, source.id, source.scope, {
        scope: targetScope,
        category: targetScope === "global_template" ? "template" : source.category,
        template_for_type:
          targetScope === "global_template" && !source.template_for_type
            ? selectedProtocolType
            : undefined,
      });
      if (source.scope === "global_template") {
        setGlobalTemplates((prev) => prev.filter((s) => s.id !== source.id));
        setNoteSources((prev) => [updated, ...prev]);
      } else {
        setNoteSources((prev) => prev.filter((s) => s.id !== source.id));
        setGlobalTemplates((prev) => [updated, ...prev]);
      }
    } catch (err) {
      console.error("Błąd przenoszenia źródła:", err);
    }
  };

  const handleDeleteSourceFile = async (source: NoteSourceFile) => {
    try {
      await deleteNoteSourceFile(note.id, source.id, source.scope);
      if (source.scope === "global_template") {
        setGlobalTemplates((prev) => prev.filter((s) => s.id !== source.id));
      } else {
        setNoteSources((prev) => prev.filter((s) => s.id !== source.id));
      }
    } catch (err) {
      console.error("Błąd usuwania źródła:", err);
    }
  };

  const handleCompileSourceBlueprint = async (source: NoteSourceFile) => {
    setUploadError(null);
    try {
      const updated = await compileNoteSourceBlueprint(note.id, source.id, source.scope);
      if (updated.scope === "global_template") {
        setGlobalTemplates((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      } else {
        setNoteSources((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      }
      return updated;
    } catch (err: any) {
      setUploadError(err?.message || "Nie udało się zamrozić układu wzoru.");
      throw err;
    }
  };

  const handleSaveSourceBlueprint = async (source: NoteSourceFile, markdown: string) => {
    const updated = await updateNoteSourceFile(note.id, source.id, source.scope, {
      blueprint_markdown: markdown,
    });
    if (updated.scope === "global_template") {
      setGlobalTemplates((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } else {
      setNoteSources((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    }
    return updated;
  };

  const handleGenerateProtocol = async (options: GenerateProtocolOptions) => {
    setIsGeneratingDoc(true);
    setGenerateError(null);
    setIsEditing(false);
    setActiveTab("generated");
    try {
      const isApplicable = (s: NoteSourceFile) =>
        s.include_in_ai &&
        !(
          s.category === "template" &&
          s.template_for_type &&
          s.template_for_type !== options.document_type
        );

      const createdDoc = await generateFinalDocument(note.id, {
        document_type: options.document_type,
        source_ids: noteSources.filter(isApplicable).map((s) => s.id),
        global_template_ids: globalTemplates.filter(isApplicable).map((t) => t.id),
        inspector_name: options.inspector_name,
        license_number: options.license_number,
        inspection_date: options.inspection_date,
        property_address: options.property_address,
        protocol_number: options.protocol_number,
        cover_photo_url: options.cover_photo_url,
        device_info: options.device_info,
        extra_param: options.extra_param,
        custom_instructions: options.custom_instructions,
      });
      setGeneratedDocs((prev) => [createdDoc, ...prev]);
      setSelectedDocId(createdDoc.id);
      setActiveTab("generated");
    } catch (err: any) {
      setGenerateError(err?.message || "Nie udało się wygenerować protokołu.");
    } finally {
      setIsGeneratingDoc(false);
    }
  };

  const handleUpdateGeneratedDoc = async (
    docId: string,
    updates: {
      title?: string;
      content?: string;
      attachments?: ProtocolPhotoAttachment[];
      google_doc_id?: string | null;
      google_doc_url?: string | null;
    }
  ) => {
    const updated = await updateGeneratedDocument(note.id, docId, updates);
    setGeneratedDocs((prev) => prev.map((d) => (d.id === docId ? updated : d)));
  };

  const handleDeleteGeneratedDoc = async (docId: string) => {
    await deleteGeneratedDocument(note.id, docId);
    setGeneratedDocs((prev) => {
      const remaining = prev.filter((d) => d.id !== docId);
      if (selectedDocId === docId) {
        setSelectedDocId(remaining[0]?.id || null);
      }
      return remaining;
    });
  };

  const readingTimeMin = useMemo(() => {
    const plain = note.content
      .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
      .replace(/[#*_`>\-\[\]()]/g, " ")
      .trim();
    const words = plain ? plain.split(/\s+/).length : 0;
    return Math.max(1, Math.round(words / 190));
  }, [note.content]);

  const activeEvents = (note.events || []).filter((_, i) => !dismissedEvents.includes(i));

  const menuRef = useRef<HTMLDivElement>(null);
  const projectMenuRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const centerScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setEditContent(note.content);
  }, [note.content]);

  useEffect(() => {
    setTitleDraft(note.title || "");
  }, [note.title]);

  // Lock background page scroll while open
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const saveEdits = async () => {
    if (editContent !== note.content) {
      setIsSaving(true);
      try {
        await handleNoteContentChange(note.id, editContent);
      } finally {
        setIsSaving(false);
      }
    }
    setIsEditing(false);
  };

  const cancelEdits = () => {
    setEditContent(note.content);
    setIsEditing(false);
  };

  const commitTitleEdit = () => {
    const trimmed = titleDraft.trim();
    setIsEditingTitle(false);
    if (trimmed !== (note.title || "").trim()) {
      onUpdateTitle?.(note.id, trimmed);
    }
  };

  const handleCloseView = async () => {
    if (isEditing && editContent !== note.content) {
      await handleNoteContentChange(note.id, editContent);
    }
    onClose();
  };

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (lightboxIndex !== null || customLightboxImage) {
        if (e.key === "Escape") {
          setLightboxIndex(null);
          setCustomLightboxImage(null);
        } else if (
          e.key === "ArrowRight" &&
          lightboxIndex !== null &&
          extractedImages.length > 1
        ) {
          setLightboxIndex((lightboxIndex + 1) % extractedImages.length);
        } else if (
          e.key === "ArrowLeft" &&
          lightboxIndex !== null &&
          extractedImages.length > 1
        ) {
          setLightboxIndex((lightboxIndex - 1 + extractedImages.length) % extractedImages.length);
        }
        return;
      }

      if (showEmailModal || showAiChat || isHandoffOpen || isAgentOSModalOpen) {
        return;
      }

      if (e.key === "Escape") {
        if (isEditingTitle) {
          setTitleDraft(note.title || "");
          setIsEditingTitle(false);
        } else if (isEditing) {
          saveEdits();
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    onClose,
    isEditing,
    isEditingTitle,
    editContent,
    note.content,
    note.id,
    note.title,
    lightboxIndex,
    customLightboxImage,
    extractedImages.length,
    showEmailModal,
    showAiChat,
    isHandoffOpen,
    isAgentOSModalOpen,
  ]);

  // Click outside dropdowns
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (isMenuOpen && menuRef.current && !menuRef.current.contains(target)) {
        setIsMenuOpen(false);
      }
      if (
        isProjectDropdownOpen &&
        projectMenuRef.current &&
        !projectMenuRef.current.contains(target)
      ) {
        setIsProjectDropdownOpen(false);
      }
    };
    if (isMenuOpen || isProjectDropdownOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isMenuOpen, isProjectDropdownOpen]);

  // Auto-resize textarea cleanly
  useEffect(() => {
    if (isEditing && textareaRef.current) {
      const scrollTop = centerScrollRef.current?.scrollTop ?? 0;
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.max(460, textareaRef.current.scrollHeight)}px`;
      if (centerScrollRef.current) {
        centerScrollRef.current.scrollTop = scrollTop;
      }
    }
  }, [editContent, isEditing]);

  const scrollToHeading = (id: string) => {
    setActiveHeadingId(id);
    if (activeTab !== "document") {
      setActiveTab("document");
      setTimeout(() => {
        const el = document.getElementById(id);
        el?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
    } else {
      const el = document.getElementById(id);
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const applyFormatting = (prefix: string, suffix: string = "") => {
    if (!textareaRef.current) return;
    const start = textareaRef.current.selectionStart;
    const end = textareaRef.current.selectionEnd;
    const selectedText = editContent.substring(start, end);
    const newText =
      editContent.substring(0, start) + prefix + selectedText + suffix + editContent.substring(end);
    setEditContent(newText);
    setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(start + prefix.length, end + prefix.length);
      }
    }, 0);
  };

  const toggleHeader = (level: number) => {
    if (!textareaRef.current) return;
    const start = textareaRef.current.selectionStart;
    const end = textareaRef.current.selectionEnd;
    const textBefore = editContent.substring(0, start);
    const textAfter = editContent.substring(end);
    const selectedText = editContent.substring(start, end);

    const lastNewline = textBefore.lastIndexOf("\n");
    const lineStart = lastNewline === -1 ? 0 : lastNewline + 1;
    const textBeforeLine = editContent.substring(0, lineStart);
    let currentLine = editContent.substring(lineStart, end);

    currentLine = currentLine.replace(/^#{1,6}\s/, "");
    const newPrefix = level === 0 ? "" : "#".repeat(level) + " ";

    const newText = textBeforeLine + newPrefix + currentLine + textAfter;
    setEditContent(newText);

    setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        const newCursor = lineStart + newPrefix.length + (start - lineStart);
        textareaRef.current.setSelectionRange(newCursor, newCursor + selectedText.length);
      }
    }, 0);
  };

  const clearFormatting = () => {
    if (!textareaRef.current) return;
    const start = textareaRef.current.selectionStart;
    const end = textareaRef.current.selectionEnd;
    let selectedText = editContent.substring(start, end);

    selectedText = selectedText.replace(/\*\*(.*?)\*\*/g, "$1");
    selectedText = selectedText.replace(/\*(.*?)\*/g, "$1");
    selectedText = selectedText.replace(/<u>(.*?)<\/u>/g, "$1");

    const newText = editContent.substring(0, start) + selectedText + editContent.substring(end);
    setEditContent(newText);
    setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(start, start + selectedText.length);
      }
    }, 0);
  };

  const toggleList = (type: "bullet" | "ordered" | "todo") => {
    if (!textareaRef.current) return;
    const start = textareaRef.current.selectionStart;
    const end = textareaRef.current.selectionEnd;

    const textBefore = editContent.substring(0, start);
    const textAfter = editContent.substring(end);

    const lastNewlineBefore = textBefore.lastIndexOf("\n");
    const lineStart = lastNewlineBefore === -1 ? 0 : lastNewlineBefore + 1;

    const firstNewlineAfter = textAfter.indexOf("\n");
    const lineEnd = firstNewlineAfter === -1 ? editContent.length : end + firstNewlineAfter;

    const textBeforeLines = editContent.substring(0, lineStart);
    const textAfterLines = editContent.substring(lineEnd);
    const selectedLinesText = editContent.substring(lineStart, lineEnd);

    const lines = selectedLinesText.split("\n");

    const isBullet = (l: string) => /^\s*[-*]\s(?!\[)/.test(l);
    const isOrdered = (l: string) => /^\s*\d+\.\s/.test(l);
    const isTodo = (l: string) => /^\s*-\s\[[ x]\]\s/i.test(l);

    let allHavePrefix = false;
    if (type === "bullet") allHavePrefix = lines.every((l) => l.trim() === "" || isBullet(l));
    if (type === "ordered") allHavePrefix = lines.every((l) => l.trim() === "" || isOrdered(l));
    if (type === "todo") allHavePrefix = lines.every((l) => l.trim() === "" || isTodo(l));

    let counter = 1;
    const newLines = lines.map((line) => {
      if (line.trim() === "") return line;
      const cleanLine = line.replace(/^\s*([-*]\s\[[ x]\]\s|[-*]\s|\d+\.\s)/i, "");

      if (allHavePrefix) {
        return cleanLine;
      } else {
        if (type === "bullet") return `- ${cleanLine}`;
        if (type === "ordered") return `${counter++}. ${cleanLine}`;
        if (type === "todo") return `- [ ] ${cleanLine}`;
        return cleanLine;
      }
    });

    const newSelectedText = newLines.join("\n");
    const newText = textBeforeLines + newSelectedText + textAfterLines;

    setEditContent(newText);

    setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(lineStart, lineStart + newSelectedText.length);
      }
    }, 0);
  };

  const openLightboxBySrc = (src: string, alt?: string) => {
    const idx = extractedImages.findIndex((img) => img.src === src);
    if (idx >= 0) {
      setCustomLightboxImage(null);
      setLightboxIndex(idx);
    } else {
      setLightboxIndex(null);
      setCustomLightboxImage({ src, alt: alt || "Zdjęcie z notatki" });
    }
  };

  const activeLightboxImage =
    lightboxIndex !== null ? extractedImages[lightboxIndex] : customLightboxImage;

  const totalSourcesCount = noteSources.length + globalTemplates.length;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-white dark:bg-[#191A1A] text-neutral-900 dark:text-neutral-100 overflow-hidden animate-in fade-in duration-150">
      {/* Minimal Perplexity-Style Top Bar */}
      <header className="shrink-0 h-13 px-3 sm:px-5 border-b border-neutral-200/80 dark:border-neutral-800 bg-white/95 dark:bg-[#191A1A]/95 backdrop-blur-sm flex items-center justify-between gap-3 z-30">
        {/* Left: Back + inline meta */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={handleCloseView}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-sm font-medium text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
            title="Wróć (Esc)"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Wróć</span>
          </button>

          <span className="hidden sm:inline text-neutral-300 dark:text-neutral-700">/</span>

          <span className="hidden sm:inline text-xs font-medium text-neutral-500 dark:text-neutral-400 truncate max-w-[260px] md:max-w-[420px]">
            {note.title || formatNoteTypeLabel(note.note_type)}
          </span>
        </div>

        {/* Right: Minimalist action strip */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {isEditing ? (
            <>
              <button
                type="button"
                onClick={cancelEdits}
                disabled={isSaving}
                className="px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              >
                Anuluj
              </button>
              <button
                type="button"
                onClick={saveEdits}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#20808D] hover:bg-[#1a6b76] text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer disabled:opacity-60"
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
            <button
              type="button"
              onClick={() => {
                setActiveTab("document");
                setIsEditing(true);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              title="Edytuj treść"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Edytuj</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowAiChat(true)}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-[#20808D]/60 bg-white dark:bg-neutral-900 text-neutral-800 dark:text-neutral-100 text-xs sm:text-sm font-medium transition-colors cursor-pointer"
            title="Zapytaj AI o tę notatkę"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#20808D]" />
            <span className="hidden sm:inline">Zapytaj AI</span>
          </button>

          <button
            type="button"
            onClick={() => onTogglePin?.(note.id, !!note.is_pinned)}
            className={`p-2 rounded-lg transition-colors cursor-pointer ${
              note.is_pinned
                ? "text-[#20808D] bg-[#20808D]/10"
                : "text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
            }`}
            title={note.is_pinned ? "Odpnij" : "Przypnij"}
          >
            <Pin className={`w-4 h-4 ${note.is_pinned ? "fill-current" : ""}`} />
          </button>

          <button
            type="button"
            onClick={() => setIsHandoffOpen(true)}
            className="p-2 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
            title="Przekaż (Handoff)"
          >
            <Share2 className="w-4 h-4" />
          </button>

          {/* Overflow menu */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setIsMenuOpen(!isMenuOpen)}
              className="p-2 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              title="Więcej"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {isMenuOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-52 bg-white dark:bg-[#222424] rounded-xl shadow-lg border border-neutral-200 dark:border-neutral-700 overflow-hidden z-40 py-1">
                <button
                  type="button"
                  onClick={() => {
                    setIsMenuOpen(false);
                    setTitleDraft(note.title || "");
                    setIsEditingTitle(true);
                  }}
                  className="w-full text-left px-3.5 py-2 text-sm text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  <Type className="w-4 h-4 text-neutral-400" />
                  <span>Zmień tytuł</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsMenuOpen(false);
                    const currentLabel = formatNoteTypeLabel(note.note_type);
                    const newLabel = window.prompt("Podaj nową etykietę:", currentLabel);
                    if (newLabel !== null && newLabel.trim() !== "") {
                      onUpdateLabel?.(note.id, newLabel.trim());
                    }
                  }}
                  className="w-full text-left px-3.5 py-2 text-sm text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  <Tag className="w-4 h-4 text-neutral-400" />
                  <span>Zmień etykietę</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsMenuOpen(false);
                    navigator.clipboard.writeText(
                      `${note.title ? `# ${note.title}\n\n` : ""}${note.content}`
                    );
                    setCopiedNote(true);
                    setTimeout(() => setCopiedNote(false), 2000);
                  }}
                  className="w-full text-left px-3.5 py-2 text-sm text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  {copiedNote ? (
                    <Check className="w-4 h-4 text-[#20808D]" />
                  ) : (
                    <Copy className="w-4 h-4 text-neutral-400" />
                  )}
                  <span>{copiedNote ? "Skopiowano!" : "Kopiuj Markdown"}</span>
                </button>

                {onReanalyze && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMenuOpen(false);
                      onReanalyze(note.id);
                    }}
                    className="w-full text-left px-3.5 py-2 text-sm text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <RotateCw className="w-4 h-4 text-neutral-400" />
                    <span>Ponów analizę AI</span>
                  </button>
                )}

                <div className="my-1 border-t border-neutral-100 dark:border-neutral-800" />

                <button
                  type="button"
                  onClick={() => {
                    setIsMenuOpen(false);
                    if (isEditing && editContent !== note.content) {
                      handleNoteContentChange(note.id, editContent);
                    }
                    onClose();
                    onDelete?.(note.id);
                  }}
                  className="w-full text-left px-3.5 py-2 text-sm text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Usuń notatkę</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Full-Width 3-Zone Perplexity Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden w-full">
        {/* LEFT RAIL: Sources for AI + Final Document Generator + Collapsible TOC */}
        <aside className="hidden lg:flex flex-col w-[275px] xl:w-[300px] shrink-0 border-r border-neutral-200/80 dark:border-neutral-800 bg-[#FAFAFA] dark:bg-[#141515] overflow-hidden">
          <NoteSourcesPanel
            noteSources={noteSources}
            globalTemplates={globalTemplates}
            isLoadingSources={isLoadingSources}
            isUploading={isUploadingSource}
            uploadError={uploadError}
            onUploadFiles={handleUploadSourceFiles}
            onToggleInclude={handleToggleSourceInclude}
            onChangeCategory={handleChangeSourceCategory}
            onChangeTemplateTarget={handleChangeTemplateTarget}
            onToggleScope={handleToggleSourceScope}
            onDeleteSource={handleDeleteSourceFile}
            onCompileBlueprint={handleCompileSourceBlueprint}
            onSaveBlueprint={handleSaveSourceBlueprint}
            onPreviewImage={openLightboxBySrc}
            selectedProtocolType={selectedProtocolType}
            onChangeProtocolType={setSelectedProtocolType}
            isGenerating={isGeneratingDoc}
            generateError={generateError}
            onGenerateProtocol={handleGenerateProtocol}
            defaultPropertyTitle={note.title || ""}
            notePhotos={extractedImages}
            headings={isEditing ? [] : documentHeadings}
            activeHeadingId={activeHeadingId}
            onSelectHeading={scrollToHeading}
            checklistStats={checklistStats}
          />
        </aside>

        {/* CENTER WORKSPACE: Full-Width Clean Editorial Canvas */}
        <main
          ref={centerScrollRef}
          className="flex-1 min-w-0 overflow-y-auto overscroll-contain bg-white dark:bg-[#191A1A]"
        >
          <div className="w-full px-5 sm:px-8 lg:px-12 py-6 sm:py-8 pb-24">
            {/* Processing / Error Notices */}
            {note.processing_status === "pending" && (
              <div className="mb-5 px-4 py-3 rounded-xl bg-[#20808D]/8 border border-[#20808D]/25 flex items-center gap-2.5 text-sm text-[#155a63] dark:text-[#7ad6e3]">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>Transkrypcja i synteza AI są w trakcie przetwarzania w tle...</span>
              </div>
            )}

            {(note.processing_status === "error_transcription" ||
              note.processing_status === "error_ai") && (
              <div className="mb-5 px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 flex flex-wrap items-center justify-between gap-3 text-sm text-amber-900 dark:text-amber-200">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    Wystąpił błąd podczas analizy AI. Oryginalny materiał jest bezpieczny.
                  </span>
                </div>
                {onReanalyze && (
                  <button
                    type="button"
                    onClick={() => onReanalyze(note.id)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 px-3 py-1.5 rounded-lg hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>Ponów analizę AI</span>
                  </button>
                )}
              </div>
            )}

            {/* Subtle Inline Metadata Line */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-neutral-500 dark:text-neutral-400 mb-2.5">
              <button
                type="button"
                onClick={() => {
                  const currentLabel = formatNoteTypeLabel(note.note_type);
                  const newLabel = window.prompt("Podaj nową etykietę:", currentLabel);
                  if (newLabel !== null && newLabel.trim() !== "") {
                    onUpdateLabel?.(note.id, newLabel.trim());
                  }
                }}
                className="font-medium text-[#20808D] dark:text-[#2AB3C6] hover:underline cursor-pointer"
                title="Kliknij, aby zmienić etykietę"
              >
                {formatNoteTypeLabel(note.note_type)}
              </button>

              <span>·</span>
              <span>{formatNoteDate(note.created_at)}</span>

              {note.content.length > 400 && (
                <>
                  <span>·</span>
                  <span>~{readingTimeMin} min czytania</span>
                </>
              )}

              {checklistStats.total > 0 && (
                <>
                  <span>·</span>
                  <span className="font-medium text-neutral-700 dark:text-neutral-300">
                    Zadania {checklistStats.done}/{checklistStats.total}
                  </span>
                </>
              )}

              {/* Inline Project Selector */}
              {projects.length > 0 && (
                <div className="relative inline-block" ref={projectMenuRef}>
                  <button
                    type="button"
                    onClick={() => setIsProjectDropdownOpen(!isProjectDropdownOpen)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-neutral-200 dark:border-neutral-700 hover:border-neutral-300 dark:hover:border-neutral-600 text-neutral-600 dark:text-neutral-300 transition-colors cursor-pointer"
                  >
                    <FolderKanban className="w-3 h-3" />
                    <span>
                      {assignedProjects.length === 0
                        ? "Projekt"
                        : assignedProjects.length === 1
                          ? assignedProjects[0].name
                          : `${assignedProjects.length} projekty`}
                    </span>
                    <ChevronDown className="w-3 h-3 opacity-60" />
                  </button>

                  {isProjectDropdownOpen && (
                    <div className="absolute left-0 mt-1.5 w-56 bg-white dark:bg-[#222424] rounded-xl shadow-lg border border-neutral-200 dark:border-neutral-700 p-1.5 z-30 space-y-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateProjects?.(note.id, []);
                          onUpdateProject?.(note.id, null);
                          setIsProjectDropdownOpen(false);
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors cursor-pointer ${
                          currentProjectIds.length === 0
                            ? "bg-neutral-100 dark:bg-neutral-800 font-semibold text-neutral-900 dark:text-white"
                            : "hover:bg-neutral-50 dark:hover:bg-neutral-800/60 text-neutral-600 dark:text-neutral-400"
                        }`}
                      >
                        <span>Brak projektów</span>
                        {currentProjectIds.length === 0 && (
                          <Check className="w-3.5 h-3.5 text-[#20808D]" />
                        )}
                      </button>

                      {projects.map((p) => {
                        const isSelected = currentProjectIds.includes(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              const updated = isSelected
                                ? currentProjectIds.filter((id) => id !== p.id)
                                : [...currentProjectIds, p.id];
                              if (onUpdateProjects) {
                                onUpdateProjects(note.id, updated);
                              } else if (onUpdateProject) {
                                onUpdateProject(
                                  note.id,
                                  updated.length > 0 ? updated[0] : null
                                );
                              }
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors cursor-pointer ${
                              isSelected
                                ? "bg-[#20808D]/10 text-[#20808D] dark:text-[#2AB3C6] font-semibold"
                                : "hover:bg-neutral-50 dark:hover:bg-neutral-800/60 text-neutral-700 dark:text-neutral-300"
                            }`}
                          >
                            <div className="flex items-center gap-2 truncate">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: p.color || "#20808D" }}
                              />
                              <span className="truncate">{p.name}</span>
                            </div>
                            {isSelected && <Check className="w-3.5 h-3.5" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Clean Editorial Title (Inline Editable) */}
            {isEditingTitle ? (
              <div className="flex items-center gap-2 mb-3">
                <input
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitTitleEdit();
                    if (e.key === "Escape") {
                      setTitleDraft(note.title || "");
                      setIsEditingTitle(false);
                    }
                  }}
                  autoFocus
                  placeholder="Wpisz tytuł notatki..."
                  className="flex-1 text-2xl sm:text-[30px] font-semibold text-neutral-900 dark:text-neutral-50 bg-neutral-50 dark:bg-neutral-900 border border-[#20808D] rounded-xl px-3 py-1.5 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={commitTitleEdit}
                  className="p-2 rounded-lg bg-[#20808D] text-white hover:bg-[#1a6b76] cursor-pointer"
                  title="Zapisz tytuł"
                >
                  <Check className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTitleDraft(note.title || "");
                    setIsEditingTitle(false);
                  }}
                  className="p-2 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 cursor-pointer"
                  title="Anuluj"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="group/title flex items-start gap-2.5">
                <h1
                  onClick={() => {
                    if (onUpdateTitle) {
                      setTitleDraft(note.title || "");
                      setIsEditingTitle(true);
                    }
                  }}
                  className={`text-2xl sm:text-[30px] font-semibold tracking-tight text-neutral-900 dark:text-neutral-50 leading-snug ${
                    onUpdateTitle ? "cursor-text" : ""
                  }`}
                >
                  {note.title || "Bez tytułu"}
                </h1>
                {onUpdateTitle && (
                  <button
                    type="button"
                    onClick={() => {
                      setTitleDraft(note.title || "");
                      setIsEditingTitle(true);
                    }}
                    className="mt-1.5 p-1.5 rounded-lg text-neutral-400 opacity-0 group-hover/title:opacity-100 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-700 dark:hover:text-neutral-200 transition-all cursor-pointer shrink-0"
                    title="Edytuj tytuł"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {/* Perplexity-Style Underline Tab Bar */}
            <div className="mt-5 mb-6 border-b border-neutral-200/80 dark:border-neutral-800 flex items-center gap-6 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setActiveTab("document")}
                className={`inline-flex items-center gap-2 pb-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                  activeTab === "document"
                    ? "border-[#20808D] text-neutral-900 dark:text-white"
                    : "border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                }`}
              >
                <FileText className="w-4 h-4" />
                <span>Notatka</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsEditing(false);
                  setActiveTab("generated");
                }}
                className={`inline-flex items-center gap-2 pb-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                  activeTab === "generated"
                    ? "border-[#20808D] text-neutral-900 dark:text-white"
                    : "border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                }`}
              >
                {isGeneratingDoc ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#20808D]" />
                ) : (
                  <FileCheck2 className="w-4 h-4" />
                )}
                <span>Dokumenty AI</span>
                {generatedDocs.length > 0 && (
                  <span className="text-xs px-1.5 py-0.5 rounded-full bg-[#20808D]/12 text-[#20808D] dark:text-[#2AB3C6] font-semibold">
                    {generatedDocs.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsEditing(false);
                  setActiveTab("sources");
                }}
                className={`lg:hidden inline-flex items-center gap-2 pb-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                  activeTab === "sources"
                    ? "border-[#20808D] text-neutral-900 dark:text-white"
                    : "border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                }`}
              >
                <FolderOpen className="w-4 h-4" />
                <span>Źródła</span>
                {totalSourcesCount > 0 && (
                  <span className="text-xs px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                    {totalSourcesCount}
                  </span>
                )}
              </button>

              {hasTranscript && (
                <button
                  type="button"
                  onClick={() => {
                    setIsEditing(false);
                    setActiveTab("transcript");
                  }}
                  className={`inline-flex items-center gap-2 pb-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                    activeTab === "transcript"
                      ? "border-[#20808D] text-neutral-900 dark:text-white"
                      : "border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                  }`}
                >
                  <AlignLeft className="w-4 h-4" />
                  <span>Transkrypcja</span>
                </button>
              )}

              {extractedImages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setIsEditing(false);
                    setActiveTab("photos");
                  }}
                  className={`inline-flex items-center gap-2 pb-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                    activeTab === "photos"
                      ? "border-[#20808D] text-neutral-900 dark:text-white"
                      : "border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                  }`}
                >
                  <Images className="w-4 h-4" />
                  <span>Zdjęcia</span>
                  <span className="text-xs px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                    {extractedImages.length}
                  </span>
                </button>
              )}

              {activeEvents.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setIsEditing(false);
                    setActiveTab("events");
                  }}
                  className={`inline-flex items-center gap-2 pb-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                    activeTab === "events"
                      ? "border-[#20808D] text-neutral-900 dark:text-white"
                      : "border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                  }`}
                >
                  <CalendarDays className="w-4 h-4" />
                  <span>Wydarzenia</span>
                  <span className="text-xs px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                    {activeEvents.length}
                  </span>
                </button>
              )}
            </div>

            {/* Mobile/Tablet Only Compact Media & AgentOS Strip (since right rail is hidden < lg) */}
            {activeTab === "document" && (
              <div className="lg:hidden space-y-4 mb-6">
                {resolvedMediaUrl && (
                  <div className="rounded-xl overflow-hidden border border-neutral-200 dark:border-neutral-800 bg-neutral-950">
                    {isVideo ? (
                      <video
                        controls
                        playsInline
                        preload="metadata"
                        className="w-full max-h-[42vh] object-contain bg-black"
                        src={resolvedMediaUrl}
                      />
                    ) : (
                      <div className="p-3 bg-neutral-50 dark:bg-neutral-900">
                        <audio
                          controls
                          preload="metadata"
                          className="w-full outline-none"
                          src={resolvedMediaUrl}
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/50">
                  <div className="flex items-center gap-2 min-w-0">
                    <Building2 className="w-4 h-4 text-[#20808D] shrink-0" />
                    <span className="text-xs font-medium text-neutral-700 dark:text-neutral-200 truncate">
                      {isSyncedToAgentOS
                        ? "Przeniesiono do AgentOS"
                        : isRealEstate
                          ? "Nieruchomość — czeka na wysłanie"
                          : "Integracja AgentOS"}
                    </span>
                  </div>
                  {isSyncedToAgentOS ? (
                    <a
                      href={resolveAgentOSPropertyUrl(
                        note.agentos_property_id,
                        note.agentos_property_url
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#20808D] hover:underline"
                    >
                      <span>Otwórz w AgentOS</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsAgentOSModalOpen(true)}
                      className="text-xs font-semibold text-[#20808D] hover:underline cursor-pointer"
                    >
                      {isRealEstate ? "Zatwierdź i wyślij →" : "Wyślij do AgentOS →"}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* TAB 1: DOCUMENT (READ OR EDIT) */}
            {activeTab === "document" && (
              <>
                {isEditing ? (
                  <div className="space-y-3">
                    {/* Slim Perplexity-Style Formatting Bar */}
                    <div className="sticky top-0 z-10 bg-white/95 dark:bg-[#191A1A]/95 backdrop-blur border border-neutral-200 dark:border-neutral-800 rounded-xl p-1 flex flex-wrap items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => toggleHeader(1)}
                        className="px-2.5 py-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg text-xs font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer"
                        title="Nagłówek 1"
                      >
                        H1
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleHeader(2)}
                        className="px-2.5 py-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg text-xs font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer"
                        title="Nagłówek 2"
                      >
                        H2
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleHeader(0)}
                        className="px-2.5 py-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg text-xs font-medium text-neutral-700 dark:text-neutral-200 cursor-pointer"
                        title="Zwykły tekst"
                      >
                        Aa
                      </button>
                      <div className="w-px h-4 bg-neutral-200 dark:bg-neutral-700 mx-1" />
                      <button
                        type="button"
                        onClick={() => applyFormatting("**", "**")}
                        className="p-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg text-neutral-600 dark:text-neutral-300 cursor-pointer"
                        title="Pogrubienie"
                      >
                        <Bold className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => applyFormatting("*", "*")}
                        className="p-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg text-neutral-600 dark:text-neutral-300 cursor-pointer"
                        title="Kursywa"
                      >
                        <Italic className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => applyFormatting("<u>", "</u>")}
                        className="p-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg text-neutral-600 dark:text-neutral-300 cursor-pointer"
                        title="Podkreślenie"
                      >
                        <Underline className="w-4 h-4" />
                      </button>
                      <div className="w-px h-4 bg-neutral-200 dark:bg-neutral-700 mx-1" />
                      <button
                        type="button"
                        onClick={() => toggleList("bullet")}
                        className="p-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg text-neutral-600 dark:text-neutral-300 cursor-pointer"
                        title="Lista wypunktowana"
                      >
                        <List className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleList("ordered")}
                        className="p-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg text-neutral-600 dark:text-neutral-300 cursor-pointer"
                        title="Lista numerowana"
                      >
                        <ListOrdered className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleList("todo")}
                        className="p-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg text-neutral-600 dark:text-neutral-300 cursor-pointer"
                        title="Lista zadań"
                      >
                        <ListTodo className="w-4 h-4" />
                      </button>
                      <div className="w-px h-4 bg-neutral-200 dark:bg-neutral-700 mx-1" />
                      <button
                        type="button"
                        onClick={clearFormatting}
                        className="p-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg text-neutral-600 dark:text-neutral-300 cursor-pointer"
                        title="Usuń formatowanie"
                      >
                        <Eraser className="w-4 h-4" />
                      </button>
                    </div>

                    <textarea
                      ref={textareaRef}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          const target = e.currentTarget;
                          const start = target.selectionStart;
                          const end = target.selectionEnd;
                          const value = target.value;

                          const textBefore = value.substring(0, start);
                          const lines = textBefore.split("\n");
                          const currentLine = lines[lines.length - 1];

                          const match = currentLine.match(
                            /^(\s*)([-*]\s\[[ x]\]\s|[-*]\s|\d+\.\s)/i
                          );
                          if (match) {
                            e.preventDefault();
                            const indent = match[1];
                            const prefix = match[2];

                            if (currentLine.trim() === prefix.trim()) {
                              const newTextBefore = lines.slice(0, -1).join("\n") + "\n" + indent;
                              setEditContent(newTextBefore + value.substring(end));
                              setTimeout(() => {
                                if (textareaRef.current) {
                                  textareaRef.current.selectionStart =
                                    textareaRef.current.selectionEnd = newTextBefore.length;
                                }
                              }, 0);
                            } else {
                              let newPrefix = prefix;
                              if (/^\d+\.\s/.test(prefix)) {
                                const num = parseInt(prefix, 10);
                                newPrefix = `${num + 1}. `;
                              } else if (/\[x\]/i.test(prefix)) {
                                newPrefix = prefix.replace(/x/i, " ");
                              }

                              const insert = `\n${indent}${newPrefix}`;
                              setEditContent(textBefore + insert + value.substring(end));
                              setTimeout(() => {
                                if (textareaRef.current) {
                                  textareaRef.current.selectionStart =
                                    textareaRef.current.selectionEnd = start + insert.length;
                                }
                              }, 0);
                            }
                          }
                        }
                      }}
                      autoFocus
                      className="w-full min-h-[460px] bg-neutral-50/60 dark:bg-neutral-900/50 border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 sm:p-5 text-neutral-800 dark:text-neutral-200 font-sans text-[15px] leading-[1.72] outline-none focus:border-[#20808D] resize-none"
                      placeholder="Wpisz treść notatki (Markdown)..."
                    />
                  </div>
                ) : note.content && note.content.trim().length > 0 ? (
                  <MarkdownRenderer
                    variant="document"
                    content={note.content}
                    onChange={(newContent) => handleNoteContentChange(note.id, newContent)}
                    onImageClick={openLightboxBySrc}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsEditing(true)}
                    className="w-full py-16 text-center rounded-xl border border-dashed border-neutral-200 dark:border-neutral-800 text-sm text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300 hover:border-[#20808D]/50 transition-colors cursor-pointer"
                  >
                    Notatka jest pusta — kliknij, aby zacząć pisać...
                  </button>
                )}
              </>
            )}

            {/* TAB 2: FULL-WIDTH TRANSCRIPT VIEW */}
            {activeTab === "transcript" && hasTranscript && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-neutral-100 dark:border-neutral-800">
                  <div className="text-sm text-neutral-500 dark:text-neutral-400">
                    Pełny zapis tekstowy ({isAudio ? "Audio" : isVideo ? "Wideo" : "Nagranie"})
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const textToCopy = note.raw_transcript || note.content;
                        navigator.clipboard.writeText(textToCopy);
                        setCopiedTranscript(true);
                        setTimeout(() => setCopiedTranscript(false), 2000);
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 transition-colors cursor-pointer"
                    >
                      {copiedTranscript ? (
                        <Check className="w-3.5 h-3.5 text-[#20808D]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedTranscript ? "Skopiowano" : "Kopiuj tekst"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (!recipientEmail && user?.email) setRecipientEmail(user.email);
                        setShowEmailModal(true);
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-[#20808D] hover:bg-[#1a6b76] text-white transition-colors cursor-pointer"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>Wyślij e-mail</span>
                    </button>
                  </div>
                </div>

                <div className="text-[15px] leading-[1.8] text-neutral-700 dark:text-neutral-300 whitespace-pre-wrap font-sans">
                  {note.raw_transcript || note.content}
                </div>
              </div>
            )}

            {/* TAB 3: FULL-WIDTH PHOTO GALLERY GRID */}
            {activeTab === "photos" && extractedImages.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3.5">
                {extractedImages.map((img, idx) => (
                  <button
                    key={img.src}
                    type="button"
                    onClick={() => {
                      setCustomLightboxImage(null);
                      setLightboxIndex(idx);
                    }}
                    className="group relative aspect-[4/3] rounded-xl overflow-hidden border border-neutral-200/80 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 cursor-zoom-in text-left"
                  >
                    <img
                      src={img.src}
                      alt={img.alt}
                      loading="lazy"
                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                    />
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent px-2.5 py-2">
                      <span className="block text-xs text-white font-medium truncate">
                        {img.alt}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {/* TAB: AI GENERATED FINAL DOCUMENTS */}
            {activeTab === "generated" && (
              <GeneratedDocumentsView
                documents={generatedDocs}
                selectedDocId={selectedDocId}
                onSelectDoc={setSelectedDocId}
                onUpdateDocument={handleUpdateGeneratedDoc}
                onDeleteDocument={handleDeleteGeneratedDoc}
                onUploadPhotoAttachment={handleUploadProtocolPhoto}
                sourcePhotos={noteSources.filter(
                  (s) =>
                    s.category === "photo" ||
                    (s.mime_type || "").toLowerCase().startsWith("image/") ||
                    /\.(jpg|jpeg|png|webp|heic)$/i.test(s.name)
                )}
                onImportSourcePhotos={handleMoveSourcePhotosToProtocol}
                onImageClick={openLightboxBySrc}
                isGenerating={isGeneratingDoc}
              />
            )}

            {/* TAB: MOBILE SOURCES PANEL */}
            {activeTab === "sources" && (
              <div className="lg:hidden -mx-5 sm:-mx-8 bg-[#FAFAFA] dark:bg-[#141515] border-y border-neutral-200/80 dark:border-neutral-800">
                <NoteSourcesPanel
                  noteSources={noteSources}
                  globalTemplates={globalTemplates}
                  isLoadingSources={isLoadingSources}
                  isUploading={isUploadingSource}
                  uploadError={uploadError}
                  onUploadFiles={handleUploadSourceFiles}
                  onToggleInclude={handleToggleSourceInclude}
                  onChangeCategory={handleChangeSourceCategory}
                  onChangeTemplateTarget={handleChangeTemplateTarget}
                  onToggleScope={handleToggleSourceScope}
                  onDeleteSource={handleDeleteSourceFile}
                  onCompileBlueprint={handleCompileSourceBlueprint}
                  onSaveBlueprint={handleSaveSourceBlueprint}
                  onPreviewImage={openLightboxBySrc}
                  selectedProtocolType={selectedProtocolType}
                  onChangeProtocolType={setSelectedProtocolType}
                  isGenerating={isGeneratingDoc}
                  generateError={generateError}
                  onGenerateProtocol={handleGenerateProtocol}
                  defaultPropertyTitle={note.title || ""}
                  notePhotos={extractedImages}
                />
              </div>
            )}

            {/* TAB 4: DETECTED EVENTS */}
            {activeTab === "events" && activeEvents.length > 0 && (
              <div className="divide-y divide-neutral-200/80 dark:divide-neutral-800">
                {note.events!.map((event, idx) => {
                  if (dismissedEvents.includes(idx)) return null;
                  const startStr = (event.date_start || "").replace(/[-:]/g, "");
                  const endStr = (event.date_end || event.date_start || "").replace(/[-:]/g, "");

                  let displayTime = "";
                  if (event.date_start) {
                    try {
                      displayTime = new Date(event.date_start).toLocaleString("pl-PL", {
                        dateStyle: "long",
                        timeStyle: "short",
                      });
                      if (event.date_end) {
                        displayTime +=
                          " – " +
                          new Date(event.date_end).toLocaleString("pl-PL", {
                            timeStyle: "short",
                          });
                      }
                    } catch {
                      displayTime = event.date_start;
                    }
                  }

                  return (
                    <div
                      key={idx}
                      className="py-4 first:pt-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                          {event.title}
                        </div>
                        {displayTime && (
                          <div className="text-xs font-medium text-[#20808D] dark:text-[#2AB3C6] mt-0.5">
                            {displayTime}
                          </div>
                        )}
                        {event.description && (
                          <div className="text-sm text-neutral-600 dark:text-neutral-400 mt-1">
                            {event.description}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <a
                          href={`https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(event.title)}&dates=${startStr}/${endStr}${event.description ? `&details=${encodeURIComponent(event.description)}` : ""}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#20808D] hover:bg-[#1a6b76] text-white text-xs font-medium transition-colors"
                        >
                          <CalendarDays className="w-3.5 h-3.5" />
                          <span>Dodaj do kalendarza</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => setDismissedEvents((prev) => [...prev, idx])}
                          className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                          title="Ukryj"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </main>

        {/* RIGHT RAIL: Perplexity-Style Visual Media & Context Panel (Desktop lg+) */}
        <aside className="hidden lg:flex flex-col w-[340px] xl:w-[390px] shrink-0 border-l border-neutral-200/80 dark:border-neutral-800 bg-[#FAFAFA] dark:bg-[#141515] overflow-y-auto p-5 space-y-5">
          {/* 1. Video / Audio Player (Side-by-side with document!) */}
          {resolvedMediaUrl && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider">
                  {isVideo ? <Video className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  <span>{isVideo ? "Nagranie wideo" : "Nagranie audio"}</span>
                </span>
                <a
                  href={resolvedMediaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-neutral-400 hover:text-[#20808D] transition-colors"
                  title="Otwórz oryginał w nowej karcie"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Plik</span>
                </a>
              </div>

              {isVideo ? (
                <div className="rounded-xl overflow-hidden bg-black border border-neutral-200 dark:border-neutral-800">
                  <video
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full max-h-[260px] object-contain bg-black"
                    src={resolvedMediaUrl}
                  />
                </div>
              ) : (
                <div className="rounded-xl p-3 bg-white dark:bg-[#1D1E1E] border border-neutral-200/80 dark:border-neutral-800">
                  <audio
                    controls
                    preload="metadata"
                    className="w-full outline-none"
                    src={resolvedMediaUrl}
                  />
                </div>
              )}
            </section>
          )}

          {/* 2. Perplexity-Style Photo Grid Preview */}
          {extractedImages.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider">
                  <Images className="w-3.5 h-3.5" />
                  <span>Zdjęcia ({extractedImages.length})</span>
                </span>
                {extractedImages.length > 4 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("photos")}
                    className="text-xs font-medium text-[#20808D] hover:underline cursor-pointer"
                  >
                    Zobacz wszystkie
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                {extractedImages.slice(0, 4).map((img, idx) => {
                  const isLastWithMore = idx === 3 && extractedImages.length > 4;
                  return (
                    <button
                      key={img.src}
                      type="button"
                      onClick={() => {
                        if (isLastWithMore) {
                          setActiveTab("photos");
                        } else {
                          setCustomLightboxImage(null);
                          setLightboxIndex(idx);
                        }
                      }}
                      className="group relative aspect-[4/3] rounded-xl overflow-hidden border border-neutral-200/80 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 cursor-pointer"
                    >
                      <img
                        src={img.src}
                        alt={img.alt}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                      />
                      {isLastWithMore && (
                        <div className="absolute inset-0 bg-black/60 flex items-center justify-center text-white text-sm font-semibold">
                          +{extractedImages.length - 3}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* 2b. Video Frame Picker Tool (Propozycje tematów z protokołu -> klatki ze wszystkich mediów -> przesuwanie + zatwierdzenie) */}
          {(noteVideos.length > 0 || extractedImages.length > 0) && (
            <VideoFramePickerPanel
              noteId={note.id}
              protocolContent={activeGeneratedDoc?.content || ""}
              protocolType={selectedProtocolType}
              hasActiveProtocol={Boolean(activeGeneratedDoc)}
              existingAttachments={activeGeneratedDoc?.attachments || []}
              videos={noteVideos}
              existingPhotos={extractedImages.map((img) => ({
                url: img.src,
                label: img.alt,
              }))}
              onApproveFrame={handleApproveVideoFrame}
              onPreviewImage={openLightboxBySrc}
            />
          )}

          {/* 3. Ask AI Trigger Card (Perplexity Follow-up Style) */}
          <button
            type="button"
            onClick={() => setShowAiChat(true)}
            className="w-full text-left p-3.5 rounded-xl bg-white dark:bg-[#1D1E1E] border border-neutral-200/90 dark:border-neutral-800 hover:border-[#20808D]/60 transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between mb-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#20808D] dark:text-[#2AB3C6]">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Asystent AI</span>
              </span>
              <ArrowUpRight className="w-3.5 h-3.5 text-neutral-400 group-hover:text-[#20808D] transition-colors" />
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
              Zadaj pytanie o treść tej notatki, poproś o podsumowanie lub wyciągnięcie wniosków...
            </p>
          </button>

          {/* 4. AgentOS Real Estate Integration Card */}
          <section className="p-3.5 rounded-xl bg-white dark:bg-[#1D1E1E] border border-neutral-200/90 dark:border-neutral-800 space-y-2.5">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#20808D] shrink-0" />
              <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-100">
                {isSyncedToAgentOS
                  ? "Połączono z AgentOS"
                  : isRealEstate
                    ? "Nieruchomość — gotowa do eksportu"
                    : "Pośrednictwo Nieruchomości"}
              </span>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
              {isSyncedToAgentOS
                ? "Transkrypcja, wideo i zdjęcia znajdują się już w kartotece AgentOS."
                : "Wyślij całą notatkę wraz z mediami jako nową nieruchomość w AgentOS."}
            </p>
            {isSyncedToAgentOS ? (
              <a
                href={resolveAgentOSPropertyUrl(
                  note.agentos_property_id,
                  note.agentos_property_url
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#20808D] hover:bg-[#1a6b76] text-white text-xs font-medium transition-colors"
              >
                <span>Kontynuuj w AgentOS</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            ) : (
              <button
                type="button"
                onClick={() => setIsAgentOSModalOpen(true)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-[#20808D] hover:text-[#20808D] text-neutral-800 dark:text-neutral-200 text-xs font-medium transition-colors cursor-pointer"
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>{isRealEstate ? "Zatwierdź i wyślij" : "Wyślij do AgentOS"}</span>
              </button>
            )}
          </section>

          {/* 5. Quick Events Preview */}
          {activeEvents.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider">
                  Wydarzenia ({activeEvents.length})
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab("events")}
                  className="text-xs font-medium text-[#20808D] hover:underline cursor-pointer"
                >
                  Szczegóły
                </button>
              </div>
              <div className="space-y-1.5">
                {activeEvents.slice(0, 3).map((ev, i) => (
                  <div
                    key={i}
                    className="p-2.5 rounded-lg bg-white dark:bg-[#1D1E1E] border border-neutral-200/80 dark:border-neutral-800 text-xs"
                  >
                    <div className="font-medium text-neutral-800 dark:text-neutral-100 truncate">
                      {ev.title}
                    </div>
                    {ev.date_start && (
                      <div className="text-[11px] text-neutral-400 mt-0.5">{ev.date_start}</div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 6. Delegations & AI Assignee Suggestions */}
          {((note.delegations && note.delegations.length > 0) ||
            (note.suggested_assignees && note.suggested_assignees.length > 0)) && (
            <section className="space-y-3 pt-2 border-t border-neutral-200/70 dark:border-neutral-800">
              {note.delegations && note.delegations.length > 0 && (
                <div className="space-y-2">
                  <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider block">
                    Delegacje ({note.delegations.length})
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {note.delegations.map((del) => {
                      const isSelected = selectedDelegationId === del.id;
                      return (
                        <button
                          key={del.id}
                          type="button"
                          onClick={() => setSelectedDelegationId(isSelected ? null : del.id)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                            isSelected
                              ? "bg-[#20808D] text-white border-[#20808D]"
                              : "bg-white dark:bg-[#1D1E1E] text-neutral-700 dark:text-neutral-200 border-neutral-200 dark:border-neutral-700 hover:border-[#20808D]/60"
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              del.delegation_status === "done"
                                ? "bg-emerald-500"
                                : del.delegation_status === "viewed"
                                  ? "bg-blue-500"
                                  : "bg-amber-500"
                            }`}
                          />
                          <span>{del.delegated_to_name}</span>
                        </button>
                      );
                    })}
                  </div>

                  {selectedDelegation && (
                    <div className="p-3 rounded-xl bg-white dark:bg-[#1D1E1E] border border-neutral-200 dark:border-neutral-800 space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-neutral-800 dark:text-neutral-100">
                          {selectedDelegation.delegated_to_name}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] text-neutral-500">
                          {selectedDelegation.delegation_status === "done" ? (
                            <>
                              <CheckCircle2 className="w-3 h-3 text-emerald-500" /> Załatwione
                            </>
                          ) : selectedDelegation.delegation_status === "viewed" ? (
                            <>
                              <Eye className="w-3 h-3 text-blue-500" /> Wyświetlone
                            </>
                          ) : (
                            <>
                              <Clock className="w-3 h-3 text-amber-500" /> Przekazane
                            </>
                          )}
                        </span>
                      </div>
                      {selectedDelegation.delegated_to_email && (
                        <div className="text-neutral-500">
                          {selectedDelegation.delegated_to_email}
                        </div>
                      )}
                      {selectedDelegation.share_token && (
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(
                              `${window.location.origin}/shared/${selectedDelegation.share_token}`
                            );
                            alert("Skopiowano Magic Link!");
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200/70 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200 font-medium cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          <span>Kopiuj Magic Link</span>
                        </button>
                      )}
                      {selectedDelegation.ai_summary_for_delegate && (
                        <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800">
                          <MarkdownRenderer
                            content={selectedDelegation.ai_summary_for_delegate}
                            onChange={() => Promise.resolve()}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {note.suggested_assignees && note.suggested_assignees.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider block">
                    Sugerowani odbiorcy AI
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {note.suggested_assignees.map((person) => (
                      <button
                        key={person}
                        type="button"
                        onClick={() => {
                          setHandoffPrefillName(person);
                          setIsHandoffOpen(true);
                        }}
                        className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#1D1E1E] hover:border-[#20808D] text-neutral-700 dark:text-neutral-200 transition-colors cursor-pointer"
                      >
                        <Share2 className="w-3 h-3 text-neutral-400" />
                        <span>{person}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </aside>
      </div>

      {/* Full-Screen Photo Lightbox */}
      {activeLightboxImage && (
        <div
          onClick={() => {
            setLightboxIndex(null);
            setCustomLightboxImage(null);
          }}
          className="fixed inset-0 z-[80] bg-black/95 backdrop-blur-sm flex flex-col items-center justify-center p-4 animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-6xl flex items-center justify-between text-white mb-3 px-2"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium truncate">{activeLightboxImage.alt}</p>
              {lightboxIndex !== null && extractedImages.length > 1 && (
                <p className="text-xs text-neutral-400">
                  {lightboxIndex + 1} / {extractedImages.length}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={activeLightboxImage.src}
                target="_blank"
                rel="noopener noreferrer"
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors"
                title="Otwórz oryginał"
              >
                <ExternalLink className="w-4 h-4" />
              </a>
              <button
                type="button"
                onClick={() => {
                  setLightboxIndex(null);
                  setCustomLightboxImage(null);
                }}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
                title="Zamknij (Esc)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex-1 w-full max-w-6xl flex items-center justify-center min-h-0"
          >
            {lightboxIndex !== null && extractedImages.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setLightboxIndex(
                    (lightboxIndex - 1 + extractedImages.length) % extractedImages.length
                  )
                }
                className="absolute left-2 sm:left-4 z-10 p-2.5 rounded-full bg-black/60 hover:bg-black/80 text-white border border-white/15 transition-colors cursor-pointer"
                title="Poprzednie"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
            )}

            <img
              src={activeLightboxImage.src}
              alt={activeLightboxImage.alt}
              className="max-w-full max-h-[82vh] object-contain rounded-xl shadow-2xl"
            />

            {lightboxIndex !== null && extractedImages.length > 1 && (
              <button
                type="button"
                onClick={() => setLightboxIndex((lightboxIndex + 1) % extractedImages.length)}
                className="absolute right-2 sm:right-4 z-10 p-2.5 rounded-full bg-black/60 hover:bg-black/80 text-white border border-white/15 transition-colors cursor-pointer"
                title="Następne"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Send Email Modal */}
      {showEmailModal && (
        <div
          onClick={() => {
            setShowEmailModal(false);
            setEmailStatusMessage(null);
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#202124] border border-neutral-200 dark:border-neutral-700 rounded-2xl p-6 w-full max-w-md shadow-2xl relative animate-in zoom-in-95 duration-150"
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-[#20808D]/10 text-[#20808D]">
                  <Mail className="w-5 h-5" />
                </div>
                <h3 className="text-base font-semibold text-neutral-900 dark:text-white">
                  Wyślij transkrypcję e-mailem
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowEmailModal(false);
                  setEmailStatusMessage(null);
                }}
                className="p-1 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-400 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-neutral-500 dark:text-neutral-400 mb-4">
              Wprowadź adres e-mail, na który ma zostać wysłana notatka wraz z pełną transkrypcją.
            </p>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  Adres e-mail odbiorcy
                </label>
                <input
                  type="email"
                  value={recipientEmail}
                  onChange={(e) => setRecipientEmail(e.target.value)}
                  placeholder="np. jan.kowalski@example.com"
                  className="w-full px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white text-sm focus:outline-none focus:border-[#20808D]"
                />
              </div>

              {emailStatusMessage && (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                  {emailStatusMessage}
                </div>
              )}

              <div className="flex items-center justify-between pt-2 gap-2">
                <a
                  href={`mailto:${encodeURIComponent(recipientEmail)}?subject=${encodeURIComponent(`[keepGoals] Pełna Transkrypcja: ${note.title || "Notatka z nagrania"}`)}&body=${encodeURIComponent(`Cześć!\n\nPrzesyłamy pełną transkrypcję z aplikacji keepGoals.\n\n--- PEŁNA TRANSKRYPCJA ---\n${note.raw_transcript || note.content}\n\n${note.raw_transcript ? `--- PODSUMOWANIE I ZADANIA AI ---\n${note.content}` : ""}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-xs font-medium transition-colors"
                >
                  Program pocztowy
                </a>

                <button
                  type="button"
                  disabled={isSendingEmail || !recipientEmail.trim()}
                  onClick={async () => {
                    setIsSendingEmail(true);
                    setEmailStatusMessage(null);
                    const mailtoUrl = `mailto:${encodeURIComponent(recipientEmail.trim())}?subject=${encodeURIComponent(`[keepGoals] Pełna Transkrypcja: ${note.title || "Notatka z nagrania"}`)}&body=${encodeURIComponent(`Cześć!\n\nPrzesyłamy pełną transkrypcję z aplikacji keepGoals.\n\n--- PEŁNA TRANSKRYPCJA ---\n${note.raw_transcript || note.content}\n\n${note.raw_transcript ? `--- PODSUMOWANIE I ZADANIA AI ---\n${note.content}` : ""}`)}`;

                    try {
                      const res = await sendNoteEmail(note.id, recipientEmail.trim());
                      setEmailStatusMessage(res.message);
                    } catch (err: any) {
                      const errorMsg = err.message || "Brak serwera SMTP w .env.";
                      setEmailStatusMessage(`${errorMsg} Otwieram program pocztowy...`);
                      setTimeout(() => {
                        window.location.href = mailtoUrl;
                      }, 500);
                    } finally {
                      setIsSendingEmail(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#20808D] hover:bg-[#1a6b76] disabled:opacity-50 text-white font-medium text-xs transition-colors cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{isSendingEmail ? "Wysyłanie..." : "Wyślij teraz"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showAiChat && (
        <NoteAIChatModal
          note={{ ...note, content: editContent }}
          onClose={() => setShowAiChat(false)}
          onNoteUpdated={(updatedNote) => {
            setEditContent(updatedNote.content);
            handleNoteContentChange(updatedNote.id, updatedNote.content);
          }}
        />
      )}

      <HandoffModal
        isOpen={isHandoffOpen}
        onClose={() => {
          setIsHandoffOpen(false);
          setHandoffPrefillName("");
        }}
        noteId={note.id}
        prefilledName={handoffPrefillName}
        onSuccess={() => {
          if (onHandoffSuccess) onHandoffSuccess();
        }}
      />

      <AgentOSExportModal
        note={{ ...note, content: editContent }}
        isOpen={isAgentOSModalOpen}
        onClose={() => setIsAgentOSModalOpen(false)}
        onSynced={() => {
          if (onHandoffSuccess) onHandoffSuccess();
        }}
      />
    </div>
  );
};
