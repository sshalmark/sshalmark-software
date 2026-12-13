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
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

interface CashLedgerRow {
  id: string;
  date: string;
  type: string;
  particulars: string;
  entryNo: string;
  ppJama: number;
  ppKarchu: number;
  jama: number;
  kharchu: number;
  cashWdr: number;
  cashDep: number;
  createdAtMs: number;
}

interface CashLedgerDisplayRow extends CashLedgerRow {
  ppClosing: number;
  closing: number;
}

interface BankLedgerRow {
  id: string;
  date: string;
  particulars: string;
  chequeCardNo: string;
  credit: number;
  debit: number;
  createdAtMs: number;
}

interface BankLedgerDisplayRow extends BankLedgerRow {
  closingBalance: number;
}

interface CreditBalanceRow {
  id: string;
  customerName: string;
  balanceAmt: number;
}

interface CustomerBase {
  id: string;
  name: string;
}

interface RawLedgerEvent {
  customerId: string;
  date: string;
  debit: number;
  credit: number;
}

interface CashBookDataset {
  cashEvents: CashLedgerRow[];
  bankEvents: BankLedgerRow[];
  customers: CustomerBase[];
  customerEvents: RawLedgerEvent[];
  huidTokens: Array<{ date: string; amount: number }>;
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

function mapCollectionDocs(
  snap: QueryDocumentSnapshot<DocumentData>[],
  handler: (docSnap: QueryDocumentSnapshot<DocumentData>) => void
) {
  for (const docSnap of snap) {
    handler(docSnap);
  }
}

async function fetchCashBookDataset(
  fromDate: string,
  toDate: string,
  includeFullOutstanding: boolean
): Promise<CashBookDataset> {
  const billRangeQuery = (colName: "hallmarkingBills" | "testCertificateBills") => {
    const ref = collection(db, colName);
    if (!includeFullOutstanding && fromDate && toDate) {
      return query(ref, where("billDate", ">=", fromDate), where("billDate", "<=", toDate));
    }
    if (toDate) {
      return query(ref, where("billDate", "<=", toDate));
    }
    return ref;
  };

  const [
    custSnap,
    cbSnap,
    rcSnap,
    crSnap,
    expSnap,
    bankSnap,
    hbSnap,
    tcSnap,
    huidSnap,
  ] = await Promise.all([
    serverGetDocs(
      query(collection(db, "customers"), orderBy("name", "asc")),
      "customers:cashBook"
    ),
    serverGetDocs(
      toDate
        ? query(collection(db, "cashBills"), where("billDate", "<=", toDate))
        : collection(db, "cashBills"),
      "cashBills:cashBook"
    ),
    serverGetDocs(
      toDate
        ? query(collection(db, "receipts"), where("entryDate", "<=", toDate))
        : collection(db, "receipts"),
      "receipts:cashBook"
    ),
    serverGetDocs(
      toDate
        ? query(collection(db, "cashReceipts"), where("entryDate", "<=", toDate))
        : collection(db, "cashReceipts"),
      "cashReceipts:cashBook"
    ),
    serverGetDocs(collection(db, "expenses"), "expenses:cashBook"),
    serverGetDocs(collection(db, "bankEntries"), "bankEntries:cashBook"),
    serverGetDocs(billRangeQuery("hallmarkingBills"), "hallmarkingBills:cashBook"),
    serverGetDocs(
      billRangeQuery("testCertificateBills"),
      "testCertificateBills:cashBook"
    ),
    serverGetDocs(
      fromDate && toDate
        ? query(
            collection(db, "huidTokens"),
            where("tokenDate", ">=", fromDate),
            where("tokenDate", "<=", toDate)
          )
        : toDate
          ? query(collection(db, "huidTokens"), where("tokenDate", "<=", toDate))
          : collection(db, "huidTokens"),
      "huidTokens:cashBook"
    ),
  ]);

  const customers: CustomerBase[] = custSnap.docs.map((d) => ({
    id: d.id,
    name: String(d.data().name ?? "").trim(),
  }));

  const cashEvents: CashLedgerRow[] = [];
  const bankEvents: BankLedgerRow[] = [];
  const customerEvents: RawLedgerEvent[] = [];
  const huidTokens: Array<{ date: string; amount: number }> = [];

  // 1. Cash Bills -> Cash / UPI inflows + customer ledger debit/credit
  mapCollectionDocs(cbSnap.docs, (docSnap) => {
    const d = docSnap.data();
    const date = String(d.billDate ?? "").trim();
    const entryNo = String(d.billNo ?? "").trim();
    const customerId = String(d.customerId ?? "").trim();
    const customerName = String(d.customerName ?? "Cash Customer").trim();
    const cashAmt = roundTwo(Number(d.cashAmount ?? 0));
    const upiAmt = roundTwo(Number(d.upiAmount ?? 0));
    const finalAmt = roundTwo(Number(d.finalAmount ?? 0));
    const paymentType = String(d.paymentType ?? "Cash").trim();
    const createdAtMs = extractCreatedAtMs(d.createdAt);

    if (cashAmt > 0 || upiAmt > 0) {
      cashEvents.push({
        id: `cb-${docSnap.id}`,
        date,
        type: paymentType ? `CASH BILL (${paymentType.toUpperCase()})` : "CASH BILL",
        particulars: customerName || "Cash Bill",
        entryNo,
        ppJama: upiAmt,
        ppKarchu: 0,
        jama: cashAmt,
        kharchu: 0,
        cashWdr: 0,
        cashDep: 0,
        createdAtMs,
      });
    }

    if (customerId) {
      customerEvents.push({
        customerId,
        date,
        debit: finalAmt,
        credit: roundTwo(cashAmt + upiAmt),
      });
    }
  });

  // 2. Receipts -> Cash goes to Cash Book, RTGS goes to Bank table
  mapCollectionDocs(rcSnap.docs, (docSnap) => {
    const d = docSnap.data();
    const date = String(d.entryDate ?? "").trim();
    const entryNo = String(d.entryNo ?? "").trim();
    const ledgerId = String(d.ledgerId ?? "").trim();
    const ledgerName = String(d.ledgerName ?? "Receipt").trim();
    const paidCash = roundTwo(Number(d.paidCash ?? 0));
    const discount = roundTwo(Number(d.discount ?? 0));
    const paymentMode = String(d.paymentMode ?? "Cash").trim();
    const accountNo = String(d.accountNo ?? "").trim();
    const description = String(d.description ?? "").trim();
    const createdAtMs = extractCreatedAtMs(d.createdAt);

    if (paidCash > 0) {
      if (paymentMode === "RTGS") {
        bankEvents.push({
          id: `rc-bank-${docSnap.id}`,
          date,
          particulars: description
            ? `${ledgerName} · ${description}`
            : `RTGS Receipt · ${ledgerName}`,
          chequeCardNo: accountNo || entryNo,
          credit: paidCash,
          debit: 0,
          createdAtMs,
        });
      } else {
        cashEvents.push({
          id: `rc-cash-${docSnap.id}`,
          date,
          type: "RECEIPT",
          particulars: description
            ? `${ledgerName} · ${description}`
            : ledgerName,
          entryNo,
          ppJama: 0,
          ppKarchu: 0,
          jama: paidCash,
          kharchu: 0,
          cashWdr: 0,
          cashDep: 0,
          createdAtMs,
        });
      }
    }

    if (ledgerId) {
      customerEvents.push({
        customerId: ledgerId,
        date,
        debit: 0,
        credit: roundTwo(paidCash + discount),
      });
    }
  });

  // 3. Cash Receipts -> Cash Book inflow
  mapCollectionDocs(crSnap.docs, (docSnap) => {
    const d = docSnap.data();
    const date = String(d.entryDate ?? d.receiptDate ?? "").trim();
    const entryNo = String(d.entryNo ?? d.receiptNo ?? "").trim();
    const customerId = String(d.customerId ?? d.ledgerId ?? "").trim();
    const luggageName = String(
      d.luggageName ?? d.customerName ?? d.ledgerName ?? "Cash Receipt"
    ).trim();
    const paidCash = roundTwo(Number(d.paidCash ?? d.amount ?? 0));
    const discount = roundTwo(Number(d.discount ?? 0));
    const paymentMode = String(d.paymentMode ?? "Cash").trim().toLowerCase();
    const createdAtMs = extractCreatedAtMs(d.createdAt);

    if (paidCash > 0) {
      const isUpi = paymentMode === "upi" || paymentMode === "phonepe";
      cashEvents.push({
        id: `cr-${docSnap.id}`,
        date,
        type: "CASH RECEIPT",
        particulars: luggageName,
        entryNo,
        ppJama: isUpi ? paidCash : 0,
        ppKarchu: 0,
        jama: isUpi ? 0 : paidCash,
        kharchu: 0,
        cashWdr: 0,
        cashDep: 0,
        createdAtMs,
      });
    }

    if (customerId) {
      customerEvents.push({
        customerId,
        date,
        debit: 0,
        credit: roundTwo(paidCash + discount),
      });
    }
  });

  // 4. Expenses / Journal Entries -> Cash Kharchu/Jama, PP Karchu/Jama, or Bank Debit
  mapCollectionDocs(expSnap.docs, (docSnap) => {
    const d = docSnap.data();
    const date = String(d.expenseDate ?? d.entryDate ?? d.date ?? "").trim();
    const entryNo = String(d.voucherNo ?? d.entryNo ?? "").trim();
    const particulars = String(
      d.ledgerName ?? d.expenseName ?? d.particulars ?? d.category ?? d.description ?? "Expense"
    ).trim();
    const debitAmt = roundTwo(
      Number(
        d.debitAmount ??
          (d.entryType === "credit" ? 0 : d.amount ?? d.paidAmount ?? 0)
      )
    );
    const creditAmt = roundTwo(
      Number(
        d.creditAmount ??
          (d.entryType === "credit" ? d.amount ?? d.paidAmount ?? 0 : 0)
      )
    );
    const amount = debitAmt > 0 ? debitAmt : creditAmt;
    const isCredit = creditAmt > 0 && debitAmt <= 0;
    const paymentMode = String(d.paymentMode ?? d.mode ?? "Cash")
      .trim()
      .toLowerCase();
    const refNo = String(d.chequeNo ?? d.referenceNo ?? entryNo).trim();
    const narrationNote = String(d.narration ?? d.description ?? "").trim();
    const displayParticulars = narrationNote
      ? `${particulars} · ${narrationNote}`
      : particulars;
    const createdAtMs = extractCreatedAtMs(d.createdAt);

    if (amount <= 0) return;

    if (
      paymentMode === "bank" ||
      paymentMode === "rtgs" ||
      paymentMode === "neft" ||
      paymentMode === "cheque" ||
      paymentMode === "card"
    ) {
      bankEvents.push({
        id: `exp-bank-${docSnap.id}`,
        date,
        particulars: `Journal · ${displayParticulars}`,
        chequeCardNo: refNo,
        credit: isCredit ? creditAmt : 0,
        debit: isCredit ? 0 : debitAmt,
        createdAtMs,
      });
    } else if (paymentMode === "upi" || paymentMode === "phonepe") {
      cashEvents.push({
        id: `exp-upi-${docSnap.id}`,
        date,
        type: isCredit ? "JOURNAL (PHONEPE)" : "EXPENSE (PHONEPE)",
        particulars: displayParticulars,
        entryNo,
        ppJama: isCredit ? creditAmt : 0,
        ppKarchu: isCredit ? 0 : debitAmt,
        jama: 0,
        kharchu: 0,
        cashWdr: 0,
        cashDep: 0,
        createdAtMs,
      });
    } else {
      cashEvents.push({
        id: `exp-cash-${docSnap.id}`,
        date,
        type: isCredit ? "JOURNAL (CASH)" : "EXPENSE",
        particulars: displayParticulars,
        entryNo,
        ppJama: 0,
        ppKarchu: 0,
        jama: isCredit ? creditAmt : 0,
        kharchu: isCredit ? 0 : debitAmt,
        cashWdr: 0,
        cashDep: 0,
        createdAtMs,
      });
    }
  });

  // 5. Bank Entries -> Bank Table + Cash Withdrawal / Cash Deposit reflection in Cash Book
  mapCollectionDocs(bankSnap.docs, (docSnap) => {
    const d = docSnap.data();
    const date = String(d.entryDate ?? d.date ?? "").trim();
    const entryNo = String(d.entryNo ?? "").trim();
    const bankName = String(d.bankName ?? "").trim();
    const rawParticulars = String(
      d.particulars ?? d.description ?? d.partyName ?? ""
    ).trim();
    const txnType = String(d.txnType ?? d.entryType ?? d.type ?? "")
      .trim()
      .toLowerCase();
    const chequeCardNo = String(
      d.chequeNo ?? d.cardNo ?? d.referenceNo ?? d.utrNo ?? entryNo
    ).trim();
    const credit = roundTwo(Number(d.credit ?? (txnType.includes("deposit") || txnType.includes("credit") ? d.amount ?? 0 : 0)));
    const debit = roundTwo(Number(d.debit ?? (txnType.includes("withdraw") || txnType.includes("debit") || txnType.includes("payment") ? d.amount ?? 0 : 0)));
    const createdAtMs = extractCreatedAtMs(d.createdAt);

    const label = [bankName, rawParticulars].filter(Boolean).join(" · ") || "Bank Entry";

    if (credit > 0 || debit > 0) {
      bankEvents.push({
        id: `bank-${docSnap.id}`,
        date,
        particulars: label,
        chequeCardNo,
        credit,
        debit,
        createdAtMs,
      });
    }

    if (txnType.includes("cash withdraw") || txnType === "wdr" || txnType === "cash wdr") {
      const amt = debit || credit;
      if (amt > 0) {
        cashEvents.push({
          id: `bank-wdr-${docSnap.id}`,
          date,
          type: "CASH WDR",
          particulars: label,
          entryNo,
          ppJama: 0,
          ppKarchu: 0,
          jama: amt,
          kharchu: 0,
          cashWdr: amt,
          cashDep: 0,
          createdAtMs,
        });
      }
    } else if (txnType.includes("cash deposit") || txnType === "dep" || txnType === "cash dep") {
      const amt = credit || debit;
      if (amt > 0) {
        cashEvents.push({
          id: `bank-dep-${docSnap.id}`,
          date,
          type: "CASH DEP",
          particulars: label,
          entryNo,
          ppJama: 0,
          ppKarchu: 0,
          jama: 0,
          kharchu: amt,
          cashWdr: 0,
          cashDep: amt,
          createdAtMs,
        });
      }
    }
  });

  // 6. Hallmarking Bills & Test Certificate Bills -> Customer Credit Balance tracking
  mapCollectionDocs(hbSnap.docs, (docSnap) => {
    const d = docSnap.data();
    const customerId = String(d.partyId ?? "").trim();
    const date = String(d.billDate ?? "").trim();
    const netAmount = roundTwo(Number(d.netAmount ?? 0));
    if (customerId && netAmount !== 0) {
      customerEvents.push({ customerId, date, debit: netAmount, credit: 0 });
    }
  });

  mapCollectionDocs(tcSnap.docs, (docSnap) => {
    const d = docSnap.data();
    const customerId = String(d.partyId ?? "").trim();
    const date = String(d.billDate ?? "").trim();
    const finalAmount = roundTwo(Number(d.finalAmount ?? 0));
    if (customerId && finalAmount !== 0) {
      customerEvents.push({ customerId, date, debit: finalAmount, credit: 0 });
    }
  });

  // 7. HUID Tokens
  mapCollectionDocs(huidSnap.docs, (docSnap) => {
    const d = docSnap.data();
    const date = String(d.tokenDate ?? "").trim();
    const amount = roundTwo(Number(d.amount ?? d.noOfItems ?? 0));
    huidTokens.push({ date, amount });
  });

  return {
    cashEvents,
    bankEvents,
    customers,
    customerEvents,
    huidTokens,
  };
}

export function CashBookModule() {
  const toast = useToast();

  // Filter & option state
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [cashPrintOnly, setCashPrintOnly] = useState(false);
  const [totalOutstanding, setTotalOutstanding] = useState(false);

  // Dataset & loading state
  const [dataset, setDataset] = useState<CashBookDataset>({
    cashEvents: [],
    bankEvents: [],
    customers: [],
    customerEvents: [],
    huidTokens: [],
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    const today = getTodayIso();
    let active = true;

    fetchCashBookDataset(today, today, false)
      .then((data) => {
        if (!active) return;
        setFromDate(today);
        setToDate(today);
        setDataset(data);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setFromDate(today);
        setToDate(today);
        toast.error(
          err instanceof Error ? err.message : "Failed to load Cash Book."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const handleShow = async (
    nextFrom = fromDate,
    nextTo = toDate,
    nextTotalOutstanding = totalOutstanding
  ) => {
    if (nextFrom && nextTo && nextFrom > nextTo) {
      toast.error("From date cannot be later than To date.");
      return;
    }

    setIsRefreshing(true);
    try {
      const fresh = await fetchCashBookDataset(
        nextFrom,
        nextTo,
        nextTotalOutstanding
      );
      setDataset(fresh);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to refresh Cash Book."
      );
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleFromDateChange = (nextFrom: string) => {
    setFromDate(nextFrom);
    if (nextFrom && toDate && nextFrom > toDate) {
      toast.error("From date cannot be later than To date.");
    }
  };

  const handleToDateChange = (nextTo: string) => {
    setToDate(nextTo);
    if (fromDate && nextTo && fromDate > nextTo) {
      toast.error("To date cannot be earlier than From date.");
    }
  };

  const handleReset = () => {
    const today = getTodayIso();
    setFromDate(today);
    setToDate(today);
    setCashPrintOnly(false);
    setTotalOutstanding(false);
    void handleShow(today, today, false);
    toast.info("Cash Book reset to today.");
  };

  // Compute Cash & UPI Opening, Rows, Running Closings, and Summary Totals
  const cashBookView = useMemo(() => {
    const sorted = [...dataset.cashEvents].sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return a.createdAtMs - b.createdAtMs;
    });

    let openingUpi = 0;
    let openingCash = 0;
    const inRange: CashLedgerRow[] = [];

    for (const ev of sorted) {
      if (fromDate && ev.date < fromDate) {
        openingUpi += ev.ppJama - ev.ppKarchu;
        openingCash += ev.jama - ev.kharchu;
        continue;
      }
      if (toDate && ev.date > toDate) continue;
      inRange.push(ev);
    }

    openingUpi = roundTwo(openingUpi);
    openingCash = roundTwo(openingCash);

    let runningUpi = openingUpi;
    let runningCash = openingCash;
    let totalPpJama = 0;
    let totalPpKarchu = 0;
    let totalJama = 0;
    let totalKharchu = 0;
    let totalCashWdr = 0;
    let totalCashDep = 0;

    const rows: CashLedgerDisplayRow[] = inRange.map((ev) => {
      runningUpi = roundTwo(runningUpi + ev.ppJama - ev.ppKarchu);
      runningCash = roundTwo(runningCash + ev.jama - ev.kharchu);
      totalPpJama += ev.ppJama;
      totalPpKarchu += ev.ppKarchu;
      totalJama += ev.jama;
      totalKharchu += ev.kharchu;
      totalCashWdr += ev.cashWdr;
      totalCashDep += ev.cashDep;

      return {
        ...ev,
        ppClosing: runningUpi,
        closing: runningCash,
      };
    });

    const huidInRange = dataset.huidTokens.filter((h) => {
      if (fromDate && h.date < fromDate) return false;
      if (toDate && h.date > toDate) return false;
      return true;
    });

    return {
      openingUpi,
      openingCash,
      rows,
      totals: {
        ppJama: roundTwo(totalPpJama),
        ppKarchu: roundTwo(totalPpKarchu),
        upiClosing: runningUpi,
        jama: roundTwo(totalJama),
        kharchu: roundTwo(totalKharchu),
        cashWdr: roundTwo(totalCashWdr),
        cashDep: roundTwo(totalCashDep),
        huidCount: huidInRange.length,
        closing: runningCash,
      },
    };
  }, [dataset.cashEvents, dataset.huidTokens, fromDate, toDate]);

  // Compute Bank Opening, Rows, Running Closing Balance, and Footer Totals
  const bankBookView = useMemo(() => {
    const sorted = [...dataset.bankEvents].sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return a.createdAtMs - b.createdAtMs;
    });

    let openingBank = 0;
    const inRange: BankLedgerRow[] = [];

    for (const ev of sorted) {
      if (fromDate && ev.date < fromDate) {
        openingBank += ev.credit - ev.debit;
        continue;
      }
      if (toDate && ev.date > toDate) continue;
      inRange.push(ev);
    }

    openingBank = roundTwo(openingBank);
    let runningBank = openingBank;
    let totalCredit = 0;
    let totalDebit = 0;

    const rows: BankLedgerDisplayRow[] = inRange.map((ev) => {
      runningBank = roundTwo(runningBank + ev.credit - ev.debit);
      totalCredit += ev.credit;
      totalDebit += ev.debit;
      return {
        ...ev,
        closingBalance: runningBank,
      };
    });

    return {
      openingBank,
      rows,
      totals: {
        credit: roundTwo(totalCredit),
        debit: roundTwo(totalDebit),
        closingBalance: runningBank,
      },
    };
  }, [dataset.bankEvents, fromDate, toDate]);

  // Compute Credit Balance (right sidebar panel)
  const creditBalanceView = useMemo(() => {
    const balanceMap: Record<string, number> = {};

    for (const ev of dataset.customerEvents) {
      if (!totalOutstanding && fromDate && ev.date < fromDate) continue;
      if (toDate && ev.date > toDate) continue;
      balanceMap[ev.customerId] =
        (balanceMap[ev.customerId] ?? 0) + ev.debit - ev.credit;
    }

    const rows: CreditBalanceRow[] = [];
    let finalAmt = 0;

    for (const cust of dataset.customers) {
      const bal = roundTwo(balanceMap[cust.id] ?? 0);
      if (bal > 0) {
        rows.push({
          id: cust.id,
          customerName: cust.name || "Unnamed Customer",
          balanceAmt: bal,
        });
        finalAmt += bal;
      }
    }

    return {
      rows,
      finalAmt: roundTwo(finalAmt),
    };
  }, [dataset.customerEvents, dataset.customers, fromDate, toDate, totalOutstanding]);

  const busy = isLoading || isRefreshing;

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
          <span className="truncate font-medium text-[#171717]">Cash Book</span>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] font-medium text-[#27272a]">
            <input
              type="checkbox"
              checked={cashPrintOnly}
              onChange={(e) => setCashPrintOnly(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-[#d4d4d8] accent-[#18a957]"
            />
            <span>1 Cash Print Only</span>
          </label>

          <button
            type="button"
            onClick={() => void handleShow()}
            disabled={busy}
            className="inline-flex h-7 cursor-pointer items-center rounded-md bg-[#18a957] px-3 text-[11.5px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? "Loading..." : "Show"}
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[11.5px] font-medium text-[#27272a] hover:bg-[#f4f4f5]"
          >
            <PrintIcon className="h-3.5 w-3.5 text-[#52525b]" />
            <span>Print</span>
          </button>

          <Link
            href="/"
            className="inline-flex h-7 items-center rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[11.5px] font-medium text-[#52525b] hover:bg-[#f4f4f5]"
          >
            Exit
          </Link>
        </div>
      </div>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-3 p-4 print:p-0">
        {/* Print-only Header */}
        <div className="hidden border-b border-[#171717] pb-2 print:block">
          <div className="flex items-center justify-between">
            <h1 className="text-[16px] font-medium text-[#171717]">
              SS Halmark — Cash Book
              {cashPrintOnly ? " (Cash Only)" : ""}
            </h1>
            <span className="text-[11.5px] text-[#52525b]">
              {formatDateReadable(fromDate)} to {formatDateReadable(toDate)}
            </span>
          </div>
          <div className="mt-1 flex gap-6 text-[11px] text-[#52525b]">
            <span>Opening UPI: ₹ {cashBookView.openingUpi.toFixed(2)}</span>
            <span>Opening Cash: ₹ {cashBookView.openingCash.toFixed(2)}</span>
          </div>
        </div>

        {/* Two-Pane Layout matching screenshot */}
        <div className="grid flex-1 grid-cols-1 gap-3 xl:grid-cols-12 print:block">
          {/* LEFT PANE: Cash & UPI Table + Summary + Bank Table */}
          <div className="flex flex-col gap-3 xl:col-span-9">
            {/* Top Date Filter & Opening Balances Strip */}
            <section className="rounded-lg border border-[#e6e8eb] bg-white p-3.5 print:hidden">
              <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-12">
                <div className="flex items-center gap-2 lg:col-span-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                    <SubMenuIcon name="bookOpen" className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0">
                    <h1 className="text-[13.5px] font-medium text-[#171717]">
                      Cash Book
                    </h1>
                    <p className="text-[11px] text-[#6b7280]">
                      Cash, UPI & Bank summary
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-1 lg:col-span-2">
                  <label
                    htmlFor="cb-from"
                    className="text-[11px] font-medium text-[#52525b]"
                  >
                    From :
                  </label>
                  <CustomDatePicker
                    id="cb-from"
                    ariaLabel="From Date"
                    value={fromDate}
                    onChange={handleFromDateChange}
                    placeholder="From date"
                  />
                </div>

                <div className="flex flex-col gap-1 lg:col-span-2">
                  <label
                    htmlFor="cb-to"
                    className="text-[11px] font-medium text-[#52525b]"
                  >
                    To :
                  </label>
                  <CustomDatePicker
                    id="cb-to"
                    ariaLabel="To Date"
                    value={toDate}
                    onChange={handleToDateChange}
                    placeholder="To date"
                  />
                </div>

                <div className="flex flex-col gap-1 lg:col-span-2">
                  <span className="text-[11px] font-medium text-[#52525b]">
                    Opening UPI :
                  </span>
                  <div className="flex h-8.5 items-center rounded-md border border-[#cffafe] bg-[#ecfeff]/70 px-2.5 text-[12px] font-medium text-[#155e75]">
                    ₹ {cashBookView.openingUpi.toFixed(2)}
                  </div>
                </div>

                <div className="flex flex-col gap-1 lg:col-span-3">
                  <span className="text-[11px] font-medium text-[#52525b]">
                    Opening Cash :
                  </span>
                  <div className="flex h-8.5 items-center rounded-md border border-[#d1fae5] bg-[#ecfdf5]/80 px-2.5 text-[12px] font-medium text-[#047857]">
                    ₹ {cashBookView.openingCash.toFixed(2)}
                  </div>
                </div>
              </div>
            </section>

            {/* UPPER TABLE: Cash & UPI Book */}
            <section className="flex flex-col overflow-hidden rounded-lg border border-[#e6e8eb] bg-white print:rounded-none print:border-[#d4d4d8]">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[920px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                      <th className="w-11 px-2.5 py-2 text-[11px] font-medium text-[#8b8d94]">
                        Sno
                      </th>
                      <th className="w-26 border-l border-[#f0f1f3] px-2.5 py-2 text-[11.5px] font-medium text-[#27272a]">
                        Date
                      </th>
                      <th className="w-28 border-l border-[#f0f1f3] px-2.5 py-2 text-[11.5px] font-medium text-[#27272a]">
                        Type
                      </th>
                      <th className="border-l border-[#f0f1f3] px-2.5 py-2 text-[11.5px] font-medium text-[#27272a]">
                        Particulars
                      </th>
                      <th className="w-20 border-l border-[#f0f1f3] px-2.5 py-2 text-[11.5px] font-medium text-[#27272a]">
                        E.No
                      </th>
                      <th className="w-24 border-l border-[#cffafe] bg-[#ecfeff]/80 px-2.5 py-2 text-right text-[11.5px] font-medium text-[#155e75]">
                        PP Jama
                      </th>
                      <th className="w-24 border-l border-[#cffafe] bg-[#ecfeff]/80 px-2.5 py-2 text-right text-[11.5px] font-medium text-[#155e75]">
                        PP Karchu
                      </th>
                      <th className="w-24 border-l border-[#cffafe] bg-[#e0f2fe]/70 px-2.5 py-2 text-right text-[11.5px] font-medium text-[#0369a1]">
                        PP Closing
                      </th>
                      <th className="w-24 border-l border-[#d1fae5] bg-[#ecfdf5]/80 px-2.5 py-2 text-right text-[11.5px] font-medium text-[#047857]">
                        Jama
                      </th>
                      <th className="w-24 border-l border-[#fce7f3] bg-[#fdf2f8]/80 px-2.5 py-2 text-right text-[11.5px] font-medium text-[#9d174d]">
                        Kharchu
                      </th>
                      <th className="w-24 border-l border-[#fef3c7] bg-[#fffbeb]/90 px-2.5 py-2 text-right text-[11.5px] font-medium text-[#92400e]">
                        Closing
                      </th>
                    </tr>
                  </thead>

                  <tbody>
                    {busy ? (
                      Array.from({ length: 5 }).map((_, idx) => (
                        <tr
                          key={`cb-skel-${idx}`}
                          className="border-b border-[#f0f1f3] last:border-b-0"
                        >
                          <td className="px-2.5 py-2 text-[11.5px] text-[#a1a1aa]">
                            {idx + 1}
                          </td>
                          {Array.from({ length: 10 }).map((__, colIdx) => (
                            <td
                              key={`cb-skel-${idx}-${colIdx}`}
                              className="border-l border-[#f4f4f6] px-2.5 py-2"
                            >
                              <div className="h-3.5 w-14 rounded bg-[#f4f4f5]" />
                            </td>
                          ))}
                        </tr>
                      ))
                    ) : cashBookView.rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={11}
                          className="px-4 py-10 text-center text-[12px] font-normal text-[#8b8d94]"
                        >
                          No cash or UPI entries found between{" "}
                          {formatDateReadable(fromDate)} and{" "}
                          {formatDateReadable(toDate)}.
                        </td>
                      </tr>
                    ) : (
                      cashBookView.rows.map((row, idx) => (
                        <tr
                          key={row.id}
                          className="border-b border-[#f0f1f3] transition-colors last:border-b-0 hover:bg-[#fafafa]"
                        >
                          <td className="px-2.5 py-2 text-[11.5px] text-[#8b8d94]">
                            {idx + 1}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-[11.5px] text-[#3f3f46]">
                            {formatDateReadable(row.date)}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-[11px] font-medium text-[#52525b]">
                            {row.type}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-[12px] font-medium text-[#171717]">
                            {row.particulars}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-[11.5px] text-[#3f3f46]">
                            {row.entryNo || "—"}
                          </td>
                          <td className="border-l border-[#cffafe] bg-[#ecfeff]/35 px-2.5 py-2 text-right text-[12px] font-medium text-[#155e75]">
                            {row.ppJama > 0 ? row.ppJama.toFixed(2) : "—"}
                          </td>
                          <td className="border-l border-[#cffafe] bg-[#ecfeff]/35 px-2.5 py-2 text-right text-[12px] font-medium text-[#155e75]">
                            {row.ppKarchu > 0 ? row.ppKarchu.toFixed(2) : "—"}
                          </td>
                          <td className="border-l border-[#cffafe] bg-[#e0f2fe]/35 px-2.5 py-2 text-right text-[12px] font-medium text-[#0369a1]">
                            {row.ppClosing.toFixed(2)}
                          </td>
                          <td className="border-l border-[#d1fae5] bg-[#ecfdf5]/35 px-2.5 py-2 text-right text-[12px] font-medium text-[#047857]">
                            {row.jama > 0 ? row.jama.toFixed(2) : "—"}
                          </td>
                          <td className="border-l border-[#fce7f3] bg-[#fdf2f8]/35 px-2.5 py-2 text-right text-[12px] font-medium text-[#9d174d]">
                            {row.kharchu > 0 ? row.kharchu.toFixed(2) : "—"}
                          </td>
                          <td className="border-l border-[#fef3c7] bg-[#fffbeb]/50 px-2.5 py-2 text-right text-[12px] font-medium text-[#92400e]">
                            {row.closing.toFixed(2)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* MIDDLE SUMMARY STRIP (◆ TOTAL :) matching screenshot */}
              <div className="border-t border-[#e6e8eb] bg-[#fafafa] px-3.5 py-2.5">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <span className="text-[11.5px] font-medium tracking-[0.04em] text-[#991b1b]">
                    ◆ TOTAL :
                  </span>

                  <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                    <div className="flex items-center justify-between gap-2 rounded border border-[#cffafe] bg-[#ecfeff] px-2.5 py-1 text-[11px]">
                      <span className="text-[#155e75]">PP Jama</span>
                      <span className="font-medium text-[#155e75]">
                        {cashBookView.totals.ppJama.toFixed(2)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded border border-[#cffafe] bg-[#ecfeff] px-2.5 py-1 text-[11px]">
                      <span className="text-[#155e75]">PP Karchu</span>
                      <span className="font-medium text-[#155e75]">
                        {cashBookView.totals.ppKarchu.toFixed(2)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded border border-[#bae6fd] bg-[#e0f2fe] px-2.5 py-1 text-[11px]">
                      <span className="font-medium text-[#0369a1]">
                        UPI CLOSING
                      </span>
                      <span className="font-medium text-[#0369a1]">
                        {cashBookView.totals.upiClosing.toFixed(2)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded border border-[#d1fae5] bg-[#ecfdf5] px-2.5 py-1 text-[11px]">
                      <span className="text-[#047857]">JAMA</span>
                      <span className="font-medium text-[#047857]">
                        {cashBookView.totals.jama.toFixed(2)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded border border-[#fce7f3] bg-[#fdf2f8] px-2.5 py-1 text-[11px]">
                      <span className="text-[#9d174d]">KHARCHU</span>
                      <span className="font-medium text-[#9d174d]">
                        {cashBookView.totals.kharchu.toFixed(2)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded border border-[#e4e4e7] bg-white px-2.5 py-1 text-[11px]">
                      <span className="text-[#52525b]">CASH WDR</span>
                      <span className="font-medium text-[#171717]">
                        {cashBookView.totals.cashWdr.toFixed(2)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded border border-[#e4e4e7] bg-white px-2.5 py-1 text-[11px]">
                      <span className="text-[#52525b]">CASH DEP</span>
                      <span className="font-medium text-[#171717]">
                        {cashBookView.totals.cashDep.toFixed(2)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded border border-[#cffafe] bg-[#ecfeff] px-2.5 py-1 text-[11px]">
                      <span className="text-[#155e75]">HUID</span>
                      <span className="font-medium text-[#155e75]">
                        {cashBookView.totals.huidCount}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded border border-[#fde68a] bg-[#fffbeb] px-2.5 py-1 text-[11px] sm:col-span-2 lg:col-span-2">
                      <span className="font-medium text-[#92400e]">
                        CLOSING
                      </span>
                      <span className="font-medium text-[#92400e]">
                        ₹ {cashBookView.totals.closing.toFixed(2)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* LOWER TABLE: Bank / Cheque / Card Book */}
            <section
              className={`flex flex-col overflow-hidden rounded-lg border border-[#e6e8eb] bg-white print:rounded-none print:border-[#d4d4d8] ${
                cashPrintOnly ? "print:hidden" : ""
              }`}
            >
              <div className="overflow-x-auto">
                <table className="w-full min-w-[740px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                      <th className="w-12 px-3 py-2 text-[11px] font-medium text-[#8b8d94]">
                        SNo
                      </th>
                      <th className="w-28 border-l border-[#f0f1f3] px-3 py-2 text-[11.5px] font-medium text-[#27272a]">
                        Date
                      </th>
                      <th className="border-l border-[#f0f1f3] px-3 py-2 text-[11.5px] font-medium text-[#27272a]">
                        Particulars
                      </th>
                      <th className="w-40 border-l border-[#f0f1f3] px-3 py-2 text-[11.5px] font-medium text-[#27272a]">
                        Cheque \ Card No.
                      </th>
                      <th className="w-28 border-l border-[#d1fae5] bg-[#ecfdf5]/75 px-3 py-2 text-right text-[11.5px] font-medium text-[#047857]">
                        Credit
                      </th>
                      <th className="w-28 border-l border-[#fce7f3] bg-[#fdf2f8]/75 px-3 py-2 text-right text-[11.5px] font-medium text-[#9d174d]">
                        Debit
                      </th>
                      <th className="w-32 border-l border-[#fef3c7] bg-[#fffbeb]/85 px-3 py-2 text-right text-[11.5px] font-medium text-[#92400e]">
                        Closing Balance
                      </th>
                    </tr>
                  </thead>

                  <tbody>
                    {busy ? (
                      Array.from({ length: 4 }).map((_, idx) => (
                        <tr
                          key={`bank-skel-${idx}`}
                          className="border-b border-[#f0f1f3] last:border-b-0"
                        >
                          <td className="px-3 py-2 text-[11.5px] text-[#a1a1aa]">
                            {idx + 1}
                          </td>
                          {Array.from({ length: 6 }).map((__, colIdx) => (
                            <td
                              key={`bank-skel-${idx}-${colIdx}`}
                              className="border-l border-[#f4f4f6] px-3 py-2"
                            >
                              <div className="h-3.5 w-20 rounded bg-[#f4f4f5]" />
                            </td>
                          ))}
                        </tr>
                      ))
                    ) : bankBookView.rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="px-4 py-8 text-center text-[12px] font-normal text-[#8b8d94]"
                        >
                          No bank / RTGS / cheque entries in this date range.
                        </td>
                      </tr>
                    ) : (
                      bankBookView.rows.map((row, idx) => (
                        <tr
                          key={row.id}
                          className="border-b border-[#f0f1f3] transition-colors last:border-b-0 hover:bg-[#fafafa]"
                        >
                          <td className="px-3 py-2 text-[11.5px] text-[#8b8d94]">
                            {idx + 1}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-3 py-2 text-[11.5px] text-[#3f3f46]">
                            {formatDateReadable(row.date)}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-3 py-2 text-[12px] font-medium text-[#171717]">
                            {row.particulars}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-3 py-2 text-[11.5px] text-[#52525b]">
                            {row.chequeCardNo || "—"}
                          </td>
                          <td className="border-l border-[#d1fae5] bg-[#ecfdf5]/35 px-3 py-2 text-right text-[12px] font-medium text-[#047857]">
                            {row.credit > 0 ? row.credit.toFixed(2) : "—"}
                          </td>
                          <td className="border-l border-[#fce7f3] bg-[#fdf2f8]/35 px-3 py-2 text-right text-[12px] font-medium text-[#9d174d]">
                            {row.debit > 0 ? row.debit.toFixed(2) : "—"}
                          </td>
                          <td className="border-l border-[#fef3c7] bg-[#fffbeb]/50 px-3 py-2 text-right text-[12px] font-medium text-[#92400e]">
                            {row.closingBalance.toFixed(2)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Bank Footer Bar: Balance : | Totals | Bal. : */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e6e8eb] bg-[#fafafa] px-3.5 py-2.5 text-[12px]">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-[#1e3a8a]">Balance :</span>
                  <span className="rounded border border-[#e4e4e7] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#171717]">
                    ₹ {bankBookView.openingBank.toFixed(2)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-[#991b1b]">▶ Totals</span>
                  <span className="rounded border border-[#d1fae5] bg-[#ecfdf5] px-2.5 py-1 text-[11.5px] font-medium text-[#047857]">
                    Credit: ₹ {bankBookView.totals.credit.toFixed(2)}
                  </span>
                  <span className="rounded border border-[#fce7f3] bg-[#fdf2f8] px-2.5 py-1 text-[11.5px] font-medium text-[#9d174d]">
                    Debit: ₹ {bankBookView.totals.debit.toFixed(2)}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="font-medium text-[#991b1b]">Bal. :</span>
                  <span className="rounded border border-[#fde68a] bg-[#fffbeb] px-2.5 py-1 text-[12px] font-medium text-[#92400e]">
                    ₹ {bankBookView.totals.closingBalance.toFixed(2)}
                  </span>
                </div>
              </div>
            </section>
          </div>

          {/* RIGHT PANE: CREDIT BALANCE */}
          <aside
            className={`flex flex-col overflow-hidden rounded-lg border border-[#e6e8eb] bg-white xl:col-span-3 print:mt-4 print:rounded-none print:border-[#d4d4d8] ${
              cashPrintOnly ? "print:hidden" : ""
            }`}
          >
            <div className="flex items-center justify-between border-b border-[#e6e8eb] bg-[#fafafa] px-3.5 py-2.5">
              <h2 className="text-[12.5px] font-medium tracking-[0.02em] text-[#171717]">
                CREDIT BALANCE
              </h2>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-[#52525b]">
                <input
                  type="checkbox"
                  checked={totalOutstanding}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setTotalOutstanding(checked);
                    void handleShow(fromDate, toDate, checked);
                  }}
                  className="h-3.5 w-3.5 rounded border-[#d4d4d8] accent-[#18a957]"
                />
                <span>2 Total Outstanding</span>
              </label>
            </div>

            <div className="flex-1 overflow-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                    <th className="w-11 px-2.5 py-2 text-[11px] font-medium text-[#8b8d94]">
                      Sno
                    </th>
                    <th className="border-l border-[#f0f1f3] px-2.5 py-2 text-[11.5px] font-medium text-[#27272a]">
                      Customer Name
                    </th>
                    <th className="w-26 border-l border-[#f0f1f3] px-2.5 py-2 text-right text-[11.5px] font-medium text-[#27272a]">
                      Balance Amt
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {busy ? (
                    Array.from({ length: 6 }).map((_, idx) => (
                      <tr
                        key={`cred-skel-${idx}`}
                        className="border-b border-[#f0f1f3] last:border-b-0"
                      >
                        <td className="px-2.5 py-2 text-[11.5px] text-[#a1a1aa]">
                          {idx + 1}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-2.5 py-2">
                          <div className="h-3.5 w-28 rounded bg-[#f4f4f5]" />
                        </td>
                        <td className="border-l border-[#f4f4f6] px-2.5 py-2">
                          <div className="ml-auto h-3.5 w-14 rounded bg-[#f4f4f5]" />
                        </td>
                      </tr>
                    ))
                  ) : creditBalanceView.rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={3}
                        className="px-3 py-10 text-center text-[12px] font-normal text-[#8b8d94]"
                      >
                        No credit balances found.
                      </td>
                    </tr>
                  ) : (
                    creditBalanceView.rows.map((row, idx) => (
                      <tr
                        key={row.id}
                        className="border-b border-[#f0f1f3] transition-colors last:border-b-0 hover:bg-[#fafafa]"
                      >
                        <td className="px-2.5 py-2 text-[11.5px] text-[#8b8d94]">
                          {idx + 1}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-[12px] font-medium text-[#171717]">
                          {row.customerName}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-right text-[12px] font-medium text-[#9d174d]">
                          {row.balanceAmt.toFixed(2)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Right Pane Bottom Footer: Cancel + Final Amt */}
            <div className="flex items-center justify-between gap-2 border-t border-[#e6e8eb] bg-[#fafafa] px-3.5 py-2.5">
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-3 text-[11.5px] font-normal text-[#3f3f46] hover:bg-[#f4f4f5] print:hidden"
              >
                Cancel
              </button>

              <div className="ml-auto flex items-center gap-2">
                <span className="text-[11.5px] font-medium text-[#52525b]">
                  Final Amt
                </span>
                <span className="rounded border border-[#fce7f3] bg-[#fdf2f8] px-2.5 py-1 text-[12px] font-medium text-[#9d174d]">
                  ₹ {creditBalanceView.finalAmt.toFixed(2)}
                </span>
              </div>
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
