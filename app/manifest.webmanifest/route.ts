import { NextResponse } from "next/server";
import { fetchPwaBrandInfo } from "@/lib/pwaBrand";

const NO_STORE_HEADERS = {
  "Content-Type": "application/manifest+json; charset=utf-8",
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
  Expires: "0",
} as const;

export async function GET() {
  const brand = await fetchPwaBrandInfo();
  const fullName = brand.companyName || "SS Halmark";
  const shortName =
    fullName.length <= 16 ? fullName : fullName.slice(0, 16).trim();

  const manifest = {
    id: "/",
    name: fullName,
    short_name: shortName,
    description: brand.tagline,
    start_url: "/",
    scope: "/",
    display: "standalone",
    display_override: ["window-controls-overlay", "standalone", "minimal-ui"],
    orientation: "any",
    background_color: "#ffffff",
    theme_color: "#9f3307",
    categories: ["business", "finance", "productivity"],
    icons: [
      {
        src: "/api/pwa-icon?size=72",
        sizes: "72x72",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/api/pwa-icon?size=96",
        sizes: "96x96",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/api/pwa-icon?size=128",
        sizes: "128x128",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/api/pwa-icon?size=144",
        sizes: "144x144",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/api/pwa-icon?size=152",
        sizes: "152x152",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/api/pwa-icon?size=192",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/api/pwa-icon?size=384",
        sizes: "384x384",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/api/pwa-icon?size=512",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/api/pwa-icon?size=192&maskable=1",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/api/pwa-icon?size=512&maskable=1",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };

  return NextResponse.json(manifest, {
    status: 200,
    headers: NO_STORE_HEADERS,
  });
}
