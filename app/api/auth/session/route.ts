import { NextResponse, type NextRequest } from "next/server";
import {
  decryptSessionToken,
  encryptSessionToken,
  SESSION_COOKIE_NAME,
  type EncryptedSessionPayload,
  type UserRoleType,
} from "@/lib/cryptoSession";
import { NAVIGATION_MENU } from "@/lib/navigation";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
};

interface FirestoreValue {
  stringValue?: string;
  booleanValue?: boolean;
  arrayValue?: { values?: FirestoreValue[] };
  mapValue?: { fields?: Record<string, FirestoreValue> };
}

interface FirestoreDocument {
  name?: string;
  fields?: Record<string, FirestoreValue>;
}

function readString(field?: FirestoreValue): string {
  return typeof field?.stringValue === "string" ? field.stringValue.trim() : "";
}

function readAllowedPathsFromDoc(fields: Record<string, FirestoreValue>): string[] {
  const arr = fields.allowedPaths?.arrayValue?.values;
  if (Array.isArray(arr)) {
    return arr
      .map((v) => readString(v))
      .filter((p) => p.startsWith("/"));
  }

  // Fallback mapping for legacy category-level permission documents
  const perms = fields.permissions?.mapValue?.fields;
  if (!perms) return [];
  const resolved: string[] = [];
  for (const cat of NAVIGATION_MENU) {
    if (perms[cat.id]?.booleanValue === true) {
      for (const item of cat.items) {
        resolved.push(item.href);
      }
    }
  }
  return resolved;
}

async function verifyFirebaseIdToken(
  idToken: string,
  originHeader?: string
): Promise<
  | { ok: true; uid: string; email: string }
  | { ok: false; error: string }
> {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, error: "Firebase API key missing on server." };
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (originHeader && originHeader !== "null") {
    headers.Referer = originHeader;
  }

  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
      apiKey
    )}`,
    {
      method: "POST",
      headers,
      cache: "no-store",
      body: JSON.stringify({ idToken }),
    }
  );

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    return {
      ok: false,
      error:
        errBody.error?.message ||
        `Firebase token verification failed (HTTP ${res.status}).`,
    };
  }
  const json = (await res.json()) as {
    users?: Array<{ localId?: string; email?: string; disabled?: boolean }>;
  };

  const user = json.users?.[0];
  if (!user || !user.localId || !user.email || user.disabled) {
    return {
      ok: false,
      error: "Firebase account is missing an email or is disabled.",
    };
  }

  return {
    ok: true,
    uid: user.localId,
    email: user.email.trim(),
  };
}

async function lookupUserAccountInFirestore(
  idToken: string,
  email: string
): Promise<{
  found: boolean;
  status: string;
  allowedPaths: string[];
}> {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim();
  if (!projectId) {
    return { found: false, status: "Active", allowedPaths: [] };
  }

  try {
    const res = await fetch(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/(default)/documents/userAccounts?pageSize=250`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
        cache: "no-store",
      }
    );

    if (!res.ok) {
      return { found: false, status: "Active", allowedPaths: [] };
    }

    const data = (await res.json()) as { documents?: FirestoreDocument[] };
    const docs = data.documents ?? [];
    const targetLower = email.toLowerCase();

    for (const doc of docs) {
      const fields = doc.fields ?? {};
      const docEmail = (
        readString(fields.email) ||
        readString(fields.username) ||
        readString(fields.name)
      ).toLowerCase();

      if (docEmail && docEmail === targetLower) {
        const status = readString(fields.status) || "Active";
        const allowedPaths = readAllowedPathsFromDoc(fields);
        return {
          found: true,
          status,
          allowedPaths,
        };
      }
    }

    return { found: false, status: "Active", allowedPaths: [] };
  } catch {
    return { found: false, status: "Active", allowedPaths: [] };
  }
}

export async function GET(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await decryptSessionToken(token);

  if (!session) {
    return NextResponse.json(
      { authenticated: false },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    {
      authenticated: true,
      uid: session.uid,
      email: session.email,
      roleType: session.roleType,
      isSuperAdmin: session.isSuperAdmin,
      allowedPaths: session.allowedPaths,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { idToken?: string };
    const idToken = typeof body?.idToken === "string" ? body.idToken.trim() : "";

    if (!idToken) {
      return NextResponse.json(
        { error: "Missing Firebase ID token." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const verifiedUser = await verifyFirebaseIdToken(
      idToken,
      request.headers.get("origin") || request.nextUrl.origin
    );
    if (!verifiedUser.ok) {
      return NextResponse.json(
        { error: verifiedUser.error },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    const rawSuperAdmin = process.env.SUPER_ADMIN_EMAIL || "";
    const superAdminEmail = rawSuperAdmin
      .replace(/^["']|["']$/g, "")
      .trim()
      .toLowerCase();
    const userEmailLower = verifiedUser.email.toLowerCase();

    let roleType: UserRoleType = "admin";
    let isSuperAdmin = false;
    let allowedPaths: string[] = [];

    if (superAdminEmail && userEmailLower === superAdminEmail) {
      roleType = "super_admin";
      isSuperAdmin = true;
      allowedPaths = [];
    } else {
      const accountMatch = await lookupUserAccountInFirestore(
        idToken,
        verifiedUser.email
      );

      if (accountMatch.found) {
        if (accountMatch.status === "Inactive") {
          const res = NextResponse.json(
            {
              error:
                "This user account is marked Inactive. Please contact the Super Admin.",
            },
            { status: 403, headers: NO_STORE_HEADERS }
          );
          res.cookies.delete(SESSION_COOKIE_NAME);
          return res;
        }
        roleType = "user";
        isSuperAdmin = false;
        allowedPaths = accountMatch.allowedPaths;
      } else {
        // Authenticated Firebase user NOT in userAccounts & NOT Super Admin => Admin (view-only, no Edit/Delete)
        roleType = "admin";
        isSuperAdmin = false;
        allowedPaths = [];
      }
    }

    const sessionPayload: EncryptedSessionPayload = {
      uid: verifiedUser.uid,
      email: verifiedUser.email,
      roleType,
      isSuperAdmin,
      allowedPaths,
      exp: Date.now() + 1000 * 60 * 60 * 12, // 12 hours
    };

    const encryptedToken = await encryptSessionToken(sessionPayload);

    const response = NextResponse.json(
      {
        authenticated: true,
        uid: sessionPayload.uid,
        email: sessionPayload.email,
        roleType: sessionPayload.roleType,
        isSuperAdmin: sessionPayload.isSuperAdmin,
        allowedPaths: sessionPayload.allowedPaths,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );

    const isHttps =
      request.nextUrl.protocol === "https:" ||
      request.headers.get("x-forwarded-proto") === "https";

    response.cookies.set(SESSION_COOKIE_NAME, encryptedToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttps,
      path: "/",
      maxAge: 60 * 60 * 12,
    });

    return response;
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to establish session.",
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const isHttps =
    request.nextUrl.protocol === "https:" ||
    request.headers.get("x-forwarded-proto") === "https";

  const response = NextResponse.json(
    { authenticated: false },
    { status: 200, headers: NO_STORE_HEADERS }
  );
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    path: "/",
    maxAge: 0,
  });
  return response;
}
