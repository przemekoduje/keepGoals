import React, { useState, useRef, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { FolderKanban, Globe, Target, UserCircle2, LogOut, ShieldCheck, Shield, Sparkles } from 'lucide-react';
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
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor" className="w-5 h-5 shrink-0">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 18v-5.25m0 0a6.01 6.01 0 0 0 1.5-.189m-1.5.189a6.01 6.01 0 0 1-1.5-.189m3.75 7.478a12.06 12.06 0 0 1-4.5 0m3.75 2.383a14.406 14.406 0 0 1-3 0M14.25 18v-.192c0-.983.658-1.82 1.508-2.316a7.5 7.5 0 1 0-7.516 0c.85.496 1.508 1.333 1.508 2.316V18" />
                </svg>
              </span>
              <span className={`w-[184px] shrink-0 whitespace-nowrap pl-1 ${labelAnimClass}`}>keep</span>
            </NavLink>
          </li>
          <li>
            <NavLink to="/projects" className={navItemClass} onClick={onNavigate} title={!showFull ? 'projects' : undefined}>
              <span className="w-11 h-11 flex items-center justify-center shrink-0">
                <FolderKanban className="w-5 h-5 shrink-0" />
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
                <Target className="w-5 h-5 shrink-0 opacity-70" />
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
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor" className="w-5 h-5 shrink-0">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                </svg>
              </span>
              <span className={`w-[184px] shrink-0 whitespace-nowrap pl-1 ${labelAnimClass}`}>trash</span>
            </NavLink>
          </li>
          <li>
            <NavLink to="/settings" className={navItemClass} onClick={onNavigate} title={!showFull ? 'settings' : undefined}>
              <span className="w-11 h-11 flex items-center justify-center shrink-0">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor" className="w-5 h-5 shrink-0">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.99l1.005.828c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28Z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
                </svg>
              </span>
              <span className={`w-[184px] shrink-0 whitespace-nowrap pl-1 ${labelAnimClass}`}>settings</span>
            </NavLink>
          </li>
          {ADMIN_EMAILS.has((user?.email || '').trim().toLowerCase()) && (
            <li>
              <NavLink to="/admin" className={navItemClass} onClick={onNavigate} title={!showFull ? 'Panel Admina' : undefined}>
                <span className="w-11 h-11 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5 shrink-0 text-[#005BBF]" />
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
                <Shield className="w-4 h-4 shrink-0 text-slate-700 dark:text-slate-300" />
              ) : (
                <Sparkles className="w-4 h-4 shrink-0 text-[#005BBF]" />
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
