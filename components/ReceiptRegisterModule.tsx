"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  collection,
  limit,
  orderBy,
  query,
  Timestamp,
  where,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverGetDocs } from "@/lib/firestoreServer";
import { PrintIcon } from "@/components/Icons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

type PaymentMode = "Cash" | "RTGS";

interface CustomerLedgerOption {
  id: string;
  name: string;
  city: string;
  category: string;
}

interface RegisterReceiptRow {
  id: string;
  entryNo: string;
  entryDate: string;
  groupName: string;
  ledgerId: string;
  ledgerName: string;
  rtgsAmount: number;
  paidCashAmount: number;
  discount: number;
  description: string;
  paidType: PaymentMode;
  billCategory?: string;
  createdAtMs: number;
}

interface RegisterHallmarkBillRow {
  id: string;
  billNo: string;
  billDate: string;
  partyId: string;
  partyName: string;
  recWeight: number;
  recPieces: number;
  rejectedPcs: number;
  netAmount: number;
  createdAtMs: number;
}

interface RegisterRangeData {
  receipts: RegisterReceiptRow[];
  hallmarkBills: RegisterHallmarkBillRow[];
}

const DEFAULT_GROUPS = [
  "All Ledgers",
  "Customer",
  "Dealer",
  "Retailer",
  "Job Work",
  "Cash Customer",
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
  return Date.now();
}

