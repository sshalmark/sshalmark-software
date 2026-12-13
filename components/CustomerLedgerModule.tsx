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

type BillStatusFilter = "All" | "Paid" | "Partial" | "Not Paid";
type CustomerBillStatus = "Paid" | "Partial" | "Not Paid";
type CustomerBillType = "Hallmarking" | "Test Certificate" | "Cash Bill";

interface LedgerCustomerBill {
  id: string;
  billType: CustomerBillType;
  billNo: string;
  billDate: string;
  recWeight: number;
  recPieces: number;
  rejectedPcs: number;
  billAmount: number;
  paidAmount: number;
  pendingAmount: number;
  status: CustomerBillStatus;
  createdAtMs: number;
}

interface CustomerLedgerFetchResult {
  entries: RawLedgerEntry[];
  bills: LedgerCustomerBill[];
  totalDiscount: number;
  receiptCount: number;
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

function allocateCustomerBillsFifo(
  rawBills: Array<{
    id: string;
    billType: CustomerBillType;
    billNo: string;
    billDate: string;
    recWeight: number;
    recPieces: number;
    rejectedPcs: number;
    billAmount: number;
    directPaid: number;
    createdAtMs: number;
  }>,
  receiptPool: number
): LedgerCustomerBill[] {
  const sortedAsc = [...rawBills].sort((a, b) => {
    const cmp = a.billDate.localeCompare(b.billDate);
    if (cmp !== 0) return cmp;
    return a.createdAtMs - b.createdAtMs;
  });

  let remainingPool = roundTwo(Math.max(0, receiptPool));

  const allocatedAsc: LedgerCustomerBill[] = sortedAsc.map((bill) => {
    const direct = roundTwo(Math.min(bill.billAmount, Math.max(0, bill.directPaid)));
    const remainingAfterDirect = roundTwo(Math.max(0, bill.billAmount - direct));
    const fromPool =
      remainingAfterDirect > 0 && remainingPool > 0
        ? roundTwo(Math.min(remainingAfterDirect, remainingPool))
        : 0;
    remainingPool = roundTwo(Math.max(0, remainingPool - fromPool));

    const paidAmount = roundTwo(direct + fromPool);
    const pendingAmount = roundTwo(Math.max(0, bill.billAmount - paidAmount));

    let status: CustomerBillStatus = "Not Paid";
    if (bill.billAmount <= 0 || pendingAmount <= 0.01) {
      status = "Paid";
    } else if (paidAmount > 0.01) {
      status = "Partial";
    }

    return {
      id: bill.id,
      billType: bill.billType,
      billNo: bill.billNo,
      billDate: bill.billDate,
      recWeight: bill.recWeight,
      recPieces: bill.recPieces,
      rejectedPcs: bill.rejectedPcs,
      billAmount: bill.billAmount,
      paidAmount,
      pendingAmount,
      status,
      createdAtMs: bill.createdAtMs,
    };
  });

  return allocatedAsc.reverse();
}

async function fetchCustomerLedgerData(
  customerId: string,
  mode: LedgerMode,
  toDate: string
): Promise<CustomerLedgerFetchResult> {
  if (mode === "cash-customer") {
    const [cbSnap, rcSnap, crSnap, opSnap] = await Promise.all([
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
      serverGetDocs(
        query(
          collection(db, "customerOpenings"),
          where("customerId", "==", customerId)
        ),
        "customerOpenings:cashLedger"
      ),
    ]);

    const entries: RawLedgerEntry[] = [];
    const rawBills: Parameters<typeof allocateCustomerBillsFifo>[0] = [];
    let receiptPool = 0;
    let totalDiscount = 0;
    let receiptCount = 0;

    for (const docSnap of opSnap.docs) {
      const d = docSnap.data();
      const opDate = String(d.openingDate ?? "").trim();
      if (toDate && opDate && opDate > toDate) continue;
      const amt = roundTwo(Number(d.amount ?? 0));
      const billType = String(d.billType ?? "Opening").trim();
      entries.push({
        id: `op-${docSnap.id}`,
        date: opDate,
        entryNo: "OPENING",
        particulars: `Opening Balance (${billType})`,
        jama: 0,
        kharchu: amt,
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
      const billDate = String(d.billDate ?? "");
      const billNo = String(d.billNo ?? "");
      const createdAtMs = extractCreatedAtMs(d.createdAt);

      entries.push({
        id: `cb-${docSnap.id}`,
        date: billDate,
        entryNo: billNo,
        particulars: narration
          ? `Cash Bill (${paymentType}) · ${narration}`
          : `Cash Bill (${paymentType})`,
        jama: paidOnBill,
        kharchu: finalAmt,
        createdAtMs,
      });

      rawBills.push({
        id: `cb-${docSnap.id}`,
        billType: "Cash Bill",
        billNo,
        billDate,
        recWeight: roundTwo(Number(d.totalWeight ?? 0)),
        recPieces: Math.round(Number(d.noOfItems ?? 0)),
        rejectedPcs: 0,
        billAmount: finalAmt,
        directPaid: paidOnBill,
        createdAtMs,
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

      const amt = roundTwo(paidCash + discount);
      receiptPool += amt;
      totalDiscount += discount;
      receiptCount += 1;

      entries.push({
        id: `rc-${docSnap.id}`,
        date: String(d.entryDate ?? ""),
        entryNo: String(d.entryNo ?? ""),
        particulars: detailParts.join(" · "),
        jama: amt,
        kharchu: 0,
        createdAtMs: extractCreatedAtMs(d.createdAt),
      });
    }

    for (const docSnap of crSnap.docs) {
      const d = docSnap.data();
      const discount = roundTwo(Number(d.discount ?? 0));
      const amount = roundTwo(
        Number(d.amount ?? d.paidCash ?? 0) + discount
      );
      const desc = String(d.description ?? d.narration ?? "").trim();
      receiptPool += amount;
      totalDiscount += discount;
      receiptCount += 1;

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

    entries.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return a.createdAtMs - b.createdAtMs;
    });

    return {
      entries,
      bills: allocateCustomerBillsFifo(rawBills, receiptPool),
      totalDiscount: roundTwo(totalDiscount),
      receiptCount,
    };
  }

  const [hbSnap, tcSnap, cbSnap, rcSnap, opSnap] = await Promise.all([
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
    serverGetDocs(
      query(
        collection(db, "customerOpenings"),
        where("customerId", "==", customerId)
      ),
      "customerOpenings:ledger"
    ),
  ]);

  const entries: RawLedgerEntry[] = [];
  const rawBills: Parameters<typeof allocateCustomerBillsFifo>[0] = [];
  let receiptPool = 0;
  let totalDiscount = 0;
  let receiptCount = 0;

  for (const docSnap of opSnap.docs) {
    const d = docSnap.data();
    const opDate = String(d.openingDate ?? "").trim();
    if (toDate && opDate && opDate > toDate) continue;
    const amt = roundTwo(Number(d.amount ?? 0));
    const billType = String(d.billType ?? "Opening").trim();
    entries.push({
      id: `op-${docSnap.id}`,
      date: opDate,
      entryNo: "OPENING",
      particulars: `Opening Balance (${billType})`,
      jama: 0,
      kharchu: amt,
      createdAtMs: extractCreatedAtMs(d.createdAt),
    });
  }

  for (const docSnap of hbSnap.docs) {
    const d = docSnap.data();
    const narration = String(d.narration ?? "").trim();
    const billDate = String(d.billDate ?? "");
    const billNo = String(d.billNo ?? "");
    const netAmount = roundTwo(Number(d.netAmount ?? 0));
    const createdAtMs = extractCreatedAtMs(d.createdAt);

    entries.push({
      id: `hb-${docSnap.id}`,
      date: billDate,
      entryNo: billNo,
      particulars: narration
        ? `Hallmarking Bill · ${narration}`
        : "Hallmarking Bill",
      jama: 0,
      kharchu: netAmount,
      createdAtMs,
    });

    rawBills.push({
      id: `hb-${docSnap.id}`,
      billType: "Hallmarking",
      billNo,
      billDate,
      recWeight: roundTwo(Number(d.totalRecWeight ?? 0)),
      recPieces: Math.round(Number(d.totalRecPieces ?? 0)),
      rejectedPcs: Math.round(Number(d.totalRejectedPcs ?? 0)),
      billAmount: netAmount,
      directPaid: 0,
      createdAtMs,
    });
  }

  for (const docSnap of tcSnap.docs) {
    const d = docSnap.data();
    const narration = String(d.narration ?? "").trim();
    const billDate = String(d.billDate ?? "");
    const billNo = String(d.billNo ?? "");
    const finalAmount = roundTwo(Number(d.finalAmount ?? 0));
    const createdAtMs = extractCreatedAtMs(d.createdAt);

    entries.push({
      id: `tc-${docSnap.id}`,
      date: billDate,
      entryNo: billNo,
      particulars: narration
        ? `Test Certificate Bill · ${narration}`
        : "Test Certificate Bill",
      jama: 0,
      kharchu: finalAmount,
      createdAtMs,
    });

    rawBills.push({
      id: `tc-${docSnap.id}`,
      billType: "Test Certificate",
      billNo,
      billDate,
      recWeight: roundTwo(Number(d.totalWeight ?? 0)),
      recPieces: 0,
      rejectedPcs: 0,
      billAmount: finalAmount,
      directPaid: 0,
      createdAtMs,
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
    const billDate = String(d.billDate ?? "");
    const billNo = String(d.billNo ?? "");
    const createdAtMs = extractCreatedAtMs(d.createdAt);

    entries.push({
      id: `cb-${docSnap.id}`,
      date: billDate,
      entryNo: billNo,
      particulars: narration
        ? `Cash Bill (${paymentType}) · ${narration}`
        : `Cash Bill (${paymentType})`,
      jama: paidOnBill,
      kharchu: finalAmt,
      createdAtMs,
    });

    rawBills.push({
      id: `cb-${docSnap.id}`,
      billType: "Cash Bill",
      billNo,
      billDate,
      recWeight: roundTwo(Number(d.totalWeight ?? 0)),
      recPieces: Math.round(Number(d.noOfItems ?? 0)),
      rejectedPcs: 0,
      billAmount: finalAmt,
      directPaid: paidOnBill,
      createdAtMs,
    });
  }

  for (const docSnap of rcSnap.docs) {
    const d = docSnap.data();
    const paidCash = roundTwo(Number(d.paidCash ?? 0));
    const discount = roundTwo(Number(d.discount ?? 0));
    const modeName = String(d.paymentMode ?? "Cash");
    const desc = String(d.description ?? "").trim();

    const detailParts = [`Receipt (${modeName})`];
    if (discount > 0) detailParts.push(`Disc: ₹${discount.toFixed(2)}`);
    if (desc) detailParts.push(desc);

    const amt = roundTwo(paidCash + discount);
    receiptPool += amt;
    totalDiscount += discount;
    receiptCount += 1;

    entries.push({
      id: `rc-${docSnap.id}`,
      date: String(d.entryDate ?? ""),
      entryNo: String(d.entryNo ?? ""),
      particulars: detailParts.join(" · "),
      jama: amt,
      kharchu: 0,
      createdAtMs: extractCreatedAtMs(d.createdAt),
    });
  }

  entries.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.createdAtMs - b.createdAtMs;
  });

  return {
    entries,
    bills: allocateCustomerBillsFifo(rawBills, receiptPool),
    totalDiscount: roundTwo(totalDiscount),
    receiptCount,
  };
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
  const [customerBills, setCustomerBills] = useState<LedgerCustomerBill[]>([]);
  const [totalDiscountAllowed, setTotalDiscountAllowed] = useState(0);
  const [receiptCount, setReceiptCount] = useState(0);
  const [billStatusFilter, setBillStatusFilter] =
    useState<BillStatusFilter>("All");
  const [viewTab, setViewTab] = useState<"statement" | "bills">("statement");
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
      setCustomerBills([]);
      setTotalDiscountAllowed(0);
      setReceiptCount(0);
      return;
    }
    setIsLoadingLedger(true);
    try {
      const result = await fetchCustomerLedgerData(
        selectedCustomerId,
        mode,
        effectiveToDate
      );
      setRawEntries(result.entries);
      setCustomerBills(result.bills);
      setTotalDiscountAllowed(result.totalDiscount);
      setReceiptCount(result.receiptCount);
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
        setCustomerBills([]);
        setTotalDiscountAllowed(0);
        setReceiptCount(0);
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
    setCustomerBills([]);
    setTotalDiscountAllowed(0);
    setReceiptCount(0);
    setBillStatusFilter("All");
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

  const quickBillSummary = useMemo(() => {
    let billed = 0;
    let paid = 0;
    let pending = 0;
    let paidCount = 0;
    let partialCount = 0;
    let unpaidCount = 0;
    for (const b of customerBills) {
      billed += b.billAmount;
      paid += b.paidAmount;
      pending += b.pendingAmount;
      if (b.status === "Paid") paidCount += 1;
      else if (b.status === "Partial") partialCount += 1;
      else unpaidCount += 1;
    }
    return {
      billed: roundTwo(billed),
      paid: roundTwo(paid),
      pending: roundTwo(pending),
      paidCount,
      partialCount,
      unpaidCount,
    };
  }, [customerBills]);

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:h-auto print:overflow-visible print:bg-white">
      {/* Top ERP Window Title Bar with From / To Pickers */}
      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 py-1 text-white print:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            {isCashCustomerMode ? "CASH CUSTOMER LEDGER" : "LEDGER"}
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 md:inline-block">
            {isCashCustomerMode ? "Cash Bills & Collections" : "All Bills & Receipts"}
          </span>
        </div>

        {/* Center Date Filters inside Orange Header Bar */}
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <div className="flex items-center gap-1.5">
            <label htmlFor="cl-from" className="font-normal text-white/95">
              From :
            </label>
            <div className="w-36 text-[#171717]">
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
                compact
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="cl-to" className="font-normal text-white/95">
              To :
            </label>
            <div className="w-36 text-[#171717]">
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
                compact
              />
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleShow}
            disabled={isLoadingLedger}
            className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#f5d0a9] bg-white px-3 text-[11.5px] font-medium text-[#1e293b] shadow-2xs transition-colors hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isLoadingLedger ? "Loading..." : "Show"}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!ledgerId}
            className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25 disabled:cursor-not-allowed disabled:opacity-50"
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

      {/* Centered Single-Viewport ERP Panel */}
      <div className="mx-auto my-2 flex min-h-0 w-full max-w-[1060px] flex-1 flex-col overflow-hidden border border-[#64748b] bg-white shadow-xs print:my-0 print:max-w-none print:overflow-visible print:border-[#d4d4d8]">
      {/* Filter & Quick Analytics Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-[#cbd5e1] bg-white px-4 py-2 print:hidden">
        {/* Left Stacked Selectors: Group Name & Ledger Name */}
        <div className="flex flex-col gap-1.5 sm:min-w-[340px]">
          {!isCashCustomerMode && (
            <div className="flex items-center gap-3">
              <label
                htmlFor="cl-group"
                className="w-24 shrink-0 text-[12px] font-medium text-[#171717]"
              >
                Group Name
              </label>
              <div className="min-w-0 flex-1">
                <SearchableSelect
                  id="cl-group"
                  ariaLabel="Group Name"
                  value={groupName}
                  onChange={handleGroupChange}
                  options={groupOptions}
                  placeholder="Select Group"
                  searchPlaceholder="Search group..."
                  compact
                  triggerClassName="bg-[#e0fbfc] rounded-xs border-[#94a3b8]"
                  advanceOnEnterSelect={false}
                />
              </div>
            </div>
          )}

          <div className="flex items-center gap-3">
            <label
              htmlFor="cl-ledger"
              className="w-24 shrink-0 text-[12px] font-medium text-[#171717]"
            >
              Ledger Name
            </label>
            <div className="min-w-0 flex-1">
              <SearchableSelect
                id="cl-ledger"
                ariaLabel="Ledger Name"
                value={ledgerId}
                onChange={handleLedgerChange}
                options={ledgerOptions}
                placeholder={
                  isLoadingCustomers
                    ? "Loading customers..."
                    : "Select Customer / Ledger"
                }
                searchPlaceholder="Search customer name..."
                emptyMessage="No customers found"
                allowClear
                compact
                triggerClassName="bg-[#e0fbfc] rounded-xs border-[#94a3b8]"
                advanceOnEnterSelect={false}
              />
            </div>
          </div>
        </div>

        {/* Middle: Opening Amt */}
        <div className="flex items-center gap-2 text-[12px]">
          <span className="font-medium text-[#171717]">Opening Amt :</span>
          <span className="min-w-[90px] font-medium tabular-nums text-[#1e3a8a]">
            {ledgerId ? `₹ ${formatBalanceWithTag(openingAmt)}` : "—"}
          </span>
        </div>

        {/* Right: Statement vs Bills & Analytics Switch + Compact Status Counters */}
        <div className="flex flex-wrap items-center gap-2">
          {ledgerId && (
            <div className="hidden items-center gap-1.5 text-[11px] xl:flex">
              <span className="rounded border border-[#e2e8f0] bg-[#f8fafc] px-2 py-0.5 text-[#334155]">
                Billed:{" "}
                <span className="font-medium text-[#171717]">
                  ₹{quickBillSummary.billed.toFixed(0)}
                </span>
              </span>
              <span className="rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 py-0.5 text-[#047857]">
                Paid ({quickBillSummary.paidCount}): ₹
                {quickBillSummary.paid.toFixed(0)}
              </span>
              <span className="rounded border border-[#fecaca] bg-[#fef2f2] px-2 py-0.5 text-[#b91c1c]">
                Due ({quickBillSummary.partialCount + quickBillSummary.unpaidCount}
                ): ₹{quickBillSummary.pending.toFixed(0)}
              </span>
            </div>
          )}

          <div className="inline-flex rounded border border-[#cbd5e1] bg-[#f1f5f9] p-0.5 text-[11.5px]">
            <button
              type="button"
              onClick={() => setViewTab("statement")}
              className={`cursor-pointer rounded-xs px-2.5 py-1 transition-colors ${
                viewTab === "statement"
                  ? "bg-white font-medium text-[#171717] shadow-2xs"
                  : "font-normal text-[#64748b] hover:text-[#171717]"
              }`}
            >
              Cash Statement ({displayRows.length})
            </button>
            <button
              type="button"
              onClick={() => setViewTab("bills")}
              className={`cursor-pointer rounded-xs px-2.5 py-1 transition-colors ${
                viewTab === "bills"
                  ? "bg-white font-medium text-[#171717] shadow-2xs"
                  : "font-normal text-[#64748b] hover:text-[#171717]"
              }`}
            >
              Bills &amp; Analytics ({customerBills.length})
            </button>
          </div>
        </div>
      </div>

      {/* Main Single-Viewport Workspace Container */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-b border-[#64748b] bg-[#9ca3af] print:mt-2 print:overflow-visible print:border-[#d4d4d8] print:bg-white">
        {viewTab === "bills" ? (
          <div className="min-h-0 flex-1 space-y-3 overflow-auto bg-[#f8fafc] p-3 print:overflow-visible">
            {!ledgerId ? (
              <div className="flex h-full items-center justify-center rounded border border-[#e2e8f0] bg-white py-12 text-[12.5px] text-[#64748b]">
                Select a Ledger Name above to inspect Customer Analytics and
                Paid / Partial / Not Paid bills.
              </div>
            ) : (
              <>
                <CustomerAnalyticsSection
                  bills={customerBills}
                  totalDiscount={totalDiscountAllowed}
                  receiptCount={receiptCount}
                  closingBalance={closingBalance}
                  isLoading={isLoadingLedger}
                />
                <CustomerBillsStatusSection
                  bills={customerBills}
                  statusFilter={billStatusFilter}
                  onFilterChange={setBillStatusFilter}
                  isLoading={isLoadingLedger}
                />
              </>
            )}
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto print:overflow-visible">
            <table className="w-full min-w-[840px] border-collapse bg-white text-left">
              <thead className="sticky top-0 z-10">
                {/* Grouped "Cash" header spanning C.JAMA, C.KHARCHU, BALANCE */}
                <tr className="bg-white">
                  <th
                    colSpan={4}
                    className="border-b border-[#64748b] bg-white px-3 py-1"
                  />
                  <th
                    colSpan={3}
                    className="border border-[#64748b] bg-[#cdfaf8] px-3 py-1 text-center text-[12px] font-medium text-[#0f172a]"
                  >
                    Cash
                  </th>
                </tr>

                {/* Main Sky-Blue Column Headers */}
                <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
                  <th className="w-14 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                    SNO
                  </th>
                  <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                    DATE
                  </th>
                  <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                    ENTRY NO
                  </th>
                  <th className="min-w-[220px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                    PARTICULARS
                  </th>
                  <th className="w-32 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                    C.JAMA
                  </th>
                  <th className="w-32 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                    C.KHARCHU
                  </th>
                  <th className="w-36 px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                    BALANCE
                  </th>
                </tr>
              </thead>

              <tbody>
                {isLoadingLedger ? (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr
                      key={`cl-skel-${idx}`}
                      className="border-b border-[#cbd5e1] bg-white"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-1.5 text-[11.5px] text-[#334155]">
                        {idx + 1}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                        <div className="h-3.5 w-20 rounded bg-[#e2e8f0]" />
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                        <div className="h-3.5 w-14 rounded bg-[#e2e8f0]" />
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                        <div className="h-3.5 w-40 rounded bg-[#e2e8f0]" />
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/70 px-2.5 py-1.5" />
                      <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/70 px-2.5 py-1.5" />
                      <td className="bg-[#fef9c3]/80 px-2.5 py-1.5" />
                    </tr>
                  ))
                ) : !ledgerId ? (
                  <tr className="border-b border-[#64748b] bg-white">
                    <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-2" />
                    <td
                      colSpan={3}
                      className="border-r border-[#cbd5e1] px-3 py-2 text-[12px] text-[#64748b]"
                    >
                      Select a Ledger Name above to view chronological debit,
                      credit, and running balance entries.
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/70 px-2.5 py-2" />
                    <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/70 px-2.5 py-2" />
                    <td className="bg-[#fef9c3]/80 px-2.5 py-2" />
                  </tr>
                ) : displayRows.length === 0 ? (
                  <tr className="border-b border-[#64748b] bg-white">
                    <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-2" />
                    <td
                      colSpan={3}
                      className="border-r border-[#cbd5e1] px-3 py-2 text-[12px] text-[#64748b]"
                    >
                      No transactions found for{" "}
                      {selectedCustomer?.name ?? "this customer"} between{" "}
                      {formatDateReadable(fromDate)} and{" "}
                      {formatDateReadable(toDate)}.
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/70 px-2.5 py-2" />
                    <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/70 px-2.5 py-2" />
                    <td className="bg-[#fef9c3]/80 px-2.5 py-2" />
                  </tr>
                ) : (
                  displayRows.map((row, idx) => (
                    <tr
                      key={row.id}
                      className="border-b border-[#cbd5e1] bg-white transition-colors hover:bg-[#fefce8]"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/30 px-2 py-1.5 text-[12px] text-[#334155]">
                        {idx + 1}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] text-[#334155]">
                        {formatDateReadable(row.date)}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] font-medium text-[#171717]">
                        {row.entryNo || "—"}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] text-[#171717]">
                        {row.particulars}
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/75 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#047857]">
                        {row.jama > 0 ? row.jama.toFixed(2) : ""}
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/75 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#155e75]">
                        {row.kharchu > 0 ? row.kharchu.toFixed(2) : ""}
                      </td>
                      <td className="bg-[#fef9c3]/85 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#171717]">
                        {formatBalanceWithTag(row.balance)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Bottom Total & Closing Balance Footer Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 bg-white px-6 py-2 print:border-t print:border-[#d4d4d8]">
        <div className="flex items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex h-7 min-w-[96px] cursor-pointer items-center justify-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0]"
          >
            Cancel
          </button>
          <Link
            href={isCashCustomerMode ? "/transactions/cash-receipts" : "/crm/receipt"}
            className="inline-flex h-7 items-center rounded-sm border border-[#18a957]/40 bg-[#ecfdf5] px-3 text-[11.5px] font-medium text-[#047857] hover:bg-[#d1fae5]"
          >
            {isCashCustomerMode ? "+ New Cash Receipt" : "+ New Receipt"}
          </Link>
        </div>

        <div className="ml-auto flex flex-col gap-1.5">
          {/* Row 1: ➔ Total : [C.JAMA] [C.KHARCHU] */}
          <div className="flex items-center gap-2">
            <span className="w-24 text-right text-[12px] font-medium text-[#b91c1c]">
              &#10132; Total :
            </span>
            <div
              title="Total C.Jama"
              className="flex h-7 w-32 items-center justify-end rounded-xs border border-[#64748b] bg-[#cdfaf8] px-2 text-[12px] font-medium tabular-nums text-[#047857]"
            >
              {ledgerId ? totalJama.toFixed(2) : ""}
            </div>
            <div
              title="Total C.Kharchu"
              className="flex h-7 w-32 items-center justify-end rounded-xs border border-[#64748b] bg-[#cdfaf8] px-2 text-[12px] font-medium tabular-nums text-[#155e75]"
            >
              {ledgerId ? totalKharchu.toFixed(2) : ""}
            </div>
          </div>

          {/* Row 2: ➔ Balance : [Closing Balance] */}
          <div className="flex items-center gap-2">
            <span className="w-24 text-right text-[12px] font-medium text-[#b91c1c]">
              &#10132; Balance :
            </span>
            <div
              title="Closing Balance"
              className="flex h-7 w-32 items-center justify-end rounded-xs border border-[#64748b] bg-white px-2 text-[12.5px] font-medium tabular-nums text-[#171717]"
            >
              {ledgerId ? formatBalanceWithTag(closingBalance) : ""}
            </div>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}

function CustomerAnalyticsSection({
  bills,
  totalDiscount,
  receiptCount,
  closingBalance,
  isLoading,
}: {
  bills: LedgerCustomerBill[];
  totalDiscount: number;
  receiptCount: number;
  closingBalance: number;
  isLoading: boolean;
}) {
  const analytics = useMemo(() => {
    let totalBilled = 0;
    let totalPaid = 0;
    let totalPending = 0;
    let paidCount = 0;
    let partialCount = 0;
    let unpaidCount = 0;
    let totalRecWeight = 0;
    let totalRecPieces = 0;
    let totalRejectedPcs = 0;
    let hallmarkCount = 0;
    let testCertCount = 0;
    let cashBillCount = 0;

    for (const bill of bills) {
      totalBilled += bill.billAmount;
      totalPaid += bill.paidAmount;
      totalPending += bill.pendingAmount;
      totalRecWeight += bill.recWeight;
      totalRecPieces += bill.recPieces;
      totalRejectedPcs += bill.rejectedPcs;

      if (bill.status === "Paid") paidCount += 1;
      else if (bill.status === "Partial") partialCount += 1;
      else unpaidCount += 1;

      if (bill.billType === "Hallmarking") hallmarkCount += 1;
      else if (bill.billType === "Test Certificate") testCertCount += 1;
      else cashBillCount += 1;
    }

    const totalBills = bills.length;
    const collectionRate =
      totalBilled > 0
        ? Math.min(100, roundTwo((totalPaid / totalBilled) * 100))
        : 0;
    const avgBillValue = totalBills > 0 ? roundTwo(totalBilled / totalBills) : 0;
    const rejectionRate =
      totalRecPieces > 0
        ? roundTwo((totalRejectedPcs / totalRecPieces) * 100)
        : 0;

    return {
      totalBills,
      totalBilled: roundTwo(totalBilled),
      totalPaid: roundTwo(totalPaid),
      totalPending: roundTwo(totalPending),
      collectionRate,
      paidCount,
      partialCount,
      unpaidCount,
      totalRecWeight: roundTwo(totalRecWeight),
      totalRecPieces,
      totalRejectedPcs,
      hallmarkCount,
      testCertCount,
      cashBillCount,
      avgBillValue,
      rejectionRate,
    };
  }, [bills]);

  return (
    <section className="rounded-lg border border-[#e6e8eb] bg-white p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
            <SubMenuIcon name="barChart" className="h-3.5 w-3.5" />
          </span>
          <h2 className="text-[13.5px] font-medium text-[#171717]">
            Customer Analytics
          </h2>
          <span className="rounded border border-[#e4e4e7] bg-[#fafafa] px-2 py-0.5 text-[11px] text-[#52525b]">
            {analytics.totalBills}{" "}
            {analytics.totalBills === 1 ? "bill" : "bills"} · {receiptCount}{" "}
            {receiptCount === 1 ? "receipt" : "receipts"}
          </span>
        </div>

        <span className="text-[11.5px] text-[#6b7280]">
          Statement Net:{" "}
          <span className="font-medium text-[#171717]">
            ₹ {formatBalanceWithTag(closingBalance)}
          </span>
        </span>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={`cl-ana-skel-${i}`}
              className="h-20 rounded-md border border-[#f0f1f3] bg-[#fafafa]"
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {/* 1. Total Billed */}
          <div className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-3.5 py-2.5">
            <div className="text-[11px] font-normal text-[#6b7280]">
              Total Billed Value
            </div>
            <div className="mt-0.5 text-[15px] font-medium tabular-nums text-[#171717]">
              ₹ {analytics.totalBilled.toFixed(2)}
            </div>
            <div className="mt-1 text-[10.5px] text-[#71717a]">
              Avg ₹ {analytics.avgBillValue.toFixed(2)} / bill
            </div>
          </div>

          {/* 2. Total Received */}
          <div className="rounded-md border border-[#d1fae5] bg-[#ecfdf5]/55 px-3.5 py-2.5">
            <div className="text-[11px] font-normal text-[#047857]">
              Total Paid / Settled
            </div>
            <div className="mt-0.5 text-[15px] font-medium tabular-nums text-[#047857]">
              ₹ {analytics.totalPaid.toFixed(2)}
            </div>
            <div className="mt-1 text-[10.5px] text-[#059669]">
              {totalDiscount > 0
                ? `Incl. ₹ ${totalDiscount.toFixed(2)} disc`
                : `${receiptCount} payment ${receiptCount === 1 ? "entry" : "entries"}`}
            </div>
          </div>

          {/* 3. Pending Balance + Collection Rate */}
          <div className="rounded-md border border-[#fde68a] bg-[#fffbeb]/55 px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[11px] font-normal text-[#b45309]">
              <span>Pending Due</span>
              <span className="font-medium">{analytics.collectionRate}% paid</span>
            </div>
            <div className="mt-0.5 text-[15px] font-medium tabular-nums text-[#b45309]">
              ₹ {analytics.totalPending.toFixed(2)}
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#fef3c7]">
              <div
                className="h-full rounded-full bg-[#18a957] transition-all"
                style={{ width: `${analytics.collectionRate}%` }}
              />
            </div>
          </div>

          {/* 4. Paid / Partial / Not Paid Counts */}
          <div className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-3.5 py-2.5">
            <div className="text-[11px] font-normal text-[#6b7280]">
              Bill Payment Status
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] font-medium">
              <span className="rounded border border-[#bbf7d0] bg-[#ecfdf5] px-1.5 py-0.5 text-[#047857]">
                Paid: {analytics.paidCount}
              </span>
              <span className="rounded border border-[#fde68a] bg-[#fffbeb] px-1.5 py-0.5 text-[#b45309]">
                Partial: {analytics.partialCount}
              </span>
              <span className="rounded border border-[#fecaca] bg-[#fef2f2] px-1.5 py-0.5 text-[#b91c1c]">
                Not Paid: {analytics.unpaidCount}
              </span>
            </div>
            <div className="mt-1 text-[10.5px] text-[#71717a]">
              HM {analytics.hallmarkCount} · TC {analytics.testCertCount} · Cash{" "}
              {analytics.cashBillCount}
            </div>
          </div>

          {/* 5. Gold Weight & Pieces Analytics */}
          <div className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-3.5 py-2.5">
            <div className="text-[11px] font-normal text-[#6b7280]">
              Assaying &amp; Volume
            </div>
            <div className="mt-0.5 text-[15px] font-medium tabular-nums text-[#171717]">
              {analytics.totalRecWeight.toFixed(3)} g
            </div>
            <div className="mt-1 text-[10.5px] text-[#71717a]">
              Rec: {analytics.totalRecPieces} pcs · Rej:{" "}
              {analytics.totalRejectedPcs} ({analytics.rejectionRate}%)
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function CustomerBillsStatusSection({
  bills,
  statusFilter,
  onFilterChange,
  isLoading,
}: {
  bills: LedgerCustomerBill[];
  statusFilter: BillStatusFilter;
  onFilterChange: (next: BillStatusFilter) => void;
  isLoading: boolean;
}) {
  const counts = useMemo(() => {
    let paid = 0;
    let partial = 0;
    let notPaid = 0;
    for (const b of bills) {
      if (b.status === "Paid") paid += 1;
      else if (b.status === "Partial") partial += 1;
      else notPaid += 1;
    }
    return { all: bills.length, paid, partial, notPaid };
  }, [bills]);

  const filteredBills = useMemo(() => {
    if (statusFilter === "All") return bills;
    return bills.filter((b) => b.status === statusFilter);
  }, [bills, statusFilter]);

  const filterTotals = useMemo(() => {
    let amount = 0;
    let paid = 0;
    let pending = 0;
    for (const b of filteredBills) {
      amount += b.billAmount;
      paid += b.paidAmount;
      pending += b.pendingAmount;
    }
    return {
      amount: roundTwo(amount),
      paid: roundTwo(paid),
      pending: roundTwo(pending),
    };
  }, [filteredBills]);

  const tabs: Array<{ key: BillStatusFilter; label: string; count: number }> = [
    { key: "All", label: "All Bills", count: counts.all },
    { key: "Paid", label: "Paid", count: counts.paid },
    { key: "Partial", label: "Partial", count: counts.partial },
    { key: "Not Paid", label: "Not Paid", count: counts.notPaid },
  ];

  return (
    <section className="overflow-hidden rounded-lg border border-[#e6e8eb] bg-white print:rounded-none print:border-[#d4d4d8]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e6e8eb] bg-white px-4 py-2.5">
        <div className="flex items-center gap-2">
          <h2 className="text-[13.5px] font-medium text-[#171717]">
            Customer Bills Status (Paid / Not Paid)
          </h2>
        </div>

        <div className="inline-flex flex-wrap rounded-md border border-[#e4e4e7] bg-[#fafafa] p-0.5 text-[11.5px] print:hidden">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => onFilterChange(tab.key)}
              className={`cursor-pointer rounded px-2.5 py-1 font-medium transition-colors ${
                statusFilter === tab.key
                  ? "bg-white text-[#171717] shadow-xs"
                  : "text-[#6b7280] hover:text-[#171717]"
              }`}
            >
              {tab.label} ({tab.count})
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] border-collapse text-left">
          <thead>
            <tr className="border-b border-[#e6e8eb] bg-[#fafafa] text-[11.5px] font-medium text-[#52525b]">
              <th className="w-12 px-3.5 py-2 text-[#8b8d94]">SNo</th>
              <th className="border-l border-[#f0f1f3] px-3 py-2">Bill Type</th>
              <th className="border-l border-[#f0f1f3] px-3 py-2">Bill No</th>
              <th className="border-l border-[#f0f1f3] px-3 py-2">Date</th>
              <th className="border-l border-[#f0f1f3] px-3 py-2 text-right">
                Wt (g)
              </th>
              <th className="border-l border-[#f0f1f3] px-3 py-2 text-right">
                Pcs
              </th>
              <th className="border-l border-[#f0f1f3] px-3 py-2 text-right">
                Bill Amt
              </th>
              <th className="border-l border-[#bbf7d0] bg-[#ecfdf5]/70 px-3 py-2 text-right text-[#047857]">
                Paid Amt
              </th>
              <th className="border-l border-[#fde68a] bg-[#fffbeb]/80 px-3 py-2 text-right text-[#b45309]">
                Balance
              </th>
              <th className="border-l border-[#f0f1f3] px-3 py-2 text-center">
                Status
              </th>
            </tr>
          </thead>

          <tbody>
            {isLoading ? (
              Array.from({ length: 4 }).map((_, idx) => (
                <tr
                  key={`cbill-skel-${idx}`}
                  className="border-b border-[#f0f1f3] last:border-b-0"
                >
                  <td className="px-3.5 py-2.5 text-[12px] text-[#a1a1aa]">
                    {idx + 1}
                  </td>
                  {Array.from({ length: 9 }).map((__, colIdx) => (
                    <td
                      key={`cbill-skel-${idx}-${colIdx}`}
                      className="border-l border-[#f4f4f6] px-3 py-2.5"
                    >
                      <div className="h-3.5 w-16 rounded bg-[#f4f4f5]" />
                    </td>
                  ))}
                </tr>
              ))
            ) : filteredBills.length === 0 ? (
              <tr>
                <td
                  colSpan={10}
                  className="px-4 py-8 text-center text-[12.5px] font-normal text-[#8b8d94]"
                >
                  {bills.length === 0
                    ? "No bills found for this customer up to the selected To date."
                    : `No ${statusFilter.toLowerCase()} bills found for this customer.`}
                </td>
              </tr>
            ) : (
              filteredBills.map((bill, idx) => (
                <tr
                  key={bill.id}
                  className="border-b border-[#f0f1f3] transition-colors last:border-b-0 hover:bg-[#fafafa]"
                >
                  <td className="px-3.5 py-2 text-[12px] text-[#8b8d94]">
                    {idx + 1}
                  </td>
                  <td className="border-l border-[#f4f4f6] px-3 py-2 text-[12px] text-[#52525b]">
                    {bill.billType}
                  </td>
                  <td className="border-l border-[#f4f4f6] px-3 py-2 text-[12.5px] font-medium text-[#171717]">
                    {bill.billNo || "—"}
                  </td>
                  <td className="border-l border-[#f4f4f6] px-3 py-2 text-[12px] text-[#3f3f46]">
                    {formatDateReadable(bill.billDate)}
                  </td>
                  <td className="border-l border-[#f4f4f6] px-3 py-2 text-right text-[12px] tabular-nums text-[#3f3f46]">
                    {bill.recWeight > 0 ? bill.recWeight.toFixed(3) : "—"}
                  </td>
                  <td className="border-l border-[#f4f4f6] px-3 py-2 text-right text-[12px] tabular-nums text-[#3f3f46]">
                    {bill.recPieces > 0 ? bill.recPieces : "—"}
                  </td>
                  <td className="border-l border-[#f4f4f6] px-3 py-2 text-right text-[12.5px] font-medium tabular-nums text-[#171717]">
                    ₹ {bill.billAmount.toFixed(2)}
                  </td>
                  <td className="border-l border-[#bbf7d0] bg-[#ecfdf5]/35 px-3 py-2 text-right text-[12.5px] font-medium tabular-nums text-[#047857]">
                    ₹ {bill.paidAmount.toFixed(2)}
                  </td>
                  <td className="border-l border-[#fde68a] bg-[#fffbeb]/45 px-3 py-2 text-right text-[12.5px] font-medium tabular-nums text-[#b45309]">
                    ₹ {bill.pendingAmount.toFixed(2)}
                  </td>
                  <td className="border-l border-[#f4f4f6] px-3 py-2 text-center">
                    <span
                      className={`inline-flex rounded px-2 py-0.5 text-[11px] font-medium ${
                        bill.status === "Paid"
                          ? "border border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                          : bill.status === "Partial"
                            ? "border border-[#fde68a] bg-[#fffbeb] text-[#b45309]"
                            : "border border-[#fecaca] bg-[#fef2f2] text-[#b91c1c]"
                      }`}
                    >
                      {bill.status}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>

          {filteredBills.length > 0 && (
            <tfoot>
              <tr className="border-t border-[#e6e8eb] bg-[#fafafa] font-medium">
                <td
                  colSpan={6}
                  className="px-3.5 py-2 text-right text-[12px] text-[#52525b]"
                >
                  Filtered Bills Total ({filteredBills.length}):
                </td>
                <td className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12.5px] tabular-nums text-[#171717]">
                  ₹ {filterTotals.amount.toFixed(2)}
                </td>
                <td className="border-l border-[#bbf7d0] bg-[#ecfdf5] px-3 py-2 text-right text-[12.5px] tabular-nums text-[#047857]">
                  ₹ {filterTotals.paid.toFixed(2)}
                </td>
                <td className="border-l border-[#fde68a] bg-[#fffbeb] px-3 py-2 text-right text-[12.5px] tabular-nums text-[#b45309]">
                  ₹ {filterTotals.pending.toFixed(2)}
                </td>
                <td className="border-l border-[#f0f1f3] px-3 py-2" />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  );
}
