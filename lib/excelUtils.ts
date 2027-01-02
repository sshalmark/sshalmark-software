export const FIRESTORE_BATCH_SIZE = 400;

const MONTH_ABBR_MAP: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

export function normalizeExcelHeaderKey(rawHeader: string): string {
  return rawHeader.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function stringifyExcelCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    return Number.isInteger(value) ? value.toFixed(0) : String(value);
  }
  return String(value).trim();
}

export function normalizeExcelDateCell(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  const raw = stringifyExcelCell(value);
  if (!raw) return "";

  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

  const dmyMatch = raw.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, "0");
    const month = dmyMatch[2].padStart(2, "0");
    const year =
      dmyMatch[3].length === 2
        ? `20${dmyMatch[3]}`
        : dmyMatch[3].padStart(4, "0");
    return `${year}-${month}-${day}`;
  }

  const dMonYMatch = raw.match(
    /^(\d{1,2})[/\-\s]([A-Za-z]{3,9})[/\-\s](\d{2,4})$/
  );
  if (dMonYMatch) {
    const month = MONTH_ABBR_MAP[dMonYMatch[2].slice(0, 3).toLowerCase()];
    if (month) {
      const day = dMonYMatch[1].padStart(2, "0");
      const year =
        dMonYMatch[3].length === 2
          ? `20${dMonYMatch[3]}`
          : dMonYMatch[3].padStart(4, "0");
      return `${year}-${month}-${day}`;
    }
  }

  return raw;
}

export function parseExcelNumber(value: unknown): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  const cleaned = String(value ?? "")
    .replaceAll(",", "")
    .replaceAll("₹", "")
    .trim();
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function readExcelCell(
  normalizedRow: Map<string, unknown>,
  aliases: string[]
): unknown {
  for (const alias of aliases) {
    if (normalizedRow.has(alias)) {
      const val = normalizedRow.get(alias);
      if (val !== undefined && val !== null && String(val).trim() !== "") {
        return val;
      }
    }
  }
  return "";
}

export function parseTrailingNumber(raw: string): number {
  const matches = raw.match(/\d+/g);
  if (!matches || matches.length === 0) return 0;
  const parsed = Number(matches[matches.length - 1]);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function downloadExcelWorkbook(params: {
  rows: Array<Record<string, string | number>>;
  headers: readonly string[];
  colWidths: Array<{ wch: number }>;
  sheetName: string;
  filename: string;
}): Promise<void> {
  const XLSX = await import("xlsx");
  const worksheet = XLSX.utils.json_to_sheet(params.rows, {
    header: [...params.headers],
  });
  worksheet["!cols"] = params.colWidths;
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, params.sheetName);
  XLSX.writeFile(workbook, params.filename);
}
