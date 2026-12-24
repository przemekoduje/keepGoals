import React, { useEffect, useRef, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { TaskList, TaskItem } from "@tiptap/extension-list";
import Image from "@tiptap/extension-image";
import Placeholder from "@tiptap/extension-placeholder";
import { TableKit } from "@tiptap/extension-table";
import {
  Undo2,
  Redo2,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  List,
  ListOrdered,
  ListTodo,
  Quote,
  Minus,
  Link2,
  Unlink,
  RemoveFormatting,
  ChevronDown,
  Check,
  X,
} from "lucide-react";
import { stripDecorativeEmojis } from "./MarkdownRenderer";

interface RichMarkdownEditorProps {
  value: string;
  onChange: (markdown: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  minHeightClass?: string;
  onSaveShortcut?: () => void;
}

type HeadingStyleOption = {
  id: "paragraph" | "h1" | "h2" | "h3";
  label: string;
  previewClass: string;
};

const HEADING_OPTIONS: HeadingStyleOption[] = [
  { id: "paragraph", label: "Normalny tekst", previewClass: "text-[14px] font-normal" },
  { id: "h1", label: "Nagłówek 1", previewClass: "text-[18px] font-semibold tracking-tight" },
  { id: "h2", label: "Nagłówek 2", previewClass: "text-[16px] font-semibold tracking-tight" },
  { id: "h3", label: "Nagłówek 3", previewClass: "text-[14px] font-semibold" },
];

export const RichMarkdownEditor: React.FC<RichMarkdownEditorProps> = ({
  value,
  onChange,
  placeholder = "Zacznij pisać notatkę...",
  autoFocus = false,
  minHeightClass = "min-h-[440px]",
  onSaveShortcut,
}) => {
  const [styleMenuOpen, setStyleMenuOpen] = useState(false);
  const [linkBarOpen, setLinkBarOpen] = useState(false);
  const [linkUrlDraft, setLinkUrlDraft] = useState("");
  const [, setSelectionTick] = useState(0);

  const styleMenuRef = useRef<HTMLDivElement>(null);
  const linkInputRef = useRef<HTMLInputElement>(null);
  const lastEmittedRef = useRef<string>(value);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSaveShortcut);
  onChangeRef.current = onChange;
  onSaveRef.current = onSaveShortcut;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: {
          openOnClick: false,
          autolink: true,
          HTMLAttributes: {
            rel: "noopener noreferrer",
            target: "_blank",
          },
        },
      }),
      TaskList,
      TaskItem.configure({
        nested: true,
      }),
      Image.configure({
        inline: false,
        allowBase64: true,
      }),
      TableKit.configure({
        table: {
          resizable: false,
        },
      }),
      Placeholder.configure({
        placeholder,
      }),
      Markdown.configure({
        markedOptions: {
          gfm: true,
          breaks: false,
        },
      }),
    ],
    content: stripDecorativeEmojis(value || ""),
    contentType: "markdown",
    autofocus: autoFocus ? "end" : false,
    editorProps: {
      attributes: {
        class: `kg-wysiwyg outline-none ${minHeightClass} px-5 sm:px-7 py-5 sm:py-6 text-ws-on-surface dark:text-neutral-200 font-sans`,
      },
      handleKeyDown: (_view, event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          onSaveRef.current?.();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: ed }) => {
      const md = ed.getMarkdown();
      lastEmittedRef.current = md;
      onChangeRef.current(md);
    },
    onSelectionUpdate: () => {
      setSelectionTick((n) => n + 1);
    },
    onTransaction: () => {
      setSelectionTick((n) => n + 1);
    },
  });

  // Sync external value changes (e.g., if AI updates note while editor is mounted)
  useEffect(() => {
    if (!editor) return;
    if (value !== lastEmittedRef.current) {
      lastEmittedRef.current = value;
      editor.commands.setContent(stripDecorativeEmojis(value || ""), {
        contentType: "markdown",
        emitUpdate: false,
      });
    }
  }, [value, editor]);

  // Close style dropdown on outside click
  useEffect(() => {
    if (!styleMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (styleMenuRef.current && !styleMenuRef.current.contains(e.target as Node)) {
        setStyleMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [styleMenuOpen]);

  useEffect(() => {
    if (linkBarOpen) {
      window.setTimeout(() => linkInputRef.current?.focus(), 0);
    }
  }, [linkBarOpen]);

  if (!editor) return null;

  const currentStyleLabel = editor.isActive("heading", { level: 1 })
    ? "Nagłówek 1"
    : editor.isActive("heading", { level: 2 })
      ? "Nagłówek 2"
      : editor.isActive("heading", { level: 3 })
        ? "Nagłówek 3"
        : "Normalny tekst";

  const applyHeadingStyle = (id: HeadingStyleOption["id"]) => {
    if (id === "paragraph") {
      editor.chain().focus().setParagraph().run();
    } else if (id === "h1") {
      editor.chain().focus().setHeading({ level: 1 }).run();
    } else if (id === "h2") {
      editor.chain().focus().setHeading({ level: 2 }).run();
    } else if (id === "h3") {
      editor.chain().focus().setHeading({ level: 3 }).run();
    }
    setStyleMenuOpen(false);
  };

  const openLinkBar = () => {
    const existingHref = (editor.getAttributes("link")?.href as string) || "";
    setLinkUrlDraft(existingHref);
    setLinkBarOpen((prev) => !prev);
  };

  const applyLink = () => {
    const trimmed = linkUrlDraft.trim();
    if (!trimmed) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
    } else {
      const normalized =
        /^(https?:|mailto:|tel:)/i.test(trimmed) ? trimmed : `https://${trimmed}`;
      editor.chain().focus().extendMarkRange("link").setLink({ href: normalized }).run();
    }
    setLinkBarOpen(false);
  };

  const btnCls = (active?: boolean, disabled?: boolean) =>
    `inline-flex items-center justify-center w-8 h-8 rounded-lg transition-colors select-none ${
      disabled
        ? "text-ws-outline/40 dark:text-neutral-600 cursor-not-allowed"
        : active
          ? "bg-ws-primary-container text-ws-primary dark:bg-[#005BBF]/30 dark:text-blue-200 cursor-pointer"
          : "text-ws-on-surface-variant dark:text-neutral-300 hover:bg-ws-surface-container dark:hover:bg-neutral-800 hover:text-ws-on-surface dark:hover:text-white cursor-pointer"
    }`;

  return (
    <div className="rounded-2xl border border-ws-outline-variant/85 dark:border-neutral-800 bg-ws-surface-lowest dark:bg-[#16171B] shadow-xs overflow-visible">
      {/* Google Docs / Word Style Sticky Toolbar */}
      <div className="sticky top-0 z-20 bg-ws-surface-low/95 dark:bg-[#1B1D22]/95 backdrop-blur-md border-b border-ws-outline-variant/75 dark:border-neutral-800 rounded-t-2xl px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-0.5">
          {/* Undo / Redo */}
          <button
            type="button"
            onClick={() => editor.chain().focus().undo().run()}
            disabled={!editor.can().undo()}
            className={btnCls(false, !editor.can().undo())}
            title="Cofnij (Ctrl/Cmd+Z)"
          >
            <Undo2 className="w-4 h-4 stroke-[1.75]" />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().redo().run()}
            disabled={!editor.can().redo()}
            className={btnCls(false, !editor.can().redo())}
            title="Ponów (Ctrl/Cmd+Shift+Z)"
          >
            <Redo2 className="w-4 h-4 stroke-[1.75]" />
          </button>

          <div className="w-px h-5 bg-ws-outline-variant/70 dark:bg-neutral-700 mx-1.5" />

          {/* Text Style Dropdown (Normal / H1 / H2 / H3) */}
          <div className="relative" ref={styleMenuRef}>
            <button
              type="button"
              onClick={() => setStyleMenuOpen((prev) => !prev)}
              className="inline-flex items-center justify-between gap-2 h-8 px-2.5 min-w-[132px] rounded-lg text-xs font-medium text-ws-on-surface dark:text-neutral-200 hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              title="Styl tekstu"
            >
              <span className="truncate">{currentStyleLabel}</span>
              <ChevronDown className="w-3.5 h-3.5 text-ws-on-surface-variant shrink-0 stroke-[1.75]" />
            </button>

            {styleMenuOpen && (
              <div className="absolute left-0 top-full mt-1.5 w-52 rounded-xl bg-white dark:bg-[#1E2026] border border-ws-outline-variant/85 dark:border-neutral-700 shadow-lg py-1.5 z-30">
                {HEADING_OPTIONS.map((opt) => {
                  const isSelected = currentStyleLabel === opt.label;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => applyHeadingStyle(opt.id)}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-ws-primary-container/60 dark:bg-[#005BBF]/25 text-ws-primary dark:text-blue-200"
                          : "text-ws-on-surface dark:text-neutral-200 hover:bg-ws-surface-low dark:hover:bg-neutral-800"
                      }`}
                    >
                      <span className={opt.previewClass}>{opt.label}</span>
                      {isSelected && <Check className="w-3.5 h-3.5 shrink-0 stroke-[2]" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="w-px h-5 bg-ws-outline-variant/70 dark:bg-neutral-700 mx-1.5" />

          {/* Inline Formatting */}
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleBold().run()}
            className={btnCls(editor.isActive("bold"))}
            title="Pogrubienie (Ctrl/Cmd+B)"
          >
            <Bold className="w-4 h-4 stroke-[1.85]" />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleItalic().run()}
            className={btnCls(editor.isActive("italic"))}
            title="Kursywa (Ctrl/Cmd+I)"
          >
            <Italic className="w-4 h-4 stroke-[1.75]" />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleUnderline().run()}
            className={btnCls(editor.isActive("underline"))}
            title="Podkreślenie (Ctrl/Cmd+U)"
          >
            <Underline className="w-4 h-4 stroke-[1.75]" />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleStrike().run()}
            className={btnCls(editor.isActive("strike"))}
            title="Przekreślenie"
          >
            <Strikethrough className="w-4 h-4 stroke-[1.75]" />
          </button>

          <div className="w-px h-5 bg-ws-outline-variant/70 dark:bg-neutral-700 mx-1.5" />

          {/* Lists */}
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleBulletList().run()}
            className={btnCls(editor.isActive("bulletList"))}
            title="Lista wypunktowana"
          >
            <List className="w-4 h-4 stroke-[1.75]" />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
            className={btnCls(editor.isActive("orderedList"))}
            title="Lista numerowana"
          >
            <ListOrdered className="w-4 h-4 stroke-[1.75]" />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleTaskList().run()}
            className={btnCls(editor.isActive("taskList"))}
            title="Lista zadań (checkboxy)"
          >
            <ListTodo className="w-4 h-4 stroke-[1.75]" />
          </button>

          <div className="w-px h-5 bg-ws-outline-variant/70 dark:bg-neutral-700 mx-1.5" />

          {/* Blocks & Link */}
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
            className={btnCls(editor.isActive("blockquote"))}
            title="Cytat"
          >
            <Quote className="w-4 h-4 stroke-[1.75]" />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().setHorizontalRule().run()}
            className={btnCls(false)}
            title="Linia oddzielająca"
          >
            <Minus className="w-4 h-4 stroke-[1.75]" />
          </button>
          <button
            type="button"
            onClick={openLinkBar}
            className={btnCls(editor.isActive("link") || linkBarOpen)}
            title="Dodaj lub edytuj link"
          >
            <Link2 className="w-4 h-4 stroke-[1.75]" />
          </button>
          {editor.isActive("link") && (
            <button
              type="button"
              onClick={() => {
                editor.chain().focus().extendMarkRange("link").unsetLink().run();
                setLinkBarOpen(false);
              }}
              className={btnCls(false)}
              title="Usuń link"
            >
              <Unlink className="w-4 h-4 stroke-[1.75]" />
            </button>
          )}

          <div className="w-px h-5 bg-ws-outline-variant/70 dark:bg-neutral-700 mx-1.5" />

          <button
            type="button"
            onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}
            className={btnCls(false)}
            title="Wyczyść formatowanie"
          >
            <RemoveFormatting className="w-4 h-4 stroke-[1.75]" />
          </button>
        </div>

        {/* Inline Link Input Bar */}
        {linkBarOpen && (
          <div className="mt-2 pt-2 border-t border-ws-outline-variant/60 dark:border-neutral-800 flex items-center gap-2">
            <input
              ref={linkInputRef}
              type="url"
              value={linkUrlDraft}
              onChange={(e) => setLinkUrlDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  applyLink();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setLinkBarOpen(false);
                }
              }}
              placeholder="Wklej adres URL (np. https://przemokoduje.com)..."
              className="flex-1 h-8 px-3 rounded-lg bg-white dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-xs text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary"
            />
            <button
              type="button"
              onClick={applyLink}
              className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-ws-primary text-white text-xs font-medium hover:bg-[#004A9F] transition-colors cursor-pointer"
            >
              <Check className="w-3.5 h-3.5 stroke-[2]" />
              <span>Zastosuj</span>
            </button>
            <button
              type="button"
              onClick={() => setLinkBarOpen(false)}
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-ws-on-surface-variant hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              title="Zamknij"
            >
              <X className="w-3.5 h-3.5 stroke-[1.75]" />
            </button>
          </div>
        )}
      </div>

      {/* Document Canvas */}
      <EditorContent editor={editor} />
    </div>
  );
};
