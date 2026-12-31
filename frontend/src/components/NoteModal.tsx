import React, { Suspense, lazy, useEffect, useState, useRef, useMemo, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Share2,
  MoreVertical,
  Pin,
  Trash2,
  Type,
  Tag,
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
  Maximize2,
  Minimize2,
  Play,
  GripHorizontal,
  Image as ImageIcon,
  ShieldCheck,
  RotateCcw,
  PenTool,
} from "lucide-react";
import {
  MarkdownRenderer,
  extractDocumentHeadings,
  stripDecorativeEmojis,
  type MarkdownMediaLinkPayload,
} from "./MarkdownRenderer";
import { SubnotesSection, hasLegacyInlineSubnotes } from "./SubnotesSection";
const RichMarkdownEditor = lazy(() =>
  import("./RichMarkdownEditor").then((m) => ({ default: m.RichMarkdownEditor }))
);
const VoiceSupplementModal = lazy(() =>
  import("./VoiceSupplementModal").then((m) => ({ default: m.VoiceSupplementModal }))
);
const NoteSketchModal = lazy(() =>
  import("./SketchPad").then((m) => ({ default: m.NoteSketchModal }))
);
import { NoteAIChatModal } from "./NoteAIChatModal";
import { HandoffModal } from "./HandoffModal";
import { AgentOSExportModal } from "./AgentOSExportModal";
import { EventCalendarReminderButton } from "./EventCalendarReminderButton";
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
import { useAutoSync } from "../hooks/useAutoSync";
import { useIsMobileOrPwa } from "../utils/mobilePwa";
import { getNoteBadge } from "../utils/noteBadge";
import { MobileVoiceContinueBar } from "./MobileVoiceContinueBar";
import {
  fetchNoteById,
  fetchPublicNote,
  resolveAgentOSPropertyUrl,
  sendNoteEmail,
  fetchNoteSources,
  uploadNoteSourceFile,
  updateNote,
  updateNoteSourceFile,
  compileNoteSourceBlueprint,
  deleteNoteSourceFile,
  fetchGeneratedDocuments,
  generateFinalDocument,
  updateGeneratedDocument,
  uploadProtocolCoverPhoto,
  uploadProtocolAttachment,
  generateProtocolFloorPlan,
  renderProtocolFloorPlanVisual,
  saveProtocolFloorPlanPng,
  deleteGeneratedDocument,
  downloadNoteZip,
  downloadNoteMediaFile,
  restoreNoteRevision,
  updateNoteSubnote,
  deleteNoteSubnote,
  deleteNoteDelegation,
  organizeLegacySubnotes,
} from "../services/api";
import type {
  Note,
  Delegation,
  Project,
  NoteSourceFile,
  SourceCategory,
  SourceScope,
  FloorPlanData,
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
  onNoteUpdated?: (updatedNote: Note) => void;
  onCompleteDelegation?: (shareToken: string) => Promise<void>;
  onDelegationViewed?: (shareToken: string) => void;
  projects?: Project[];
}

interface ExtractedImage {
  src: string;
  alt: string;
}

type ActiveTab = "document" | "generated" | "sources" | "transcript" | "photos" | "events";

