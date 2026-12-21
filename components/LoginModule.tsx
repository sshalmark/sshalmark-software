"use client";

import { useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import { signInWithEmailAndPassword, signOut } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { useAuth } from "@/components/AuthProvider";
import { BrandMark, InstallAppIcon } from "@/components/Icons";
import { usePwa } from "@/components/PwaProvider";
import { useToast } from "@/components/ToastProvider";

export function LoginModule() {
  const toast = useToast();
  const { refreshSession } = useAuth();
  const {
    brand,
    iconVersion,
    canPromptInstall,
    isStandalone,
    isInstalling,
    triggerInstall,
  } = usePwa();

  const emailInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    // Read DOM input values as fallback so PWA autofill / password managers always stay in sync
    const rawEmail = email || emailInputRef.current?.value || "";
    const rawPassword = password || passwordInputRef.current?.value || "";
    const cleanEmail = rawEmail.trim();
    if (!cleanEmail || !rawPassword) {
      setErrorMsg("Please enter both Email and Password.");
      return;
    }

    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      const credential = await signInWithEmailAndPassword(
        auth,
        cleanEmail,
        rawPassword
      );
      const { session, error } = await refreshSession(credential.user, false);

      if (!session) {
        await signOut(auth).catch(() => undefined);
        throw new Error(error || "Unable to establish encrypted session.");
      }

      toast.success(
        session.isSuperAdmin
          ? "Signed in as Super Admin."
          : session.roleType === "admin"
            ? "Signed in as Admin."
            : "Signed in securely."
      );
      if (typeof window !== "undefined") {
        window.location.replace("/");
        return;
      }
    } catch (err) {
      const rawMsg =
        err instanceof Error ? err.message : "Authentication failed.";
      const friendly =
        rawMsg.includes("auth/invalid-credential") ||
        rawMsg.includes("auth/user-not-found") ||
        rawMsg.includes("auth/wrong-password")
          ? "Invalid email or password. Ensure this email/password user exists in Firebase Authentication."
          : rawMsg.includes("auth/invalid-email")
            ? "Please enter a valid email address."
            : rawMsg.includes("auth/operation-not-allowed")
              ? "Email/Password sign-in is disabled in Firebase Console -> Authentication -> Sign-in method."
              : rawMsg.includes("auth/user-disabled")
                ? "This Firebase account has been disabled."
                : rawMsg.includes("auth/too-many-requests")
                  ? "Too many login attempts. Please wait a moment and try again."
                  : rawMsg;
      setErrorMsg(friendly);
      toast.error(friendly);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-1 flex-col items-center justify-center bg-[#f4f4f6] px-4 py-8">
      <div className="w-full max-w-[410px] overflow-hidden border border-[#71717a] bg-white shadow-sm">
        {/* Copper ERP Window Title Bar */}
        <div className="flex h-10 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3.5 text-white">
          <div className="flex items-center gap-2 min-w-0">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded border border-white/30 bg-white">
              {brand.hasCustomLogo ? (
                <Image
                  src={`/api/pwa-icon?size=72&v=${iconVersion}`}
                  alt={brand.companyName}
                  width={22}
                  height={22}
                  unoptimized
                  className="h-5 w-5 object-contain"
                />
              ) : (
                <BrandMark className="h-3.5 w-3.5" />
              )}
            </span>
            <span className="truncate text-[13px] font-medium tracking-[0.03em] uppercase">
              {brand.companyName} — LOGIN
            </span>
          </div>
          <span className="shrink-0 rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10px]">
            Encrypted Auth
          </span>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div className="flex items-start justify-between gap-3 border-b border-[#e4e4e7] pb-3">
            <div className="min-w-0">
              <h1 className="text-[14.5px] font-medium text-[#18181b]">
                Sign in to {brand.companyName}
              </h1>
              <p className="mt-0.5 text-[11.5px] text-[#52525b]">
                Authorized personnel only. No self-registration available.
              </p>
            </div>
            {!isStandalone && (
              <button
                type="button"
                disabled={isInstalling}
                onClick={() => void triggerInstall()}
                title={
                  canPromptInstall
                    ? `Install ${brand.companyName} app`
                    : `Install ${brand.companyName} as an app`
                }
                className="inline-flex h-7.5 shrink-0 cursor-pointer items-center gap-1.5 rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2.5 text-[11.5px] font-medium text-[#047857] transition-colors hover:bg-[#d1fae5] disabled:cursor-wait disabled:opacity-60"
              >
                <InstallAppIcon className="h-3.5 w-3.5" />
                <span>{isInstalling ? "Installing..." : "Install App"}</span>
              </button>
            )}
          </div>

          {errorMsg ? (
            <div className="border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[11.5px] text-[#b91c1c]">
              {errorMsg}
            </div>
          ) : null}

          <div className="space-y-3">
            <div className="flex flex-col gap-1">
              <label
                htmlFor="login-email"
                className="text-[11.5px] font-normal text-[#18181b]"
              >
                Email Address
              </label>
              <input
                ref={emailInputRef}
                id="login-email"
                name="email"
                type="email"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isSubmitting}
                placeholder="operator@sshalmark.com"
                className="h-8.5 w-full border border-[#71717a] bg-[#e0fbfc] px-2.5 text-[12px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="login-password"
                className="text-[11.5px] font-normal text-[#18181b]"
              >
                Password
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  ref={passwordInputRef}
                  id="login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isSubmitting}
                  placeholder="Enter password"
                  className="h-8.5 min-w-0 flex-1 border border-[#71717a] bg-white px-2.5 text-[12px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="h-8.5 shrink-0 cursor-pointer border border-[#71717a] bg-[#f4f4f5] px-2.5 text-[11px] text-[#27272a] hover:bg-white"
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>
          </div>

          <div className="-mx-5 -mb-5 flex items-center justify-between border-t border-[#71717a] bg-[#8fd3f4] px-5 py-3">
            <span className="text-[11px] text-[#0f172a]">
              AES-256-GCM Session
            </span>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex h-8 min-w-[110px] cursor-pointer items-center justify-center border border-[#71717a] bg-[#e4e4e7] px-5 text-[12px] font-medium text-[#18181b] shadow-2xs transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? "Signing In..." : "Login"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
