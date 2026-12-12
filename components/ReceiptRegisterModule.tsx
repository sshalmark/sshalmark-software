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
import { PrintIcon, SubMenuIcon } from "@/components/Icons";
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
            Receipt Register
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden rounded-md border border-[#bbf7d0] bg-[#ecfdf5] px-2.5 py-1 text-[11px] font-medium text-[#047857] sm:inline-flex">
            Hallmarking Bills Only
          </span>
          <span className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b]">
            {activeTab === "bills" ? "Bills" : "Receipts"}:{" "}
            <span className="font-medium text-[#171717]">
              {activeTab === "bills"
                ? displayedHallmarkBills.length
                : displayedRows.length}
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
              SS Halmark — Receipt Register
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

        {/* Selection Filter Bar */}
        <section className="rounded-lg border border-[#e6e8eb] bg-white p-4 print:hidden">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                <SubMenuIcon name="clipboardList" className="h-3.5 w-3.5" />
              </span>
              <h1 className="text-[13.5px] font-medium text-[#171717]">
                Receipt Register (Hallmarking Bills)
              </h1>
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-md border border-[#e4e4e7] bg-[#fafafa] p-0.5 text-[11.5px]">
                <button
                  type="button"
                  onClick={() => setActiveTab("receipts")}
                  className={`cursor-pointer rounded px-2.5 py-1 font-medium transition-colors ${
                    activeTab === "receipts"
                      ? "bg-white text-[#171717] shadow-xs"
                      : "text-[#6b7280] hover:text-[#171717]"
                  }`}
                >
                  Receipts ({displayedRows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("bills")}
                  className={`cursor-pointer rounded px-2.5 py-1 font-medium transition-colors ${
                    activeTab === "bills"
                      ? "bg-white text-[#171717] shadow-xs"
                      : "text-[#6b7280] hover:text-[#171717]"
                  }`}
                >
                  Hallmarking Bills ({displayedHallmarkBills.length})
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="flex flex-col gap-1">
              <label
                htmlFor="rr-group"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                Group Name
              </label>
              <SearchableSelect
                id="rr-group"
                ariaLabel="Group Name"
                value={groupName}
                onChange={handleGroupChange}
                options={groupOptions}
                placeholder="All Ledgers"
                searchPlaceholder="Search group..."
                advanceOnEnterSelect={false}
              />
            </div>

            <div className="flex flex-col gap-1 lg:col-span-2">
              <label
                htmlFor="rr-ledger"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                Ledger Name
              </label>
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
                advanceOnEnterSelect={false}
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="rr-from"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                From
              </label>
              <CustomDatePicker
                id="rr-from"
                ariaLabel="From Date"
                value={fromDate}
                onChange={handleFromDateChange}
                placeholder="From date"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="rr-to"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                To
              </label>
              <CustomDatePicker
                id="rr-to"
                ariaLabel="To Date"
                value={toDate}
                onChange={handleToDateChange}
                placeholder="To date"
              />
            </div>
          </div>
        </section>

        {/* Hallmarking Summary Strip */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-[#e6e8eb] bg-white px-3.5 py-2.5">
            <div className="text-[11px] font-normal text-[#6b7280]">
              Hallmarking Bills ({displayedHallmarkBills.length})
            </div>
            <div className="mt-0.5 text-[15px] font-medium tabular-nums text-[#171717]">
              ₹ {billTotals.billed.toFixed(2)}
            </div>
            <div className="mt-0.5 text-[10.5px] text-[#71717a]">
              {billTotals.recWeight.toFixed(3)} g · {billTotals.recPieces} pcs
            </div>
          </div>

          <div className="rounded-lg border border-[#e6e8eb] bg-white px-3.5 py-2.5">
            <div className="text-[11px] font-normal text-[#6b7280]">
              Collected (RTGS + Cash)
            </div>
            <div className="mt-0.5 text-[15px] font-medium tabular-nums text-[#047857]">
              ₹ {totals.grandTotal.toFixed(2)}
            </div>
            <div className="mt-0.5 text-[10.5px] text-[#71717a]">
              RTGS ₹ {totals.rtgs.toFixed(2)} · Cash ₹{" "}
              {totals.paidCash.toFixed(2)}
            </div>
          </div>

          <div className="rounded-lg border border-[#e6e8eb] bg-white px-3.5 py-2.5">
            <div className="text-[11px] font-normal text-[#6b7280]">
              Discount Allowed
            </div>
            <div className="mt-0.5 text-[15px] font-medium tabular-nums text-[#155e75]">
              ₹ {totals.discount.toFixed(2)}
            </div>
            <div className="mt-0.5 text-[10.5px] text-[#71717a]">
              {displayedRows.length}{" "}
              {displayedRows.length === 1 ? "receipt" : "receipts"}
            </div>
          </div>

          <div className="rounded-lg border border-[#e6e8eb] bg-white px-3.5 py-2.5">
            <div className="text-[11px] font-normal text-[#6b7280]">
              Period Net Difference
            </div>
            <div
              className={`mt-0.5 text-[15px] font-medium tabular-nums ${
                periodNetBalance > 0 ? "text-[#b45309]" : "text-[#047857]"
              }`}
            >
              ₹ {periodNetBalance.toFixed(2)}
            </div>
            <div className="mt-0.5 text-[10.5px] text-[#71717a]">
              Billed minus Collected &amp; Discount
            </div>
          </div>
        </section>

        {/* Register Data Table */}
        <section className="flex flex-1 flex-col overflow-hidden rounded-lg border border-[#e6e8eb] bg-white print:rounded-none print:border-[#d4d4d8]">
          {activeTab === "bills" ? (
            <div className="flex-1 overflow-x-auto">
              <table className="w-full min-w-[780px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                    <th className="w-12 px-3.5 py-2 text-[11.5px] font-medium text-[#8b8d94]">
                      Sno
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Bill No
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Bill Date
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Party / Licensee Name
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                      Rec Wt (g)
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                      Rec Pcs
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                      Rej Pcs
                    </th>
                    <th className="border-l border-[#bbf7d0] bg-[#ecfdf5]/70 px-3 py-2 text-right text-[12px] font-medium text-[#047857]">
                      Net Amount
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {loadingState ? (
                    Array.from({ length: 5 }).map((_, idx) => (
                      <tr
                        key={`hb-skel-${idx}`}
                        className="border-b border-[#f0f1f3] last:border-b-0"
                      >
                        <td className="px-3.5 py-2.5 text-[12px] text-[#a1a1aa]">
                          {idx + 1}
                        </td>
                        {Array.from({ length: 7 }).map((__, colIdx) => (
                          <td
                            key={`hb-skel-${idx}-${colIdx}`}
                            className="border-l border-[#f4f4f6] px-3 py-2.5"
                          >
                            <div className="h-3.5 w-20 rounded bg-[#f4f4f5]" />
                          </td>
                        ))}
                      </tr>
                    ))
                  ) : displayedHallmarkBills.length === 0 ? (
                    <tr>
                      <td
                        colSpan={8}
                        className="px-4 py-12 text-center text-[12.5px] font-normal text-[#8b8d94]"
                      >
                        No hallmarking bills found for the selected Group, Ledger, and Date range.
                      </td>
                    </tr>
                  ) : (
                    displayedHallmarkBills.map((bill, idx) => (
                      <tr
                        key={bill.id}
                        className="border-b border-[#f0f1f3] transition-colors last:border-b-0 hover:bg-[#fafafa]"
                      >
                        <td className="px-3.5 py-2.5 text-[12px] text-[#8b8d94]">
                          {idx + 1}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12.5px] font-medium text-[#171717]">
                          {bill.billNo}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                          {formatDateReadable(bill.billDate)}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12.5px] font-medium text-[#171717]">
                          {bill.partyName || "—"}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-right text-[12px] tabular-nums text-[#3f3f46]">
                          {bill.recWeight.toFixed(3)}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-right text-[12px] tabular-nums text-[#3f3f46]">
                          {bill.recPieces}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-right text-[12px] tabular-nums text-[#52525b]">
                          {bill.rejectedPcs}
                        </td>
                        <td className="border-l border-[#bbf7d0] bg-[#ecfdf5]/35 px-3 py-2.5 text-right text-[12.5px] font-medium tabular-nums text-[#047857]">
                          ₹ {bill.netAmount.toFixed(2)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t border-[#e6e8eb] bg-[#fafafa] font-medium">
                    <td colSpan={4} className="px-3.5 py-2.5 text-right text-[12px] uppercase tracking-[0.04em] text-[#52525b]">
                      TOTAL :
                    </td>
                    <td className="border-l border-[#f0f1f3] px-3 py-2.5 text-right text-[12px] tabular-nums text-[#171717]">
                      {billTotals.recWeight.toFixed(3)} g
                    </td>
                    <td className="border-l border-[#f0f1f3] px-3 py-2.5 text-right text-[12px] tabular-nums text-[#171717]">
                      {billTotals.recPieces}
                    </td>
                    <td className="border-l border-[#f0f1f3] px-3 py-2.5 text-right text-[12px] text-[#52525b]">
                      —
                    </td>
                    <td className="border-l border-[#bbf7d0] bg-[#ecfdf5]/70 px-3 py-2.5 text-right text-[12.5px] font-medium tabular-nums text-[#047857]">
                      ₹ {billTotals.billed.toFixed(2)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
          <div className="flex-1 overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                  <th className="w-12 px-3.5 py-2 text-[11.5px] font-medium text-[#8b8d94]">
                    Sno
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Entry No
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Date
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Group Name
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Ledger Name
                  </th>
                  <th className="border-l border-[#e0e7ff] bg-[#eef2ff]/70 px-3 py-2 text-right text-[12px] font-medium text-[#3730a3]">
                    RTGS
                  </th>
                  <th className="border-l border-[#fce7f3] bg-[#fdf2f8]/80 px-3 py-2 text-right text-[12px] font-medium text-[#9d174d]">
                    Paid Cash
                  </th>
                  <th className="border-l border-[#cffafe] bg-[#ecfeff]/80 px-3 py-2 text-right text-[12px] font-medium text-[#155e75]">
                    Discount
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Description
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Paid Type
                  </th>
                </tr>
              </thead>

              <tbody>
                {loadingState ? (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr
                      key={`rr-skel-${idx}`}
                      className="border-b border-[#f0f1f3] last:border-b-0"
                    >
                      <td className="px-3.5 py-2.5 text-[12px] text-[#a1a1aa]">
                        {idx + 1}
                      </td>
                      {Array.from({ length: 9 }).map((__, colIdx) => (
                        <td
                          key={`rr-skel-${idx}-${colIdx}`}
                          className="border-l border-[#f4f4f6] px-3 py-2.5"
                        >
                          <div className="h-3.5 w-20 rounded bg-[#f4f4f5]" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : displayedRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={10}
                      className="px-4 py-12 text-center text-[12.5px] font-normal text-[#8b8d94]"
                    >
                      No receipt entries found for the selected Group, Ledger, and Date range.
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
                        {row.entryNo}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                        {formatDateReadable(row.entryDate)}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                        {row.groupName}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12.5px] font-medium text-[#171717]">
                        {row.ledgerName}
                      </td>
                      <td className="border-l border-[#e0e7ff] bg-[#eef2ff]/40 px-3 py-2.5 text-right text-[12.5px] font-medium text-[#3730a3]">
                        {row.rtgsAmount > 0 ? row.rtgsAmount.toFixed(2) : "—"}
                      </td>
                      <td className="border-l border-[#fce7f3] bg-[#fdf2f8]/45 px-3 py-2.5 text-right text-[12.5px] font-medium text-[#9d174d]">
                        {row.paidCashAmount > 0
                          ? row.paidCashAmount.toFixed(2)
                          : "—"}
                      </td>
                      <td className="border-l border-[#cffafe] bg-[#ecfeff]/45 px-3 py-2.5 text-right text-[12.5px] font-medium text-[#155e75]">
                        {row.discount > 0 ? row.discount.toFixed(2) : "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#52525b]">
                        {row.description || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[11.5px]">
                        <span
                          className={`inline-flex rounded border px-2 py-0.5 font-medium ${
                            row.paidType === "RTGS"
                              ? "border-[#c7d2fe] bg-[#eef2ff] text-[#3730a3]"
                              : "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                          }`}
                        >
                          {row.paidType}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>

              {/* TOTAL Footer Row matching screenshot */}
              <tfoot>
                <tr className="border-t border-[#e6e8eb] bg-[#fafafa] font-medium">
                  <td colSpan={4} className="px-3.5 py-2.5 print:hidden">
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-3 text-[12px] font-normal text-[#3f3f46] hover:bg-[#f4f4f5]"
                    >
                      Reset
                    </button>
                  </td>
                  <td
                    colSpan={4}
                    className="hidden px-3.5 py-2.5 print:table-cell"
                  />
                  <td className="px-3 py-2.5 text-right text-[12px] font-medium uppercase tracking-[0.04em] text-[#52525b]">
                    TOTAL :
                  </td>
                  <td className="border-l border-[#e0e7ff] bg-[#eef2ff]/75 px-3 py-2.5 text-right text-[12.5px] font-medium text-[#3730a3]">
                    ₹ {totals.rtgs.toFixed(2)}
                  </td>
                  <td className="border-l border-[#fce7f3] bg-[#fdf2f8]/80 px-3 py-2.5 text-right text-[12.5px] font-medium text-[#9d174d]">
                    ₹ {totals.paidCash.toFixed(2)}
                  </td>
                  <td className="border-l border-[#cffafe] bg-[#ecfeff]/80 px-3 py-2.5 text-right text-[12.5px] font-medium text-[#155e75]">
                    ₹ {totals.discount.toFixed(2)}
                  </td>
                  <td
                    colSpan={2}
                    className="border-l border-[#f0f1f3] px-3 py-2.5 text-right text-[12px] text-[#52525b]"
                  >
                    Grand Total:{" "}
                    <span className="font-medium text-[#047857]">
                      ₹ {totals.grandTotal.toFixed(2)}
                    </span>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          )}
        </section>
      </main>
    </div>
  );
}
