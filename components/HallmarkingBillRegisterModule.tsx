"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  collection,
  doc,
  limit,
  orderBy,
  query,
  startAfter,
  Timestamp,
  where,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  createWriteBatch,
  serverDeleteDoc,
  serverGetCount,
  serverGetDoc,
  serverGetDocs,
} from "@/lib/firestoreServer";
import { amountToIndianWords } from "@/lib/numberToWords";
import { fetchBusinessSettings, type AllBusinessSettings } from "@/lib/settings";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import {
  InvoiceA5Sheet,
  type HallmarkingBillItem,
  type PrintableHallmarkingBill,
} from "@/components/HallmarkingBillPrintModal";
import { CloseIcon, PrintIcon } from "@/components/Icons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

const PAGE_SIZE = 24;
const FIRESTORE_BATCH_SIZE = 400;

const HALLMARK_BILL_EXCEL_HEADERS = [
  "Bill No",
  "Bill Date",
  "Name of the Licensee",
  "GSTIN",
  "Rec Weight",
  "Rec Pieces",
  "Rej Pieces",
  "Gross Amount",
  "CGST",
  "SGST",
  "IGST",
  "Amount",
  "User",
  "Cancel Reason",
] as const;

const HALLMARK_BILL_EXCEL_COL_WIDTHS = [
  { wch: 14 }, // Bill No
  { wch: 13 }, // Bill Date
  { wch: 28 }, // Name of the Licensee
  { wch: 18 }, // GSTIN
  { wch: 13 }, // Rec Weight
  { wch: 12 }, // Rec Pieces
  { wch: 12 }, // Rej Pieces
  { wch: 14 }, // Gross Amount
  { wch: 11 }, // CGST
  { wch: 11 }, // SGST
  { wch: 11 }, // IGST
  { wch: 14 }, // Amount
  { wch: 14 }, // User
  { wch: 24 }, // Cancel Reason
];

const SAMPLE_HALLMARK_BILL_EXCEL_ROW: Record<
  (typeof HALLMARK_BILL_EXCEL_HEADERS)[number],
  string | number
> = {
  "Bill No": "HB-0433",
  "Bill Date": "2026-12-20",
  "Name of the Licensee": "Sri Sai Jewellers (Sample)",
  GSTIN: "37ABCDE1234F1Z5",
  "Rec Weight": 125.45,
  "Rec Pieces": 12,
  "Rej Pieces": 1,
  "Gross Amount": 585.0,
  CGST: 52.65,
  SGST: 52.65,
  IGST: 0,
  Amount: 690.3,
  User: "Admin",
  "Cancel Reason": "",
};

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

