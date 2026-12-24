"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  collection,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverGetDocs } from "@/lib/firestoreServer";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { PrintIcon } from "@/components/Icons";
import { SearchableSelect } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

const PAGE_SIZE = 24;

const DEFAULT_GROUPS = [
  "Customer",
  "All Ledgers",
  "Dealer",
  "Retailer",
  "Job Work",
  "Cash Customer",
];

interface CustomerBase {
  id: string;
  groupName: string;
  name: string;
  mobileNo: string;
  mobileNo2: string;
}

interface OutstandingRow {
  id: string;
  groupName: string;
  ledgerName: string;
  mobileNo2: string;
  cashJama: number;
  cashKharchu: number;
  receiptJama: number;
  receiptKharchu: number;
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

async function fetchOutstandingData(asOfDate: string): Promise<{
  customers: CustomerBase[];
  cashDebitsById: Record<string, number>;
  cashCreditsById: Record<string, number>;
  receiptDebitsById: Record<string, number>;
  receiptCreditsById: Record<string, number>;
}> {
  const [custSnap, hbSnap, tcSnap, cbSnap, rcSnap, crSnap, opSnap] =
    await Promise.all([
      serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:outstanding"
      ),
      serverGetDocs(
        asOfDate
          ? query(
              collection(db, "hallmarkingBills"),
              where("billDate", "<=", asOfDate)
            )
          : collection(db, "hallmarkingBills"),
        "hallmarkingBills:outstanding"
      ),
      serverGetDocs(
        asOfDate
          ? query(
              collection(db, "testCertificateBills"),
              where("billDate", "<=", asOfDate)
            )
          : collection(db, "testCertificateBills"),
        "testCertificateBills:outstanding"
      ),
      serverGetDocs(
        asOfDate
          ? query(
              collection(db, "cashBills"),
              where("billDate", "<=", asOfDate)
            )
          : collection(db, "cashBills"),
        "cashBills:outstanding"
      ),
      serverGetDocs(
        asOfDate
          ? query(
              collection(db, "receipts"),
              where("entryDate", "<=", asOfDate)
            )
          : collection(db, "receipts"),
        "receipts:outstanding"
      ),
      serverGetDocs(
        asOfDate
          ? query(
              collection(db, "cashReceipts"),
              where("entryDate", "<=", asOfDate)
            )
          : collection(db, "cashReceipts"),
        "cashReceipts:outstanding"
      ),
      serverGetDocs(
        collection(db, "customerOpenings"),
        "customerOpenings:outstanding"
      ),
    ]);

  const customers: CustomerBase[] = custSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      groupName: String(data.category ?? "Customer").trim() || "Customer",
      name: String(data.name ?? "").trim(),
      mobileNo: String(data.mobileNo ?? "").trim(),
      mobileNo2: String(data.mobileNo2 ?? "").trim(),
    };
  });

  const cashDebitsById: Record<string, number> = {};
  const cashCreditsById: Record<string, number> = {};
  const receiptDebitsById: Record<string, number> = {};
  const receiptCreditsById: Record<string, number> = {};

  const addAmount = (
    bucket: Record<string, number>,
    id: string,
    amount: number
  ) => {
    if (!id || Number.isNaN(amount)) return;
    bucket[id] = (bucket[id] ?? 0) + amount;
  };

  for (const docSnap of hbSnap.docs) {
    const d = docSnap.data();
    if (Boolean(d.cancelled)) continue;
    addAmount(receiptDebitsById, String(d.partyId ?? ""), Number(d.netAmount ?? 0));
  }

  for (const docSnap of tcSnap.docs) {
    const d = docSnap.data();
    if (Boolean(d.cancelled)) continue;
    addAmount(
      receiptDebitsById,
      String(d.partyId ?? ""),
      Number(d.finalAmount ?? 0)
    );
  }

  for (const docSnap of rcSnap.docs) {
    const d = docSnap.data();
    const received = Number(d.paidCash ?? 0) + Number(d.discount ?? 0);
    addAmount(receiptCreditsById, String(d.ledgerId ?? ""), received);
  }

  for (const docSnap of cbSnap.docs) {
    const d = docSnap.data();
    if (Boolean(d.cancelled)) continue;
    const custId = String(d.customerId ?? "");
    const finalAmt = Number(d.finalAmount ?? 0);
    const paidOnBill = Number(d.cashAmount ?? 0) + Number(d.upiAmount ?? 0);
    addAmount(cashDebitsById, custId, finalAmt);
    addAmount(cashCreditsById, custId, paidOnBill);
  }

  for (const docSnap of crSnap.docs) {
    const d = docSnap.data();
    const custId = String(d.customerId ?? d.ledgerId ?? "");
    const received =
      Number(d.paidCash ?? d.amount ?? 0) + Number(d.discount ?? 0);
    addAmount(cashCreditsById, custId, received);
  }

  for (const docSnap of opSnap.docs) {
    const d = docSnap.data();
    const opDate = String(d.openingDate ?? "").trim();
    if (asOfDate && opDate && opDate > asOfDate) continue;
    const custId = String(d.customerId ?? "");
    const amount = Number(d.amount ?? 0);
    const billType = String(d.billType ?? "").trim().toUpperCase();
    if (billType === "CASH BILL") {
      addAmount(cashDebitsById, custId, amount);
    } else {
      addAmount(receiptDebitsById, custId, amount);
    }
  }

  return {
    customers,
    cashDebitsById,
    cashCreditsById,
    receiptDebitsById,
    receiptCreditsById,
  };
}

