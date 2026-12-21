import { useEffect, useState } from "react";
import { applyCookieConsent, getSavedConsent, type ConsentChoice } from "../utils/analytics";

export function CookieNotice() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!getSavedConsent()) {
      setVisible(true);
    }
    const handleOpen = () => setVisible(true);
    window.addEventListener("pk:open-cookie-settings", handleOpen);
    return () => window.removeEventListener("pk:open-cookie-settings", handleOpen);
  }, []);

  if (!visible) return null;

  const handleChoice = (choice: ConsentChoice) => {
    applyCookieConsent(choice);
    setVisible(false);
  };

  return (
    <aside
      role="region"
      aria-label="Ustawienia plików cookies"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[9999] w-[calc(100%-2rem)] max-w-[740px] rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[13px] leading-relaxed text-slate-600 dark:text-slate-300"
    >
      <p className="m-0">
        Używamy niezbędnych cookies (logowanie, sesja) oraz opcjonalnej analityki Google (pomiar ruchu i ulepszanie aplikacji).{" "}
        <a
          href="https://przemokoduje.com/privacy.html#cookies"
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#005BBF] dark:text-blue-400 font-medium hover:underline whitespace-nowrap"
        >
          Polityka prywatności i cookies
        </a>
      </p>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => handleChoice("essential")}
          className="flex-1 sm:flex-none rounded-full border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 text-xs font-medium px-3.5 py-2 transition-colors cursor-pointer whitespace-nowrap"
        >
          Tylko niezbędne
        </button>
        <button
          type="button"
          onClick={() => handleChoice("all")}
          className="flex-1 sm:flex-none rounded-full bg-[#005BBF] hover:bg-[#004A99] text-white text-xs font-semibold px-4 py-2 transition-colors cursor-pointer whitespace-nowrap"
        >
          Akceptuj wszystkie
        </button>
      </div>
    </aside>
  );
}
