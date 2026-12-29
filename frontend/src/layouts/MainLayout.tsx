import React, { useState, useEffect, useCallback } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Sidebar } from '../components/Sidebar';
import { MobileTopBar } from '../components/MobileTopBar';
import { MobileBottomBar, type MobileComposeAction } from '../components/MobileBottomBar';
import { MediaRecorderBase } from '../components/MediaRecorderBase';
import { MobileQuickVoiceCapture } from '../components/MobileQuickVoiceCapture';
import { TimezoneModal } from '../components/TimezoneModal';
import { fetchUserSettings, updateUserSettings, type Note } from '../services/api';
import { getBrowserTimezone } from '../utils/dateUtils';
import { isMobileOrPwaViewport } from '../utils/mobilePwa';
import { X } from 'lucide-react';

export interface MainLayoutContextType {
  searchQuery: string;
  setSearchQuery: React.Dispatch<React.SetStateAction<string>>;
  isGridView: boolean;
  setIsGridView: React.Dispatch<React.SetStateAction<boolean>>;
  isAudioRecorderOpen: boolean;
  setIsAudioRecorderOpen: React.Dispatch<React.SetStateAction<boolean>>;
  refreshTrigger: number;
  triggerRefresh: () => void;
  userTimezone: string;
  lastQuickVoiceNote: Note | null;
  clearLastQuickVoiceNote: () => void;
}

