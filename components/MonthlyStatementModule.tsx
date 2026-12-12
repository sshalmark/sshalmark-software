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
import { PrintIcon, SubMenuIcon } from "@/components/Icons";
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
          <span className="text-[#6b7280]">Views</span>
          <span className="text-[#d4d4d8]">/</span>
          <span className="truncate font-medium text-[#171717]">
            Monthly Statement
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b]">
            Licensees:{" "}
            <span className="font-medium text-[#171717]">
              {statementData.rows.length}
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
        </div>
      </div>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 sm:p-5 print:p-0">
        {/* Print-only Header */}
        <div className="hidden border-b border-[#171717] pb-2 print:block">
          <div className="flex items-center justify-between">
            <h1 className="text-[16px] font-medium text-[#171717]">
              SS Halmark — Monthly Statement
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

        {/* Date Filter Bar matching screenshot */}
        <section className="rounded-lg border border-[#e6e8eb] bg-white p-4 print:hidden">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                <SubMenuIcon name="barChart" className="h-4 w-4" />
              </span>
              <div>
                <h1 className="text-[13.5px] font-medium text-[#171717]">
                  Monthly Statement
                </h1>
                <p className="text-[11px] text-[#6b7280]">
                  Licensee-wise hallmarking summary
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="ms-from"
                  className="text-[12px] font-medium text-[#52525b]"
                >
                  From :
                </label>
                <div className="w-40">
                  <CustomDatePicker
                    id="ms-from"
                    ariaLabel="From Date"
                    value={fromDate}
                    onChange={handleFromDateChange}
                    placeholder="From date"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                <label
                  htmlFor="ms-to"
                  className="text-[12px] font-medium text-[#52525b]"
                >
                  To :
                </label>
                <div className="w-40">
                  <CustomDatePicker
                    id="ms-to"
                    ariaLabel="To Date"
                    value={toDate}
                    onChange={handleToDateChange}
                    placeholder="To date"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={handleShow}
                disabled={loadingState}
                className="inline-flex h-8.5 cursor-pointer items-center rounded-md bg-[#18a957] px-4 text-[12px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loadingState ? "Loading..." : "Show"}
              </button>
            </div>
          </div>
        </section>

        {/* Table + Side Approx Gold Wt Panel matching screenshot */}
        <section className="flex flex-1 flex-col gap-4 lg:flex-row print:block">
          {/* Main Licensee Statement Table */}
          <div className="flex flex-1 flex-col overflow-hidden rounded-lg border border-[#e6e8eb] bg-white print:rounded-none print:border-[#d4d4d8]">
            <div className="flex-1 overflow-x-auto">
              <table className="w-full min-w-[700px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                    <th className="w-16 px-3.5 py-2 text-[11.5px] font-medium text-[#8b8d94]">
                      SNo
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3.5 py-2 text-[12px] font-medium text-[#27272a]">
                      Name of the Licensee
                    </th>
                    <th className="w-32 border-l border-[#f0f1f3] px-3.5 py-2 text-right text-[12px] font-medium text-[#27272a]">
                      Received Pcs
                    </th>
                    <th className="w-32 border-l border-[#d1fae5] bg-[#ecfdf5]/75 px-3.5 py-2 text-right text-[12px] font-medium text-[#047857]">
                      Hallmarked
                    </th>
                    <th className="w-32 border-l border-[#fce7f3] bg-[#fdf2f8]/75 px-3.5 py-2 text-right text-[12px] font-medium text-[#9d174d]">
                      Rejected Pcs
                    </th>
                    <th className="w-36 border-l border-[#cffafe] bg-[#ecfeff]/75 px-3.5 py-2 text-right text-[12px] font-medium text-[#155e75]">
                      Amount
                    </th>
                  </tr>
                </thead>

                <tbody>
                  {loadingState ? (
                    Array.from({ length: 6 }).map((_, idx) => (
                      <tr
                        key={`ms-skel-${idx}`}
                        className="border-b border-[#f0f1f3] last:border-b-0"
                      >
                        <td className="px-3.5 py-2.5 text-[12px] text-[#a1a1aa]">
                          {idx + 1}
                        </td>
                        {Array.from({ length: 5 }).map((__, colIdx) => (
                          <td
                            key={`ms-skel-${idx}-${colIdx}`}
                            className="border-l border-[#f4f4f6] px-3.5 py-2.5"
                          >
                            <div className="h-3.5 w-24 rounded bg-[#f4f4f5]" />
                          </td>
                        ))}
                      </tr>
                    ))
                  ) : statementData.rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-12 text-center text-[12.5px] font-normal text-[#8b8d94]"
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
                        className="border-b border-[#f0f1f3] transition-colors last:border-b-0 hover:bg-[#fafafa]"
                      >
                        <td className="px-3.5 py-2.5 text-[12px] text-[#8b8d94]">
                          {idx + 1}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3.5 py-2.5 text-[12.5px] font-medium text-[#171717]">
                          <div>{row.licenseeName}</div>
                          {row.bisLicensee ? (
                            <div className="text-[11px] font-normal text-[#6b7280]">
                              BIS: {row.bisLicensee}
                            </div>
                          ) : null}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3.5 py-2.5 text-right text-[12.5px] font-medium text-[#27272a]">
                          {row.receivedPcs}
                        </td>
                        <td className="border-l border-[#d1fae5] bg-[#ecfdf5]/35 px-3.5 py-2.5 text-right text-[12.5px] font-medium text-[#047857]">
                          {row.hallmarkedPcs}
                        </td>
                        <td className="border-l border-[#fce7f3] bg-[#fdf2f8]/35 px-3.5 py-2.5 text-right text-[12.5px] font-medium text-[#9d174d]">
                          {row.rejectedPcs}
                        </td>
                        <td className="border-l border-[#cffafe] bg-[#ecfeff]/35 px-3.5 py-2.5 text-right text-[12.5px] font-medium text-[#155e75]">
                          {row.amount.toFixed(2)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>

                <tfoot>
                  <tr className="border-t border-[#e6e8eb] bg-[#fafafa] font-medium">
                    <td className="px-3.5 py-2.5 print:hidden">
                      <button
                        type="button"
                        onClick={handleReset}
                        className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-3 text-[12px] font-normal text-[#3f3f46] hover:bg-[#f4f4f5]"
                      >
                        Cancel
                      </button>
                    </td>
                    <td className="hidden px-3.5 py-2.5 print:table-cell" />
                    <td className="px-3.5 py-2.5 text-right text-[12px] font-medium text-[#991b1b]">
                      ▶ Totals
                    </td>
                    <td className="border-l border-[#e6e8eb] bg-white px-3.5 py-2.5 text-right text-[12.5px] font-medium text-[#171717]">
                      {statementData.totals.receivedPcs}
                    </td>
                    <td className="border-l border-[#d1fae5] bg-[#ecfdf5]/80 px-3.5 py-2.5 text-right text-[12.5px] font-medium text-[#047857]">
                      {statementData.totals.hallmarkedPcs}
                    </td>
                    <td className="border-l border-[#fce7f3] bg-[#fdf2f8]/80 px-3.5 py-2.5 text-right text-[12.5px] font-medium text-[#9d174d]">
                      {statementData.totals.rejectedPcs}
                    </td>
                    <td className="border-l border-[#cffafe] bg-[#ecfeff]/80 px-3.5 py-2.5 text-right text-[12.5px] font-medium text-[#155e75]">
                      ₹ {statementData.totals.amount.toFixed(2)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Right Summary Card: Approx Gold Wt matching screenshot */}
          <aside className="flex w-full shrink-0 flex-col justify-end lg:w-56 print:mt-3 print:w-full">
            <div className="rounded-lg border border-[#e6e8eb] bg-white p-4 print:border-[#d4d4d8]">
              <p className="text-[12px] font-medium text-[#991b1b]">
                Approx Gold Wt
              </p>
              <div className="mt-2 rounded-md border border-[#fde68a] bg-[#fffbeb] px-3 py-2 text-right text-[14px] font-medium text-[#92400e]">
                {statementData.totals.approxGoldWt.toFixed(3)} g
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-[#f0f1f3] pt-2.5 text-[11px] text-[#6b7280]">
                <span>Total Bills</span>
                <span className="font-medium text-[#171717]">
                  {bills.length}
                </span>
              </div>
            </div>
          </aside>
        </section>
      </main>
    </div>
  );
}
