import React, { useEffect, useState } from "react";
import { handoffNote, type Delegation } from "../services/api";
import {
  X,
  Share2,
  Copy,
  Check,
  Loader2,
  Sparkles,
  Mail,
  MessageCircle,
  ExternalLink,
  Send,
} from "lucide-react";
import { MarkdownRenderer } from "./MarkdownRenderer";

interface HandoffModalProps {
  isOpen: boolean;
  onClose: () => void;
  noteId: string;
  noteTitle?: string;
  onSuccess?: () => void;
  prefilledName?: string;
  /** Gdy podane — otwiera od razu podgląd i udostępnianie już utworzonej delegacji */
  existingDelegation?: Delegation | null;
}

export const HandoffModal: React.FC<HandoffModalProps> = ({
  isOpen,
  onClose,
  noteId,
  noteTitle = "",
  onSuccess,
  prefilledName = "",
  existingDelegation = null,
}) => {
  const [delegateName, setDelegateName] = useState(prefilledName);
  const [delegateEmail, setDelegateEmail] = useState("");
  const [customMessage, setCustomMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [emailSent, setEmailSent] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);
  const [nativeShared, setNativeShared] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setCopied(false);
    setNativeShared(false);
    setCustomMessage("");

    if (existingDelegation?.share_token) {
      setDelegateName(existingDelegation.delegated_to_name || "");
      setDelegateEmail(existingDelegation.delegated_to_email || "");
      setShareToken(existingDelegation.share_token);
      setAiSummary(existingDelegation.ai_summary_for_delegate || null);
      setEmailSent(null);
      return;
    }

    const trimmed = (prefilledName || "").trim();
    if (trimmed.includes("@")) {
      setDelegateEmail(trimmed);
      const localPart = trimmed.split("@")[0].replace(/[._-]+/g, " ").trim();
      setDelegateName(
        localPart ? localPart.replace(/\b\w/g, (c) => c.toUpperCase()) : trimmed
      );
    } else {
      setDelegateName(trimmed);
      setDelegateEmail("");
    }
    setShareToken(null);
    setAiSummary(null);
    setEmailSent(null);
  }, [isOpen, prefilledName, existingDelegation]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!delegateName.trim()) return;

    setLoading(true);
    setError(null);

    try {
      const res = await handoffNote(
        noteId,
        delegateName.trim(),
        delegateEmail.trim() || undefined,
        customMessage.trim() || undefined
      );
      const resolvedToken =
        res.delegation?.share_token ||
        res.share_token ||
        res.delegations?.[0]?.share_token ||
        null;
      const resolvedSummary =
        res.delegation?.ai_summary_for_delegate ||
        res.ai_summary_for_delegate ||
        res.delegations?.[0]?.ai_summary_for_delegate ||
        null;

      if (!resolvedToken) {
        throw new Error("Delegacja została zapisana, ale serwer nie zwrócił Magic Linka.");
      }

      setShareToken(resolvedToken);
      setAiSummary(resolvedSummary);
      setEmailSent(typeof res.email_sent === "boolean" ? res.email_sent : false);
      if (onSuccess) onSuccess();
    } catch (err: unknown) {
      console.error(err);
      setError(
        err instanceof Error
          ? err.message
          : "Nie udało się przekazać notatki. Spróbuj ponownie."
      );
    } finally {
      setLoading(false);
    }
  };

  const getMagicLink = () => {
    if (!shareToken) return "";
    const basePath = (import.meta.env.BASE_URL || "/").replace(/\/$/, "");
    return `${window.location.origin}${basePath}/shared/${shareToken}`;
  };

  const buildShareText = () => {
    const link = getMagicLink();
    const header = noteTitle
      ? `Cześć ${delegateName}! Przekazuję Ci zadanie: „${noteTitle}”`
      : `Cześć ${delegateName}! Przekazuję Ci zadanie z KeepGoals`;
    const summaryBlock = aiSummary ? `\n\n${aiSummary.trim()}` : "";
    return `${header}${summaryBlock}\n\nSzczegóły i potwierdzenie wykonania (bez logowania):\n${link}`;
  };

  const handleCopyLink = async () => {
    const link = getMagicLink();
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // Fallback
      window.prompt("Skopiuj Magic Link:", link);
    }
  };

  const canNativeShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  const handleNativeShare = async () => {
    if (!canNativeShare) return;
    try {
      await navigator.share({
        title: noteTitle ? `Zadanie: ${noteTitle}` : `Zadanie dla ${delegateName}`,
        text: buildShareText(),
        url: getMagicLink(),
      });
      setNativeShared(true);
      window.setTimeout(() => setNativeShared(false), 2500);
    } catch {
      // Użytkownik anulował arkusz udostępniania
    }
  };

  const handleWhatsAppShare = () => {
    const url = `https://wa.me/?text=${encodeURIComponent(buildShareText())}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleMailtoShare = () => {
    const subject = noteTitle
      ? `[KeepGoals] Zadanie dla Ciebie: ${noteTitle}`
      : `[KeepGoals] Przekazane zadanie dla ${delegateName}`;
    const to = encodeURIComponent(delegateEmail.trim());
    const href = `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(buildShareText())}`;
    window.location.href = href;
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/55 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onClose();
      }}
    >
      <div
        className="relative bg-ws-surface-lowest dark:bg-[#1B1D22] rounded-t-3xl sm:rounded-3xl max-w-lg w-full max-h-[92dvh] overflow-y-auto p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl border border-ws-outline-variant/80 dark:border-neutral-800 animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex justify-between items-center mb-4">
          <h3 className="font-headline text-base sm:text-lg font-semibold text-ws-on-surface dark:text-neutral-100 flex items-center gap-2">
            <Share2 className="w-4 h-4 text-ws-primary stroke-[1.75]" />
            <span>
              {shareToken
                ? `Delegacja dla: ${delegateName}`
                : "Przekaż zadanie (Handoff)"}
            </span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-ws-on-surface-variant hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer"
            aria-label="Zamknij"
          >
            <X className="w-4 h-4 stroke-[1.75]" />
          </button>
        </div>

        {!shareToken ? (
          /* Handoff Request Form */
          <form onSubmit={handleSubmit} className="space-y-4">
            <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 leading-relaxed">
              AI wyodrębni z notatki zadania oraz terminy przeznaczone dla odbiorcy i wygeneruje
              bezpośredni Magic Link (działa bez zakładania konta).
            </p>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-ws-on-surface-variant dark:text-neutral-400 mb-1.5">
                Imię / Nazwa odbiorcy *
              </label>
              <input
                type="text"
                required
                value={delegateName}
                onChange={(e) => setDelegateName(e.target.value)}
                placeholder="np. Marek, Ania"
                className="w-full bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-700 rounded-2xl px-4 py-3 text-sm focus:outline-none focus:border-ws-primary text-ws-on-surface dark:text-neutral-100"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-ws-on-surface-variant dark:text-neutral-400 mb-1.5">
                E-mail odbiorcy (opcjonalnie)
              </label>
              <input
                type="email"
                value={delegateEmail}
                onChange={(e) => setDelegateEmail(e.target.value)}
                placeholder="np. marek@firma.pl"
                className="w-full bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-700 rounded-2xl px-4 py-3 text-sm focus:outline-none focus:border-ws-primary text-ws-on-surface dark:text-neutral-100"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-ws-on-surface-variant dark:text-neutral-400 mb-1.5">
                Dodatkowa uwaga (opcjonalnie)
              </label>
              <input
                type="text"
                value={customMessage}
                onChange={(e) => setCustomMessage(e.target.value)}
                placeholder="np. Proszę o potwierdzenie przed czwartkiem"
                className="w-full bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-700 rounded-2xl px-4 py-2.5 text-sm focus:outline-none focus:border-ws-primary text-ws-on-surface dark:text-neutral-100"
              />
            </div>

            {error && (
              <div className="text-xs text-rose-600 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/30 p-3 rounded-2xl border border-rose-200 dark:border-rose-900/60">
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                disabled={loading}
                className="px-4 py-2.5 text-sm font-medium text-ws-on-surface-variant hover:bg-ws-surface-container dark:hover:bg-neutral-800 rounded-full transition-colors cursor-pointer"
              >
                Anuluj
              </button>
              <button
                type="submit"
                disabled={loading || !delegateName.trim()}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-ws-primary hover:bg-[#004A9F] rounded-full transition-colors flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin stroke-[1.75]" />
                    <span>AI przygotowuje delegację...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 stroke-[1.75]" />
                    <span>Generuj Handoff</span>
                  </>
                )}
              </button>
            </div>
          </form>
        ) : (
          /* Success: Share Toolkit & AI Task Summary */
          <div className="space-y-4">
            <div className="bg-emerald-50/90 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/50 rounded-2xl p-3.5 flex items-start gap-2.5">
              <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5 stroke-[2]" />
              <div className="text-xs leading-relaxed">
                <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                  {emailSent === true
                    ? `Wysłano e-mail do ${delegateEmail} i wygenerowano Magic Link.`
                    : `Delegacja dla ${delegateName} jest gotowa!`}
                </p>
                <p className="text-emerald-800/80 dark:text-emerald-300/80 mt-0.5">
                  {emailSent === true
                    ? "Możesz też dodatkowo udostępnić link przez komunikator."
                    : "Wyślij link odbiorcy jednym dotknięciem — zobaczy tylko swoje zadania i odhaczy wykonanie bez logowania."}
                </p>
              </div>
            </div>

            {/* 1-tap Share Buttons (Native Share Sheet + WhatsApp + Mail + Copy) */}
            <div className="space-y-2">
              {canNativeShare && (
                <button
                  type="button"
                  onClick={() => void handleNativeShare()}
                  className="w-full py-3 px-4 rounded-full bg-ws-on-surface dark:bg-white text-white dark:text-neutral-900 text-sm font-semibold flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer"
                >
                  <Send className="w-4 h-4 stroke-[1.75]" />
                  <span>
                    {nativeShared
                      ? "Udostępniono!"
                      : "Wyślij teraz (WhatsApp / SMS / Mail / AirDrop)"}
                  </span>
                </button>
              )}

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-2xl bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-700 text-xs font-semibold text-ws-on-surface dark:text-neutral-100 hover:border-ws-primary transition-colors cursor-pointer"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600 stroke-[2]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 stroke-[1.75]" />
                  )}
                  <span>{copied ? "Skopiowano" : "Kopiuj link"}</span>
                </button>

                <button
                  type="button"
                  onClick={handleWhatsAppShare}
                  className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-2xl bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-700 text-xs font-semibold text-ws-on-surface dark:text-neutral-100 hover:border-ws-primary transition-colors cursor-pointer"
                >
                  <MessageCircle className="w-3.5 h-3.5 stroke-[1.75]" />
                  <span>WhatsApp</span>
                </button>

                <button
                  type="button"
                  onClick={handleMailtoShare}
                  className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-2xl bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-700 text-xs font-semibold text-ws-on-surface dark:text-neutral-100 hover:border-ws-primary transition-colors cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5 stroke-[1.75]" />
                  <span>E-mail</span>
                </button>
              </div>
            </div>

            {/* Magic Link input + Preview */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-ws-on-surface-variant dark:text-neutral-400">
                  Magic Link
                </label>
                <a
                  href={getMagicLink()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-ws-primary hover:underline"
                >
                  <span>Podgląd strony odbiorcy</span>
                  <ExternalLink className="w-3 h-3 stroke-[1.75]" />
                </a>
              </div>
              <input
                type="text"
                readOnly
                value={getMagicLink()}
                onClick={(e) => (e.target as HTMLInputElement).select()}
                className="w-full bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/75 dark:border-neutral-700 rounded-xl px-3.5 py-2.5 text-xs font-wsmono text-ws-on-surface dark:text-neutral-200 focus:outline-none"
              />
            </div>

            {aiSummary && (
              <div className="border border-ws-outline-variant/70 dark:border-neutral-800 rounded-2xl p-4 bg-ws-surface-low/65 dark:bg-neutral-900/60 max-h-56 overflow-y-auto">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-ws-on-surface-variant dark:text-neutral-400 block mb-2">
                  Zadania wyodrębnione dla {delegateName}:
                </span>
                <MarkdownRenderer
                  content={aiSummary}
                  onChange={() => Promise.resolve()}
                  groupCompletedItems={false}
                />
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 rounded-full bg-ws-surface-container dark:bg-neutral-800 hover:bg-ws-surface-high text-ws-on-surface dark:text-neutral-100 text-xs font-semibold transition-colors cursor-pointer"
              >
                Gotowe
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
