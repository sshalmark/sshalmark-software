"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  collection,
  doc,
  orderBy,
  query,
  Timestamp,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverGetDocs, serverUpdateDoc } from "@/lib/firestoreServer";
import { PrintIcon } from "@/components/Icons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

type DeliveryFilter = "All" | "Delivered" | "Not Delivered";
type PaymentFilter = "All" | "Cash" | "Credit";

interface CashReceiptEntryRow {
  id: string;
  entryNo: string;
  entryDate: string;
  ledgerName: string;
  paidCash: number;
  description: string;
  createdAtMs: number;
}

interface CashReceiptBillRow {
  id: string;
  billNo: string;
  billDate: string;
  customerName: string;
  cell: string;
  seal: string;
  paymentType: "Cash" | "Credit" | "Delivery";
  delivered: boolean;
  noOfItems: number;
  totalWeight: number;
  finalAmount: number;
  paidCash: number;
  upiAmount: number;
  createdAtMs: number;
}

function roundTwo(n: number): number {
  return Math.round(n * 100) / 100;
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

function mapDocToCashReceiptBillRow(
  docSnap: QueryDocumentSnapshot<DocumentData>
): CashReceiptBillRow {
  const d = docSnap.data();
  const paymentRaw = d.paymentType;
  const paymentType: "Cash" | "Credit" | "Delivery" =
    paymentRaw === "Credit" || paymentRaw === "Delivery" ? paymentRaw : "Cash";
  const delivered =
    typeof d.delivered === "boolean"
      ? d.delivered
      : paymentRaw === "Delivery";

  return {
    id: docSnap.id,
    billNo: String(d.billNo ?? "").trim(),
    billDate: String(d.billDate ?? "").trim(),
    customerName: String(
      d.customerName ?? d.luggageName ?? d.ledgerName ?? d.partyName ?? ""
    ).trim(),
    cell: String(d.cell ?? "").trim(),
    seal: String(d.seal ?? "").trim(),
    paymentType,
    delivered,
    noOfItems: Math.round(Number(d.noOfItems ?? 0)),
    totalWeight: roundTwo(Number(d.totalWeight ?? 0)),
    finalAmount: roundTwo(Number(d.finalAmount ?? 0)),
    paidCash: roundTwo(Number(d.cashAmount ?? d.paidCash ?? 0)),
    upiAmount: roundTwo(Number(d.upiAmount ?? 0)),
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

async function fetchCashReceiptsInRange(
  fromDate: string,
  toDate: string
): Promise<CashReceiptEntryRow[]> {
  const colRef = collection(db, "cashReceipts");
  const q =
    fromDate && toDate
      ? query(
          colRef,
          where("entryDate", ">=", fromDate),
          where("entryDate", "<=", toDate),
          orderBy("entryDate", "desc")
        )
      : fromDate
        ? query(
            colRef,
            where("entryDate", ">=", fromDate),
            orderBy("entryDate", "desc")
          )
        : toDate
          ? query(
              colRef,
              where("entryDate", "<=", toDate),
              orderBy("entryDate", "desc")
            )
          : query(colRef, orderBy("entryDate", "desc"));

  const snap = await serverGetDocs(q, "cashReceipts:cashReceiptReg");
  return snap.docs
    .map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        entryNo: String(d.entryNo ?? d.receiptNo ?? "").trim(),
        entryDate: String(d.entryDate ?? d.receiptDate ?? "").trim(),
        ledgerName: String(
          d.ledgerName ?? d.customerName ?? d.luggageName ?? ""
        ).trim(),
        paidCash: roundTwo(Number(d.paidCash ?? d.amount ?? 0)),
        description: String(d.description ?? d.narration ?? "").trim(),
        createdAtMs: extractCreatedAtMs(d.createdAt),
      };
    })
    .sort((a, b) => {
      if (a.entryDate !== b.entryDate) {
        return b.entryDate.localeCompare(a.entryDate);
      }
      return b.createdAtMs - a.createdAtMs;
    });
}

