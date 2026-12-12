"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  collection,
  orderBy,
  query,
  Timestamp,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverGetDocs } from "@/lib/firestoreServer";
import { PrintIcon, SubMenuIcon } from "@/components/Icons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

interface CashReceiptRow {
  id: string;
  entryNo: string;
  entryDate: string;
  luggageName: string;
  paidCash: number;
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

function mapDocToCashReceiptRow(
  docSnap: QueryDocumentSnapshot<DocumentData>
): CashReceiptRow {
  const d = docSnap.data();
  const luggageName = String(
    d.luggageName ?? d.customerName ?? d.ledgerName ?? d.partyName ?? ""
  ).trim();
  const entryDate = String(d.entryDate ?? d.receiptDate ?? "").trim();
  const entryNo = String(d.entryNo ?? d.receiptNo ?? "").trim();
  const paidCash = roundTwo(Number(d.paidCash ?? d.amount ?? 0));

  return {
    id: docSnap.id,
    entryNo,
    entryDate,
    luggageName,
    paidCash,
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

async function fetchCashReceiptsInRange(
  fromDate: string,
  toDate: string
): Promise<CashReceiptRow[]> {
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

  const snap = await serverGetDocs(q, "cashReceipts:register");
  return snap.docs
    .map(mapDocToCashReceiptRow)
    .sort((a, b) => {
      if (a.entryDate !== b.entryDate) {
        return b.entryDate.localeCompare(a.entryDate);
      }
      return b.createdAtMs - a.createdAtMs;
    });
}

export function CashReceiptRegisterModule() {
  const toast = useToast();

  // Filter selections
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [luggageName, setLuggageName] = useState("");

  // Reference & data
  const [customerNames, setCustomerNames] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<CashReceiptRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetchingRange, setIsFetchingRange] = useState(false);

  // Initial load: customers + today's cash receipts
  useEffect(() => {
    const today = getTodayIso();
    let active = true;

    Promise.all([
      serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:cashReceiptReg"
      ),
      fetchCashReceiptsInRange(today, today),
    ])
      .then(([custSnap, receiptRows]) => {
        if (!active) return;
        setFromDate(today);
        setToDate(today);
        const names = custSnap.docs
          .map((d) => String(d.data().name ?? "").trim())
          .filter(Boolean);
        setCustomerNames(names);
        setRawRows(receiptRows);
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
      const rows = await fetchCashReceiptsInRange(nextFrom, nextTo);
      setRawRows(rows);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to fetch cash receipts for selected dates."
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
    setLuggageName("");
    void loadRange(today, today);
    toast.info("Filters reset to today.");
  };

  const luggageOptions = useMemo<SelectOption[]>(() => {
    const uniqueMap = new Map<string, string>();
    for (const row of rawRows) {
      const name = row.luggageName.trim();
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
  }, [customerNames, rawRows]);

  const displayedRows = useMemo(() => {
    if (!luggageName.trim()) return rawRows;
    const target = luggageName.trim().toLowerCase();
    return rawRows.filter(
      (row) => row.luggageName.trim().toLowerCase() === target
    );
  }, [luggageName, rawRows]);

  const totalPaidCash = useMemo(() => {
    let sum = 0;
    for (const row of displayedRows) {
      sum += row.paidCash;
    }
    return roundTwo(sum);
  }, [displayedRows]);

  const loadingState = isLoading || isFetchingRange;

  return (
    <div className="flex flex-1 flex-col bg-[#fafafa] print:bg-white">
      {/* Secondary Toolbar */}
      <div className="flex h-11 w-full items-center justify-between border-b border-[#e6e8eb] bg-white px-4 print:hidden">
        <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
          <Link
            href="/"
            className="text-[#6b7280] transition-colors hover:text-[#171717]"
          >
            Overview
          </Link>
          <span className="text-[#d4d4d8]">/</span>
          <span className="text-[#6b7280]">CRM</span>
          <span className="text-[#d4d4d8]">/</span>
          <span className="truncate font-medium text-[#171717]">
            Cash Receipt Reg.
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b]">
            Records:{" "}
            <span className="font-medium text-[#171717]">
              {displayedRows.length}
            </span>
          </span>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[11.5px] font-medium text-[#27272a] hover:bg-[#f4f4f5]"
          >
            <PrintIcon className="h-3.5 w-3.5 text-[#52525b]" />
            <span>Print</span>
          </button>
          <Link
            href="/transactions/cash-receipts"
            className="inline-flex h-7 items-center rounded-md bg-[#18a957] px-3 text-[11.5px] font-medium text-white transition-colors hover:bg-[#14904a]"
          >
            + New Cash Receipt
          </Link>
        </div>
      </div>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 sm:p-5 print:p-0">
        {/* Print-only Header */}
        <div className="hidden border-b border-[#171717] pb-2 print:block">
          <div className="flex items-center justify-between">
            <h1 className="text-[16px] font-medium text-[#171717]">
              SS Halmark — Cash Receipt Register
            </h1>
            <span className="text-[11.5px] text-[#52525b]">
              {formatDateReadable(fromDate)} to {formatDateReadable(toDate)}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[#52525b]">
            Luggage Name: {luggageName || "All"}
          </div>
        </div>

        {/* Date Filters & Luggage Selection */}
        <section className="rounded-lg border border-[#e6e8eb] bg-white p-4 print:hidden">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                <SubMenuIcon name="clipboardList" className="h-3.5 w-3.5" />
              </span>
              <h1 className="text-[13.5px] font-medium text-[#171717]">
                Cash Receipt Register
              </h1>
            </div>

            <span className="text-[11.5px] text-[#6b7280]">
              Total Paid Cash:{" "}
              <span className="font-medium text-[#047857]">
                ₹ {totalPaidCash.toFixed(2)}
              </span>
            </span>
          </div>

          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-12">
            {/* 1. Top section – Date filters */}
            <div className="flex flex-col gap-1 lg:col-span-3">
              <label
                htmlFor="crr-from-date"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                From Date
              </label>
              <CustomDatePicker
                id="crr-from-date"
                ariaLabel="From Date"
                value={fromDate}
                onChange={handleFromDateChange}
                placeholder="From date"
              />
            </div>

            <div className="flex flex-col gap-1 lg:col-span-3">
              <label
                htmlFor="crr-to-date"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                To Date
              </label>
              <CustomDatePicker
                id="crr-to-date"
                ariaLabel="To Date"
                value={toDate}
                onChange={handleToDateChange}
                placeholder="To date"
              />
            </div>

            {/* 2. Luggage selection */}
            <div className="flex flex-col gap-1 lg:col-span-4">
              <label
                htmlFor="crr-luggage-name"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                Luggage Name
              </label>
              <SearchableSelect
                id="crr-luggage-name"
                ariaLabel="Luggage Name"
                value={luggageName}
                onChange={setLuggageName}
                options={luggageOptions}
                placeholder="All Luggage"
                searchPlaceholder="Search luggage name..."
                emptyMessage="No matching luggage names"
                allowClear
                advanceOnEnterSelect={false}
              />
            </div>

            <div className="flex items-center gap-2 lg:col-span-2 lg:justify-end">
              <button
                type="button"
                onClick={handleShow}
                disabled={loadingState}
                className="inline-flex h-8.5 w-full cursor-pointer items-center justify-center rounded-md bg-[#18a957] px-4 text-[12px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:cursor-not-allowed disabled:opacity-60 lg:w-auto"
              >
                {loadingState ? "Loading..." : "Show"}
              </button>
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex h-8.5 cursor-pointer items-center justify-center rounded-md border border-[#d4d4d8] bg-white px-3 text-[12px] font-normal text-[#3f3f46] hover:bg-[#f4f4f5]"
              >
                Reset
              </button>
            </div>
          </div>
        </section>

        {/* 3. Data table */}
        <section className="flex flex-1 flex-col overflow-hidden rounded-lg border border-[#e6e8eb] bg-white print:rounded-none print:border-[#d4d4d8]">
          <div className="flex-1 overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                  <th className="w-16 px-3.5 py-2 text-[11.5px] font-medium text-[#8b8d94]">
                    S.No
                  </th>
                  <th className="w-36 border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Entry No
                  </th>
                  <th className="w-36 border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Date
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Luggage Name
                  </th>
                  <th className="w-44 border-l border-[#fce7f3] bg-[#fdf2f8]/80 px-3.5 py-2 text-right text-[12px] font-medium text-[#9d174d]">
                    Paid Cash
                  </th>
                </tr>
              </thead>

              <tbody>
                {loadingState ? (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr
                      key={`crr-skel-${idx}`}
                      className="border-b border-[#f0f1f3] last:border-b-0"
                    >
                      <td className="px-3.5 py-2.5 text-[12px] text-[#a1a1aa]">
                        {idx + 1}
                      </td>
                      {Array.from({ length: 4 }).map((__, colIdx) => (
                        <td
                          key={`crr-skel-${idx}-${colIdx}`}
                          className="border-l border-[#f4f4f6] px-3 py-2.5"
                        >
                          <div className="h-3.5 w-24 rounded bg-[#f4f4f5]" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : displayedRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-12 text-center text-[12.5px] font-normal text-[#8b8d94]"
                    >
                      No cash receipt entries found for the selected date range
                      {luggageName ? ` and "${luggageName}"` : ""}.
                    </td>
                  </tr>
                ) : (
                  displayedRows.map((row, idx) => (
                    <tr
                      key={row.id}
                      className="border-b border-[#f0f1f3] transition-colors last:border-b-0 hover:bg-[#fafafa]"
                    >
                      <td className="px-3.5 py-2.5 text-[12px] text-[#8b8d94]">
                        {idx + 1}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12.5px] font-medium text-[#171717]">
                        {row.entryNo || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                        {formatDateReadable(row.entryDate)}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12.5px] font-medium text-[#171717]">
                        {row.luggageName || "—"}
                      </td>
                      <td className="border-l border-[#fce7f3] bg-[#fdf2f8]/45 px-3.5 py-2.5 text-right text-[12.5px] font-medium text-[#9d174d]">
                        {row.paidCash > 0 ? row.paidCash.toFixed(2) : "0.00"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>

              <tfoot>
                <tr className="border-t border-[#e6e8eb] bg-[#fafafa] font-medium">
                  <td colSpan={3} className="px-3.5 py-2.5 print:hidden">
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-3 text-[12px] font-normal text-[#3f3f46] hover:bg-[#f4f4f5]"
                    >
                      Reset
                    </button>
                  </td>
                  <td
                    colSpan={3}
                    className="hidden px-3.5 py-2.5 print:table-cell"
                  />
                  <td className="px-3 py-2.5 text-right text-[12px] font-medium uppercase tracking-[0.04em] text-[#52525b]">
                    TOTAL :
                  </td>
                  <td className="border-l border-[#fce7f3] bg-[#fdf2f8]/80 px-3.5 py-2.5 text-right text-[12.5px] font-medium text-[#9d174d]">
                    ₹ {totalPaidCash.toFixed(2)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
