import { NextResponse } from "next/server";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
  Expires: "0",
} as const;

// Official Indian GST State Codes mapped by normalized state name
const INDIA_GST_STATE_CODES: Record<string, string> = {
  "jammu and kashmir": "01",
  "himachal pradesh": "02",
  "punjab": "03",
  "chandigarh": "04",
  "uttarakhand": "05",
  "haryana": "06",
  "delhi": "07",
  "rajasthan": "08",
  "uttar pradesh": "09",
  "bihar": "10",
  "sikkim": "11",
  "arunachal pradesh": "12",
  "nagaland": "13",
  "manipur": "14",
  "mizoram": "15",
  "tripura": "16",
  "meghalaya": "17",
  "assam": "18",
  "west bengal": "19",
  "jharkhand": "20",
  "odisha": "21",
  "orissa": "21",
  "chhattisgarh": "22",
  "madhya pradesh": "23",
  "gujarat": "24",
  "daman and diu": "25",
  "dadra and nagar haveli": "26",
  "dadra and nagar haveli and daman and diu": "26",
  "maharashtra": "27",
  "andhra pradesh": "37",
  "karnataka": "29",
  "goa": "30",
  "lakshadweep": "31",
  "kerala": "32",
  "tamil nadu": "33",
  "puducherry": "34",
  "pondicherry": "34",
  "andaman and nicobar islands": "35",
  "telangana": "36",
  "ladakh": "38",
};

function stripDiacritics(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveStateCode(stateName: string, apiStateCode: string): string {
  const key = stripDiacritics(stateName).toLowerCase();
  return INDIA_GST_STATE_CODES[key] ?? apiStateCode.trim();
}

interface CountriesNowState {
  name?: string;
  state_code?: string;
}

export interface IndiaStateWithCities {
  stateName: string;
  stateCode: string;
  cities: string[];
}

async function fetchCitiesForState(stateName: string): Promise<string[]> {
  try {
    const res = await fetch(
      "https://countriesnow.space/api/v0.1/countries/state/cities",
      {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ country: "India", state: stateName }),
      }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { error?: boolean; data?: unknown };
    if (!Array.isArray(json.data)) return [];

    const dedup = new Map<string, string>();
    for (const rawCity of json.data) {
      if (typeof rawCity !== "string") continue;
      const clean = stripDiacritics(rawCity);
      if (clean && !dedup.has(clean.toLowerCase())) {
        dedup.set(clean.toLowerCase(), clean);
      }
    }
    return Array.from(dedup.values()).sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

export async function GET() {
  const startedAt = performance.now();

  try {
    const statesRes = await fetch(
      "https://countriesnow.space/api/v0.1/countries/states",
      {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ country: "India" }),
      }
    );

    if (!statesRes.ok) {
      return NextResponse.json(
        { error: `Failed to fetch India states (${statesRes.status}).` },
        { status: 502, headers: NO_STORE_HEADERS }
      );
    }

    const statesJson = (await statesRes.json()) as {
      error?: boolean;
      data?: { states?: CountriesNowState[] };
    };

    const rawStates = Array.isArray(statesJson.data?.states)
      ? statesJson.data.states
      : [];

    const normalizedStates = rawStates
      .map((s) => {
        const stateName = stripDiacritics(String(s.name ?? ""));
        const apiCode = String(s.state_code ?? "").trim();
        return {
          rawName: String(s.name ?? "").trim(),
          stateName,
          stateCode: resolveStateCode(stateName, apiCode),
        };
      })
      .filter((s) => Boolean(s.stateName));

    // Fetch cities per state in bounded concurrent batches of 8
    const results: IndiaStateWithCities[] = [];
    const batchSize = 8;
    for (let i = 0; i < normalizedStates.length; i += batchSize) {
      const chunk = normalizedStates.slice(i, i + batchSize);
      const chunkCities = await Promise.all(
        chunk.map((st) => fetchCitiesForState(st.rawName))
      );
      chunk.forEach((st, idx) => {
        results.push({
          stateName: st.stateName,
          stateCode: st.stateCode,
          cities: chunkCities[idx] ?? [],
        });
      });
    }

    const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;
    return NextResponse.json(
      { states: results },
      {
        status: 200,
        headers: {
          ...NO_STORE_HEADERS,
          "X-Response-Time-Ms": String(durationMs),
        },
      }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to fetch India states and cities.",
      },
      { status: 502, headers: NO_STORE_HEADERS }
    );
  }
}
