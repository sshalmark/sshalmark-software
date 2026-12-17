import { NextResponse } from "next/server";
import { fetchPwaBrandInfo } from "@/lib/pwaBrand";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
  Expires: "0",
} as const;

export async function GET() {
  const brand = await fetchPwaBrandInfo();
  return NextResponse.json(brand, {
    status: 200,
    headers: NO_STORE_HEADERS,
  });
}
