"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  collection,
  orderBy,
  query,
  Timestamp,
  where,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverGetDocs } from "@/lib/firestoreServer";
import { PrintIcon, SubMenuIcon } from "@/components/Icons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

const DEFAULT_GROUPS = [
  "Customer",
  "All Ledgers",
  "Dealer",
  "Retailer",
  "Job Work",
  "Cash Customer",
];

interface CustomerOption {
  id: string;
  name: string;
  city: string;
  groupName: string;
}

interface RawLedgerEntry {
  id: string;
  date: string;
  entryNo: string;
  particulars: string;
  jama: number;
  kharchu: number;
  createdAtMs: number;
}

interface DisplayLedgerRow extends RawLedgerEntry {
  balance: number;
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

function getFiscalYearStartIso(): string {
  const now = new Date();
  const month = now.getMonth(); // 0 = Jan, 3 = Apr
  const fyYear = month >= 3 ? now.getFullYear() : now.getFullYear() - 1;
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

function formatBalanceWithTag(amount: number): string {
  const clean = roundTwo(amount);
  if (clean > 0) return `${clean.toFixed(2)} Dr`;
  if (clean < 0) return `${Math.abs(clean).toFixed(2)} Cr`;
  return "0.00";
}

type LedgerMode = "customer" | "cash-customer";

async function fetchCustomerEntries(
  customerId: string,
  mode: LedgerMode,
  toDate: string
): Promise<RawLedgerEntry[]> {
  if (mode === "cash-customer") {
    const [cbSnap, rcSnap, crSnap] = await Promise.all([
      serverGetDocs(
        toDate
          ? query(
              collection(db, "cashBills"),
              where("customerId", "==", customerId),
              where("billDate", "<=", toDate)
            )
          : query(
              collection(db, "cashBills"),
              where("customerId", "==", customerId)
            ),
        "cashBills:cashLedger"
      ),
      serverGetDocs(
        toDate
          ? query(
              collection(db, "receipts"),
              where("ledgerId", "==", customerId),
              where("entryDate", "<=", toDate)
            )
          : query(
              collection(db, "receipts"),
              where("ledgerId", "==", customerId)
            ),
        "receipts:cashLedger"
      ),
      serverGetDocs(
        toDate
          ? query(
              collection(db, "cashReceipts"),
              where("customerId", "==", customerId),
              where("entryDate", "<=", toDate)
            )
          : query(
              collection(db, "cashReceipts"),
              where("customerId", "==", customerId)
            ),
        "cashReceipts:cashLedger"
      ),
    ]);

    const entries: RawLedgerEntry[] = [];

    for (const docSnap of cbSnap.docs) {
      const d = docSnap.data();
      const finalAmt = roundTwo(Number(d.finalAmount ?? 0));
      const paidOnBill = roundTwo(
        Number(d.cashAmount ?? 0) + Number(d.upiAmount ?? 0)
      );
      const paymentType = String(d.paymentType ?? "Cash");
      const narration = String(d.narration ?? "").trim();

      entries.push({
        id: `cb-${docSnap.id}`,
        date: String(d.billDate ?? ""),
        entryNo: String(d.billNo ?? ""),
        particulars: narration
          ? `Cash Bill (${paymentType}) · ${narration}`
          : `Cash Bill (${paymentType})`,
        jama: paidOnBill,
        kharchu: finalAmt,
        createdAtMs: extractCreatedAtMs(d.createdAt),
      });
    }

    for (const docSnap of rcSnap.docs) {
      const d = docSnap.data();
      if (d.paymentMode !== "Cash") continue;
      const paidCash = roundTwo(Number(d.paidCash ?? 0));
      const discount = roundTwo(Number(d.discount ?? 0));
      const desc = String(d.description ?? "").trim();

      const detailParts = ["Cash Receipt"];
      if (discount > 0) detailParts.push(`Disc: ₹${discount.toFixed(2)}`);
      if (desc) detailParts.push(desc);

      entries.push({
        id: `rc-${docSnap.id}`,
        date: String(d.entryDate ?? ""),
        entryNo: String(d.entryNo ?? ""),
        particulars: detailParts.join(" · "),
        jama: roundTwo(paidCash + discount),
        kharchu: 0,
        createdAtMs: extractCreatedAtMs(d.createdAt),
      });
    }

    for (const docSnap of crSnap.docs) {
      const d = docSnap.data();
      const amount = roundTwo(
        Number(d.amount ?? d.paidCash ?? 0) + Number(d.discount ?? 0)
      );
      const desc = String(d.description ?? d.narration ?? "").trim();
      entries.push({
        id: `cr-${docSnap.id}`,
        date: String(d.receiptDate ?? d.entryDate ?? ""),
        entryNo: String(d.receiptNo ?? d.entryNo ?? ""),
        particulars: desc ? `Cash Receipt · ${desc}` : "Cash Receipt",
        jama: amount,
        kharchu: 0,
        createdAtMs: extractCreatedAtMs(d.createdAt),
      });
    }

    return entries.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return a.createdAtMs - b.createdAtMs;
    });
  }

