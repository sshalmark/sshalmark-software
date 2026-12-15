export type UserRoleType = "super_admin" | "admin" | "user";

export interface EncryptedSessionPayload {
  uid: string;
  email: string;
  roleType: UserRoleType;
  isSuperAdmin: boolean;
  allowedPaths: string[];
  exp: number;
}

export const SESSION_COOKIE_NAME = "ss_halmark_session";

const FALLBACK_SECRET =
  process.env.AUTH_SESSION_SECRET ||
  "ss-halmark-fallback-dev-secret-change-in-env-32bytes";

function getSecretSource(): string {
  return process.env.AUTH_SESSION_SECRET?.trim() || FALLBACK_SECRET;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(str.length / 4) * 4, "=");
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const rawHash = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(getSecretSource())
  );
  return crypto.subtle.importKey(
    "raw",
    rawHash,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptSessionToken(
  payload: EncryptedSessionPayload
): Promise<string> {
  const key = await deriveAesKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const encryptedBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoded
  );
  const cipherBytes = new Uint8Array(encryptedBuf);
  const combined = new Uint8Array(iv.length + cipherBytes.length);
  combined.set(iv, 0);
  combined.set(cipherBytes, iv.length);
  return toBase64Url(combined);
}

export async function decryptSessionToken(
  token: string | undefined | null
): Promise<EncryptedSessionPayload | null> {
  if (!token || token.length < 24) return null;
  try {
    const combined = fromBase64Url(token);
    if (combined.length <= 16) return null;
    const iv = combined.slice(0, 12);
    const cipherBytes = combined.slice(12);
    const key = await deriveAesKey();
    const decryptedBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      cipherBytes
    );
    const decoded = new TextDecoder().decode(decryptedBuf);
    const parsed = JSON.parse(decoded) as EncryptedSessionPayload;

    if (
      !parsed ||
      typeof parsed.uid !== "string" ||
      typeof parsed.email !== "string" ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );
  const bytes = new Uint8Array(digest);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
