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
import { PrintIcon } from "@/components/Icons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

interface JournalRegisterRow {
  id: string;
  entryNo: string;
  entryDate: string;
  groupName: string;
  ledgerName: string;
  ppJama: number;
  ppKarchu: number;
  cashJama: number;
  cashKharchu: number;
  description: string;
  paidType: "Cash" | "PhonePe";
  createdAtMs: number;
}

const DEFAULT_GROUPS = [
  "All Ledgers",
  "Expenses",
  "Customer",
  "Dealer",
  "Retailer",
  "Job Work",
];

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
  })
    .format(new Date(parts[0], parts[1] - 1, parts[2]))
    .replaceAll(" ", "-");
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

function mapDocToJournalRow(
  docSnap: QueryDocumentSnapshot<DocumentData>,
  customerGroupMap: Map<string, string>
): JournalRegisterRow {
  const d = docSnap.data();
  const modeRaw = String(d.paymentMode ?? "Cash").trim().toLowerCase();
  const isPhonePe = modeRaw === "phonepe" || modeRaw === "upi";
  const paidType: "Cash" | "PhonePe" = isPhonePe ? "PhonePe" : "Cash";

  const debitRaw = roundTwo(
    typeof d.debitAmount === "number"
      ? d.debitAmount
      : Number(d.debitAmount ?? (d.entryType === "credit" ? 0 : d.amount ?? 0))
  );
  const creditRaw = roundTwo(
    typeof d.creditAmount === "number"
      ? d.creditAmount
      : Number(d.creditAmount ?? (d.entryType === "credit" ? d.amount ?? 0 : 0))
  );

  const ledgerName = String(
    d.ledgerName ?? d.expenseName ?? d.particulars ?? ""
  ).trim();
  const resolvedGroup =
    customerGroupMap.get(ledgerName.toLowerCase()) || "Expenses";

  return {
    id: docSnap.id,
    entryNo: String(d.voucherNo ?? d.entryNo ?? "").trim(),
    entryDate: String(d.expenseDate ?? d.entryDate ?? "").trim(),
    groupName: resolvedGroup,
    ledgerName,
    ppJama: isPhonePe ? creditRaw : 0,
    ppKarchu: isPhonePe ? debitRaw : 0,
    cashJama: isPhonePe ? 0 : creditRaw,
    cashKharchu: isPhonePe ? 0 : debitRaw,
    description: String(d.narration ?? d.description ?? "").trim(),
    paidType,
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

async function fetchExpensesInRange(
  fromDate: string,
  toDate: string,
  customerGroupMap: Map<string, string>
): Promise<JournalRegisterRow[]> {
  const colRef = collection(db, "expenses");
  const q =
    fromDate && toDate
      ? query(
          colRef,
          where("expenseDate", ">=", fromDate),
          where("expenseDate", "<=", toDate),
          orderBy("expenseDate", "desc")
        )
      : fromDate
        ? query(
            colRef,
            where("expenseDate", ">=", fromDate),
            orderBy("expenseDate", "desc")
          )
        : toDate
          ? query(
              colRef,
              where("expenseDate", "<=", toDate),
              orderBy("expenseDate", "desc")
            )
          : query(colRef, orderBy("expenseDate", "desc"));

  const snap = await serverGetDocs(q, "expenses:register");
  return snap.docs
    .map((docSnap) => mapDocToJournalRow(docSnap, customerGroupMap))
    .sort((a, b) => {
      if (a.entryDate !== b.entryDate) {
        return b.entryDate.localeCompare(a.entryDate);
      }
      return b.createdAtMs - a.createdAtMs;
    });
}

export function ExpensesRegisterModule() {
  const toast = useToast();

  // Filter selections
  const [groupName, setGroupName] = useState("All Ledgers");
  const [ledgerFilter, setLedgerFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [estimatePrintMode, setEstimatePrintMode] = useState(false);

  // Reference & data
  const [customerGroupMap, setCustomerGroupMap] = useState<Map<string, string>>(
    () => new Map()
  );
  const [allLedgerNames, setAllLedgerNames] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<JournalRegisterRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetchingRange, setIsFetchingRange] = useState(false);

  // Initial load: customers + today's expenses
  useEffect(() => {
    const today = getTodayIso();
    let active = true;

    serverGetDocs(
      query(collection(db, "customers"), orderBy("name", "asc")),
      "customers:expensesReg"
    )
      .then(async (custSnap) => {
        if (!active) return;

        const grpMap = new Map<string, string>();
        const custNames: string[] = [];
        for (const d of custSnap.docs) {
          const data = d.data();
          const cName = String(data.name ?? "").trim();
          const cat = String(data.category ?? "Customer").trim() || "Customer";
          if (cName) {
            grpMap.set(cName.toLowerCase(), cat);
            custNames.push(cName);
          }
        }

        const rows = await fetchExpensesInRange(today, today, grpMap);
        if (!active) return;

        setFromDate(today);
        setToDate(today);
        setCustomerGroupMap(grpMap);
        setAllLedgerNames(custNames);
        setRawRows(rows);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setFromDate(today);
        setToDate(today);
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Journal Entry Register."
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
      const rows = await fetchExpensesInRange(
        nextFrom,
        nextTo,
        customerGroupMap
      );
      setRawRows(rows);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to fetch journal entries for selected dates."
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

  const handleResetFilters = () => {
    const today = getTodayIso();
    setGroupName("All Ledgers");
    setLedgerFilter("");
    setFromDate(today);
    setToDate(today);
    setEstimatePrintMode(false);
    void loadRange(today, today);
    toast.info("Filters reset to today.");
  };

  const handlePrint = (compactMode: boolean) => {
    setEstimatePrintMode(compactMode);
    setTimeout(() => {
      window.print();
    }, 30);
  };

  const groupOptions = useMemo<SelectOption[]>(() => {
    const set = new Set<string>(DEFAULT_GROUPS);
    for (const grp of customerGroupMap.values()) {
      if (grp) set.add(grp);
    }
    for (const r of rawRows) {
      if (r.groupName) set.add(r.groupName);
    }
    return Array.from(set).map((g) => ({ value: g, label: g }));
  }, [customerGroupMap, rawRows]);

  const ledgerOptions = useMemo<SelectOption[]>(() => {
    const unique = new Map<string, string>();
    for (const r of rawRows) {
      if (
        groupName &&
        groupName !== "All Ledgers" &&
        r.groupName.toLowerCase() !== groupName.toLowerCase()
      ) {
        continue;
      }
      if (r.ledgerName && !unique.has(r.ledgerName.toLowerCase())) {
        unique.set(r.ledgerName.toLowerCase(), r.ledgerName);
      }
    }
    for (const name of allLedgerNames) {
      const grp = customerGroupMap.get(name.toLowerCase()) ?? "Customer";
      if (
        groupName &&
        groupName !== "All Ledgers" &&
        grp.toLowerCase() !== groupName.toLowerCase()
      ) {
        continue;
      }
      if (name && !unique.has(name.toLowerCase())) {
        unique.set(name.toLowerCase(), name);
      }
    }
    return Array.from(unique.values())
      .sort((a, b) => a.localeCompare(b))
      .map((n) => ({ value: n, label: n }));
  }, [allLedgerNames, customerGroupMap, groupName, rawRows]);

  const displayedRows = useMemo(() => {
    const targetLedger = ledgerFilter.trim().toLowerCase();
    return rawRows.filter((row) => {
      if (
        groupName &&
        groupName !== "All Ledgers" &&
        row.groupName.toLowerCase() !== groupName.toLowerCase()
      ) {
        return false;
      }
      if (targetLedger && row.ledgerName.toLowerCase() !== targetLedger) {
        return false;
      }
      return true;
    });
  }, [groupName, ledgerFilter, rawRows]);

  const totals = useMemo(() => {
    let ppJama = 0;
    let ppKarchu = 0;
    let cashJama = 0;
    let cashKharchu = 0;

    for (const r of displayedRows) {
      ppJama += r.ppJama;
      ppKarchu += r.ppKarchu;
      cashJama += r.cashJama;
      cashKharchu += r.cashKharchu;
    }

    return {
      ppJama: roundTwo(ppJama),
      ppKarchu: roundTwo(ppKarchu),
      cashJama: roundTwo(cashJama),
      cashKharchu: roundTwo(cashKharchu),
    };
  }, [displayedRows]);

  const loadingState = isLoading || isFetchingRange;

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:h-auto print:overflow-visible print:bg-white">
      {/* Top ERP Window Title Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white print:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            JOURNAL ENTRY REGISTER
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            Vouchers: {displayedRows.length}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void loadRange(fromDate, toDate)}
            disabled={loadingState}
            className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#f5d0a9] bg-white px-3 text-[11.5px] font-medium text-[#1e293b] shadow-2xs transition-colors hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isFetchingRange ? "Loading..." : "Show"}
          </button>
          <button
            type="button"
            onClick={() => handlePrint(false)}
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
            {estimatePrintMode
              ? "Journal Entry Estimate Summary"
              : "Journal Entry Register"}
          </h1>
          <span className="text-[11.5px] text-[#52525b]">
            {formatDateReadable(fromDate)} to {formatDateReadable(toDate)}
          </span>
        </div>
        <div className="mt-1 text-[11px] text-[#52525b]">
          Group: {groupName} · Ledger: {ledgerFilter || "All"}
        </div>
      </div>

      {/* Single-Row Filter Strip */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-[#cbd5e1] bg-[#f4f4f6] px-4 py-1.5 text-[12px] print:hidden">
        <div className="flex items-center gap-2">
          <label
            htmlFor="jer-group"
            className="shrink-0 font-medium text-[#171717]"
          >
            Group Name
          </label>
          <div className="w-40">
            <SearchableSelect
              id="jer-group"
              ariaLabel="Group Name"
              value={groupName}
              onChange={(val) => {
                setGroupName(val || "All Ledgers");
                setLedgerFilter("");
              }}
              options={groupOptions}
              placeholder="All Ledgers"
              searchPlaceholder="Search group..."
              compact
              advanceOnEnterSelect={false}
            />
          </div>
        </div>

        <div className="flex min-w-[220px] flex-1 items-center gap-2 sm:max-w-xs">
          <label
            htmlFor="jer-ledger"
            className="shrink-0 font-medium text-[#171717]"
          >
            Ledger Name
          </label>
          <div className="min-w-0 flex-1">
            <SearchableSelect
              id="jer-ledger"
              ariaLabel="Ledger Name"
              value={ledgerFilter}
              onChange={setLedgerFilter}
              options={ledgerOptions}
              placeholder="All Ledgers"
              searchPlaceholder="Search ledger name..."
              emptyMessage="No matching ledgers"
              allowClear
              compact
              advanceOnEnterSelect={false}
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <label
            htmlFor="jer-from"
            className="shrink-0 font-medium text-[#171717]"
          >
            From :
          </label>
          <div className="w-36">
            <CustomDatePicker
              id="jer-from"
              ariaLabel="From Date"
              value={fromDate}
              onChange={handleFromDateChange}
              placeholder="From date"
              compact
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <label
            htmlFor="jer-to"
            className="shrink-0 font-medium text-[#171717]"
          >
            To :
          </label>
          <div className="w-36">
            <CustomDatePicker
              id="jer-to"
              ariaLabel="To Date"
              value={toDate}
              onChange={handleToDateChange}
              placeholder="To date"
              compact
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => handlePrint(true)}
          className="ml-auto inline-flex h-7 cursor-pointer items-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-3.5 text-[11.5px] font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0]"
        >
          Est Print
        </button>
      </div>

      {/* Main ERP Gray Grid Container */}
      <div className="mx-2 mt-1.5 flex min-h-0 flex-1 flex-col overflow-hidden border border-[#64748b] bg-[#9ca3af] print:mx-0 print:mt-2 print:overflow-visible print:border-[#d4d4d8] print:bg-white">
        <div className="min-h-0 flex-1 overflow-auto print:overflow-visible">
          <table className="w-full min-w-[980px] border-collapse bg-white text-left">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
                <th className="w-12 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                  Sno
                </th>
                <th className="w-22 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                  Entry No
                </th>
                <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                  Date
                </th>
                <th className="min-w-[200px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                  Ledger Name
                </th>
                <th className="w-26 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                  PP Jama
                </th>
                <th className="w-26 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                  PP Karchu
                </th>
                <th className="w-26 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                  Cash Jama
                </th>
                <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                  Cash Kharchu
                </th>
                <th
                  className={`min-w-[180px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium ${
                    estimatePrintMode ? "print:hidden" : ""
                  }`}
                >
                  Description
                </th>
                <th className="w-24 px-2.5 py-1.5 text-[11.5px] font-medium">
                  Paid Type
                </th>
              </tr>
            </thead>

            <tbody>
              {loadingState ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr
                    key={`jer-skel-${idx}`}
                    className="border-b border-[#cbd5e1] bg-white"
                  >
                    <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-1.5 text-[11.5px] text-[#334155]">
                      {idx + 1}
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                      <div className="h-3.5 w-12 rounded bg-[#e2e8f0]" />
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                      <div className="h-3.5 w-20 rounded bg-[#e2e8f0]" />
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                      <div className="h-3.5 w-32 rounded bg-[#e2e8f0]" />
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/60 px-2.5 py-1.5" />
                    <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/60 px-2.5 py-1.5" />
                    <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/60 px-2.5 py-1.5" />
                    <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/60 px-2.5 py-1.5" />
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5" />
                    <td className="px-2.5 py-1.5" />
                  </tr>
                ))
              ) : displayedRows.length === 0 ? (
                <tr className="border-b border-[#64748b] bg-white">
                  <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-2" />
                  <td
                    colSpan={3}
                    className="border-r border-[#cbd5e1] px-3 py-2 text-[12px] text-[#64748b]"
                  >
                    No journal entries found for the selected criteria.
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/60 px-2.5 py-2" />
                  <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/60 px-2.5 py-2" />
                  <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/60 px-2.5 py-2" />
                  <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/60 px-2.5 py-2" />
                  <td
                    className={`border-r border-[#cbd5e1] px-2.5 py-2 ${
                      estimatePrintMode ? "print:hidden" : ""
                    }`}
                  />
                  <td className="px-2.5 py-2" />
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
                      {row.entryNo || "—"}
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[11.5px] text-[#334155]">
                      {formatDateReadable(row.entryDate)}
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] font-medium text-[#171717]">
                      {row.ledgerName || "—"}
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/70 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#1e1b4b]">
                      {row.ppJama > 0 ? row.ppJama.toFixed(2) : ""}
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/70 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#1e1b4b]">
                      {row.ppKarchu > 0 ? row.ppKarchu.toFixed(2) : ""}
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/70 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#881337]">
                      {row.cashJama > 0 ? row.cashJama.toFixed(2) : ""}
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/70 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#881337]">
                      {row.cashKharchu > 0 ? row.cashKharchu.toFixed(2) : ""}
                    </td>
                    <td
                      className={`border-r border-[#cbd5e1] px-2.5 py-1.5 text-[11.5px] text-[#475569] ${
                        estimatePrintMode ? "print:hidden" : ""
                      }`}
                    >
                      {row.description || "—"}
                    </td>
                    <td className="px-2.5 py-1.5 text-[11.5px] font-medium text-[#1e3a8a]">
                      {row.paidType}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bottom Footer: Cancel + TOTAL */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 bg-[#f4f4f6] px-6 py-2 print:border-t print:border-[#d4d4d8] print:bg-white">
        <div className="flex items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={handleResetFilters}
            className="inline-flex h-7 min-w-[90px] cursor-pointer items-center justify-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0]"
          >
            Cancel
          </button>
          <Link
            href="/transactions/expenses"
            className="inline-flex h-7 items-center rounded-sm border border-[#18a957]/40 bg-[#ecfdf5] px-3 text-[11.5px] font-medium text-[#047857] hover:bg-[#d1fae5]"
          >
            + New Voucher
          </Link>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[12px] font-medium uppercase tracking-[0.03em] text-[#b91c1c]">
            &#10132; TOTAL :
          </span>
          <div
            title="PP Jama Total"
            className="flex h-7 w-26 items-center justify-end rounded-xs border border-[#64748b] bg-[#c7c7f5] px-2 text-[12px] font-medium tabular-nums text-[#1e1b4b]"
          >
            {displayedRows.length > 0 || totals.ppJama > 0
              ? totals.ppJama.toFixed(2)
              : ""}
          </div>
          <div
            title="PP Karchu Total"
            className="flex h-7 w-26 items-center justify-end rounded-xs border border-[#64748b] bg-[#c7c7f5] px-2 text-[12px] font-medium tabular-nums text-[#1e1b4b]"
          >
            {displayedRows.length > 0 || totals.ppKarchu > 0
              ? totals.ppKarchu.toFixed(2)
              : ""}
          </div>
          <div
            title="Cash Jama Total"
            className="flex h-7 w-26 items-center justify-end rounded-xs border border-[#64748b] bg-[#f5c7cb] px-2 text-[12px] font-medium tabular-nums text-[#881337]"
          >
            {displayedRows.length > 0 || totals.cashJama > 0
              ? totals.cashJama.toFixed(2)
              : ""}
          </div>
          <div
            title="Cash Kharchu Total"
            className="flex h-7 w-26 items-center justify-end rounded-xs border border-[#64748b] bg-[#f5c7cb] px-2 text-[12px] font-medium tabular-nums text-[#881337]"
          >
            {displayedRows.length > 0 || totals.cashKharchu > 0
              ? totals.cashKharchu.toFixed(2)
              : ""}
          </div>
        </div>
      </div>
    </div>
  );
}
