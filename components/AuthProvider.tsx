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
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import type { UserRoleType } from "@/lib/cryptoSession";
import { useToast } from "@/components/ToastProvider";

export interface AuthSessionState {
  authenticated: boolean;
  uid: string;
  email: string;
  roleType: UserRoleType;
  isSuperAdmin: boolean;
  allowedPaths: string[];
}

export interface RefreshSessionResult {
  session: AuthSessionState | null;
  error?: string;
}

interface AuthContextValue {
  session: AuthSessionState | null;
  isLoading: boolean;
  isSuperAdmin: boolean;
  canAccessPath: (path: string) => boolean;
  refreshSession: (
    overrideUser?: User | null,
    forceRefreshToken?: boolean
  ) => Promise<RefreshSessionResult>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside <AuthProvider>.");
  }
  return ctx;
}

function matchesAllowedPath(pathname: string, allowedPaths: string[]): boolean {
  if (pathname === "/" || pathname === "/login") return true;
  return allowedPaths.some(
    (allowed) => pathname === allowed || pathname.startsWith(`${allowed}/`)
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const toast = useToast();

  const [session, setSession] = useState<AuthSessionState | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const inFlightSyncRef = useRef<Promise<RefreshSessionResult> | null>(null);
  const isLoggingOutRef = useRef(false);
  const syncGenerationRef = useRef(0);
  const pathnameRef = useRef(pathname);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const syncWithServer = useCallback(
    async (
      forceRefreshToken = false,
      overrideUser?: User | null
    ): Promise<RefreshSessionResult> => {
      if (isLoggingOutRef.current) {
        return { session: null };
      }

      if (inFlightSyncRef.current && !overrideUser) {
        return inFlightSyncRef.current;
      }

      const activeGen = ++syncGenerationRef.current;

      const promise = (async (): Promise<RefreshSessionResult> => {
        const currentUser = overrideUser ?? auth.currentUser;
        if (!currentUser) {
          if (syncGenerationRef.current === activeGen) {
            setSession(null);
            setIsLoading(false);
          }
          return { session: null };
        }

        try {
          const idToken = await currentUser.getIdToken(forceRefreshToken);
          if (isLoggingOutRef.current || syncGenerationRef.current !== activeGen) {
            return { session: null };
          }

          const res = await fetch("/api/auth/session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
            cache: "no-store",
            body: JSON.stringify({ idToken }),
          });

          if (!res.ok) {
            const errJson = (await res.json().catch(() => ({}))) as {
              error?: string;
            };
            const errMsg =
              errJson.error || "Unable to verify session with server.";
            await signOut(auth).catch(() => undefined);
            if (syncGenerationRef.current === activeGen) {
              setSession(null);
              setIsLoading(false);
            }
            if (res.status === 403 && errJson.error) {
              toast.error(errJson.error);
            }
            return { session: null, error: errMsg };
          }

          const data = (await res.json()) as AuthSessionState;
          const nextSession: AuthSessionState = {
            authenticated: true,
            uid: data.uid,
            email: data.email,
            roleType: data.roleType,
            isSuperAdmin: Boolean(data.isSuperAdmin),
            allowedPaths: Array.isArray(data.allowedPaths)
              ? data.allowedPaths
              : [],
          };
          if (!isLoggingOutRef.current && syncGenerationRef.current === activeGen) {
            setSession(nextSession);
            setIsLoading(false);
          }
          return { session: nextSession };
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : "Network error verifying session.";
          if (syncGenerationRef.current === activeGen) {
            setSession(null);
            setIsLoading(false);
          }
          return { session: null, error: message };
        } finally {
          if (syncGenerationRef.current === activeGen) {
            inFlightSyncRef.current = null;
          }
        }
      })();

      inFlightSyncRef.current = promise;
      return promise;
    },
    [toast]
  );

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!active || isLoggingOutRef.current) return;
      if (!firebaseUser) {
        if (pathnameRef.current !== "/login") {
          await fetch("/api/auth/session", {
            method: "DELETE",
            credentials: "same-origin",
            cache: "no-store",
          }).catch(() => undefined);
        }
        if (!active || isLoggingOutRef.current) return;
        setSession(null);
        setIsLoading(false);
        return;
      }

      if (inFlightSyncRef.current) {
        await inFlightSyncRef.current;
        return;
      }

      setIsLoading(true);
      await syncWithServer(false, firebaseUser);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [syncWithServer]);

  // Show feedback if redirected back by server URL guard
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("access") === "denied") {
      toast.error("Access denied: You do not have permission for that page.");
      window.history.replaceState({}, "", pathname);
    }
  }, [pathname, toast]);

  // Redirect unauthenticated users to /login immediately
  useEffect(() => {
    if (isLoading) return;
    if (!session && pathname !== "/login") {
      router.replace("/login");
    } else if (session && pathname === "/login") {
      router.replace("/");
    }
  }, [isLoading, pathname, router, session]);

  const canAccessPath = useCallback(
    (targetPath: string) => {
      if (!session) return targetPath === "/login";
      if (session.roleType === "super_admin" || session.roleType === "admin") {
        return true;
      }
      return matchesAllowedPath(targetPath, session.allowedPaths);
    },
    [session]
  );

  const logout = useCallback(async () => {
    isLoggingOutRef.current = true;
    syncGenerationRef.current += 1;
    inFlightSyncRef.current = null;
    await Promise.allSettled([
      signOut(auth),
      fetch("/api/auth/session", {
        method: "DELETE",
        credentials: "same-origin",
        cache: "no-store",
      }),
    ]);
    setSession(null);
    if (typeof window !== "undefined") {
      // Full same-origin navigation clears Next.js router/PPR cache cleanly inside installed PWAs
      window.location.replace("/login");
      return;
    }
    router.replace("/login");
  }, [router]);

  const contextValue = useMemo<AuthContextValue>(
    () => ({
      session,
      isLoading,
      isSuperAdmin: Boolean(session?.isSuperAdmin),
      canAccessPath,
      refreshSession: (overrideUser?: User | null, forceRefreshToken = false) =>
        syncWithServer(forceRefreshToken, overrideUser),
      logout,
    }),
    [canAccessPath, isLoading, logout, session, syncWithServer]
  );

  const isLoginRoute = pathname === "/login";
  const isWaitingForAuth = !isLoginRoute && (isLoading || !session);
  const isUnauthorizedRoute =
    !isLoginRoute &&
    !isLoading &&
    Boolean(session) &&
    !canAccessPath(pathname);

  return (
    <AuthContext.Provider value={contextValue}>
      {/* Always render children in the React tree so Next.js 16 InstantServer never flags dropped segments */}
      {children}

      {isWaitingForAuth ? (
        <div className="fixed inset-0 z-[9500] flex items-center justify-center bg-[#f4f4f6] p-6">
          <div className="border border-[#d4d4d8] bg-white px-6 py-5 text-center shadow-xs">
            <div className="text-[13px] font-medium text-[#18181b]">
              Verifying Security Session...
            </div>
            <div className="mt-1 text-[11.5px] text-[#71717a]">
              Checking encrypted Firebase credentials
            </div>
          </div>
        </div>
      ) : isUnauthorizedRoute && session ? (
        <div className="fixed inset-0 z-[9500] flex items-center justify-center bg-[#f4f4f6] p-6">
          <div className="max-w-md border border-[#fecaca] bg-white p-6 text-center shadow-xs">
            <div className="text-[14px] font-medium text-[#b91c1c]">
              Access Denied (403)
            </div>
            <p className="mt-1.5 text-[12px] text-[#52525b]">
              Your account ({session.email}) does not have permission to open{" "}
              <span className="font-medium text-[#18181b]">{pathname}</span>.
            </p>
            <div className="mt-4 flex justify-center gap-2">
              <Link
                href="/"
                className="inline-flex h-8 items-center border border-[#71717a] bg-[#8fd3f4] px-4 text-[12px] font-medium text-[#0f172a] hover:bg-[#bae6fd]"
              >
                Back to Workspace
              </Link>
              <button
                type="button"
                onClick={() => void logout()}
                className="inline-flex h-8 cursor-pointer items-center border border-[#d4d4d8] bg-[#f4f4f5] px-4 text-[12px] text-[#27272a] hover:bg-white"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </AuthContext.Provider>
  );
}