  const [hbSnap, tcSnap, cbSnap, rcSnap] = await Promise.all([
    serverGetDocs(
      toDate
        ? query(
            collection(db, "hallmarkingBills"),
            where("partyId", "==", customerId),
            where("billDate", "<=", toDate)
          )
        : query(
            collection(db, "hallmarkingBills"),
            where("partyId", "==", customerId)
          ),
      "hallmarkingBills:ledger"
    ),
    serverGetDocs(
      toDate
        ? query(
            collection(db, "testCertificateBills"),
            where("partyId", "==", customerId),
            where("billDate", "<=", toDate)
          )
        : query(
            collection(db, "testCertificateBills"),
            where("partyId", "==", customerId)
          ),
      "testCertificateBills:ledger"
    ),
    serverGetDocs(
      toDate
        ? query(
            collection(db, "cashBills"),
            where("customerId", "==", customerId),
            where("billDate", "<=", toDate)
          )
        : query(
            collection(db, "cashBills"),
            where("customerId", "==", customerId)
          ),
      "cashBills:ledger"
    ),
    serverGetDocs(
      toDate
        ? query(
            collection(db, "receipts"),
            where("ledgerId", "==", customerId),
            where("entryDate", "<=", toDate)
          )
        : query(
            collection(db, "receipts"),
            where("ledgerId", "==", customerId)
          ),
      "receipts:ledger"
    ),
  ]);

  const entries: RawLedgerEntry[] = [];

  for (const docSnap of hbSnap.docs) {
    const d = docSnap.data();
    const narration = String(d.narration ?? "").trim();
    entries.push({
      id: `hb-${docSnap.id}`,
      date: String(d.billDate ?? ""),
      entryNo: String(d.billNo ?? ""),
      particulars: narration
        ? `Hallmarking Bill · ${narration}`
        : "Hallmarking Bill",
      jama: 0,
      kharchu: roundTwo(Number(d.netAmount ?? 0)),
      createdAtMs: extractCreatedAtMs(d.createdAt),
    });
  }

  for (const docSnap of tcSnap.docs) {
    const d = docSnap.data();
    const narration = String(d.narration ?? "").trim();
    entries.push({
      id: `tc-${docSnap.id}`,
      date: String(d.billDate ?? ""),
      entryNo: String(d.billNo ?? ""),
      particulars: narration
        ? `Test Certificate Bill · ${narration}`
        : "Test Certificate Bill",
      jama: 0,
      kharchu: roundTwo(Number(d.finalAmount ?? 0)),
      createdAtMs: extractCreatedAtMs(d.createdAt),
    });
  }

  for (const docSnap of cbSnap.docs) {
    const d = docSnap.data();
    const finalAmt = roundTwo(Number(d.finalAmount ?? 0));
    const paidOnBill = roundTwo(
      Number(d.cashAmount ?? 0) + Number(d.upiAmount ?? 0)
    );
    const paymentType = String(d.paymentType ?? "Cash");
    const narration = String(d.narration ?? "").trim();

    entries.push({
      id: `cb-${docSnap.id}`,
      date: String(d.billDate ?? ""),
      entryNo: String(d.billNo ?? ""),
      particulars: narration
        ? `Cash Bill (${paymentType}) · ${narration}`
        : `Cash Bill (${paymentType})`,
      jama: paidOnBill,
      kharchu: finalAmt,
      createdAtMs: extractCreatedAtMs(d.createdAt),
    });
  }

