import React, { useState, useRef, useLayoutEffect, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, CheckCircle2, ChevronDown, ChevronRight, Play, Image as ImageIcon, Volume2 } from "lucide-react";
import type { Delegation } from "../services/api";

export interface MarkdownMediaLinkPayload {
  type: "video" | "audio" | "image";
  url: string;
  title: string;
}

interface MarkdownRendererProps {
  content: string;
  onChange?: (newContent: string) => void;
  variant?: "card" | "document";
  onImageClick?: (src: string, alt?: string) => void;
  onMediaLinkClick?: (media: MarkdownMediaLinkPayload) => void;
  activeMediaUrl?: string | null;
  groupCompletedItems?: boolean;
  /** Lista delegacji powiązanych z notatką (do oznaczania wykonawcy przy ukończonych zadaniach) */
  delegations?: Delegation[];
  /** Wymagaj potwierdzenia przed odhaczeniem/cofnięciem zadania (chroni przed przypadkowym kliknięciem) */
  confirmCheckboxToggle?: boolean;
}

const DELEGATION_ATTR_RE =
  /\s*\*?\(\s*wykonan[eo]\s+przez\s*:\s*([^)]+?)\s*\)\*?\s*$/i;

function matchesDelegateNamePolish(text: string, delegateName: string): boolean {
  const cleanName = (delegateName || "").trim();
  if (!text || !cleanName) return false;
  const tokens = cleanName
    .split(/[\s@._-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3)
    .slice(0, 2);
  if (tokens.length === 0) return false;
  const escaped = tokens.flatMap((tok) => {
    const low = tok.toLowerCase();
    const stems = [low];
    if (low.length >= 4 && low.endsWith("ek")) stems.push(low.slice(0, -2) + "k");
    if (low.length >= 4 && /[aeioyąę]$/.test(low)) stems.push(low.slice(0, -1));
    return stems.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  });
  try {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}_])(?:${escaped.join("|")})\\p{L}*`, "iu");
    return re.test(text);
  } catch {
    return text.toLowerCase().includes(tokens[0].toLowerCase());
  }
}

function extractDelegationAttribution(
  rawText: string,
  isChecked: boolean,
  delegations?: Delegation[]
): { displayText: string; completedBy: string | null } {
  const clean = stripDecorativeEmojis(rawText);
  const explicitMatch = DELEGATION_ATTR_RE.exec(clean);
  if (explicitMatch) {
    return {
      displayText: clean.slice(0, explicitMatch.index).trim(),
      completedBy: explicitMatch[1].trim(),
    };
  }
  if (isChecked && delegations && delegations.length > 0) {
    const doneDelegations = delegations.filter((d) => d.delegation_status === "done");
    for (const del of doneDelegations) {
      if (del.delegated_to_name && matchesDelegateNamePolish(clean, del.delegated_to_name)) {
        return {
          displayText: clean,
          completedBy: del.delegated_to_name.trim(),
        };
      }
    }
  }
  return { displayText: clean, completedBy: null };
}

function detectMediaLinkType(href: string, label: string): "video" | "audio" | "image" | null {
  const cleanHref = (href || "").split("#")[0].split("?")[0];
  let decodedHref = cleanHref;
  try {
    decodedHref = decodeURIComponent(cleanHref);
  } catch {
    // keep raw path
  }
  const combined = `${decodedHref.toLowerCase()} ${(label || "").toLowerCase()}`;
  if (/\.(mp4|mov|webm|m4v|avi|mkv)(\b|$)/i.test(combined)) return "video";
  if (/\.(mp3|wav|m4a|ogg|aac)(\b|$)/i.test(combined)) return "audio";
  if (/\.(jpg|jpeg|png|webp|gif|heic|heif)(\b|$)/i.test(combined)) return "image";
  return null;
}

const EMOJI_STRIP_REGEX =
  /(?:[\u{1F1E6}-\u{1F1FF}]{2}|(?:[\u{1F000}-\u{1FAFF}\u2600-\u27BF\u231A-\u231B\u23E9-\u23F3\u23F8-\u23FA\u2B05-\u2B07\u2B1B-\u2B1C\u2B50\u2B55]\uFE0F?(?:\u200D[\u{1F000}-\u{1FAFF}\u2600-\u27BF\u231A-\u231B\u23E9-\u23F3\u23F8-\u23FA\u2B05-\u2B07\u2B1B-\u2B1C\u2B50\u2B55]\uFE0F?)*)|[\uFE0F\u20E3])[ \t]*/gu;

/**
 * Strips decorative Unicode emojis/pictographs from rendered Markdown text and
 * headings while preserving line count, indentation, Polish characters,
 * engineering symbols (⌀, °, ², ±, →) and Markdown syntax.
 */
export function stripDecorativeEmojis(text: string): string {
  if (!text) return text;
  const cleaned = text.replace(EMOJI_STRIP_REGEX, "");
  if (cleaned === text) return text;
  return cleaned
    .split("\n")
    .map((line) =>
      line
        .replace(/^(\s*#{1,6})[ \t]+/, "$1 ")
        .replace(/^(\s*(?:[-*+]|\d+\.))[ \t]+/, "$1 ")
        .replace(/^(\s*>)[ \t]+/, "$1 ")
        .replace(/[ \t]+$/, "")
    )
    .join("\n");
}

export interface DocumentHeading {
  level: number;
  text: string;
  id: string;
}

export function slugifyHeading(text: string): string {
  return (
    "sec-" +
    text
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64)
  );
}

export function extractDocumentHeadings(markdown: string): DocumentHeading[] {
  const headings: DocumentHeading[] = [];
  const seenIds = new Map<string, number>();
  const lines = markdown.split("\n");
  let inCodeFence = false;

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    const match = /^(#{1,3})\s+(.+?)\s*#*$/.exec(line);
    if (match) {
      const level = match[1].length;
      const cleanText = stripDecorativeEmojis(
        match[2]
          .replace(/\*\*(.*?)\*\*/g, "$1")
          .replace(/\*(.*?)\*/g, "$1")
          .replace(/`([^`]+)`/g, "$1")
          .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      ).trim();
      if (!cleanText) continue;

      const baseId = slugifyHeading(cleanText);
      const count = seenIds.get(baseId) || 0;
      seenIds.set(baseId, count + 1);
      const id = count === 0 ? baseId : `${baseId}-${count}`;

      headings.push({ level, text: cleanText, id });
    }
  }
  return headings;
}