const VALID_TABS: readonly ActiveTab[] = [
  "document",
  "generated",
  "sources",
  "transcript",
  "photos",
  "events",
];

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
  onNoteUpdated,
  onCompleteDelegation,
  onDelegationViewed,
  projects = [],
}) => {
  const { user } = useAuth();
  const isMobileOrPwa = useIsMobileOrPwa();
  const [forceFullMobileView, setForceFullMobileView] = useState(false);
  const receivedDelegation = note.received_delegation;
  const isReceivedDelegation = Boolean(receivedDelegation?.share_token);
  const isReceivedDelegationDone = receivedDelegation?.delegation_status === "done";
  const [isCompletingDelegation, setIsCompletingDelegation] = useState(false);
  const [showCompleteDelegationConfirm, setShowCompleteDelegationConfirm] = useState(false);
  const noteBadge = getNoteBadge(note);
  const isAudio = Boolean(
    note.note_type === "quick_voice" ||
      note.media_type?.startsWith("audio") ||
      note.media_url?.startsWith("data:audio")
  );
  const isVideo = Boolean(
    note.media_type?.startsWith("video") || note.media_url?.startsWith("data:video")
  );
  const titleLowerForMode = (note.title || "").toLowerCase();
  const isInspectionNoteMode =
    Boolean(note.inspection_type) ||
    titleLowerForMode.includes("przegląd") ||
    titleLowerForMode.includes("przeglad") ||
    titleLowerForMode.includes("odbiór") ||
    titleLowerForMode.includes("odbior") ||
    titleLowerForMode.includes("protokół") ||
    titleLowerForMode.includes("protokol");
  const isMobileMinimalVoiceView =
    isMobileOrPwa &&
    isAudio &&
    !isVideo &&
    !isInspectionNoteMode &&
    !note.is_real_estate &&
    !forceFullMobileView;

  // Lekkie odświeżanie w tle, gdy otwarta notatka jest przetwarzana przez AI
  // LUB ma otwarte delegacje (żeby twórca na żywo zobaczył status Wykonano od odbiorcy!)
  const hasLiveDelegations = useMemo(
    () => (note.delegations || []).some((d) => d.delegation_status !== "done"),
    [note.delegations]
  );

  useEffect(() => {
    if (isReceivedDelegation) return;
    if (note.processing_status !== "pending" && !hasLiveDelegations) return;
    let cancelled = false;
    const pollOnce = async () => {
      try {
        const fresh = await fetchNoteById(note.id);
        if (cancelled) return;
        const prevDelSig = (note.delegations || [])
          .map((d) => `${d.id}:${d.delegation_status}:${d.completed_at || ""}:${(d.ai_summary_for_delegate || "").length}`)
          .join("|");
        const nextDelSig = (fresh.delegations || [])
          .map((d) => `${d.id}:${d.delegation_status}:${d.completed_at || ""}:${(d.ai_summary_for_delegate || "").length}`)
          .join("|");
        if (
          fresh.processing_status !== note.processing_status ||
          fresh.title !== note.title ||
          fresh.content !== note.content ||
          prevDelSig !== nextDelSig
        ) {
          onNoteUpdated?.(fresh);
        }
      } catch {
        // cicho ponów w kolejnym cyklu
      }
    };
    const intervalMs = note.processing_status === "pending" ? 2000 : 6000;
    const timer = window.setInterval(pollOnce, intervalMs);
    const onFocus = () => {
      if (document.visibilityState === "visible") void pollOnce();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [note.id, note.processing_status, note.title, note.content, note.delegations, hasLiveDelegations, onNoteUpdated]);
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

  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTabState] = useState<ActiveTab>(() => {
    const raw = searchParams.get("tab") as ActiveTab | null;
    return raw && VALID_TABS.includes(raw) ? raw : "document";
  });
  const setActiveTab = useCallback(
    (tab: ActiveTab) => {
      setActiveTabState(tab);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (tab === "document") {
            next.delete("tab");
          } else {
            next.set("tab", tab);
          }
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const [isProjectDropdownOpen, setIsProjectDropdownOpen] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(note.title || "");
  const [showAiChat, setShowAiChat] = useState(false);
  const [showVoiceSupplement, setShowVoiceSupplement] = useState(false);
  const [showSketchModal, setShowSketchModal] = useState(false);
  const [sketchEditTarget, setSketchEditTarget] = useState<{
    subnoteId: string;
    url: string;
    caption: string;
    scene?: import("../services/api").EditableDiagramScene | null;
  } | null>(null);
  const [pendingVoiceSketch, setPendingVoiceSketch] = useState<{
    blob: Blob;
    caption: string;
  } | null>(null);
  const [lastSupplementRevision, setLastSupplementRevision] = useState<{
    revisionId: string;
    message: string;
  } | null>(null);
  const [isRestoringRevision, setIsRestoringRevision] = useState(false);
  const organizedLegacyNoteIdRef = useRef<string | null>(null);
  const [editContent, setEditContent] = useState(note.content);
  const [isSaving, setIsSaving] = useState(false);
  const [copiedNote, setCopiedNote] = useState(false);
  const [dismissedEvents, setDismissedEvents] = useState<number[]>([]);
  const [isHandoffOpen, setIsHandoffOpen] = useState(false);
  const [isAgentOSModalOpen, setIsAgentOSModalOpen] = useState(false);
  const [handoffPrefillName, setHandoffPrefillName] = useState("");
  const [activeHandoffDelegation, setActiveHandoffDelegation] = useState<Delegation | null>(null);
  const isRealEstate = Boolean(note.is_real_estate || note.agentos_property_id);
  const isSyncedToAgentOS = Boolean(note.agentos_property_url);
  const [selectedDelegationId, setSelectedDelegationId] = useState<string | null>(null);
  const selectedDelegation = note.delegations?.find((d) => d.id === selectedDelegationId);

  const [copiedTranscript, setCopiedTranscript] = useState(false);
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [recipientEmail, setRecipientEmail] = useState(user?.email || "");
  const [isSendingEmail, setIsSendingEmail] = useState(false);
  const [emailStatusMessage, setEmailStatusMessage] = useState<string | null>(null);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const [isDownloadingMedia, setIsDownloadingMedia] = useState(false);

  const handleDownloadZip = async (includeMedia: boolean) => {
    setIsExportMenuOpen(false);
    setIsExportingZip(true);
    try {
      await downloadNoteZip(note.id, includeMedia, note.title || "KeepGoals_Paczka");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Nie udało się pobrać paczki ZIP.");
    } finally {
      setIsExportingZip(false);
    }
  };

  const handleDownloadSingleMedia = async (url: string, title?: string) => {
    setIsDownloadingMedia(true);
    try {
      await downloadNoteMediaFile(note.id, url, title || note.title || "material");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Nie udało się pobrać pliku.");
    } finally {
      setIsDownloadingMedia(false);
    }
  };

  // Extracted content metadata
  const extractedImages = useMemo(() => {
    const base = extractMarkdownImages(note.content);
    const seen = new Set(base.map((img) => img.src));
    for (const sub of note.subnotes || []) {
      if (sub.sketch_url && !seen.has(sub.sketch_url)) {
        seen.add(sub.sketch_url);
        base.push({ src: sub.sketch_url, alt: sub.title || "Szkic" });
      }
      if (sub.content) {
        for (const img of extractMarkdownImages(sub.content)) {
          if (!seen.has(img.src)) {
            seen.add(img.src);
            base.push(img);
          }
        }
      }
    }
    return base;
  }, [note.content, note.subnotes]);
  const noteVideos = useMemo<NoteVideoSource[]>(() => {
    const list: NoteVideoSource[] = [];
    const seen = new Set<string>();
    const regex = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi;
    let match: RegExpExecArray | null;
    const text = note.content || "";
    while ((match = regex.exec(text)) !== null) {
      const label = (match[1] || "").trim();
      const url = (match[2] || "").trim();
      const rawPath = url.split("#")[0].split("?")[0];
      let decodedPath = rawPath;
      try {
        decodedPath = decodeURIComponent(rawPath);
      } catch {
        // ignore decode error
      }
      const isVidLink = /\.(mp4|mov|webm|m4v|avi|mkv)(\b|$)/i.test(
        `${decodedPath} ${label}`
      );
      if (isVidLink && url && !seen.has(url)) {
        list.push({ url, name: label || `Wideo ${list.length + 1}` });
        seen.add(url);
      }
    }
    if (isVideo && resolvedMediaUrl) {
      const existingIdx = list.findIndex((v) => v.url === resolvedMediaUrl);
      if (existingIdx > 0) {
        const [primary] = list.splice(existingIdx, 1);
        list.unshift(primary);
      } else if (existingIdx === -1) {
        list.unshift({ url: resolvedMediaUrl, name: "Główne nagranie wideo" });
      }
    }
    return list;
  }, [isVideo, resolvedMediaUrl, note.content]);

  const allViewerMedia = useMemo<MarkdownMediaLinkPayload[]>(() => {
    const items: MarkdownMediaLinkPayload[] = [];
    const seen = new Set<string>();
    for (const v of noteVideos) {
      if (v.url && !seen.has(v.url)) {
        items.push({ type: "video", url: v.url, title: v.name });
        seen.add(v.url);
      }
    }
    if (!isVideo && isAudio && resolvedMediaUrl && !seen.has(resolvedMediaUrl)) {
      items.push({ type: "audio", url: resolvedMediaUrl, title: "Główne nagranie audio" });
      seen.add(resolvedMediaUrl);
    }
    for (const img of extractedImages) {
      if (img.src && !seen.has(img.src)) {
        items.push({ type: "image", url: img.src, title: img.alt || "Zdjęcie z przeglądu" });
        seen.add(img.src);
      }
    }
    return items;
  }, [noteVideos, isVideo, isAudio, resolvedMediaUrl, extractedImages]);

  const defaultViewerMedia = useMemo<MarkdownMediaLinkPayload | null>(() => {
    if (noteVideos.length > 0) {
      return { type: "video", url: noteVideos[0].url, title: noteVideos[0].name };
    }
    if (isAudio && resolvedMediaUrl) {
      return { type: "audio", url: resolvedMediaUrl, title: "Główne nagranie audio" };
    }
    if (extractedImages.length > 0) {
      return {
        type: "image",
        url: extractedImages[0].src,
        title: extractedImages[0].alt || "Zdjęcie z przeglądu",
      };
    }
    return null;
  }, [noteVideos, isAudio, resolvedMediaUrl, extractedImages]);

  const [selectedViewerMedia, setSelectedViewerMedia] =
    useState<MarkdownMediaLinkPayload | null>(null);
  const [isFloatingMediaOpen, setIsFloatingMediaOpen] = useState(false);
  const [floatingSize, setFloatingSize] = useState<"md" | "lg">("md");
  const [floatingPos, setFloatingPos] = useState<{ x: number; y: number } | null>(null);

  const rightRailRef = useRef<HTMLElement>(null);
  const panelVideoRef = useRef<HTMLVideoElement>(null);
  const floatingVideoRef = useRef<HTMLVideoElement>(null);
  const savedVideoTimeRef = useRef<number>(0);
  const resumeAutoPlayRef = useRef<boolean>(false);
  const floatingWindowRef = useRef<HTMLDivElement>(null);
  const dragOffsetRef = useRef<{ dx: number; dy: number } | null>(null);

  useEffect(() => {
    setSelectedViewerMedia(null);
    setIsFloatingMediaOpen(false);
    setFloatingPos(null);
    savedVideoTimeRef.current = 0;
    resumeAutoPlayRef.current = false;
  }, [note.id]);

  const activeViewerMedia = selectedViewerMedia || defaultViewerMedia;

  const documentHeadings = useMemo(() => extractDocumentHeadings(note.content), [note.content]);
  const checklistStats = useMemo(() => getChecklistStats(note.content), [note.content]);
  const hasTranscript = Boolean(isAudio || isVideo || note.raw_transcript);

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
    if (!receivedDelegation?.share_token || receivedDelegation.delegation_status !== "sent") {
      return;
    }
    fetchPublicNote(receivedDelegation.share_token)
      .then(() => {
        onDelegationViewed?.(receivedDelegation.share_token);
      })
      .catch(() => {});
  }, [receivedDelegation?.share_token, receivedDelegation?.delegation_status, onDelegationViewed]);

  const handleConfirmCompleteDelegation = async () => {
    if (!receivedDelegation?.share_token || !onCompleteDelegation) return;
    setIsCompletingDelegation(true);
    try {
      await onCompleteDelegation(receivedDelegation.share_token);
    } finally {
      setIsCompletingDelegation(false);
    }
  };

  useEffect(() => {
    if (isReceivedDelegation) {
      setNoteSources([]);
      setGlobalTemplates([]);
      setGeneratedDocs([]);
      setSelectedDocId(null);
      setIsLoadingSources(false);
      return;
    }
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
  }, [note.id, isReceivedDelegation]);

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
      cover_photo_url?: string | null;
      attachments?: ProtocolPhotoAttachment[];
      google_doc_id?: string | null;
      google_doc_url?: string | null;
      floor_plan?: FloorPlanData | null;
    }
  ) => {
    const updated = await updateGeneratedDocument(note.id, docId, updates);
    setGeneratedDocs((prev) => prev.map((d) => (d.id === docId ? updated : d)));
  };

  const handleUploadProtocolCoverPhoto = async (docId: string, file: File) => {
    const updated = await uploadProtocolCoverPhoto(note.id, docId, file);
    setGeneratedDocs((prev) => prev.map((d) => (d.id === docId ? updated : d)));
  };

  const handleGenerateFloorPlan = async (
    docId: string,
    refinementInstruction?: string,
    currentPlan?: FloorPlanData | null
  ) => {
    const updated = await generateProtocolFloorPlan(note.id, docId, {
      refinement_instruction: refinementInstruction || "",
      current_floor_plan: currentPlan || null,
    });
    setGeneratedDocs((prev) => prev.map((d) => (d.id === docId ? updated : d)));
  };

  const handleRenderVisualFloorPlan = async (
    docId: string,
    options: {
      floorPlan: FloorPlanData;
      sketchDataUrl: string;
      style: "2d_furnished" | "3d_isometric";
      extraNotes?: string;
      addToGallery: boolean;
    }
  ) => {
    const updated = await renderProtocolFloorPlanVisual(note.id, docId, {
      floor_plan: options.floorPlan,
      sketch_data_url: options.sketchDataUrl,
      style: options.style,
      extra_notes: options.extraNotes,
      add_to_gallery: options.addToGallery,
    });
    setGeneratedDocs((prev) => prev.map((d) => (d.id === docId ? updated : d)));
  };

  const handleSaveFloorPlanPng = async (
    docId: string,
    pngDataUrl: string,
    caption?: string
  ) => {
    const updated = await saveProtocolFloorPlanPng(note.id, docId, pngDataUrl, caption);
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

  const handleSaveNoteEvent = async (
    eventIndex: number,
    updatedEvent: { title: string; date_start?: string; date_end?: string; description?: string }
  ) => {
    const currentList = [...(note.events || [])];
    if (eventIndex < 0 || eventIndex >= currentList.length) return;
    currentList[eventIndex] = {
      ...currentList[eventIndex],
      title: updatedEvent.title || currentList[eventIndex].title,
      date_start: updatedEvent.date_start || currentList[eventIndex].date_start,
      date_end: updatedEvent.date_end || currentList[eventIndex].date_end,
      description: updatedEvent.description ?? currentList[eventIndex].description,
    };
    const saved = await updateNote(note.id, { events: currentList });
    onNoteUpdated?.(saved);
  };

  const handleDeleteNoteEvent = async (eventIndex: number) => {
    const currentList = [...(note.events || [])];
    if (eventIndex < 0 || eventIndex >= currentList.length) return;
    const nextList = currentList.filter((_, i) => i !== eventIndex);
    try {
      const saved = await updateNote(note.id, { events: nextList });
      setDismissedEvents([]);
      onNoteUpdated?.(saved);
    } catch {
      setDismissedEvents((prev) => [...prev, eventIndex]);
    }
  };

  const menuRef = useRef<HTMLDivElement>(null);
  const projectMenuRef = useRef<HTMLDivElement>(null);
  const centerScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isEditing) {
      setEditContent(note.content);
    }
  }, [note.content, isEditing]);

  // Automatically organize any legacy inline subnotes/sketches from note.content into structured note.subnotes
  useEffect(() => {
    if (isEditing) return;
    if (organizedLegacyNoteIdRef.current === note.id) return;
    if (!hasLegacyInlineSubnotes(note.content)) return;
    organizedLegacyNoteIdRef.current = note.id;

    organizeLegacySubnotes(note.id)
      .then((res) => {
        if (res.migrated_count > 0) {
          setEditContent(res.note.content);
          if (onNoteUpdated) {
            onNoteUpdated(res.note);
          }
          if (res.revision_id) {
            setLastSupplementRevision({
              revisionId: res.revision_id,
              message: `Uporządkowano ${res.migrated_count} wcześniejsze dopiski do sekcji „Subnotatki i szkice” (możesz je teraz usuwać pojedynczo).`,
            });
          }
        }
      })
      .catch((err) => {
        console.warn("Nie udało się automatycznie uporządkować subnotatek:", err);
      });
  }, [note.id, note.content, isEditing, onNoteUpdated]);

  useEffect(() => {
    if (!isEditingTitle) {
      setTitleDraft(note.title || "");
    }
  }, [note.title, isEditingTitle]);

  const noteSourcesRef = useRef<NoteSourceFile[]>([]);
  const globalTemplatesRef = useRef<NoteSourceFile[]>([]);
  const generatedDocsRef = useRef<GeneratedDocument[]>([]);

  useEffect(() => {
    noteSourcesRef.current = noteSources;
  }, [noteSources]);

  useEffect(() => {
    globalTemplatesRef.current = globalTemplates;
  }, [globalTemplates]);

  useEffect(() => {
    generatedDocsRef.current = generatedDocs;
  }, [generatedDocs]);

  const checkNoteDetailsSync = useCallback(async () => {
    if (isReceivedDelegation || isUploadingSource || isGeneratingDoc) return false;
    const [sourcesRes, docsRes] = await Promise.all([
      fetchNoteSources(note.id).catch(() => null),
      fetchGeneratedDocuments(note.id).catch(() => null),
    ]);

    let changed = false;
    if (sourcesRes) {
      const nextNoteSrc = sourcesRes.note_sources || [];
      const nextGlobal = sourcesRes.global_templates || [];
      const srcSig = (arr: NoteSourceFile[]) =>
        arr.map((s) => `${s.id}|${s.url}|${s.include_in_ai}|${s.category}|${s.has_blueprint}`).join("\n");
      if (srcSig(nextNoteSrc) !== srcSig(noteSourcesRef.current)) {
        setNoteSources(nextNoteSrc);
        changed = true;
      }
      if (srcSig(nextGlobal) !== srcSig(globalTemplatesRef.current)) {
        setGlobalTemplates(nextGlobal);
        changed = true;
      }
    }

    if (docsRes) {
      const docSig = (arr: GeneratedDocument[]) =>
        arr
          .map(
            (d) =>
              `${d.id}|${d.updated_at || ""}|${d.title}|${d.cover_photo_url || ""}|${(d.attachments || []).length}|${d.content?.length || 0}`
          )
          .join("\n");
      if (docSig(docsRes) !== docSig(generatedDocsRef.current)) {
        setGeneratedDocs(docsRes);
        if (!selectedDocId && docsRes[0]?.id) {
          setSelectedDocId(docsRes[0].id);
        }
        changed = true;
      }
    }
    return changed;
  }, [note.id, isUploadingSource, isGeneratingDoc, selectedDocId]);

  useAutoSync({
    enabled: !isLoadingSources && !isUploadingSource && !isGeneratingDoc,
    intervalMs: 20000,
    onCheck: checkNoteDetailsSync,
  });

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
      if (isFloatingMediaOpen) {
        if (e.key === "Escape") {
          handleCloseFloatingMedia();
        } else if (
          e.key === "ArrowRight" &&
          allViewerMedia.length > 1 &&
          !(e.target instanceof HTMLInputElement) &&
          !(e.target instanceof HTMLTextAreaElement) &&
          !(e.target instanceof HTMLElement && e.target.isContentEditable)
        ) {
          stepViewerMedia(1);
        } else if (
          e.key === "ArrowLeft" &&
          allViewerMedia.length > 1 &&
          !(e.target instanceof HTMLInputElement) &&
          !(e.target instanceof HTMLTextAreaElement) &&
          !(e.target instanceof HTMLElement && e.target.isContentEditable)
        ) {
          stepViewerMedia(-1);
        }
        return;
      }

      if (
        showEmailModal ||
        showAiChat ||
        showVoiceSupplement ||
        showSketchModal ||
        isHandoffOpen ||
        isAgentOSModalOpen
      ) {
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
    isFloatingMediaOpen,
    allViewerMedia.length,
    activeViewerMedia?.url,
    showEmailModal,
    showAiChat,
    showVoiceSupplement,
    showSketchModal,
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

  const openMediaInViewer = (media: MarkdownMediaLinkPayload) => {
    const isSameUrl = activeViewerMedia?.url === media.url;
    if (!isSameUrl) {
      savedVideoTimeRef.current = 0;
      resumeAutoPlayRef.current = media.type === "video";
    }
    setSelectedViewerMedia(media);
    // Przewiń prawy panel na górę, aby od razu pokazać wybrany materiał
    if (rightRailRef.current) {
      rightRailRef.current.scrollTo({ top: 0, behavior: "smooth" });
    }
    // Na mniejszych ekranach (< lg), gdzie prawy panel jest ukryty, otwórz pływające okno podglądu
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      setIsFloatingMediaOpen(true);
    }
  };

  const openLightboxBySrc = (src: string, alt?: string) => {
    openMediaInViewer({
      type: "image",
      url: src,
      title: alt || "Zdjęcie z przeglądu",
    });
  };

  const handleOpenFloatingMedia = () => {
    if (!activeViewerMedia) return;
    if (activeViewerMedia.type === "video" && panelVideoRef.current) {
      savedVideoTimeRef.current = panelVideoRef.current.currentTime || 0;
      resumeAutoPlayRef.current = !panelVideoRef.current.paused;
      panelVideoRef.current.pause();
    }
    setIsFloatingMediaOpen(true);
  };

  const handleCloseFloatingMedia = () => {
    if (activeViewerMedia?.type === "video" && floatingVideoRef.current) {
      savedVideoTimeRef.current = floatingVideoRef.current.currentTime || 0;
      resumeAutoPlayRef.current = !floatingVideoRef.current.paused;
      floatingVideoRef.current.pause();
    }
    setIsFloatingMediaOpen(false);
    setTimeout(() => {
      if (panelVideoRef.current && savedVideoTimeRef.current > 0) {
        try {
          panelVideoRef.current.currentTime = savedVideoTimeRef.current;
          if (resumeAutoPlayRef.current) {
            panelVideoRef.current.play().catch(() => {});
          }
        } catch {
          // ignore seek error before metadata
        }
      }
    }, 60);
  };

  const activeViewerIndex = activeViewerMedia
    ? allViewerMedia.findIndex((m) => m.url === activeViewerMedia.url)
    : -1;

  const stepViewerMedia = (delta: -1 | 1) => {
    if (allViewerMedia.length <= 1) return;
    const baseIdx = activeViewerIndex >= 0 ? activeViewerIndex : 0;
    const nextIdx = (baseIdx + delta + allViewerMedia.length) % allViewerMedia.length;
    const nextItem = allViewerMedia[nextIdx];
    savedVideoTimeRef.current = 0;
    resumeAutoPlayRef.current = nextItem.type === "video";
    setSelectedViewerMedia(nextItem);
  };

  const handleStartFloatingDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button, a")) return;
    const el = floatingWindowRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    dragOffsetRef.current = {
      dx: e.clientX - rect.left,
      dy: e.clientY - rect.top,
    };
    const handleMove = (moveEvent: PointerEvent) => {
      if (!dragOffsetRef.current || !floatingWindowRef.current) return;
      const winRect = floatingWindowRef.current.getBoundingClientRect();
      const maxX = Math.max(8, window.innerWidth - winRect.width - 8);
      const maxY = Math.max(8, window.innerHeight - winRect.height - 8);
      const nextX = Math.min(Math.max(8, moveEvent.clientX - dragOffsetRef.current.dx), maxX);
      const nextY = Math.min(Math.max(8, moveEvent.clientY - dragOffsetRef.current.dy), maxY);
      setFloatingPos({ x: nextX, y: nextY });
    };
    const handleUp = () => {
      dragOffsetRef.current = null;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  };

  const totalSourcesCount = noteSources.length + globalTemplates.length;

  // ═══════════════════════════════════════════════════════════════════════════
  // ULTRA-MINIMALISTYCZNY WIDOK NOTATKI GŁOSOWEJ (TYLKO MOBILE I PWA):
  // Tytuł + zwięzły tekst / lista wypunktowana + dogrywanie dalszego ciągu.
  // Desktop oraz przeglądy/wideo pozostają w 100% bez zmian!
  // ═══════════════════════════════════════════════════════════════════════════
  const renderCompleteDelegationConfirmModal = () => {
    if (!showCompleteDelegationConfirm || !isReceivedDelegation) return null;
    return (
      <div
        className="fixed inset-0 z-[120] bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
        onClick={() => setShowCompleteDelegationConfirm(false)}
      >
        <div
          className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#1B1D22] border border-ws-outline-variant/80 dark:border-neutral-800 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-5 shadow-2xl space-y-4"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="space-y-1.5">
            <h3 className="font-headline text-base font-semibold text-ws-on-surface dark:text-neutral-100">
              Potwierdzić wykonanie delegacji?
            </h3>
            <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 leading-relaxed">
              Status delegacji zmieni się na <strong>Wykonano</strong>, a{" "}
              <strong>{receivedDelegation?.sender_name || "twórca notatki"}</strong> zobaczy
              informację, że zadania zostały zrealizowane przez Ciebie.
            </p>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCompleteDelegationConfirm(false)}
              className="px-4 py-2.5 rounded-full text-xs sm:text-sm font-medium text-ws-on-surface-variant hover:bg-ws-surface-container dark:hover:bg-neutral-800 cursor-pointer"
            >
              Anuluj
            </button>
            <button
              type="button"
              disabled={isCompletingDelegation}
              onClick={() => {
                setShowCompleteDelegationConfirm(false);
                void handleConfirmCompleteDelegation();
              }}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-ws-on-surface dark:bg-white text-white dark:text-neutral-900 text-xs sm:text-sm font-semibold active:scale-95 transition-transform cursor-pointer disabled:opacity-60"
            >
              <Check className="w-4 h-4 stroke-[2]" />
              <span>Tak, wykonano</span>
            </button>
          </div>
        </div>
      </div>
    );
  };

  if (isMobileMinimalVoiceView) {
    const voiceSubnotes = (note.subnotes || []).filter(
      (s) => (s.content && s.content.trim().length > 0) || Boolean(s.sketch_url)
    );
    const hasMobileEvents = activeEvents.length > 0;
    const suggestedAssignees = (note.suggested_assignees || []).filter(
      (p) => typeof p === "string" && p.trim().length > 0
    );
    const sentDelegations = note.delegations || [];
    const hasMobileDelegations = suggestedAssignees.length > 0 || sentDelegations.length > 0;

    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-[#F7F9FC] dark:bg-[#13151A] text-ws-on-surface dark:text-neutral-100 font-body antialiased overflow-hidden animate-in fade-in duration-150">
        {/* Minimalistyczny pasek górny: wyłącznie Wróć + Edytuj + ⋯ */}
        <header className="shrink-0 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2.5 bg-ws-surface-lowest/95 dark:bg-[#1B1D22]/95 border-b border-ws-outline-variant/65 dark:border-neutral-800 z-30">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleCloseView}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-ws-surface-low dark:bg-neutral-800 text-sm font-medium text-ws-on-surface dark:text-neutral-100 active:scale-95 transition-transform cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 stroke-[1.75]" />
              <span>Wróć</span>
            </button>

            <div className="flex items-center gap-1.5">
              {isEditing ? (
                <>
                  <button
                    type="button"
                    onClick={cancelEdits}
                    disabled={isSaving}
                    className="px-3.5 py-2 rounded-full text-xs font-medium text-ws-on-surface-variant dark:text-neutral-300 cursor-pointer"
                  >
                    Anuluj
                  </button>
                  <button
                    type="button"
                    onClick={saveEdits}
                    disabled={isSaving}
                    className="inline-flex items-center gap-1 px-4 py-2 rounded-full bg-ws-primary text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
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
                  {!isReceivedDelegation ? (
                    <button
                      type="button"
                      onClick={() => setIsEditing(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-700 text-xs font-medium text-ws-on-surface dark:text-neutral-100 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 stroke-[1.75]" />
                      <span>Edytuj</span>
                    </button>
                  ) : isReceivedDelegationDone ? (
                    <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/35 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/60">
                      <CheckCircle2 className="w-3.5 h-3.5 stroke-[2]" />
                      <span>Wykonano</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60">
                      <Clock className="w-3.5 h-3.5 stroke-[1.75]" />
                      <span>Do zrobienia</span>
                    </span>
                  )}

                  <div className="relative" ref={menuRef}>
                    <button
                      type="button"
                      onClick={() => setIsMenuOpen(!isMenuOpen)}
                      className="w-9 h-9 inline-flex items-center justify-center rounded-full text-ws-on-surface-variant dark:text-neutral-400 hover:bg-ws-surface-container dark:hover:bg-neutral-800 cursor-pointer"
                      aria-label="Więcej opcji"
                    >
                      <MoreVertical className="w-4 h-4 stroke-[1.75]" />
                    </button>

                    {isMenuOpen && (
                      <div className="absolute right-0 top-full mt-2 w-56 bg-ws-surface-lowest dark:bg-[#22252C] rounded-2xl shadow-lg border border-ws-outline-variant dark:border-neutral-700 overflow-hidden z-40 py-1.5">
                        {!isReceivedDelegation && onUpdateTitle && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsMenuOpen(false);
                              setTitleDraft(note.title || "");
                              setIsEditingTitle(true);
                            }}
                            className="w-full text-left px-4 py-2.5 text-sm text-ws-on-surface dark:text-neutral-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800 flex items-center gap-2.5 cursor-pointer"
                          >
                            <Type className="w-4 h-4 text-ws-on-surface-variant stroke-[1.75]" />
                            <span>Zmień tytuł</span>
                          </button>
                        )}
                        {!isReceivedDelegation && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsMenuOpen(false);
                              setActiveHandoffDelegation(null);
                              setHandoffPrefillName("");
                              setIsHandoffOpen(true);
                            }}
                            className="w-full text-left px-4 py-2.5 text-sm text-ws-on-surface dark:text-neutral-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800 flex items-center gap-2.5 cursor-pointer"
                          >
                            <Share2 className="w-4 h-4 text-ws-on-surface-variant stroke-[1.75]" />
                            <span>Przekaż (Delegacja)</span>
                          </button>
                        )}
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
                          className="w-full text-left px-4 py-2.5 text-sm text-ws-on-surface dark:text-neutral-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800 flex items-center gap-2.5 cursor-pointer"
                        >
                          {copiedNote ? (
                            <Check className="w-4 h-4 text-ws-primary stroke-[1.75]" />
                          ) : (
                            <Copy className="w-4 h-4 text-ws-on-surface-variant stroke-[1.75]" />
                          )}
                          <span>{copiedNote ? "Skopiowano!" : "Kopiuj treść"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIsMenuOpen(false);
                            setForceFullMobileView(true);
                          }}
                          className="w-full text-left px-4 py-2.5 text-sm text-ws-on-surface dark:text-neutral-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800 flex items-center gap-2.5 cursor-pointer"
                        >
                          <Eye className="w-4 h-4 text-ws-on-surface-variant stroke-[1.75]" />
                          <span>Pokaż pełny widok</span>
                        </button>
                        {!isReceivedDelegation && (
                          <>
                            <div className="my-1 border-t border-ws-outline-variant/60 dark:border-neutral-800" />
                            <button
                              type="button"
                              onClick={() => {
                                setIsMenuOpen(false);
                                onClose();
                                onDelete?.(note.id);
                              }}
                              className="w-full text-left px-4 py-2.5 text-sm text-ws-error dark:text-rose-400 hover:bg-ws-error-container/60 dark:hover:bg-rose-950/30 flex items-center gap-2.5 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4 stroke-[1.75]" />
                              <span>Usuń notatkę</span>
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Adaptacyjna treść notatki: najpierw prosty widok, a jeśli lejek AI wykrył terminy lub delegacje -> rozbudowuje się automatycznie */}
        <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-5">
          <div className="max-w-xl mx-auto space-y-4">
            <div className="rounded-3xl bg-ws-surface-lowest dark:bg-[#1B1D22] border border-ws-outline-variant/60 dark:border-neutral-800 px-5 py-6 space-y-5">
              {/* Tytuł wybrany przez AI (edycja po dotknięciu) */}
              {isEditingTitle ? (
                <div className="flex items-center gap-2">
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
                    placeholder="Tytuł notatki..."
                    className="flex-1 font-headline text-2xl font-semibold text-ws-on-surface dark:text-neutral-50 bg-ws-surface-low dark:bg-neutral-900 border border-ws-primary rounded-2xl px-3.5 py-1.5 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={commitTitleEdit}
                    className="p-2.5 rounded-full bg-ws-primary text-white cursor-pointer shrink-0"
                    aria-label="Zapisz tytuł"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {isReceivedDelegation && (receivedDelegation?.sender_name || receivedDelegation?.sender_email) && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${noteBadge.cls}`}>
                        {noteBadge.isAi && <Sparkles className="w-3 h-3" />}
                        <span>{noteBadge.label}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-0.5 rounded-full border border-ws-outline-variant/80 dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900 text-ws-on-surface-variant dark:text-neutral-300">
                        <Share2 className="w-3 h-3 stroke-[1.75]" />
                        <span>Od: {receivedDelegation.sender_name || receivedDelegation.sender_email}</span>
                      </span>
                    </div>
                  )}
                  <h1
                    onClick={() => {
                      if (!isReceivedDelegation && onUpdateTitle) {
                        setTitleDraft(note.title || "");
                        setIsEditingTitle(true);
                      }
                    }}
                    className="font-headline text-2xl leading-snug font-semibold tracking-[-0.2px] text-ws-on-surface dark:text-neutral-50"
                  >
                    {stripDecorativeEmojis(note.title || "") || noteBadge.label}
                  </h1>
                </div>
              )}

              {/* Status przetwarzania AI tuż po nagraniu */}
              {note.processing_status === "pending" && (
                <div className="py-6 flex flex-col items-center justify-center gap-3 text-center">
                  <Loader2 className="w-6 h-6 animate-spin text-ws-primary stroke-[1.75]" />
                  <p className="text-sm text-ws-on-surface-variant dark:text-neutral-400">
                    AI dobiera tytuł i analizuje treść notatki...
                  </p>
                </div>
              )}

              {(note.processing_status === "error_transcription" ||
                note.processing_status === "error_ai") && (
                <div className="px-4 py-3 rounded-2xl bg-ws-warning-container dark:bg-amber-950/30 border border-ws-warning/25 text-xs text-ws-on-warning-container dark:text-amber-200 flex items-center justify-between gap-2">
                  <span>Błąd analizy AI. Nagranie jest bezpieczne.</span>
                  {onReanalyze && (
                    <button
                      type="button"
                      onClick={() => onReanalyze(note.id)}
                      className="px-3 py-1.5 rounded-full bg-ws-on-surface text-white text-xs font-medium shrink-0 cursor-pointer"
                    >
                      Ponów
                    </button>
                  )}
                </div>
              )}

              {/* Komunikat cofnięcia po dograniu dalszego ciągu */}
              {lastSupplementRevision && (
                <div className="px-3.5 py-2 rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/60 flex items-center justify-between gap-2 text-xs text-emerald-900 dark:text-emerald-200">
                  <span>Dopisano ciąg dalszy</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isRestoringRevision}
                      onClick={async () => {
                        setIsRestoringRevision(true);
                        try {
                          const restored = await restoreNoteRevision(
                            note.id,
                            lastSupplementRevision.revisionId
                          );
                          setEditContent(restored.content);
                          if (onNoteUpdated) {
                            onNoteUpdated(restored);
                          } else {
                            await handleNoteContentChange(note.id, restored.content);
                          }
                          setLastSupplementRevision(null);
                        } catch {
                          // ignore
                        } finally {
                          setIsRestoringRevision(false);
                        }
                      }}
                      className="px-2.5 py-1 rounded-full bg-white dark:bg-neutral-900 border border-emerald-300 dark:border-emerald-800 text-xs font-medium cursor-pointer"
                    >
                      Cofnij
                    </button>
                    <button
                      type="button"
                      onClick={() => setLastSupplementRevision(null)}
                      className="p-1 text-emerald-700 cursor-pointer"
                      aria-label="Zamknij"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Główna treść: krótki tekst lub lista wypunktowana / checkboxy */}
              {note.processing_status !== "pending" && (
                <>
                  {isEditing ? (
                    <Suspense
                      fallback={
                        <div className="py-10 flex items-center justify-center text-sm text-ws-on-surface-variant">
                          <Loader2 className="w-4 h-4 animate-spin mr-2" />
                          Ładowanie edytora...
                        </div>
                      }
                    >
                      <RichMarkdownEditor
                        value={editContent}
                        onChange={setEditContent}
                        placeholder="Treść notatki..."
                      />
                    </Suspense>
                  ) : note.content ? (
                    <MarkdownRenderer
                      variant="document"
                      content={note.content}
                      delegations={note.delegations}
                      onChange={(newContent) => handleNoteContentChange(note.id, newContent)}
                      onImageClick={openLightboxBySrc}
                    />
                  ) : (
                    <p className="text-sm text-ws-on-surface-variant">Pusta notatka.</p>
                  )}

                  {/* Dograne dalsze ciągi (czysto i bez zbędnych ramek) */}
                  {!isEditing && voiceSubnotes.length > 0 && (
                    <div className="pt-4 border-t border-ws-outline-variant/55 dark:border-neutral-800 space-y-4">
                      {voiceSubnotes.map((sub) => (
                        <div key={sub.id} className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-ws-on-surface-variant dark:text-neutral-400">
                              {stripDecorativeEmojis(sub.title || "Ciąg dalszy")}
                            </span>
                            {!isReceivedDelegation && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const res = await deleteNoteSubnote(note.id, sub.id);
                                  onNoteUpdated?.(res.note);
                                }}
                                className="p-1.5 rounded-full text-ws-on-surface-variant/70 hover:text-rose-600 cursor-pointer"
                                aria-label="Usuń dopisek"
                                title="Usuń dopisek"
                              >
                                <Trash2 className="w-3.5 h-3.5 stroke-[1.75]" />
                              </button>
                            )}
                          </div>
                          {sub.content && (
                            <MarkdownRenderer
                              variant="document"
                              content={sub.content}
                              delegations={note.delegations}
                              onChange={
                                isReceivedDelegation
                                  ? () => Promise.resolve()
                                  : async (newMd) => {
                                      const updated = await updateNoteSubnote(note.id, sub.id, {
                                        content: newMd,
                                      });
                                      onNoteUpdated?.(updated);
                                    }
                              }
                              onImageClick={openLightboxBySrc}
                            />
                          )}
                          {sub.sketch_url && (
                            <img
                              src={sub.sketch_url}
                              alt={sub.title || "Szkic"}
                              onClick={() => openLightboxBySrc(sub.sketch_url!, sub.title || "Szkic")}
                              className="max-w-full max-h-[280px] rounded-2xl border border-ws-outline-variant/70 bg-white object-contain"
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* ROZBUDOWA ADAPTACYJNA #1: Wykryte terminy — zapis do kalendarza + powiadomienie */}
            {!isEditing && note.processing_status !== "pending" && hasMobileEvents && (
              <section className="rounded-3xl bg-ws-surface-lowest dark:bg-[#1B1D22] border border-ws-outline-variant/65 dark:border-neutral-800 px-5 py-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ws-on-surface-variant dark:text-neutral-400">
                  <CalendarDays className="w-4 h-4 stroke-[1.75]" />
                  <span>Wykryte terminy ({activeEvents.length})</span>
                </div>

                <div className="divide-y divide-ws-outline-variant/45 dark:divide-neutral-800">
                  {(note.events || []).map((event, idx) => {
                    if (dismissedEvents.includes(idx)) return null;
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
                      <div key={idx} className="py-3 first:pt-1 last:pb-0 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-ws-on-surface dark:text-neutral-100">
                              {stripDecorativeEmojis(event.title || "Termin")}
                            </div>
                            {displayTime && (
                              <div className="text-xs font-medium text-ws-primary dark:text-blue-300 mt-0.5">
                                {displayTime}
                              </div>
                            )}
                            {event.description && (
                              <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 mt-1">
                                {stripDecorativeEmojis(event.description)}
                              </p>
                            )}
                          </div>
                          {!isReceivedDelegation && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteNoteEvent(idx)}
                              className="p-1.5 rounded-full text-ws-on-surface-variant/70 hover:text-ws-on-surface cursor-pointer shrink-0"
                              aria-label="Usuń termin"
                              title="Usuń termin"
                            >
                              <X className="w-3.5 h-3.5 stroke-[1.75]" />
                            </button>
                          )}
                        </div>

                        <div className="flex items-center">
                          <EventCalendarReminderButton
                            event={event}
                            onSaveEvent={
                              isReceivedDelegation
                                ? undefined
                                : (updated) => handleSaveNoteEvent(idx, updated)
                            }
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* ROZBUDOWA ADAPTACYJNA #2: Wykryte lub wysłane delegacje dla innych osób */}
            {!isReceivedDelegation && !isEditing && note.processing_status !== "pending" && hasMobileDelegations && (
              <section className="rounded-3xl bg-ws-surface-lowest dark:bg-[#1B1D22] border border-ws-outline-variant/65 dark:border-neutral-800 px-5 py-4 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ws-on-surface-variant dark:text-neutral-400">
                    <Share2 className="w-4 h-4 stroke-[1.75]" />
                    <span>Delegacje</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveHandoffDelegation(null);
                      setHandoffPrefillName("");
                      setIsHandoffOpen(true);
                    }}
                    className="text-xs font-medium text-ws-primary dark:text-blue-300 cursor-pointer"
                  >
                    + Inna osoba
                  </button>
                </div>

                {suggestedAssignees.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs text-ws-on-surface-variant dark:text-neutral-400">
                      AI wykryło osoby do przekazania zadania — dotknij, aby wysłać delegację:
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {suggestedAssignees.map((person) => (
                        <button
                          key={person}
                          type="button"
                          onClick={() => {
                            setActiveHandoffDelegation(null);
                            setHandoffPrefillName(person);
                            setIsHandoffOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-ws-primary-container/75 dark:bg-[#005BBF]/25 text-ws-on-primary-container dark:text-blue-200 text-xs font-semibold active:scale-95 transition-transform cursor-pointer"
                        >
                          <Share2 className="w-3.5 h-3.5 stroke-[1.75]" />
                          <span>Przekaż → {person}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {sentDelegations.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-ws-outline-variant/45 dark:border-neutral-800">
                    <div className="text-[11px] font-medium text-ws-on-surface-variant dark:text-neutral-400">
                      Utworzone delegacje ({sentDelegations.length}) — dotknij, aby udostępnić link:
                    </div>
                    <div className="space-y-1.5">
                      {sentDelegations.map((del) => (
                        <div
                          key={del.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-ws-surface-low dark:bg-neutral-900 text-xs"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setActiveHandoffDelegation(del);
                              setHandoffPrefillName(del.delegated_to_name || "");
                              setIsHandoffOpen(true);
                            }}
                            className="flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <div className="font-semibold text-ws-on-surface dark:text-neutral-100 truncate">
                              {del.delegated_to_name}
                            </div>
                            <div className="text-[11px] text-ws-primary dark:text-blue-300 truncate">
                              {del.delegated_to_email
                                ? `${del.delegated_to_email} · Udostępnij link`
                                : "Otwórz Magic Link i udostępnij"}
                            </div>
                          </button>
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold shrink-0 ${
                              del.delegation_status === "done"
                                ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-300"
                                : del.delegation_status === "viewed"
                                  ? "bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-900/60 text-blue-700 dark:text-blue-300"
                                  : "bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60 text-amber-800 dark:text-amber-300"
                            }`}
                          >
                            {del.delegation_status === "done" && (
                              <CheckCircle2 className="w-3 h-3 stroke-[2]" />
                            )}
                            <span>
                              {del.delegation_status === "done"
                                ? "Wykonano"
                                : del.delegation_status === "viewed"
                                  ? "Obejrzano"
                                  : "Wysłano"}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await deleteNoteDelegation(note.id, del.id);
                                if (res.note) onNoteUpdated?.(res.note);
                              } catch {
                                // ignore
                              }
                            }}
                            className="p-1.5 rounded-full text-ws-on-surface-variant/70 hover:text-rose-600 cursor-pointer shrink-0"
                            aria-label="Usuń delegację"
                            title="Usuń delegację"
                          >
                            <Trash2 className="w-3.5 h-3.5 stroke-[1.75]" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>
        </main>

        {/* Przycisk na dole: Dograj ciąg dalszy (dla właściciela) LUB Oznacz delegację jako wykonaną (dla odbiorcy) */}
        {!isEditing && isReceivedDelegation ? (
          <div className="shrink-0 px-4 py-3 pb-[max(0.9rem,env(safe-area-inset-bottom))] bg-ws-surface-lowest/95 dark:bg-[#1B1D22]/95 border-t border-ws-outline-variant/65 dark:border-neutral-800 backdrop-blur-md">
            <div className="max-w-xl mx-auto">
              {isReceivedDelegationDone ? (
                <div className="w-full py-3 px-4 rounded-full bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center justify-center gap-2">
                  <CheckCircle2 className="w-4 h-4 stroke-[2]" />
                  <span>Zrealizowano · Twórca notatki widzi zaktualizowany status</span>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={isCompletingDelegation}
                  onClick={() => setShowCompleteDelegationConfirm(true)}
                  className="w-full py-3.5 px-5 rounded-full bg-ws-on-surface dark:bg-white text-white dark:text-neutral-900 text-sm font-semibold active:scale-[0.98] transition-transform disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isCompletingDelegation ? (
                    <Loader2 className="w-4 h-4 animate-spin stroke-[1.75]" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 stroke-[1.75]" />
                  )}
                  <span>Oznacz delegację jako wykonaną</span>
                </button>
              )}
            </div>
          </div>
        ) : !isEditing ? (
          <MobileVoiceContinueBar
            noteId={note.id}
            disabled={note.processing_status === "pending"}
            onApplied={(updatedNote, revisionId) => {
              setEditContent(updatedNote.content);
              setLastSupplementRevision({
                revisionId,
                message: "Dopisano ciąg dalszy",
              });
              if (onNoteUpdated) {
                onNoteUpdated(updatedNote);
              } else {
                handleNoteContentChange(updatedNote.id, updatedNote.content);
              }
            }}
          />
        ) : null}

        {renderCompleteDelegationConfirmModal()}

        {/* Modal przekazywania delegacji (Handoff) dostępny bezpośrednio w mobilnym widoku */}
        <HandoffModal
          isOpen={isHandoffOpen}
          onClose={() => {
            setIsHandoffOpen(false);
            setHandoffPrefillName("");
            setActiveHandoffDelegation(null);
          }}
          noteId={note.id}
          noteTitle={note.title || ""}
          prefilledName={handoffPrefillName}
          existingDelegation={activeHandoffDelegation}
          onSuccess={async () => {
            onHandoffSuccess?.();
            try {
              const fresh = await fetchNoteById(note.id);
              onNoteUpdated?.(fresh);
            } catch {
              // ignore refresh error
            }
          }}
        />
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-ws-surface dark:bg-[#13151A] text-ws-on-surface dark:text-neutral-100 font-body antialiased overflow-hidden animate-in fade-in duration-150">
      {/* Sticky Hairline-Ruled Google Workspace Top Bar */}
      <header className="shrink-0 px-3 sm:px-6 py-2.5 border-b border-ws-outline-variant/70 dark:border-neutral-800 bg-ws-surface-lowest dark:bg-[#1B1D22] z-30">
        <div className="max-w-[1600px] mx-auto w-full flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-3">
          {/* Left: Back pill + inline breadcrumb */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={handleCloseView}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-ws-surface-low dark:bg-neutral-800 text-sm font-medium text-ws-on-surface dark:text-neutral-100 hover:bg-ws-surface-container dark:hover:bg-neutral-700 transition-colors cursor-pointer shrink-0"
              title="Wróć (Esc)"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Wróć</span>
            </button>

            <span className="hidden sm:inline text-ws-outline-variant dark:text-neutral-700 shrink-0">/</span>

            <span className="hidden sm:inline text-[15px] font-semibold text-ws-on-surface dark:text-neutral-100 truncate max-w-[260px] md:max-w-[460px]">
              {stripDecorativeEmojis(note.title || "") || noteBadge.label}
            </span>
          </div>

          {/* Right: Pill actions & circular icon buttons */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {isReceivedDelegation ? (
              <>
                {isReceivedDelegationDone ? (
                  <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-300 text-xs sm:text-sm font-semibold">
                    <CheckCircle2 className="w-4 h-4 stroke-[2]" />
                    <span>Zrealizowano</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={isCompletingDelegation}
                    onClick={() => setShowCompleteDelegationConfirm(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-ws-on-surface dark:bg-white text-white dark:text-neutral-900 text-xs sm:text-sm font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60"
                  >
                    {isCompletingDelegation ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin stroke-[1.75]" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 stroke-[1.75]" />
                    )}
                    <span>Oznacz jako zrealizowane</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(
                      `${note.title ? `# ${note.title}\n\n` : ""}${note.content}`
                    );
                    setCopiedNote(true);
                    setTimeout(() => setCopiedNote(false), 2000);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-xs sm:text-sm font-medium text-ws-on-surface dark:text-neutral-100 hover:bg-ws-surface-low dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                  title="Kopiuj treść notatki"
                >
                  {copiedNote ? (
                    <Check className="w-3.5 h-3.5 text-ws-primary" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">{copiedNote ? "Skopiowano!" : "Kopiuj"}</span>
                </button>
              </>
            ) : (
              <>
            {isEditing ? (
              <>
                <button
                  type="button"
                  onClick={cancelEdits}
                  disabled={isSaving}
                  className="px-4 py-2 rounded-full text-xs sm:text-sm font-medium text-ws-on-surface-variant dark:text-neutral-300 hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                >
                  Anuluj
                </button>
                <button
                  type="button"
                  onClick={saveEdits}
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer disabled:opacity-60"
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
                  onClick={() => {
                    setActiveTab("document");
                    setShowVoiceSupplement(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-xs sm:text-sm font-medium text-ws-on-surface dark:text-neutral-100 hover:bg-ws-surface-low dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                  title="Dodaj subnotatkę głosową z analizą AI (możesz też szkicować w trakcie mówienia)"
                >
                  <Mic className="w-3.5 h-3.5 stroke-[1.75]" />
                  <span className="hidden md:inline">Uzupełnij głosowo</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("document");
                    setShowSketchModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-xs sm:text-sm font-medium text-ws-on-surface dark:text-neutral-100 hover:bg-ws-surface-low dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                  title="Naszkicuj rysunek / schemat i dopisz do notatki"
                >
                  <PenTool className="w-3.5 h-3.5 stroke-[1.75]" />
                  <span className="hidden lg:inline">Szkic</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("document");
                    setIsEditing(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-xs sm:text-sm font-medium text-ws-on-surface dark:text-neutral-100 hover:bg-ws-surface-low dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                  title="Edytuj treść"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Edytuj</span>
                </button>
              </>
            )}

            {/* Pobierz paczkę .ZIP (pełna lub lekka) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setIsExportMenuOpen((v) => !v)}
                disabled={isExportingZip}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-xs sm:text-sm font-medium text-ws-on-surface dark:text-neutral-100 hover:bg-ws-surface-low dark:hover:bg-neutral-800 transition-colors cursor-pointer disabled:opacity-60"
                title="Pobierz wszystkie materiały (protokół, zdjęcia, wideo) jako paczkę .ZIP"
              >
                {isExportingZip ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">
                  {isExportingZip ? "Pakowanie..." : "Pobierz .ZIP"}
                </span>
              </button>

              {isExportMenuOpen && (
                <div className="absolute right-0 top-full mt-2 w-64 rounded-2xl bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 shadow-xl py-1.5 z-50">
                  <button
                    type="button"
                    onClick={() => void handleDownloadZip(true)}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-ws-surface-low dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-ws-on-surface dark:text-neutral-100">
                      Pełna paczka (.ZIP)
                    </div>
                    <div className="text-[11px] text-ws-on-surface-variant dark:text-neutral-400">
                      Protokoły PDF (ze zdjęciami), transkrypcja, zdjęcia + wideo/audio
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadZip(false)}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-ws-surface-low dark:hover:bg-neutral-800 transition-colors cursor-pointer border-t border-ws-outline-variant/40 dark:border-neutral-800"
                  >
                    <div className="text-xs font-semibold text-ws-on-surface dark:text-neutral-100">
                      Lekka paczka do maila (.ZIP)
                    </div>
                    <div className="text-[11px] text-ws-on-surface-variant dark:text-neutral-400">
                      Protokoły PDF (ze zdjęciami), zdjęcia i transkrypcja (bez wideo)
                    </div>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowAiChat(true)}
              className="inline-flex items-center gap-1.5 px-3.5 sm:px-5 py-2 rounded-full bg-ws-primary-container dark:bg-[#005BBF]/25 hover:bg-ws-surface-high dark:hover:bg-[#005BBF]/35 text-ws-on-primary-container dark:text-blue-200 text-xs sm:text-sm font-medium transition-colors cursor-pointer"
              title="Zapytaj AI o tę notatkę"
            >
              <Sparkles className="w-4 h-4" />
              <span className="hidden sm:inline">Zapytaj AI</span>
            </button>

            <button
              type="button"
              onClick={() => onTogglePin?.(note.id, !!note.is_pinned)}
              className={`w-9 h-9 inline-flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                note.is_pinned
                  ? "text-ws-primary bg-ws-primary-container dark:bg-[#005BBF]/25 dark:text-blue-300"
                  : "text-ws-on-surface-variant dark:text-neutral-400 hover:text-ws-on-surface dark:hover:text-white hover:bg-ws-surface-container dark:hover:bg-neutral-800"
              }`}
              title={note.is_pinned ? "Odpnij" : "Przypnij"}
            >
              <Pin className={`w-4 h-4 ${note.is_pinned ? "fill-current" : ""}`} />
            </button>

            <button
              type="button"
              onClick={() => setIsHandoffOpen(true)}
              className="w-9 h-9 inline-flex items-center justify-center rounded-full text-ws-on-surface-variant dark:text-neutral-400 hover:text-ws-on-surface dark:hover:text-white hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              title="Przekaż (Handoff)"
            >
              <Share2 className="w-4 h-4" />
            </button>

            {/* Overflow menu */}
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setIsMenuOpen(!isMenuOpen)}
                className="w-9 h-9 inline-flex items-center justify-center rounded-full text-ws-on-surface-variant dark:text-neutral-400 hover:text-ws-on-surface dark:hover:text-white hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                title="Więcej"
              >
                <MoreVertical className="w-4 h-4" />
              </button>

              {isMenuOpen && (
                <div className="absolute right-0 top-full mt-2 w-56 bg-ws-surface-lowest dark:bg-[#22252C] rounded-2xl shadow-lg border border-ws-outline-variant dark:border-neutral-700 overflow-hidden z-40 py-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setIsMenuOpen(false);
                      setTitleDraft(note.title || "");
                      setIsEditingTitle(true);
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-ws-on-surface dark:text-neutral-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <Type className="w-4 h-4 text-ws-on-surface-variant" />
                    <span>Zmień tytuł</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIsMenuOpen(false);
                      const currentLabel = noteBadge.label;
                      const newLabel = window.prompt("Podaj nową etykietę:", currentLabel);
                      if (newLabel !== null && newLabel.trim() !== "") {
                        onUpdateLabel?.(note.id, newLabel.trim());
                      }
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-ws-on-surface dark:text-neutral-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <Tag className="w-4 h-4 text-ws-on-surface-variant" />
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
                    className="w-full text-left px-4 py-2 text-sm text-ws-on-surface dark:text-neutral-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    {copiedNote ? (
                      <Check className="w-4 h-4 text-ws-primary" />
                    ) : (
                      <Copy className="w-4 h-4 text-ws-on-surface-variant" />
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
                      className="w-full text-left px-4 py-2 text-sm text-ws-on-surface dark:text-neutral-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                    >
                      <RotateCw className="w-4 h-4 text-ws-on-surface-variant" />
                      <span>Ponów analizę AI</span>
                    </button>
                  )}

                  <div className="my-1 border-t border-ws-outline-variant/60 dark:border-neutral-800" />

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
                    className="w-full text-left px-4 py-2 text-sm text-ws-error dark:text-rose-400 hover:bg-ws-error-container/60 dark:hover:bg-rose-950/30 flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Usuń notatkę</span>
                  </button>
                </div>
              )}
            </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Airy 3-Pane Google Workspace Layout */}
      <div className="flex-1 flex min-h-0 overflow-hidden w-full max-w-[1600px] mx-auto p-2.5 sm:p-4 lg:p-6 gap-4 lg:gap-6">
        {/* LEFT PANE: Załączniki (+ Dane protokołu tylko dla przeglądów) + Pośrednictwo Nieruchomości na dole */}
        {!isReceivedDelegation && (
        <aside className="hidden lg:flex flex-col w-[300px] xl:w-[310px] shrink-0 rounded-[24px] border border-ws-outline-variant/65 dark:border-neutral-800 bg-ws-surface-lowest dark:bg-[#1B1D22] overflow-hidden">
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
            isInspectionMode={isInspectionNoteMode}
            onReanalyzeWithSources={onReanalyze ? () => onReanalyze(note.id) : undefined}
            isReanalyzing={note.processing_status === "pending"}
            footerSlot={
              <section className="p-4 rounded-2xl bg-ws-surface-low dark:bg-neutral-900/60 border border-ws-outline-variant/70 dark:border-neutral-800 space-y-2.5">
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-slate-700 dark:text-slate-300 shrink-0" />
                  <span className="text-xs font-semibold text-ws-on-surface dark:text-neutral-100">
                    {isSyncedToAgentOS
                      ? "Połączono z AgentOS"
                      : isRealEstate
                        ? "Nieruchomość — gotowa do eksportu"
                        : "Pośrednictwo Nieruchomości"}
                  </span>
                </div>
                <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 leading-relaxed">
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
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-slate-900 dark:bg-white hover:opacity-90 text-white dark:text-slate-900 text-xs font-medium transition-opacity"
                  >
                    <span>Kontynuuj w AgentOS</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsAgentOSModalOpen(true)}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 hover:border-slate-900 dark:hover:border-white text-ws-on-surface dark:text-neutral-200 text-xs font-medium transition-colors cursor-pointer"
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>{isRealEstate ? "Zatwierdź i wyślij" : "Wyślij do AgentOS"}</span>
                  </button>
                )}
              </section>
            }
          />
        </aside>
        )}

        {/* CENTER PANE: Modular White Reading & Editing Sheet */}
        <main
          ref={centerScrollRef}
          className="flex-1 min-w-0 overflow-y-auto overscroll-contain rounded-[24px] border border-ws-outline-variant/65 dark:border-neutral-800 bg-ws-surface-lowest dark:bg-[#1B1D22]"
        >
          <div className="w-full max-w-4xl mx-auto px-5 sm:px-8 lg:px-10 py-6 sm:py-8 pb-24">
            {/* Processing / Error Notices */}
            {note.processing_status === "pending" && (
              <div className="mb-5 px-4 py-3 rounded-2xl bg-ws-primary-container/70 dark:bg-[#005BBF]/15 border border-ws-primary/20 flex items-center gap-2.5 text-sm text-ws-on-primary-container dark:text-blue-200">
                <Loader2 className="w-4 h-4 animate-spin shrink-0 text-ws-primary" />
                <span>Transkrypcja i synteza AI są w trakcie przetwarzania w tle...</span>
              </div>
            )}

            {(note.processing_status === "error_transcription" ||
              note.processing_status === "error_ai" ||
              (note.title || "").includes("(Offline)") ||
              (note.content || "").includes("chwilowo niedostępne z powodu błędu")) && (
              <div className="mb-5 px-4 py-3 rounded-2xl bg-ws-warning-container dark:bg-amber-950/30 border border-ws-warning/25 dark:border-amber-800/60 flex flex-wrap items-center justify-between gap-3 text-sm text-ws-on-warning-container dark:text-amber-200">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-ws-warning shrink-0" />
                  <span>
                    Wystąpił błąd podczas analizy AI. Oryginalny materiał jest bezpieczny.
                  </span>
                </div>
                {onReanalyze && (
                  <button
                    type="button"
                    onClick={() => onReanalyze(note.id)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium bg-ws-on-surface dark:bg-white text-white dark:text-neutral-900 px-3.5 py-1.5 rounded-full hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>Ponów analizę AI</span>
                  </button>
                )}
              </div>
            )}

            {/* Document Metadata & Pills */}
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 text-xs text-ws-on-surface-variant dark:text-neutral-400 mb-3">
              {!isReceivedDelegation && onReanalyze && note.processing_status !== "pending" && (
                <button
                  type="button"
                  onClick={() => onReanalyze(note.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors cursor-pointer"
                  title="Ponów analizę AI (uwzględnia nagranie, treść i wszystkie dodane załączniki)"
                >
                  <RotateCw className="w-3 h-3" />
                  <span>Ponów analizę AI</span>
                </button>
              )}
              {isReceivedDelegation ? (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium ${noteBadge.cls}`}
                >
                  {noteBadge.isAi && <Sparkles className="w-3 h-3" />}
                  <span>{noteBadge.label}</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const currentLabel = noteBadge.label;
                    const newLabel = window.prompt("Podaj nową etykietę:", currentLabel);
                    if (newLabel !== null && newLabel.trim() !== "") {
                      onUpdateLabel?.(note.id, newLabel.trim());
                    }
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium hover:opacity-90 transition-opacity cursor-pointer ${noteBadge.cls}`}
                  title="Kliknij, aby zmienić etykietę"
                >
                  {noteBadge.isAi && <Sparkles className="w-3 h-3" />}
                  <span>{noteBadge.label}</span>
                </button>
              )}

              {isReceivedDelegation && (receivedDelegation?.sender_name || receivedDelegation?.sender_email) && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-ws-outline-variant/80 dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900 text-ws-on-surface-variant dark:text-neutral-300 font-medium">
                  <Share2 className="w-3 h-3 stroke-[1.75]" />
                  <span>Od: {receivedDelegation.sender_name || receivedDelegation.sender_email}</span>
                </span>
              )}

              <span className="tabular-nums">{formatNoteDate(note.created_at)}</span>

              {note.content.length > 400 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">~{readingTimeMin} min czytania</span>
                </>
              )}

              {checklistStats.total > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-ws-on-surface dark:text-neutral-200 tabular-nums">
                    Zadania {checklistStats.done}/{checklistStats.total}
                  </span>
                </>
              )}

              {/* Inline Project Selector Pill */}
              {!isReceivedDelegation && projects.length > 0 && (
                <div className="relative inline-block" ref={projectMenuRef}>
                  <button
                    type="button"
                    onClick={() => setIsProjectDropdownOpen(!isProjectDropdownOpen)}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-ws-surface-low dark:bg-neutral-800 border border-ws-outline-variant dark:border-neutral-700 hover:bg-ws-surface-container dark:hover:bg-neutral-700 text-ws-on-surface dark:text-neutral-200 font-medium transition-colors cursor-pointer"
                  >
                    <FolderKanban className="w-3.5 h-3.5 text-ws-on-surface-variant" />
                    <span>
                      {assignedProjects.length === 0
                        ? "Projekt"
                        : assignedProjects.length === 1
                          ? assignedProjects[0].name
                          : `${assignedProjects.length} projekty`}
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 opacity-60" />
                  </button>

                  {isProjectDropdownOpen && (
                    <div className="absolute left-0 mt-1.5 w-56 bg-ws-surface-lowest dark:bg-[#22252C] rounded-2xl shadow-lg border border-ws-outline-variant dark:border-neutral-700 p-1.5 z-30 space-y-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateProjects?.(note.id, []);
                          onUpdateProject?.(note.id, null);
                          setIsProjectDropdownOpen(false);
                        }}
                        className={`w-full text-left px-3 py-1.5 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer ${
                          currentProjectIds.length === 0
                            ? "bg-ws-surface-container dark:bg-neutral-800 font-semibold text-ws-on-surface dark:text-white"
                            : "hover:bg-ws-surface-low dark:hover:bg-neutral-800/60 text-ws-on-surface-variant dark:text-neutral-400"
                        }`}
                      >
                        <span>Brak projektów</span>
                        {currentProjectIds.length === 0 && (
                          <Check className="w-3.5 h-3.5 text-ws-primary" />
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
                            className={`w-full text-left px-3 py-1.5 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer ${
                              isSelected
                                ? "bg-ws-primary-container dark:bg-[#005BBF]/25 text-ws-on-primary-container dark:text-blue-200 font-semibold"
                                : "hover:bg-ws-surface-low dark:hover:bg-neutral-800/60 text-ws-on-surface dark:text-neutral-300"
                            }`}
                          >
                            <div className="flex items-center gap-2 truncate">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: p.color || "#005BBF" }}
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
                  className="flex-1 font-headline text-2xl sm:text-[28px] font-semibold text-ws-on-surface dark:text-neutral-50 bg-ws-surface-low dark:bg-neutral-900 border border-ws-primary rounded-2xl px-3.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-ws-primary/20"
                />
                <button
                  type="button"
                  onClick={commitTitleEdit}
                  className="p-2.5 rounded-full bg-ws-primary text-white hover:bg-[#004A9F] cursor-pointer"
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
                  className="p-2.5 rounded-full bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300 cursor-pointer"
                  title="Anuluj"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="group/title flex items-start gap-2.5">
                <h1
                  onClick={() => {
                    if (!isReceivedDelegation && onUpdateTitle) {
                      setTitleDraft(note.title || "");
                      setIsEditingTitle(true);
                    }
                  }}
                  className={`font-headline text-2xl sm:text-[28px] sm:leading-[36px] font-semibold tracking-[-0.25px] text-ws-on-surface dark:text-neutral-50 text-balance ${
                    !isReceivedDelegation && onUpdateTitle ? "cursor-text" : ""
                  }`}
                >
                  {stripDecorativeEmojis(note.title || "") || "Bez tytułu"}
                </h1>
                {!isReceivedDelegation && onUpdateTitle && (
                  <button
                    type="button"
                    onClick={() => {
                      setTitleDraft(note.title || "");
                      setIsEditingTitle(true);
                    }}
                    className="mt-1 p-1.5 rounded-full text-ws-outline opacity-0 group-hover/title:opacity-100 hover:bg-ws-surface-container dark:hover:bg-neutral-800 hover:text-ws-on-surface dark:hover:text-neutral-200 transition-all cursor-pointer shrink-0"
                    title="Edytuj tytuł"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {/* Segmented Pill Tab Bar (Google Workspace Style) */}
            <div className="mt-5 mb-7">
              <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-full bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/70 dark:border-neutral-800 max-w-full">
                <button
                  type="button"
                  onClick={() => setActiveTab("document")}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    activeTab === "document"
                      ? "bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-on-primary-container dark:text-blue-200"
                      : "text-ws-on-surface-variant dark:text-neutral-400 hover:bg-ws-surface-container dark:hover:bg-neutral-800"
                  }`}
                >
                  <FileText className="w-4 h-4" />
                  <span>Notatka</span>
                </button>

                {!isReceivedDelegation && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditing(false);
                      setActiveTab("generated");
                    }}
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      activeTab === "generated"
                        ? "bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-on-primary-container dark:text-blue-200"
                        : "text-ws-on-surface-variant dark:text-neutral-400 hover:bg-ws-surface-container dark:hover:bg-neutral-800"
                    }`}
                  >
                    {isGeneratingDoc ? (
                      <Loader2 className="w-4 h-4 animate-spin text-ws-primary" />
                    ) : (
                      <FileCheck2 className="w-4 h-4" />
                    )}
                    <span>Dokumenty AI</span>
                    {generatedDocs.length > 0 && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-ws-surface-lowest/90 dark:bg-neutral-800 text-ws-primary dark:text-blue-300 font-semibold tabular-nums">
                        {generatedDocs.length}
                      </span>
                    )}
                  </button>
                )}

                {!isReceivedDelegation && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditing(false);
                      setActiveTab("sources");
                    }}
                    className={`lg:hidden inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      activeTab === "sources"
                        ? "bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-on-primary-container dark:text-blue-200"
                        : "text-ws-on-surface-variant dark:text-neutral-400 hover:bg-ws-surface-container dark:hover:bg-neutral-800"
                    }`}
                  >
                    <FolderOpen className="w-4 h-4" />
                    <span>Źródła</span>
                    {totalSourcesCount > 0 && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300 tabular-nums">
                        {totalSourcesCount}
                      </span>
                    )}
                  </button>
                )}

                {hasTranscript && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditing(false);
                      setActiveTab("transcript");
                    }}
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      activeTab === "transcript"
                        ? "bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-on-primary-container dark:text-blue-200"
                        : "text-ws-on-surface-variant dark:text-neutral-400 hover:bg-ws-surface-container dark:hover:bg-neutral-800"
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
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      activeTab === "photos"
                        ? "bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-on-primary-container dark:text-blue-200"
                        : "text-ws-on-surface-variant dark:text-neutral-400 hover:bg-ws-surface-container dark:hover:bg-neutral-800"
                    }`}
                  >
                    <Images className="w-4 h-4" />
                    <span>Zdjęcia</span>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300 tabular-nums">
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
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      activeTab === "events"
                        ? "bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-on-primary-container dark:text-blue-200"
                        : "text-ws-on-surface-variant dark:text-neutral-400 hover:bg-ws-surface-container dark:hover:bg-neutral-800"
                    }`}
                  >
                    <CalendarDays className="w-4 h-4" />
                    <span>Wydarzenia</span>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300 tabular-nums">
                      {activeEvents.length}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* Mobile/Tablet Only Compact Media & AgentOS Strip (since right rail is hidden < lg) */}
            {activeTab === "document" && (
              <div className="lg:hidden space-y-4 mb-6">
                {activeViewerMedia && (
                  <div className="rounded-2xl overflow-hidden border border-ws-outline-variant/80 dark:border-neutral-800 bg-ws-surface-low dark:bg-neutral-900">
                    <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-ws-outline-variant/60 dark:border-neutral-800">
                      <span className="font-wsmono text-xs text-ws-on-surface dark:text-neutral-200 truncate">
                        {activeViewerMedia.title}
                      </span>
                      <button
                        type="button"
                        onClick={handleOpenFloatingMedia}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ws-primary-container text-ws-on-primary-container text-xs font-medium cursor-pointer shrink-0"
                      >
                        <Maximize2 className="w-3 h-3" />
                        <span>Powiększ</span>
                      </button>
                    </div>
                    {activeViewerMedia.type === "video" ? (
                      <video
                        key={activeViewerMedia.url}
                        controls
                        playsInline
                        preload="metadata"
                        className="w-full max-h-[42vh] object-contain bg-black"
                        src={activeViewerMedia.url}
                      />
                    ) : activeViewerMedia.type === "image" ? (
                      <img
                        src={activeViewerMedia.url}
                        alt={activeViewerMedia.title}
                        onClick={handleOpenFloatingMedia}
                        className="w-full max-h-[42vh] object-contain bg-ws-on-surface cursor-zoom-in"
                      />
                    ) : (
                      <div className="p-3 bg-ws-surface-low dark:bg-neutral-900">
                        <audio
                          controls
                          preload="metadata"
                          className="w-full outline-none"
                          src={activeViewerMedia.url}
                        />
                      </div>
                    )}
                  </div>
                )}

                {!isReceivedDelegation && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 rounded-2xl border border-ws-outline-variant/70 dark:border-neutral-800 bg-ws-surface-low dark:bg-neutral-900/50">
                  <div className="flex items-center gap-2 min-w-0">
                    <Building2 className="w-4 h-4 text-ws-primary shrink-0" />
                    <span className="text-xs font-medium text-ws-on-surface dark:text-neutral-200 truncate">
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
                      className="inline-flex items-center gap-1 text-xs font-semibold text-ws-primary hover:underline"
                    >
                      <span>Otwórz w AgentOS</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsAgentOSModalOpen(true)}
                      className="text-xs font-semibold text-ws-primary hover:underline cursor-pointer"
                    >
                      {isRealEstate ? "Zatwierdź i wyślij →" : "Wyślij do AgentOS →"}
                    </button>
                  )}
                </div>
                )}
              </div>
            )}

            {/* TAB 1: DOCUMENT (READ OR EDIT) */}
            {activeTab === "document" && (
              <>
                {isEditing ? (
                  <Suspense
                    fallback={
                      <div className="min-h-[440px] rounded-2xl border border-ws-outline-variant/80 dark:border-neutral-800 bg-ws-surface-low/60 dark:bg-neutral-900/40 flex items-center justify-center">
                        <div className="flex items-center gap-2.5 text-sm text-ws-on-surface-variant dark:text-neutral-400">
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Ładowanie edytora...</span>
                        </div>
                      </div>
                    }
                  >
                    <RichMarkdownEditor
                      value={editContent}
                      onChange={setEditContent}
                      onSaveShortcut={saveEdits}
                      autoFocus
                      placeholder="Zacznij pisać treść notatki..."
                    />
                  </Suspense>
                ) : note.content && note.content.trim().length > 0 ? (
                  <>
                    {lastSupplementRevision && (
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60">
                        <div className="flex items-center gap-2 text-xs text-emerald-900 dark:text-emerald-200">
                          <ShieldCheck className="w-4 h-4 shrink-0 stroke-[1.75]" />
                          <span>{lastSupplementRevision.message}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isRestoringRevision}
                            onClick={async () => {
                              setIsRestoringRevision(true);
                              try {
                                const restored = await restoreNoteRevision(
                                  note.id,
                                  lastSupplementRevision.revisionId
                                );
                                setEditContent(restored.content);
                                if (onNoteUpdated) {
                                  onNoteUpdated(restored);
                                } else {
                                  await handleNoteContentChange(note.id, restored.content);
                                }
                                setLastSupplementRevision(null);
                              } catch (err) {
                                alert(
                                  err instanceof Error
                                    ? err.message
                                    : "Nie udało się przywrócić poprzedniej wersji."
                                );
                              } finally {
                                setIsRestoringRevision(false);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white dark:bg-neutral-900 border border-emerald-300 dark:border-emerald-800 text-xs font-medium text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/60 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {isRestoringRevision ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin stroke-[1.75]" />
                            ) : (
                              <RotateCcw className="w-3.5 h-3.5 stroke-[1.75]" />
                            )}
                            <span>Cofnij zmianę</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setLastSupplementRevision(null)}
                            className="p-1 rounded-full text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/40 cursor-pointer"
                            title="Ukryj powiadomienie"
                          >
                            <X className="w-3.5 h-3.5 stroke-[1.75]" />
                          </button>
                        </div>
                      </div>
                    )}

                    <MarkdownRenderer
                      variant="document"
                      content={note.content}
                      delegations={note.delegations}
                      onChange={(newContent) => handleNoteContentChange(note.id, newContent)}
                      onImageClick={openLightboxBySrc}
                      onMediaLinkClick={openMediaInViewer}
                      activeMediaUrl={activeViewerMedia?.url || null}
                    />

                    {!isReceivedDelegation ? (
                      <SubnotesSection
                        subnotes={note.subnotes || []}
                        onAddVoice={() => setShowVoiceSupplement(true)}
                        onAddSketch={() => setShowSketchModal(true)}
                        onUpdateContent={async (subnoteId, newContent) => {
                          const updated = await updateNoteSubnote(note.id, subnoteId, {
                            content: newContent,
                          });
                          if (onNoteUpdated) {
                            onNoteUpdated(updated);
                          }
                        }}
                        onDeleteSubnote={async (subnoteId) => {
                          const res = await deleteNoteSubnote(note.id, subnoteId);
                          if (onNoteUpdated) {
                            onNoteUpdated(res.note);
                          }
                          if (res.revision_id) {
                            setLastSupplementRevision({
                              revisionId: res.revision_id,
                              message:
                                "Wybrana subnotatka została usunięta (główna notatka pozostała nienaruszona).",
                            });
                          }
                        }}
                        onEditSketchManually={(sub) => {
                          if (!sub.sketch_url) return;
                          setSketchEditTarget({
                            subnoteId: sub.id,
                            url: sub.sketch_url,
                            caption: sub.title || "Szkic",
                            scene: sub.sketch_scene ?? null,
                          });
                          setShowSketchModal(true);
                        }}
                        onImageClick={openLightboxBySrc}
                      />
                    ) : (note.subnotes || []).length > 0 ? (
                      <div className="mt-6 pt-5 border-t border-ws-outline-variant/60 dark:border-neutral-800 space-y-4">
                        {(note.subnotes || []).map((sub) => (
                          <div key={sub.id} className="space-y-2">
                            <div className="text-xs font-semibold text-ws-on-surface-variant dark:text-neutral-400">
                              {stripDecorativeEmojis(sub.title || "Subnotatka")}
                            </div>
                            {sub.content && (
                              <MarkdownRenderer
                                variant="document"
                                content={sub.content}
                                onChange={() => Promise.resolve()}
                                onImageClick={openLightboxBySrc}
                              />
                            )}
                            {sub.sketch_url && (
                              <img
                                src={sub.sketch_url}
                                alt={sub.title || "Szkic"}
                                onClick={() => openLightboxBySrc(sub.sketch_url!, sub.title || "Szkic")}
                                className="max-w-full max-h-[320px] rounded-2xl border border-ws-outline-variant/70 bg-white object-contain cursor-zoom-in"
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsEditing(true)}
                    className="w-full py-16 text-center rounded-2xl border border-dashed border-ws-outline-variant dark:border-neutral-800 bg-ws-surface-low/60 dark:bg-neutral-900/30 text-sm text-ws-on-surface-variant hover:text-ws-on-surface dark:hover:text-neutral-300 hover:border-ws-primary/50 transition-colors cursor-pointer"
                  >
                    Notatka jest pusta — kliknij, aby zacząć pisać...
                  </button>
                )}
              </>
            )}

            {/* TAB 2: FULL-WIDTH TRANSCRIPT VIEW */}
            {activeTab === "transcript" && hasTranscript && (
              <div className="rounded-2xl bg-ws-surface-low dark:bg-neutral-900/50 p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-ws-outline-variant/60 dark:border-neutral-800">
                  <div className="font-headline text-lg font-semibold text-ws-on-surface dark:text-neutral-100">
                    Pełna transkrypcja ({isAudio ? "Audio" : isVideo ? "Wideo" : "Nagranie"})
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
                      className="inline-flex items-center gap-1.5 text-xs font-medium px-3.5 py-1.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-800 border border-ws-outline-variant dark:border-neutral-700 hover:bg-ws-surface-container dark:hover:bg-neutral-700 text-ws-on-surface dark:text-neutral-200 transition-colors cursor-pointer"
                    >
                      {copiedTranscript ? (
                        <Check className="w-3.5 h-3.5 text-ws-primary" />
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
                      className="inline-flex items-center gap-1.5 text-xs font-medium px-3.5 py-1.5 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white transition-colors cursor-pointer"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>Wyślij e-mail</span>
                    </button>
                  </div>
                </div>

                <div className="text-[14.5px] leading-[1.8] text-ws-on-surface dark:text-neutral-300 whitespace-pre-wrap font-body max-w-prose">
                  {note.raw_transcript || note.content}
                </div>
              </div>
            )}

            {/* TAB 3: FULL-WIDTH PHOTO GALLERY GRID */}
            {activeTab === "photos" && extractedImages.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3.5">
                {extractedImages.map((img) => (
                  <button
                    key={img.src}
                    type="button"
                    onClick={() => openLightboxBySrc(img.src, img.alt)}
                    className={`group relative aspect-[4/3] rounded-2xl overflow-hidden border-2 bg-ws-surface-low dark:bg-neutral-900 cursor-pointer text-left transition-all ${
                      activeViewerMedia?.url === img.src
                        ? "border-ws-primary ring-2 ring-ws-primary/25"
                        : "border-ws-outline-variant/80 dark:border-neutral-800 hover:border-ws-primary/60"
                    }`}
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
                onUploadCoverPhoto={handleUploadProtocolCoverPhoto}
                onGenerateFloorPlan={handleGenerateFloorPlan}
                onRenderVisualFloorPlan={handleRenderVisualFloorPlan}
                onSaveFloorPlanPng={handleSaveFloorPlanPng}
                onUploadPhotoAttachment={handleUploadProtocolPhoto}
                notePhotos={extractedImages}
                sourcePhotos={noteSources.filter(
                  (s) =>
                    s.category === "photo" ||
                    (s.mime_type || "").toLowerCase().startsWith("image/") ||
                    /\.(jpg|jpeg|png|webp|heic)$/i.test(s.name)
                )}
                onImportSourcePhotos={handleMoveSourcePhotosToProtocol}
                onImageClick={openLightboxBySrc}
                onMediaLinkClick={openMediaInViewer}
                activeMediaUrl={activeViewerMedia?.url || null}
                isGenerating={isGeneratingDoc}
                isSyncedToAgentOS={isSyncedToAgentOS}
                agentOSPropertyUrl={
                  isSyncedToAgentOS
                    ? resolveAgentOSPropertyUrl(
                        note.agentos_property_id,
                        note.agentos_property_url
                      )
                    : null
                }
                onConvertToSalesOffer={() => setIsAgentOSModalOpen(true)}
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
                  isInspectionMode={isInspectionNoteMode}
                  onReanalyzeWithSources={onReanalyze ? () => onReanalyze(note.id) : undefined}
                  isReanalyzing={note.processing_status === "pending"}
                />
              </div>
            )}

            {/* TAB 4: DETECTED EVENTS */}
            {activeTab === "events" && activeEvents.length > 0 && (
              <div className="divide-y divide-neutral-200/80 dark:divide-neutral-800">
                {note.events!.map((event, idx) => {
                  if (dismissedEvents.includes(idx)) return null;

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
                        <EventCalendarReminderButton
                          event={event}
                          onSaveEvent={
                            isReceivedDelegation
                              ? undefined
                              : (updated) => handleSaveNoteEvent(idx, updated)
                          }
                        />
                        {!isReceivedDelegation && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteNoteEvent(idx)}
                            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                            title="Usuń termin"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </main>

        {/* RIGHT PANE: Nagranie wideo / Przeglądarka mediów & Załączniki zdjęciowe AI (Desktop lg+) */}
        <aside
          ref={rightRailRef}
          className="hidden lg:flex flex-col w-[340px] xl:w-[360px] shrink-0 rounded-[24px] border border-ws-outline-variant/65 dark:border-neutral-800 bg-ws-surface-lowest dark:bg-[#1B1D22] overflow-y-auto p-5 lg:p-6 space-y-5"
        >
          {/* 1. Unified Media Viewer (główne nagranie + wszystkie filmy i zdjęcia z przeglądu) */}
          {activeViewerMedia && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 font-headline text-base font-semibold text-ws-on-surface dark:text-neutral-100 min-w-0">
                  {activeViewerMedia.type === "video" ? (
                    <Video className="w-4 h-4 text-ws-primary shrink-0" />
                  ) : activeViewerMedia.type === "image" ? (
                    <ImageIcon className="w-4 h-4 text-ws-primary shrink-0" />
                  ) : (
                    <Mic className="w-4 h-4 text-ws-primary shrink-0" />
                  )}
                  <span className="truncate">
                    {activeViewerMedia.type === "video"
                      ? "Nagranie wideo"
                      : activeViewerMedia.type === "image"
                        ? "Podgląd zdjęcia"
                        : "Nagranie audio"}
                  </span>
                </span>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={
                      isFloatingMediaOpen ? handleCloseFloatingMedia : handleOpenFloatingMedia
                    }
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                      isFloatingMediaOpen
                        ? "bg-ws-primary text-white hover:bg-[#004A9F]"
                        : "bg-ws-primary-container dark:bg-[#005BBF]/25 text-ws-on-primary-container dark:text-blue-200 hover:bg-ws-surface-high"
                    }`}
                    title={
                      isFloatingMediaOpen
                        ? "Wróć z powiększonego okna do prawego panelu"
                        : "Powiększ w pływającym oknie (tekst protokołu pozostaje widoczny)"
                    }
                  >
                    {isFloatingMediaOpen ? (
                      <Minimize2 className="w-3.5 h-3.5" />
                    ) : (
                      <Maximize2 className="w-3.5 h-3.5" />
                    )}
                    <span>{isFloatingMediaOpen ? "Dokuj" : "Powiększ"}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isDownloadingMedia}
                    onClick={() =>
                      void handleDownloadSingleMedia(
                        activeViewerMedia.url,
                        activeViewerMedia.title
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ws-surface-low dark:bg-neutral-800 border border-ws-outline-variant dark:border-neutral-700 text-xs font-medium text-ws-on-surface-variant dark:text-neutral-300 hover:bg-ws-surface-container dark:hover:bg-neutral-700 transition-colors cursor-pointer disabled:opacity-60"
                    title="Pobierz oryginalny plik na komputer"
                  >
                    {isDownloadingMedia ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>{isDownloadingMedia ? "Pobieram..." : "Pobierz"}</span>
                  </button>
                </div>
              </div>

              {/* Nazwa aktualnie otwartego materiału */}
              <div className="flex items-center justify-between gap-2 text-xs text-ws-on-surface-variant dark:text-neutral-400">
                <span className="font-wsmono truncate" title={activeViewerMedia.title}>
                  {activeViewerMedia.title}
                </span>
                {allViewerMedia.length > 1 && (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => stepViewerMedia(-1)}
                      className="p-1 rounded-full hover:bg-ws-surface-container dark:hover:bg-neutral-800 text-ws-on-surface-variant cursor-pointer"
                      title="Poprzedni materiał"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => stepViewerMedia(1)}
                      className="p-1 rounded-full hover:bg-ws-surface-container dark:hover:bg-neutral-800 text-ws-on-surface-variant cursor-pointer"
                      title="Następny materiał"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* Ekran odtwarzacza / podglądu */}
              {isFloatingMediaOpen ? (
                <div className="rounded-2xl border border-dashed border-ws-primary/40 bg-ws-primary-container/35 dark:bg-[#005BBF]/15 p-4 text-center space-y-2">
                  <p className="text-xs text-ws-on-primary-container dark:text-blue-200 font-medium">
                    Materiał otwarty w powiększonym oknie obok protokołu
                  </p>
                  <button
                    type="button"
                    onClick={handleCloseFloatingMedia}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-xs font-medium text-ws-on-surface dark:text-neutral-200 hover:border-ws-primary cursor-pointer"
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>Wróć do prawego panelu</span>
                  </button>
                </div>
              ) : activeViewerMedia.type === "video" ? (
                <div className="rounded-2xl overflow-hidden bg-ws-on-surface border border-ws-outline-variant/40 dark:border-neutral-800">
                  <video
                    ref={panelVideoRef}
                    key={activeViewerMedia.url}
                    controls
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      if (savedVideoTimeRef.current > 0) {
                        try {
                          v.currentTime = savedVideoTimeRef.current;
                        } catch {
                          // ignore
                        }
                      }
                      if (resumeAutoPlayRef.current) {
                        resumeAutoPlayRef.current = false;
                        v.play().catch(() => {});
                      }
                    }}
                    className="w-full max-h-[260px] object-contain bg-black"
                    src={activeViewerMedia.url}
                  />
                </div>
              ) : activeViewerMedia.type === "image" ? (
                <div className="group relative rounded-2xl overflow-hidden bg-ws-surface-low dark:bg-neutral-950 border border-ws-outline-variant/70 dark:border-neutral-800">
                  <img
                    src={activeViewerMedia.url}
                    alt={activeViewerMedia.title}
                    onClick={handleOpenFloatingMedia}
                    className="w-full max-h-[260px] object-contain bg-ws-on-surface/5 dark:bg-black cursor-zoom-in"
                  />
                  <button
                    type="button"
                    onClick={handleOpenFloatingMedia}
                    className="absolute bottom-2 right-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ws-on-surface/80 hover:bg-ws-primary text-white text-[11px] font-medium transition-colors cursor-pointer"
                  >
                    <Maximize2 className="w-3 h-3" />
                    <span>Powiększ</span>
                  </button>
                </div>
              ) : (
                <div className="rounded-2xl p-3 bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/70 dark:border-neutral-800">
                  <audio
                    controls
                    preload="metadata"
                    className="w-full outline-none"
                    src={activeViewerMedia.url}
                  />
                </div>
              )}

              {/* Szybki przełącznik nagrań wideo (oraz powrót do nagrania po obejrzeniu zdjęcia) */}
              {(noteVideos.length > 1 ||
                (activeViewerMedia.type === "image" &&
                  (noteVideos.length > 0 || (isAudio && resolvedMediaUrl)))) && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {noteVideos.map((vid) => {
                    const isActive = activeViewerMedia.url === vid.url;
                    return (
                      <button
                        key={vid.url}
                        type="button"
                        onClick={() =>
                          openMediaInViewer({
                            type: "video",
                            url: vid.url,
                            title: vid.name,
                          })
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-wsmono transition-colors cursor-pointer max-w-full ${
                          isActive
                            ? "bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-on-primary-container dark:text-blue-200 font-semibold ring-1 ring-ws-primary/30"
                            : "bg-ws-surface-low dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300 border border-ws-outline-variant/70 dark:border-neutral-700 hover:bg-ws-surface-container"
                        }`}
                        title={`Odtwórz ${vid.name} w tym panelu`}
                      >
                        <Play className="w-3 h-3 fill-current shrink-0" />
                        <span className="truncate max-w-[140px]">{vid.name}</span>
                      </button>
                    );
                  })}
                  {!isVideo && isAudio && resolvedMediaUrl && activeViewerMedia.url !== resolvedMediaUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        openMediaInViewer({
                          type: "audio",
                          url: resolvedMediaUrl,
                          title: "Główne nagranie audio",
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-ws-surface-low dark:bg-neutral-800 text-ws-on-surface-variant border border-ws-outline-variant/70 hover:bg-ws-surface-container cursor-pointer"
                    >
                      <Mic className="w-3 h-3" />
                      <span>Wróć do audio</span>
                    </button>
                  )}
                </div>
              )}
            </section>
          )}

          {/* 2. Photo Grid Preview */}
          {extractedImages.length > 0 && (
            <section className="space-y-2.5 pt-1 border-t border-ws-outline-variant/50 dark:border-neutral-800">
              <div className="flex items-center justify-between pt-3">
                <span className="inline-flex items-center gap-2 font-headline text-sm font-semibold text-ws-on-surface dark:text-neutral-100">
                  <Images className="w-4 h-4 text-ws-primary" />
                  <span>Zdjęcia ({extractedImages.length})</span>
                </span>
                {extractedImages.length > 4 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("photos")}
                    className="text-xs font-medium text-ws-primary hover:underline cursor-pointer"
                  >
                    Zobacz wszystkie
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                {extractedImages.slice(0, 4).map((img, idx) => {
                  const isLastWithMore = idx === 3 && extractedImages.length > 4;
                  const isSelectedImg = activeViewerMedia?.url === img.src;
                  return (
                    <button
                      key={img.src}
                      type="button"
                      onClick={() => {
                        if (isLastWithMore) {
                          setActiveTab("photos");
                        } else {
                          openLightboxBySrc(img.src, img.alt);
                        }
                      }}
                      className={`group relative aspect-[4/3] rounded-2xl overflow-hidden border-2 bg-ws-surface-low dark:bg-neutral-900 cursor-pointer transition-all ${
                        isSelectedImg
                          ? "border-ws-primary ring-2 ring-ws-primary/25"
                          : "border-ws-outline-variant/70 dark:border-neutral-800 hover:border-ws-primary/60"
                      }`}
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
          {!isReceivedDelegation && (noteVideos.length > 0 || extractedImages.length > 0) && (
            <div className="pt-3 border-t border-ws-outline-variant/50 dark:border-neutral-800">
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
            </div>
          )}

          {/* 1b. Dograne subnotatki głosowe (odtwarzacz + skrót w prawej kolumnie) */}
          {(() => {
            const voiceSubnotes = (note.subnotes || []).filter(
              (s) =>
                s.kind === "voice" ||
                s.kind === "voice_sketch" ||
                Boolean(s.audio_url) ||
                Boolean(s.raw_transcript)
            );
            if (voiceSubnotes.length === 0) return null;
            return (
              <section className="space-y-2.5 pt-2 border-t border-ws-outline-variant/50 dark:border-neutral-800">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ws-on-surface-variant dark:text-neutral-400 uppercase tracking-wider">
                    <Mic className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300" />
                    <span>Dograne subnotatki ({voiceSubnotes.length})</span>
                  </span>
                </div>
                <div className="space-y-2">
                  {voiceSubnotes.map((sub, idx) => (
                    <div
                      key={sub.id || idx}
                      className="p-3 rounded-2xl bg-ws-surface-low dark:bg-neutral-900/60 border border-ws-outline-variant/70 dark:border-neutral-800 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-ws-on-surface dark:text-neutral-100 truncate">
                            {stripDecorativeEmojis(sub.title || `Subnotatka ${idx + 1}`)}
                          </div>
                          {sub.created_at && (
                            <div className="text-[11px] text-ws-on-surface-variant dark:text-neutral-400 mt-0.5">
                              {sub.created_at}
                            </div>
                          )}
                        </div>
                        {sub.audio_url && (
                          <button
                            type="button"
                            onClick={() =>
                              void downloadNoteMediaFile(
                                note.id,
                                sub.audio_url!,
                                `${sub.title || `subnotatka_${idx + 1}`}.webm`
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-white dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 hover:bg-slate-100 dark:hover:bg-neutral-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer shrink-0"
                            title="Pobierz nagranie subnotatki"
                          >
                            <Download className="w-3 h-3" />
                            <span>Pobierz</span>
                          </button>
                        )}
                      </div>
                      {sub.summary && (
                        <p className="text-[11px] text-ws-on-surface-variant dark:text-neutral-400 leading-relaxed line-clamp-2">
                          {stripDecorativeEmojis(sub.summary)}
                        </p>
                      )}
                      {sub.audio_url ? (
                        <audio
                          controls
                          preload="metadata"
                          src={sub.audio_url}
                          className="w-full h-9"
                        />
                      ) : sub.raw_transcript ? (
                        <button
                          type="button"
                          onClick={() => setActiveTab("transcript")}
                          className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                        >
                          Zobacz transkrypcję →
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </section>
            );
          })()}

          {/* 3. Ask AI Trigger Card */}
          {!isReceivedDelegation && (
          <button
            type="button"
            onClick={() => setShowAiChat(true)}
            className="w-full text-left p-4 rounded-2xl bg-ws-surface-low dark:bg-neutral-900/60 border border-ws-outline-variant/70 dark:border-neutral-800 hover:border-ws-primary/50 hover:bg-ws-primary-container/30 transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between mb-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ws-primary dark:text-blue-300">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Asystent AI</span>
              </span>
              <ArrowUpRight className="w-3.5 h-3.5 text-ws-outline group-hover:text-ws-primary transition-colors" />
            </div>
            <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 leading-relaxed">
              Zadaj pytanie o treść tej notatki, poproś o podsumowanie lub wyciągnięcie wniosków...
            </p>
          </button>
          )}

          {/* 5. Quick Events Preview */}
          {activeEvents.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-ws-on-surface-variant dark:text-neutral-400 uppercase tracking-wider">
                  Wydarzenia ({activeEvents.length})
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab("events")}
                  className="text-xs font-medium text-ws-primary hover:underline cursor-pointer"
                >
                  Szczegóły
                </button>
              </div>
              <div className="space-y-1.5">
                {(note.events || [])
                  .map((ev, origIdx) => ({ ev, origIdx }))
                  .filter(({ origIdx }) => !dismissedEvents.includes(origIdx))
                  .slice(0, 3)
                  .map(({ ev, origIdx }) => {
                    let formattedTime = ev.date_start || "";
                    if (ev.date_start) {
                      try {
                        const dStart = new Date(ev.date_start);
                        if (!Number.isNaN(dStart.getTime())) {
                          formattedTime = dStart.toLocaleString("pl-PL", {
                            dateStyle: "short",
                            timeStyle: "short",
                          });
                          if (ev.date_end) {
                            const dEnd = new Date(ev.date_end);
                            if (!Number.isNaN(dEnd.getTime())) {
                              formattedTime +=
                                " – " +
                                dEnd.toLocaleString("pl-PL", {
                                  timeStyle: "short",
                                });
                            }
                          }
                        }
                      } catch {
                        formattedTime = ev.date_start;
                      }
                    }
                    return (
                      <EventCalendarReminderButton
                        key={origIdx}
                        event={ev}
                        onSaveEvent={
                          isReceivedDelegation
                            ? undefined
                            : (updated) => handleSaveNoteEvent(origIdx, updated)
                        }
                        triggerClassName="w-full text-left p-3 rounded-2xl bg-ws-surface-low dark:bg-neutral-900/60 border border-ws-outline-variant/70 dark:border-neutral-800 hover:border-slate-500 dark:hover:border-neutral-500 transition-colors text-xs cursor-pointer block"
                        customTrigger={
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-medium text-ws-on-surface dark:text-neutral-100 truncate">
                                {ev.title}
                              </div>
                              {formattedTime && (
                                <div className="text-[11px] text-ws-on-surface-variant dark:text-neutral-400 mt-0.5 tabular-nums">
                                  {formattedTime}
                                </div>
                              )}
                            </div>
                            <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 shrink-0 pt-0.5">
                              {isReceivedDelegation ? "Kalendarz" : "Edytuj"}
                            </span>
                          </div>
                        }
                      />
                    );
                  })}
              </div>
            </section>
          )}

          {/* 6. Delegations & AI Assignee Suggestions */}
          {!isReceivedDelegation && ((note.delegations && note.delegations.length > 0) ||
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
                              <CheckCircle2 className="w-3 h-3 text-slate-700 dark:text-slate-300" /> Załatwione
                            </>
                          ) : selectedDelegation.delegation_status === "viewed" ? (
                            <>
                              <Eye className="w-3 h-3 text-slate-700 dark:text-slate-300" /> Wyświetlone
                            </>
                          ) : (
                            <>
                              <Clock className="w-3 h-3 text-slate-700 dark:text-slate-300" /> Przekazane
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

              {(() => {
                const delegatedTokens = new Set<string>();
                for (const del of note.delegations || []) {
                  if (del.delegated_to_name) delegatedTokens.add(del.delegated_to_name.trim().toLowerCase());
                  if (del.delegated_to_email) delegatedTokens.add(del.delegated_to_email.trim().toLowerCase());
                }
                const remainingSuggestions = (note.suggested_assignees || []).filter(
                  (person) => !delegatedTokens.has(person.trim().toLowerCase())
                );
                if (remainingSuggestions.length === 0) return null;
                return (
                  <div className="space-y-1.5">
                    <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider block">
                      Sugerowani odbiorcy AI
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {remainingSuggestions.map((person) => (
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
                );
              })()}
            </section>
          )}
        </aside>
      </div>

      {/* Non-Blocking Floating Enlarged Media Viewer (tekst protokołu w tle pozostaje widoczny i edytowalny!) */}
      {isFloatingMediaOpen && activeViewerMedia && (
        <div
          ref={floatingWindowRef}
          style={
            floatingPos
              ? { left: `${floatingPos.x}px`, top: `${floatingPos.y}px` }
              : { right: "24px", bottom: "24px" }
          }
          className={`fixed z-[75] flex flex-col rounded-[22px] border border-ws-outline-variant/90 dark:border-neutral-700 bg-ws-surface-lowest dark:bg-[#1B1D22] shadow-[0_24px_64px_rgba(15,23,42,0.32)] overflow-hidden transition-[width] duration-200 ${
            floatingSize === "lg"
              ? "w-[min(94vw,860px)]"
              : "w-[min(94vw,580px)]"
          }`}
        >
          {/* Przeciągalny pasek tytułowy okna */}
          <div
            onPointerDown={handleStartFloatingDrag}
            className="flex items-center justify-between gap-2 px-4 py-2.5 bg-ws-surface-low dark:bg-[#22252C] border-b border-ws-outline-variant/70 dark:border-neutral-800 cursor-grab active:cursor-grabbing select-none"
            title="Chwyć i przeciągnij okno w dowolne miejsce ekranu"
          >
            <div className="flex items-center gap-2 min-w-0">
              <GripHorizontal className="w-4 h-4 text-ws-outline shrink-0" />
              {activeViewerMedia.type === "video" ? (
                <Video className="w-4 h-4 text-ws-primary shrink-0" />
              ) : activeViewerMedia.type === "image" ? (
                <ImageIcon className="w-4 h-4 text-ws-primary shrink-0" />
              ) : (
                <Mic className="w-4 h-4 text-ws-primary shrink-0" />
              )}
              <span className="font-wsmono text-xs font-medium text-ws-on-surface dark:text-neutral-100 truncate">
                {activeViewerMedia.title}
              </span>
              {activeViewerIndex >= 0 && allViewerMedia.length > 1 && (
                <span className="text-[11px] font-wsmono text-ws-on-surface-variant dark:text-neutral-400 tabular-nums shrink-0">
                  {activeViewerIndex + 1}/{allViewerMedia.length}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {allViewerMedia.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => stepViewerMedia(-1)}
                    className="p-1.5 rounded-full text-ws-on-surface-variant hover:bg-ws-surface-container dark:hover:bg-neutral-800 cursor-pointer"
                    title="Poprzedni materiał (←)"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => stepViewerMedia(1)}
                    className="p-1.5 rounded-full text-ws-on-surface-variant hover:bg-ws-surface-container dark:hover:bg-neutral-800 cursor-pointer"
                    title="Następny materiał (→)"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setFloatingSize((s) => (s === "md" ? "lg" : "md"))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary text-[11px] font-medium text-ws-on-surface dark:text-neutral-200 cursor-pointer"
                title={floatingSize === "lg" ? "Zmniejsz okno (Średni)" : "Powiększ okno (Duży)"}
              >
                {floatingSize === "lg" ? (
                  <Minimize2 className="w-3 h-3" />
                ) : (
                  <Maximize2 className="w-3 h-3" />
                )}
                <span>{floatingSize === "lg" ? "Średni" : "Duży"}</span>
              </button>

              <a
                href={activeViewerMedia.url}
                target="_blank"
                rel="noopener noreferrer"
                className="p-1.5 rounded-full text-ws-on-surface-variant hover:bg-ws-surface-container dark:hover:bg-neutral-800"
                title="Otwórz oryginał w nowej karcie"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>

              <button
                type="button"
                onClick={handleCloseFloatingMedia}
                className="p-1.5 rounded-full text-ws-on-surface-variant hover:text-ws-error hover:bg-ws-error-container/60 dark:hover:bg-rose-950/30 cursor-pointer"
                title="Dokuj z powrotem w prawym panelu (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Powiększony odtwarzacz wideo / podgląd zdjęcia */}
          <div className="bg-black flex items-center justify-center relative">
            {activeViewerMedia.type === "video" ? (
              <video
                ref={floatingVideoRef}
                key={activeViewerMedia.url}
                controls
                playsInline
                preload="auto"
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  if (savedVideoTimeRef.current > 0) {
                    try {
                      v.currentTime = savedVideoTimeRef.current;
                    } catch {
                      // ignore
                    }
                  }
                  if (resumeAutoPlayRef.current) {
                    resumeAutoPlayRef.current = false;
                    v.play().catch(() => {});
                  }
                }}
                className="w-full max-h-[68vh] object-contain bg-black"
                src={activeViewerMedia.url}
              />
            ) : activeViewerMedia.type === "image" ? (
              <img
                src={activeViewerMedia.url}
                alt={activeViewerMedia.title}
                className="w-full max-h-[68vh] object-contain bg-[#111318]"
              />
            ) : (
              <div className="w-full p-5 bg-ws-surface-low dark:bg-neutral-900">
                <audio
                  controls
                  autoPlay={resumeAutoPlayRef.current}
                  preload="metadata"
                  className="w-full outline-none"
                  src={activeViewerMedia.url}
                />
              </div>
            )}
          </div>

          {/* Pasek szybkiego przełączania filmów w powiększonym oknie */}
          {noteVideos.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5 px-4 py-2.5 bg-ws-surface-low dark:bg-[#22252C] border-t border-ws-outline-variant/60 dark:border-neutral-800">
              {noteVideos.map((vid) => {
                const isActive = activeViewerMedia.url === vid.url;
                return (
                  <button
                    key={vid.url}
                    type="button"
                    onClick={() =>
                      openMediaInViewer({
                        type: "video",
                        url: vid.url,
                        title: vid.name,
                      })
                    }
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-wsmono transition-colors cursor-pointer ${
                      isActive
                        ? "bg-ws-primary text-white font-medium"
                        : "bg-ws-surface-lowest dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300 border border-ws-outline-variant/70 dark:border-neutral-700 hover:border-ws-primary"
                    }`}
                  >
                    <Play className="w-3 h-3 fill-current shrink-0" />
                    <span className="truncate max-w-[180px]">{vid.name}</span>
                  </button>
                );
              })}
            </div>
          )}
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

      {showSketchModal && (
        <Suspense fallback={null}>
          <NoteSketchModal
            note={{ ...note, content: editContent }}
            editingSubnote={sketchEditTarget}
            onClose={() => {
              setShowSketchModal(false);
              setSketchEditTarget(null);
            }}
            onSaved={(updatedNote, revisionId) => {
              setShowSketchModal(false);
              setSketchEditTarget(null);
              setEditContent(updatedNote.content);
              setLastSupplementRevision({
                revisionId,
                message: "Szkic został zapisany w sekcji „Subnotatki i szkice” (z kopią bezpieczeństwa).",
              });
              if (onNoteUpdated) {
                onNoteUpdated(updatedNote);
              } else {
                handleNoteContentChange(updatedNote.id, updatedNote.content);
              }
            }}
            onSendToAiSupplement={(sketchBlob, caption) => {
              setShowSketchModal(false);
              setSketchEditTarget(null);
              setPendingVoiceSketch({ blob: sketchBlob, caption });
              setShowVoiceSupplement(true);
            }}
          />
        </Suspense>
      )}

      {showVoiceSupplement && (
        <Suspense fallback={null}>
          <VoiceSupplementModal
            note={{ ...note, content: editContent }}
            initialSketchBlob={pendingVoiceSketch?.blob ?? null}
            initialExtraText={pendingVoiceSketch?.caption ?? ""}
            onClose={() => {
              setShowVoiceSupplement(false);
              setPendingVoiceSketch(null);
            }}
            onApplied={(updatedNote, revisionId) => {
              setShowVoiceSupplement(false);
              setPendingVoiceSketch(null);
              setEditContent(updatedNote.content);
              setLastSupplementRevision({
                revisionId,
                message:
                  "Subnotatka głosowa została zapisana (z kopią bezpieczeństwa poprzedniej wersji).",
              });
              if (onNoteUpdated) {
                onNoteUpdated(updatedNote);
              } else {
                handleNoteContentChange(updatedNote.id, updatedNote.content);
              }
            }}
          />
        </Suspense>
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
          setActiveHandoffDelegation(null);
        }}
        noteId={note.id}
        noteTitle={note.title || ""}
        prefilledName={handoffPrefillName}
        existingDelegation={activeHandoffDelegation}
        onSuccess={async () => {
          if (onHandoffSuccess) onHandoffSuccess();
          try {
            const fresh = await fetchNoteById(note.id);
            onNoteUpdated?.(fresh);
          } catch {
            // ignore
          }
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

      {renderCompleteDelegationConfirmModal()}
    </div>
  );
};