export const MainLayout: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [isGridView, setIsGridView] = useState(true);
  const [isAudioRecorderOpen, setIsAudioRecorderOpen] = useState(false);
  // W wersji mobilnej i PWA od razu po uruchomieniu aplikacji otwieramy szybkie nagrywanie myśli
  // (o ile użytkownik nie wszedł bezpośrednio w konkretną notatkę ?note=... lub inną podstronę).
  const [isQuickVoiceOpen, setIsQuickVoiceOpen] = useState<boolean>(() => {
    if (!isMobileOrPwaViewport()) return false;
    const isHome = location.pathname === "/" || location.pathname === "";
    const params = new URLSearchParams(location.search);
    return isHome && !params.get("note");
  });
  const [lastQuickVoiceNote, setLastQuickVoiceNote] = useState<Note | null>(null);
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  // Timezone state
  const [userTimezone, setUserTimezone] = useState<string>("Europe/Warsaw");
  const [detectedTimezone, setDetectedTimezone] = useState<string>("");
  const [isTimezoneModalOpen, setIsTimezoneModalOpen] = useState(false);

  const triggerRefresh = useCallback(() => setRefreshTrigger((prev) => prev + 1), []);
  const clearLastQuickVoiceNote = useCallback(() => setLastQuickVoiceNote(null), []);

  const handleQuickVoiceNoteCreated = useCallback(
    (created: Note) => {
      setIsQuickVoiceOpen(false);
      setLastQuickVoiceNote(created);
      triggerRefresh();
      navigate(`/?note=${encodeURIComponent(created.id)}`);
    },
    [navigate, triggerRefresh]
  );

  useEffect(() => {
    const checkTimezone = async () => {
      try {
        const settings = await fetchUserSettings();
        const storedTz = settings.timezone || "Europe/Warsaw";
        setUserTimezone(storedTz);

        const browserTz = getBrowserTimezone();
        if (browserTz && storedTz && browserTz !== storedTz) {
          setDetectedTimezone(browserTz);
          setIsTimezoneModalOpen(true);
        }
      } catch (err) {
        console.error("Błąd podczas sprawdzania strefy czasowej:", err);
      }
    };
    checkTimezone();
  }, []);

  const handleConfirmTimezone = async (newTz: string) => {
    try {
      await updateUserSettings({ timezone: newTz });
      setUserTimezone(newTz);
      setIsTimezoneModalOpen(false);
      triggerRefresh();
    } catch (err) {
      console.error("Błąd zapisu nowej strefy czasowej:", err);
      setIsTimezoneModalOpen(false);
    }
  };

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-ws-surface dark:bg-[#13151A] font-body text-ws-on-surface dark:text-slate-100 antialiased">
      {/* Desktop Sidebar */}
      <div
        className={`hidden md:block h-full flex-shrink-0 relative z-40 overflow-visible ${
          isSidebarCollapsed ? 'w-[72px] sidebar-spring-close' : 'w-64 sidebar-spring-open'
        }`}
      >
        <Sidebar 
          isCollapsed={isSidebarCollapsed}
          onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
        />
      </div>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div 
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm transition-opacity"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-64 max-w-[80vw] h-full bg-ws-surface-lowest dark:bg-[#1B1D22] z-10 shadow-2xl">
            <button
              onClick={() => setMobileMenuOpen(false)}
              className="absolute top-4 right-4 p-2 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
              aria-label="Zamknij menu"
            >
              <X className="w-5 h-5" />
            </button>
            <Sidebar onNavigate={() => setMobileMenuOpen(false)} />
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col h-full overflow-hidden bg-ws-surface dark:bg-[#13151A] relative">
        {/* Mobile Top Navigation Bar */}
        <MobileTopBar
          onOpenMenu={() => setMobileMenuOpen(true)}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          isGridView={isGridView}
          onToggleView={() => setIsGridView((prev) => !prev)}
        />

        <div className="flex-1 overflow-y-auto pb-16 md:pb-0">
          <Outlet context={{
            searchQuery,
            setSearchQuery,
            isGridView,
            setIsGridView,
            isAudioRecorderOpen,
            setIsAudioRecorderOpen,
            refreshTrigger,
            triggerRefresh,
            userTimezone,
            lastQuickVoiceNote,
            clearLastQuickVoiceNote,
          } satisfies MainLayoutContextType} />
        </div>

        {/* Mobile Bottom Navigation Bar */}
        <MobileBottomBar
          onCompose={(action: MobileComposeAction) => {
            // Synchroniczne zdarzenie pozwala otworzyć natywny wybór zdjęcia na iOS w ramach tego samego kliknięcia
            const ev = new CustomEvent<{ action: MobileComposeAction }>(
              "keepgoals:mobile-compose",
              { detail: { action }, cancelable: true }
            );
            window.dispatchEvent(ev);
            if (!ev.defaultPrevented) {
              // Użytkownik był na innej podstronie (np. Projekty/Cele) — przejdź na Dashboard i otwórz akcję
              try {
                sessionStorage.setItem("keepgoals_pending_mobile_compose", action);
              } catch {}
              navigate("/");
            }
          }}
          onNewAudio={() => setIsQuickVoiceOpen(true)}
        />

        {/* Szybki ekran nagrywania notatki głosowej (domyślny ekran startowy w Mobile i PWA) */}
        <MobileQuickVoiceCapture
          isOpen={isQuickVoiceOpen}
          onCloseToNotes={() => setIsQuickVoiceOpen(false)}
          onOpenAdvancedRecorder={() => setIsAudioRecorderOpen(true)}
          onNoteCreated={handleQuickVoiceNoteCreated}
        />

        {/* MediaRecorderBase modal integration for mobile video / live inspection / files */}
        <MediaRecorderBase
          isOpenExternal={isAudioRecorderOpen}
          onCloseExternal={() => setIsAudioRecorderOpen(false)}
          onUploadSuccess={() => {
            setIsAudioRecorderOpen(false);
            triggerRefresh();
          }}
        />

        {/* Timezone detection modal */}
        <TimezoneModal
          isOpen={isTimezoneModalOpen}
          detectedTimezone={detectedTimezone}
          currentTimezone={userTimezone}
          onConfirm={handleConfirmTimezone}
          onKeepCurrent={() => setIsTimezoneModalOpen(false)}
        />
      </div>
    </div>
  );
};

