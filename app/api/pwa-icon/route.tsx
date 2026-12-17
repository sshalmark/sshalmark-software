import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { fetchPwaBrandInfo } from "@/lib/pwaBrand";

const ALLOWED_SIZES = [
  16, 32, 48, 72, 96, 120, 128, 144, 152, 167, 180, 192, 256, 384, 512,
];

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
  Expires: "0",
} as const;

function resolveIconSize(rawSize: string | null): number {
  const parsed = Number(rawSize);
  if (!Number.isFinite(parsed) || parsed <= 0) return 512;
  if (ALLOWED_SIZES.includes(parsed)) return parsed;
  // Snap to nearest allowed size for deterministic device icon output
  let best = 512;
  let minDiff = Number.POSITIVE_INFINITY;
  for (const s of ALLOWED_SIZES) {
    const diff = Math.abs(s - parsed);
    if (diff < minDiff) {
      minDiff = diff;
      best = s;
    }
  }
  return best;
}

function buildTransformLogoUrl(rawUrl: string, innerSize: number): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.includes("ik.imagekit.io")) {
      const existingTr = parsed.searchParams.get("tr");
      const tr = `f-png,w-${innerSize},h-${innerSize},c-at_max`;
      parsed.searchParams.set("tr", existingTr ? `${existingTr},${tr}` : tr);
      return parsed.toString();
    }
  } catch {
    // Return raw URL if invalid
  }
  return rawUrl;
}

function detectSupportedImageMime(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46
  ) {
    return "image/gif";
  }
  return null;
}

async function fetchLogoAsDataUri(
  logoUrl: string,
  innerSize: number
): Promise<string | null> {
  if (!logoUrl) return null;
  const candidateUrls = [buildTransformLogoUrl(logoUrl, innerSize)];
  if (candidateUrls[0] !== logoUrl) {
    candidateUrls.push(logoUrl);
  }

  for (const targetUrl of candidateUrls) {
    try {
      const res = await fetch(targetUrl, {
        method: "GET",
        cache: "no-store",
      });
      if (!res.ok) continue;

      const arrayBuf = await res.arrayBuffer();
      const uint8 = new Uint8Array(arrayBuf);
      const mime = detectSupportedImageMime(uint8);
      if (!mime) continue;

      const base64 = Buffer.from(uint8).toString("base64");
      return `data:${mime};base64,${base64}`;
    } catch {
      // Try next URL candidate
    }
  }

  return null;
}

function getInitials(companyName: string): string {
  const words = companyName
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "SS";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const size = resolveIconSize(searchParams.get("size"));
  const maskable = searchParams.get("maskable") === "1";

  // Keep safe padding for maskable adaptive shapes (Android/HarmonyOS/etc.)
  const paddingPx = maskable
    ? Math.max(4, Math.round(size * 0.16))
    : Math.max(2, Math.round(size * 0.08));
  const innerSize = Math.max(12, size - paddingPx * 2);

  const brand = await fetchPwaBrandInfo();
  const logoDataUri = await fetchLogoAsDataUri(brand.logoUrl, innerSize);

  if (logoDataUri) {
    return new ImageResponse(
      (
        <div
          style={{
            width: "100%",
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "#ffffff",
            padding: `${paddingPx}px`,
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={logoDataUri}
            alt={brand.companyName}
            width={innerSize}
            height={innerSize}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "contain",
            }}
          />
        </div>
      ),
      {
        width: size,
        height: size,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  // Branded fallback emblem if no business logo has been uploaded yet
  const initials = getInitials(brand.companyName);
  const cornerRadius = maskable ? 0 : Math.round(size * 0.18);
  const fontSize = Math.max(11, Math.round(size * 0.38));

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background:
            "linear-gradient(135deg, #9f3307 0%, #c76414 55%, #dd8c26 100%)",
          borderRadius: `${cornerRadius}px`,
          color: "#ffffff",
          fontSize: `${fontSize}px`,
          fontWeight: 500,
          letterSpacing: "-0.02em",
        }}
      >
        {initials}
      </div>
    ),
    {
      width: size,
      height: size,
      headers: NO_STORE_HEADERS,
    }
  );
}