export function OutstandingCustomerModule() {
  const toast = useToast();

  // Filters
  const [groupName, setGroupName] = useState("Customer");
  const [searchName, setSearchName] = useState("");
  const debouncedSearchName = useDebouncedValue(searchName, 160);
  const [asOfDate, setAsOfDate] = useState("");
  const [showZeroBalances, setShowZeroBalances] = useState(false);

  // Data
  const [customers, setCustomers] = useState<CustomerBase[]>([]);
  const [cashDebitsById, setCashDebitsById] = useState<Record<string, number>>({});
  const [cashCreditsById, setCashCreditsById] = useState<Record<string, number>>({});
  const [receiptDebitsById, setReceiptDebitsById] = useState<Record<string, number>>({});
  const [receiptCreditsById, setReceiptCreditsById] = useState<Record<string, number>>({});
  const [pageIndex, setPageIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetchingDate, setIsFetchingDate] = useState(false);

  useEffect(() => {
    const today = getTodayIso();
    let active = true;

    fetchOutstandingData(today)
      .then((res) => {
        if (!active) return;
        setAsOfDate(today);
        setCustomers(res.customers);
        setCashDebitsById(res.cashDebitsById);
        setCashCreditsById(res.cashCreditsById);
        setReceiptDebitsById(res.receiptDebitsById);
        setReceiptCreditsById(res.receiptCreditsById);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setAsOfDate(today);
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Outstanding Customer balances."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const handleDateChange = (nextDate: string) => {
    setAsOfDate(nextDate);
    setPageIndex(0);
    setIsFetchingDate(true);

    fetchOutstandingData(nextDate)
      .then((res) => {
        setCustomers(res.customers);
        setCashDebitsById(res.cashDebitsById);
        setCashCreditsById(res.cashCreditsById);
        setReceiptDebitsById(res.receiptDebitsById);
        setReceiptCreditsById(res.receiptCreditsById);
      })
      .catch((err: unknown) => {
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to recalculate balances for selected date."
        );
      })
      .finally(() => {
        setIsFetchingDate(false);
      });
  };

  const handleReset = () => {
    const today = getTodayIso();
    setGroupName("Customer");
    setSearchName("");
    setShowZeroBalances(false);
    setPageIndex(0);
    handleDateChange(today);
    toast.info("Filters reset.");
  };

  const groupOptions = useMemo(() => {
    const fromCust = customers.map((c) => c.groupName).filter(Boolean);
    return Array.from(new Set([...DEFAULT_GROUPS, ...fromCust]));
  }, [customers]);

  const allOutstandingRows = useMemo<OutstandingRow[]>(() => {
    const q = debouncedSearchName.trim().toLowerCase();

    const rows: OutstandingRow[] = [];
    for (const cust of customers) {
      if (
        groupName &&
        groupName !== "All Ledgers" &&
        cust.groupName.toLowerCase() !== groupName.toLowerCase()
      ) {
        continue;
      }

      if (q) {
        const matchesName = cust.name.toLowerCase().includes(q);
        const matchesMob2 = cust.mobileNo2.toLowerCase().includes(q);
        const matchesMob1 = cust.mobileNo.toLowerCase().includes(q);
        if (!matchesName && !matchesMob2 && !matchesMob1) {
          continue;
        }
      }

      const cashDebit = cashDebitsById[cust.id] ?? 0;
      const cashCredit = cashCreditsById[cust.id] ?? 0;
      const cashNet = roundTwo(cashDebit - cashCredit);
      const cashJama = cashNet < 0 ? Math.abs(cashNet) : 0;
      const cashKharchu = cashNet > 0 ? cashNet : 0;

      const receiptDebit = receiptDebitsById[cust.id] ?? 0;
      const receiptCredit = receiptCreditsById[cust.id] ?? 0;
      const receiptNet = roundTwo(receiptDebit - receiptCredit);
      const receiptJama = receiptNet < 0 ? Math.abs(receiptNet) : 0;
      const receiptKharchu = receiptNet > 0 ? receiptNet : 0;

      if (
        !showZeroBalances &&
        cashJama === 0 &&
        cashKharchu === 0 &&
        receiptJama === 0 &&
        receiptKharchu === 0
      ) {
        continue;
      }

      rows.push({
        id: cust.id,
        groupName: cust.groupName,
        ledgerName: cust.name,
        mobileNo2: cust.mobileNo2 || cust.mobileNo,
        cashJama,
        cashKharchu,
        receiptJama,
        receiptKharchu,
      });
    }

    return rows;
  }, [
    cashCreditsById,
    cashDebitsById,
    customers,
    debouncedSearchName,
    groupName,
    receiptCreditsById,
    receiptDebitsById,
    showZeroBalances,
  ]);

  const totals = useMemo(() => {
    let cashJama = 0;
    let cashKharchu = 0;
    let receiptJama = 0;
    let receiptKharchu = 0;
    for (const row of allOutstandingRows) {
      cashJama += row.cashJama;
      cashKharchu += row.cashKharchu;
      receiptJama += row.receiptJama;
      receiptKharchu += row.receiptKharchu;
    }
    return {
      cashJama: roundTwo(cashJama),
      cashKharchu: roundTwo(cashKharchu),
      receiptJama: roundTwo(receiptJama),
      receiptKharchu: roundTwo(receiptKharchu),
    };
  }, [allOutstandingRows]);

  const totalItems = allOutstandingRows.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const safePageIndex = Math.min(pageIndex, totalPages - 1);
  const startSerial = safePageIndex * PAGE_SIZE;
  const paginatedRows = allOutstandingRows.slice(
    startSerial,
    startSerial + PAGE_SIZE
  );

  const loadingState = isLoading || isFetchingDate;

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:h-auto print:overflow-visible print:bg-white">
      {/* Top ERP Window Title Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white print:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            OUTSTANDING
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            Customer Receivable &amp; Payable Balances ({totalItems})
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={loadingState}
            onClick={() => handleDateChange(asOfDate || getTodayIso())}
            className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#f5d0a9] bg-white px-3 text-[11.5px] font-medium text-[#1e293b] shadow-2xs transition-colors hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isFetchingDate ? "Loading..." : "Show"}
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
            SS Halmark — Outstanding Customer Report
          </h1>
          <span className="text-[11.5px] text-[#52525b]">
            As of {formatDateReadable(asOfDate)}
          </span>
        </div>
        <div className="mt-1 text-[11px] text-[#52525b]">
          Group: {groupName}
          {searchName.trim() ? ` · Search: "${searchName.trim()}"` : ""}
        </div>
      </div>

      {/* Centered Single-Viewport ERP Panel */}
      <div className="mx-auto my-2 flex min-h-0 w-full max-w-[1220px] flex-1 flex-col overflow-hidden border border-[#64748b] bg-white shadow-xs print:my-0 print:max-w-none print:overflow-visible print:border-[#d4d4d8]">
        {/* Top Filter Row */}
        <div className="flex shrink-0 flex-wrap items-end gap-3 border-b border-[#cbd5e1] bg-white px-4 py-2 print:hidden">
          <div className="flex flex-col gap-1">
            <label
              htmlFor="oc-group"
              className="text-[11.5px] font-medium text-[#1e3a8a]"
            >
              Group Name
            </label>
            <div className="w-44">
              <SearchableSelect
                id="oc-group"
                ariaLabel="Group Name"
                value={groupName}
                onChange={(val) => {
                  setGroupName(val || "All Ledgers");
                  setPageIndex(0);
                }}
                options={groupOptions}
                placeholder="Select Group"
                searchPlaceholder="Search group..."
                compact
                advanceOnEnterSelect={false}
              />
            </div>
          </div>

          <div className="flex min-w-[200px] flex-1 flex-col gap-1 sm:max-w-xs">
            <label
              htmlFor="oc-search"
              className="text-[11.5px] font-medium text-[#1e3a8a]"
            >
              Search Name :
            </label>
            <input
              id="oc-search"
              type="text"
              value={searchName}
              onChange={(e) => {
                setSearchName(e.target.value);
                setPageIndex(0);
              }}
              placeholder="Ledger name or mobile..."
              className="h-7 rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="oc-date"
              className="text-[11.5px] font-medium text-[#991b1b]"
            >
              Date
            </label>
            <div className="w-36">
              <CustomDatePicker
                id="oc-date"
                ariaLabel="As of Date"
                value={asOfDate}
                onChange={handleDateChange}
                placeholder="Select date"
                compact
              />
            </div>
          </div>

          <div className="ml-auto flex items-center gap-3 pb-1">
            <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[#475569]">
              <input
                type="checkbox"
                checked={showZeroBalances}
                onChange={(e) => {
                  setShowZeroBalances(e.target.checked);
                  setPageIndex(0);
                }}
                className="h-3.5 w-3.5 accent-[#18a957]"
              />
              <span>Show zero</span>
            </label>
          </div>
        </div>

        {/* Outstanding List Table inside Fixed Scrollable Container */}
        <div className="min-h-0 flex-1 overflow-auto bg-[#e2e8f0]/40 print:overflow-visible print:bg-white">
          <table className="w-full min-w-[940px] border-collapse bg-white text-left">
            <thead className="sticky top-0 z-10">
              {/* Top Grouped Header Row ("Cash Bills" & "Receipt Bills") */}
              <tr className="bg-white">
                <th
                  colSpan={4}
                  className="border-b border-[#64748b] bg-white px-3 py-1"
                />
                <th
                  colSpan={2}
                  className="border border-[#64748b] bg-[#cdfaf8] px-3 py-1 text-center text-[12px] font-medium text-[#0f172a]"
                >
                  Cash Bills
                </th>
                <th
                  colSpan={2}
                  className="border border-[#64748b] bg-[#dbeafe] px-3 py-1 text-center text-[12px] font-medium text-[#1e3a8a]"
                >
                  Receipt Bills (Hallmarking / TC)
                </th>
              </tr>

              {/* Sky-Blue Column Headers */}
              <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
                <th className="w-12 border-r border-[#94a3b8] px-2 py-1.5 text-center text-[11.5px] font-medium">
                  SNo
                </th>
                <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                  Group Name
                </th>
                <th className="min-w-[200px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                  Ledger Name
                </th>
                <th className="w-32 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                  Mobile No. 2
                </th>
                <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                  JAMA
                </th>
                <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                  KHARCHU
                </th>
                <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                  JAMA
                </th>
                <th className="w-28 px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                  KHARCHU
                </th>
              </tr>
            </thead>

            <tbody>
              {loadingState ? (
                Array.from({ length: 8 }).map((_, idx) => (
                  <tr
                    key={`oc-skel-${idx}`}
                    className="border-b border-[#cbd5e1] bg-white"
                  >
                    <td className="border-r border-[#94a3b8] bg-[#8ed3f4]/55 px-2 py-1.5 text-center text-[11.5px] text-[#334155]">
                      {idx + 1}
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                      <div className="h-3.5 w-20 rounded bg-[#e2e8f0]" />
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                      <div className="h-3.5 w-40 rounded bg-[#e2e8f0]" />
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                      <div className="h-3.5 w-24 rounded bg-[#e2e8f0]" />
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/75 px-2.5 py-1.5" />
                    <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/75 px-2.5 py-1.5" />
                    <td className="border-r border-[#cbd5e1] bg-[#eff6ff]/80 px-2.5 py-1.5" />
                    <td className="bg-[#eff6ff]/80 px-2.5 py-1.5" />
                  </tr>
                ))
              ) : paginatedRows.length === 0 ? (
                <tr className="border-b border-[#cbd5e1] bg-white">
                  <td
                    colSpan={8}
                    className="px-4 py-10 text-center text-[12px] text-[#64748b]"
                  >
                    No outstanding customer balances match your selection.
                  </td>
                </tr>
              ) : (
                paginatedRows.map((row, idx) => (
                  <tr
                    key={row.id}
                    className="border-b border-[#cbd5e1] bg-white transition-colors hover:bg-[#fefce8]"
                  >
                    <td className="border-r border-[#94a3b8] bg-[#8ed3f4]/55 px-2 py-1 text-center text-[11.5px] font-medium tabular-nums text-[#0f172a]">
                      {startSerial + idx + 1}
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-[11.5px] uppercase text-[#334155]">
                      {row.groupName}
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-[12px] font-medium text-[#171717]">
                      {row.ledgerName}
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-[11.5px] tabular-nums text-[#334155]">
                      {row.mobileNo2 || ""}
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/85 px-2.5 py-1 text-right text-[12px] font-medium tabular-nums text-[#047857]">
                      {row.cashJama > 0 ? row.cashJama.toFixed(2) : ""}
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/85 px-2.5 py-1 text-right text-[12px] font-medium tabular-nums text-[#0f172a]">
                      {row.cashKharchu > 0 ? row.cashKharchu.toFixed(2) : ""}
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#eff6ff]/85 px-2.5 py-1 text-right text-[12px] font-medium tabular-nums text-[#047857]">
                      {row.receiptJama > 0 ? row.receiptJama.toFixed(2) : ""}
                    </td>
                    <td className="bg-[#eff6ff]/85 px-2.5 py-1 text-right text-[12px] font-medium tabular-nums text-[#1e3a8a]">
                      {row.receiptKharchu > 0 ? row.receiptKharchu.toFixed(2) : ""}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Bottom Action, Pagination & Total Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#64748b] bg-white px-4 py-2 print:border-t print:border-[#d4d4d8]">
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex h-7 min-w-[82px] cursor-pointer items-center justify-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0]"
            >
              Cancel
            </button>
            <Link
              href="/crm/receipt"
              className="inline-flex h-7 items-center rounded-sm border border-[#18a957]/40 bg-[#ecfdf5] px-2.5 text-[11.5px] font-medium text-[#047857] hover:bg-[#d1fae5]"
            >
              + Collect
            </Link>

            {totalItems > 0 && (
              <div className="ml-1 flex items-center gap-1.5 text-[11.5px] text-[#52525b]">
                <span>
                  {startSerial + 1}–{startSerial + paginatedRows.length} of{" "}
                  {totalItems}
                </span>
                {totalPages > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
                      disabled={safePageIndex === 0 || loadingState}
                      className="inline-flex h-6 cursor-pointer items-center rounded border border-[#cbd5e1] bg-white px-2 text-[11px] font-medium text-[#334155] hover:bg-[#f1f5f9] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      Prev
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPageIndex((p) => Math.min(totalPages - 1, p + 1))
                      }
                      disabled={safePageIndex >= totalPages - 1 || loadingState}
                      className="inline-flex h-6 cursor-pointer items-center rounded border border-[#cbd5e1] bg-white px-2 text-[11px] font-medium text-[#334155] hover:bg-[#f1f5f9] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      Next
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Right Total Summary Boxes for Cash Bills & Receipt Bills */}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <span className="text-[12px] font-medium text-[#b91c1c]">
              &#9658; Total
            </span>
            <div className="flex items-center gap-1">
              <span className="text-[10.5px] font-medium text-[#0f172a]">
                Cash:
              </span>
              <div
                title="Total Cash Bills Jama"
                className="flex h-7 w-26 items-center justify-end rounded-xs border border-[#64748b] bg-[#cdfaf8] px-2 text-[11.5px] font-medium tabular-nums text-[#047857]"
              >
                {totals.cashJama.toFixed(2)}
              </div>
              <div
                title="Total Cash Bills Kharchu"
                className="flex h-7 w-26 items-center justify-end rounded-xs border border-[#64748b] bg-[#cdfaf8] px-2 text-[11.5px] font-medium tabular-nums text-[#0f172a]"
              >
                {totals.cashKharchu.toFixed(2)}
              </div>
            </div>
            <div className="flex items-center gap-1">
              <span className="text-[10.5px] font-medium text-[#1e3a8a]">
                Receipt:
              </span>
              <div
                title="Total Receipt Bills Jama"
                className="flex h-7 w-26 items-center justify-end rounded-xs border border-[#64748b] bg-[#dbeafe] px-2 text-[11.5px] font-medium tabular-nums text-[#047857]"
              >
                {totals.receiptJama.toFixed(2)}
              </div>
              <div
                title="Total Receipt Bills Kharchu"
                className="flex h-7 w-26 items-center justify-end rounded-xs border border-[#64748b] bg-[#dbeafe] px-2 text-[11.5px] font-medium tabular-nums text-[#1e3a8a]"
              >
                {totals.receiptKharchu.toFixed(2)}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
