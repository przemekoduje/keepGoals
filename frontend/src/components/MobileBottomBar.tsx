import React from "react";
import {
  CheckSquare,
  ClipboardPlus,
  Edit3,
  Image as ImageIcon,
  Mic,
  PenLine,
  Video,
} from "lucide-react";

export type MobileComposeAction =
  | "text"
  | "list"
  | "drawing"
  | "image"
  | "inspection"
  | "live_video";

interface MobileBottomBarProps {
  onCompose: (action: MobileComposeAction) => void;
  onNewAudio: () => void;
}

export const MobileBottomBar: React.FC<MobileBottomBarProps> = ({
  onCompose,
  onNewAudio,
}) => {
  const iconBtnCls =
    "w-10 h-10 inline-flex items-center justify-center text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-neutral-800 active:scale-95 rounded-full transition-all cursor-pointer";

  return (
    <div className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#1B1D22]/95 backdrop-blur-md border-t border-slate-200 dark:border-neutral-800 min-h-[3.75rem] pb-[env(safe-area-inset-bottom)] flex items-center justify-between gap-2 px-3 md:hidden shadow-[0_-2px_10px_rgba(0,0,0,0.06)]">
      {/* Pełny zestaw narzędzi szybkiego tworzenia notatek (przeniesiony z górnego paska) */}
      <div className="flex-1 flex items-center justify-between max-w-[285px]">
        <button
          type="button"
          onClick={() => onCompose("text")}
          className={iconBtnCls}
          aria-label="Nowa notatka tekstowa"
          title="Nowa notatka tekstowa"
        >
          <Edit3 className="w-[19px] h-[19px]" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => onCompose("list")}
          className={iconBtnCls}
          aria-label="Nowa lista zadań"
          title="Nowa lista zadań"
        >
          <CheckSquare className="w-[19px] h-[19px]" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => onCompose("drawing")}
          className={iconBtnCls}
          aria-label="Nowy szkic odręczny"
          title="Nowy szkic odręczny"
        >
          <PenLine className="w-[19px] h-[19px]" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => onCompose("image")}
          className={iconBtnCls}
          aria-label="Nowa notatka ze zdjęciem"
          title="Nowa notatka ze zdjęciem"
        >
          <ImageIcon className="w-[19px] h-[19px]" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => onCompose("inspection")}
          className={iconBtnCls}
          aria-label="Własna notatka z przeglądu budowlanego"
          title="Przegląd budowlany (własna notatka)"
        >
          <ClipboardPlus className="w-[19px] h-[19px]" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => onCompose("live_video")}
          className={iconBtnCls}
          aria-label="Gemini Live — Inspekcja Wideo"
          title="Gemini Live • Inspekcja Wideo"
        >
          <Video className="w-[19px] h-[19px]" strokeWidth={1.75} />
        </button>
      </div>

      {/* Primary Floating Action Button (FAB) - Szybka notatka głosowa */}
      <div className="relative shrink-0 w-14 h-10">
        <button
          type="button"
          onClick={onNewAudio}
          className="absolute right-0 -top-4 w-14 h-14 bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-full shadow-xl border-2 border-white dark:border-neutral-900 flex items-center justify-center hover:scale-105 active:scale-95 transition-transform cursor-pointer"
          aria-label="Szybka notatka głosowa"
          title="Szybka notatka głosowa"
        >
          <Mic className="w-6 h-6" strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
};
