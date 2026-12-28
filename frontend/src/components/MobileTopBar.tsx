import React from "react";
import { Menu, Search, LayoutGrid, List, User } from "lucide-react";
import { useAuth } from "../context/AuthContext";

interface MobileTopBarProps {
  onOpenMenu: () => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  isGridView: boolean;
  onToggleView: () => void;
}

export const MobileTopBar: React.FC<MobileTopBarProps> = ({
  onOpenMenu,
  searchQuery,
  onSearchChange,
  isGridView,
  onToggleView,
}) => {
  const { user } = useAuth();

  return (
    <div className="w-full px-3 pt-[calc(0.625rem+env(safe-area-inset-top))] pb-2.5 md:hidden">
      <div className="bg-ws-surface-lowest dark:bg-[#1B1D22] rounded-full border border-ws-outline-variant dark:border-neutral-800 shadow-xs flex items-center px-3 py-1.5 space-x-2">
        {/* Menu Button */}
        <button
          type="button"
          onClick={onOpenMenu}
          className="p-1.5 text-ws-on-surface-variant dark:text-slate-300 hover:bg-ws-surface-container rounded-full transition-colors"
          aria-label="Otwórz menu"
        >
          <Menu className="w-5 h-5" />
        </button>

        {/* Search Input */}
        <div className="flex-1 flex items-center space-x-2">
          <Search className="w-4 h-4 text-ws-on-surface-variant dark:text-slate-500 flex-shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Wyszukaj notatki"
            className="w-full bg-transparent border-none text-ws-on-surface dark:text-slate-100 placeholder-ws-on-surface-variant/75 dark:placeholder-slate-500 text-sm focus:outline-none focus:ring-0"
          />
        </div>

        {/* View Toggle Button */}
        <button
          type="button"
          onClick={onToggleView}
          className="p-1.5 text-ws-on-surface-variant dark:text-slate-300 hover:bg-ws-surface-container rounded-full transition-colors"
          title={isGridView ? "Widok jednokolumnowy" : "Widok dwukolumnowy"}
        >
          {isGridView ? (
            <List className="w-5 h-5" />
          ) : (
            <LayoutGrid className="w-5 h-5" />
          )}
        </button>

        {/* Avatar */}
        <div className="flex-shrink-0">
          {user?.photoURL ? (
            <img
              src={user.photoURL}
              alt={user.displayName || user.email || "Użytkownik"}
              className="w-8 h-8 rounded-full object-cover border border-slate-200 dark:border-neutral-700"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 flex items-center justify-center font-semibold text-xs border border-slate-200 dark:border-neutral-700">
              {user?.email ? user.email.charAt(0).toUpperCase() : <User className="w-4 h-4" />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
