import React, { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { trackEvent } from "../utils/analytics";
import {
  ArrowRight,
  Check,
  ClipboardCheck,
  FolderKanban,
  Mic,
  Share2,
  Target,
  Building2,
  Camera,
} from "lucide-react";

export const Landing: React.FC = () => {
  const headerRef = useRef<HTMLElement | null>(null);
  const featuresRef = useRef<HTMLElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);

  const resetOverscrollTransform = () => {
    if (mainRef.current) {
      mainRef.current.style.transform = "";
    }
  };

  const cancelSpringScroll = () => {
    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
    resetOverscrollTransform();
  };

  useEffect(() => {
    const onUserInterrupt = () => cancelSpringScroll();
    window.addEventListener("wheel", onUserInterrupt, { passive: true });
    window.addEventListener("touchstart", onUserInterrupt, { passive: true });
    return () => {
      cancelSpringScroll();
      window.removeEventListener("wheel", onUserInterrupt);
      window.removeEventListener("touchstart", onUserInterrupt);
    };
  }, []);

  const handleSpringScrollToFeatures = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    const targetEl = featuresRef.current;
    if (!targetEl) return;

    cancelSpringScroll();

    // Wyrównaj górną krawędź sekcji #funkcje dokładnie do dolnej krawędzi paska nagłówka
    const headerBottom = headerRef.current?.getBoundingClientRect().bottom ?? 64;
    const desiredTarget = Math.round(window.scrollY + targetEl.getBoundingClientRect().top - headerBottom);
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const targetY = Math.min(Math.max(0, desiredTarget), maxScroll);

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      window.scrollTo({ top: targetY, behavior: "auto" });
      return;
    }

    // Fizyka tłumionej sprężyny (wyraźne, miękkie przeregulowanie i powrót na idealną pozycję)
    let position = window.scrollY;
    let velocity = 0;
    const stiffness = 165;
    const damping = 14.5;
    let lastTime = performance.now();

    const step = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.032);
      lastTime = now;

      const displacement = position - targetY;
      const springForce = -stiffness * displacement;
      const dampingForce = -damping * velocity;
      const acceleration = springForce + dampingForce;

      velocity += acceleration * dt;
      position += velocity * dt;

      const clampedPos = Math.min(Math.max(0, position), maxScroll);
      window.scrollTo({ top: clampedPos, behavior: "instant" as ScrollBehavior });

      // Jeśli przeregulowanie wychodzi poza maxScroll na wysokim ekranie, przenosimy je płynnie na translateY
      if (mainRef.current) {
        const overflow = position - clampedPos;
        if (Math.abs(overflow) > 0.25) {
          const elasticShift = Math.max(-32, Math.min(32, -overflow * 0.55));
          mainRef.current.style.transform = `translate3d(0, ${elasticShift.toFixed(2)}px, 0)`;
        } else {
          mainRef.current.style.transform = "";
        }
      }

      if (Math.abs(displacement) < 0.4 && Math.abs(velocity) < 4) {
        window.scrollTo({ top: targetY, behavior: "instant" as ScrollBehavior });
        resetOverscrollTransform();
        scrollRafRef.current = null;
        return;
      }

      scrollRafRef.current = requestAnimationFrame(step);
    };

    scrollRafRef.current = requestAnimationFrame(step);
  };

  return (
    <div className="min-h-screen bg-[#F4F6FA] text-[#191C23] font-sans antialiased flex flex-col overflow-x-clip">
      {/* Sticky Top Navigation */}
      <header
        ref={headerRef}
        className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/75 pt-[env(safe-area-inset-top)]"
      >
        <div className="max-w-6xl mx-auto px-4 sm:px-8 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0 shrink-0">
            <Link to="/" className="inline-flex items-center gap-2 text-[#0B0D11] no-underline whitespace-nowrap">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 100 92"
                width="22"
                height="20"
                fill="currentColor"
                aria-hidden="true"
                className="shrink-0"
              >
                <path d="M25.4 0H87.3L63.5 30.9H100L52.1 91.5V63.3H17.5L39.5 32.4H0L25.4 0Z" />
              </svg>
              <span className="font-bold text-base sm:text-lg tracking-tight">KeepGoals</span>
            </Link>
            <a
              href="https://przemokoduje.com"
              className="hidden sm:inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-[#0B0D11] transition-colors pl-3 border-l border-slate-200 whitespace-nowrap"
            >
              <span>←</span>
              <span>przemokoduje.com</span>
            </a>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <Link
              to="/login"
              onClick={() => trackEvent("landing_cta_click", { location: "header_login" })}
              className="text-xs sm:text-sm font-medium text-slate-700 hover:text-[#0B0D11] px-2.5 sm:px-3.5 py-2 rounded-full transition-colors whitespace-nowrap"
            >
              Zaloguj się
            </Link>
            <Link
              to="/login?mode=register"
              onClick={() => trackEvent("landing_cta_click", { location: "header_start" })}
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-white bg-[#0B0D11] hover:bg-slate-800 px-3.5 sm:px-4 py-2 rounded-full transition-colors shadow-xs whitespace-nowrap"
            >
              <span className="sm:hidden">Zacznij</span>
              <span className="hidden sm:inline">Zacznij za darmo</span>
              <ArrowRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            </Link>
          </div>
        </div>
      </header>

      <main ref={mainRef} className="flex-1 will-change-transform">
        {/* Hero Section */}
        <section className="max-w-6xl mx-auto px-5 sm:px-8 pt-12 sm:pt-16 pb-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
            <div className="lg:col-span-6 space-y-6">
              <h1 className="text-3xl sm:text-5xl font-bold tracking-tight leading-[1.12] text-[#191C23]">
                Zamień luźne notatki, głosówki i zdjęcia w gotowe protokoły i cele.
              </h1>

              <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl">
                KeepGoals to inteligentna przestrzeń robocza, która porządkuje Twoje notatki z odbiorów mieszkań, przeglądów budowlanych, projektów i codziennych zadań — z pomocą AI, bez chaosu w telefonie.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  to="/login?mode=register"
                  onClick={() => trackEvent("landing_cta_click", { location: "hero" })}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-[#143109] hover:bg-[#005BBF] text-white font-semibold text-sm sm:text-base transition-colors shadow-sm"
                >
                  <span>Załóż darmowe konto</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <a
                  href="#funkcje"
                  onClick={handleSpringScrollToFeatures}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-white hover:bg-slate-50 text-slate-700 font-semibold text-sm sm:text-base border border-slate-200 transition-colors cursor-pointer"
                >
                  <span>Zobacz jak działa</span>
                </a>
              </div>
            </div>

            {/* Realistic Product UI Preview */}
            <div className="lg:col-span-6">
              <div className="rounded-3xl bg-white border border-slate-200/80 shadow-xl shadow-slate-900/5 p-5 sm:p-6">
                <div className="flex items-center justify-between pb-4 mb-4 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-slate-200" />
                    <span className="w-2.5 h-2.5 rounded-full bg-slate-200" />
                    <span className="w-2.5 h-2.5 rounded-full bg-slate-200" />
                    <span className="ml-2 text-xs font-semibold text-slate-500">
                      Podgląd przestrzeni po zalogowaniu
                    </span>
                  </div>
                  <span className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700">
                    AI Aktywne
                  </span>
                </div>

                {/* Fake Quick Input Bar */}
                <div className="rounded-2xl border border-slate-200 bg-[#F8F9FD] px-4 py-3 mb-4 flex items-center justify-between gap-3">
                  <span className="text-xs sm:text-sm text-slate-400">
                    Zanotuj, nagraj głosówkę lub dodaj zdjęcie z odbioru...
                  </span>
                  <div className="flex items-center gap-2 text-slate-400 shrink-0">
                    <Mic className="w-4 h-4 text-[#005BBF]" />
                    <Camera className="w-4 h-4" />
                  </div>
                </div>

                {/* Masonry Preview Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">
                        Odbiór mieszkania
                      </span>
                      <ClipboardCheck className="w-4 h-4 text-blue-600" />
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Lokal 42B — Protokół usterek
                    </h3>
                    <ul className="text-xs text-slate-600 space-y-1.5">
                      <li className="flex items-start gap-1.5">
                        <Check className="w-3.5 h-3.5 text-slate-600 shrink-0 mt-0.5" strokeWidth={2} />
                        <span>Rysa na szybie balkonu (3 zdjęcia)</span>
                      </li>
                      <li className="flex items-start gap-1.5">
                        <span className="text-amber-500 font-bold">•</span>
                        <span>Kąt prosty w łazience — do poprawki</span>
                      </li>
                    </ul>
                  </div>

                  <div className="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-violet-50 text-violet-700">
                        Notatka głosowa AI
                      </span>
                      <Mic className="w-4 h-4 text-violet-600" />
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Podsumowanie spotkania z klientem
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      AI wyodrębniło 3 zadania do delegowania, budżet 420 tys. zł oraz termin prezentacji na czwartek.
                    </p>
                  </div>

                  <div className="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                        Cel Q2 · 75%
                      </span>
                      <Target className="w-4 h-4 text-emerald-600" />
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Przeglądy roczne — Osiedle Parkowe
                    </h3>
                    <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div className="h-full w-3/4 rounded-full bg-emerald-600" />
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200/80 bg-[#F8F9FD] p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800">
                        Udostępniono linkiem
                      </span>
                      <Share2 className="w-4 h-4 text-slate-500" />
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Lista prac dla ekipy remontowej
                    </h3>
                    <p className="text-xs text-slate-500">
                      Podgląd tylko-do-odczytu dla wykonawcy bez zakładania konta.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Dolna część strony od #funkcje (min. 100vh - nagłówek, aby #funkcje zawsze mogło zrównać się z dolną krawędzią nagłówka) */}
        <div className="min-h-[calc(100vh-4rem)] flex flex-col justify-between">
          <div>
            {/* Features Section */}
            <section
              id="funkcje"
              ref={featuresRef}
              className="scroll-mt-16 bg-white border-y border-slate-200/75 py-16"
            >
          <div className="max-w-6xl mx-auto px-5 sm:px-8">
            <div className="max-w-2xl mb-10">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#191C23]">
                Wszystko, co czeka na Ciebie po zalogowaniu
              </h2>
              <p className="mt-2.5 text-slate-600 text-sm sm:text-base">
                Zaprojektowane z myślą o szybkim zbieraniu informacji w terenie i błyskawicznym porządkowaniu ich przy biurku.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
              <div className="rounded-2xl border border-slate-200/80 bg-[#F8F9FD] p-6 space-y-3">
                <span className="w-10 h-10 rounded-xl bg-blue-100 text-[#005BBF] inline-flex items-center justify-center">
                  <Mic className="w-5 h-5" />
                </span>
                <h3 className="font-bold text-base text-[#191C23]">Notatki multimedialne AI</h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Nagrywaj głos, dodawaj zdjęcia i filmy — AI zamieni je w czytelny tekst, wypunktowania i konkretne kroki.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-[#F8F9FD] p-6 space-y-3">
                <span className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 inline-flex items-center justify-center">
                  <ClipboardCheck className="w-5 h-5" />
                </span>
                <h3 className="font-bold text-base text-[#191C23]">Przeglądy i odbiory</h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Dedykowane widoki i filtry dla odbiorów mieszkań oraz okresowych przeglądów budowlanych ze zdjęciami.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-[#F8F9FD] p-6 space-y-3">
                <span className="w-10 h-10 rounded-xl bg-violet-100 text-violet-700 inline-flex items-center justify-center">
                  <FolderKanban className="w-5 h-5" />
                </span>
                <h3 className="font-bold text-base text-[#191C23]">Projekty, cele i delegowanie</h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Łącz notatki w projekty, śledź cele, deleguj zadania współpracownikom i udostępniaj wybrane notatki linkiem.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-[#F8F9FD] p-6 space-y-3">
                <span className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 inline-flex items-center justify-center">
                  <Building2 className="w-5 h-5" />
                </span>
                <h3 className="font-bold text-base text-[#191C23]">Połączone z AgentOS</h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Pracujesz w nieruchomościach? KeepGoals integruje się bezpośrednio z Twoim panelem AgentOS.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Bottom CTA */}
        <section className="max-w-6xl mx-auto px-5 sm:px-8 py-16">
          <div className="rounded-3xl bg-[#143109] text-white p-8 sm:p-12 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="max-w-xl space-y-2">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
                Gotowy uporządkować swoje notatki i projekty?
              </h2>
              <p className="text-sm sm:text-base text-white/80">
                Zaloguj się jednym kliknięciem przez Google, Facebook lub adres e-mail i zacznij korzystać z KeepGoals od razu.
              </p>
            </div>
            <Link
              to="/login"
              onClick={() => trackEvent("landing_cta_click", { location: "bottom" })}
              className="shrink-0 inline-flex items-center gap-2 px-7 py-3.5 rounded-full bg-white text-[#143109] hover:bg-slate-100 font-semibold text-sm sm:text-base transition-colors"
            >
              <span>Przejdź do logowania</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </section>
          </div>

          {/* Footer */}
          <footer className="border-t border-slate-200/75 bg-white py-6">
            <div className="max-w-6xl mx-auto px-5 sm:px-8 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
              <span>© 2026 KeepGoals · część ekosystemu przemokoduje.com</span>
              <div className="flex items-center gap-4">
                <a href="https://przemokoduje.com" className="hover:text-[#005BBF] transition-colors">
                  przemokoduje.com
                </a>
                <a
                  href="https://przemokoduje.com/privacy.html#cookies"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[#005BBF] transition-colors"
                >
                  Polityka prywatności i cookies
                </a>
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new Event("pk:open-cookie-settings"))}
                  className="hover:text-[#005BBF] transition-colors cursor-pointer bg-transparent border-0 p-0 text-xs text-inherit"
                >
                  Ustawienia cookies
                </button>
                <a
                  href="https://przemokoduje.com/data-deletion.html"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[#005BBF] transition-colors"
                >
                  Usunięcie danych
                </a>
              </div>
            </div>
          </footer>
        </div>
      </main>
    </div>
  );
};
