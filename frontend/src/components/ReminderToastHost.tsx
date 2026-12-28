import React, { useEffect, useState } from "react";
import { BellRing, X } from "lucide-react";
import { REMINDER_FIRED_EVENT, startReminderScheduler } from "../utils/pwaReminders";

interface FiredReminderToast {
  id: string;
  title: string;
  body: string;
}

export const ReminderToastHost: React.FC = () => {
  const [toasts, setToasts] = useState<FiredReminderToast[]>([]);

  useEffect(() => {
    const stopScheduler = startReminderScheduler();

    const onFired = (ev: Event) => {
      const detail = (ev as CustomEvent<FiredReminderToast>).detail;
      if (!detail?.title) return;
      setToasts((prev) => {
        if (prev.some((t) => t.id === detail.id)) return prev;
        return [...prev, detail];
      });
    };

    window.addEventListener(REMINDER_FIRED_EVENT, onFired);
    return () => {
      stopScheduler();
      window.removeEventListener(REMINDER_FIRED_EVENT, onFired);
    };
  }, []);

  if (toasts.length === 0) return null;

  return (
    <div className="fixed top-[calc(0.75rem+env(safe-area-inset-top))] right-3 left-3 sm:left-auto sm:w-96 z-[140] space-y-2 pointer-events-none">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-2xl shadow-2xl border border-slate-700 dark:border-slate-200 px-4 py-3 flex items-start gap-3"
        >
          <BellRing className="w-5 h-5 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-bold leading-tight">{toast.title}</div>
            <div className="text-xs opacity-85 mt-0.5 leading-snug">{toast.body}</div>
          </div>
          <button
            type="button"
            onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
            className="p-1 rounded-full hover:bg-white/10 dark:hover:bg-slate-200 cursor-pointer shrink-0"
            aria-label="Zamknij komunikat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
};
