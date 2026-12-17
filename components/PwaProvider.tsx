"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Image from "next/image";
import { CloseIcon, InstallAppIcon } from "@/components/Icons";
import { useToast } from "@/components/ToastProvider";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export interface PwaBrandState {
  companyName: string;
  tagline: string;
  logoUrl: string;
  hasCustomLogo: boolean;
}

type DeviceInstallPlatform =
  | "ios"
  | "macos-safari"
  | "android"
  | "desktop";

interface PwaContextValue {
  brand: PwaBrandState;
  iconVersion: number;
  canPromptInstall: boolean;
  isStandalone: boolean;
  isInstalling: boolean;
  platform: DeviceInstallPlatform;
  triggerInstall: () => Promise<void>;
}

const DEFAULT_BRAND_STATE: PwaBrandState = {
  companyName: "SS Halmark",
  tagline: "BIS Recognised Assaying & Hallmarking Centre",
  logoUrl: "",
  hasCustomLogo: false,
};

const PwaContext = createContext<PwaContextValue | null>(null);

export function usePwa(): PwaContextValue {
  const ctx = useContext(PwaContext);
  if (!ctx) {
    throw new Error("usePwa must be used within <PwaProvider>.");
  }
  return ctx;
}

function detectInstallPlatform(): DeviceInstallPlatform {
  if (typeof navigator === "undefined") return "desktop";
  const ua = navigator.userAgent || "";
  const isIosDevice =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (isIosDevice) return "ios";

  if (/Android/i.test(ua)) return "android";

  const isSafari =
    /Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/i.test(ua);
  if (isSafari && /Macintosh/i.test(ua)) return "macos-safari";

  return "desktop";
}

function checkIsStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const standaloneMedia = window.matchMedia?.(
    "(display-mode: standalone)"
  ).matches;
  const iosStandalone = Boolean(
    (navigator as { standalone?: boolean }).standalone
  );
  return standaloneMedia || iosStandalone;
}

function refreshDomHeadIcons(version: number): void {
  if (typeof document === "undefined") return;
  const selectors = [
    'link[rel="icon"]',
    'link[rel="shortcut icon"]',
    'link[rel="apple-touch-icon"]',
  ];
  const links = document.querySelectorAll<HTMLLinkElement>(selectors.join(","));
  links.forEach((link) => {
    try {
      const url = new URL(link.href, window.location.origin);
      if (url.pathname === "/api/pwa-icon") {
        url.searchParams.set("v", String(version));
        link.href = `${url.pathname}${url.search}`;
      }
    } catch {
      // Ignore malformed icon URLs
    }
  });
}