function getReactNodeText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(getReactNodeText).join("");
  if (React.isValidElement(node)) {
    return getReactNodeText((node.props as { children?: React.ReactNode }).children);
  }
  return "";
}

interface ChecklistItem {
  text: string;
  checked: boolean;
  lineIndex: number;
  indent: number;
}

type ContentBlock =
  | { type: "markdown"; text: string; key: string }
  | { type: "checklist"; items: ChecklistItem[]; key: string };

function parseContentBlocks(content: string): ContentBlock[] {
  const lines = content.split("\n");
  const blocks: ContentBlock[] = [];

  let currentMarkdownLines: string[] = [];
  let currentMarkdownStart = 0;
  let currentChecklist: ChecklistItem[] = [];
  let currentChecklistStart = 0;
  let inCodeFence = false;

  const flushMarkdown = () => {
    if (currentMarkdownLines.length > 0) {
      const text = currentMarkdownLines.join("\n");
      if (text.trim().length > 0) {
        blocks.push({
          type: "markdown",
          text,
          key: `md-${currentMarkdownStart}`,
        });
      }
      currentMarkdownLines = [];
    }
  };

  const flushChecklist = () => {
    if (currentChecklist.length > 0) {
      blocks.push({
        type: "checklist",
        items: currentChecklist,
        key: `cl-${currentChecklistStart}`,
      });
      currentChecklist = [];
    }
  };

  lines.forEach((line, index) => {
    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence;
    }

    if (!inCodeFence) {
      const checklistMatch = /^(\s*)[-*]\s+\[([ xX])\]\s*(.*)$/.exec(line);
      if (checklistMatch) {
        flushMarkdown();
        if (currentChecklist.length === 0) {
          currentChecklistStart = index;
        }
        currentChecklist.push({
          indent: checklistMatch[1].length,
          checked: checklistMatch[2].toLowerCase() === "x",
          text: checklistMatch[3],
          lineIndex: index,
        });
        return;
      }
    }

    if (
      currentChecklist.length > 0 &&
      line.trim() === "" &&
      index + 1 < lines.length &&
      /^(\s*)[-*]\s+\[([ xX])\]\s*/.test(lines[index + 1])
    ) {
      return;
    }

    flushChecklist();
    if (currentMarkdownLines.length === 0) {
      currentMarkdownStart = index;
    }
    currentMarkdownLines.push(line);
  });

  flushChecklist();
  flushMarkdown();

  return blocks;
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({
  content,
  onChange,
  variant = "card",
  onImageClick,
  onMediaLinkClick,
  activeMediaUrl,
  groupCompletedItems = true,
  delegations,
  confirmCheckboxToggle = true,
}) => {
  const isDoc = variant === "document";

  const [isCompletedExpanded, setIsCompletedExpanded] = useState(true);
  const [settlingChecked, setSettlingChecked] = useState<Set<number>>(() => new Set());
  const [animatingLine, setAnimatingLine] = useState<number | null>(null);
  const [completedPulse, setCompletedPulse] = useState(false);
  const [pendingToggle, setPendingToggle] = useState<{
    lineIndex: number;
    currentCompleted: boolean;
    taskText: string;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map());
  const movingFlipKeyRef = useRef<string | null>(null);
  const settleTimersRef = useRef<Map<number, number>>(new Map());
  const cleanupTimersRef = useRef<number[]>([]);
  const isCompletedExpandedRef = useRef(isCompletedExpanded);
  isCompletedExpandedRef.current = isCompletedExpanded;

  useEffect(() => {
    const settleTimers = settleTimersRef.current;
    const cleanupTimers = cleanupTimersRef.current;
    return () => {
      settleTimers.forEach((id) => window.clearTimeout(id));
      settleTimers.clear();
      cleanupTimers.forEach((id) => window.clearTimeout(id));
      cleanupTimers.length = 0;
    };
  }, []);

  const captureFlipRects = useCallback((movingKey?: string | null) => {
    const map = new Map<string, DOMRect>();
    const container = containerRef.current;
    if (container) {
      container.querySelectorAll<HTMLElement>("[data-flip-key]").forEach((el) => {
        const key = el.dataset.flipKey;
        if (key) {
          map.set(key, el.getBoundingClientRect());
        }
      });
    }
    prevRectsRef.current = map;
    movingFlipKeyRef.current = movingKey ?? null;
  }, []);

  useLayoutEffect(() => {
    const prevRects = prevRectsRef.current;
    const container = containerRef.current;
    if (prevRects.size === 0 || !container) return;

    const movingKey = movingFlipKeyRef.current;
    prevRectsRef.current = new Map();
    movingFlipKeyRef.current = null;

    const animated: Array<{ el: HTMLElement; isMoving: boolean }> = [];
    const fadedIn: HTMLElement[] = [];

    container.querySelectorAll<HTMLElement>("[data-flip-key]").forEach((el) => {
      const key = el.dataset.flipKey;
      if (!key) return;

      const prev = prevRects.get(key);
      if (!prev) {
        if (key === "wykonano-header") {
          el.style.transition = "none";
          el.style.opacity = "0";
          el.style.transform = "translate3d(0, -8px, 0)";
          fadedIn.push(el);
        }
        return;
      }

      const next = el.getBoundingClientRect();
      const dy = prev.top - next.top;
      const dx = prev.left - next.left;
      if (Math.abs(dy) < 0.5 && Math.abs(dx) < 0.5) return;

      const isMoving = key === movingKey;
      el.style.transition = "none";
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      if (isMoving) {
        el.style.position = "relative";
        el.style.zIndex = "20";
      }
      animated.push({ el, isMoving });
    });

    if (animated.length === 0 && fadedIn.length === 0) return;

    // Synchronously flush start transforms so CSS Transitions always animate reliably across Chrome & Safari
    void container.offsetHeight;

    animated.forEach(({ el, isMoving }) => {
      el.style.transition = isMoving
        ? "transform 440ms cubic-bezier(0.22, 1, 0.36, 1)"
        : "transform 340ms cubic-bezier(0.22, 1, 0.36, 1)";
      el.style.transform = "translate3d(0, 0, 0)";
    });

    fadedIn.forEach((el) => {
      el.style.transition =
        "opacity 280ms ease-out, transform 320ms cubic-bezier(0.22, 1, 0.36, 1)";
      el.style.opacity = "1";
      el.style.transform = "translate3d(0, 0, 0)";
    });

    const timerId = window.setTimeout(() => {
      animated.forEach(({ el }) => {
        el.style.transition = "";
        el.style.transform = "";
        el.style.zIndex = "";
        el.style.position = "";
      });
      fadedIn.forEach((el) => {
        el.style.transition = "";
        el.style.opacity = "";
        el.style.transform = "";
      });
      setAnimatingLine(null);
    }, 480);

    cleanupTimersRef.current.push(timerId);
  }, [content, settlingChecked, isCompletedExpanded]);

  // Track duplicate heading IDs consistently across blocks within a single render pass
  const headingIdCounts = new Map<string, number>();
  const nextHeadingId = (children: React.ReactNode) => {
    const rawText = getReactNodeText(children).trim();
    const baseId = slugifyHeading(rawText);
    const count = headingIdCounts.get(baseId) || 0;
    headingIdCounts.set(baseId, count + 1);
    return count === 0 ? baseId : `${baseId}-${count}`;
  };

  const urlTransform = (url: string) => {
    if (url.startsWith("data:")) return url;
    try {
      const scheme = url.split(":")[0].toLowerCase();
      if (["http", "https", "mailto", "tel"].includes(scheme)) {
        return url;
      }
    } catch {
      // ignore parsing errors
    }
    return "";
  };

  const markdownComponents = isDoc
    ? {
        h1: ({ children, ...props }: any) => (
          <h1
            id={nextHeadingId(children)}
            className="font-headline text-xl sm:text-2xl font-semibold text-ws-on-surface dark:text-neutral-50 mt-8 mb-3 tracking-[-0.2px] first:mt-0 scroll-mt-6"
            {...props}
          >
            {children}
          </h1>
        ),
        h2: ({ children, ...props }: any) => (
          <h2
            id={nextHeadingId(children)}
            className="font-headline text-lg sm:text-[20px] font-semibold text-ws-on-surface dark:text-neutral-100 mt-7 mb-2.5 pt-5 border-t border-ws-outline-variant/60 dark:border-neutral-800/80 tracking-[-0.15px] first:mt-0 first:pt-0 first:border-t-0 scroll-mt-6"
            {...props}
          >
            {children}
          </h2>
        ),
        h3: ({ children, ...props }: any) => (
          <h3
            id={nextHeadingId(children)}
            className="font-headline text-[15px] sm:text-base font-semibold text-ws-on-surface dark:text-neutral-200 mt-5 mb-2 first:mt-0 scroll-mt-6"
            {...props}
          >
            {children}
          </h3>
        ),
        h4: ({ children, ...props }: any) => (
          <h4
            className="text-sm font-semibold text-ws-on-surface-variant dark:text-neutral-300 mt-4 mb-1.5"
            {...props}
          >
            {children}
          </h4>
        ),
        p: ({ ...props }: any) => (
          <p
            className="text-[15px] leading-[1.7] text-ws-on-surface dark:text-neutral-300 mb-3.5 last:mb-0"
            {...props}
          />
        ),
        img: ({ src, alt, ...props }: any) => (
          <figure className="my-4">
            <img
              src={src}
              alt={alt || "Zdjęcie z notatki"}
              onClick={(e) => {
                if (onImageClick && src) {
                  e.stopPropagation();
                  onImageClick(src, alt);
                }
              }}
              className={`max-w-full max-h-[420px] w-auto h-auto rounded-2xl border border-ws-outline-variant/80 dark:border-neutral-800 bg-ws-surface-low dark:bg-neutral-900 object-contain ${
                onImageClick
                  ? "cursor-zoom-in hover:border-ws-primary/60 transition-colors"
                  : ""
              }`}
              loading="lazy"
              {...props}
            />
            {alt && alt.trim() && alt.trim().toLowerCase() !== "image" && (
              <figcaption className="mt-1.5 text-xs text-ws-on-surface-variant dark:text-neutral-400">
                {alt}
              </figcaption>
            )}
          </figure>
        ),
        ul: ({ ...props }: any) => (
          <ul
            className="list-disc pl-5 mb-3.5 space-y-1.5 text-[15px] leading-[1.7] text-ws-on-surface dark:text-neutral-300 marker:text-ws-outline dark:marker:text-neutral-500"
            {...props}
          />
        ),
        ol: ({ ...props }: any) => (
          <ol
            className="list-decimal pl-5 mb-3.5 space-y-1.5 text-[15px] leading-[1.7] text-ws-on-surface dark:text-neutral-300 marker:text-ws-outline dark:marker:text-neutral-500"
            {...props}
          />
        ),
        li: ({ ...props }: any) => (
          <li className="text-ws-on-surface dark:text-neutral-300 pl-0.5" {...props} />
        ),
        blockquote: ({ ...props }: any) => (
          <blockquote
            className="my-4 pl-4 py-1.5 border-l-2 border-ws-primary bg-ws-surface-low/80 dark:bg-neutral-900/40 rounded-r-xl text-ws-on-surface-variant dark:text-neutral-400"
            {...props}
          />
        ),
        hr: ({ ...props }: any) => (
          <hr className="my-6 border-ws-outline-variant/70 dark:border-neutral-800" {...props} />
        ),
        table: ({ ...props }: any) => (
          <div className="my-4 overflow-x-auto rounded-2xl border border-ws-outline-variant/80 dark:border-neutral-800">
            <table className="w-full text-sm text-left border-collapse" {...props} />
          </div>
        ),
        thead: ({ ...props }: any) => (
          <thead
            className="bg-ws-surface-low dark:bg-neutral-900 text-xs font-medium text-ws-on-surface-variant dark:text-neutral-400 border-b border-ws-outline-variant/80 dark:border-neutral-800"
            {...props}
          />
        ),
        th: ({ ...props }: any) => (
          <th className="px-4 py-2.5 font-semibold" {...props} />
        ),
        td: ({ ...props }: any) => (
          <td
            className="px-4 py-2.5 border-t border-ws-outline-variant/50 dark:border-neutral-800/80 text-ws-on-surface dark:text-neutral-300"
            {...props}
          />
        ),
        code: ({ inline, className, children, ...props }: any) => {
          const isBlock = Boolean(className?.includes("language-")) || inline === false;
          if (isBlock) {
            return (
              <code
                className="block p-4 my-4 rounded-2xl bg-[#191C23] text-neutral-100 text-[13px] font-wsmono overflow-x-auto leading-relaxed border border-neutral-800"
                {...props}
              >
                {children}
              </code>
            );
          }
          return (
            <code
              className="px-1.5 py-0.5 rounded-md bg-ws-surface-container dark:bg-neutral-800 text-[13px] font-wsmono text-ws-on-surface dark:text-neutral-200"
              {...props}
            >
              {children}
            </code>
          );
        },
        a: ({ href, children, ...props }: any) => {
          const linkText = getReactNodeText(children).trim();
          const mediaType = href ? detectMediaLinkType(href, linkText) : null;
          if (mediaType && onMediaLinkClick && href) {
            const isActive = Boolean(activeMediaUrl && activeMediaUrl === href);
            return (
              <a
                href={href}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onMediaLinkClick({
                    type: mediaType,
                    url: href,
                    title: linkText || "Materiał z przeglądu",
                  });
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[13px] font-medium align-middle transition-colors cursor-pointer no-underline ${
                  isActive
                    ? "bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-on-primary-container dark:text-blue-200 ring-1 ring-ws-primary/35"
                    : "bg-ws-surface-low dark:bg-neutral-800/80 text-ws-primary dark:text-blue-300 border border-ws-outline-variant/80 dark:border-neutral-700 hover:bg-ws-primary-container/60 dark:hover:bg-[#005BBF]/20 hover:border-ws-primary/40"
                }`}
                title="Otwórz w podglądzie w prawym panelu (bez opuszczania strony)"
                {...props}
              >
                {mediaType === "video" ? (
                  <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                ) : mediaType === "audio" ? (
                  <Volume2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="font-wsmono text-xs">{children}</span>
              </a>
            );
          }
          return (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="text-ws-primary dark:text-blue-300 font-medium hover:underline underline-offset-2 transition-colors"
              {...props}
            >
              {children}
            </a>
          );
        },
        strong: ({ ...props }: any) => (
          <strong className="font-semibold text-ws-on-surface dark:text-neutral-50" {...props} />
        ),
        input: ({ ...props }: any) => {
          if (props.type === "checkbox") {
            return (
              <input
                type="checkbox"
                checked={props.checked}
                disabled
                className="rounded border-ws-outline-variant text-ws-primary dark:border-neutral-600 h-4 w-4 mr-2 accent-ws-primary align-middle"
                {...props}
              />
            );
          }
          return <input {...props} />;
        },
      }
    : {
        h1: ({ ...props }: any) => (
          <h1
            className="text-lg font-semibold text-slate-800 dark:text-slate-100 mt-4 mb-2 tracking-tight first:mt-0"
            {...props}
          />
        ),
        h2: ({ ...props }: any) => (
          <h2
            className="text-base font-medium text-slate-800 dark:text-slate-100 mt-3 mb-2 tracking-tight first:mt-0"
            {...props}
          />
        ),
        h3: ({ ...props }: any) => (
          <h3
            className="text-sm font-medium text-slate-800 dark:text-slate-100 mt-2 mb-1 tracking-tight first:mt-0"
            {...props}
          />
        ),
        p: ({ ...props }: any) => (
          <p className="mb-3 text-slate-700 dark:text-slate-300 last:mb-0" {...props} />
        ),
        img: ({ ...props }: any) => (
          <img
            className="max-w-full h-auto rounded-xl shadow-sm border border-slate-100 dark:border-slate-700 my-3"
            loading="lazy"
            {...props}
          />
        ),
        ul: ({ ...props }: any) => (
          <ul className="list-disc pl-5 mb-3 space-y-1" {...props} />
        ),
        ol: ({ ...props }: any) => (
          <ol className="list-decimal pl-5 mb-3 space-y-1" {...props} />
        ),
        li: ({ ...props }: any) => (
          <li className="text-slate-700 dark:text-slate-300 mb-1" {...props} />
        ),
        input: ({ ...props }: any) => {
          if (props.type === "checkbox") {
            return (
              <input
                type="checkbox"
                checked={props.checked}
                disabled
                className="rounded-[6px] border-slate-300 text-slate-900 dark:border-slate-600 h-4 w-4 mr-2 accent-slate-900 dark:accent-slate-100 align-middle"
                {...props}
              />
            );
          }
          return <input {...props} />;
        },
        strong: ({ ...props }: any) => (
          <strong className="font-semibold text-slate-800 dark:text-slate-100" {...props} />
        ),
      };

  const inlineComponents = {
    p: ({ children }: any) => <>{children}</>,
    strong: ({ ...props }: any) => (
      <strong
        className={
          isDoc
            ? "font-semibold text-neutral-900 dark:text-neutral-50"
            : "font-semibold text-slate-800 dark:text-slate-100"
        }
        {...props}
      />
    ),
    a: ({ ...props }: any) => (
      <a
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="text-[#20808D] dark:text-[#2AB3C6] hover:underline underline-offset-2"
        {...props}
      />
    ),
    code: ({ ...props }: any) => (
      <code
        className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[0.88em] font-mono"
        {...props}
      />
    ),
  };

  const hasChecklist = /^\s*[-*]\s+\[[ xX]\]/m.test(content);

  if (hasChecklist && onChange) {
    const lines = content.split("\n");
    const blocks = parseContentBlocks(content);

    const toggleItem = (lineIndex: number, currentCompleted: boolean) => {
      const newLines = [...lines];
      const match = /^(\s*[-*]\s+)\[([ xX])\](\s*.*)$/.exec(lines[lineIndex]);
      if (!match) return;

      const nextCompleted = !currentCompleted;
      const bodyPart = nextCompleted ? match[3] : match[3].replace(DELEGATION_ATTR_RE, "");
      newLines[lineIndex] = `${match[1]}[${nextCompleted ? "x" : " "}]${bodyPart}`;
      const nextContent = newLines.join("\n");

      if (!groupCompletedItems) {
        onChange(nextContent);
        return;
      }

      const existingTimer = settleTimersRef.current.get(lineIndex);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
        settleTimersRef.current.delete(lineIndex);
      }

      if (nextCompleted) {
        // Brief in-place strike-through beat, then FLIP-glide down into "Wykonano"
        setSettlingChecked((prev) => {
          const next = new Set(prev);
          next.add(lineIndex);
          return next;
        });
        onChange(nextContent);

        const settleId = window.setTimeout(() => {
          settleTimersRef.current.delete(lineIndex);
          captureFlipRects(`item-${lineIndex}`);
          setAnimatingLine(lineIndex);
          setSettlingChecked((prev) => {
            if (!prev.has(lineIndex)) return prev;
            const next = new Set(prev);
            next.delete(lineIndex);
            return next;
          });
          if (!isCompletedExpandedRef.current) {
            setCompletedPulse(true);
            const pulseId = window.setTimeout(() => setCompletedPulse(false), 360);
            cleanupTimersRef.current.push(pulseId);
          }
        }, 210);
        settleTimersRef.current.set(lineIndex, settleId);
      } else {
        // If unchecked during the 210ms beat, cancel in-place; otherwise FLIP-glide back up
        if (settlingChecked.has(lineIndex)) {
          setSettlingChecked((prev) => {
            const next = new Set(prev);
            next.delete(lineIndex);
            return next;
          });
          onChange(nextContent);
        } else {
          captureFlipRects(`item-${lineIndex}`);
          setAnimatingLine(lineIndex);
          onChange(nextContent);
        }
      }
    };

    const completedItems: ChecklistItem[] = [];
    let lastChecklistBlockIndex = -1;
    blocks.forEach((block, idx) => {
      if (block.type === "checklist") {
        lastChecklistBlockIndex = idx;
        if (groupCompletedItems) {
          block.items.forEach((item) => {
            if (item.checked && !settlingChecked.has(item.lineIndex)) {
              completedItems.push(item);
            }
          });
        }
      }
    });

    const requestToggleItem = (lineIndex: number, currentCompleted: boolean, rawText: string) => {
      if (!confirmCheckboxToggle) {
        toggleItem(lineIndex, currentCompleted);
        return;
      }
      const { displayText } = extractDelegationAttribution(rawText, currentCompleted, delegations);
      const plainText = displayText
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/\*([^*]+)\*/g, "$1")
        .replace(/`([^`]+)`/g, "$1")
        .trim();
      setPendingToggle({
        lineIndex,
        currentCompleted,
        taskText: plainText || "Wybrane zadanie",
      });
    };

    const renderChecklistItem = (item: ChecklistItem, inCompletedSection: boolean) => {
      const indentPx = inCompletedSection ? 0 : Math.min(item.indent, 8) * 10;
      const isFlightHighlight = animatingLine === item.lineIndex;
      const flipKey = `item-${item.lineIndex}`;
      const { displayText, completedBy } = extractDelegationAttribution(
        item.text,
        item.checked,
        delegations
      );

      if (isDoc) {
        return (
          <div
            key={item.lineIndex}
            data-flip-key={flipKey}
            style={indentPx > 0 ? { marginLeft: `${indentPx}px` } : undefined}
            onClick={(e) => {
              e.stopPropagation();
              requestToggleItem(item.lineIndex, item.checked, item.text);
            }}
            className={`group flex items-start gap-3 py-1.5 px-2 -mx-2 rounded-lg transition-colors duration-200 cursor-pointer select-none will-change-transform ${
              isFlightHighlight
                ? "bg-ws-primary-container/45 dark:bg-[#005BBF]/20"
                : "hover:bg-neutral-50 dark:hover:bg-neutral-800/40"
            } text-neutral-800 dark:text-neutral-100`}
          >
            <span
              role="checkbox"
              aria-checked={item.checked}
              className={`mt-[3px] w-[18px] h-[18px] rounded-[5px] flex items-center justify-center shrink-0 border transition-all duration-200 ${
                item.checked
                  ? "bg-ws-primary border-ws-primary text-white scale-100"
                  : "bg-ws-surface-lowest dark:bg-neutral-900 border-ws-outline-variant dark:border-neutral-600 group-hover:border-ws-primary"
              }`}
            >
              {item.checked && <Check className="w-3 h-3 stroke-[3]" />}
            </span>
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-baseline gap-2">
                {item.checked && (
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[10px] font-bold tracking-wider uppercase shrink-0">
                    DONE
                  </span>
                )}
                <span className="block flex-1 min-w-0 text-[15px] leading-[1.65] select-text">
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    urlTransform={urlTransform}
                    components={inlineComponents}
                  >
                    {displayText}
                  </ReactMarkdown>
                </span>
              </div>
              {item.checked && completedBy && (
                <span className="mt-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-900/60 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 no-underline">
                  <CheckCircle2 className="w-3 h-3 stroke-[2]" />
                  <span>Wykonane przez: {completedBy}</span>
                </span>
              )}
            </div>
          </div>
        );
      }

      return (
        <div
          key={item.lineIndex}
          data-flip-key={flipKey}
          style={indentPx > 0 ? { marginLeft: `${indentPx}px` } : undefined}
          className={`flex items-start space-x-2.5 group rounded-md transition-colors duration-200 will-change-transform ${
            isFlightHighlight ? "bg-ws-primary-container/40 dark:bg-[#005BBF]/20" : ""
          } text-slate-700 dark:text-slate-200`}
        >
          <label
            onClick={(e) => e.stopPropagation()}
            className="cursor-pointer mt-0.5 shrink-0"
          >
            <input
              type="checkbox"
              checked={item.checked}
              onChange={() => requestToggleItem(item.lineIndex, item.checked, item.text)}
              className="rounded border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 h-4 w-4 accent-[#20808D] transition-all cursor-pointer"
            />
          </label>
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-baseline gap-1.5">
              {item.checked && (
                <span className="inline-flex items-center px-1.5 py-0 rounded bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[9px] font-bold tracking-wider uppercase shrink-0">
                  DONE
                </span>
              )}
              <span className="block flex-1 min-w-0 leading-normal">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  urlTransform={urlTransform}
                  components={inlineComponents}
                >
                  {displayText}
                </ReactMarkdown>
              </span>
            </div>
            {item.checked && completedBy && (
              <span className="mt-0.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-900/60 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 no-underline">
                <CheckCircle2 className="w-2.5 h-2.5 stroke-[2]" />
                <span>Wykonane przez: {completedBy}</span>
              </span>
            )}
          </div>
        </div>
      );
    };

    const renderCompletedSection = () => {
      if (!groupCompletedItems || completedItems.length === 0) return null;

      return (
        <div
          key="wykonano-section"
          className={isDoc ? "mt-5" : "mt-3"}
        >
          <div
            data-flip-key="wykonano-header"
            className={`will-change-transform ${
              isDoc
                ? "pt-4 border-t border-ws-outline-variant/60 dark:border-neutral-800/80"
                : "pt-2.5 border-t border-ws-outline-variant/50 dark:border-neutral-800/70"
            }`}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                captureFlipRects(null);
                setIsCompletedExpanded((prev) => !prev);
              }}
              className={`inline-flex items-center gap-1.5 text-ws-on-surface-variant dark:text-neutral-400 hover:text-ws-on-surface dark:hover:text-neutral-200 transition-colors cursor-pointer select-none ${
                isDoc ? "text-xs font-semibold uppercase tracking-wider mb-2" : "text-[11px] font-medium mb-1.5"
              }`}
            >
              {isCompletedExpanded ? (
                <ChevronDown className={isDoc ? "w-4 h-4 stroke-[1.75]" : "w-3.5 h-3.5 stroke-[1.75]"} />
              ) : (
                <ChevronRight className={isDoc ? "w-4 h-4 stroke-[1.75]" : "w-3.5 h-3.5 stroke-[1.75]"} />
              )}
              <span>Wykonano</span>
              <span
                className={`inline-flex items-center justify-center rounded-full bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-neutral-300 tabular-nums transition-transform duration-200 ${
                  isDoc ? "px-2 py-0.5 text-[11px] font-semibold" : "px-1.5 py-0 text-[10px] font-medium"
                } ${completedPulse ? "scale-125 bg-ws-primary-container text-ws-primary" : "scale-100"}`}
              >
                {completedItems.length}
              </span>
            </button>
          </div>

          {isCompletedExpanded && (
            <div className={isDoc ? "space-y-0.5" : "space-y-1.5"}>
              {completedItems.map((item) => renderChecklistItem(item, true))}
            </div>
          )}
        </div>
      );
    };

    return (
      <div
        ref={containerRef}
        className={isDoc ? "space-y-3 font-sans" : "space-y-3 font-sans text-sm"}
      >
        {blocks.map((block, idx) => {
          if (block.type === "markdown") {
            return (
              <div
                key={block.key}
                data-flip-key={block.key}
                className="max-w-none will-change-transform"
              >
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  urlTransform={urlTransform}
                  components={markdownComponents}
                >
                  {stripDecorativeEmojis(block.text)}
                </ReactMarkdown>
              </div>
            );
          }

          const visibleItems = groupCompletedItems
            ? block.items.filter(
                (item) => !item.checked || settlingChecked.has(item.lineIndex)
              )
            : block.items;

          return (
            <React.Fragment key={block.key}>
              {visibleItems.length > 0 && (
                <div className={isDoc ? "space-y-0.5 my-2" : "space-y-1.5"}>
                  {visibleItems.map((item) => renderChecklistItem(item, false))}
                </div>
              )}
              {idx === lastChecklistBlockIndex && renderCompletedSection()}
            </React.Fragment>
          );
        })}

        {pendingToggle &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              className="fixed inset-0 z-[120] bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
              onClick={(e) => {
                e.stopPropagation();
                setPendingToggle(null);
              }}
            >
              <div
                className="w-full max-w-sm rounded-3xl bg-ws-surface-lowest dark:bg-[#1B1D22] border border-ws-outline-variant/80 dark:border-neutral-800 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-5 shadow-2xl space-y-4"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="space-y-1.5">
                  <h3 className="font-headline text-base font-semibold text-ws-on-surface dark:text-neutral-100">
                    {pendingToggle.currentCompleted
                      ? "Cofnąć wykonanie zadania?"
                      : "Oznaczyć zadanie jako wykonane?"}
                  </h3>
                  <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/60 dark:border-neutral-800 rounded-2xl px-3.5 py-2.5 leading-relaxed line-clamp-3">
                    {pendingToggle.taskText}
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingToggle(null)}
                    className="px-4 py-2.5 rounded-full text-xs sm:text-sm font-medium text-ws-on-surface-variant hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                  >
                    Anuluj
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = pendingToggle;
                      setPendingToggle(null);
                      toggleItem(target.lineIndex, target.currentCompleted);
                    }}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-ws-on-surface dark:bg-white text-white dark:text-neutral-900 text-xs sm:text-sm font-semibold active:scale-95 transition-transform cursor-pointer"
                  >
                    <Check className="w-4 h-4 stroke-[2]" />
                    <span>
                      {pendingToggle.currentCompleted ? "Tak, przywróć" : "Tak, wykonane"}
                    </span>
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )}
      </div>
    );
  }

  return (
    <div
      className={
        isDoc
          ? "max-w-none font-sans"
          : "prose dark:prose-invert max-w-none text-sm leading-relaxed font-sans"
      }
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={urlTransform}
        components={markdownComponents}
      >
        {stripDecorativeEmojis(content)}
      </ReactMarkdown>
    </div>
  );
};
