"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  collection,
  orderBy,
  query,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverGetDocs } from "@/lib/firestoreServer";
import { PrintIcon } from "@/components/Icons";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

interface BillRawItem {
  recWeight?: unknown;
  recPieces?: unknown;
  rejectedPcs?: unknown;
}

interface RawHallmarkingBill {
  id: string;
  billDate: string;
  partyId: string;
  partyName: string;
  bisLicensee: string;
  recPieces: number;
  rejectedPcs: number;
  recWeight: number;
  amount: number;
}

interface MonthlyStatementRow {
  key: string;
  licenseeName: string;
  bisLicensee: string;
  receivedPcs: number;
  hallmarkedPcs: number;
  rejectedPcs: number;
  amount: number;
  approxGoldWt: number;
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

function getMonthStartIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}-01`;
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

function mapDocToBill(
  docSnap: QueryDocumentSnapshot<DocumentData>
): RawHallmarkingBill {
  const d = docSnap.data();
  const items = Array.isArray(d.items) ? (d.items as BillRawItem[]) : [];

  const itemRecPcs = items.reduce(
    (sum, item) => sum + Number(item.recPieces ?? 0),
    0
  );
  const itemRejPcs = items.reduce(
    (sum, item) => sum + Number(item.rejectedPcs ?? 0),
    0
  );
  const itemRecWt = items.reduce(
    (sum, item) => sum + Number(item.recWeight ?? 0),
    0
  );

  const recPieces = Number(d.totalRecPieces ?? itemRecPcs ?? 0);
  const rejectedPcs = Number(d.totalRejectedPcs ?? itemRejPcs ?? 0);
  const recWeight = roundThree(Number(d.totalRecWeight ?? itemRecWt ?? 0));
  const amount = roundTwo(Number(d.netAmount ?? d.amountBeforeTax ?? 0));

  return {
    id: docSnap.id,
    billDate: String(d.billDate ?? "").trim(),
    partyId: String(d.partyId ?? "").trim(),
    partyName: String(d.partyName ?? "Unnamed Licensee").trim(),
    bisLicensee: String(d.bisLicensee ?? "").trim(),
    recPieces,
    rejectedPcs,
    recWeight,
    amount,
  };
}

async function fetchHallmarkingBillsInRange(
  fromDate: string,
  toDate: string
): Promise<RawHallmarkingBill[]> {
  const colRef = collection(db, "hallmarkingBills");
  const q =
    fromDate && toDate
      ? query(
          colRef,
          where("billDate", ">=", fromDate),
          where("billDate", "<=", toDate),
          orderBy("billDate", "asc")
        )
      : fromDate
        ? query(
            colRef,
            where("billDate", ">=", fromDate),
            orderBy("billDate", "asc")
          )
        : toDate
          ? query(
              colRef,
              where("billDate", "<=", toDate),
              orderBy("billDate", "asc")
            )
          : query(colRef, orderBy("billDate", "asc"));

  const snap = await serverGetDocs(q, "hallmarkingBills:monthlyStatement");
  return snap.docs.map(mapDocToBill);
}

export function MonthlyStatementModule() {
  const toast = useToast();

  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [bills, setBills] = useState<RawHallmarkingBill[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetching, setIsFetching] = useState(false);

  // Initial load: current month start to today
  useEffect(() => {
    const start = getMonthStartIso();
    const today = getTodayIso();
    let active = true;

    fetchHallmarkingBillsInRange(start, today)
      .then((rows) => {
        if (!active) return;
        setFromDate(start);
        setToDate(today);
        setBills(rows);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setFromDate(start);
        setToDate(today);
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Monthly Statement."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const loadRange = async (nextFrom: string, nextTo: string) => {
    if (nextFrom && nextTo && nextFrom > nextTo) {
      toast.error("From date cannot be later than To date.");
      return;
    }

    setIsFetching(true);
    try {
      const rows = await fetchHallmarkingBillsInRange(nextFrom, nextTo);
      setBills(rows);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to fetch Monthly Statement."
      );
    } finally {
      setIsFetching(false);
    }
  };

  const handleFromDateChange = (nextFrom: string) => {
    setFromDate(nextFrom);
    if (nextFrom && toDate && nextFrom > toDate) {
      toast.error("From date cannot be later than To date.");
      return;
    }
    void loadRange(nextFrom, toDate);
  };

  const handleToDateChange = (nextTo: string) => {
    setToDate(nextTo);
    if (fromDate && nextTo && fromDate > nextTo) {
      toast.error("To date cannot be earlier than From date.");
      return;
    }
    void loadRange(fromDate, nextTo);
  };

  const handleShow = () => {
    void loadRange(fromDate, toDate);
  };

  const handleReset = () => {
    const start = getMonthStartIso();
    const today = getTodayIso();
    setFromDate(start);
    setToDate(today);
    void loadRange(start, today);
    toast.info("Date filters reset to current month.");
  };

  // Aggregate licensee-wise totals
  const statementData = useMemo(() => {
    const grouped = new Map<string, MonthlyStatementRow>();

    for (const bill of bills) {
      const key =
        bill.partyId ||
        bill.partyName.toLowerCase() ||
        bill.id;
      const existing = grouped.get(key);
      const billHallmarked = Math.max(0, bill.recPieces - bill.rejectedPcs);

      if (existing) {
        existing.receivedPcs += bill.recPieces;
        existing.rejectedPcs += bill.rejectedPcs;
        existing.hallmarkedPcs += billHallmarked;
        existing.amount = roundTwo(existing.amount + bill.amount);
        existing.approxGoldWt = roundThree(
          existing.approxGoldWt + bill.recWeight
        );
        if (!existing.bisLicensee && bill.bisLicensee) {
          existing.bisLicensee = bill.bisLicensee;
        }
      } else {
        grouped.set(key, {
          key,
          licenseeName: bill.partyName || "Unnamed Licensee",
          bisLicensee: bill.bisLicensee,
          receivedPcs: bill.recPieces,
          hallmarkedPcs: billHallmarked,
          rejectedPcs: bill.rejectedPcs,
          amount: bill.amount,
          approxGoldWt: bill.recWeight,
        });
      }
    }

    const rows = Array.from(grouped.values()).sort((a, b) =>
      a.licenseeName.localeCompare(b.licenseeName)
    );

    let totalReceived = 0;
    let totalHallmarked = 0;
    let totalRejected = 0;
    let totalAmount = 0;
    let totalApproxGoldWt = 0;

    for (const row of rows) {
      totalReceived += row.receivedPcs;
      totalHallmarked += row.hallmarkedPcs;
      totalRejected += row.rejectedPcs;
      totalAmount += row.amount;
      totalApproxGoldWt += row.approxGoldWt;
    }

    return {
      rows,
      totals: {
        receivedPcs: totalReceived,
        hallmarkedPcs: totalHallmarked,
        rejectedPcs: totalRejected,
        amount: roundTwo(totalAmount),
        approxGoldWt: roundThree(totalApproxGoldWt),
      },
    };
  }, [bills]);

  const loadingState = isLoading || isFetching;

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:h-auto print:overflow-visible print:bg-white">
      {/* Top ERP Window Title Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white print:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[13px] font-medium tracking-[0.02em]">
            Billing Statement
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            Licensees: {statementData.rows.length} · Bills: {bills.length}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleShow}
            disabled={loadingState}
            className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#f5d0a9] bg-white px-3 text-[11.5px] font-medium text-[#1e293b] shadow-2xs transition-colors hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isFetching ? "Loading..." : "Show"}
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
            SS Halmark — Billing Statement
          </h1>
          <span className="text-[11.5px] text-[#52525b]">
            {formatDateReadable(fromDate)} to {formatDateReadable(toDate)}
          </span>
        </div>
        <div className="mt-1 text-[11px] text-[#52525b]">
          Approx Gold Wt: {statementData.totals.approxGoldWt.toFixed(3)} g ·
          Total Bills: {bills.length}
        </div>
      </div>

      {/* Date Range Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-5 gap-y-2 border-b border-[#94a3b8] bg-[#f4f4f6] px-4 py-2 text-[12px] print:hidden">
        <div className="flex items-center gap-2">
          <label
            htmlFor="ms-from"
            className="font-medium text-[#1e3a8a]"
          >
            From :
          </label>
          <div className="w-36">
            <CustomDatePicker
              id="ms-from"
              ariaLabel="From Date"
              value={fromDate}
              onChange={handleFromDateChange}
              placeholder="From date"
              compact
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <label
            htmlFor="ms-to"
            className="font-medium text-[#1e3a8a]"
          >
            To :
          </label>
          <div className="w-36">
            <CustomDatePicker
              id="ms-to"
              ariaLabel="To Date"
              value={toDate}
              onChange={handleToDateChange}
              placeholder="To date"
              compact
            />
          </div>
        </div>
      </div>

      {/* Main Content Area: Centered Gray Grid + Bottom-Right Approx Gold Wt */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 border-b border-[#94a3b8] bg-white px-4 lg:flex-row lg:items-stretch lg:justify-center print:block print:border-0 print:px-0">
        {/* Centered Grid Container */}
        <div className="flex min-h-0 w-full max-w-[900px] flex-1 flex-col overflow-hidden border-x border-[#94a3b8] bg-[#9ca3af] print:max-w-none print:overflow-visible print:border-[#d4d4d8] print:bg-white">
          <div className="min-h-0 flex-1 overflow-auto print:overflow-visible">
            <table className="w-full min-w-[660px] border-collapse bg-white text-left">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
                  <th className="w-14 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                    SNo
                  </th>
                  <th className="min-w-[230px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                    Name of the Licensee
                  </th>
                  <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                    Received Pcs
                  </th>
                  <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                    Hallmarked
                  </th>
                  <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                    Rejected Pcs
                  </th>
                  <th className="w-32 px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                    Amount
                  </th>
                </tr>
              </thead>

              <tbody>
                {loadingState ? (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr
                      key={`ms-skel-${idx}`}
                      className="border-b border-[#cbd5e1] bg-white"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2.5 py-1.5 text-[11.5px] text-[#334155]">
                        {idx + 1}
                      </td>
                      {Array.from({ length: 5 }).map((__, colIdx) => (
                        <td
                          key={`ms-skel-${idx}-${colIdx}`}
                          className="border-r border-[#cbd5e1] px-2.5 py-1.5 last:border-r-0"
                        >
                          <div className="h-3.5 w-20 rounded bg-[#e2e8f0]" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : statementData.rows.length === 0 ? (
                  <tr className="border-b border-[#64748b] bg-white">
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-[12px] text-[#64748b]"
                    >
                      No hallmarking bill entries found between{" "}
                      {formatDateReadable(fromDate)} and{" "}
                      {formatDateReadable(toDate)}.
                    </td>
                  </tr>
                ) : (
                  statementData.rows.map((row, idx) => (
                    <tr
                      key={row.key}
                      className="border-b border-[#cbd5e1] bg-white transition-colors hover:bg-[#fefce8]"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/30 px-2.5 py-1.5 text-[11.5px] text-[#334155]">
                        {idx + 1}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] font-medium text-[#171717]">
                        <div>{row.licenseeName}</div>
                        {row.bisLicensee && (
                          <div className="text-[10.5px] font-normal text-[#64748b]">
                            BIS: {row.bisLicensee}
                          </div>
                        )}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#171717]">
                        {row.receivedPcs}
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#ecfdf5]/60 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#047857]">
                        {row.hallmarkedPcs}
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/45 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#9d174d]">
                        {row.rejectedPcs}
                      </td>
                      <td className="bg-[#cdfaf8]/70 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#155e75]">
                        {row.amount.toFixed(2)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Side Approx Gold Wt Box (aligned cleanly at bottom-right matching screenshot) */}
        <aside className="flex shrink-0 flex-col justify-end py-2 lg:w-36 print:mt-3 print:w-full">
          <div className="flex flex-col gap-1">
            <span className="text-[11.5px] font-medium text-[#b91c1c]">
              Approx Gold Wt
            </span>
            <div className="flex h-7 w-32 items-center justify-end rounded-xs border border-[#64748b] bg-white px-2 text-[12px] font-medium tabular-nums text-[#171717]">
              {statementData.totals.approxGoldWt > 0 ||
              statementData.rows.length > 0
                ? `${statementData.totals.approxGoldWt.toFixed(3)} g`
                : ""}
            </div>
          </div>
        </aside>
      </div>

      {/* Bottom Action & Totals Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-center bg-[#f4f4f6] px-4 py-2 print:border-t print:border-[#d4d4d8] print:bg-white">
        <div className="flex w-full max-w-[900px] flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex h-7 min-w-[90px] cursor-pointer items-center justify-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0] print:hidden"
          >
            Cancel
          </button>

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <span className="mr-1.5 text-[12px] font-medium text-[#b91c1c]">
              &#9658; Totals
            </span>
            <div
              title="Total Received Pcs"
              className="flex h-7 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-2 text-[12px] font-medium tabular-nums text-[#171717]"
            >
              {statementData.rows.length > 0
                ? statementData.totals.receivedPcs
                : ""}
            </div>
            <div
              title="Total Hallmarked Pcs"
              className="flex h-7 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-2 text-[12px] font-medium tabular-nums text-[#047857]"
            >
              {statementData.rows.length > 0
                ? statementData.totals.hallmarkedPcs
                : ""}
            </div>
            <div
              title="Total Rejected Pcs"
              className="flex h-7 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-2 text-[12px] font-medium tabular-nums text-[#9d174d]"
            >
              {statementData.rows.length > 0
                ? statementData.totals.rejectedPcs
                : ""}
            </div>
            <div
              title="Total Amount"
              className="flex h-7 w-28 items-center justify-end rounded-xs border border-[#64748b] bg-[#ecfeff] px-2 text-[12px] font-medium tabular-nums text-[#155e75]"
            >
              {statementData.rows.length > 0
                ? statementData.totals.amount.toFixed(2)
                : ""}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