export function PwaProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [brand, setBrand] = useState<PwaBrandState>(DEFAULT_BRAND_STATE);
  const [iconVersion, setIconVersion] = useState<number>(1);
  const [canPromptInstall, setCanPromptInstall] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);
  const [platform, setPlatform] = useState<DeviceInstallPlatform>("desktop");
  const [guideOpen, setGuideOpen] = useState(false);

  const deferredPromptRef = useRef<BeforeInstallPromptEvent | null>(null);
  const swRegRef = useRef<ServiceWorkerRegistration | null>(null);

  const fetchBrand = useCallback((bumpVersion = false) => {
    fetch("/api/pwa-brand", { method: "GET", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Partial<PwaBrandState> | null) => {
        if (!data) return;
        setBrand({
          companyName: data.companyName?.trim() || "SS Halmark",
          tagline:
            data.tagline?.trim() ||
            "BIS Recognised Assaying & Hallmarking Centre",
          logoUrl: data.logoUrl?.trim() || "",
          hasCustomLogo: Boolean(data.hasCustomLogo),
        });
        if (bumpVersion) {
          const nextVer = Date.now();
          setIconVersion(nextVer);
          refreshDomHeadIcons(nextVer);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const initTimer = setTimeout(() => {
      setPlatform(detectInstallPlatform());
      setIsStandalone(checkIsStandalone());
      fetchBrand(false);
    }, 0);

    // Register network-only service worker for PWA installability across Chrome/Edge/Android
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .then((reg) => {
          swRegRef.current = reg;
        })
        .catch(() => undefined);
    }

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      deferredPromptRef.current = event as BeforeInstallPromptEvent;
      setCanPromptInstall(true);
    };

    const handleAppInstalled = () => {
      deferredPromptRef.current = null;
      setCanPromptInstall(false);
      setIsStandalone(true);
      setGuideOpen(false);
      toast.success("App installed on your device.");
    };

    const handleSettingsUpdated = () => {
      fetchBrand(true);
      void swRegRef.current?.update().catch(() => undefined);
    };

    const mediaQuery = window.matchMedia?.("(display-mode: standalone)");
    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      setIsStandalone(e.matches);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    window.addEventListener("ss-halmark-settings-updated", handleSettingsUpdated);
    mediaQuery?.addEventListener?.("change", handleDisplayModeChange);

    return () => {
      clearTimeout(initTimer);
      window.removeEventListener(
        "beforeinstallprompt",
        handleBeforeInstallPrompt
      );
      window.removeEventListener("appinstalled", handleAppInstalled);
      window.removeEventListener(
        "ss-halmark-settings-updated",
        handleSettingsUpdated
      );
      mediaQuery?.removeEventListener?.("change", handleDisplayModeChange);
    };
  }, [fetchBrand, toast]);

  useEffect(() => {
    if (!guideOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setGuideOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [guideOpen]);

  const triggerInstall = useCallback(async () => {
    if (checkIsStandalone()) {
      toast.info(`${brand.companyName} is already running as an installed app.`);
      return;
    }

    const promptEvent = deferredPromptRef.current;
    if (promptEvent) {
      setIsInstalling(true);
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice.outcome === "accepted") {
          deferredPromptRef.current = null;
          setCanPromptInstall(false);
        }
      } catch {
        setGuideOpen(true);
      } finally {
        setIsInstalling(false);
      }
      return;
    }

    // Native prompt not yet fired or browser requires manual install flow (iOS/macOS Safari)
    setGuideOpen(true);
  }, [brand.companyName, toast]);

  return (
    <PwaContext.Provider
      value={{
        brand,
        iconVersion,
        canPromptInstall,
        isStandalone,
        isInstalling,
        platform,
        triggerInstall,
      }}
    >
      {children}

      {guideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Install ${brand.companyName}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4 py-6 backdrop-blur-[1px]"
          onClick={() => setGuideOpen(false)}
        >
          <div
            className="w-full max-w-md overflow-hidden rounded-lg border border-[#71717a] bg-white shadow-[0_20px_50px_-12px_rgba(0,0,0,0.22)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex h-10 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3.5 text-white">
              <div className="flex items-center gap-2">
                <InstallAppIcon className="h-4 w-4" />
                <span className="text-[12.5px] font-medium uppercase tracking-[0.02em]">
                  Install {brand.companyName} App
                </span>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                aria-label="Close install instructions"
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-white/30 bg-white/15 text-white hover:bg-white/25"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-3.5 p-4 text-[12px] text-[#27272a]">
              <div className="flex items-center gap-3 rounded-md border border-[#e4e4e7] bg-[#fafafa] p-3">
                <Image
                  src={`/api/pwa-icon?size=192&v=${iconVersion}`}
                  alt={`${brand.companyName} app icon`}
                  width={48}
                  height={48}
                  unoptimized
                  className="h-12 w-12 shrink-0 rounded-lg border border-[#e4e4e7] bg-white object-contain p-0.5"
                />
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-medium text-[#171717]">
                    {brand.companyName}
                  </div>
                  <div className="truncate text-[11px] text-[#52525b]">
                    {brand.hasCustomLogo
                      ? "Using Business Info logo as device app icon"
                      : "Default app icon (upload logo in Utilities -> Settings)"}
                  </div>
                </div>
              </div>

              {platform === "ios" ? (
                <div className="space-y-1.5 rounded-md border border-[#dbeafe] bg-[#eff6ff] p-3 text-[#1e3a8a]">
                  <div className="font-medium">Install on iPhone / iPad (Safari)</div>
                  <ol className="list-inside list-decimal space-y-1 text-[11.5px]">
                    <li>
                      Tap the <strong>Share</strong> button in Safari&apos;s toolbar.
                    </li>
                    <li>
                      Scroll down and tap <strong>Add to Home Screen</strong>.
                    </li>
                    <li>
                      Tap <strong>Add</strong> in the top-right corner.
                    </li>
                  </ol>
                </div>
              ) : platform === "macos-safari" ? (
                <div className="space-y-1.5 rounded-md border border-[#dbeafe] bg-[#eff6ff] p-3 text-[#1e3a8a]">
                  <div className="font-medium">Install on macOS Safari</div>
                  <ol className="list-inside list-decimal space-y-1 text-[11.5px]">
                    <li>
                      Open <strong>File</strong> in the top menu bar (or click{" "}
                      <strong>Share</strong>).
                    </li>
                    <li>
                      Click <strong>Add to Dock</strong> and confirm{" "}
                      <strong>Add</strong>.
                    </li>
                  </ol>
                </div>
              ) : platform === "android" ? (
                <div className="space-y-1.5 rounded-md border border-[#d1fae5] bg-[#ecfdf5] p-3 text-[#065f46]">
                  <div className="font-medium">Install on Android Chrome / Edge</div>
                  <ol className="list-inside list-decimal space-y-1 text-[11.5px]">
                    <li>
                      Tap the browser menu icon (<strong>⋮</strong>) at top-right.
                    </li>
                    <li>
                      Tap <strong>Install app</strong> or{" "}
                      <strong>Add to Home screen</strong>.
                    </li>
                  </ol>
                </div>
              ) : (
                <div className="space-y-1.5 rounded-md border border-[#d1fae5] bg-[#ecfdf5] p-3 text-[#065f46]">
                  <div className="font-medium">
                    Install on Desktop (Chrome / Edge / Brave)
                  </div>
                  <ol className="list-inside list-decimal space-y-1 text-[11.5px]">
                    <li>
                      Look at the right side of your browser&apos;s top address
                      bar and click the <strong>Install app</strong> icon.
                    </li>
                    <li>
                      Or open browser menu (<strong>⋮</strong> / <strong>⋯</strong>)
                      → <strong>Save and share</strong> / <strong>Apps</strong> →{" "}
                      <strong>Install {brand.companyName}</strong>.
                    </li>
                  </ol>
                  <p className="pt-1 text-[11px] text-[#047857]">
                    Note: Direct 1-click install prompt requires HTTPS (or{" "}
                    <code>localhost</code>) and disappears if the app is already
                    installed on this computer.
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#d4d4d8] bg-[#f4f4f5] px-4 py-2.5">
              {canPromptInstall && (
                <button
                  type="button"
                  onClick={() => void triggerInstall()}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 border border-[#047857] bg-[#047857] px-3.5 text-[12px] font-medium text-white hover:bg-[#065f46]"
                >
                  <InstallAppIcon className="h-3.5 w-3.5" />
                  <span>Install Now</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="inline-flex h-8 cursor-pointer items-center border border-[#71717a] bg-white px-3.5 text-[12px] font-medium text-[#18181b] hover:bg-[#fafafa]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </PwaContext.Provider>
  );
}
