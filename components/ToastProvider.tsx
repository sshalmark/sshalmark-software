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
  CheckCircleIcon,
  CloseIcon,
  InfoCircleIcon,
} from "@/components/Icons";

export type ToastVariant = "success" | "error" | "info";

interface ToastItem {
  id: string;
  variant: ToastVariant;
  message: string;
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
    (variant: ToastVariant, message: string) => {
      const clean = message.trim();
      if (!clean) return;
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      setToasts((prev) => [...prev.slice(-3), { id, variant, message: clean }]);

      timersRef.current[id] = setTimeout(() => {
        dismissToast(id);
      }, 3600);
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
        className="pointer-events-none fixed left-1/2 top-4 z-[100] flex w-full max-w-md -translate-x-1/2 flex-col items-center gap-2 px-4 print:hidden"
      >
        {toasts.map((toast) => {
          const style = TOAST_STYLES[toast.variant];
          return (
            <div
              key={toast.id}
              role="status"
              className={`pointer-events-auto flex w-full items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-[12.5px] font-medium transition-all ${style.card}`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className={`shrink-0 ${style.iconWrap}`}>
                  {toast.variant === "success" ? (
                    <CheckCircleIcon className="h-4 w-4" />
                  ) : toast.variant === "error" ? (
                    <AlertCircleIcon className="h-4 w-4" />
                  ) : (
                    <InfoCircleIcon className="h-4 w-4" />
                  )}
                </span>
                <span className="break-words leading-snug">{toast.message}</span>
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