function normalizeExcelHeaderKey(rawHeader: string): string {
  return rawHeader.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function stringifyExcelCell(value: unknown): string {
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

function normalizeExcelDateCell(value: unknown): string {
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
      dmyMatch[3].length === 2 ? `20${dmyMatch[3]}` : dmyMatch[3].padStart(4, "0");
    return `${year}-${month}-${day}`;
  }

  const dMonYMatch = raw.match(/^(\d{1,2})[/\-\s]([A-Za-z]{3,9})[/\-\s](\d{2,4})$/);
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

function parseExcelNumber(value: unknown): number {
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

function parseBillSequenceFromNo(billNo: string): number {
  const matches = billNo.match(/\d+/g);
  if (!matches || matches.length === 0) return 0;
  const parsed = Number(matches[matches.length - 1]);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function downloadHallmarkBillsWorkbook(
  rows: Array<Record<(typeof HALLMARK_BILL_EXCEL_HEADERS)[number], string | number>>,
  filename: string
): Promise<void> {
  const XLSX = await import("xlsx");
  const worksheet = XLSX.utils.json_to_sheet(rows, {
    header: [...HALLMARK_BILL_EXCEL_HEADERS],
  });
  worksheet["!cols"] = HALLMARK_BILL_EXCEL_COL_WIDTHS;
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Hallmarking Bills");
  XLSX.writeFile(workbook, filename);
}

interface CustomerOption {
  id: string;
  name: string;
  city: string;
}

interface BillRawItem {
  recWeight?: unknown;
  recPieces?: unknown;
  rejectedPcs?: unknown;
}

interface HallmarkingBillRegRow {
  id: string;
  billNo: string;
  billDate: string;
  partyId: string;
  licenseeName: string;
  gstin: string;
  recWt: number;
  recPcs: number;
  rejPcs: number;
  grossAmt: number;
  cgstAmt: number;
  sgstAmt: number;
  igstAmt: number;
  amount: number;
  user: string;
  cancelled: boolean;
  cancelReason: string;
  createdAtMs: number;
  snapshot?: QueryDocumentSnapshot<DocumentData>;
}

function roundTwo(n: number): number {
  return Math.round(n * 100) / 100;
}

function roundThree(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatDateReadable(isoDate: string): string {
  if (!isoDate) return "—";
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(parts[0], parts[1] - 1, parts[2]));
}

function extractCreatedAtMs(raw: unknown): number {
  if (raw instanceof Timestamp) return raw.toMillis();
  if (typeof raw === "number") return raw;
  if (
    raw &&
    typeof raw === "object" &&
    "toMillis" in raw &&
    typeof (raw as { toMillis: () => number }).toMillis === "function"
  ) {
    return (raw as { toMillis: () => number }).toMillis();
  }
  return 0;
}

function mapDocToRegRow(
  docSnap: QueryDocumentSnapshot<DocumentData>
): HallmarkingBillRegRow {
  const d = docSnap.data();
  const items = Array.isArray(d.items) ? (d.items as BillRawItem[]) : [];

  const itemRecWt = items.reduce(
    (sum, item) => sum + Number(item.recWeight ?? 0),
    0
  );
  const itemRecPcs = items.reduce(
    (sum, item) => sum + Number(item.recPieces ?? 0),
    0
  );
  const itemRejPcs = items.reduce(
    (sum, item) => sum + Number(item.rejectedPcs ?? 0),
    0
  );

  return {
    id: docSnap.id,
    billNo: String(d.billNo ?? "").trim(),
    billDate: String(d.billDate ?? "").trim(),
    partyId: String(d.partyId ?? "").trim(),
    licenseeName: String(d.partyName ?? "").trim(),
    gstin: String(d.gstin ?? "").trim().toUpperCase(),
    recWt: roundThree(Number(d.totalRecWeight ?? itemRecWt ?? 0)),
    recPcs: Number(d.totalRecPieces ?? itemRecPcs ?? 0),
    rejPcs: Number(d.totalRejectedPcs ?? itemRejPcs ?? 0),
    grossAmt: roundTwo(Number(d.amountBeforeTax ?? 0)),
    cgstAmt: roundTwo(Number(d.cgstAmount ?? 0)),
    sgstAmt: roundTwo(Number(d.sgstAmount ?? 0)),
    igstAmt: roundTwo(Number(d.igstAmount ?? 0)),
    amount: roundTwo(Number(d.netAmount ?? d.amountBeforeTax ?? 0)),
    user: String(d.operatorName ?? d.user ?? d.createdBy ?? "Admin").trim() || "Admin",
    cancelled: Boolean(d.cancelled),
    cancelReason: String(d.cancelReason ?? d.cancellationReason ?? "").trim(),
    createdAtMs: extractCreatedAtMs(d.createdAt),
    snapshot: docSnap,
  };
}

function mapBillDocToPrintable(
  data: DocumentData,
  settings: AllBusinessSettings
): PrintableHallmarkingBill {
  const rawItems = Array.isArray(data.items) ? data.items : [];
  const items: HallmarkingBillItem[] = rawItems.map((raw, idx) => {
    const item = raw as Record<string, unknown>;
    return {
      id: String(item.id ?? `item-${idx}`),
      productId: String(item.productId ?? ""),
      productName: String(item.productName ?? ""),
      requestNo: String(item.requestNo ?? ""),
      recWeight: Number(item.recWeight ?? 0),
      recPieces: Number(item.recPieces ?? 0),
      rejectedPcs: Number(item.rejectedPcs ?? 0),
      rate: Number(item.rate ?? 0),
      amount: roundTwo(Number(item.amount ?? 0)),
      hsnCode: String(item.hsnCode ?? ""),
      c2: Boolean(item.c2),
    };
  });

  const itemRecWt = items.reduce((s, r) => s + r.recWeight, 0);
  const itemRecPcs = items.reduce((s, r) => s + r.recPieces, 0);
  const itemRejPcs = items.reduce((s, r) => s + r.rejectedPcs, 0);
  const amountBeforeTax = roundTwo(
    Number(
      data.amountBeforeTax ?? items.reduce((s, r) => s + r.amount, 0)
    )
  );
  const cgstAmount = roundTwo(Number(data.cgstAmount ?? 0));
  const sgstAmount = roundTwo(Number(data.sgstAmount ?? 0));
  const igstAmount = roundTwo(Number(data.igstAmount ?? 0));
  const netAmount = roundTwo(
    Number(
      data.netAmount ?? amountBeforeTax + cgstAmount + sgstAmount + igstAmount
    )
  );

  return {
    billNo: String(data.billNo ?? "").trim(),
    billDate: String(data.billDate ?? "").trim(),
    partyName: String(data.partyName ?? "").trim(),
    partyCode: String(data.partyCode ?? "").trim(),
    city: String(data.city ?? "").trim(),
    state: String(data.state ?? "").trim(),
    partyStateCode: String(data.partyStateCode ?? "").trim(),
    businessStateCode:
      String(data.businessStateCode ?? "").trim() || settings.info.stateCode,
    address: String(data.address ?? "").trim(),
    bisLicensee: String(data.bisLicensee ?? "").trim(),
    mobileNo: String(data.mobileNo ?? "").trim(),
    gstin: String(data.gstin ?? "").trim().toUpperCase(),
    stationType: data.stationType === "Out Station" ? "Out Station" : "Local",
    items,
    totalRecWeight: roundThree(Number(data.totalRecWeight ?? itemRecWt)),
    totalRecPieces: Number(data.totalRecPieces ?? itemRecPcs),
    totalRejectedPcs: Number(data.totalRejectedPcs ?? itemRejPcs),
    gstEnabled: Boolean(data.gstEnabled),
    cgstPercent: Number(data.cgstPercent ?? settings.gst.cgstPercent),
    sgstPercent: Number(data.sgstPercent ?? settings.gst.sgstPercent),
    igstPercent: Number(data.igstPercent ?? settings.gst.igstPercent),
    amountBeforeTax,
    cgstAmount,
    sgstAmount,
    igstAmount,
    netAmount,
    inWords:
      String(data.inWords ?? "").trim() ||
      `Rupees ${Math.round(netAmount)} Only`,
    narration: String(data.narration ?? "").trim(),
    printOption:
      data.printOption === "without_ref_pcs"
        ? "without_ref_pcs"
        : "with_ref_pcs",
    printPdf: Boolean(data.printPdf),
  };
}

function preloadLogoImage(url: string): Promise<void> {
  if (!url || typeof window === "undefined") return Promise.resolve();
  return new Promise((resolve) => {
    const img = new window.Image();
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = window.setTimeout(done, 1500);
    img.onload = () => {
      window.clearTimeout(timer);
      done();
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      done();
    };
    img.src = url;
    if (img.complete) {
      window.clearTimeout(timer);
      done();
    }
  });
}

async function fetchBillsPage(
  fromDate: string,
  toDate: string,
  partyId = "",
  cursor: QueryDocumentSnapshot<DocumentData> | null = null,
  includeCount = true
): Promise<{
  rows: HallmarkingBillRegRow[];
  count: number | null;
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
}> {
  const colRef = collection(db, "hallmarkingBills");
  const baseConstraints: QueryConstraint[] = [];
  if (partyId) baseConstraints.push(where("partyId", "==", partyId));
  if (fromDate) baseConstraints.push(where("billDate", ">=", fromDate));
  if (toDate) baseConstraints.push(where("billDate", "<=", toDate));

  const baseQuery = query(colRef, ...baseConstraints);
  const pageQuery = cursor
    ? query(
        colRef,
        ...baseConstraints,
        orderBy("billDate", "desc"),
        startAfter(cursor),
        limit(PAGE_SIZE)
      )
    : query(
        colRef,
        ...baseConstraints,
        orderBy("billDate", "desc"),
        limit(PAGE_SIZE)
      );

  const [snap, countSnap] = await Promise.all([
    serverGetDocs(pageQuery, "hallmarkingBills:registerPage"),
    includeCount
      ? serverGetCount(baseQuery, "hallmarkingBills:registerCount")
      : Promise.resolve(null),
  ]);

  const rows = snap.docs.map(mapDocToRegRow).sort((a, b) => {
    if (a.billDate !== b.billDate) {
      return b.billDate.localeCompare(a.billDate);
    }
    return b.createdAtMs - a.createdAtMs;
  });

  return {
    rows,
    count: countSnap ? countSnap.data().count : null,
    lastDoc: snap.docs[snap.docs.length - 1] ?? null,
  };
}

async function fetchBillsInRange(
  fromDate: string,
  toDate: string,
  partyId = ""
): Promise<HallmarkingBillRegRow[]> {
  const colRef = collection(db, "hallmarkingBills");
  const constraints: QueryConstraint[] = [];
  if (partyId) constraints.push(where("partyId", "==", partyId));
  if (fromDate) constraints.push(where("billDate", ">=", fromDate));
  if (toDate) constraints.push(where("billDate", "<=", toDate));
  constraints.push(orderBy("billDate", "desc"));

  const snap = await serverGetDocs(
    query(colRef, ...constraints),
    "hallmarkingBills:registerExport"
  );
  return snap.docs.map(mapDocToRegRow).sort((a, b) => {
    if (a.billDate !== b.billDate) {
      return b.billDate.localeCompare(a.billDate);
    }
    return b.createdAtMs - a.createdAtMs;
  });
}

export function HallmarkingBillRegisterModule() {
  const router = useRouter();
  const toast = useToast();

  // Filters
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [selectedOperator, setSelectedOperator] = useState("");
  const [withCancelledBills, setWithCancelledBills] = useState(false);

  // Reference & data
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [accountOperators, setAccountOperators] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<HallmarkingBillRegRow[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const cursorsRef = useRef<
    Array<QueryDocumentSnapshot<DocumentData> | null>
  >([null]);
  const lastDocRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetchingRange, setIsFetchingRange] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<HallmarkingBillRegRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Direct A5 print state (no preview modal)
  const [printCustomerCopy, setPrintCustomerCopy] = useState(true);
  const [printCompanyCopy, setPrintCompanyCopy] = useState(true);
  const [printingRowId, setPrintingRowId] = useState<string | null>(null);
  const [activePrintBill, setActivePrintBill] =
    useState<PrintableHallmarkingBill | null>(null);
  const [printSettings, setPrintSettings] =
    useState<AllBusinessSettings | null>(null);

  // Excel import / date-range export state
  const importFileInputRef = useRef<HTMLInputElement>(null);
  const [isImportingExcel, setIsImportingExcel] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportFromDate, setExportFromDate] = useState("");
  const [exportToDate, setExportToDate] = useState("");
  const [exportIncludeCancelled, setExportIncludeCancelled] = useState(true);
  const [isExportingExcel, setIsExportingExcel] = useState(false);

  // A4 Register print modal & active print data
  const [registerPrintModalOpen, setRegisterPrintModalOpen] = useState(false);
  const [printFromDate, setPrintFromDate] = useState("");
  const [printToDate, setPrintToDate] = useState("");
  const [printIncludeCancelled, setPrintIncludeCancelled] = useState(false);
  const [isPreparingRegisterPrint, setIsPreparingRegisterPrint] =
    useState(false);
  const [activeRegisterPrint, setActiveRegisterPrint] = useState<{
    fromDate: string;
    toDate: string;
    includeCancelled: boolean;
    rows: HallmarkingBillRegRow[];
    settings: AllBusinessSettings;
  } | null>(null);

  // Initial load: customers + userAccounts + today's hallmarking bills (limit 24) + Firestore count()
  useEffect(() => {
    let active = true;
    const today = getTodayIso();
    cursorsRef.current = [null];

    Promise.all([
      serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:hallmarkReg"
      ),
      serverGetDocs(collection(db, "userAccounts"), "userAccounts:hallmarkReg"),
      fetchBillsPage(today, today, "", null, true),
    ])
      .then(([custSnap, userSnap, pageRes]) => {
        if (!active) return;
        setFromDate(today);
        setToDate(today);
        setPrintFromDate(today);
        setPrintToDate(today);
        setCustomers(
          custSnap.docs.map((d) => ({
            id: d.id,
            name: String(d.data().name ?? "").trim(),
            city: String(d.data().city ?? "").trim(),
          }))
        );
        setAccountOperators(
          userSnap.docs
            .map((d) =>
              String(d.data().username ?? d.data().name ?? "").trim()
            )
            .filter(Boolean)
        );
        setRawRows(pageRes.rows);
        setPageIndex(0);
        lastDocRef.current = pageRes.lastDoc;
        if (pageRes.count !== null) {
          setTotalCount(pageRes.count);
        }
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Hallmarking Bill Register."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const loadPage = async (
    nextFrom: string,
    nextTo: string,
    nextPartyId = selectedCustomerId,
    targetPage = 0,
    cursor: QueryDocumentSnapshot<DocumentData> | null = null,
    includeCount = targetPage === 0
  ) => {
    if (nextFrom && nextTo && nextFrom > nextTo) {
      toast.error("From date cannot be later than To date.");
      return;
    }

    setIsFetchingRange(true);
    try {
      if (targetPage === 0) {
        cursorsRef.current = [null];
      }
      const { rows, count, lastDoc } = await fetchBillsPage(
        nextFrom,
        nextTo,
        nextPartyId,
        cursor,
        includeCount
      );
      setRawRows(rows);
      setPageIndex(targetPage);
      lastDocRef.current = lastDoc;
      if (count !== null) {
        setTotalCount(count);
      }
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to fetch Hallmarking Bills for selected filters."
      );
    } finally {
      setIsFetchingRange(false);
    }
  };

  const handleFromDateChange = (nextFrom: string) => {
    setFromDate(nextFrom);
    if (nextFrom && toDate && nextFrom > toDate) {
      toast.error("From date cannot be later than To date.");
      return;
    }
    void loadPage(nextFrom, toDate, selectedCustomerId, 0, null, true);
  };

  const handleToDateChange = (nextTo: string) => {
    setToDate(nextTo);
    if (fromDate && nextTo && fromDate > nextTo) {
      toast.error("To date cannot be earlier than From date.");
      return;
    }
    void loadPage(fromDate, nextTo, selectedCustomerId, 0, null, true);
  };

  const handleCustomerFilterChange = (nextCustomerId: string) => {
    setSelectedCustomerId(nextCustomerId);
    void loadPage(fromDate, toDate, nextCustomerId, 0, null, true);
  };

  const handleShow = () => {
    void loadPage(fromDate, toDate, selectedCustomerId, 0, null, true);
  };

  const handleResetFilters = () => {
    const today = getTodayIso();
    setFromDate(today);
    setToDate(today);
    setSelectedCustomerId("");
    setSelectedOperator("");
    setWithCancelledBills(false);
    void loadPage(today, today, "", 0, null, true);
    toast.info("Filters reset to today.");
  };

  const handleNextPage = () => {
    if (isLoading || isFetchingRange || rawRows.length < PAGE_SIZE) return;
    const cursor = lastDocRef.current;
    if (!cursor) return;
    const nextPage = pageIndex + 1;
    cursorsRef.current[nextPage] = cursor;
    void loadPage(
      fromDate,
      toDate,
      selectedCustomerId,
      nextPage,
      cursor,
      false
    );
  };

  const handlePrevPage = () => {
    if (isLoading || isFetchingRange || pageIndex === 0) return;
    const prevPage = pageIndex - 1;
    const cursor = cursorsRef.current[prevPage] ?? null;
    void loadPage(fromDate, toDate, selectedCustomerId, prevPage, cursor, false);
  };

  const handleEditBill = (row: HallmarkingBillRegRow) => {
    router.push(`/transactions/hallmarking-bill?editId=${encodeURIComponent(row.id)}`);
  };

  const handleDirectPrintBill = async (row: HallmarkingBillRegRow) => {
    if (!printCustomerCopy && !printCompanyCopy) {
      toast.error("Please select Customer and/or Company copy to print.");
      return;
    }
    if (printingRowId) return;

    setPrintingRowId(row.id);
    try {
      const [billSnap, freshSettings] = await Promise.all([
        serverGetDoc(
          doc(db, "hallmarkingBills", row.id),
          "hallmarkingBills:directPrint"
        ),
        fetchBusinessSettings(),
      ]);

      if (!billSnap.exists()) {
        toast.error("Hallmarking bill record no longer exists.");
        return;
      }

      const printable = mapBillDocToPrintable(billSnap.data(), freshSettings);
      await preloadLogoImage(freshSettings.info.logoUrl.trim());

      setPrintSettings(freshSettings);
      setActivePrintBill(printable);

      window.addEventListener(
        "afterprint",
        () => {
          setActivePrintBill(null);
        },
        { once: true }
      );

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          window.print();
        });
      });
    } catch (error) {
      console.error("Failed to print hallmarking bill:", error);
      setActivePrintBill(null);
      toast.error("Failed to prepare Hallmarking Bill for A5 print.");
    } finally {
      setPrintingRowId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await serverDeleteDoc(
        doc(db, "hallmarkingBills", deleteTarget.id),
        "hallmarkingBills:deleteRegister"
      );
      const deletedId = deleteTarget.id;
      const remaining = rawRows.filter((item) => item.id !== deletedId);
      setTotalCount((prev) => Math.max(0, (prev ?? rawRows.length) - 1));
      toast.success(
        `Hallmarking Bill ${deleteTarget.billNo || deleteTarget.licenseeName} deleted.`
      );
      setDeleteTarget(null);

      if (remaining.length === 0 && pageIndex > 0) {
        const prevPage = pageIndex - 1;
        const cursor = cursorsRef.current[prevPage] ?? null;
        void loadPage(fromDate, toDate, selectedCustomerId, prevPage, cursor, true);
      } else {
        setRawRows(remaining);
      }
    } catch (error) {
      console.error("Failed to delete hallmarking bill:", error);
      toast.error("Failed to delete hallmarking bill.");
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDownloadSampleExcel = async () => {
    try {
      await downloadHallmarkBillsWorkbook(
        [SAMPLE_HALLMARK_BILL_EXCEL_ROW],
        "hallmarking-bills-sample.xlsx"
      );
      toast.success(
        "Downloaded sample Excel file with 1 dummy hallmarking bill record."
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to generate sample Excel."
      );
    }
  };

  const fetchFilteredBillsForRange = async (
    rangeFrom: string,
    rangeTo: string,
    includeCancelled: boolean
  ) => {
    const rows = await fetchBillsInRange(rangeFrom, rangeTo, selectedCustomerId);
    return rows.filter((row) => {
      if (!includeCancelled && row.cancelled) return false;
      if (
        selectedOperator &&
        row.user.toLowerCase() !== selectedOperator.toLowerCase()
      ) {
        return false;
      }
      return true;
    });
  };

  const handleOpenExportModal = () => {
    const today = getTodayIso();
    setExportFromDate(fromDate || today);
    setExportToDate(toDate || today);
    setExportIncludeCancelled(withCancelledBills);
    setExportModalOpen(true);
  };

  const handleConfirmExportExcel = async () => {
    if (!exportFromDate || !exportToDate) {
      toast.error("Please select both From Date and To Date.");
      return;
    }
    if (exportFromDate > exportToDate) {
      toast.error("From Date cannot be later than To Date.");
      return;
    }
    if (isExportingExcel || isImportingExcel) return;

    setIsExportingExcel(true);
    try {
      const filtered = await fetchFilteredBillsForRange(
        exportFromDate,
        exportToDate,
        exportIncludeCancelled
      );

      if (filtered.length === 0) {
        toast.info(
          `No hallmarking bills found between ${formatDateReadable(
            exportFromDate
          )} and ${formatDateReadable(exportToDate)}.`
        );
        return;
      }

      const exportRows = filtered.map((r) => ({
        "Bill No": r.billNo,
        "Bill Date": r.billDate,
        "Name of the Licensee": r.licenseeName,
        GSTIN: r.gstin,
        "Rec Weight": roundThree(r.recWt),
        "Rec Pieces": r.recPcs,
        "Rej Pieces": r.rejPcs,
        "Gross Amount": roundTwo(r.grossAmt),
        CGST: roundTwo(r.cgstAmt),
        SGST: roundTwo(r.sgstAmt),
        IGST: roundTwo(r.igstAmt),
        Amount: roundTwo(r.amount),
        User: r.user,
        "Cancel Reason": r.cancelReason || (r.cancelled ? "Cancelled" : ""),
      }));

      await downloadHallmarkBillsWorkbook(
        exportRows,
        `hallmarking-bills-${exportFromDate}-to-${exportToDate}.xlsx`
      );

      setExportModalOpen(false);
      toast.success(
        `Exported ${exportRows.length} hallmarking bills (${exportFromDate} to ${exportToDate}).`
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to export hallmarking bills to Excel."
      );
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handleOpenRegisterPrintModal = () => {
    const today = getTodayIso();
    setPrintFromDate(today);
    setPrintToDate(today);
    setPrintIncludeCancelled(withCancelledBills);
    setRegisterPrintModalOpen(true);
  };

  const handleConfirmRegisterPrint = async () => {
    if (!printFromDate || !printToDate) {
      toast.error("Please select both From Date and To Date.");
      return;
    }
    if (printFromDate > printToDate) {
      toast.error("From Date cannot be later than To Date.");
      return;
    }
    if (isPreparingRegisterPrint) return;

    setIsPreparingRegisterPrint(true);
    try {
      const [filtered, settings] = await Promise.all([
        fetchFilteredBillsForRange(
          printFromDate,
          printToDate,
          printIncludeCancelled
        ),
        fetchBusinessSettings(),
      ]);

      if (filtered.length === 0) {
        toast.info(
          `No hallmarking bills found between ${formatDateReadable(
            printFromDate
          )} and ${formatDateReadable(printToDate)}.`
        );
        return;
      }

      if (settings.info.logoUrl) {
        await preloadLogoImage(settings.info.logoUrl);
      }

      setActivePrintBill(null);
      setRegisterPrintModalOpen(false);
      setActiveRegisterPrint({
        fromDate: printFromDate,
        toDate: printToDate,
        includeCancelled: printIncludeCancelled,
        rows: filtered,
        settings,
      });

      const handleAfterPrint = () => {
        setActiveRegisterPrint(null);
      };
      window.addEventListener("afterprint", handleAfterPrint, { once: true });

      requestAnimationFrame(() => {
        setTimeout(() => {
          window.print();
        }, 80);
      });
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to prepare Hallmarking Bill Register print."
      );
    } finally {
      setIsPreparingRegisterPrint(false);
    }
  };

  const handleImportExcelFile = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (isImportingExcel || isExportingExcel) return;

    setIsImportingExcel(true);
    try {
      const [
        buffer,
        XLSX,
        custSnap,
        statesSnap,
        existingBillsSnap,
        bizSettings,
      ] = await Promise.all([
        file.arrayBuffer(),
        import("xlsx"),
        serverGetDocs(collection(db, "customers"), "customers:hbExcelImport"),
        serverGetDocs(collection(db, "states"), "states:hbExcelImport"),
        serverGetDocs(
          collection(db, "hallmarkingBills"),
          "hallmarkingBills:excelImportExisting"
        ),
        fetchBusinessSettings(),
      ]);

      const workbook = XLSX.read(buffer, { type: "array", cellDates: true });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        toast.error("Selected Excel file does not contain any sheets.");
        return;
      }

      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
        workbook.Sheets[firstSheetName],
        { defval: "", raw: true }
      );

      if (rawRows.length === 0) {
        toast.info("The Excel sheet has no hallmarking bill rows to import.");
        return;
      }

      interface CustomerMeta {
        id: string;
        name: string;
        city: string;
        state: string;
        address: string;
        bisLicensee: string;
        mobileNo: string;
        gstin: string;
        stationType: "Local" | "Out Station";
      }

      const customerByNormName = new Map<string, CustomerMeta>();
      const customerByGstin = new Map<string, CustomerMeta>();
      for (const d of custSnap.docs) {
        const data = d.data();
        const meta: CustomerMeta = {
          id: d.id,
          name: String(data.name ?? "").trim(),
          city: String(data.city ?? "").trim(),
          state: String(data.state ?? "").trim(),
          address: String(data.address ?? "").trim(),
          bisLicensee: String(data.bisLicensee ?? "").trim(),
          mobileNo: String(data.mobileNo ?? "").trim(),
          gstin: String(data.gstin ?? "").trim().toUpperCase(),
          stationType:
            data.stationType === "Out Station" ? "Out Station" : "Local",
        };
        if (meta.name) {
          customerByNormName.set(
            meta.name.replace(/\s+/g, " ").toLowerCase(),
            meta
          );
        }
        if (meta.gstin) {
          customerByGstin.set(meta.gstin, meta);
        }
      }

      const stateCodeMap: Record<string, string> = {};
      for (const d of statesSnap.docs) {
        const sName = String(d.data().stateName ?? "")
          .trim()
          .toLowerCase();
        const sCode = String(d.data().stateCode ?? "").trim();
        if (sName && sCode) stateCodeMap[sName] = sCode;
      }

      const existingBillByKey = new Map<
        string,
        { id: string; hasDetailedItems: boolean }
      >();
      for (const d of existingBillsSnap.docs) {
        const data = d.data();
        const bNo = String(data.billNo ?? "").trim().toLowerCase();
        const bDate = String(data.billDate ?? "").trim();
        const itemsArr = Array.isArray(data.items) ? data.items : [];
        const hasDetailedItems = itemsArr.some(
          (it) =>
            String((it as Record<string, unknown>)?.id ?? "") !== "imp-item-1"
        );
        if (bNo) {
          existingBillByKey.set(`${bNo}::${bDate}`, {
            id: d.id,
            hasDetailedItems,
          });
        }
      }

      const readRawCell = (
        normalizedRow: Map<string, unknown>,
        aliases: string[]
      ): unknown => {
        for (const alias of aliases) {
          if (normalizedRow.has(alias)) {
            const val = normalizedRow.get(alias);
            if (val !== undefined && val !== null && String(val).trim() !== "") {
              return val;
            }
          }
        }
        return "";
      };

      type ImportBillPayload = Record<string, unknown>;
      type CreateOp = { kind: "create"; payload: ImportBillPayload };
      type UpdateOp = { kind: "update"; id: string; payload: ImportBillPayload };
      type ImportOp = CreateOp | UpdateOp;

      const ops: ImportOp[] = [];
      const pendingCreateByKey = new Map<string, CreateOp>();
      const queuedUpdateById = new Map<string, UpdateOp>();

      let skippedCount = 0;
      let createdCount = 0;
      let updatedCount = 0;
      let unmatchedCustomerCount = 0;

      const baseMs = Date.now();
      let offsetMs = 0;
      const fallbackDate = getTodayIso();
      const bizStateCode =
        bizSettings.info.stateCode.trim() ||
        stateCodeMap[bizSettings.info.state.trim().toLowerCase()] ||
        "";

      for (const rawRow of rawRows) {
        const normalizedRow = new Map<string, unknown>();
        for (const [colKey, colVal] of Object.entries(rawRow)) {
          const normKey = normalizeExcelHeaderKey(colKey);
          if (normKey) normalizedRow.set(normKey, colVal);
        }

        const billNo = stringifyExcelCell(
          readRawCell(normalizedRow, ["billno", "invoiceno", "billnumber"])
        );
        const licenseeName = stringifyExcelCell(
          readRawCell(normalizedRow, [
            "nameofthelicensee",
            "licenseename",
            "partyname",
            "customername",
            "name",
          ])
        );

        if (!billNo && !licenseeName) {
          skippedCount += 1;
          continue;
        }

        const billDate =
          normalizeExcelDateCell(
            readRawCell(normalizedRow, ["billdate", "date", "invoicedate"])
          ) || fallbackDate;

        const gstin = stringifyExcelCell(
          readRawCell(normalizedRow, ["gstin", "gstno", "gstnumber"])
        ).toUpperCase();

        const recWeight = roundThree(
          parseExcelNumber(
            readRawCell(normalizedRow, [
              "recweight",
              "recwt",
              "recwei",
              "receivedwt",
              "receivedweight",
              "weight",
            ])
          )
        );
        const recPieces = Math.round(
          parseExcelNumber(
            readRawCell(normalizedRow, [
              "recpieces",
              "recpcs",
              "recpic",
              "receivedpcs",
              "receivedpieces",
              "pieces",
            ])
          )
        );
        const rejectedPcs = Math.round(
          parseExcelNumber(
            readRawCell(normalizedRow, [
              "rejpieces",
              "rejpcs",
              "rejpic",
              "rejectedpcs",
              "rejectedpieces",
            ])
          )
        );

        let grossAmt = roundTwo(
          parseExcelNumber(
            readRawCell(normalizedRow, [
              "grossamount",
              "grossamt",
              "amountbeforetax",
              "taxableamount",
            ])
          )
        );
        const cgstAmt = roundTwo(
          parseExcelNumber(readRawCell(normalizedRow, ["cgst", "cgstamt", "cgstamount"]))
        );
        const sgstAmt = roundTwo(
          parseExcelNumber(readRawCell(normalizedRow, ["sgst", "sgstamt", "sgstamount"]))
        );
        const igstAmt = roundTwo(
          parseExcelNumber(readRawCell(normalizedRow, ["igst", "igstamt", "igstamount"]))
        );
        let netAmt = roundTwo(
          parseExcelNumber(
            readRawCell(normalizedRow, ["amount", "amt", "netamount", "totalamount"])
          )
        );

        const totalTax = roundTwo(cgstAmt + sgstAmt + igstAmt);
        if (netAmt === 0 && grossAmt > 0) {
          netAmt = roundTwo(grossAmt + totalTax);
        } else if (grossAmt === 0 && netAmt > 0) {
          grossAmt = roundTwo(Math.max(0, netAmt - totalTax));
        }

        const userVal =
          stringifyExcelCell(
            readRawCell(normalizedRow, ["user", "operator", "operatorname", "createdby"])
          ) || "Admin";

        const rawCancelReason = stringifyExcelCell(
          readRawCell(normalizedRow, [
            "cancelreason",
            "canreason",
            "cancellationreason",
            "cancelled",
          ])
        );
        const cancelLower = rawCancelReason.toLowerCase();
        const isCancelled =
          Boolean(rawCancelReason) &&
          !["no", "false", "0", "-"].includes(cancelLower);
        const cancelReason = isCancelled ? rawCancelReason : "";

        const normPartyName = licenseeName.replace(/\s+/g, " ").toLowerCase();
        const matchedCustomer =
          (normPartyName ? customerByNormName.get(normPartyName) : undefined) ??
          (gstin ? customerByGstin.get(gstin) : undefined);

        if (!matchedCustomer) {
          unmatchedCustomerCount += 1;
        }

        const stationType: "Local" | "Out Station" =
          igstAmt > 0
            ? "Out Station"
            : matchedCustomer?.stationType ?? "Local";
        const partyState = matchedCustomer?.state ?? "";
        const partyStateCode = partyState
          ? stateCodeMap[partyState.toLowerCase()] ?? ""
          : "";
        const gstEnabled = totalTax > 0;
        const totalPcs = recPieces + rejectedPcs;
        const effectiveRate =
          totalPcs > 0 ? roundTwo(grossAmt / totalPcs) : grossAmt;

        const syntheticItems: HallmarkingBillItem[] = [
          {
            id: "imp-item-1",
            productId: "",
            productName: "HALLMARKING CHARGES",
            requestNo: billNo,
            recWeight,
            recPieces,
            rejectedPcs,
            rate: effectiveRate,
            amount: grossAmt,
            hsnCode: "998346",
            c2: false,
          },
        ];

        const basePayload: ImportBillPayload = {
          billNo,
          billSequence: parseBillSequenceFromNo(billNo),
          billDate,
          partyId: matchedCustomer?.id ?? "",
          partyName: matchedCustomer?.name || licenseeName,
          partyCode: "",
          city: matchedCustomer?.city ?? "",
          state: partyState,
          partyStateCode,
          businessStateCode: bizStateCode,
          address: matchedCustomer?.address ?? "",
          bisLicensee: matchedCustomer?.bisLicensee ?? "",
          mobileNo: matchedCustomer?.mobileNo ?? "",
          gstin: gstin || matchedCustomer?.gstin || "",
          stationType,
          totalRecWeight: recWeight,
          totalRecPieces: recPieces,
          totalRejectedPcs: rejectedPcs,
          gstEnabled,
          cgstPercent: gstEnabled ? bizSettings.gst.cgstPercent : 0,
          sgstPercent: gstEnabled ? bizSettings.gst.sgstPercent : 0,
          igstPercent: gstEnabled ? bizSettings.gst.igstPercent : 0,
          amountBeforeTax: grossAmt,
          cgstAmount: cgstAmt,
          sgstAmount: sgstAmt,
          igstAmount: igstAmt,
          netAmount: netAmt,
          inWords: amountToIndianWords(netAmt),
          narration: "",
          printOption: "with_ref_pcs",
          printPdf: false,
          operatorName: userVal,
          user: userVal,
          cancelled: isCancelled,
          cancelReason,
          bankDetails: bizSettings.bank,
          businessInfo: bizSettings.info,
          businessGstNumber: bizSettings.gst.gstNumber,
          updatedAt: Timestamp.now(),
        };

        const dedupeKey = billNo
          ? `${billNo.toLowerCase()}::${billDate}`
          : `row-${offsetMs}`;
        const existingMatch = billNo
          ? existingBillByKey.get(dedupeKey)
          : undefined;

        if (existingMatch) {
          const updatePayload: ImportBillPayload = existingMatch.hasDetailedItems
            ? basePayload
            : { ...basePayload, items: syntheticItems };
          const queued = queuedUpdateById.get(existingMatch.id);
          if (queued) {
            queued.payload = { ...queued.payload, ...updatePayload };
          } else {
            updatedCount += 1;
            const op: UpdateOp = {
              kind: "update",
              id: existingMatch.id,
              payload: updatePayload,
            };
            queuedUpdateById.set(existingMatch.id, op);
            ops.push(op);
          }
        } else {
          const pendingCreate = billNo
            ? pendingCreateByKey.get(dedupeKey)
            : undefined;
          if (pendingCreate) {
            pendingCreate.payload = {
              ...pendingCreate.payload,
              ...basePayload,
              items: syntheticItems,
            };
          } else {
            createdCount += 1;
            const createPayload: ImportBillPayload = {
              ...basePayload,
              items: syntheticItems,
              createdAt: Timestamp.fromMillis(baseMs + offsetMs++),
            };
            const op: CreateOp = { kind: "create", payload: createPayload };
            if (billNo) {
              pendingCreateByKey.set(dedupeKey, op);
            }
            ops.push(op);
          }
        }
      }

      if (ops.length === 0) {
        toast.info(
          "No valid hallmarking bill rows found in the selected Excel file."
        );
        return;
      }

      const colRef = collection(db, "hallmarkingBills");
      for (let i = 0; i < ops.length; i += FIRESTORE_BATCH_SIZE) {
        const batch = createWriteBatch();
        const chunk = ops.slice(i, i + FIRESTORE_BATCH_SIZE);
        for (const op of chunk) {
          if (op.kind === "create") {
            batch.set(doc(colRef), op.payload);
          } else {
            batch.update(doc(colRef, op.id), op.payload);
          }
        }
        await batch.commit();
      }

      await loadPage(fromDate, toDate, selectedCustomerId, 0, null, true);

      const skipNote = skippedCount > 0 ? ` (${skippedCount} skipped)` : "";
      const unmatchedNote =
        unmatchedCustomerCount > 0
          ? ` — ${unmatchedCustomerCount} without matching Customer in Customer Master`
          : "";
      toast.success(
        `Excel import complete: ${createdCount} added, ${updatedCount} updated${skipNote}${unmatchedNote}.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to import Hallmarking Bills from Excel."
      );
    } finally {
      setIsImportingExcel(false);
    }
  };

  const customerOptions = useMemo<SelectOption[]>(() => {
    return customers.map((c) => ({
      value: c.id,
      label: c.city ? `${c.name} (${c.city})` : c.name,
    }));
  }, [customers]);

  const operatorOptions = useMemo<SelectOption[]>(() => {
    const unique = new Map<string, string>();
    unique.set("admin", "Admin");

    for (const op of accountOperators) {
      if (op && !unique.has(op.toLowerCase())) {
        unique.set(op.toLowerCase(), op);
      }
    }
    for (const row of rawRows) {
      if (row.user && !unique.has(row.user.toLowerCase())) {
        unique.set(row.user.toLowerCase(), row.user);
      }
    }

    return Array.from(unique.values())
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({
        value: name,
        label: name,
      }));
  }, [accountOperators, rawRows]);

  const displayedRows = useMemo(() => {
    return rawRows.filter((row) => {
      if (!withCancelledBills && row.cancelled) {
        return false;
      }
      if (selectedCustomerId) {
        const selectedCust = customers.find((c) => c.id === selectedCustomerId);
        const matchesId = row.partyId === selectedCustomerId;
        const matchesName =
          selectedCust &&
          row.licenseeName.toLowerCase() === selectedCust.name.toLowerCase();
        if (!matchesId && !matchesName) {
          return false;
        }
      }
      if (
        selectedOperator &&
        row.user.toLowerCase() !== selectedOperator.toLowerCase()
      ) {
        return false;
      }
      return true;
    });
  }, [customers, rawRows, selectedCustomerId, selectedOperator, withCancelledBills]);

  const totals = useMemo(() => {
    let recWt = 0;
    let recPcs = 0;
    let rejPcs = 0;
    let grossAmt = 0;
    let cgstAmt = 0;
    let sgstAmt = 0;
    let igstAmt = 0;
    let totalAmount = 0;

    for (const row of displayedRows) {
      if (row.cancelled) continue;
      recWt += row.recWt;
      recPcs += row.recPcs;
      rejPcs += row.rejPcs;
      grossAmt += row.grossAmt;
      cgstAmt += row.cgstAmt;
      sgstAmt += row.sgstAmt;
      igstAmt += row.igstAmt;
      totalAmount += row.amount;
    }

    return {
      recWt: roundThree(recWt),
      recPcs,
      rejPcs,
      grossAmt: roundTwo(grossAmt),
      cgstAmt: roundTwo(cgstAmt),
      sgstAmt: roundTwo(sgstAmt),
      igstAmt: roundTwo(igstAmt),
      totalAmount: roundTwo(totalAmount),
    };
  }, [displayedRows]);

  const loadingState = isLoading || isFetchingRange;

  const totalItems = totalCount ?? rawRows.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const hasNextPage =
    !loadingState &&
    rawRows.length === PAGE_SIZE &&
    (pageIndex + 1) * PAGE_SIZE < totalItems;
  const hasPrevPage = !loadingState && pageIndex > 0;
  const startSerial = pageIndex * PAGE_SIZE;
  const rangeStart = totalItems === 0 ? 0 : startSerial + 1;
  const rangeEnd = startSerial + rawRows.length;

  return (
    <>
      <div
        className={`flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:h-auto print:overflow-visible print:bg-white ${
          activePrintBill || activeRegisterPrint ? "print:hidden" : ""
        }`}
      >
        {/* Top ERP Window Title Bar */}
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white print:hidden">
          <div className="flex min-w-0 items-center gap-3">
            <span className="text-[13px] font-medium tracking-[0.02em]">
              Tax Invoice Register
            </span>
            <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
              Total Bills: {totalCount === null ? "..." : totalCount}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[11px] text-white">
              <span className="hidden text-white/85 md:inline">Bill Copy:</span>
              <label className="inline-flex cursor-pointer items-center gap-1">
                <input
                  type="checkbox"
                  checked={printCustomerCopy}
                  onChange={(e) => setPrintCustomerCopy(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[#18a957]"
                />
                <span>Customer</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1">
                <input
                  type="checkbox"
                  checked={printCompanyCopy}
                  onChange={(e) => setPrintCompanyCopy(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[#18a957]"
                />
                <span>Company</span>
              </label>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[11px] font-normal text-white">
              <input
                type="checkbox"
                checked={withCancelledBills}
                onChange={(e) => setWithCancelledBills(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[#18a957]"
              />
              <span>With Cancelled Bills</span>
            </label>

          <div className="flex items-center gap-1.5">
            <input
              ref={importFileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => void handleImportExcelFile(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => void handleDownloadSampleExcel()}
              disabled={isImportingExcel || isExportingExcel}
              className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#fde68a]/80 bg-[#fffbeb] px-2.5 text-[11px] font-medium text-[#b45309] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              Sample Excel
            </button>
            <button
              type="button"
              onClick={() => importFileInputRef.current?.click()}
              disabled={isImportingExcel || isExportingExcel}
              className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#bbf7d0]/70 bg-[#ecfdf5] px-2.5 text-[11px] font-medium text-[#047857] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isImportingExcel ? "Importing..." : "Import Excel"}
            </button>
            <button
              type="button"
              onClick={handleOpenExportModal}
              disabled={isExportingExcel || isImportingExcel}
              className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/40 bg-white/95 px-2.5 text-[11px] font-medium text-[#1e3a8a] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isExportingExcel ? "Exporting..." : "Export Excel"}
            </button>
            <button
              type="button"
              onClick={handleShow}
              disabled={loadingState}
              className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#f5d0a9] bg-white px-3 text-[11.5px] font-medium text-[#1e293b] shadow-2xs transition-colors hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isFetchingRange ? "Loading..." : "Show"}
            </button>
            <button
              type="button"
              onClick={handleOpenRegisterPrintModal}
              className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25"
            >
              <PrintIcon className="h-3 w-3" />
              <span>Print</span>
            </button>
            <Link
              href="/"
              className="inline-flex h-6.5 items-center rounded border border-white/35 bg-[#f4f4f5] px-3 text-[11.5px] font-medium text-[#27272a] transition-colors hover:bg-white"
            >
              Exit
            </Link>
          </div>
        </div>
      </div>

      {/* Print-only Header */}
      <div className="hidden border-b border-[#171717] pb-2 print:block">
        <div className="flex items-center justify-between">
          <h1 className="text-[16px] font-medium text-[#171717]">
            SS Halmark — Tax Invoice Register (Hallmarking Bills)
          </h1>
          <span className="text-[11.5px] text-[#52525b]">
            {formatDateReadable(fromDate)} to {formatDateReadable(toDate)}
          </span>
        </div>
        <div className="mt-1 text-[11px] text-[#52525b]">
          Customer:{" "}
          {selectedCustomerId
            ? customers.find((c) => c.id === selectedCustomerId)?.name ??
              "Selected"
            : "All"}{" "}
          · Operator: {selectedOperator || "All"}
          {withCancelledBills ? " · Including Cancelled Bills" : ""}
        </div>
      </div>

      {/* Single-Row Compact Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-1.5 border-b border-[#94a3b8] bg-[#f4f4f6] px-3 py-1.5 text-[12px] print:hidden">
        <div className="flex items-center gap-1.5">
          <label htmlFor="hbr-from" className="font-medium text-[#1e3a8a]">
            From :
          </label>
          <div className="w-36">
            <CustomDatePicker
              id="hbr-from"
              ariaLabel="From Date"
              value={fromDate}
              onChange={handleFromDateChange}
              placeholder="All dates"
              compact
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <label htmlFor="hbr-to" className="font-medium text-[#1e3a8a]">
            To :
          </label>
          <div className="w-36">
            <CustomDatePicker
              id="hbr-to"
              ariaLabel="To Date"
              value={toDate}
              onChange={handleToDateChange}
              placeholder="All dates"
              compact
            />
          </div>
        </div>

        <div className="flex min-w-[230px] items-center gap-1.5 sm:w-72">
          <label
            htmlFor="hbr-customer"
            className="shrink-0 font-medium text-[#1e3a8a]"
          >
            Customer
          </label>
          <div className="min-w-0 flex-1">
            <SearchableSelect
              id="hbr-customer"
              ariaLabel="Customer"
              value={selectedCustomerId}
              onChange={handleCustomerFilterChange}
              options={customerOptions}
              placeholder="All Customers"
              searchPlaceholder="Search customer..."
              emptyMessage="No matching customers"
              allowClear
              compact
              advanceOnEnterSelect={false}
            />
          </div>
        </div>

        <div className="flex min-w-[180px] items-center gap-1.5 sm:w-52">
          <label
            htmlFor="hbr-operator"
            className="shrink-0 font-medium text-[#1e3a8a]"
          >
            Operator
          </label>
          <div className="min-w-0 flex-1">
            <SearchableSelect
              id="hbr-operator"
              ariaLabel="Operator"
              value={selectedOperator}
              onChange={setSelectedOperator}
              options={operatorOptions}
              placeholder="All Operators"
              searchPlaceholder="Search operator..."
              emptyMessage="No matching operators"
              allowClear
              compact
              advanceOnEnterSelect={false}
            />
          </div>
        </div>
      </div>

      {/* Main Gray Data Grid */}
      <div className="min-h-0 flex-1 overflow-auto border-b border-[#64748b] bg-[#9ca3af] print:overflow-visible print:border-[#d4d4d8] print:bg-white">
        <table className="w-full min-w-[1180px] border-collapse bg-white text-left">
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
              <th className="w-12 border-r border-[#94a3b8] px-2 py-1.5 text-[11px] font-medium">
                SNo
              </th>
              <th className="w-22 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                Bill No
              </th>
              <th className="w-26 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                Bill Date
              </th>
              <th className="min-w-[200px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                Name of the Licensee
              </th>
              <th className="w-36 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                Gstin
              </th>
              <th className="w-22 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Rec Wt
              </th>
              <th className="w-20 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Rec Pcs
              </th>
              <th className="w-20 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Rej Pcs
              </th>
              <th className="w-24 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Gross Amt
              </th>
              <th className="w-22 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Cgst Amt
              </th>
              <th className="w-22 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Sgst Amt
              </th>
              <th className="w-22 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Igst Amt
              </th>
              <th className="w-26 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Amount
              </th>
              <th className="w-22 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                User
              </th>
              <th className="w-22 border-r border-[#94a3b8] px-2 py-1.5 text-center text-[11.5px] font-medium">
                Cancelled
              </th>
              <th className="sticky right-0 z-20 w-28 border-l border-[#94a3b8] bg-[#8ed3f4] px-2 py-1.5 text-center text-[11.5px] font-medium shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.16)] print:hidden">
                Action
              </th>
            </tr>
          </thead>

          <tbody>
            {loadingState ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <tr
                  key={`hbr-skel-${idx}`}
                  className="border-b border-[#cbd5e1] bg-white"
                >
                  <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-1.5 text-[11.5px] text-[#334155]">
                    {idx + 1}
                  </td>
                  {Array.from({ length: 14 }).map((__, colIdx) => (
                    <td
                      key={`hbr-skel-${idx}-${colIdx}`}
                      className="border-r border-[#cbd5e1] px-2 py-1.5 last:border-r-0"
                    >
                      <div className="h-3.5 w-14 rounded bg-[#e2e8f0]" />
                    </td>
                  ))}
                  <td className="sticky right-0 z-10 border-l border-[#cbd5e1] bg-white px-2 py-1.5 print:hidden">
                    <div className="mx-auto h-3.5 w-12 rounded bg-[#e2e8f0]" />
                  </td>
                </tr>
              ))
            ) : displayedRows.length === 0 ? (
              <tr className="border-b border-[#64748b] bg-white">
                <td
                  colSpan={16}
                  className="px-4 py-8 text-center text-[12px] text-[#64748b]"
                >
                  No hallmarking bill entries found for the selected filters.
                </td>
              </tr>
            ) : (
              displayedRows.map((row, idx) => (
                <tr
                  key={row.id}
                  className={`group border-b border-[#cbd5e1] transition-colors ${
                    row.cancelled
                      ? "bg-[#fef2f2]/65 hover:bg-[#fee2e2]/65"
                      : "bg-white hover:bg-[#fefce8]"
                  }`}
                >
                  <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/30 px-2 py-1 text-[11.5px] text-[#334155]">
                    {startSerial + idx + 1}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] font-medium text-[#171717]">
                    {row.billNo || "—"}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] text-[#334155]">
                    {formatDateReadable(row.billDate)}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-[12px] font-medium text-[#171717]">
                    {row.licenseeName || "—"}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11px] text-[#475569]">
                    {row.gstin || "—"}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-right text-[11.5px] tabular-nums text-[#171717]">
                    {row.recWt.toFixed(3)}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-right text-[11.5px] tabular-nums text-[#171717]">
                    {row.recPcs}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/40 px-2 py-1 text-right text-[11.5px] font-medium tabular-nums text-[#9d174d]">
                    {row.rejPcs}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-right text-[11.5px] tabular-nums text-[#171717]">
                    {row.grossAmt.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/35 px-2 py-1 text-right text-[11.5px] tabular-nums text-[#3730a3]">
                    {row.cgstAmt.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/35 px-2 py-1 text-right text-[11.5px] tabular-nums text-[#3730a3]">
                    {row.sgstAmt.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/35 px-2 py-1 text-right text-[11.5px] tabular-nums text-[#3730a3]">
                    {row.igstAmt.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/60 px-2 py-1 text-right text-[12px] font-medium tabular-nums text-[#047857]">
                    {row.amount.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] text-[#475569]">
                    {row.user}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-center text-[11px]">
                    <span
                      className={`inline-flex rounded border px-1.5 py-0.5 font-medium ${
                        row.cancelled
                          ? "border-[#fecaca] bg-[#fef2f2] text-[#b91c1c]"
                          : "border-[#cbd5e1] bg-[#f8fafc] text-[#475569]"
                      }`}
                    >
                      {row.cancelled ? "Yes" : "No"}
                    </span>
                  </td>
                  <td
                    className={`sticky right-0 z-10 border-l border-[#cbd5e1] px-2 py-1 text-center shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.12)] print:hidden ${
                      row.cancelled
                        ? "bg-[#fef2f2] group-hover:bg-[#fee2e2]"
                        : "bg-white group-hover:bg-[#fefce8]"
                    }`}
                  >
                    <div className="flex items-center justify-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleDirectPrintBill(row)}
                        disabled={printingRowId === row.id}
                        title={`Print bill ${row.billNo || row.licenseeName} (A5)`}
                        aria-label={`Print bill ${row.billNo || row.licenseeName} (A5)`}
                        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[#bbf7d0] bg-[#ecfdf5] text-[#047857] transition-colors hover:border-[#86efac] hover:bg-[#d1fae5] disabled:cursor-wait disabled:opacity-50"
                      >
                        <PrintIcon className="h-3.5 w-3.5" />
                      </button>
                      <EditActionButton
                        allowAllUsers
                        onClick={() => handleEditBill(row)}
                        label={`Edit bill ${row.billNo || row.licenseeName}`}
                      />
                      <DeleteActionButton
                        allowAllUsers
                        onClick={() => setDeleteTarget(row)}
                        label={`Delete bill ${row.billNo || row.licenseeName}`}
                      />
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Bottom Summary Footer & Pagination matching screenshot */}
      <div className="flex shrink-0 flex-wrap items-end justify-between gap-3 bg-[#f4f4f6] px-4 py-2 print:border-t print:border-[#d4d4d8] print:bg-white">
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={handleResetFilters}
            className="inline-flex h-7 min-w-[90px] cursor-pointer items-center justify-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0]"
          >
            Cancel
          </button>
          <Link
            href="/transactions/hallmarking-bill"
            className="inline-flex h-7 items-center rounded-sm border border-[#18a957]/40 bg-[#ecfdf5] px-3 text-[11.5px] font-medium text-[#047857] hover:bg-[#d1fae5]"
          >
            + New Tax Invoice
          </Link>

          <div className="ml-1 flex items-center gap-1.5 text-[11.5px] text-[#334155]">
            <span>
              {rangeStart}-{rangeEnd} of {totalItems} · Page {pageIndex + 1}/
              {totalPages}
            </span>
            <button
              type="button"
              onClick={handlePrevPage}
              disabled={!hasPrevPage}
              className="inline-flex h-6.5 cursor-pointer items-center rounded-sm border border-[#94a3b8] bg-white px-2.5 text-[11px] font-medium text-[#171717] hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Prev
            </button>
            <button
              type="button"
              onClick={handleNextPage}
              disabled={!hasNextPage}
              className="inline-flex h-6.5 cursor-pointer items-center rounded-sm border border-[#94a3b8] bg-white px-2.5 text-[11px] font-medium text-[#171717] hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Next
            </button>
          </div>
        </div>

        <div className="ml-auto grid grid-cols-4 gap-1.5 sm:grid-cols-8">
          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Rec Wt
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#171717]">
              {totals.recWt.toFixed(3)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Rec Pcs
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#171717]">
              {totals.recPcs}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Rej Pcs
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#9d174d]">
              {totals.rejPcs}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Gross Amt
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#171717]">
              {totals.grossAmt.toFixed(2)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Cgst Amt
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#3730a3]">
              {totals.cgstAmt.toFixed(2)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Sgst Amt
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#3730a3]">
              {totals.sgstAmt.toFixed(2)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Igst Amt
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#3730a3]">
              {totals.igstAmt.toFixed(2)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Total Amount
            </span>
            <div className="flex h-6.5 w-26 items-center justify-end rounded-xs border border-[#64748b] bg-[#ecfeff] px-1.5 text-[12px] font-medium tabular-nums text-[#047857]">
              {totals.totalAmount.toFixed(2)}
            </div>
          </div>
        </div>
      </div>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete Hallmarking Bill"
        description={`Are you sure you want to delete Hallmarking Bill "${
          deleteTarget?.billNo || deleteTarget?.licenseeName || ""
        }"? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />

      {/* Export Excel Date Range Modal */}
      {exportModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 print:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Export Hallmarking Bills to Excel"
          onClick={() => {
            if (!isExportingExcel) setExportModalOpen(false);
          }}
        >
          <div
            className="w-full max-w-sm overflow-visible rounded border border-[#52525b] bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex h-9 items-center justify-between rounded-t border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3.5 text-white">
              <span className="text-[12.5px] font-medium uppercase">
                Export Hallmarking Bills (Excel)
              </span>
              <button
                type="button"
                disabled={isExportingExcel}
                onClick={() => setExportModalOpen(false)}
                aria-label="Close export modal"
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-white/30 bg-white/15 text-white hover:bg-white/25"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-3 p-4 text-[12px]">
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hbr-export-from"
                    className="font-medium text-[#1e3a8a]"
                  >
                    From Date
                  </label>
                  <CustomDatePicker
                    id="hbr-export-from"
                    ariaLabel="Export From Date"
                    value={exportFromDate}
                    onChange={setExportFromDate}
                    compact
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hbr-export-to"
                    className="font-medium text-[#1e3a8a]"
                  >
                    To Date
                  </label>
                  <CustomDatePicker
                    id="hbr-export-to"
                    ariaLabel="Export To Date"
                    value={exportToDate}
                    onChange={setExportToDate}
                    compact
                  />
                </div>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-[#334155]">
                <input
                  type="checkbox"
                  checked={exportIncludeCancelled}
                  onChange={(e) => setExportIncludeCancelled(e.target.checked)}
                  disabled={isExportingExcel}
                  className="h-3.5 w-3.5 accent-[#18a957]"
                />
                <span>Include Cancelled Bills</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 rounded-b border-t border-[#d4d4d8] bg-[#f4f4f6] px-4 py-2.5">
              <button
                type="button"
                disabled={isExportingExcel}
                onClick={() => setExportModalOpen(false)}
                className="inline-flex h-7.5 cursor-pointer items-center rounded border border-[#94a3b8] bg-white px-3 text-[11.5px] font-medium text-[#171717] hover:bg-[#f8fafc] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isExportingExcel}
                onClick={() => void handleConfirmExportExcel()}
                className="inline-flex h-7.5 cursor-pointer items-center rounded border border-[#14904a] bg-[#18a957] px-3.5 text-[11.5px] font-medium text-white hover:bg-[#14904a] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isExportingExcel ? "Exporting..." : "Download Excel"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* A4 Register Print Date Range Modal */}
      {registerPrintModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 print:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Print Hallmarking Bill Register"
          onClick={() => {
            if (!isPreparingRegisterPrint) setRegisterPrintModalOpen(false);
          }}
        >
          <div
            className="w-full max-w-sm overflow-visible rounded border border-[#52525b] bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex h-9 items-center justify-between rounded-t border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3.5 text-white">
              <span className="text-[12.5px] font-medium uppercase">
                Print Hallmarking Bill Register (A4)
              </span>
              <button
                type="button"
                disabled={isPreparingRegisterPrint}
                onClick={() => setRegisterPrintModalOpen(false)}
                aria-label="Close print modal"
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-white/30 bg-white/15 text-white hover:bg-white/25"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-3 p-4 text-[12px]">
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hbr-print-from"
                    className="font-medium text-[#1e3a8a]"
                  >
                    From Date
                  </label>
                  <CustomDatePicker
                    id="hbr-print-from"
                    ariaLabel="Print From Date"
                    value={printFromDate}
                    onChange={setPrintFromDate}
                    compact
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hbr-print-to"
                    className="font-medium text-[#1e3a8a]"
                  >
                    To Date
                  </label>
                  <CustomDatePicker
                    id="hbr-print-to"
                    ariaLabel="Print To Date"
                    value={printToDate}
                    onChange={setPrintToDate}
                    compact
                  />
                </div>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-[#334155]">
                <input
                  type="checkbox"
                  checked={printIncludeCancelled}
                  onChange={(e) => setPrintIncludeCancelled(e.target.checked)}
                  disabled={isPreparingRegisterPrint}
                  className="h-3.5 w-3.5 accent-[#1d4ed8]"
                />
                <span>Include Cancelled Bills</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 rounded-b border-t border-[#d4d4d8] bg-[#f4f4f6] px-4 py-2.5">
              <button
                type="button"
                disabled={isPreparingRegisterPrint}
                onClick={() => setRegisterPrintModalOpen(false)}
                className="inline-flex h-7.5 cursor-pointer items-center rounded border border-[#94a3b8] bg-white px-3 text-[11.5px] font-medium text-[#171717] hover:bg-[#f8fafc] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPreparingRegisterPrint}
                onClick={() => void handleConfirmRegisterPrint()}
                className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded border border-[#1d4ed8] bg-[#2563eb] px-3.5 text-[11.5px] font-medium text-white hover:bg-[#1d4ed8] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <PrintIcon className="h-3.5 w-3.5" />
                <span>{isPreparingRegisterPrint ? "Preparing..." : "Print"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      </div>

      {/* Print-only A4 Business Details + Hallmarking Bill Register Report */}
      {activeRegisterPrint ? (() => {
        const {
          fromDate: reportFrom,
          toDate: reportTo,
          rows: reportRows,
          settings,
        } = activeRegisterPrint;
        const { info, gst } = settings;

        const reportTotals = reportRows.reduce(
          (acc, row) => ({
            recWt: roundThree(acc.recWt + row.recWt),
            recPcs: acc.recPcs + row.recPcs,
            rejPcs: acc.rejPcs + row.rejPcs,
            grossAmt: roundTwo(acc.grossAmt + row.grossAmt),
            cgstAmt: roundTwo(acc.cgstAmt + row.cgstAmt),
            sgstAmt: roundTwo(acc.sgstAmt + row.sgstAmt),
            igstAmt: roundTwo(acc.igstAmt + row.igstAmt),
            amount: roundTwo(acc.amount + row.amount),
          }),
          {
            recWt: 0,
            recPcs: 0,
            rejPcs: 0,
            grossAmt: 0,
            cgstAmt: 0,
            sgstAmt: 0,
            igstAmt: 0,
            amount: 0,
          }
        );

        const activeCustomerLabel = selectedCustomerId
          ? customerOptions.find((opt) => opt.value === selectedCustomerId)
              ?.label || ""
          : "All Customers";

        return (
          <div className="hidden print:block print:bg-white print:text-black">
            <style>{`
              @media print {
                @page {
                  size: A4 portrait;
                  margin: 8mm;
                }
              }
            `}</style>

            <div className="mx-auto w-full text-[10px] leading-[1.35] text-black">
              {/* Top Business Details Header */}
              <div className="border border-black p-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    {info.logoUrl ? (
                      <Image
                        src={info.logoUrl}
                        alt={info.companyName || "Business Logo"}
                        width={48}
                        height={48}
                        unoptimized
                        className="h-12 w-12 shrink-0 object-contain"
                      />
                    ) : null}
                    <div className="space-y-0.5">
                      <h1 className="text-[15px] font-bold uppercase tracking-wide text-black">
                        {info.companyName || "HALLMARKING CENTRE"}
                      </h1>
                      {info.tagline ? (
                        <p className="text-[9.5px] font-medium text-[#333]">
                          {info.tagline}
                        </p>
                      ) : null}
                      {(info.address || info.place || info.state) ? (
                        <p className="text-[9.5px] text-[#222]">
                          {[
                            info.address,
                            info.place,
                            info.state
                              ? `${info.state}${info.stateCode ? ` (${info.stateCode})` : ""}`
                              : "",
                          ]
                            .filter(Boolean)
                            .join(", ")}
                        </p>
                      ) : null}
                      <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[9.5px] text-[#222]">
                        {info.phone ? <span>Ph: {info.phone}</span> : null}
                        {info.email ? <span>Email: {info.email}</span> : null}
                        {gst.gstNumber ? (
                          <span>GSTIN: {gst.gstNumber}</span>
                        ) : null}
                        {info.bisRecognitionNo ? (
                          <span>BIS Reg No: {info.bisRecognitionNo}</span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 text-right text-[9.5px]">
                    <p className="text-[11px] font-bold uppercase tracking-wide">
                      Hallmarking Bill Register
                    </p>
                    <p>
                      Period:{" "}
                      <span className="font-semibold">
                        {formatDateReadable(reportFrom)}
                      </span>{" "}
                      to{" "}
                      <span className="font-semibold">
                        {formatDateReadable(reportTo)}
                      </span>
                    </p>
                    <p>Customer: {activeCustomerLabel}</p>
                    {selectedOperator ? (
                      <p>Operator: {selectedOperator}</p>
                    ) : null}
                    <p>Total Bills: {reportRows.length}</p>
                  </div>
                </div>
              </div>

              {/* Below Business Details: Bills Table */}
              <table className="mt-2 w-full border-collapse border border-black text-[9px]">
                <thead>
                  <tr className="bg-[#f1f5f9] text-left font-bold text-black">
                    <th className="border border-black px-1 py-1 text-center">
                      SNo
                    </th>
                    <th className="border border-black px-1 py-1">Bill No</th>
                    <th className="border border-black px-1 py-1 whitespace-nowrap">
                      Bill Date
                    </th>
                    <th className="border border-black px-1 py-1">
                      Name of the Licensee
                    </th>
                    <th className="border border-black px-1 py-1">GSTIN</th>
                    <th className="border border-black px-1 py-1 text-right">
                      Rec Wt
                    </th>
                    <th className="border border-black px-1 py-1 text-right">
                      Rec Pcs
                    </th>
                    <th className="border border-black px-1 py-1 text-right">
                      Rej Pcs
                    </th>
                    <th className="border border-black px-1 py-1 text-right">
                      Gross Amt
                    </th>
                    <th className="border border-black px-1 py-1 text-right">
                      CGST
                    </th>
                    <th className="border border-black px-1 py-1 text-right">
                      SGST
                    </th>
                    <th className="border border-black px-1 py-1 text-right">
                      IGST
                    </th>
                    <th className="border border-black px-1 py-1 text-right">
                      Amount
                    </th>
                    <th className="border border-black px-1 py-1">User</th>
                  </tr>
                </thead>
                <tbody>
                  {reportRows.map((row, idx) => (
                    <tr
                      key={row.id}
                      className={row.cancelled ? "bg-[#fff1f2] text-[#991b1b]" : ""}
                    >
                      <td className="border border-black px-1 py-0.5 text-center">
                        {idx + 1}
                      </td>
                      <td className="border border-black px-1 py-0.5 font-medium whitespace-nowrap">
                        {row.billNo}
                      </td>
                      <td className="border border-black px-1 py-0.5 whitespace-nowrap">
                        {formatDateReadable(row.billDate)}
                      </td>
                      <td className="border border-black px-1 py-0.5">
                        {row.licenseeName || "-"}
                        {row.cancelled ? " (CANCELLED)" : ""}
                      </td>
                      <td className="border border-black px-1 py-0.5 whitespace-nowrap">
                        {row.gstin || "-"}
                      </td>
                      <td className="border border-black px-1 py-0.5 text-right tabular-nums">
                        {row.recWt.toFixed(3)}
                      </td>
                      <td className="border border-black px-1 py-0.5 text-right tabular-nums">
                        {row.recPcs}
                      </td>
                      <td className="border border-black px-1 py-0.5 text-right tabular-nums">
                        {row.rejPcs}
                      </td>
                      <td className="border border-black px-1 py-0.5 text-right tabular-nums">
                        {row.grossAmt.toFixed(2)}
                      </td>
                      <td className="border border-black px-1 py-0.5 text-right tabular-nums">
                        {row.cgstAmt.toFixed(2)}
                      </td>
                      <td className="border border-black px-1 py-0.5 text-right tabular-nums">
                        {row.sgstAmt.toFixed(2)}
                      </td>
                      <td className="border border-black px-1 py-0.5 text-right tabular-nums">
                        {row.igstAmt.toFixed(2)}
                      </td>
                      <td className="border border-black px-1 py-0.5 text-right font-semibold tabular-nums">
                        {row.amount.toFixed(2)}
                      </td>
                      <td className="border border-black px-1 py-0.5 whitespace-nowrap">
                        {row.user || "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-[#f1f5f9] font-bold text-black">
                    <td
                      colSpan={5}
                      className="border border-black px-1.5 py-1 text-right uppercase"
                    >
                      Totals ({reportRows.length} Bills)
                    </td>
                    <td className="border border-black px-1 py-1 text-right tabular-nums">
                      {reportTotals.recWt.toFixed(3)}
                    </td>
                    <td className="border border-black px-1 py-1 text-right tabular-nums">
                      {reportTotals.recPcs}
                    </td>
                    <td className="border border-black px-1 py-1 text-right tabular-nums">
                      {reportTotals.rejPcs}
                    </td>
                    <td className="border border-black px-1 py-1 text-right tabular-nums">
                      {reportTotals.grossAmt.toFixed(2)}
                    </td>
                    <td className="border border-black px-1 py-1 text-right tabular-nums">
                      {reportTotals.cgstAmt.toFixed(2)}
                    </td>
                    <td className="border border-black px-1 py-1 text-right tabular-nums">
                      {reportTotals.sgstAmt.toFixed(2)}
                    </td>
                    <td className="border border-black px-1 py-1 text-right tabular-nums">
                      {reportTotals.igstAmt.toFixed(2)}
                    </td>
                    <td className="border border-black px-1 py-1 text-right tabular-nums">
                      {reportTotals.amount.toFixed(2)}
                    </td>
                    <td className="border border-black px-1 py-1" />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        );
      })() : null}

      {/* Print-only Direct A5 Bill Container (No Modal) */}
      {activePrintBill && printSettings ? (
        <div className="hidden print:block print:bg-white">
          <style>{`
            @media print {
              @page {
                size: A5 landscape;
                margin: 6mm;
              }
            }
          `}</style>
          {printCustomerCopy && (
            <InvoiceA5Sheet
              bill={activePrintBill}
              settings={printSettings}
              copyLabel="ORIGINAL"
            />
          )}
          {printCustomerCopy && printCompanyCopy && (
            <div className="hidden print:block print:break-before-page" />
          )}
          {printCompanyCopy && (
            <InvoiceA5Sheet
              bill={activePrintBill}
              settings={printSettings}
              copyLabel="DUPLICATE"
            />
          )}
        </div>
      ) : null}
    </>
  );
}
