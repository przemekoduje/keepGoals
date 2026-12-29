import React, { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { Palette, Bell, Share2, Image, Archive, ArchiveRestore, MoreVertical, Pin, Check, Trash2, Type, Tag, GripHorizontal, Play, Headphones, CalendarDays, FolderKanban, X, RotateCw, Loader2, AlertCircle, Clock, Eye, CheckCircle2, Building2, ExternalLink, ArrowRight, Sparkles, Layers } from "lucide-react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { MarkdownRenderer, stripDecorativeEmojis } from "./MarkdownRenderer";
import { HandoffModal } from "./HandoffModal";
import { AgentOSExportModal } from "./AgentOSExportModal";
import { EventCalendarReminderButton } from "./EventCalendarReminderButton";
import { resolveAgentOSPropertyUrl, updateNote, uploadNotePhotos } from "../services/api";
import type { Note, Project } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { useUserProfiles } from "../contexts/UserProfilesContext";

interface NoteCardColorOption {
  id: string;
  label: string;
  swatch: string;
  cardBg: string;
  fadeFrom: string;
}

const NOTE_CARD_COLORS: NoteCardColorOption[] = [
  {
    id: "default",
    label: "Domyślny",
    swatch: "#FFFFFF",
    cardBg: "bg-ws-surface-lowest dark:bg-[#1B1D22]",
    fadeFrom: "from-ws-surface-lowest dark:from-[#1B1D22]",
  },
  {
    id: "blue",
    label: "Błękitny",
    swatch: "#DCEBFF",
    cardBg: "bg-[#EDF4FF] dark:bg-[#162235]",
    fadeFrom: "from-[#EDF4FF] dark:from-[#162235]",
  },
  {
    id: "mint",
    label: "Miętowy",
    swatch: "#D7F0E0",
    cardBg: "bg-[#EDF7F0] dark:bg-[#15281F]",
    fadeFrom: "from-[#EDF7F0] dark:from-[#15281F]",
  },
  {
    id: "amber",
    label: "Kremowy",
    swatch: "#FDEAB9",
    cardBg: "bg-[#FEF6E0] dark:bg-[#2B2415]",
    fadeFrom: "from-[#FEF6E0] dark:from-[#2B2415]",
  },
  {
    id: "lavender",
    label: "Lawendowy",
    swatch: "#E7DCFF",
    cardBg: "bg-[#F3EEFF] dark:bg-[#231C35]",
    fadeFrom: "from-[#F3EEFF] dark:from-[#231C35]",
  },
  {
    id: "rose",
    label: "Koralowy",
    swatch: "#FCDADA",
    cardBg: "bg-[#FDEFEF] dark:bg-[#2E1B1E]",
    fadeFrom: "from-[#FDEFEF] dark:from-[#2E1B1E]",
  },
  {
    id: "sand",
    label: "Piaskowy",
    swatch: "#ECE1D1",
    cardBg: "bg-[#F6F1E9] dark:bg-[#27221B]",
    fadeFrom: "from-[#F6F1E9] dark:from-[#27221B]",
  },
  {
    id: "slate",
    label: "Grafitowy",
    swatch: "#DFE4EC",
    cardBg: "bg-[#EEF1F5] dark:bg-[#232730]",
    fadeFrom: "from-[#EEF1F5] dark:from-[#232730]",
  },
];

function getNoteColorOption(colorId?: string | null): NoteCardColorOption {
  return NOTE_CARD_COLORS.find((c) => c.id === colorId) || NOTE_CARD_COLORS[0];
}

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatReminderLabel(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("pl-PL", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function buildGoogleCalendarUrl(title: string, iso: string, details?: string): string {
  const start = new Date(iso);
  if (Number.isNaN(start.getTime())) return "https://calendar.google.com/calendar/render?action=TEMPLATE";
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  const fmt = (d: Date) =>
    d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(
    title || "Przypomnienie KeepGoals"
  )}&dates=${fmt(start)}/${fmt(end)}${details ? `&details=${encodeURIComponent(details.slice(0, 500))}` : ""}`;
}

interface NoteCardProps {
  note: Note;
  formatNoteDate?: (dateStr: string) => string;
  handleNoteContentChange: (noteId: string, newContent: string) => Promise<void>;
  onTogglePin?: (noteId: string, currentPinStatus: boolean) => void;
  onDelete?: (noteId: string) => void;
  onUpdateTitle?: (noteId: string, newTitle: string) => void;
  onUpdateLabel?: (noteId: string, newLabel: string) => void;
  onUpdateProject?: (noteId: string, projectId: string | null) => void;
  onUpdateProjects?: (noteId: string, projectIds: string[]) => void;
  onReanalyze?: (noteId: string) => void;
  onUpdateAssignees?: (noteId: string, assigneeIds: string[]) => void;
  onHandoffSuccess?: () => void;
  onNoteUpdated?: (updatedNote: Note) => void;
  projects?: Project[];
  onClick?: (noteId: string) => void;
}



export const NoteCard: React.FC<NoteCardProps> = ({
  note,
  formatNoteDate,
  handleNoteContentChange,
  onTogglePin,
  onDelete,
  onUpdateTitle,
  onUpdateLabel,
  onUpdateProject,
  onUpdateProjects,
  onReanalyze,
  onHandoffSuccess,
  onNoteUpdated,
  projects = [],
  onClick,
}) => {
  const isAudio = Boolean(note.media_type?.startsWith("audio") || note.media_url?.startsWith("data:audio"));
  const isVideo = Boolean(note.media_type?.startsWith("video") || note.media_url?.startsWith("data:video"));
  const { user } = useAuth();
  const { profiles, getProfileName } = useUserProfiles();
  const [activePopup, setActivePopup] = useState<null | "menu" | "color" | "reminder">(null);
  const [popupPos, setPopupPos] = useState<{ top: number; left: number; placement: "top" | "bottom" } | null>(null);
  const [isProjectModalOpen, setIsProjectModalOpen] = useState(false);
  const [dismissedEvents, setDismissedEvents] = useState<number[]>([]);
  const [isHandoffOpen, setIsHandoffOpen] = useState(false);
  const [isAgentOSModalOpen, setIsAgentOSModalOpen] = useState(false);
  const [handoffPrefillName, setHandoffPrefillName] = useState("");
  const [localColor, setLocalColor] = useState<string>(note.color || "default");
  const [localReminderAt, setLocalReminderAt] = useState<string | null>(note.reminder_at || null);
  const [reminderDraft, setReminderDraft] = useState<string>(() => toDatetimeLocalValue(note.reminder_at));
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [cardStatusMsg, setCardStatusMsg] = useState<string | null>(null);
  const isRealEstate = Boolean(note.is_real_estate || note.agentos_property_id);
  const isSyncedToAgentOS = Boolean(note.agentos_property_url);
  const [selectedDelegationId, setSelectedDelegationId] = useState<string | null>(null);
  const selectedDelegation = note.delegations?.find(d => d.id === selectedDelegationId);

  useEffect(() => {
    setLocalColor(note.color || "default");
  }, [note.color]);

  useEffect(() => {
    setLocalReminderAt(note.reminder_at || null);
    setReminderDraft(toDatetimeLocalValue(note.reminder_at));
  }, [note.reminder_at]);

  const activeColorOption = getNoteColorOption(localColor);

  // Oblicz etykietę typu karty i liczbę wideo na potrzeby stopki (tylko warstwa prezentacyjna)
  const videoLinksCount = (() => {
    const matches = (note.content || "").match(/\.(mp4|mov|webm|m4v)(\?|\))/gi);
    const fromContent = matches ? matches.length : 0;
    if (fromContent > 0) return fromContent;
    return isVideo ? 1 : 0;
  })();

  const cardBadge = (() => {
    const titleLower = (note.title || "").toLowerCase();
    const insp = (note.inspection_type || "").toLowerCase();
    if (
      insp.includes("apartment_handover") ||
      titleLower.includes("odbiór mieszkania") ||
      titleLower.includes("przegląd techniczny mieszkania")
    ) {
      return {
        label: "Odbiór mieszkania",
        cls: "bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-on-primary-container dark:text-blue-200",
        isAi: false,
      };
    }
    if (insp.includes("five_year") || titleLower.includes("5-letni")) {
      return {
        label: "5-letni przegląd",
        cls: "bg-ws-secondary-container dark:bg-indigo-950/60 text-ws-on-secondary-container dark:text-indigo-200",
        isAi: false,
      };
    }
    if (insp.includes("annual") || titleLower.includes("roczny przegląd")) {
      return {
        label: "Roczny przegląd",
        cls: "bg-ws-primary-container dark:bg-[#005BBF]/25 text-ws-on-primary-container dark:text-blue-200",
        isAi: false,
      };
    }
    if (insp.includes("gas") || titleLower.includes("gazow")) {
      return {
        label: "Przegląd gazowy",
        cls: "bg-ws-warning-container dark:bg-amber-950/50 text-ws-on-warning-container dark:text-amber-200",
        isAi: false,
      };
    }
    if (insp.includes("chimney") || titleLower.includes("kominiar")) {
      return {
        label: "Kominiarski",
        cls: "bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-200",
        isAi: false,
      };
    }
    if (insp.includes("electrical") || titleLower.includes("elektryczn")) {
      return {
        label: "Elektryczny",
        cls: "bg-ws-warning-container dark:bg-amber-950/50 text-ws-on-warning-container dark:text-amber-200",
        isAi: false,
      };
    }
    if (note.note_type === "technical_inspection" || titleLower.includes("protokół")) {
      return {
        label: "Protokół AI",
        cls: "bg-ws-success-container dark:bg-emerald-950/50 text-ws-on-success-container dark:text-emerald-200",
        isAi: true,
      };
    }
    if (isVideo) {
      return {
        label: "Notatka wideo",
        cls: "bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300",
        isAi: false,
      };
    }
    if (isAudio) {
      return {
        label: "Notatka audio",
        cls: "bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300",
        isAi: false,
      };
    }
    const customLabel =
      note.note_type &&
      !["generic", "daily_morning", "daily_evening", "quick_voice"].includes(note.note_type)
        ? note.note_type
        : "Notatka";
    return {
      label: customLabel,
      cls: "bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300",
      isAi: false,
    };
  })();

  const formattedShortDate = (() => {
    if (!note.created_at) return "";
    try {
      const d = new Date(note.created_at);
      if (!Number.isNaN(d.getTime())) {
        const dd = String(d.getDate()).padStart(2, "0");
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const yyyy = d.getFullYear();
        const hh = String(d.getHours()).padStart(2, "0");
        const min = String(d.getMinutes()).padStart(2, "0");
        return `${dd}.${mm}.${yyyy} ${hh}:${min}`;
      }
    } catch {}
    return formatNoteDate ? formatNoteDate(note.created_at) : note.created_at;
  })();

  const actionsBarRef = useRef<HTMLDivElement>(null);
  const popupPortalRef = useRef<HTMLDivElement>(null);
  const imageUploadInputRef = useRef<HTMLInputElement>(null);

  const showTempStatus = (msg: string) => {
    setCardStatusMsg(msg);
    window.setTimeout(() => {
      setCardStatusMsg((curr) => (curr === msg ? null : curr));
    }, 2400);
  };

  const openAnchoredPopup = (
    type: "menu" | "color" | "reminder",
    anchorEl: HTMLElement,
    popupWidth: number,
    popupHeight: number
  ) => {
    if (activePopup === type) {
      setActivePopup(null);
      return;
    }
    const rect = anchorEl.getBoundingClientRect();
    const spaceAbove = rect.top;
    const placement: "top" | "bottom" =
      spaceAbove >= popupHeight + 16 || spaceAbove > window.innerHeight - rect.bottom
        ? "top"
        : "bottom";
    const left = Math.min(
      Math.max(12, rect.left),
      Math.max(12, window.innerWidth - popupWidth - 12)
    );
    const top = placement === "top" ? rect.top - 8 : rect.bottom + 8;
    setPopupPos({ top, left, placement });
    setActivePopup(type);
  };

  const handleSelectColor = async (colorId: string) => {
    const normalized = colorId === "default" ? null : colorId;
    const prevColor = localColor;
    setLocalColor(colorId);
    setActivePopup(null);
    try {
      const updated = await updateNote(note.id, { color: normalized ?? "" });
      onNoteUpdated?.({ ...note, ...updated, color: normalized });
    } catch (e) {
      console.error("Failed to update note color:", e);
      setLocalColor(prevColor);
      showTempStatus("Nie udało się zapisać koloru.");
    }
  };

  const handleSaveReminder = async (isoValue: string | null) => {
    const prev = localReminderAt;
    setLocalReminderAt(isoValue);
    setReminderDraft(toDatetimeLocalValue(isoValue));
    setActivePopup(null);
    try {
      const updated = await updateNote(note.id, { reminder_at: isoValue ?? "" });
      onNoteUpdated?.({ ...note, ...updated, reminder_at: isoValue });
      showTempStatus(isoValue ? "Zapisano przypomnienie" : "Usunięto przypomnienie");
    } catch (e) {
      console.error("Failed to update reminder:", e);
      setLocalReminderAt(prev);
      setReminderDraft(toDatetimeLocalValue(prev));
      showTempStatus("Nie udało się zapisać przypomnienia.");
    }
  };

  const handleToggleArchive = async () => {
    if (isArchiving) return;
    const nextArchived = !note.is_archived;
    setIsArchiving(true);
    setActivePopup(null);
    try {
      const updated = await updateNote(note.id, {
        is_archived: nextArchived,
        ...(nextArchived && note.is_pinned ? { is_pinned: false } : {}),
      });
      onNoteUpdated?.({
        ...note,
        ...updated,
        is_archived: nextArchived,
        is_pinned: nextArchived ? false : updated.is_pinned,
      });
      if (!onNoteUpdated && onHandoffSuccess) {
        onHandoffSuccess();
      }
    } catch (e) {
      console.error("Failed to toggle archive:", e);
      showTempStatus("Nie udało się zmienić statusu archiwum.");
    } finally {
      setIsArchiving(false);
    }
  };

  const handleCardImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (files.length === 0) return;

    setIsUploadingImage(true);
    try {
      const payload = files.map((file, idx) => ({
        blob: file,
        timestampSec: idx,
      }));
      const updated = await uploadNotePhotos(note.id, payload);
      onNoteUpdated?.(updated);
      if (!onNoteUpdated && onHandoffSuccess) {
        onHandoffSuccess();
      }
      showTempStatus(
        files.length === 1 ? "Dodano zdjęcie do notatki" : `Dodano ${files.length} zdjęcia do notatki`
      );
    } catch (err) {
      console.error("Failed to upload image from NoteCard:", err);
      showTempStatus("Nie udało się dodać zdjęcia.");
    } finally {
      setIsUploadingImage(false);
    }
  };

  // Extract all assigned projects (from project_ids or legacy project_id)
  const currentProjectIds = note.project_ids && note.project_ids.length > 0 
    ? note.project_ids 
    : (note.project_id ? [note.project_id] : []);

  const assignedProjects = projects.filter((p) => currentProjectIds.includes(p.id));

  const isPending = note.processing_status === "pending";
  const isError =
    note.processing_status === "error_transcription" ||
    note.processing_status === "error_ai" ||
    (note.title || "").includes("(Offline)") ||
    (note.content || "").includes("chwilowo niedostępne z powodu błędu");

  useEffect(() => {
    if (!activePopup) return;
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (popupPortalRef.current?.contains(target)) return;
      if (actionsBarRef.current?.contains(target)) return;
      setActivePopup(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActivePopup(null);
      }
    };
    const handleScrollOrResize = (event: Event) => {
      if (popupPortalRef.current && event.target instanceof Node && popupPortalRef.current.contains(event.target)) {
        return;
      }
      setActivePopup(null);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [activePopup]);

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: note.id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition: transition || "transform 240ms cubic-bezier(0.22, 1, 0.36, 1)",
    zIndex: isDragging ? 50 : activePopup ? 30 : "auto",
    opacity: isDragging ? 0.35 : undefined,
  };

  // Kółeczka awatarów użytkowników (delegacje + przypisane osoby)
  const avatarBadges = (() => {
    const items: Array<{ key: string; name: string; photoUrl?: string | null; status?: string }> = [];
    const seen = new Set<string>();
    const addPerson = (rawId: string, explicitName?: string, status?: string) => {
      const cleanKey = (rawId || explicitName || "").trim().toLowerCase();
      if (!cleanKey || seen.has(cleanKey)) return;
      seen.add(cleanKey);
      const profile = profiles[rawId] as { email?: string; display_name?: string; photo_url?: string } | undefined;
      const resolvedName =
        explicitName?.trim() ||
        profile?.display_name?.trim() ||
        getProfileName(rawId) ||
        rawId;
      const isSelf =
        user &&
        (rawId === user.uid ||
          (user.email && rawId.toLowerCase() === user.email.toLowerCase()));
      items.push({
        key: cleanKey,
        name: resolvedName,
        photoUrl: profile?.photo_url || (isSelf ? user?.photoURL : null) || null,
        status,
      });
    };

    (note.delegations || []).forEach((d) => {
      addPerson(d.delegated_to_email || d.delegated_to_name || d.id, d.delegated_to_name, d.delegation_status);
    });
    if (note.delegated_to_name || note.delegated_to_email) {
      addPerson(
        note.delegated_to_email || note.delegated_to_name || "",
        note.delegated_to_name || note.delegated_to_email || "",
        note.delegation_status
      );
    }
    (note.assigned_user_ids || []).forEach((uid) => {
      addPerson(uid);
    });
    return items;
  })();

  const getInitials = (name: string) => {
    const clean = name.replace(/@.*/, "").trim();
    const parts = clean.split(/[\s._-]+/).filter(Boolean);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return clean.slice(0, 2).toUpperCase() || "U";
  };

  return (
    <div 
      ref={setNodeRef}
      style={style}
      onClick={() => onClick?.(note.id)}
      className={`group relative rounded-[24px] border font-body ${activeColorOption.cardBg} ${
        isRealEstate
          ? "border-slate-400/70 hover:border-slate-700 dark:border-neutral-600 shadow-xs"
          : `${isDragging ? "border-slate-900 dark:border-white shadow-xl scale-[1.01]" : "border-ws-outline-variant/75 dark:border-neutral-800 hover:border-slate-400 dark:hover:border-neutral-600"}`
      } transition-[border-color,box-shadow,background-color] duration-200 p-5 text-ws-on-surface dark:text-slate-100 flex flex-col justify-between gap-3 h-auto w-full ${onClick ? 'cursor-pointer' : ''}`}
    >
      {/* Ukryty input do szybkiego dodawania zdjęć z poziomu kafelki */}
      <input
        ref={imageUploadInputRef}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        onClick={(e) => e.stopPropagation()}
        onChange={handleCardImageUpload}
        className="hidden"
      />

      {/* Architektoniczna wstążka dla notatek Pośrednictwa Nieruchomości */}
      {isRealEstate && (
        <div className="absolute top-0 left-3 right-3 h-1 rounded-b-full bg-ws-primary pointer-events-none" />
      )}
      {/* Drag Handle */}
      <div 
        {...attributes}
        {...listeners}
        className="absolute top-0 left-0 right-0 h-5 flex justify-center items-center opacity-0 group-hover:opacity-100 cursor-grab active:cursor-grabbing transition-opacity"
      >
        <GripHorizontal className="w-4 h-4 text-ws-outline" />
      </div>

      {/* Top Right Delegation Avatars */}
      {note.delegations && note.delegations.length > 0 && (
        <div
          className="absolute right-12 top-0 -translate-y-1/2 flex flex-row-reverse space-x-reverse -space-x-1.5 z-20"
        >
          {note.delegations.map((del) => {
            const isSelected = selectedDelegationId === del.id;
            return (
              <button
                key={del.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedDelegationId(isSelected ? null : del.id);
                }}
                className={`relative w-7 h-7 rounded-full flex items-center justify-center text-[9px] font-bold border cursor-pointer transition-all shadow-xs ${
                  del.delegation_status === "done"
                    ? "bg-emerald-600 text-white border-emerald-500 hover:scale-105"
                    : isSelected
                      ? "bg-ws-primary text-white border-ws-primary scale-110 z-20"
                      : "bg-ws-primary-container text-ws-on-primary-container border-ws-primary/25 hover:scale-105"
                }`}
                title={`Delegacja do: ${del.delegated_to_name} (${
                  del.delegation_status === "done"
                    ? "Wykonano"
                    : del.delegation_status === "viewed"
                      ? "Wyświetlono"
                      : "Wysłano"
                })`}
              >
                {(() => {
                  const name = del.delegated_to_name || "?";
                  const parts = name.trim().split(/\s+/);
                  if (parts.length >= 2) {
                    return (parts[0][0] + parts[1][0]).toUpperCase();
                  }
                  return parts[0].slice(0, 2).toUpperCase();
                })()}
                <span className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-white dark:border-slate-800 ${
                  del.delegation_status === "done" ? "bg-emerald-500" : del.delegation_status === "viewed" ? "bg-blue-500" : "bg-amber-500"
                }`} />
              </button>
            );
          })}
        </div>
      )}

      <div className="w-full space-y-2.5">
        {/* Top Row: Tonal Type Pill + Pin Button */}
        <div className="flex items-center justify-between gap-2">
          <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium ${cardBadge.cls}`}>
            {cardBadge.isAi && <Sparkles className="w-3 h-3" />}
            <span className="truncate max-w-[160px]">{cardBadge.label}</span>
          </span>

          <button 
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin?.(note.id, !!note.is_pinned);
            }}
            className={`inline-flex items-center justify-center w-8 h-8 rounded-full transition-colors cursor-pointer shrink-0 ${
              note.is_pinned
                ? "text-ws-primary bg-ws-primary-container/70 hover:bg-ws-primary-container dark:bg-[#005BBF]/30 dark:text-blue-200"
                : "text-ws-on-surface-variant opacity-60 group-hover:opacity-100 hover:bg-ws-surface-container dark:hover:bg-neutral-800"
            }`}
            title={note.is_pinned ? "Odpnij notatkę" : "Przypnij notatkę"}
          >
            <Pin className={`w-4 h-4 ${note.is_pinned ? "fill-current" : ""}`} />
          </button>
        </div>

        {/* Wyróżniająca odznaka Pośrednictwa Nieruchomości / AgentOS */}
        {isRealEstate && (
          <div className="flex items-center justify-between gap-2">
            {isSyncedToAgentOS ? (
              <a
                href={resolveAgentOSPropertyUrl(note.agentos_property_id, note.agentos_property_url)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium bg-ws-primary text-white hover:bg-[#004A9F] transition-colors"
                title="Kontynuuj edycję tej nieruchomości w AgentOS"
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>AgentOS · Otwórz ofertę</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            ) : (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsAgentOSModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium bg-ws-primary-container dark:bg-blue-900/50 text-ws-on-primary-container dark:text-blue-200 border border-ws-primary/25 hover:bg-ws-surface-high transition-colors cursor-pointer"
                title="Kliknij, aby zatwierdzić i przesłać całą notatkę do AgentOS"
              >
                <Building2 className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300" />
                <span>Pośrednictwo · Zatwierdź → AgentOS</span>
              </button>
            )}
          </div>
        )}

        {/* Status Indicators */}
        {isPending && (
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-ws-on-primary-container bg-ws-primary-container px-3 py-1 rounded-full">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-ws-primary" />
            <span>Przetwarzanie AI w tle...</span>
          </div>
        )}

        {isError && (
          <div className="p-2.5 rounded-2xl bg-ws-warning-container dark:bg-amber-950/30 border border-ws-warning/25 flex items-center justify-between gap-2">
            <div className="flex items-center space-x-1.5 text-xs font-medium text-ws-on-warning-container dark:text-amber-300 min-w-0">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span className="truncate">Błąd analizy AI</span>
            </div>
            {onReanalyze && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onReanalyze(note.id);
                }}
                className="inline-flex items-center space-x-1 text-[11px] font-medium bg-ws-primary text-white px-2.5 py-1 rounded-full hover:bg-[#004A9F] transition-colors cursor-pointer flex-shrink-0"
                title="Ponów analizę AI dla tej notatki"
              >
                <RotateCw className="w-3 h-3" />
                <span>Ponów</span>
              </button>
            )}
          </div>
        )}
        {/* Zaproszenie Banner */}
        {user && note.pending_user_ids?.includes(user.uid) && (
          <div className="px-3 py-2 rounded-2xl bg-ws-primary-container/70 border border-ws-primary/20 flex items-center justify-between text-xs cursor-default">
            <span className="font-medium text-ws-on-primary-container">Masz zaproszenie do notatki</span>
            <span className="bg-ws-primary text-white px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider">Oczekujące</span>
          </div>
        )}

        {/* Title */}
        {note.title && (
          <h3 className="font-headline text-[16px] leading-[23px] font-semibold text-ws-on-surface dark:text-slate-100 text-balance">
            {stripDecorativeEmojis(note.title)}
          </h3>
        )}

        {/* Project Badges */}
        {assignedProjects.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {assignedProjects.map((p) => (
              <span 
                key={p.id}
                style={{ color: p.color || "#005BBF", borderColor: `${p.color || "#005BBF"}40`, backgroundColor: `${p.color || "#005BBF"}14` }}
                className="inline-flex items-center space-x-1 text-[10px] font-medium px-2.5 py-0.5 rounded-full border"
              >
                <FolderKanban className="w-3 h-3 flex-shrink-0" />
                <span className="truncate max-w-[140px]">{p.name}</span>
              </span>
            ))}
          </div>
        )}

        {/* Zawsze widoczny kompaktowy status delegacji na karcie (twórca od razu widzi, że Marek wykonał!) */}
        {note.delegations && note.delegations.length > 0 && !selectedDelegation && (
          <div className="flex flex-wrap gap-1.5">
            {note.delegations.map((del) => {
              const isDone = del.delegation_status === "done";
              const isViewed = del.delegation_status === "viewed";
              return (
                <span
                  key={del.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedDelegationId(del.id);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border cursor-pointer ${
                    isDone
                      ? "bg-emerald-50 dark:bg-emerald-950/35 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/60"
                      : isViewed
                        ? "bg-blue-50 dark:bg-blue-950/35 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-900/60"
                        : "bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-900/60"
                  }`}
                >
                  {isDone ? (
                    <CheckCircle2 className="w-3 h-3 stroke-[2]" />
                  ) : isViewed ? (
                    <Eye className="w-3 h-3 stroke-[1.75]" />
                  ) : (
                    <Clock className="w-3 h-3 stroke-[1.75]" />
                  )}
                  <span>
                    {del.delegated_to_name}:{" "}
                    {isDone ? "Wykonano" : isViewed ? "Obejrzano" : "Wysłano"}
                  </span>
                </span>
              );
            })}
          </div>
        )}

        {/* Handoff Status Badge */}
        {selectedDelegation && (
          <div className="flex items-center space-x-1.5 flex-wrap gap-y-1 p-2.5 bg-ws-surface-low dark:bg-slate-900/50 rounded-2xl border border-ws-outline-variant/60 dark:border-slate-800">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-ws-on-surface-variant dark:text-slate-500">
              Delegacja ({selectedDelegation.delegated_to_name}):
            </span>
            {selectedDelegation.delegation_status === "sent" && (
              <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-ws-warning-container text-ws-on-warning-container">
                <Clock className="w-3 h-3 animate-pulse" />
                <span>Przekazane</span>
              </span>
            )}
            {selectedDelegation.delegation_status === "viewed" && (
              <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-ws-primary-container text-ws-on-primary-container">
                <Eye className="w-3 h-3" />
                <span>Wyświetlone</span>
              </span>
            )}
            {selectedDelegation.delegation_status === "done" && (
              <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-ws-success-container text-ws-on-success-container">
                <CheckCircle2 className="w-3 h-3" />
                <span>Załatwione</span>
              </span>
            )}
          </div>
        )}

        {/* Reminder pill if set */}
        {localReminderAt && formatReminderLabel(localReminderAt) && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-ws-warning-container/80 dark:bg-amber-950/50 text-ws-on-warning-container dark:text-amber-200 text-[11px] font-medium max-w-full"
          >
            <Bell className="w-3 h-3 shrink-0" />
            <span className="truncate">{formatReminderLabel(localReminderAt)}</span>
            <button
              type="button"
              onClick={() => void handleSaveReminder(null)}
              className="ml-0.5 p-0.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer"
              title="Usuń przypomnienie"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Content with clean fade-out */}
        <div className="relative prose prose-sm dark:prose-invert max-w-none text-ws-on-surface-variant dark:text-slate-300 max-h-[155px] overflow-hidden text-xs leading-relaxed">
          <MarkdownRenderer
            content={note.content}
            delegations={note.delegations}
            onChange={(newContent) => handleNoteContentChange(note.id, newContent)}
          />
          <div className={`absolute bottom-0 left-0 right-0 h-10 bg-gradient-to-t ${activeColorOption.fadeFrom} to-transparent pointer-events-none`}></div>
        </div>

        {/* Events (maks. 2 na karcie Dashboardu + licznik pozostałych) */}
        {(() => {
          const visibleEvents = (note.events || [])
            .map((event, idx) => ({ event, idx }))
            .filter(({ idx }) => !(dismissedEvents || []).includes(idx));
          if (visibleEvents.length === 0) return null;
          const previewEvents = visibleEvents.slice(0, 2);
          const remainingCount = visibleEvents.length - previewEvents.length;

          return (
            <div className="mt-3 space-y-2 relative z-10">
              {previewEvents.map(({ event, idx }) => {
                let displayTime = "";
                if (event.date_start) {
                  try {
                    displayTime = new Date(event.date_start).toLocaleString("pl-PL", {
                      dateStyle: "short",
                      timeStyle: "short",
                    });
                    if (event.date_end) {
                      displayTime +=
                        " - " +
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
                    className="group/event relative bg-[#D0D6B3]/40 dark:bg-slate-900/40 border border-[#AAAE7F]/40 rounded-xl p-2.5 flex flex-col space-y-1.5"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDismissedEvents((prev) => [...(prev || []), idx]);
                      }}
                      className="absolute top-1.5 right-1.5 p-0.5 rounded opacity-0 group-hover/event:opacity-100 transition-opacity bg-[#D0D6B3] text-[#143109] hover:bg-[#AAAE7F]"
                      title="Usuń propozycję"
                    >
                      <X className="w-3 h-3" />
                    </button>
                    <div className="flex items-start justify-between pr-5">
                      <div className="flex items-center space-x-1.5 text-[#143109] dark:text-slate-200 font-semibold text-sm min-w-0">
                        <CalendarDays className="w-4 h-4 flex-shrink-0 text-[#143109] dark:text-[#AAAE7F]" />
                        <span className="line-clamp-1">{event.title}</span>
                      </div>
                      <EventCalendarReminderButton
                        event={event}
                        compact
                        onSaveEvent={async (updated) => {
                          const currentList = [...(note.events || [])];
                          if (idx < 0 || idx >= currentList.length) return;
                          currentList[idx] = {
                            ...currentList[idx],
                            title: updated.title || currentList[idx].title,
                            date_start: updated.date_start || currentList[idx].date_start,
                            date_end: updated.date_end || currentList[idx].date_end,
                            description: updated.description ?? currentList[idx].description,
                          };
                          const saved = await updateNote(note.id, { events: currentList });
                          onNoteUpdated?.(saved);
                        }}
                      />
                    </div>
                    {displayTime && (
                      <div className="text-xs text-[#143109]/80 dark:text-[#AAAE7F] pl-5 font-medium">
                        {displayTime}
                      </div>
                    )}
                  </div>
                );
              })}
              {remainingCount > 0 && (
                <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 bg-slate-100/80 dark:bg-neutral-800/80 border border-slate-200/70 dark:border-neutral-700/70 rounded-lg px-2.5 py-1.5 text-center">
                  + {remainingCount}{" "}
                  {remainingCount === 1
                    ? "kolejne wydarzenie"
                    : remainingCount < 5
                      ? "kolejne wydarzenia"
                      : "kolejnych wydarzeń"}
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* Quick Handoff Strip */}
      {note.suggested_assignees && note.suggested_assignees.length > 0 && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="mt-3 flex flex-wrap gap-1.5 items-center"
        >
          <span className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400">
            Sugerowani odbiorcy:
          </span>
          {note.suggested_assignees.map((person) => {
            return (
              <button
                key={person}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setHandoffPrefillName(person);
                  setIsHandoffOpen(true);
                }}
                className="inline-flex items-center space-x-1.5 text-[10px] font-bold px-2.5 py-0.5 rounded-full border bg-slate-50 dark:bg-slate-800 text-[#143109] dark:text-[#AAAE7F] border-[#AAAE7F]/30 hover:bg-[#D0D6B3]/40 hover:border-[#AAAE7F] transition-all cursor-pointer"
                title={`Przekaż zadanie do: ${person}`}
              >
                <Share2 className="w-3 h-3" />
                <span>{person}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Google Workspace Footer: Metadata + Otwórz + Hover Actions */}
      <div className="mt-auto pt-3 border-t border-ws-outline-variant/50 dark:border-neutral-800 space-y-2">
        <div className="flex items-center justify-between gap-2 font-wsmono text-xs text-ws-on-surface-variant dark:text-slate-400 tabular-nums">
          <span className="truncate">{formattedShortDate}</span>
          <span className="inline-flex items-center gap-1 shrink-0">
            {videoLinksCount > 0 ? (
              <>
                <Play className="w-3 h-3 fill-current text-ws-primary" />
                <span>{videoLinksCount} wideo</span>
              </>
            ) : isAudio ? (
              <>
                <Headphones className="w-3 h-3 text-slate-600 dark:text-slate-300" />
                <span>Audio</span>
              </>
            ) : (
              <span>{(note.content || "").length.toLocaleString("pl-PL")} zn.</span>
            )}
          </span>
        </div>

        {note.subnotes && note.subnotes.length > 0 && (
          <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ws-on-surface-variant dark:text-slate-400">
            <Layers className="w-3.5 h-3.5 stroke-[1.75]" />
            <span>
              {note.subnotes.length}{" "}
              {note.subnotes.length === 1
                ? "subnotatka / szkic"
                : note.subnotes.length < 5
                  ? "subnotatki / szkice"
                  : "subnotatek / szkiców"}
            </span>
          </div>
        )}

        {/* Kółeczka ze zdjęciami / inicjałami użytkowników dla delegowanych i przypisanych zadań */}
        {avatarBadges.length > 0 && (
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center -space-x-2">
              {avatarBadges.slice(0, 5).map((person) => (
                <div
                  key={person.key}
                  title={`${person.name}${person.status ? ` (${person.status === "done" ? "Załatwione" : person.status === "viewed" ? "Wyświetlone" : "Przekazane"})` : ""}`}
                  className="relative w-7 h-7 rounded-full ring-2 ring-white dark:ring-[#1B1D22] bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 flex items-center justify-center text-[10px] font-bold overflow-hidden shrink-0 shadow-xs"
                >
                  {person.photoUrl ? (
                    <img
                      src={person.photoUrl}
                      alt={person.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span>{getInitials(person.name)}</span>
                  )}
                </div>
              ))}
              {avatarBadges.length > 5 && (
                <div className="w-7 h-7 rounded-full ring-2 ring-white dark:ring-[#1B1D22] bg-slate-200 dark:bg-neutral-700 text-slate-700 dark:text-slate-200 flex items-center justify-center text-[10px] font-semibold">
                  +{avatarBadges.length - 5}
                </div>
              )}
            </div>
            <span className="text-[11px] text-ws-on-surface-variant dark:text-slate-400 truncate max-w-[140px]">
              {avatarBadges.length === 1
                ? avatarBadges[0].name
                : `${avatarBadges.length} os. przypisane`}
            </span>
          </div>
        )}

        {cardStatusMsg && (
          <div className="text-[11px] font-medium text-ws-primary dark:text-blue-300 bg-ws-primary-container/60 dark:bg-[#005BBF]/25 px-2.5 py-1 rounded-full w-fit">
            {cardStatusMsg}
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          {/* Quick Hover Actions */}
          <div
            ref={actionsBarRef}
            onClick={(e) => e.stopPropagation()}
            className={`flex items-center gap-0.5 transition-opacity ${
              activePopup ? "opacity-100" : "opacity-80 sm:opacity-0 sm:group-hover:opacity-100"
            }`}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openAnchoredPopup("color", e.currentTarget, 232, 112);
              }}
              className={`rounded-full p-1.5 transition-colors cursor-pointer ${
                activePopup === "color" || localColor !== "default"
                  ? "bg-ws-primary-container text-ws-primary"
                  : "hover:bg-ws-surface-container dark:hover:bg-neutral-800 text-ws-on-surface-variant hover:text-ws-on-surface dark:text-slate-400"
              }`}
              title="Zmień kolor kafelki"
            >
              <Palette className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openAnchoredPopup("reminder", e.currentTarget, 268, 250);
              }}
              className={`rounded-full p-1.5 transition-colors cursor-pointer ${
                activePopup === "reminder" || Boolean(localReminderAt)
                  ? "bg-ws-warning-container text-ws-on-warning-container"
                  : "hover:bg-ws-surface-container dark:hover:bg-neutral-800 text-ws-on-surface-variant hover:text-ws-on-surface dark:text-slate-400"
              }`}
              title={
                localReminderAt
                  ? `Przypomnienie: ${formatReminderLabel(localReminderAt)}`
                  : "Ustaw przypomnienie"
              }
            >
              <Bell className="w-3.5 h-3.5" />
            </button>

            <button 
              type="button" 
              onClick={(e) => {
                e.stopPropagation();
                setActivePopup(null);
                setIsHandoffOpen(true);
              }}
              className="hover:bg-ws-surface-container dark:hover:bg-neutral-800 rounded-full p-1.5 text-ws-on-surface-variant hover:text-ws-on-surface dark:text-slate-400 cursor-pointer" 
              title="Przekaż / Udostępnij (Handoff)"
            >
              <Share2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActivePopup(null);
                setIsAgentOSModalOpen(true);
              }}
              className={`rounded-full p-1.5 transition-colors cursor-pointer ${
                isRealEstate
                  ? "bg-ws-primary-container text-ws-primary hover:bg-ws-surface-high"
                  : "hover:bg-ws-primary-container text-ws-on-surface-variant hover:text-ws-primary dark:text-slate-400"
              }`}
              title={
                isSyncedToAgentOS
                  ? "Zsynchronizowano z AgentOS (kliknij, aby otworzyć)"
                  : "Pośrednictwo Nieruchomości → Wyślij do AgentOS"
              }
            >
              <Building2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              disabled={isUploadingImage}
              onClick={(e) => {
                e.stopPropagation();
                setActivePopup(null);
                imageUploadInputRef.current?.click();
              }}
              className="hover:bg-ws-surface-container dark:hover:bg-neutral-800 rounded-full p-1.5 text-ws-on-surface-variant hover:text-ws-on-surface dark:text-slate-400 cursor-pointer disabled:opacity-50"
              title="Dodaj zdjęcie do notatki"
            >
              {isUploadingImage ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-ws-primary" />
              ) : (
                <Image className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              type="button"
              disabled={isArchiving}
              onClick={(e) => {
                e.stopPropagation();
                void handleToggleArchive();
              }}
              className={`rounded-full p-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                note.is_archived
                  ? "bg-ws-primary-container text-ws-primary"
                  : "hover:bg-ws-surface-container dark:hover:bg-neutral-800 text-ws-on-surface-variant hover:text-ws-on-surface dark:text-slate-400"
              }`}
              title={note.is_archived ? "Przywróć z archiwum" : "Archiwizuj notatkę"}
            >
              {isArchiving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-ws-primary" />
              ) : note.is_archived ? (
                <ArchiveRestore className="w-3.5 h-3.5" />
              ) : (
                <Archive className="w-3.5 h-3.5" />
              )}
            </button>

            <button 
              type="button" 
              onClick={(e) => {
                e.stopPropagation();
                openAnchoredPopup("menu", e.currentTarget, 224, 215);
              }}
              className={`rounded-full p-1.5 transition-colors cursor-pointer ${
                activePopup === "menu"
                  ? "bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface"
                  : "hover:bg-ws-surface-container dark:hover:bg-neutral-800 text-ws-on-surface-variant hover:text-ws-on-surface dark:text-slate-400"
              }`}
              title="Więcej opcji"
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>
          </div>

          <span className="inline-flex items-center gap-1 text-xs font-medium text-ws-primary dark:text-blue-300 shrink-0 group-hover:translate-x-0.5 transition-transform">
            <span>Otwórz</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </span>
        </div>
      </div>

      {/* PORTAL: Menu kontekstowe / Paleta kolorów / Przypomnienie — renderowane w document.body z z-[9999], nigdy nie ucinane */}
      {activePopup &&
        popupPos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popupPortalRef}
            style={{
              position: "fixed",
              top: popupPos.top,
              left: popupPos.left,
              transform: popupPos.placement === "top" ? "translateY(-100%)" : undefined,
            }}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="z-[9999] font-body animate-in fade-in zoom-in-95 duration-100"
          >
            {activePopup === "menu" && (
              <div className="w-56 bg-ws-surface-lowest dark:bg-[#22252C] rounded-2xl shadow-xl border border-ws-outline-variant dark:border-neutral-700 py-1.5 overflow-hidden">
                <button
                  type="button"
                  onClick={() => {
                    setActivePopup(null);
                    setIsProjectModalOpen(true);
                  }}
                  className="w-full text-left px-4 py-2 text-sm text-ws-on-surface dark:text-slate-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  <FolderKanban className="w-4 h-4 text-ws-primary shrink-0" />
                  <span>{currentProjectIds.length > 0 ? "Zarządzaj projektami" : "Dołącz do projektów"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActivePopup(null);
                    const newTitle = window.prompt("Podaj nowy tytuł notatki:", note.title || "");
                    if (newTitle !== null) {
                      onUpdateTitle?.(note.id, newTitle);
                    }
                  }}
                  className="w-full text-left px-4 py-2 text-sm text-ws-on-surface dark:text-slate-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  <Type className="w-4 h-4 text-ws-on-surface-variant shrink-0" />
                  <span>Zmień tytuł</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActivePopup(null);
                    const currentLabel =
                      note.note_type === "daily_morning" ||
                      note.note_type === "generic" ||
                      note.note_type === "quick_voice"
                        ? "Szybka Notatka"
                        : note.note_type;
                    const newLabel = window.prompt("Podaj nową etykietę:", currentLabel);
                    if (newLabel !== null && newLabel.trim() !== "") {
                      onUpdateLabel?.(note.id, newLabel.trim());
                    }
                  }}
                  className="w-full text-left px-4 py-2 text-sm text-ws-on-surface dark:text-slate-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  <Tag className="w-4 h-4 text-ws-on-surface-variant shrink-0" />
                  <span>Zmień etykietę</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleToggleArchive()}
                  className="w-full text-left px-4 py-2 text-sm text-ws-on-surface dark:text-slate-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  {note.is_archived ? (
                    <ArchiveRestore className="w-4 h-4 text-ws-on-surface-variant shrink-0" />
                  ) : (
                    <Archive className="w-4 h-4 text-ws-on-surface-variant shrink-0" />
                  )}
                  <span>{note.is_archived ? "Przywróć z archiwum" : "Archiwizuj notatkę"}</span>
                </button>

                <div className="my-1 border-t border-ws-outline-variant/60 dark:border-neutral-800" />

                <button
                  type="button"
                  onClick={() => {
                    setActivePopup(null);
                    onDelete?.(note.id);
                  }}
                  className="w-full text-left px-4 py-2 text-sm text-ws-error hover:bg-ws-error-container/60 dark:hover:bg-rose-950/30 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4 shrink-0" />
                  <span>Usuń notatkę</span>
                </button>
              </div>
            )}

            {activePopup === "color" && (
              <div className="w-[232px] bg-ws-surface-lowest dark:bg-[#22252C] rounded-2xl shadow-xl border border-ws-outline-variant dark:border-neutral-700 p-3 space-y-2">
                <div className="text-[11px] font-medium text-ws-on-surface-variant dark:text-slate-400 px-0.5">
                  Kolor kafelki
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {NOTE_CARD_COLORS.map((opt) => {
                    const isSelected = localColor === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => void handleSelectColor(opt.id)}
                        title={opt.label}
                        style={{ backgroundColor: opt.swatch }}
                        className={`w-9 h-9 rounded-full border flex items-center justify-center transition-transform hover:scale-110 cursor-pointer ${
                          isSelected
                            ? "border-ws-primary ring-2 ring-ws-primary/40"
                            : "border-ws-outline-variant dark:border-neutral-600"
                        }`}
                      >
                        {isSelected && <Check className="w-4 h-4 text-ws-primary" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {activePopup === "reminder" && (
              <div className="w-[268px] bg-ws-surface-lowest dark:bg-[#22252C] rounded-2xl shadow-xl border border-ws-outline-variant dark:border-neutral-700 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-ws-on-surface dark:text-slate-100 flex items-center gap-1.5">
                    <Bell className="w-3.5 h-3.5 text-ws-primary" />
                    <span>Przypomnienie</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setActivePopup(null)}
                    className="p-1 rounded-full hover:bg-ws-surface-container dark:hover:bg-neutral-800 text-ws-on-surface-variant cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Szybkie presety */}
                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      const d = new Date();
                      d.setHours(18, 0, 0, 0);
                      if (d.getTime() < Date.now()) d.setDate(d.getDate() + 1);
                      void handleSaveReminder(d.toISOString());
                    }}
                    className="w-full text-left px-3 py-1.5 rounded-xl text-xs text-ws-on-surface dark:text-slate-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800 flex items-center justify-between cursor-pointer"
                  >
                    <span>Dziś wieczorem</span>
                    <span className="text-ws-on-surface-variant font-wsmono">18:00</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const d = new Date();
                      d.setDate(d.getDate() + 1);
                      d.setHours(9, 0, 0, 0);
                      void handleSaveReminder(d.toISOString());
                    }}
                    className="w-full text-left px-3 py-1.5 rounded-xl text-xs text-ws-on-surface dark:text-slate-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800 flex items-center justify-between cursor-pointer"
                  >
                    <span>Jutro rano</span>
                    <span className="text-ws-on-surface-variant font-wsmono">09:00</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const d = new Date();
                      d.setDate(d.getDate() + 7);
                      d.setHours(9, 0, 0, 0);
                      void handleSaveReminder(d.toISOString());
                    }}
                    className="w-full text-left px-3 py-1.5 rounded-xl text-xs text-ws-on-surface dark:text-slate-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800 flex items-center justify-between cursor-pointer"
                  >
                    <span>Za tydzień</span>
                    <span className="text-ws-on-surface-variant font-wsmono">09:00</span>
                  </button>
                </div>

                {/* Własna data i godzina */}
                <div className="pt-2 border-t border-ws-outline-variant/60 dark:border-neutral-800 space-y-2">
                  <input
                    type="datetime-local"
                    value={reminderDraft}
                    onChange={(e) => setReminderDraft(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900 text-xs text-ws-on-surface dark:text-slate-100 outline-none focus:border-ws-primary"
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!reminderDraft}
                      onClick={() => {
                        if (!reminderDraft) return;
                        const d = new Date(reminderDraft);
                        if (!Number.isNaN(d.getTime())) {
                          void handleSaveReminder(d.toISOString());
                        }
                      }}
                      className="flex-1 px-3 py-1.5 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-xs font-medium cursor-pointer disabled:opacity-45 transition-colors"
                    >
                      Zapisz
                    </button>
                    {localReminderAt && (
                      <button
                        type="button"
                        onClick={() => void handleSaveReminder(null)}
                        className="px-3 py-1.5 rounded-full bg-ws-error-container/70 text-ws-error text-xs font-medium hover:bg-ws-error-container cursor-pointer transition-colors"
                      >
                        Usuń
                      </button>
                    )}
                  </div>
                  {localReminderAt && (
                    <a
                      href={buildGoogleCalendarUrl(note.title || "Notatka KeepGoals", localReminderAt, note.content)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full border border-ws-outline-variant dark:border-neutral-700 hover:bg-ws-surface-low dark:hover:bg-neutral-800 text-xs font-medium text-ws-primary dark:text-blue-300 transition-colors"
                    >
                      <CalendarDays className="w-3.5 h-3.5" />
                      <span>Dodaj do Kalendarza Google</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>,
          document.body
        )}

      {/* Modal wyboru projektów (Multi-select) w portalu */}
      {isProjectModalOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div 
            className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm"
            onClick={(e) => {
              e.stopPropagation();
              setIsProjectModalOpen(false);
            }}
          >
            <div 
              className="bg-white dark:bg-[#202124] rounded-2xl p-5 border border-slate-200 dark:border-slate-700 shadow-xl w-full max-w-sm space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="flex items-center space-x-2">
                  <FolderKanban className="w-5 h-5 text-slate-700 dark:text-slate-300" />
                  <h4 className="font-bold text-sm text-slate-900 dark:text-white">Przypisz do projektów</h4>
                </div>
                <button
                  type="button"
                  onClick={() => setIsProjectModalOpen(false)}
                  className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-lg cursor-pointer"
                >
                  &times;
                </button>
              </div>

              <div className="space-y-1.5 max-h-60 overflow-y-auto">
                <button
                  type="button"
                  onClick={() => {
                    onUpdateProjects?.(note.id, []);
                    onUpdateProject?.(note.id, null);
                  }}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                    currentProjectIds.length === 0 ? "bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white" : "hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-600 dark:text-slate-400"
                  }`}
                >
                  <span>Brak projektów (odepnij wszystkie)</span>
                  {currentProjectIds.length === 0 && <Check className="w-4 h-4 text-slate-700 dark:text-slate-300" />}
                </button>

                {projects.map((p) => {
                  const isSelected = currentProjectIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        let updated: string[];
                        if (isSelected) {
                          updated = currentProjectIds.filter((id) => id !== p.id);
                        } else {
                          updated = [...currentProjectIds, p.id];
                        }
                        if (onUpdateProjects) {
                          onUpdateProjects(note.id, updated);
                        } else if (onUpdateProject) {
                          onUpdateProject(note.id, updated.length > 0 ? updated[0] : null);
                        }
                      }}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                        isSelected ? "bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400" : "hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-700 dark:text-slate-300"
                      }`}
                    >
                      <div className="flex items-center space-x-2">
                        <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: p.color || "#3b82f6" }}></span>
                        <span className="truncate">{p.name}</span>
                      </div>
                      {isSelected && <Check className="w-4 h-4 text-slate-700 dark:text-slate-300" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body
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
        note={note}
        isOpen={isAgentOSModalOpen}
        onClose={() => setIsAgentOSModalOpen(false)}
        onSynced={(updated) => {
          if (updated && onNoteUpdated) onNoteUpdated(updated);
          if (onHandoffSuccess) onHandoffSuccess();
        }}
      />
    </div>
  );
};

export const NoteCardSkeleton: React.FC = () => {
  return (
    <div className="bg-ws-surface-lowest dark:bg-[#1B1D22] rounded-[24px] border border-ws-outline-variant/60 dark:border-neutral-800 p-5 flex flex-col justify-between animate-pulse h-52 w-full">
      <div className="w-full">
        {/* Header Skeleton */}
        <div className="flex justify-between items-center mb-4">
          <div className="h-5 w-28 bg-ws-surface-container dark:bg-neutral-800 rounded-full"></div>
          <div className="h-7 w-7 bg-ws-surface-container dark:bg-neutral-800 rounded-full"></div>
        </div>
        {/* Title Skeleton */}
        <div className="h-5 w-4/5 bg-ws-surface-container dark:bg-neutral-800 rounded-lg mb-3"></div>
        {/* Content Skeleton */}
        <div className="space-y-2">
          <div className="h-3 w-full bg-ws-surface-low dark:bg-neutral-800/80 rounded"></div>
          <div className="h-3 w-5/6 bg-ws-surface-low dark:bg-neutral-800/80 rounded"></div>
          <div className="h-3 w-4/6 bg-ws-surface-low dark:bg-neutral-800/80 rounded"></div>
        </div>
      </div>
    </div>
  );
};
