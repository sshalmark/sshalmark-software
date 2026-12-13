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
import { fetchBusinessSettings } from "@/lib/settings";
import { PrintIcon } from "@/components/Icons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

interface BankAccountOption {
  accountNo: string;
  bankName: string;
  openingBalance: number;
}

interface RawBankStatementEvent {
  id: string;
  date: string;
  accountNo: string;
  txnType: string;
  particulars: string;
  chequeCardNo: string;
  credit: number;
  debit: number;
  createdAtMs: number;
}

interface DisplayBankStatementRow extends RawBankStatementEvent {
  closingBalance: number;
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

function getFyStartIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const fyYear = m >= 4 ? y : y - 1;
  return `${fyYear}-04-01`;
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

async function fetchBankStatementDataset(toDate: string): Promise<{
  accounts: BankAccountOption[];
  events: RawBankStatementEvent[];
}> {
  const [banksSnap, bizSettings, bankEntriesSnap, rtgsReceiptsSnap] =
    await Promise.all([
      serverGetDocs(
        query(collection(db, "banks"), orderBy("bankName", "asc")),
        "banks:bankStatement"
      ),
      fetchBusinessSettings(),
      serverGetDocs(
        toDate
          ? query(
              collection(db, "bankEntries"),
              where("entryDate", "<=", toDate)
            )
          : collection(db, "bankEntries"),
        "bankEntries:bankStatement"
      ),
      serverGetDocs(
        toDate
          ? query(collection(db, "receipts"), where("entryDate", "<=", toDate))
          : collection(db, "receipts"),
        "receipts:bankStatement"
      ),
    ]);

  const accountsMap = new Map<string, BankAccountOption>();
  for (const docSnap of banksSnap.docs) {
    const d = docSnap.data();
    const accNo = String(d.accountNo ?? d.bankAccount ?? "").trim();
    if (!accNo) continue;
    accountsMap.set(accNo, {
      accountNo: accNo,
      bankName: String(d.bankName ?? "").trim(),
      openingBalance: roundTwo(Number(d.openingBalance ?? 0)),
    });
  }

  const settingsAcc = bizSettings.bank.bankAccount.trim();
  if (settingsAcc && !accountsMap.has(settingsAcc)) {
    accountsMap.set(settingsAcc, {
      accountNo: settingsAcc,
      bankName: bizSettings.bank.bankName,
      openingBalance: 0,
    });
  }

  const events: RawBankStatementEvent[] = [];

  for (const docSnap of bankEntriesSnap.docs) {
    const d = docSnap.data();
    const date = String(d.entryDate ?? d.date ?? "").trim();
    const accNo = String(d.accountNo ?? "").trim();
    const bankName = String(d.bankName ?? "").trim();
    const txnType = String(d.txnType ?? d.entryType ?? d.type ?? "Bank Entry").trim();
    const rawPart = String(d.particulars ?? d.narration ?? d.description ?? "").trim();
    const chequeCardNo = String(
      d.chequeNo ?? d.cardNo ?? d.referenceNo ?? d.entryNo ?? ""
    ).trim();
    const lowerType = txnType.toLowerCase();
    const credit = roundTwo(
      Number(
        d.credit ??
          (lowerType.includes("deposit") || lowerType.includes("credit")
            ? d.amount ?? 0
            : 0)
      )
    );
    const debit = roundTwo(
      Number(
        d.debit ??
          (lowerType.includes("withdraw") ||
          lowerType.includes("debit") ||
          lowerType.includes("payment")
            ? d.amount ?? 0
            : 0)
      )
    );

    if (accNo && !accountsMap.has(accNo)) {
      accountsMap.set(accNo, {
        accountNo: accNo,
        bankName,
        openingBalance: 0,
      });
    }

    const labelParts = [txnType, bankName, rawPart].filter(Boolean);
    if (credit > 0 || debit > 0) {
      events.push({
        id: `be-${docSnap.id}`,
        date,
        accountNo: accNo,
        txnType,
        particulars: labelParts.join(" · ") || "Bank Entry",
        chequeCardNo,
        credit,
        debit,
        createdAtMs: extractCreatedAtMs(d.createdAt),
      });
    }
  }

  const mapReceiptDoc = (docSnap: QueryDocumentSnapshot<DocumentData>) => {
    const d = docSnap.data();
    if (d.paymentMode !== "RTGS") return;
    const paidCash = roundTwo(Number(d.paidCash ?? 0));
    if (paidCash <= 0) return;

    const date = String(d.entryDate ?? "").trim();
    const accNo = String(d.accountNo ?? settingsAcc).trim();
    const ledgerName = String(d.ledgerName ?? "Customer").trim();
    const desc = String(d.description ?? "").trim();
    const entryNo = String(d.entryNo ?? "").trim();

    if (accNo && !accountsMap.has(accNo)) {
      accountsMap.set(accNo, {
        accountNo: accNo,
        bankName: bizSettings.bank.bankName,
        openingBalance: 0,
      });
    }

    events.push({
      id: `rc-${docSnap.id}`,
      date,
      accountNo: accNo,
      txnType: "RTGS Receipt",
      particulars: desc
        ? `RTGS Receipt · ${ledgerName} · ${desc}`
        : `RTGS Receipt · ${ledgerName}`,
      chequeCardNo: accNo || entryNo,
      credit: paidCash,
      debit: 0,
      createdAtMs: extractCreatedAtMs(d.createdAt),
    });
  };

  for (const docSnap of rtgsReceiptsSnap.docs) {
    mapReceiptDoc(docSnap);
  }

  return {
    accounts: Array.from(accountsMap.values()),
    events,
  };
}

export function BankEntryRegisterModule() {
  const toast = useToast();

  // Filters
  const [accountFilter, setAccountFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  // Data
  const [accounts, setAccounts] = useState<BankAccountOption[]>([]);
  const [rawEvents, setRawEvents] = useState<RawBankStatementEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetching, setIsFetching] = useState(false);

  // Initial load: FY start to today
  useEffect(() => {
    const fyStart = getFyStartIso();
    const today = getTodayIso();
    let active = true;

    fetchBankStatementDataset(today)
      .then((res) => {
        if (!active) return;
        setFromDate(fyStart);
        setToDate(today);
        setAccounts(res.accounts);
        setRawEvents(res.events);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setFromDate(fyStart);
        setToDate(today);
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Bank Statement."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const loadForDateRange = async (nextFrom = fromDate, nextTo = toDate) => {
    if (nextFrom && nextTo && nextFrom > nextTo) {
      toast.error("From Date cannot be later than To Date.");
      return;
    }

    setIsFetching(true);
    try {
      const res = await fetchBankStatementDataset(nextTo);
      setAccounts(res.accounts);
      setRawEvents(res.events);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to refresh Bank Statement."
      );
    } finally {
      setIsFetching(false);
    }
  };

  const handleFromDateChange = (nextFrom: string) => {
    setFromDate(nextFrom);
    if (nextFrom && toDate && nextFrom > toDate) {
      toast.error("From Date cannot be later than To Date.");
    }
  };

  const handleToDateChange = (nextTo: string) => {
    setToDate(nextTo);
    if (fromDate && nextTo && fromDate > nextTo) {
      toast.error("To Date cannot be earlier than From Date.");
      return;
    }
    void loadForDateRange(fromDate, nextTo);
  };

  const handleResetFilters = () => {
    const fyStart = getFyStartIso();
    const today = getTodayIso();
    setAccountFilter("");
    setTypeFilter("");
    setFromDate(fyStart);
    setToDate(today);
    void loadForDateRange(fyStart, today);
    toast.info("Filters reset.");
  };

  const accountOptions = useMemo<SelectOption[]>(
    () =>
      accounts.map((a) => ({
        value: a.accountNo,
        label: a.bankName ? `${a.accountNo} (${a.bankName})` : a.accountNo,
      })),
    [accounts]
  );

  const typeOptions = useMemo<SelectOption[]>(() => {
    const base = new Set<string>([
      "Cash Deposit",
      "Deposit (RTGS)",
      "Cash Withdrawal",
      "Withdrawal (RTGS)",
      "Charges Deposit",
      "Charges Withdraw",
      "RTGS Receipt",
    ]);
    for (const ev of rawEvents) {
      if (ev.txnType) base.add(ev.txnType);
    }
    return Array.from(base)
      .sort((a, b) => a.localeCompare(b))
      .map((t) => ({ value: t, label: t }));
  }, [rawEvents]);

  const statementView = useMemo(() => {
    const baseOpening = accountFilter
      ? accounts.find((a) => a.accountNo === accountFilter)?.openingBalance ?? 0
      : accounts.reduce((sum, a) => sum + a.openingBalance, 0);

    const matchingEvents = rawEvents
      .filter((ev) => {
        if (accountFilter && ev.accountNo !== accountFilter) return false;
        if (
          typeFilter &&
          ev.txnType.toLowerCase() !== typeFilter.toLowerCase()
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        return a.createdAtMs - b.createdAtMs;
      });

    let openingBalance = roundTwo(baseOpening);
    const inRange: RawBankStatementEvent[] = [];

    for (const ev of matchingEvents) {
      if (fromDate && ev.date < fromDate) {
        openingBalance += ev.credit - ev.debit;
        continue;
      }
      if (toDate && ev.date > toDate) continue;
      inRange.push(ev);
    }

    openingBalance = roundTwo(openingBalance);
    let running = openingBalance;
    let totalCredit = 0;
    let totalDebit = 0;

    const rows: DisplayBankStatementRow[] = inRange.map((ev) => {
      running = roundTwo(running + ev.credit - ev.debit);
      totalCredit += ev.credit;
      totalDebit += ev.debit;
      return {
        ...ev,
        closingBalance: running,
      };
    });

    return {
      openingBalance,
      rows,
      totalCredit: roundTwo(totalCredit),
      totalDebit: roundTwo(totalDebit),
      closingBalance: running,
    };
  }, [accountFilter, accounts, fromDate, rawEvents, toDate, typeFilter]);

  const loadingState = isLoading || isFetching;

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:h-auto print:overflow-visible print:bg-white">
      {/* Top ERP Window Title Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white print:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            BANK STATEMENT
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            Entries: {statementView.rows.length}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void loadForDateRange(fromDate, toDate)}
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
            SS Halmark — Bank Statement
          </h1>
          <span className="text-[11.5px] text-[#52525b]">
            {formatDateReadable(fromDate)} to {formatDateReadable(toDate)}
          </span>
        </div>
        <div className="mt-1 flex items-center justify-between text-[11px] text-[#52525b]">
          <span>
            Account: {accountFilter || "All Accounts"} · Type:{" "}
            {typeFilter || "All Types"}
          </span>
          <span>
            Opening Balance: ₹ {statementView.openingBalance.toFixed(2)}
          </span>
        </div>
      </div>

      {/* Centered Single-Viewport ERP Panel */}
      <div className="mx-auto my-2 flex min-h-0 w-full max-w-[1060px] flex-1 flex-col overflow-hidden border border-[#64748b] bg-white shadow-xs print:my-0 print:max-w-none print:overflow-visible print:border-[#d4d4d8]">
        {/* 2-Row Filter Strip */}
        <div className="shrink-0 space-y-1.5 border-b border-[#94a3b8] bg-[#f4f4f6] px-4 py-2 text-[12px] print:hidden">
          {/* Row 1: Account No. & Type */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            <div className="flex min-w-[260px] flex-1 items-center gap-2 sm:max-w-sm">
              <label
                htmlFor="bs-account"
                className="w-24 shrink-0 font-medium text-[#1e3a8a]"
              >
                Account No. :
              </label>
              <div className="min-w-0 flex-1">
                <SearchableSelect
                  id="bs-account"
                  ariaLabel="Account No."
                  value={accountFilter}
                  onChange={setAccountFilter}
                  options={accountOptions}
                  placeholder="All Accounts"
                  searchPlaceholder="Search account no or bank..."
                  emptyMessage="No accounts found"
                  allowClear
                  compact
                  advanceOnEnterSelect={false}
                />
              </div>
            </div>

            <div className="flex min-w-[200px] items-center gap-2 sm:w-64">
              <label
                htmlFor="bs-type"
                className="shrink-0 font-medium text-[#1e3a8a]"
              >
                Type :
              </label>
              <div className="min-w-0 flex-1">
                <SearchableSelect
                  id="bs-type"
                  ariaLabel="Transaction Type"
                  value={typeFilter}
                  onChange={setTypeFilter}
                  options={typeOptions}
                  placeholder="All Types"
                  searchPlaceholder="Filter type..."
                  allowClear
                  compact
                  advanceOnEnterSelect={false}
                />
              </div>
            </div>
          </div>

          {/* Row 2: From, To, Opening Balance */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            <div className="flex items-center gap-2">
              <label
                htmlFor="bs-from"
                className="w-24 shrink-0 font-medium text-[#1e3a8a]"
              >
                From :
              </label>
              <div className="w-36">
                <CustomDatePicker
                  id="bs-from"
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
                htmlFor="bs-to"
                className="shrink-0 font-medium text-[#1e3a8a]"
              >
                To :
              </label>
              <div className="w-36">
                <CustomDatePicker
                  id="bs-to"
                  ariaLabel="To Date"
                  value={toDate}
                  onChange={handleToDateChange}
                  placeholder="To date"
                  compact
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="font-medium text-[#1e3a8a]">Balance :</span>
              <span className="font-medium tabular-nums text-[#171717]">
                {statementView.openingBalance.toFixed(2)}
              </span>
            </div>
          </div>
        </div>

        {/* Scrollable Gray Statement Grid */}
        <div className="min-h-0 flex-1 overflow-auto border-b border-[#64748b] bg-[#9ca3af] print:overflow-visible print:bg-white">
          <table className="w-full min-w-[780px] border-collapse bg-white text-left">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
                <th className="w-14 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                  SNo
                </th>
                <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                  Date
                </th>
                <th className="min-w-[230px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                  Particulars
                </th>
                <th className="w-40 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                  Cheque \ Card No.
                </th>
                <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                  Credit
                </th>
                <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                  Debit
                </th>
                <th className="w-34 px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                  Closing Balance
                </th>
              </tr>
            </thead>

            <tbody>
              {loadingState ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr
                    key={`bs-skel-${idx}`}
                    className="border-b border-[#cbd5e1] bg-white"
                  >
                    <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2.5 py-1.5 text-[11.5px] text-[#334155]">
                      {idx + 1}
                    </td>
                    {Array.from({ length: 6 }).map((__, colIdx) => (
                      <td
                        key={`bs-skel-${idx}-${colIdx}`}
                        className="border-r border-[#cbd5e1] px-2.5 py-1.5 last:border-r-0"
                      >
                        <div className="h-3.5 w-20 rounded bg-[#e2e8f0]" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : statementView.rows.length === 0 ? (
                <tr className="border-b border-[#64748b] bg-white">
                  <td
                    colSpan={7}
                    className="px-4 py-8 text-center text-[12px] text-[#64748b]"
                  >
                    No bank entries found between{" "}
                    {formatDateReadable(fromDate)} and{" "}
                    {formatDateReadable(toDate)}.
                  </td>
                </tr>
              ) : (
                statementView.rows.map((row, idx) => (
                  <tr
                    key={row.id}
                    className="border-b border-[#cbd5e1] bg-white transition-colors hover:bg-[#fefce8]"
                  >
                    <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/30 px-2.5 py-1.5 text-[11.5px] text-[#334155]">
                      {idx + 1}
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[11.5px] text-[#334155]">
                      {formatDateReadable(row.date)}
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] font-medium text-[#171717]">
                      {row.particulars}
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[11.5px] text-[#475569]">
                      {row.chequeCardNo || "—"}
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/60 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#047857]">
                      {row.credit > 0 ? row.credit.toFixed(2) : ""}
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/55 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#881337]">
                      {row.debit > 0 ? row.debit.toFixed(2) : ""}
                    </td>
                    <td className="bg-[#fef9c3]/80 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#92400e]">
                      {row.closingBalance.toFixed(2)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Bottom Footer: Cancel + Totals + Bal. */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 bg-[#f4f4f6] px-5 py-2 print:border-t print:border-[#d4d4d8] print:bg-white">
          <div className="flex items-center gap-2 print:hidden">
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex h-7 min-w-[90px] cursor-pointer items-center justify-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0]"
            >
              Cancel
            </button>
            <Link
              href="/transactions/bank-entry"
              className="inline-flex h-7 items-center rounded-sm border border-[#18a957]/40 bg-[#ecfdf5] px-3 text-[11.5px] font-medium text-[#047857] hover:bg-[#d1fae5]"
            >
              + New Bank Entry
            </Link>
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[12px] font-medium text-[#b91c1c]">
              &#9658; Totals
            </span>
            <div
              title="Total Credit"
              className="flex h-7 w-28 items-center justify-end rounded-xs border border-[#64748b] bg-white px-2 text-[12px] font-medium tabular-nums text-[#047857]"
            >
              {statementView.totalCredit.toFixed(2)}
            </div>
            <div
              title="Total Debit"
              className="flex h-7 w-28 items-center justify-end rounded-xs border border-[#64748b] bg-white px-2 text-[12px] font-medium tabular-nums text-[#881337]"
            >
              {statementView.totalDebit.toFixed(2)}
            </div>

            <span className="ml-3 mr-1 text-[12px] font-medium text-[#b91c1c]">
              Bal. :
            </span>
            <div
              title="Closing Balance"
              className="flex h-7 w-28 items-center justify-end rounded-xs border border-[#64748b] bg-[#fef9c3] px-2 text-[12px] font-medium tabular-nums text-[#92400e]"
            >
              {statementView.closingBalance.toFixed(2)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
