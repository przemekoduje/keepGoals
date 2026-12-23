import React from "react";
import { CheckSquare, Edit3, Mic, Image as ImageIcon } from "lucide-react";

interface MobileBottomBarProps {
  onNewNote: () => void;
  onNewList?: () => void;
  onNewAudio?: () => void;
  onNewImage?: () => void;
}

export const MobileBottomBar: React.FC<MobileBottomBarProps> = ({
  onNewNote,
  onNewList,
  onNewAudio,
  onNewImage,
}) => {
  return (
    <div className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#1B1D22]/95 backdrop-blur-md border-t border-slate-200 dark:border-neutral-800 min-h-[3.5rem] pb-[env(safe-area-inset-bottom)] flex items-center justify-between px-4 md:hidden shadow-[0_-2px_10px_rgba(0,0,0,0.06)]">
      {/* Quick Tool Icons */}
      <div className="flex items-center space-x-3 text-slate-700 dark:text-slate-300">
        <button
          type="button"
          onClick={onNewNote}
          className="w-11 h-11 inline-flex items-center justify-center hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-full transition-colors cursor-pointer"
          title="Nowa notatka tekstowa"
        >
          <Edit3 className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={onNewList || onNewNote}
          className="w-11 h-11 inline-flex items-center justify-center hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-full transition-colors cursor-pointer"
          title="Nowa lista zadań"
        >
          <CheckSquare className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={onNewImage || onNewNote}
          className="w-11 h-11 inline-flex items-center justify-center hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-full transition-colors cursor-pointer"
          title="Dodaj zdjęcie"
        >
          <ImageIcon className="w-5 h-5" />
        </button>
      </div>

      {/* Primary Floating Action Button (FAB) - Microphone Voice/Video Note */}
      <div className="relative">
        <button
          type="button"
          onClick={onNewAudio || onNewNote}
          className="absolute right-0 bottom-[-6px] w-14 h-14 bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-full shadow-xl border-2 border-white dark:border-neutral-900 flex items-center justify-center hover:scale-105 active:scale-95 transition-transform cursor-pointer"
          aria-label="Nagranie głosowe lub wideo"
          title="Nagranie głosowe lub wideo"
        >
          <Mic className="w-6 h-6" />
        </button>
      </div>
    </div>
  );
};