function mapDocToRegisterRow(
  docSnap: QueryDocumentSnapshot<DocumentData>
): RegisterReceiptRow {
  const d = docSnap.data();
  const paidType: PaymentMode = d.paymentMode === "RTGS" ? "RTGS" : "Cash";
  const amount = roundTwo(Number(d.paidCash ?? 0));

  return {
    id: docSnap.id,
    entryNo: String(d.entryNo ?? ""),
    entryDate: String(d.entryDate ?? ""),
    groupName: String(d.groupName ?? "Customer"),
    ledgerId: String(d.ledgerId ?? ""),
    ledgerName: String(d.ledgerName ?? ""),
    rtgsAmount: paidType === "RTGS" ? amount : 0,
    paidCashAmount: paidType === "Cash" ? amount : 0,
    discount: roundTwo(Number(d.discount ?? 0)),
    description: String(d.description ?? ""),
    paidType,
    billCategory: d.billCategory ? String(d.billCategory) : undefined,
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

function mapDocToHallmarkBillRow(
  docSnap: QueryDocumentSnapshot<DocumentData>
): RegisterHallmarkBillRow {
  const d = docSnap.data();
  return {
    id: docSnap.id,
    billNo: String(d.billNo ?? docSnap.id),
    billDate: String(d.billDate ?? ""),
    partyId: String(d.partyId ?? ""),
    partyName: String(d.partyName ?? ""),
    recWeight: roundTwo(Number(d.totalRecWeight ?? 0)),
    recPieces: Math.round(Number(d.totalRecPieces ?? 0)),
    rejectedPcs: Math.round(Number(d.totalRejectedPcs ?? 0)),
    netAmount: roundTwo(Number(d.netAmount ?? 0)),
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

async function fetchHallmarkingRegisterData(
  fromDate: string,
  toDate: string,
  groupName = "All Ledgers",
  ledgerId = ""
): Promise<RegisterRangeData> {
  const rcConstraints: QueryConstraint[] = [];
  if (groupName && groupName !== "All Ledgers") {
    rcConstraints.push(where("groupName", "==", groupName));
  }
  if (ledgerId) {
    rcConstraints.push(where("ledgerId", "==", ledgerId));
  }
  if (fromDate) rcConstraints.push(where("entryDate", ">=", fromDate));
  if (toDate) rcConstraints.push(where("entryDate", "<=", toDate));
  rcConstraints.push(orderBy("entryDate", "desc"));

  const hbConstraints: QueryConstraint[] = [];
  if (ledgerId) {
    hbConstraints.push(where("partyId", "==", ledgerId));
  }
  if (fromDate) hbConstraints.push(where("billDate", ">=", fromDate));
  if (toDate) hbConstraints.push(where("billDate", "<=", toDate));
  hbConstraints.push(orderBy("billDate", "desc"));

  const [rcSnap, hbSnap] = await Promise.all([
    serverGetDocs(
      query(collection(db, "receipts"), ...rcConstraints),
      "receipts:register"
    ),
    serverGetDocs(
      query(collection(db, "hallmarkingBills"), ...hbConstraints),
      "hallmarkingBills:register"
    ),
  ]);

  const hallmarkBills = hbSnap.docs
    .map(mapDocToHallmarkBillRow)
    .sort((a, b) => {
      if (a.billDate !== b.billDate) {
        return b.billDate.localeCompare(a.billDate);
      }
      return b.createdAtMs - a.createdAtMs;
    });

  const hallmarkPartyIds = new Set(
    hallmarkBills.map((b) => b.partyId).filter(Boolean)
  );
  const allReceipts = rcSnap.docs.map(mapDocToRegisterRow);

  // For legacy receipts without an explicit billCategory, check whether the ledger has any hallmarking bills
  const uncategorizedPartyIds = Array.from(
    new Set(
      allReceipts
        .filter(
          (r) =>
            !r.billCategory &&
            r.ledgerId &&
            !hallmarkPartyIds.has(r.ledgerId)
        )
        .map((r) => r.ledgerId)
    )
  );

  if (uncategorizedPartyIds.length > 0) {
    const checks = await Promise.all(
      uncategorizedPartyIds.map(async (pid) => {
        const s = await serverGetDocs(
          query(
            collection(db, "hallmarkingBills"),
            where("partyId", "==", pid),
            limit(1)
          ),
          "hallmarkingBills:hasParty"
        );
        return { pid, hasBill: !s.empty };
      })
    );
    for (const c of checks) {
      if (c.hasBill) hallmarkPartyIds.add(c.pid);
    }
  }

  const receipts = allReceipts
    .filter((r) => {
      if (r.billCategory) return r.billCategory === "hallmarking";
      return r.ledgerId ? hallmarkPartyIds.has(r.ledgerId) : false;
    })
    .sort((a, b) => {
      if (a.entryDate !== b.entryDate) {
        return b.entryDate.localeCompare(a.entryDate);
      }
      return b.createdAtMs - a.createdAtMs;
    });

  return { receipts, hallmarkBills };
}

export function ReceiptRegisterModule() {
  const toast = useToast();

  // Filter selections
  const [groupName, setGroupName] = useState("All Ledgers");
  const [ledgerId, setLedgerId] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  // Reference & data
  const [customers, setCustomers] = useState<CustomerLedgerOption[]>([]);
  const [rawRows, setRawRows] = useState<RegisterReceiptRow[]>([]);
  const [rawHallmarkBills, setRawHallmarkBills] = useState<
    RegisterHallmarkBillRow[]
  >([]);
  const [activeTab, setActiveTab] = useState<"receipts" | "bills">("receipts");
  const [isLoading, setIsLoading] = useState(true);
  const [isFetchingRange, setIsFetchingRange] = useState(false);

  // Initial load: customers + today's date range receipts & hallmarking bills
  useEffect(() => {
    const today = getTodayIso();
    let active = true;

    Promise.all([
      serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:receiptReg"
      ),
      fetchHallmarkingRegisterData(today, today),
    ])
      .then(([custSnap, regData]) => {
        if (!active) return;
        setFromDate(today);
        setToDate(today);
        setCustomers(
          custSnap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              name: String(data.name ?? "").trim(),
              city: String(data.city ?? "").trim(),
              category:
                String(data.category ?? "Customer").trim() || "Customer",
            };
          })
        );
        setRawRows(regData.receipts);
        setRawHallmarkBills(regData.hallmarkBills);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setFromDate(today);
        setToDate(today);
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Receipt Register."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const loadRange = async (
    nextFrom: string,
    nextTo: string,
    nextGroup = groupName,
    nextLedgerId = ledgerId
  ) => {
    if (nextFrom && nextTo && nextFrom > nextTo) {
      toast.error("From date cannot be later than To date.");
      return;
    }

    setIsFetchingRange(true);
    try {
      const regData = await fetchHallmarkingRegisterData(
        nextFrom,
        nextTo,
        nextGroup,
        nextLedgerId
      );
      setRawRows(regData.receipts);
      setRawHallmarkBills(regData.hallmarkBills);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to fetch receipts for selected dates."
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

  const handleGroupChange = (nextGroup: string) => {
    const resolved = nextGroup || "All Ledgers";
    setGroupName(resolved);
    let nextLedgerId = ledgerId;
    if (ledgerId && resolved !== "All Ledgers") {
      const selectedCust = customers.find((c) => c.id === ledgerId);
      if (
        selectedCust &&
        selectedCust.category.toLowerCase() !== resolved.toLowerCase()
      ) {
        nextLedgerId = "";
        setLedgerId("");
      }
    }
    void loadRange(fromDate, toDate, resolved, nextLedgerId);
  };

  const handleLedgerChange = (nextLedgerId: string) => {
    setLedgerId(nextLedgerId);
    void loadRange(fromDate, toDate, groupName, nextLedgerId);
  };

  const handleResetFilters = () => {
    const today = getTodayIso();
    setGroupName("All Ledgers");
    setLedgerId("");
    setFromDate(today);
    setToDate(today);
    void loadRange(today, today, "All Ledgers", "");
    toast.info("Filters reset to today.");
  };

  const groupOptions = useMemo(() => {
    const fromCust = customers.map((c) => c.category).filter(Boolean);
    const fromRows = rawRows.map((r) => r.groupName).filter(Boolean);
    return Array.from(new Set([...DEFAULT_GROUPS, ...fromCust, ...fromRows]));
  }, [customers, rawRows]);

  const ledgerOptions = useMemo<SelectOption[]>(() => {
    const pool =
      !groupName || groupName === "All Ledgers"
        ? customers
        : customers.filter(
            (c) => c.category.toLowerCase() === groupName.toLowerCase()
          );
    return pool.map((c) => ({
      value: c.id,
      label: c.city ? `${c.name} (${c.city})` : c.name,
    }));
  }, [customers, groupName]);

  const displayedRows = useMemo(() => {
    return rawRows.filter((row) => {
      if (
        groupName &&
        groupName !== "All Ledgers" &&
        row.groupName.toLowerCase() !== groupName.toLowerCase()
      ) {
        return false;
      }
      if (ledgerId && row.ledgerId !== ledgerId) {
        return false;
      }
      return true;
    });
  }, [groupName, ledgerId, rawRows]);

  const customerCategoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of customers) {
      map.set(c.id, c.category);
    }
    return map;
  }, [customers]);

  const displayedHallmarkBills = useMemo(() => {
    return rawHallmarkBills.filter((bill) => {
      if (groupName && groupName !== "All Ledgers") {
        const cat = customerCategoryMap.get(bill.partyId) ?? "Customer";
        if (cat.toLowerCase() !== groupName.toLowerCase()) return false;
      }
      if (ledgerId && bill.partyId !== ledgerId) {
        return false;
      }
      return true;
    });
  }, [customerCategoryMap, groupName, ledgerId, rawHallmarkBills]);

  const billTotals = useMemo(() => {
    let billed = 0;
    let recWeight = 0;
    let recPieces = 0;
    for (const b of displayedHallmarkBills) {
      billed += b.netAmount;
      recWeight += b.recWeight;
      recPieces += b.recPieces;
    }
    return {
      billed: roundTwo(billed),
      recWeight: roundTwo(recWeight),
      recPieces,
    };
  }, [displayedHallmarkBills]);

  const totals = useMemo(() => {
    let rtgs = 0;
    let paidCash = 0;
    let discount = 0;
    for (const row of displayedRows) {
      rtgs += row.rtgsAmount;
      paidCash += row.paidCashAmount;
      discount += row.discount;
    }
    return {
      rtgs: roundTwo(rtgs),
      paidCash: roundTwo(paidCash),
      discount: roundTwo(discount),
      grandTotal: roundTwo(rtgs + paidCash),
    };
  }, [displayedRows]);

  const periodNetBalance = useMemo(
    () =>
      roundTwo(billTotals.billed - (totals.grandTotal + totals.discount)),
    [billTotals.billed, totals.discount, totals.grandTotal]
  );

  const loadingState = isLoading || isFetchingRange;

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:h-auto print:overflow-visible print:bg-white">
      {/* Top ERP Window Title Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white print:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            RECEIPT REGISTER
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            Hallmarking Bills Only
          </span>

          <div className="hidden items-center rounded border border-white/25 bg-black/15 p-0.5 text-[11px] md:inline-flex">
            <button
              type="button"
              onClick={() => setActiveTab("receipts")}
              className={`cursor-pointer rounded-xs px-2 py-0.5 transition-colors ${
                activeTab === "receipts"
                  ? "bg-white font-medium text-[#1e293b]"
                  : "font-normal text-white/90 hover:text-white"
              }`}
            >
              Receipts ({displayedRows.length})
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
              Bills ({displayedHallmarkBills.length})
            </button>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={loadingState}
            onClick={() => void loadRange(fromDate, toDate, groupName, ledgerId)}
            className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#f5d0a9] bg-white px-3 text-[11.5px] font-medium text-[#1e293b] shadow-2xs transition-colors hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isFetchingRange ? "Loading..." : "Show"}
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
            SS Halmark — Receipt Register (Hallmarking Bills)
          </h1>
          <span className="text-[11.5px] text-[#52525b]">
            {formatDateReadable(fromDate)} to {formatDateReadable(toDate)}
          </span>
        </div>
        <div className="mt-1 text-[11px] text-[#52525b]">
          Group: {groupName} · Ledger:{" "}
          {ledgerId
            ? customers.find((c) => c.id === ledgerId)?.name ?? "Selected"
            : "All"}
        </div>
      </div>

      {/* Compact Single-Row Filter Strip */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-[#cbd5e1] bg-white px-3 py-2 print:hidden">
        <div className="flex items-center gap-2">
          <label
            htmlFor="rr-group"
            className="shrink-0 text-[12px] font-medium text-[#171717]"
          >
            Group Name
          </label>
          <div className="w-44">
            <SearchableSelect
              id="rr-group"
              ariaLabel="Group Name"
              value={groupName}
              onChange={handleGroupChange}
              options={groupOptions}
              placeholder="All Ledgers"
              searchPlaceholder="Search group..."
              compact
              advanceOnEnterSelect={false}
            />
          </div>
        </div>

        <div className="flex min-w-[240px] flex-1 items-center gap-2 sm:max-w-xs">
          <label
            htmlFor="rr-ledger"
            className="shrink-0 text-[12px] font-medium text-[#171717]"
          >
            Ledger Name
          </label>
          <div className="min-w-0 flex-1">
            <SearchableSelect
              id="rr-ledger"
              ariaLabel="Ledger Name"
              value={ledgerId}
              onChange={handleLedgerChange}
              options={ledgerOptions}
              placeholder="All Ledgers"
              searchPlaceholder="Search ledger / customer..."
              emptyMessage="No matching ledgers"
              allowClear
              compact
              advanceOnEnterSelect={false}
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <label
            htmlFor="rr-from"
            className="shrink-0 text-[12px] font-medium text-[#171717]"
          >
            From :
          </label>
          <div className="w-36">
            <CustomDatePicker
              id="rr-from"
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
            htmlFor="rr-to"
            className="shrink-0 text-[12px] font-medium text-[#171717]"
          >
            To :
          </label>
          <div className="w-36">
            <CustomDatePicker
              id="rr-to"
              ariaLabel="To Date"
              value={toDate}
              onChange={handleToDateChange}
              placeholder="To date"
              compact
            />
          </div>
        </div>

        <div className="ml-auto hidden items-center gap-2 text-[11px] text-[#52525b] xl:flex">
          <span>
            Billed:{" "}
            <span className="font-medium text-[#171717]">
              ₹{billTotals.billed.toFixed(2)}
            </span>
          </span>
          <span className="text-[#cbd5e1]">|</span>
          <span>
            Net Diff:{" "}
            <span
              className={`font-medium ${
                periodNetBalance > 0 ? "text-[#b45309]" : "text-[#047857]"
              }`}
            >
              ₹{periodNetBalance.toFixed(2)}
            </span>
          </span>
        </div>
      </div>

      {/* Main ERP Gray Grid Container */}
      <div className="mx-2 mt-2 flex min-h-0 flex-1 flex-col overflow-hidden border border-[#64748b] bg-[#9ca3af] print:mx-0 print:mt-2 print:overflow-visible print:border-[#d4d4d8] print:bg-white">
        {activeTab === "bills" ? (
          <div className="min-h-0 flex-1 overflow-auto print:overflow-visible">
            <table className="w-full min-w-[780px] border-collapse bg-white text-left">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
                  <th className="w-12 border-r border-[#94a3b8] px-2 py-1.5 text-[12px] font-medium">
                    Sno
                  </th>
                  <th className="border-r border-[#94a3b8] px-2.5 py-1.5 text-[12px] font-medium">
                    Bill No
                  </th>
                  <th className="border-r border-[#94a3b8] px-2.5 py-1.5 text-[12px] font-medium">
                    Bill Date
                  </th>
                  <th className="border-r border-[#94a3b8] px-2.5 py-1.5 text-[12px] font-medium">
                    Party / Licensee Name
                  </th>
                  <th className="border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[12px] font-medium">
                    Rec Wt (g)
                  </th>
                  <th className="border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[12px] font-medium">
                    Rec Pcs
                  </th>
                  <th className="border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[12px] font-medium">
                    Rej Pcs
                  </th>
                  <th className="px-2.5 py-1.5 text-right text-[12px] font-medium">
                    Net Amount
                  </th>
                </tr>
              </thead>
              <tbody>
                {loadingState ? (
                  Array.from({ length: 5 }).map((_, idx) => (
                    <tr
                      key={`hb-skel-${idx}`}
                      className="border-b border-[#cbd5e1] bg-white"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/35 px-2 py-1.5 text-[11.5px] text-[#64748b]">
                        {idx + 1}
                      </td>
                      {Array.from({ length: 7 }).map((__, colIdx) => (
                        <td
                          key={`hb-skel-${idx}-${colIdx}`}
                          className="border-r border-[#cbd5e1] px-2.5 py-1.5 last:border-r-0"
                        >
                          <div className="h-3.5 w-16 rounded bg-[#e2e8f0]" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : displayedHallmarkBills.length === 0 ? (
                  <tr className="border-b border-[#64748b] bg-white">
                    <td
                      colSpan={8}
                      className="px-4 py-6 text-center text-[12px] text-[#64748b]"
                    >
                      No hallmarking bills found for the selected criteria.
                    </td>
                  </tr>
                ) : (
                  displayedHallmarkBills.map((bill, idx) => (
                    <tr
                      key={bill.id}
                      className="border-b border-[#cbd5e1] bg-white transition-colors hover:bg-[#fefce8]"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/25 px-2 py-1.5 text-[12px] text-[#334155]">
                        {idx + 1}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] font-medium text-[#171717]">
                        {bill.billNo}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] text-[#334155]">
                        {formatDateReadable(bill.billDate)}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] font-medium text-[#171717]">
                        {bill.partyName || "—"}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-right text-[12px] tabular-nums text-[#334155]">
                        {bill.recWeight.toFixed(3)}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-right text-[12px] tabular-nums text-[#334155]">
                        {bill.recPieces}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-right text-[12px] tabular-nums text-[#52525b]">
                        {bill.rejectedPcs}
                      </td>
                      <td className="bg-[#c7f5f5]/55 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#047857]">
                        {bill.netAmount.toFixed(2)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto print:overflow-visible">
            <table className="w-full min-w-[960px] border-collapse bg-white text-left">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
                  <th className="w-12 border-r border-[#94a3b8] px-2 py-1.5 text-[12px] font-medium">
                    Sno
                  </th>
                  <th className="w-24 border-r border-[#94a3b8] px-2.5 py-1.5 text-[12px] font-medium">
                    Entry No
                  </th>
                  <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-[12px] font-medium">
                    Date
                  </th>
                  <th className="w-32 border-r border-[#94a3b8] px-2.5 py-1.5 text-[12px] font-medium">
                    Group Name
                  </th>
                  <th className="min-w-[180px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[12px] font-medium">
                    Ledger Name
                  </th>
                  <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[12px] font-medium">
                    RTGS
                  </th>
                  <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[12px] font-medium">
                    Paid Cash
                  </th>
                  <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[12px] font-medium">
                    Discount
                  </th>
                  <th className="min-w-[160px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[12px] font-medium">
                    Description
                  </th>
                  <th className="w-24 px-2.5 py-1.5 text-[12px] font-medium">
                    Paid Type
                  </th>
                </tr>
              </thead>

              <tbody>
                {loadingState ? (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr
                      key={`rr-skel-${idx}`}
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
                        <div className="h-3.5 w-20 rounded bg-[#e2e8f0]" />
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                        <div className="h-3.5 w-28 rounded bg-[#e2e8f0]" />
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/60 px-2.5 py-1.5" />
                      <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/60 px-2.5 py-1.5" />
                      <td className="border-r border-[#cbd5e1] bg-[#c7f5f5]/60 px-2.5 py-1.5" />
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5" />
                      <td className="px-2.5 py-1.5" />
                    </tr>
                  ))
                ) : displayedRows.length === 0 ? (
                  <tr className="border-b border-[#64748b] bg-white">
                    <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-2 text-[12px] text-[#334155]" />
                    <td
                      colSpan={4}
                      className="border-r border-[#cbd5e1] px-3 py-2 text-[12px] text-[#64748b]"
                    >
                      No receipt entries found for the selected Group, Ledger,
                      and Date range.
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/60 px-2.5 py-2" />
                    <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/60 px-2.5 py-2" />
                    <td className="border-r border-[#cbd5e1] bg-[#c7f5f5]/60 px-2.5 py-2" />
                    <td className="border-r border-[#cbd5e1] px-2.5 py-2" />
                    <td className="px-2.5 py-2" />
                  </tr>
                ) : (
                  displayedRows.map((row, idx) => (
                    <tr
                      key={row.id}
                      className="border-b border-[#cbd5e1] bg-white transition-colors hover:bg-[#fefce8]"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/30 px-2 py-1.5 text-[12px] text-[#334155]">
                        {idx + 1}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] font-medium text-[#171717]">
                        {row.entryNo}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] text-[#334155]">
                        {formatDateReadable(row.entryDate)}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] text-[#334155]">
                        {row.groupName}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] font-medium text-[#171717]">
                        {row.ledgerName}
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/75 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#1e1b4b]">
                        {row.rtgsAmount > 0 ? row.rtgsAmount.toFixed(2) : ""}
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/75 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#881337]">
                        {row.paidCashAmount > 0
                          ? row.paidCashAmount.toFixed(2)
                          : ""}
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#c7f5f5]/75 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#164e63]">
                        {row.discount > 0 ? row.discount.toFixed(2) : ""}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] text-[#475569]">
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
        )}
      </div>

      {/* Bottom Total Footer Bar matching screenshot */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 bg-[#f4f4f6] px-4 py-2 print:border-t print:border-[#d4d4d8] print:bg-white">
        <div className="flex items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={handleResetFilters}
            className="inline-flex h-7 min-w-[82px] cursor-pointer items-center justify-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0]"
          >
            Cancel
          </button>
          <Link
            href="/crm/receipt"
            className="inline-flex h-7 items-center rounded-sm border border-[#18a957]/40 bg-[#ecfdf5] px-3 text-[11.5px] font-medium text-[#047857] hover:bg-[#d1fae5]"
          >
            + New Receipt
          </Link>
        </div>

        {activeTab === "bills" ? (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <span className="text-[12px] font-medium uppercase tracking-[0.03em] text-[#b91c1c]">
              &#10132; BILL TOTAL :
            </span>
            <div className="flex h-7 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-2 text-[12px] font-medium tabular-nums text-[#171717]">
              {billTotals.recWeight.toFixed(3)} g
            </div>
            <div className="flex h-7 w-20 items-center justify-end rounded-xs border border-[#64748b] bg-white px-2 text-[12px] font-medium tabular-nums text-[#171717]">
              {billTotals.recPieces} pcs
            </div>
            <div className="flex h-7 w-28 items-center justify-end rounded-xs border border-[#64748b] bg-[#c7f5f5] px-2 text-[12.5px] font-medium tabular-nums text-[#047857]">
              {billTotals.billed.toFixed(2)}
            </div>
          </div>
        ) : (
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[12px] font-medium uppercase tracking-[0.03em] text-[#b91c1c]">
              &#10132; TOTAL :
            </span>
            <div
              title="RTGS Total"
              className="flex h-7 w-28 items-center justify-end rounded-xs border border-[#64748b] bg-[#c7c7f5] px-2 text-[12px] font-medium tabular-nums text-[#1e1b4b]"
            >
              {totals.rtgs > 0 || displayedRows.length > 0
                ? totals.rtgs.toFixed(2)
                : ""}
            </div>
            <div
              title="Paid Cash Total"
              className="flex h-7 w-28 items-center justify-end rounded-xs border border-[#64748b] bg-[#f5c7cb] px-2 text-[12px] font-medium tabular-nums text-[#881337]"
            >
              {totals.paidCash > 0 || displayedRows.length > 0
                ? totals.paidCash.toFixed(2)
                : ""}
            </div>
            <div
              title="Discount Total"
              className="flex h-7 w-28 items-center justify-end rounded-xs border border-[#64748b] bg-[#c7f5f5] px-2 text-[12px] font-medium tabular-nums text-[#164e63]"
            >
              {totals.discount > 0 || displayedRows.length > 0
                ? totals.discount.toFixed(2)
                : ""}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
