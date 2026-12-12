"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AlertCircleIcon,
  ArrowRightIcon,
  CheckCircleIcon,
  CloseIcon,
  InfoCircleIcon,
} from "@/components/Icons";

export type ToastVariant = "success" | "error" | "info";

interface ToastItem {
  id: string;
  variant: ToastVariant;
  message: string;
  actionUrl?: string;
  actionLabel?: string;
}

interface ToastContextValue {
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
  showToast: (variant: ToastVariant, message: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TOAST_STYLES: Record<
  ToastVariant,
  {
    card: string;
    iconWrap: string;
    closeBtn: string;
  }
> = {
  success: {
    card: "border-[#a7f3d0] bg-[#ecfdf5] text-[#065f46] shadow-[0_10px_28px_-6px_rgba(16,185,129,0.22),0_2px_6px_-1px_rgba(0,0,0,0.05)]",
    iconWrap: "text-[#18a957]",
    closeBtn: "text-[#047857] hover:bg-[#d1fae5]",
  },
  error: {
    card: "border-[#fecaca] bg-[#fef2f2] text-[#991b1b] shadow-[0_10px_28px_-6px_rgba(220,38,38,0.2),0_2px_6px_-1px_rgba(0,0,0,0.05)]",
    iconWrap: "text-[#dc2626]",
    closeBtn: "text-[#b91c1c] hover:bg-[#fee2e2]",
  },
  info: {
    card: "border-[#bfdbfe] bg-[#eff6ff] text-[#1e40af] shadow-[0_10px_28px_-6px_rgba(37,99,235,0.2),0_2px_6px_-1px_rgba(0,0,0,0.05)]",
    iconWrap: "text-[#2563eb]",
    closeBtn: "text-[#1d4ed8] hover:bg-[#dbeafe]",
  },
};

function parseToastMessage(raw: string): {
  message: string;
  actionUrl?: string;
  actionLabel?: string;
} {
  const urlMatch = raw.match(/https:\/\/[^\s)"']+/);
  if (!urlMatch) {
    return { message: raw };
  }

  const url = urlMatch[0];
  const isFirebaseIndexLink =
    url.includes("console.firebase.google.com") &&
    (raw.toLowerCase().includes("index") || url.includes("indexes"));

  const stripped = raw
    .replace(url, "")
    .replace(/\s*You can create it here:\s*/i, " ")
    .replace(/\s+/g, " ")
    .trim();

  return {
    message:
      stripped ||
      (isFirebaseIndexLink
        ? "This query requires a Firebase Firestore index."
        : raw),
    actionUrl: url,
    actionLabel: isFirebaseIndexLink ? "Create Index in Firebase" : "Open Link",
  };
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current[id];
    if (timer) {
      clearTimeout(timer);
      delete timersRef.current[id];
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (variant: ToastVariant, rawMessage: string) => {
      const clean = rawMessage.trim();
      if (!clean) return;
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const parsed = parseToastMessage(clean);

      setToasts((prev) => [
        ...prev.slice(-3),
        {
          id,
          variant,
          message: parsed.message,
          actionUrl: parsed.actionUrl,
          actionLabel: parsed.actionLabel,
        },
      ]);

      // Keep action-link errors visible longer so the user has time to click
      const durationMs = parsed.actionUrl ? 20000 : 3600;
      timersRef.current[id] = setTimeout(() => {
        dismissToast(id);
      }, durationMs);
    },
    [dismissToast]
  );

  useEffect(() => {
    const activeTimers = timersRef.current;
    return () => {
      for (const timer of Object.values(activeTimers)) {
        clearTimeout(timer);
      }
    };
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({
      success: (msg: string) => showToast("success", msg),
      error: (msg: string) => showToast("error", msg),
      info: (msg: string) => showToast("info", msg),
      showToast,
    }),
    [showToast]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}

      {/* Top-Center Toast Container */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed left-1/2 top-4 z-[100] flex w-full max-w-lg -translate-x-1/2 flex-col items-center gap-2 px-4 print:hidden"
      >
        {toasts.map((toast) => {
          const style = TOAST_STYLES[toast.variant];
          return (
            <div
              key={toast.id}
              role="status"
              className={`pointer-events-auto flex w-full items-start justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-[12.5px] font-medium transition-all ${style.card}`}
            >
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <span className={`mt-0.5 shrink-0 ${style.iconWrap}`}>
                  {toast.variant === "success" ? (
                    <CheckCircleIcon className="h-4 w-4" />
                  ) : toast.variant === "error" ? (
                    <AlertCircleIcon className="h-4 w-4" />
                  ) : (
                    <InfoCircleIcon className="h-4 w-4" />
                  )}
                </span>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="break-words leading-snug">{toast.message}</p>
                  {toast.actionUrl && (
                    <a
                      href={toast.actionUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded border border-[#dc2626]/30 bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#b91c1c] transition-colors hover:bg-[#fee2e2]"
                    >
                      <span>{toast.actionLabel}</span>
                      <ArrowRightIcon className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className={`flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded transition-colors ${style.closeBtn}`}
              >
                <CloseIcon className="h-3 w-3" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return ctx;
}
