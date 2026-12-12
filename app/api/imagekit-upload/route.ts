import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY?.trim();

  if (!privateKey || !privateKey.startsWith("private_")) {
    return NextResponse.json(
      {
        error:
          "ImageKit credentials are not configured properly. Ensure IMAGEKIT_PRIVATE_KEY starts with private_ in .env and restart the server.",
      },
      { status: 500 }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Invalid multipart form data." },
      { status: 400 }
    );
  }

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json(
      { error: "Please select a valid image file to upload." },
      { status: 400 }
    );
  }

  if (!file.type.startsWith("image/")) {
    return NextResponse.json(
      { error: "Only image files are supported for the business logo." },
      { status: 400 }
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
      return NextResponse.json(
        {
          error:
            data.message || `ImageKit upload failed with status ${res.status}.`,
        },
        { status: res.status || 502 }
      );
    }

    return NextResponse.json({
      url: data.url,
      fileId: data.fileId ?? "",
      name: data.name ?? file.name,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to upload logo to ImageKit.",
      },
      { status: 502 }
    );
  }
}
