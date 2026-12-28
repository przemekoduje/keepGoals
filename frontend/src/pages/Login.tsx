import React, { useEffect, useState } from "react";
import { useNavigate, Navigate, useSearchParams } from "react-router-dom";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useAuth, SOCIAL_AUTH_CONFIG } from "../context/AuthContext";
import { KeepGoalsLogo } from "../components/KeepGoalsLogo";
import { isDemoMode } from "../config/firebase";
import { trackEvent } from "../utils/analytics";

export const Login: React.FC = () => {
  const { user, loginWithGoogle, loginWithFacebook, loginWithLinkedIn, loginWithEmail, signUpWithEmail, resetPassword } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [isRegistering, setIsRegistering] = useState(
    () => searchParams.get("mode") === "register"
  );
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [isSendingReset, setIsSendingReset] = useState(false);

  useEffect(() => {
    setIsRegistering(searchParams.get("mode") === "register");
  }, [searchParams]);

  // Form state
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const isIosStandalone =
    typeof window !== "undefined" &&
    /iPhone|iPad|iPod/i.test(window.navigator.userAgent || "") &&
    (window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true);

  if (user) {
    return <Navigate to="/" replace />;
  }

  const handleSocialLogin = async (providerName: string, loginFn: () => Promise<void>) => {
    try {
      setError(null);
      await loginFn();
      trackEvent("login", { method: providerName.toLowerCase() });
      navigate("/");
    } catch (err: any) {
      console.error(err);
      if (err?.code === 'auth/configuration-not-found') {
        setError("Usługa Firebase Authentication nie jest jeszcze włączona. Aktywuj ją w konsoli Firebase (Build -> Authentication -> Rozpocznij).");
      } else if (err?.code === 'auth/unauthorized-domain') {
        const host = window.location.hostname;
        setError(`IP / domena (${host}) nie jest autoryzowana w Firebase Auth (auth/unauthorized-domain). Dodaj '${host}' w Firebase Console -> Authentication -> Settings -> Authorized domains.`);
      } else if (err?.code === 'auth/popup-closed-by-user') {
        setError(`Okno logowania ${providerName} zostało zamknięte przed ukończeniem.`);
      } else if (err?.code === 'auth/account-exists-with-different-credential') {
        setError("Konto z tym adresem e-mail istnieje już przy użyciu innej metody logowania. Zaloguj się dotychczasową metodą.");
      } else if (err?.code === 'auth/operation-not-allowed') {
        setError(`Logowanie przez ${providerName} nie jest jeszcze włączone w Firebase Console.`);
      } else if (err?.code === 'auth/cancelled-popup-request') {
        // Ignoruj wielokrotne kliknięcia
      } else {
        setError(`Logowanie przez ${providerName} nie powiodło się (${err?.code || err?.message || 'Błąd autoryzacji'}).`);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email || !password) {
      setError("Podaj adres e-mail oraz hasło.");
      return;
    }

    if (isRegistering) {
      if (password.length < 6) {
        setError("Hasło powinno składać się z co najmniej 6 znaków.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Hasła nie są identyczne.");
        return;
      }
    }
    
    setIsLoading(true);
    try {
      if (isRegistering) {
        await signUpWithEmail(email, password, displayName.trim() || undefined);
        trackEvent("sign_up", { method: "email" });
      } else {
        await loginWithEmail(email, password);
        trackEvent("login", { method: "email" });
      }
      navigate("/");
    } catch (err: any) {
      console.error(err);
      const code = err.code || "";
      if (code === 'auth/configuration-not-found') {
        setError("Usługa Firebase Authentication nie jest włączona w Twoim projekcie Firebase. Wejdź na console.firebase.google.com -> sekcja 'Authentication' -> kliknij 'Rozpocznij' i włącz metodę Email/Hasło.");
      } else if (code === 'auth/weak-password') {
        setError("Hasło jest zbyt słabe (wymagane minimum 6 znaków).");
      } else if (code === 'auth/invalid-email') {
        setError("Niepoprawny format adresu e-mail.");
      } else if (code === 'auth/email-already-in-use') {
        setError("Konto z tym adresem e-mail już istnieje. Przełącz na zakładkę 'Zaloguj się'.");
      } else if (code === 'auth/user-not-found' || code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setError("Nieprawidłowy adres e-mail lub hasło.");
      } else {
        setError(err.message || "Wystąpił błąd autoryzacji. Spróbuj ponownie.");
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handlePasswordReset = async () => {
    setError(null);
    setInfoMessage(null);
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError("Wpisz najpierw swój adres e-mail powyżej, aby wysłać link do ustawienia lub zresetowania hasła.");
      return;
    }
    setIsSendingReset(true);
    try {
      await resetPassword(cleanEmail);
      setInfoMessage(
        `Wysłaliśmy link do ustawienia/zresetowania hasła na adres ${cleanEmail}. Sprawdź skrzynkę (oraz folder Spam). Po ustawieniu hasła zalogujesz się tutaj e-mailem i hasłem.`
      );
    } catch (err: any) {
      const code = err?.code || "";
      if (code === "auth/invalid-email") {
        setError("Niepoprawny format adresu e-mail.");
      } else if (code === "auth/user-not-found") {
        setError("Nie znaleziono konta dla tego adresu e-mail.");
      } else if (code === "auth/too-many-requests") {
        setError("Zbyt wiele prób. Odczekaj chwilę i spróbuj ponownie.");
      } else {
        setError(err?.message || "Nie udało się wysłać e-maila z linkiem resetującym.");
      }
    } finally {
      setIsSendingReset(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-pastel-bg-light dark:bg-slate-900 text-slate-800 dark:text-slate-100 flex items-center justify-center p-4 pt-[calc(1rem+env(safe-area-inset-top))] sm:p-6 font-sans">
      <div className="max-w-md w-full bg-white dark:bg-slate-800 rounded-[24px] shadow-sm p-6 sm:p-8 border border-slate-100 dark:border-slate-700 flex flex-col items-center text-center">
        
        <div className="mb-3 flex items-center justify-center">
          <KeepGoalsLogo size="lg" />
        </div>
        
        <p className="text-slate-500 dark:text-slate-400 mb-6 font-medium text-sm">
          Aplikacja do zarządzania celami i notatkami z AI
        </p>

        {/* Tab Selection */}
        <div className="flex w-full bg-slate-100 dark:bg-slate-900/60 p-1 rounded-xl mb-6">
          <button
            type="button"
            onClick={() => {
              setIsRegistering(false);
              setError(null);
              setSearchParams({}, { replace: true });
            }}
            className={`flex-1 py-2 text-sm font-semibold rounded-lg transition-all cursor-pointer ${
              !isRegistering
                ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
                : "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            Zaloguj się
          </button>
          <button
            type="button"
            onClick={() => {
              setIsRegistering(true);
              setError(null);
              setSearchParams({ mode: "register" }, { replace: true });
            }}
            className={`flex-1 py-2 text-sm font-semibold rounded-lg transition-all cursor-pointer ${
              isRegistering
                ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm"
                : "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            Załóż konto
          </button>
        </div>

        {/* Formularz Email/Hasło */}
        <form onSubmit={handleSubmit} className="w-full mb-6">
          <div className="space-y-3 text-left">
            {isRegistering && (
              <div>
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1 ml-1">Twoje Imię</label>
                <input
                  type="text"
                  placeholder="np. Jan Kowalski"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#143109] transition-all"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1 ml-1">Adres E-mail</label>
              <input
                type="email"
                placeholder="twoj@email.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#143109] transition-all"
                required
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1 ml-1">
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">Hasło</label>
                {!isRegistering && (
                  <button
                    type="button"
                    onClick={handlePasswordReset}
                    disabled={isSendingReset}
                    className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white underline underline-offset-2 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isSendingReset ? "Wysyłanie..." : "Nie pamiętasz hasła? / Ustaw hasło"}
                  </button>
                )}
              </div>
              <input
                type="password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#143109] transition-all"
                required
              />
            </div>

            {isRegistering && (
              <div>
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1 ml-1">Powtórz Hasło</label>
                <input
                  type="password"
                  placeholder="••••••••"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#143109] transition-all"
                  required
                />
              </div>
            )}
          </div>

          {infoMessage && (
            <div className="text-xs text-slate-700 dark:text-slate-200 mt-4 font-medium bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 py-2.5 px-4 rounded-xl w-full text-left flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-slate-700 dark:text-slate-300" strokeWidth={1.75} />
              <span>{infoMessage}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isLoading}
            className="w-full mt-5 bg-[#143109] hover:bg-blue-600 active:scale-[0.99] text-white py-3.5 px-6 rounded-xl font-semibold shadow-sm transition-all duration-200 flex items-center justify-center cursor-pointer"
          >
            {isLoading ? "Przetwarzanie..." : isRegistering ? "Zarejestruj się" : "Zaloguj się"}
          </button>
        </form>

        <div className="w-full flex items-center mb-6">
          <div className="flex-grow h-px bg-slate-200 dark:bg-slate-700"></div>
          <span className="px-3 text-xs text-slate-400 font-medium uppercase tracking-wider">LUB</span>
          <div className="flex-grow h-px bg-slate-200 dark:bg-slate-700"></div>
        </div>

        {/* Przyciski Social */}
        <div className="w-full space-y-2.5">
          {SOCIAL_AUTH_CONFIG.google && (
            <button
              type="button"
              onClick={() => handleSocialLogin("Google", loginWithGoogle)}
              className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 py-3 px-6 rounded-xl font-semibold shadow-sm transition-colors duration-200 flex items-center justify-center space-x-3 cursor-pointer"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
              </svg>
              <span>Zaloguj przez Google</span>
            </button>
          )}

          {SOCIAL_AUTH_CONFIG.facebook && (
            <button
              type="button"
              onClick={() => handleSocialLogin("Facebook", loginWithFacebook)}
              className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 py-3 px-6 rounded-xl font-semibold shadow-sm transition-colors duration-200 flex items-center justify-center space-x-3 cursor-pointer"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="#1877F2" aria-hidden="true">
                <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
              </svg>
              <span>Zaloguj przez Facebook</span>
            </button>
          )}

          {SOCIAL_AUTH_CONFIG.linkedin && (
            <button
              type="button"
              onClick={() => handleSocialLogin("LinkedIn", loginWithLinkedIn)}
              className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 py-3 px-6 rounded-xl font-semibold shadow-sm transition-colors duration-200 flex items-center justify-center space-x-3 cursor-pointer"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="#0A66C2" aria-hidden="true">
                <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
              </svg>
              <span>Zaloguj przez LinkedIn</span>
            </button>
          )}

          {isIosStandalone && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 text-left bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 leading-relaxed">
              Na iPhone w trybie aplikacji z ekranu głównego Safari ogranicza logowanie Google z obcej domeny. Najwygodniej zalogujesz się powyżej za pomocą adresu <strong>e-mail i hasła</strong>.
            </p>
          )}
        </div>

        {error && (
          <div className="text-xs text-rose-600 dark:text-rose-400 mt-5 font-medium bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/50 py-2.5 px-4 rounded-xl w-full text-left flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
            <span>{error}</span>
          </div>
        )}

        {isDemoMode && (
          <div className="mt-6 p-4 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 rounded-xl text-xs text-amber-800 dark:text-amber-300 text-left">
            <span className="font-bold">Tryb podglądu (Demo):</span> Wpisz dowolny e-mail i hasło lub wybierz Google. Aby aktywować produktywne Firebase Auth na żywo, uzupełnij klucze w `frontend/.env`.
          </div>
        )}

        <div className="w-full mt-6 pt-4 border-t border-slate-100 dark:border-slate-700/70 flex flex-col items-center gap-2">
          <a
            href="https://przemokoduje.com"
            className="inline-flex items-center justify-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#005BBF] dark:text-slate-400 dark:hover:text-white transition-colors"
          >
            <span>←</span>
            <span>Wróć na przemokoduje.com</span>
          </a>
          <div className="flex items-center justify-center gap-2 text-[11px] text-slate-400 dark:text-slate-500">
            <a
              href="https://przemokoduje.com/privacy.html#cookies"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[#005BBF] dark:hover:text-slate-300 transition-colors"
            >
              Polityka prywatności i cookies
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="https://przemokoduje.com/data-deletion.html"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[#005BBF] dark:hover:text-slate-300 transition-colors"
            >
              Usunięcie danych
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
