import React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Play, Image as ImageIcon, Volume2 } from "lucide-react";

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
}) => {
  const isDoc = variant === "document";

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
      if (match) {
        newLines[lineIndex] = `${match[1]}[${currentCompleted ? " " : "x"}]${match[3]}`;
        onChange(newLines.join("\n"));
      }
    };

    return (
      <div className={isDoc ? "space-y-3 font-sans" : "space-y-3 font-sans text-sm"}>
        {blocks.map((block) => {
          if (block.type === "markdown") {
            return (
              <div key={block.key} className="max-w-none">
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

          return (
            <div key={block.key} className={isDoc ? "space-y-0.5 my-2" : "space-y-1.5"}>
              {block.items.map((item) => {
                const indentPx = Math.min(item.indent, 8) * 10;
                if (isDoc) {
                  return (
                    <div
                      key={item.lineIndex}
                      style={indentPx > 0 ? { marginLeft: `${indentPx}px` } : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleItem(item.lineIndex, item.checked);
                      }}
                      className={`group flex items-start gap-3 py-1.5 px-2 -mx-2 rounded-lg transition-colors cursor-pointer select-none hover:bg-neutral-50 dark:hover:bg-neutral-800/40 ${
                        item.checked
                          ? "text-neutral-400 dark:text-neutral-500"
                          : "text-neutral-700 dark:text-neutral-200"
                      }`}
                    >
                      <span
                        role="checkbox"
                        aria-checked={item.checked}
                        className={`mt-[3px] w-[18px] h-[18px] rounded-[5px] flex items-center justify-center shrink-0 border transition-colors ${
                          item.checked
                            ? "bg-ws-primary border-ws-primary text-white"
                            : "bg-ws-surface-lowest dark:bg-neutral-900 border-ws-outline-variant dark:border-neutral-600 group-hover:border-ws-primary"
                        }`}
                      >
                        {item.checked && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                      <span
                        className={`flex-1 text-[15px] leading-[1.65] select-text ${
                          item.checked ? "line-through opacity-75" : ""
                        }`}
                      >
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          urlTransform={urlTransform}
                          components={inlineComponents}
                        >
                          {stripDecorativeEmojis(item.text)}
                        </ReactMarkdown>
                      </span>
                    </div>
                  );
                }

                return (
                  <div
                    key={item.lineIndex}
                    style={indentPx > 0 ? { marginLeft: `${indentPx}px` } : undefined}
                    className={`flex items-start space-x-2.5 group transition-colors ${
                      item.checked
                        ? "text-slate-400 dark:text-slate-500"
                        : "text-slate-700 dark:text-slate-200"
                    }`}
                  >
                    <label
                      onClick={(e) => e.stopPropagation()}
                      className="cursor-pointer mt-0.5 shrink-0"
                    >
                      <input
                        type="checkbox"
                        checked={item.checked}
                        onChange={() => toggleItem(item.lineIndex, item.checked)}
                        className="rounded border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 h-4 w-4 accent-[#20808D] transition-all cursor-pointer"
                      />
                    </label>
                    <span
                      className={`leading-normal flex-1 ${
                        item.checked ? "line-through opacity-75" : ""
                      }`}
                    >
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        urlTransform={urlTransform}
                        components={inlineComponents}
                      >
                        {stripDecorativeEmojis(item.text)}
                      </ReactMarkdown>
                    </span>
                  </div>
                );
              })}
            </div>
          );
        })}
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