  for (const docSnap of rcSnap.docs) {
    const d = docSnap.data();
    const paidCash = roundTwo(Number(d.paidCash ?? 0));
    const discount = roundTwo(Number(d.discount ?? 0));
    const mode = String(d.paymentMode ?? "Cash");
    const desc = String(d.description ?? "").trim();

    const detailParts = [`Receipt (${mode})`];
    if (discount > 0) detailParts.push(`Disc: ₹${discount.toFixed(2)}`);
    if (desc) detailParts.push(desc);

    entries.push({
      id: `rc-${docSnap.id}`,
      date: String(d.entryDate ?? ""),
      entryNo: String(d.entryNo ?? ""),
      particulars: detailParts.join(" · "),
      jama: roundTwo(paidCash + discount),
      kharchu: 0,
      createdAtMs: extractCreatedAtMs(d.createdAt),
    });
  }

  return entries.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.createdAtMs - b.createdAtMs;
  });
}

export function CustomerLedgerModule({
  mode = "customer",
}: {
  mode?: LedgerMode;
}) {
  const isCashCustomerMode = mode === "cash-customer";
  const pageTitle = isCashCustomerMode
    ? "Cash Customer Ledger"
    : "Customer Ledger";

  const toast = useToast();

  // Filter selections
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [groupName, setGroupName] = useState(
    isCashCustomerMode ? "All Ledgers" : "Customer"
  );
  const [ledgerId, setLedgerId] = useState("");

  // Data
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [rawEntries, setRawEntries] = useState<RawLedgerEntry[]>([]);
  const [isLoadingCustomers, setIsLoadingCustomers] = useState(true);
  const [isLoadingLedger, setIsLoadingLedger] = useState(false);

  useEffect(() => {
    const fyStart = getFiscalYearStartIso();
    const today = getTodayIso();
    let active = true;

    serverGetDocs(
      query(collection(db, "customers"), orderBy("name", "asc")),
      "customers:ledgerDropdown"
    )
      .then((snap) => {
        if (!active) return;
        setFromDate(fyStart);
        setToDate(today);
        setCustomers(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              name: String(data.name ?? "").trim(),
              city: String(data.city ?? "").trim(),
              groupName:
                String(data.category ?? "Customer").trim() || "Customer",
            };
          })
        );
        setIsLoadingCustomers(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setFromDate(fyStart);
        setToDate(today);
        toast.error(
          err instanceof Error ? err.message : "Failed to load customers."
        );
        setIsLoadingCustomers(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const loadLedgerForCustomer = async (
    selectedCustomerId: string,
    effectiveToDate = toDate
  ) => {
    if (!selectedCustomerId) {
      setRawEntries([]);
      return;
    }
    setIsLoadingLedger(true);
    try {
      const list = await fetchCustomerEntries(
        selectedCustomerId,
        mode,
        effectiveToDate
      );
      setRawEntries(list);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : `Failed to load ${pageTitle.toLowerCase()}.`
      );
    } finally {
      setIsLoadingLedger(false);
    }
  };

  const handleGroupChange = (nextGroup: string) => {
    const resolved = nextGroup || "All Ledgers";
    setGroupName(resolved);
    if (ledgerId && resolved !== "All Ledgers") {
      const cust = customers.find((c) => c.id === ledgerId);
      if (cust && cust.groupName.toLowerCase() !== resolved.toLowerCase()) {
        setLedgerId("");
        setRawEntries([]);
      }
    }
  };

  const handleLedgerChange = (nextLedgerId: string) => {
    setLedgerId(nextLedgerId);
    void loadLedgerForCustomer(nextLedgerId);
  };

  const handleShow = () => {
    if (fromDate && toDate && fromDate > toDate) {
      toast.error("From date cannot be later than To date.");
      return;
    }
    if (!ledgerId) {
      toast.info("Please select a Ledger Name to view its statement.");
      return;
    }
    void loadLedgerForCustomer(ledgerId);
  };

  const handleReset = () => {
    setFromDate(getFiscalYearStartIso());
    setToDate(getTodayIso());
    setGroupName(isCashCustomerMode ? "All Ledgers" : "Customer");
    setLedgerId("");
    setRawEntries([]);
    toast.info("Ledger filters reset.");
  };

  const groupOptions = useMemo(() => {
    const fromCust = customers.map((c) => c.groupName).filter(Boolean);
    return Array.from(new Set([...DEFAULT_GROUPS, ...fromCust]));
  }, [customers]);

  const ledgerOptions = useMemo<SelectOption[]>(() => {
    const pool =
      !groupName || groupName === "All Ledgers"
        ? customers
        : customers.filter(
            (c) => c.groupName.toLowerCase() === groupName.toLowerCase()
          );
    return pool.map((c) => ({
      value: c.id,
      label: c.city ? `${c.name} (${c.city})` : c.name,
    }));
  }, [customers, groupName]);

  const { openingAmt, displayRows, totalJama, totalKharchu, closingBalance } =
    useMemo(() => {
      if (!ledgerId) {
        return {
          openingAmt: 0,
          displayRows: [] as DisplayLedgerRow[],
          totalJama: 0,
          totalKharchu: 0,
          closingBalance: 0,
        };
      }

      let opening = 0;
      const inRange: RawLedgerEntry[] = [];

      for (const entry of rawEntries) {
        if (fromDate && entry.date < fromDate) {
          opening += entry.kharchu - entry.jama;
        } else if (
          (!fromDate || entry.date >= fromDate) &&
          (!toDate || entry.date <= toDate)
        ) {
          inRange.push(entry);
        }
      }

      opening = roundTwo(opening);
      let running = opening;
      let jamaSum = 0;
      let kharchuSum = 0;

      const rows: DisplayLedgerRow[] = inRange.map((entry) => {
        running = roundTwo(running + entry.kharchu - entry.jama);
        jamaSum += entry.jama;
        kharchuSum += entry.kharchu;
        return {
          ...entry,
          balance: running,
        };
      });

      return {
        openingAmt: opening,
        displayRows: rows,
        totalJama: roundTwo(jamaSum),
        totalKharchu: roundTwo(kharchuSum),
        closingBalance: running,
      };
    }, [fromDate, ledgerId, rawEntries, toDate]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === ledgerId) ?? null,
    [customers, ledgerId]
  );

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
            {pageTitle}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b]">
            Entries:{" "}
            <span className="font-medium text-[#171717]">
              {displayRows.length}
            </span>
          </span>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!ledgerId}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[11.5px] font-medium text-[#27272a] hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <PrintIcon className="h-3.5 w-3.5 text-[#52525b]" />
            <span>Print</span>
          </button>
          <Link
            href="/crm/receipt"
            className="inline-flex h-7 items-center rounded-md bg-[#18a957] px-3 text-[11.5px] font-medium text-white transition-colors hover:bg-[#14904a]"
          >
            + New Receipt
          </Link>
        </div>
      </div>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 sm:p-5 print:p-0">
        {/* Print-only Header */}
        <div className="hidden border-b border-[#171717] pb-2 print:block">
          <div className="flex items-center justify-between">
            <h1 className="text-[16px] font-medium text-[#171717]">
              SS Halmark — {pageTitle}
            </h1>
            <span className="text-[11.5px] text-[#52525b]">
              {formatDateReadable(fromDate)} to {formatDateReadable(toDate)}
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px] text-[#52525b]">
            <span>
              {isCashCustomerMode ? "" : `Group: ${groupName} · `}Ledger:{" "}
              {selectedCustomer?.name ?? "—"}
            </span>
            <span>Opening Amt: {formatBalanceWithTag(openingAmt)}</span>
          </div>
        </div>

        {/* Filter & Selection Panel */}
        <section className="rounded-lg border border-[#e6e8eb] bg-white p-4 print:hidden">
          {/* Date Range + Show Row */}
          <div className="mb-3 flex flex-col gap-3 border-b border-[#f0f1f3] pb-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                <SubMenuIcon name="bookOpen" className="h-3.5 w-3.5" />
              </span>
              <h1 className="text-[13.5px] font-medium text-[#171717]">
                {pageTitle}
              </h1>
            </div>

            <div className="flex flex-wrap items-end gap-2.5">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cl-from"
                  className="text-[11px] font-medium text-[#52525b]"
                >
                  From
                </label>
                <CustomDatePicker
                  id="cl-from"
                  ariaLabel="From Date"
                  value={fromDate}
                  onChange={(val) => {
                    if (val && toDate && val > toDate) {
                      toast.error("From date cannot be later than To date.");
                      return;
                    }
                    setFromDate(val);
                  }}
                  placeholder="From date"
                  className="w-40"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cl-to"
                  className="text-[11px] font-medium text-[#52525b]"
                >
                  To
                </label>
                <CustomDatePicker
                  id="cl-to"
                  ariaLabel="To Date"
                  value={toDate}
                  onChange={(val) => {
                    if (fromDate && val && fromDate > val) {
                      toast.error("To date cannot be earlier than From date.");
                      return;
                    }
                    setToDate(val);
                  }}
                  placeholder="To date"
                  className="w-40"
                />
              </div>

              <button
                type="button"
                onClick={handleShow}
                disabled={isLoadingLedger}
                className="inline-flex h-8 cursor-pointer items-center rounded-md bg-[#18a957] px-4 text-[12px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:opacity-60"
              >
                {isLoadingLedger ? "Loading..." : "Show"}
              </button>
            </div>
          </div>

          {/* Group Name (only in Customer Ledger), Ledger Name, Opening Amt */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {!isCashCustomerMode && (
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cl-group"
                  className="text-[11.5px] font-medium text-[#52525b]"
                >
                  Group Name
                </label>
                <SearchableSelect
                  id="cl-group"
                  ariaLabel="Group Name"
                  value={groupName}
                  onChange={handleGroupChange}
                  options={groupOptions}
                  placeholder="Select Group"
                  searchPlaceholder="Search group..."
                  advanceOnEnterSelect={false}
                />
              </div>
            )}

            <div
              className={`flex flex-col gap-1 ${
                isCashCustomerMode ? "lg:col-span-3" : "lg:col-span-2"
              }`}
            >
              <label
                htmlFor="cl-ledger"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                Ledger Name
              </label>
              <SearchableSelect
                id="cl-ledger"
                ariaLabel="Ledger Name"
                value={ledgerId}
                onChange={handleLedgerChange}
                options={ledgerOptions}
                placeholder={
                  isLoadingCustomers
                    ? "Loading customers..."
                    : "Select Customer / Ledger Name"
                }
                searchPlaceholder="Search customer name..."
                emptyMessage="No customers found"
                allowClear
                advanceOnEnterSelect={false}
              />
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-[11.5px] font-medium text-[#52525b]">
                Opening Amt :
              </span>
              <div className="flex h-8 items-center justify-between rounded-md border border-[#e4e4e7] bg-[#fafafa] px-3 text-[12.5px]">
                <span className="text-[#6b7280]">Opening</span>
                <span className="font-medium text-[#171717]">
                  {ledgerId ? `₹ ${formatBalanceWithTag(openingAmt)}` : "—"}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Ledger Statement Table */}
        <section className="flex flex-1 flex-col overflow-hidden rounded-lg border border-[#e6e8eb] bg-white print:rounded-none print:border-[#d4d4d8]">
          <div className="flex-1 overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse text-left">
              <thead>
                {/* Grouped "Cash" header spanning C.JAMA, C.KHARCHU, BALANCE */}
                <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                  <th colSpan={4} className="px-4 py-1.5" />
                  <th
                    colSpan={3}
                    className="border-l border-[#cffafe] bg-[#ecfeff] px-3 py-1.5 text-center text-[12px] font-medium text-[#155e75]"
                  >
                    Cash
                  </th>
                </tr>

                {/* Main Column Headers */}
                <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                  <th className="w-16 px-4 py-2 text-[11.5px] font-medium text-[#8b8d94]">
                    SNO
                  </th>
                  <th className="w-32 border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    DATE
                  </th>
                  <th className="w-32 border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    ENTRY NO
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    PARTICULARS
                  </th>
                  <th className="w-36 border-l border-[#cffafe] bg-[#ecfeff]/80 px-3 py-2 text-right text-[12px] font-medium text-[#155e75]">
                    C.JAMA
                  </th>
                  <th className="w-36 border-l border-[#cffafe] bg-[#ecfeff]/80 px-3 py-2 text-right text-[12px] font-medium text-[#155e75]">
                    C.KHARCHU
                  </th>
                  <th className="w-40 border-l border-[#fde68a] bg-[#fefce8] px-3 py-2 text-right text-[12px] font-medium text-[#854d0e]">
                    BALANCE
                  </th>
                </tr>
              </thead>

              <tbody>
                {isLoadingLedger ? (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr
                      key={`cl-skel-${idx}`}
                      className="border-b border-[#f0f1f3] last:border-b-0"
                    >
                      <td className="px-4 py-2.5 text-[12px] text-[#a1a1aa]">
                        {idx + 1}
                      </td>
                      {Array.from({ length: 6 }).map((__, colIdx) => (
                        <td
                          key={`cl-skel-${idx}-${colIdx}`}
                          className="border-l border-[#f4f4f6] px-3 py-2.5"
                        >
                          <div className="h-3.5 w-24 rounded bg-[#f4f4f5]" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : !ledgerId ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-12 text-center text-[12.5px] font-normal text-[#8b8d94]"
                    >
                      Select a Ledger Name above to view chronological debit, credit, and running balance entries.
                    </td>
                  </tr>
                ) : displayRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-12 text-center text-[12.5px] font-normal text-[#8b8d94]"
                    >
                      No transactions found for {selectedCustomer?.name ?? "this customer"} between {formatDateReadable(fromDate)} and {formatDateReadable(toDate)}.
                    </td>
                  </tr>
                ) : (
                  displayRows.map((row, idx) => (
                    <tr
                      key={row.id}
                      className="border-b border-[#f0f1f3] transition-colors last:border-b-0 hover:bg-[#fafafa]"
                    >
                      <td className="px-4 py-2 text-[12px] text-[#8b8d94]">
                        {idx + 1}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2 text-[12px] text-[#3f3f46]">
                        {formatDateReadable(row.date)}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2 text-[12.5px] font-medium text-[#171717]">
                        {row.entryNo || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2 text-[12.5px] text-[#27272a]">
                        {row.particulars}
                      </td>
                      <td className="border-l border-[#cffafe] bg-[#ecfeff]/45 px-3 py-2 text-right text-[12.5px] font-medium text-[#047857]">
                        {row.jama > 0 ? row.jama.toFixed(2) : ""}
                      </td>
                      <td className="border-l border-[#cffafe] bg-[#ecfeff]/45 px-3 py-2 text-right text-[12.5px] font-medium text-[#155e75]">
                        {row.kharchu > 0 ? row.kharchu.toFixed(2) : ""}
                      </td>
                      <td className="border-l border-[#fde68a] bg-[#fefce8]/75 px-3 py-2 text-right text-[12.5px] font-medium text-[#171717]">
                        {formatBalanceWithTag(row.balance)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>

              {/* Total & Balance Footer Rows matching screenshot */}
              <tfoot>
                <tr className="border-t border-[#e6e8eb] bg-[#fafafa] font-medium">
                  <td colSpan={3} rowSpan={2} className="px-4 py-2.5 align-middle print:hidden">
                    <button
                      type="button"
                      onClick={handleReset}
                      className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-3 text-[12px] font-normal text-[#3f3f46] hover:bg-[#f4f4f5]"
                    >
                      Reset
                    </button>
                  </td>
                  <td
                    colSpan={3}
                    rowSpan={2}
                    className="hidden px-4 py-2.5 print:table-cell"
                  />
                  <td className="px-3 py-2 text-right text-[12px] font-medium text-[#52525b]">
                    Total :
                  </td>
                  <td className="border-l border-[#cffafe] bg-[#ecfeff] px-3 py-2 text-right text-[12.5px] font-medium text-[#047857]">
                    {totalJama.toFixed(2)}
                  </td>
                  <td className="border-l border-[#cffafe] bg-[#ecfeff] px-3 py-2 text-right text-[12.5px] font-medium text-[#155e75]">
                    {totalKharchu.toFixed(2)}
                  </td>
                  <td className="border-l border-[#f0f1f3] px-3 py-2" />
                </tr>
                <tr className="border-t border-[#f0f1f3] bg-[#fafafa] font-medium">
                  <td className="px-3 py-2 text-right text-[12px] font-medium text-[#52525b]">
                    Balance :
                  </td>
                  <td
                    colSpan={2}
                    className="border-l border-[#fde68a] bg-[#fefce8] px-3 py-2 text-right text-[13px] font-medium text-[#171717]"
                  >
                    ₹ {formatBalanceWithTag(closingBalance)}
                  </td>
                  <td className="border-l border-[#f0f1f3] px-3 py-2" />
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
