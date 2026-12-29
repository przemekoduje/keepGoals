const DEFAULT_VIEWPORT_CONTENT =
  "width=device-width, initial-scale=1.0, viewport-fit=cover";
const RESET_VIEWPORT_CONTENT =
  "width=device-width, initial-scale=1.0, maximum-scale=1.0, viewport-fit=cover";

let userPinchZoomed = false;
let pinchActive = false;
let resetTimerId: number | null = null;
let installed = false;

function getViewportMeta(): HTMLMetaElement | null {
  if (typeof document === "undefined") return null;
  return document.querySelector('meta[name="viewport"]');
}

function getCurrentScale(): number {
  if (typeof window === "undefined") return 1;
  const vvScale = window.visualViewport?.scale;
  if (typeof vvScale === "number" && vvScale > 0) return vvScale;
  return 1;
}

/**
 * Przywraca 100% skali viewportu (bez blokowania ręcznego pinch-to-zoomu),
 * jeśli strona została powiększona automatycznie przez przeglądarkę (np. iOS Safari/PWA
 * po focusie na polu tekstowym lub po zmianie orientacji).
 */
export function resetViewportZoomIfAutomatic(force = false): void {
  if (typeof window === "undefined") return;
  if (!force && (userPinchZoomed || pinchActive)) return;

  const scale = getCurrentScale();
  if (!force && scale <= 1.01) {
    if (window.scrollX !== 0) {
      window.scrollTo({ left: 0, top: window.scrollY, behavior: "instant" as ScrollBehavior });
    }
    return;
  }

  const meta = getViewportMeta();
  if (!meta) return;

  if (resetTimerId !== null) {
    window.clearTimeout(resetTimerId);
    resetTimerId = null;
  }

  // Chwilowe ustawienie maximum-scale=1.0 wymusza w WebKit/iOS powrót do 100%,
  // po czym natychmiast zdejmujemy ograniczenie, aby użytkownik mógł ręcznie powiększać.
  meta.setAttribute("content", RESET_VIEWPORT_CONTENT);
  if (window.scrollX !== 0) {
    window.scrollTo({ left: 0, top: window.scrollY, behavior: "instant" as ScrollBehavior });
  }

  resetTimerId = window.setTimeout(() => {
    meta.setAttribute("content", DEFAULT_VIEWPORT_CONTENT);
    resetTimerId = null;
  }, 150);
}

export function installMobileViewportGuard(): () => void {
  if (typeof window === "undefined" || installed) return () => {};
  installed = true;

  const onTouchStart = (e: TouchEvent) => {
    if (e.touches && e.touches.length >= 2) {
      pinchActive = true;
      userPinchZoomed = true;
    }
  };

  const onTouchEnd = (e: TouchEvent) => {
    if (!e.touches || e.touches.length < 2) {
      pinchActive = false;
      // Jeśli użytkownik sam oddalił z powrotem do 100%, wyłącz flagę ręcznego zoomu
      window.setTimeout(() => {
        if (getCurrentScale() <= 1.02) {
          userPinchZoomed = false;
        }
      }, 120);
    }
  };

  const onViewportResize = () => {
    const scale = getCurrentScale();
    if (scale <= 1.02 && !pinchActive) {
      userPinchZoomed = false;
    }
  };

  const onFocusOut = () => {
    // Po zamknięciu klawiatury ekranowej na iOS przywróć 100% widoku (jeśli nie było ręcznego pinch-zoomu)
    window.setTimeout(() => {
      const active = document.activeElement;
      const isStillEditing =
        active &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          active.tagName === "SELECT" ||
          active.getAttribute("contenteditable") === "true");
      if (!isStillEditing) {
        resetViewportZoomIfAutomatic();
      }
    }, 120);
  };

  const onOrientationOrShow = () => {
    userPinchZoomed = false;
    window.setTimeout(() => {
      resetViewportZoomIfAutomatic(true);
    }, 150);
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") {
      window.setTimeout(() => {
        resetViewportZoomIfAutomatic();
      }, 120);
    }
  };

  window.addEventListener("touchstart", onTouchStart, { passive: true });
  window.addEventListener("touchend", onTouchEnd, { passive: true });
  window.addEventListener("touchcancel", onTouchEnd, { passive: true });
  window.visualViewport?.addEventListener("resize", onViewportResize);
  document.addEventListener("focusout", onFocusOut, true);
  window.addEventListener("orientationchange", onOrientationOrShow);
  window.addEventListener("pageshow", onOrientationOrShow);
  document.addEventListener("visibilitychange", onVisibilityChange);

  return () => {
    installed = false;
    window.removeEventListener("touchstart", onTouchStart);
    window.removeEventListener("touchend", onTouchEnd);
    window.removeEventListener("touchcancel", onTouchEnd);
    window.visualViewport?.removeEventListener("resize", onViewportResize);
    document.removeEventListener("focusout", onFocusOut, true);
    window.removeEventListener("orientationchange", onOrientationOrShow);
    window.removeEventListener("pageshow", onOrientationOrShow);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}
