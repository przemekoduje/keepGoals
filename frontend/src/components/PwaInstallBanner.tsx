import React, { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const DISMISS_STORAGE_KEY = "keepgoals_pwa_banner_dismissed_until";
const DISMISS_DAYS = 7;

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIosSafari(): boolean {
  if (typeof window === "undefined") return false;
  const ua = window.navigator.userAgent || "";
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  return isIos && isSafari;
}

export const PwaInstallBanner: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(false);
  const [dismissed, setDismissed] = useState(true);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (isStandaloneMode()) return;

    try {
      const until = Number(localStorage.getItem(DISMISS_STORAGE_KEY) || "0");
      if (until > Date.now()) return;
    } catch {
      // ignoruj błędy storage w trybie prywatnym
    }

    setDismissed(false);

    if (isIosSafari()) {
      setShowIosHint(true);
    }

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setShowIosHint(false);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setShowIosHint(false);
      setDismissed(true);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    try {
      const until = Date.now() + DISMISS_DAYS * 24 * 60 * 60 * 1000;
      localStorage.setItem(DISMISS_STORAGE_KEY, String(until));
    } catch {
      // ignoruj
    }
  };

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    setInstalling(true);
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setDismissed(true);
      }
      setDeferredPrompt(null);
    } catch {
      // użytkownik anulował
    } finally {
      setInstalling(false);
    }
  };

  if (dismissed || (!deferredPrompt && !showIosHint)) {
    return null;
  }

  return (
    <div className="fixed bottom-16 left-3 right-3 z-50 md:bottom-5 md:left-auto md:right-5 md:max-w-sm">
      <div className="bg-white/95 dark:bg-[#1B1D22]/95 backdrop-blur-md border border-slate-200 dark:border-neutral-800 rounded-2xl shadow-lg px-4 py-3 flex items-start gap-3">
        <img
          src={`${import.meta.env.BASE_URL}pwa-192x192.png`}
          alt="KeepGoals"
          className="w-10 h-10 rounded-xl border border-slate-200 dark:border-neutral-700 shrink-0"
        />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-tight">
            Zainstaluj KeepGoals na telefonie
          </div>
          {deferredPrompt ? (
            <>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Szybki dostęp z ekranu głównego i pełnoekranowy tryb aplikacji.
              </p>
              <button
                type="button"
                onClick={handleInstallClick}
                disabled={installing}
                className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                {installing ? "Instalowanie..." : "Dodaj do ekranu"}
              </button>
            </>
          ) : (
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
              Kliknij{" "}
              <span className="inline-flex items-center gap-0.5 font-semibold text-slate-900 dark:text-slate-100">
                <Share className="w-3.5 h-3.5 inline" /> Udostępnij
              </span>{" "}
              na dole Safari, a następnie wybierz{" "}
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                „Do ekranu początkowego”
              </span>
              .
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-full transition-colors cursor-pointer shrink-0"
          aria-label="Zamknij podpowiedź instalacji"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
