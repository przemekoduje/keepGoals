import { useEffect, useState } from "react";

export function isStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  const matchStandalone =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches;
  const iosStandalone = Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
  return matchStandalone || iosStandalone;
}

export function isMobileOrPwaViewport(): boolean {
  if (typeof window === "undefined") return false;
  const isSmallScreen =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 767px)").matches;
  return isSmallScreen || isStandalonePwa();
}

/**
 * Reaktywny hook zwracający `true` wyłącznie w wersji mobilnej (< 768px)
 * lub w zainstalowanej aplikacji PWA (tryb standalone). Desktop pozostaje bez zmian.
 */
export function useIsMobileOrPwa(): boolean {
  const [matches, setMatches] = useState<boolean>(() => isMobileOrPwaViewport());

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => setMatches(mq.matches || isStandalonePwa());
    update();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", update);
      return () => mq.removeEventListener("change", update);
    }
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, []);

  return matches;
}
