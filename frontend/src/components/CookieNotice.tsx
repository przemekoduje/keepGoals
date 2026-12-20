import { useEffect, useState } from "react";

const STORAGE_KEY = "przemokoduje_cookie_notice_v1";
const COOKIE_NAME = "pk_cookie_notice";

function hasAcceptedNotice(): boolean {
  if (typeof window === "undefined") return true;
  try {
    if (document.cookie.includes(`${COOKIE_NAME}=1`)) return true;
  } catch {
    // ignore
  }
  try {
    if (window.localStorage && window.localStorage.getItem(STORAGE_KEY) === "accepted") {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

function saveAcceptedNotice(): void {
  try {
    const isProd = /(^|\.)przemokoduje\.com$/i.test(window.location.hostname);
    let cookieStr = `${COOKIE_NAME}=1; Path=/; Max-Age=31536000; SameSite=Lax`;
    if (isProd) cookieStr += "; Domain=.przemokoduje.com; Secure";
    document.cookie = cookieStr;
  } catch {
    // ignore
  }
  try {
    if (window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, "accepted");
    }
  } catch {
    // ignore
  }
}

export function CookieNotice() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!hasAcceptedNotice()) {
      setVisible(true);
    }
  }, []);

  if (!visible) return null;

  const handleAccept = () => {
    saveAcceptedNotice();
    setVisible(false);
  };

  return (
    <aside
      role="region"
      aria-label="Informacja o plikach cookies"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[9999] w-[calc(100%-2rem)] max-w-[720px] rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[13px] leading-relaxed text-slate-600 dark:text-slate-300"
    >
      <p className="m-0">
        Korzystamy z niezbędnych plików cookies i pamięci przeglądarki (logowanie, sesja, płatności), aby aplikacje działały poprawnie.{" "}
        <a
          href="https://przemokoduje.com/privacy.html#cookies"
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#005BBF] dark:text-blue-400 font-medium hover:underline whitespace-nowrap"
        >
          Polityka prywatności i cookies
        </a>
      </p>
      <button
        type="button"
        onClick={handleAccept}
        className="shrink-0 rounded-full bg-[#005BBF] hover:bg-[#004A99] text-white text-xs font-semibold px-4 py-2 transition-colors cursor-pointer"
      >
        Rozumiem
      </button>
    </aside>
  );
}
