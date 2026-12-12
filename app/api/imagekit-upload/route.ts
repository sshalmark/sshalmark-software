import { NextResponse } from "next/server";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
  Expires: "0",
} as const;

function jsonNoStore(
  body: Record<string, unknown>,
  status: number,
  startedAt: number
) {
  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;
  return NextResponse.json(body, {
    status,
    headers: {
      ...NO_STORE_HEADERS,
      "X-Response-Time-Ms": String(durationMs),
    },
  });
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY?.trim();

  if (!privateKey || !privateKey.startsWith("private_")) {
    return jsonNoStore(
      {
        error:
          "ImageKit credentials are not configured properly. Ensure IMAGEKIT_PRIVATE_KEY starts with private_ in .env and restart the server.",
      },
      500,
      startedAt
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return jsonNoStore({ error: "Invalid multipart form data." }, 400, startedAt);
  }

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return jsonNoStore(
      { error: "Please select a valid image file to upload." },
      400,
      startedAt
    );
  }

  if (!file.type.startsWith("image/")) {
    return jsonNoStore(
      { error: "Only image files are supported for the business logo." },
      400,
      startedAt
    );
  }

  const uploadBody = new FormData();
  uploadBody.append("file", file);
  uploadBody.append("fileName", file.name || `logo-${Date.now()}.png`);
  uploadBody.append("folder", "/ss-halmark/logos");
  uploadBody.append("useUniqueFileName", "true");

  const authHeader = `Basic ${Buffer.from(`${privateKey}:`).toString("base64")}`;

  try {
    const res = await fetch("https://upload.imagekit.io/api/v1/files/upload", {
      method: "POST",
      cache: "no-store",
      headers: {
        Authorization: authHeader,
      },
      body: uploadBody,
    });

    const data = (await res.json()) as {
      url?: string;
      fileId?: string;
      name?: string;
      message?: string;
    };

    if (!res.ok || !data.url) {
      return jsonNoStore(
        {
          error:
            data.message || `ImageKit upload failed with status ${res.status}.`,
        },
        res.status || 502,
        startedAt
      );
    }

    return jsonNoStore(
      {
        url: data.url,
        fileId: data.fileId ?? "",
        name: data.name ?? file.name,
      },
      200,
      startedAt
    );
  } catch (err) {
    return jsonNoStore(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to upload logo to ImageKit.",
      },
      502,
      startedAt
    );
  }
}
