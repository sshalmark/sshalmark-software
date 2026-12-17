import { NextResponse, type NextRequest } from "next/server";
import {
  decryptSessionToken,
  SESSION_COOKIE_NAME,
} from "@/lib/cryptoSession";

function isPathAllowedForUser(pathname: string, allowedPaths: string[]): boolean {
  if (pathname === "/") return true;
  return allowedPaths.some(
    (allowed) => pathname === allowed || pathname.startsWith(`${allowed}/`)
  );
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api/") ||
    pathname === "/favicon.ico" ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/manifest.json" ||
    pathname === "/sw.js"
  ) {
    return NextResponse.next();
  }

  const rawToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await decryptSessionToken(rawToken);

  if (!session) {
    if (pathname === "/login") {
      return NextResponse.next();
    }
    const loginUrl = new URL("/login", request.url);
    return NextResponse.redirect(loginUrl);
  }

  if (pathname === "/login") {
    return NextResponse.redirect(new URL("/", request.url));
  }

  // Strictly block direct URL access for limited User Accounts
  if (
    session.roleType === "user" &&
    !isPathAllowedForUser(pathname, session.allowedPaths)
  ) {
    const deniedUrl = new URL("/?access=denied", request.url);
    return NextResponse.redirect(deniedUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
