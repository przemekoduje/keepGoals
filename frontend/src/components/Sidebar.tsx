import React, { useState, useRef, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  FolderKanban,
  Globe,
  Lightbulb,
  LogOut,
  Settings,
  Shield,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  UserCircle2,
} from 'lucide-react';
import { KeepGoalsMark } from './KeepGoalsLogo';
import { fetchUserQuota, type UserQuotaStatus } from '../services/api';

const ADMIN_EMAILS = new Set(['przemek.rakotny@gmail.com', 'przemokoduje@gmail.com']);

interface SidebarProps {
  onNavigate?: () => void;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ onNavigate, isCollapsed = false, onToggleCollapse }) => {
  const { user, logout } = useAuth();
  const [quota, setQuota] = useState<UserQuotaStatus | null>(null);
  const [isHovered, setIsHovered] = useState(false);
  const [ignoreHover, setIgnoreHover] = useState(false);
  const enterTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isDesktop = Boolean(onToggleCollapse);
  const showFull = !isCollapsed || isHovered;
  const isFloatingOverlay = isDesktop && isCollapsed && isHovered;

  const clearTimers = () => {
    if (enterTimeoutRef.current) {
      clearTimeout(enterTimeoutRef.current);
      enterTimeoutRef.current = null;
    }
    if (leaveTimeoutRef.current) {
      clearTimeout(leaveTimeoutRef.current);
      leaveTimeoutRef.current = null;
    }
  };

  useEffect(() => {
    return () => clearTimers();
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!user) return;
    fetchUserQuota()
      .then((data) => {
        if (!cancelled) setQuota(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user]);

  const handleMouseEnter = () => {
    if (!isDesktop) return;
    if (leaveTimeoutRef.current) {
      clearTimeout(leaveTimeoutRef.current);
      leaveTimeoutRef.current = null;
    }
    if (isCollapsed && !ignoreHover && !isHovered) {
      enterTimeoutRef.current = setTimeout(() => {
        setIsHovered(true);
      }, 60);
    }
  };

  const handleMouseLeave = () => {
    if (!isDesktop) return;
    if (enterTimeoutRef.current) {
      clearTimeout(enterTimeoutRef.current);
      enterTimeoutRef.current = null;
    }
    if (isCollapsed) {
      leaveTimeoutRef.current = setTimeout(() => {
        setIsHovered(false);
        setIgnoreHover(false);
      }, 80);
    } else {
      setIgnoreHover(false);
    }
  };

  const handleToggle = () => {
    clearTimers();
    if (onToggleCollapse) onToggleCollapse();
    if (!isCollapsed) {
      setIsHovered(false);
      setIgnoreHover(true);
    } else {
      setIgnoreHover(false);
    }
  };

  const labelAnimClass = showFull ? 'sidebar-label-open' : 'sidebar-label-closed';
  const springAnimClass = showFull ? 'sidebar-spring-open' : 'sidebar-spring-close';

  const navItemClass = ({ isActive }: { isActive: boolean }) => {
    const baseClass =
      'w-full h-11 flex items-center font-medium transition-colors duration-150 group text-sm rounded-full overflow-hidden';
    const activeClass =
      'bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-on-primary-container dark:text-blue-200 font-semibold';
    const inactiveClass =
      'text-ws-on-surface-variant dark:text-slate-300 hover:bg-ws-surface-container dark:hover:bg-neutral-800';

    return `${baseClass} ${isActive ? activeClass : inactiveClass}`;
  };

  return (
    <aside
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={`h-full bg-ws-surface-lowest dark:bg-[#1B1D22] border-r border-ws-outline-variant/65 dark:border-neutral-800 flex flex-col py-4 px-[14px] overflow-hidden z-40 font-body will-change-[width] ${
        isDesktop
          ? `absolute left-0 top-0 bottom-0 ${springAnimClass} ${showFull ? 'w-64' : 'w-[72px]'} ${
              isFloatingOverlay
                ? 'shadow-[12px_0_36px_-8px_rgba(15,23,42,0.18)] dark:shadow-[12px_0_36px_-8px_rgba(0,0,0,0.55)]'
                : 'shadow-none'
            }`
          : 'relative w-full'
      }`}
    >
      {/* Header / Logo — sygnet zawsze zakotwiczony w tym samym miejscu, zero skoku i skalowania */}
      <div className="pb-5 mb-1">
        <button
          type="button"
          onClick={onToggleCollapse ? handleToggle : undefined}
          className={`w-full h-11 flex items-center rounded-full overflow-hidden transition-colors duration-150 text-[#0B0D11] dark:text-white ${
            onToggleCollapse
              ? 'hover:bg-ws-surface-container/70 dark:hover:bg-neutral-800 cursor-pointer'
              : 'cursor-default'
          }`}
          title={onToggleCollapse ? (isCollapsed ? 'Przypnij rozwinięte menu' : 'Zwiń menu') : 'KeepGoals'}
          aria-label={onToggleCollapse ? (isCollapsed ? 'Rozwiń menu' : 'Zwiń menu') : 'KeepGoals'}
        >
          <span className="w-11 h-11 flex items-center justify-center shrink-0">
            <KeepGoalsMark className="w-[26px] h-[24px] shrink-0" />
          </span>
          <span
            className={`w-[184px] shrink-0 text-left font-headline font-semibold tracking-[-0.02em] leading-none text-[23px] whitespace-nowrap select-none pl-1 ${labelAnimClass}`}
          >
            KeepGoals
          </span>
        </button>
      </div>

      {/* Menu Nawigacyjne — stała kolumna ikon 44px = idealnie wyśrodkowane kółko przy zwiniętym 72px */}
      <nav className="flex-1">
        <ul className="space-y-1">
          <li>
            <NavLink to="/" className={navItemClass} onClick={onNavigate} title={!showFull ? 'keep' : undefined}>
              <span className="w-11 h-11 flex items-center justify-center shrink-0">
                <Lightbulb className="w-5 h-5 shrink-0" strokeWidth={1.75} />
              </span>
              <span className={`w-[184px] shrink-0 whitespace-nowrap pl-1 ${labelAnimClass}`}>keep</span>
            </NavLink>
          </li>
          <li>
            <NavLink to="/projects" className={navItemClass} onClick={onNavigate} title={!showFull ? 'projects' : undefined}>
              <span className="w-11 h-11 flex items-center justify-center shrink-0">
                <FolderKanban className="w-5 h-5 shrink-0" strokeWidth={1.75} />
              </span>
              <span className={`w-[184px] shrink-0 whitespace-nowrap pl-1 ${labelAnimClass}`}>projects</span>
            </NavLink>
          </li>
          <li>
            <div
              aria-disabled="true"
              title="Moduł goals jest tymczasowo nieaktywny"
              className="w-full h-11 flex items-center font-medium text-sm text-ws-on-surface-variant/55 dark:text-slate-500 cursor-not-allowed select-none rounded-full overflow-hidden"
            >
              <span className="w-11 h-11 flex items-center justify-center shrink-0">
                <Target className="w-5 h-5 shrink-0 opacity-70" strokeWidth={1.75} />
              </span>
              <span className={`w-[184px] shrink-0 flex items-center justify-between pl-1 pr-3 whitespace-nowrap ${labelAnimClass}`}>
                <span>goals</span>
                <span className="text-[10px] font-medium uppercase tracking-wide px-2 py-0.5 rounded-full bg-ws-surface-container dark:bg-neutral-800 text-ws-on-surface-variant dark:text-slate-400">
                  WKRÓTCE
                </span>
              </span>
            </div>
          </li>
          <li>
            <NavLink to="/trash" className={navItemClass} onClick={onNavigate} title={!showFull ? 'trash' : undefined}>
              <span className="w-11 h-11 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5 shrink-0" strokeWidth={1.75} />
              </span>
              <span className={`w-[184px] shrink-0 whitespace-nowrap pl-1 ${labelAnimClass}`}>trash</span>
            </NavLink>
          </li>
          <li>
            <NavLink to="/settings" className={navItemClass} onClick={onNavigate} title={!showFull ? 'settings' : undefined}>
              <span className="w-11 h-11 flex items-center justify-center shrink-0">
                <Settings className="w-5 h-5 shrink-0" strokeWidth={1.75} />
              </span>
              <span className={`w-[184px] shrink-0 whitespace-nowrap pl-1 ${labelAnimClass}`}>settings</span>
            </NavLink>
          </li>
          {ADMIN_EMAILS.has((user?.email || '').trim().toLowerCase()) && (
            <li>
              <NavLink to="/admin" className={navItemClass} onClick={onNavigate} title={!showFull ? 'Panel Admina' : undefined}>
                <span className="w-11 h-11 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5 shrink-0" strokeWidth={1.75} />
                </span>
                <span className={`w-[184px] shrink-0 whitespace-nowrap pl-1 ${labelAnimClass}`}>Panel Admina</span>
              </NavLink>
            </li>
          )}
        </ul>
      </nav>

      {/* Dolny pasek użytkownika — stałe pozycje pionowe i poziome */}
      <div className="pt-3.5 border-t border-ws-outline-variant/60 dark:border-neutral-800 mt-auto flex flex-col gap-1.5">
        {quota && (
          <NavLink
            to="/settings"
            onClick={onNavigate}
            title={
              quota.plan === 'admin'
                ? 'Plan: Administrator'
                : quota.plan === 'pro'
                ? `Plan Pro (${quota.pro_limits.daily_calls_used}/${quota.pro_limits.daily_calls_limit} dziś)`
                : `Free Trial (${Math.max(0, quota.free_trial.calls_limit - quota.free_trial.calls_used)}/${quota.free_trial.calls_limit} analiz pozostało)`
            }
            className="w-full h-9 flex items-center text-xs transition-colors duration-150 rounded-full hover:bg-ws-surface-low dark:hover:bg-neutral-800 overflow-hidden"
          >
            <span className="w-11 h-9 flex items-center justify-center shrink-0">
              {quota.plan === 'pro' ? (
                <Shield className="w-4 h-4 shrink-0 text-slate-600 dark:text-slate-300" strokeWidth={1.75} />
              ) : (
                <Sparkles className="w-4 h-4 shrink-0 text-slate-600 dark:text-slate-300" strokeWidth={1.75} />
              )}
            </span>
            <span className={`w-[184px] shrink-0 flex items-center justify-between pr-3 whitespace-nowrap ${labelAnimClass}`}>
              <span className="font-semibold text-ws-on-surface dark:text-slate-200">
                {quota.plan === 'admin'
                  ? 'Plan Admin'
                  : quota.plan === 'pro'
                  ? 'Plan Pro'
                  : 'Free Trial'}
              </span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  quota.plan === 'pro'
                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200'
                    : quota.plan === 'admin'
                    ? 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                    : quota.free_trial.calls_used >= quota.free_trial.calls_limit
                    ? 'bg-rose-50 text-rose-700'
                    : 'bg-blue-50 text-[#005BBF]'
                }`}
              >
                {quota.plan === 'admin'
                  ? '∞'
                  : quota.plan === 'pro'
                  ? `${quota.pro_limits.daily_calls_used}/${quota.pro_limits.daily_calls_limit}`
                  : `${Math.max(0, quota.free_trial.calls_limit - quota.free_trial.calls_used)}/${quota.free_trial.calls_limit}`}
              </span>
            </span>
          </NavLink>
        )}

        <a
          href="https://przemokoduje.com"
          target="_blank"
          rel="noopener noreferrer"
          title="Przejdź do przemokoduje.com"
          className="w-full h-9 flex items-center text-xs text-ws-on-surface-variant hover:text-ws-primary dark:text-slate-400 dark:hover:text-white transition-colors duration-150 rounded-full hover:bg-ws-surface-low dark:hover:bg-neutral-800 overflow-hidden"
        >
          <span className="w-11 h-9 flex items-center justify-center shrink-0">
            <Globe className="w-4 h-4 shrink-0" />
          </span>
          <span className={`w-[184px] shrink-0 truncate pr-3 whitespace-nowrap ${labelAnimClass}`}>
            przemokoduje.com
          </span>
        </a>

        <div
          className="w-full h-8 flex items-center text-xs text-ws-on-surface-variant dark:text-slate-400 overflow-hidden"
          title={user?.email || ''}
        >
          <span className="w-11 h-8 flex items-center justify-center shrink-0">
            <UserCircle2 className="w-4 h-4 shrink-0" />
          </span>
          <span className={`w-[184px] shrink-0 truncate pr-3 whitespace-nowrap ${labelAnimClass}`}>
            {user?.email}
          </span>
        </div>

        <button
          type="button"
          onClick={logout}
          title="Wyloguj się"
          className="mt-1 w-full h-11 flex items-center rounded-full overflow-hidden bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-ws-on-surface dark:text-slate-200 hover:bg-ws-surface-container dark:hover:bg-neutral-800 hover:text-ws-error dark:hover:text-red-400 text-xs font-medium transition-colors duration-150 cursor-pointer"
        >
          <span className="w-[42px] h-[42px] flex items-center justify-center shrink-0">
            <LogOut className="w-4 h-4 shrink-0" />
          </span>
          <span className={`w-[184px] shrink-0 text-left whitespace-nowrap pl-1 ${labelAnimClass}`}>
            Wyloguj się
          </span>
        </button>
      </div>
    </aside>
  );
};
