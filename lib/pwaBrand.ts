export interface PwaBrandInfo {
  companyName: string;
  tagline: string;
  logoUrl: string;
  hasCustomLogo: boolean;
}

const DEFAULT_BRAND: PwaBrandInfo = {
  companyName: "SS Halmark",
  tagline: "SS Halmark — Hallmarking, Billing, CRM & Accounting Suite",
  logoUrl: "",
  hasCustomLogo: false,
};

interface FirestoreValue {
  stringValue?: string;
}

interface FirestoreDoc {
  fields?: Record<string, FirestoreValue>;
}

function readStr(field?: FirestoreValue): string {
  return typeof field?.stringValue === "string" ? field.stringValue.trim() : "";
}

/**
 * Fetches Business Info (companyName, tagline, logoUrl) directly from
 * Firestore settings/info without caching, falling back to ImageKit's latest
 * uploaded logo if Firestore rules disallow unauthenticated server reads.
 */
export async function fetchPwaBrandInfo(): Promise<PwaBrandInfo> {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim();
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim();

  let companyName = DEFAULT_BRAND.companyName;
  let tagline = DEFAULT_BRAND.tagline;
  let logoUrl = "";

  if (projectId) {
    try {
      const url = apiKey
        ? `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
            projectId
          )}/databases/(default)/documents/settings/info?key=${encodeURIComponent(
            apiKey
          )}`
        : `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
            projectId
          )}/databases/(default)/documents/settings/info`;

      const res = await fetch(url, {
        method: "GET",
        cache: "no-store",
      });

      if (res.ok) {
        const docJson = (await res.json()) as FirestoreDoc;
        const fields = docJson.fields ?? {};
        const fetchedName = readStr(fields.companyName);
        const fetchedTagline = readStr(fields.tagline);
        const fetchedLogo = readStr(fields.logoUrl);

        if (fetchedName) companyName = fetchedName;
        if (fetchedTagline) tagline = fetchedTagline;
        if (fetchedLogo) logoUrl = fetchedLogo;
      }
    } catch {
      // Fall through to ImageKit / default fallback
    }
  }

  if (!logoUrl) {
    const privateKey = process.env.IMAGEKIT_PRIVATE_KEY?.trim();
    if (privateKey && privateKey.startsWith("private_")) {
      try {
        const authHeader = `Basic ${Buffer.from(`${privateKey}:`).toString(
          "base64"
        )}`;
        const ikRes = await fetch(
          "https://api.imagekit.io/v1/files?path=/ss-halmark/logos&sort=DESC_CREATED&limit=1",
          {
            method: "GET",
            cache: "no-store",
            headers: {
              Authorization: authHeader,
            },
          }
        );
        if (ikRes.ok) {
          const files = (await ikRes.json()) as Array<{ url?: string }>;
          const latestUrl =
            Array.isArray(files) && typeof files[0]?.url === "string"
              ? files[0].url.trim()
              : "";
          if (latestUrl) {
            logoUrl = latestUrl;
          }
        }
      } catch {
        // Ignore ImageKit list failure and use generated fallback icon
      }
    }
  }

  return {
    companyName,
    tagline,
    logoUrl,
    hasCustomLogo: Boolean(logoUrl),
  };
}