async function fetchCashBillsInRange(
  fromDate: string,
  toDate: string
): Promise<CashReceiptBillRow[]> {
  const colRef = collection(db, "cashBills");
  const q =
    fromDate && toDate
      ? query(
          colRef,
          where("billDate", ">=", fromDate),
          where("billDate", "<=", toDate),
          orderBy("billDate", "desc")
        )
      : fromDate
        ? query(
            colRef,
            where("billDate", ">=", fromDate),
            orderBy("billDate", "desc")
          )
        : toDate
          ? query(
              colRef,
              where("billDate", "<=", toDate),
              orderBy("billDate", "desc")
            )
          : query(colRef, orderBy("billDate", "desc"));

  const snap = await serverGetDocs(q, "cashBills:cashReceiptReg");
  return snap.docs
    .map(mapDocToCashReceiptBillRow)
    .sort((a, b) => {
      if (a.billDate !== b.billDate) {
        return b.billDate.localeCompare(a.billDate);
      }
      return b.createdAtMs - a.createdAtMs;
    });
}

export function CashReceiptRegisterModule() {
  const toast = useToast();

  // Filter selections
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [deliveryFilter, setDeliveryFilter] = useState<DeliveryFilter>("All");
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>("All");

  // Reference & data
  const [customerNames, setCustomerNames] = useState<string[]>([]);
  const [rawReceiptRows, setRawReceiptRows] = useState<CashReceiptEntryRow[]>(
    []
  );
  const [rawRows, setRawRows] = useState<CashReceiptBillRow[]>([]);
  const [activeTab, setActiveTab] = useState<"receipts" | "bills">("receipts");
  const [isLoading, setIsLoading] = useState(true);
  const [isFetchingRange, setIsFetchingRange] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Initial load: customers + today's cash receipts & cash bills
  useEffect(() => {
    const today = getTodayIso();
    let active = true;

    Promise.all([
      serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:cashReceiptReg"
      ),
      fetchCashReceiptsInRange(today, today),
      fetchCashBillsInRange(today, today),
    ])
      .then(([custSnap, receiptRows, billRows]) => {
        if (!active) return;
        setFromDate(today);
        setToDate(today);
        const names = custSnap.docs
          .map((d) => String(d.data().name ?? "").trim())
          .filter(Boolean);
        setCustomerNames(names);
        setRawReceiptRows(receiptRows);
        setRawRows(billRows);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setFromDate(today);
        setToDate(today);
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Cash Receipt Register."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const loadRange = async (nextFrom: string, nextTo: string) => {
    if (nextFrom && nextTo && nextFrom > nextTo) {
      toast.error("From Date cannot be later than To Date.");
      return;
    }

    setIsFetchingRange(true);
    try {
      const [receiptRows, billRows] = await Promise.all([
        fetchCashReceiptsInRange(nextFrom, nextTo),
        fetchCashBillsInRange(nextFrom, nextTo),
      ]);
      setRawReceiptRows(receiptRows);
      setRawRows(billRows);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to fetch records for selected dates."
      );
    } finally {
      setIsFetchingRange(false);
    }
  };

  const handleFromDateChange = (nextFrom: string) => {
    setFromDate(nextFrom);
    if (nextFrom && toDate && nextFrom > toDate) {
      toast.error("From Date cannot be later than To Date.");
      return;
    }
    void loadRange(nextFrom, toDate);
  };

  const handleToDateChange = (nextTo: string) => {
    setToDate(nextTo);
    if (fromDate && nextTo && fromDate > nextTo) {
      toast.error("To Date cannot be earlier than From Date.");
      return;
    }
    void loadRange(fromDate, nextTo);
  };

  const handleShow = () => {
    void loadRange(fromDate, toDate);
  };

  const handleResetFilters = () => {
    const today = getTodayIso();
    setFromDate(today);
    setToDate(today);
    setCustomerFilter("");
    setDeliveryFilter("All");
    setPaymentFilter("All");
    void loadRange(today, today);
    toast.info("Filters reset to today.");
  };

  const handleToggleDelivered = async (row: CashReceiptBillRow) => {
    const nextDelivered = !row.delivered;
    setTogglingId(row.id);
    try {
      await serverUpdateDoc(
        doc(db, "cashBills", row.id),
        { delivered: nextDelivered },
        "cashBills:toggleDelivered"
      );
      setRawRows((prev) =>
        prev.map((r) =>
          r.id === row.id ? { ...r, delivered: nextDelivered } : r
        )
      );
      toast.success(
        `Bill #${row.billNo} marked as ${
          nextDelivered ? "Delivered" : "Not Delivered"
        }.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to update delivery status."
      );
    } finally {
      setTogglingId(null);
    }
  };

  const luggageOptions = useMemo<SelectOption[]>(() => {
    const uniqueMap = new Map<string, string>();
    for (const r of rawReceiptRows) {
      const name = r.ledgerName.trim();
      if (name && !uniqueMap.has(name.toLowerCase())) {
        uniqueMap.set(name.toLowerCase(), name);
      }
    }
    for (const row of rawRows) {
      const name = row.customerName.trim();
      if (name && !uniqueMap.has(name.toLowerCase())) {
        uniqueMap.set(name.toLowerCase(), name);
      }
    }
    for (const name of customerNames) {
      const trimmed = name.trim();
      if (trimmed && !uniqueMap.has(trimmed.toLowerCase())) {
        uniqueMap.set(trimmed.toLowerCase(), trimmed);
      }
    }

    return Array.from(uniqueMap.values())
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({
        value: name,
        label: name,
      }));
  }, [customerNames, rawReceiptRows, rawRows]);

  const displayedReceiptRows = useMemo(() => {
    const targetName = customerFilter.trim().toLowerCase();
    return rawReceiptRows.filter((row) => {
      if (targetName && row.ledgerName.trim().toLowerCase() !== targetName) {
        return false;
      }
      return true;
    });
  }, [customerFilter, rawReceiptRows]);

  const receiptTotalPaidCash = useMemo(
    () =>
      roundTwo(
        displayedReceiptRows.reduce((sum, item) => sum + item.paidCash, 0)
      ),
    [displayedReceiptRows]
  );

  const displayedRows = useMemo(() => {
    const targetName = customerFilter.trim().toLowerCase();
    return rawRows.filter((row) => {
      if (targetName && row.customerName.trim().toLowerCase() !== targetName) {
        return false;
      }
      if (deliveryFilter === "Delivered" && !row.delivered) return false;
      if (deliveryFilter === "Not Delivered" && row.delivered) return false;
      if (paymentFilter !== "All" && row.paymentType !== paymentFilter) {
        return false;
      }
      return true;
    });
  }, [customerFilter, deliveryFilter, paymentFilter, rawRows]);

  const totals = useMemo(() => {
    let finalAmount = 0;
    let paidCash = 0;
    let upiAmount = 0;
    let deliveredCount = 0;
    let pendingDeliveryCount = 0;
    let cashCount = 0;
    let creditCount = 0;

    for (const row of displayedRows) {
      finalAmount += row.finalAmount;
      paidCash += row.paidCash;
      upiAmount += row.upiAmount;
      if (row.delivered) deliveredCount += 1;
      else pendingDeliveryCount += 1;
      if (row.paymentType === "Credit") creditCount += 1;
      else cashCount += 1;
    }

    return {
      finalAmount: roundTwo(finalAmount),
      paidCash: roundTwo(paidCash),
      upiAmount: roundTwo(upiAmount),
      deliveredCount,
      pendingDeliveryCount,
      cashCount,
      creditCount,
    };
  }, [displayedRows]);

  const loadingState = isLoading || isFetchingRange;

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:h-auto print:overflow-visible print:bg-white">
      {/* Top ERP Window Title Bar with From / To Pickers */}
      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 py-1 text-white print:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            CASH RECEIPT REGISTER
          </span>

          <div className="hidden items-center rounded border border-white/25 bg-black/15 p-0.5 text-[11px] sm:inline-flex">
            <button
              type="button"
              onClick={() => setActiveTab("receipts")}
              className={`cursor-pointer rounded-xs px-2 py-0.5 transition-colors ${
                activeTab === "receipts"
                  ? "bg-white font-medium text-[#1e293b]"
                  : "font-normal text-white/90 hover:text-white"
              }`}
            >
              Receipts ({displayedReceiptRows.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("bills")}
              className={`cursor-pointer rounded-xs px-2 py-0.5 transition-colors ${
                activeTab === "bills"
                  ? "bg-white font-medium text-[#1e293b]"
                  : "font-normal text-white/90 hover:text-white"
              }`}
            >
              Cash Bills ({displayedRows.length})
            </button>
          </div>
        </div>

        {/* Center Date Filters inside Orange Bar */}
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <div className="flex items-center gap-1.5">
            <label
              htmlFor="crr-from-date"
              className="font-normal text-white/95"
            >
              From :
            </label>
            <div className="w-36 text-[#171717]">
              <CustomDatePicker
                id="crr-from-date"
                ariaLabel="From Date"
                value={fromDate}
                onChange={handleFromDateChange}
                placeholder="From date"
                compact
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="crr-to-date" className="font-normal text-white/95">
              To :
            </label>
            <div className="w-36 text-[#171717]">
              <CustomDatePicker
                id="crr-to-date"
                ariaLabel="To Date"
                value={toDate}
                onChange={handleToDateChange}
                placeholder="To date"
                compact
              />
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleShow}
            disabled={loadingState}
            className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#f5d0a9] bg-white px-3 text-[11.5px] font-medium text-[#1e293b] shadow-2xs transition-colors hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loadingState ? "Loading..." : "Show"}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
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

      {/* Print-only Header */}
      <div className="hidden border-b border-[#171717] pb-2 print:block">
        <div className="flex items-center justify-between">
          <h1 className="text-[16px] font-medium text-[#171717]">
            SS Halmark —{" "}
            {activeTab === "bills"
              ? "Cash Receipt & Delivery Register"
              : "Cash Receipt Register"}
          </h1>
          <span className="text-[11.5px] text-[#52525b]">
            {formatDateReadable(fromDate)} to {formatDateReadable(toDate)}
          </span>
        </div>
        <div className="mt-1 text-[11px] text-[#52525b]">
          Ledger: {customerFilter || "All"}
          {activeTab === "bills"
            ? ` · Type: ${paymentFilter} · Delivery: ${deliveryFilter}`
            : ""}
        </div>
      </div>

      {/* Centered Single-Viewport ERP Panel */}
      <div
        className={`mx-auto my-2 flex min-h-0 w-full flex-1 flex-col overflow-hidden border border-[#64748b] bg-white shadow-xs print:my-0 print:max-w-none print:overflow-visible print:border-[#d4d4d8] ${
          activeTab === "receipts" ? "max-w-[820px]" : "max-w-[1280px]"
        }`}
      >
        {/* Ledger Name Filter Strip */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#94a3b8] bg-white px-4 py-2 print:hidden">
          <div className="flex min-w-[260px] flex-1 items-center gap-3 sm:max-w-md">
            <label
              htmlFor="crr-luggage-name"
              className="shrink-0 text-[12px] font-medium text-[#171717]"
            >
              Ledger Name
            </label>
            <div className="min-w-0 flex-1">
              <SearchableSelect
                id="crr-luggage-name"
                ariaLabel="Ledger Name"
                value={customerFilter}
                onChange={setCustomerFilter}
                options={luggageOptions}
                placeholder="All Customers / Ledgers"
                searchPlaceholder="Search ledger name..."
                emptyMessage="No matching ledgers"
                allowClear
                compact
                advanceOnEnterSelect={false}
              />
            </div>
          </div>

          {activeTab === "bills" ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex rounded border border-[#cbd5e1] bg-[#f8fafc] p-0.5 text-[11px]">
                {(["All", "Cash", "Credit"] as const).map((pt) => (
                  <button
                    key={pt}
                    type="button"
                    onClick={() => setPaymentFilter(pt)}
                    className={`cursor-pointer rounded-xs px-2 py-0.5 font-medium transition-colors ${
                      paymentFilter === pt
                        ? "bg-white text-[#171717] shadow-2xs"
                        : "text-[#64748b] hover:text-[#171717]"
                    }`}
                  >
                    {pt}
                  </button>
                ))}
              </div>

              <div className="inline-flex rounded border border-[#cbd5e1] bg-[#f8fafc] p-0.5 text-[11px]">
                {(["All", "Delivered", "Not Delivered"] as const).map((df) => (
                  <button
                    key={df}
                    type="button"
                    onClick={() => setDeliveryFilter(df)}
                    className={`cursor-pointer rounded-xs px-2 py-0.5 font-medium transition-colors ${
                      deliveryFilter === df
                        ? "bg-white text-[#171717] shadow-2xs"
                        : "text-[#64748b] hover:text-[#171717]"
                    }`}
                  >
                    {df}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-[11px] text-[#64748b]">
              <span>Entries: {displayedReceiptRows.length}</span>
            </div>
          )}
        </div>

        {/* Gray Grid Workspace */}
        <div className="min-h-0 flex-1 overflow-auto border-b border-[#64748b] bg-[#9ca3af] print:overflow-visible print:bg-white">
          {activeTab === "bills" ? (
            <table className="w-full min-w-[900px] border-collapse bg-white text-left">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
                  <th className="w-12 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                    Sno
                  </th>
                  <th className="w-24 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                    Bill No
                  </th>
                  <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                    Date
                  </th>
                  <th className="min-w-[180px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                    Ledger Name
                  </th>
                  <th className="w-20 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                    Type
                  </th>
                  <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                    Delivery
                  </th>
                  <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                    Wt / Pcs
                  </th>
                  <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                    Net Amt
                  </th>
                  <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                    Paid Cash
                  </th>
                  <th className="w-24 px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                    UPI
                  </th>
                </tr>
              </thead>

              <tbody>
                {loadingState ? (
                  Array.from({ length: 5 }).map((_, idx) => (
                    <tr
                      key={`crr-b-skel-${idx}`}
                      className="border-b border-[#cbd5e1] bg-white"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-1.5 text-[11.5px] text-[#334155]">
                        {idx + 1}
                      </td>
                      {Array.from({ length: 9 }).map((__, colIdx) => (
                        <td
                          key={`crr-b-skel-${idx}-${colIdx}`}
                          className="border-r border-[#cbd5e1] px-2.5 py-1.5 last:border-r-0"
                        >
                          <div className="h-3.5 w-16 rounded bg-[#e2e8f0]" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : displayedRows.length === 0 ? (
                  <tr className="border-b border-[#64748b] bg-white">
                    <td
                      colSpan={10}
                      className="px-4 py-6 text-center text-[12px] text-[#64748b]"
                    >
                      No cash bills found for the selected date range
                      {customerFilter ? ` and "${customerFilter}"` : ""}.
                    </td>
                  </tr>
                ) : (
                  displayedRows.map((row, idx) => (
                    <tr
                      key={row.id}
                      className="border-b border-[#cbd5e1] bg-white transition-colors hover:bg-[#fefce8]"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/30 px-2 py-1.5 text-[11.5px] text-[#334155]">
                        {idx + 1}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] font-medium text-[#171717]">
                        {row.billNo || "—"}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] text-[#334155]">
                        {formatDateReadable(row.billDate)}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                        <div className="text-[12px] font-medium text-[#171717]">
                          {row.customerName || "—"}
                        </div>
                        {(row.cell || row.seal) && (
                          <div className="text-[10.5px] text-[#64748b]">
                            {[row.cell, row.seal ? `SEAL: ${row.seal}` : ""]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        )}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[11.5px]">
                        <span
                          className={`inline-flex rounded border px-1.5 py-0.5 font-medium ${
                            row.paymentType === "Credit"
                              ? "border-[#fde68a] bg-[#fffbeb] text-[#b45309]"
                              : "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                          }`}
                        >
                          {row.paymentType}
                        </span>
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[11.5px]">
                        <button
                          type="button"
                          disabled={togglingId === row.id}
                          onClick={() => void handleToggleDelivered(row)}
                          className={`inline-flex cursor-pointer items-center rounded border px-1.5 py-0.5 font-medium transition-colors disabled:opacity-60 ${
                            row.delivered
                              ? "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857] hover:bg-[#d1fae5]"
                              : "border-[#cbd5e1] bg-[#f8fafc] text-[#475569] hover:bg-[#f1f5f9]"
                          }`}
                        >
                          {row.delivered ? "Delivered" : "Not Delivered"}
                        </button>
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-right text-[11.5px] tabular-nums text-[#334155]">
                        {row.totalWeight.toFixed(3)} g · {row.noOfItems} pcs
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/50 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#1e1b4b]">
                        {row.finalAmount.toFixed(2)}
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/75 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#881337]">
                        {row.paidCash.toFixed(2)}
                      </td>
                      <td className="bg-[#cdfaf8]/70 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#155e75]">
                        {row.upiAmount.toFixed(2)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full min-w-[620px] border-collapse bg-white text-left">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
                  <th className="w-12 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                    Sno
                  </th>
                  <th className="w-24 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                    Entry No
                  </th>
                  <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                    Date
                  </th>
                  <th className="min-w-[240px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                    Ledger Name
                  </th>
                  <th className="w-36 px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                    Paid Cash
                  </th>
                </tr>
              </thead>

              <tbody>
                {loadingState ? (
                  Array.from({ length: 5 }).map((_, idx) => (
                    <tr
                      key={`crr-r-skel-${idx}`}
                      className="border-b border-[#cbd5e1] bg-white"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-1.5 text-[11.5px] text-[#334155]">
                        {idx + 1}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                        <div className="h-3.5 w-14 rounded bg-[#e2e8f0]" />
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                        <div className="h-3.5 w-20 rounded bg-[#e2e8f0]" />
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                        <div className="h-3.5 w-40 rounded bg-[#e2e8f0]" />
                      </td>
                      <td className="bg-[#f5c7cb]/70 px-2.5 py-1.5" />
                    </tr>
                  ))
                ) : displayedReceiptRows.length === 0 ? (
                  <tr className="border-b border-[#64748b] bg-white">
                    <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-2" />
                    <td
                      colSpan={3}
                      className="border-r border-[#cbd5e1] px-3 py-2 text-[12px] text-[#64748b]"
                    >
                      No cash receipts found for the selected date range
                      {customerFilter ? ` and "${customerFilter}"` : ""}.
                    </td>
                    <td className="bg-[#f5c7cb]/70 px-2.5 py-2" />
                  </tr>
                ) : (
                  displayedReceiptRows.map((row, idx) => (
                    <tr
                      key={row.id}
                      className="border-b border-[#cbd5e1] bg-white transition-colors hover:bg-[#fefce8]"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/30 px-2 py-1.5 text-[12px] text-[#334155]">
                        {idx + 1}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] font-medium text-[#171717]">
                        {row.entryNo || "—"}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] text-[#334155]">
                        {formatDateReadable(row.entryDate)}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] font-medium text-[#171717]">
                        {row.ledgerName || "—"}
                      </td>
                      <td className="bg-[#f5c7cb]/80 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#881337]">
                        {row.paidCash.toFixed(2)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Bottom Footer: Cancel + TOTAL */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 bg-white px-5 py-2 print:border-t print:border-[#d4d4d8]">
          <div className="flex items-center gap-2 print:hidden">
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex h-7 min-w-[90px] cursor-pointer items-center justify-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0]"
            >
              Cancel
            </button>
            <Link
              href={
                activeTab === "bills"
                  ? "/transactions/cash-bill"
                  : "/transactions/cash-receipts"
              }
              className="inline-flex h-7 items-center rounded-sm border border-[#18a957]/40 bg-[#ecfdf5] px-3 text-[11.5px] font-medium text-[#047857] hover:bg-[#d1fae5]"
            >
              {activeTab === "bills" ? "+ New Cash Bill" : "+ New Cash Receipt"}
            </Link>
          </div>

          {activeTab === "bills" ? (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-medium uppercase tracking-[0.03em] text-[#b91c1c]">
                &#10132; TOTAL :
              </span>
              <div
                title="Net Bill Amount"
                className="flex h-7 w-28 items-center justify-end rounded-xs border border-[#64748b] bg-[#c7c7f5] px-2 text-[12px] font-medium tabular-nums text-[#1e1b4b]"
              >
                {totals.finalAmount.toFixed(2)}
              </div>
              <div
                title="Paid Cash Total"
                className="flex h-7 w-28 items-center justify-end rounded-xs border border-[#64748b] bg-[#f5c7cb] px-2 text-[12px] font-medium tabular-nums text-[#881337]"
              >
                {totals.paidCash.toFixed(2)}
              </div>
              <div
                title="UPI Total"
                className="flex h-7 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-[#cdfaf8] px-2 text-[12px] font-medium tabular-nums text-[#155e75]"
              >
                {totals.upiAmount.toFixed(2)}
              </div>
            </div>
          ) : (
            <div className="ml-auto flex items-center gap-2">
              <span className="text-[12px] font-medium uppercase tracking-[0.03em] text-[#b91c1c]">
                &#10132; TOTAL :
              </span>
              <div
                title="Total Paid Cash"
                className="flex h-7 w-36 items-center justify-end rounded-xs border border-[#64748b] bg-[#f5c7cb] px-2 text-[12.5px] font-medium tabular-nums text-[#881337]"
              >
                {receiptTotalPaidCash > 0 || displayedReceiptRows.length > 0
                  ? receiptTotalPaidCash.toFixed(2)
                  : ""}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
