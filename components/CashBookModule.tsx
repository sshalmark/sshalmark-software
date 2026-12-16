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
import {
  buildCashBookEscPosPayload,
  formatTokenDateDisplay,
  openBrowserCashBookThermalPrint,
  type CashBookPrintSummary,
} from "@/lib/thermalPrinter";
import { CloseIcon, PrintIcon } from "@/components/Icons";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { usePrinter } from "@/components/PrinterProvider";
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

async function fetchCashBookPrintSummary(
  selectedDate: string
): Promise<CashBookPrintSummary> {
  const monthStart = `${selectedDate.slice(0, 7)}-01`;

  const [
    banksSnap,
    cbSnap,
    rcSnap,
    crSnap,
    expSnap,
    bankEntrySnap,
    huidSnap,
  ] = await Promise.all([
    serverGetDocs(collection(db, "banks"), "banks:cashBookPrint"),
    serverGetDocs(
      query(collection(db, "cashBills"), where("billDate", "<=", selectedDate)),
      "cashBills:cashBookPrint"
    ),
    serverGetDocs(
      query(collection(db, "receipts"), where("entryDate", "<=", selectedDate)),
      "receipts:cashBookPrint"
    ),
    serverGetDocs(
      query(
        collection(db, "cashReceipts"),
        where("entryDate", "<=", selectedDate)
      ),
      "cashReceipts:cashBookPrint"
    ),
    serverGetDocs(collection(db, "expenses"), "expenses:cashBookPrint"),
    serverGetDocs(collection(db, "bankEntries"), "bankEntries:cashBookPrint"),
    serverGetDocs(
      query(
        collection(db, "huidTokens"),
        where("tokenDate", ">=", monthStart),
        where("tokenDate", "<=", selectedDate)
      ),
      "huidTokens:cashBookPrint"
    ),
  ]);

  let opCash = 0;
  let cashToday = 0;
  let huidCash = 0;
  for (const docSnap of huidSnap.docs) {
    const tDate = String(docSnap.data().tokenDate ?? "").trim();
    if (tDate === selectedDate) {
      huidCash += 1;
    } else if (tDate >= monthStart && tDate < selectedDate) {
      opCash += 1;
    }
  }
  const cashWithdraw = 0;
  const cashDeposit = 0;
  let expensesMonth = 0;

  let opUpi = 0;
  let upiJama = 0;
  let upiKarchu = 0;

  let bankOp = 0;
  let bankJama = 0;
  let bankKarchu = 0;

  // Bank accounts opening balance
  for (const docSnap of banksSnap.docs) {
    bankOp += Number(docSnap.data().openingBalance ?? 0);
  }

  // Cash Bills
  for (const docSnap of cbSnap.docs) {
    const d = docSnap.data();
    const date = String(d.billDate ?? "").trim();
    const paymentType = String(d.paymentType ?? "Cash").trim();
    const cashAmt = roundTwo(Number(d.cashAmount ?? 0));
    const upiAmt = roundTwo(Number(d.upiAmount ?? 0));
    const finalAmt = roundTwo(Number(d.finalAmount ?? 0));
    const effectiveCash =
      cashAmt > 0 ? cashAmt : paymentType === "Cash" ? finalAmt : 0;

    if (date === selectedDate) {
      cashToday += effectiveCash;
      upiJama += upiAmt;
    } else if (date >= monthStart && date < selectedDate) {
      opCash += effectiveCash;
      opUpi += upiAmt;
    }
  }

  // Receipts (strictly < selectedDate for OP balances; selectedDate adds to Cash / UPI Jama)
  for (const docSnap of rcSnap.docs) {
    const d = docSnap.data();
    const date = String(d.entryDate ?? "").trim();
    const paidCash = roundTwo(Number(d.paidCash ?? 0));
    const paymentMode = String(d.paymentMode ?? "Cash").trim();

    if (paidCash > 0 && date >= monthStart) {
      if (date < selectedDate) {
        if (paymentMode === "RTGS") {
          opUpi += paidCash;
        } else {
          opCash += paidCash;
        }
      } else if (date === selectedDate) {
        if (paymentMode === "RTGS") {
          upiJama += paidCash;
        } else {
          cashToday += paidCash;
        }
      }
    }
  }

  // Cash Receipts (strictly < selectedDate for OP balances; selectedDate adds to Cash / UPI Jama)
  for (const docSnap of crSnap.docs) {
    const d = docSnap.data();
    const date = String(d.entryDate ?? d.receiptDate ?? "").trim();
    const paidCash = roundTwo(Number(d.paidCash ?? d.amount ?? 0));
    const paymentMode = String(d.paymentMode ?? "Cash").trim().toLowerCase();
    const isUpi = paymentMode === "upi" || paymentMode === "phonepe";

    if (paidCash > 0 && date >= monthStart) {
      if (date < selectedDate) {
        if (isUpi) {
          opUpi += paidCash;
        } else {
          opCash += paidCash;
        }
      } else if (date === selectedDate) {
        if (isUpi) {
          upiJama += paidCash;
        } else {
          cashToday += paidCash;
        }
      }
    }
  }

  // Expenses / Journal Entries
  for (const docSnap of expSnap.docs) {
    const d = docSnap.data();
    const date = String(d.expenseDate ?? d.entryDate ?? d.date ?? "").trim();
    if (!date || date > selectedDate) continue;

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
    const isCredit = creditAmt > 0 && debitAmt <= 0;
    const paymentMode = String(d.paymentMode ?? d.mode ?? "Cash")
      .trim()
      .toLowerCase();

    if (
      paymentMode === "bank" ||
      paymentMode === "rtgs" ||
      paymentMode === "neft" ||
      paymentMode === "cheque" ||
      paymentMode === "card"
    ) {
      if (date === selectedDate) {
        if (isCredit) bankJama += creditAmt;
        else bankKarchu += debitAmt;
      } else if (date >= monthStart && date < selectedDate) {
        bankOp += isCredit ? creditAmt : -debitAmt;
      }
    } else if (paymentMode === "upi" || paymentMode === "phonepe") {
      if (date === selectedDate) {
        if (isCredit) upiJama += creditAmt;
        else upiKarchu += debitAmt;
      } else if (date >= monthStart && date < selectedDate) {
        opUpi += isCredit ? creditAmt : -debitAmt;
      }
    } else {
      if (date >= monthStart && date < selectedDate && isCredit) {
        opCash += creditAmt;
      } else if (date === selectedDate && isCredit) {
        cashToday += creditAmt;
      } else if (
        date >= monthStart &&
        date <= selectedDate &&
        !isCredit &&
        debitAmt > 0
      ) {
        expensesMonth += debitAmt;
      }
    }
  }

  // Bank Entries
  for (const docSnap of bankEntrySnap.docs) {
    const d = docSnap.data();
    const date = String(d.entryDate ?? d.date ?? "").trim();
    if (!date || date > selectedDate) continue;

    const txnType = String(d.txnType ?? d.entryType ?? d.type ?? "")
      .trim()
      .toLowerCase();
    const credit = roundTwo(
      Number(
        d.credit ??
          (txnType.includes("deposit") || txnType.includes("credit")
            ? d.amount ?? 0
            : 0)
      )
    );
    const debit = roundTwo(
      Number(
        d.debit ??
          (txnType.includes("withdraw") ||
          txnType.includes("debit") ||
          txnType.includes("payment")
            ? d.amount ?? 0
            : 0)
      )
    );

    if (date === selectedDate) {
      bankJama += credit;
      bankKarchu += debit;
    } else if (date >= monthStart && date < selectedDate) {
      bankOp += credit - debit;
    }
  }

  const rOpCash = roundTwo(opCash);
  const rCash = roundTwo(cashToday);
  const rHuid = roundTwo(huidCash);
  const rExpenses = roundTwo(expensesMonth);
  const totalCash = roundTwo(
    rOpCash + rCash + rHuid + cashWithdraw - cashDeposit - rExpenses
  );

  const rOpUpi = roundTwo(opUpi);
  const rUpiJama = roundTwo(upiJama);
  const rUpiKarchu = roundTwo(upiKarchu);
  const totalUpi = roundTwo(rOpUpi + rUpiJama - rUpiKarchu);

  const rBankOp = roundTwo(bankOp);
  const rBankJama = roundTwo(bankJama);
  const rBankKarchu = roundTwo(bankKarchu);
  const closingBalance = roundTwo(rBankOp + rBankJama - rBankKarchu);

  return {
    date: selectedDate,
    opCash: rOpCash,
    cash: rCash,
    huidCash: rHuid,
    cashWithdraw,
    cashDeposit,
    expenses: rExpenses,
    totalCash,
    opUpi: rOpUpi,
    upiJama: rUpiJama,
    upiKarchu: rUpiKarchu,
    totalUpi,
    bankOp: rBankOp,
    bankJama: rBankJama,
    bankKarchu: rBankKarchu,
    closingBalance,
    jewelleryDebits: [],
    jewelleryDebitTotal: 0,
  };
}

export function CashBookModule() {
  const toast = useToast();
  const { connectedPrinter, printEscPos } = usePrinter();

  // Filter & option state
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [cashPrintOnly, setCashPrintOnly] = useState(false);
  const [totalOutstanding, setTotalOutstanding] = useState(false);

  // Print Date Prompt & Slip Preview Modal state
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [printDate, setPrintDate] = useState("");
  const [printSummary, setPrintSummary] =
    useState<CashBookPrintSummary | null>(null);
  const [isLoadingPrintSummary, setIsLoadingPrintSummary] = useState(false);
  const [isPrintingSlip, setIsPrintingSlip] = useState(false);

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

  const loadPrintSummaryForDate = async (targetDate: string) => {
    if (!targetDate) return;
    setIsLoadingPrintSummary(true);
    try {
      const summary = await fetchCashBookPrintSummary(targetDate);
      setPrintSummary(summary);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to calculate Cash Book print summary."
      );
    } finally {
      setIsLoadingPrintSummary(false);
    }
  };

  const handleOpenPrintModal = () => {
    const initialDate = toDate || getTodayIso();
    setPrintDate(initialDate);
    setPrintModalOpen(true);
    void loadPrintSummaryForDate(initialDate);
  };

  const handlePrintDateChange = (nextDate: string) => {
    setPrintDate(nextDate);
    void loadPrintSummaryForDate(nextDate);
  };

  const handleConfirmThermalPrint = async () => {
    if (!printDate) {
      toast.error("Please select a Date.");
      return;
    }

    setIsPrintingSlip(true);
    try {
      const freshSummary = await fetchCashBookPrintSummary(printDate);
      setPrintSummary(freshSummary);

      if (connectedPrinter) {
        const payload = buildCashBookEscPosPayload(freshSummary);
        const printedDirect = await printEscPos(payload);
        if (printedDirect) {
          toast.success(
            `Cash Book slip printed on ${connectedPrinter.name}.`
          );
          setPrintModalOpen(false);
          return;
        }
      }

      openBrowserCashBookThermalPrint(freshSummary);
      setPrintModalOpen(false);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to print Cash Book slip."
      );
    } finally {
      setIsPrintingSlip(false);
    }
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
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:h-auto print:overflow-visible print:bg-white">
      {/* Top ERP Window Title Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white print:hidden">
        <div className="flex min-w-0 items-center gap-3">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            CASH BOOK
          </span>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[11px] font-normal text-white">
            <input
              type="checkbox"
              checked={cashPrintOnly}
              onChange={(e) => setCashPrintOnly(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[#18a957]"
            />
            <span>1 Cash Print Only</span>
          </label>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleShow()}
            disabled={busy}
            className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#f5d0a9] bg-white px-3 text-[11.5px] font-medium text-[#1e293b] shadow-2xs transition-colors hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? "Loading..." : "Show"}
          </button>
          <button
            type="button"
            onClick={handleOpenPrintModal}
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

      {/* Split-Screen Single-Viewport Grid */}
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-12 lg:overflow-hidden print:block print:overflow-visible">
        {/* LEFT PANE: Cash & UPI Table + Summary + Bank Table */}
        <div className="flex min-h-0 flex-col border-[#64748b] lg:col-span-9 lg:border-r">
          {/* Date Filter & Opening Balances Bar */}
          <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1.5 border-b border-[#94a3b8] bg-white px-3 py-1.5 text-[12px] print:hidden">
            <div className="flex items-center gap-1.5">
              <label
                htmlFor="cb-from"
                className="shrink-0 font-medium text-[#171717]"
              >
                From :
              </label>
              <div className="w-36">
                <CustomDatePicker
                  id="cb-from"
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
                htmlFor="cb-to"
                className="shrink-0 font-medium text-[#171717]"
              >
                To :
              </label>
              <div className="w-36">
                <CustomDatePicker
                  id="cb-to"
                  ariaLabel="To Date"
                  value={toDate}
                  onChange={handleToDateChange}
                  placeholder="To date"
                  compact
                />
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="font-medium text-[#171717]">Opening UPI :</span>
              <span className="font-medium tabular-nums text-[#0369a1]">
                {cashBookView.openingUpi.toFixed(2)}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="font-medium text-[#171717]">
                Opening Cash :
              </span>
              <span className="font-medium tabular-nums text-[#047857]">
                {cashBookView.openingCash.toFixed(2)}
              </span>
            </div>
          </div>

          {/* UPPER TABLE: Cash & UPI Book */}
          <div className="min-h-[160px] flex-[1.2] overflow-auto border-b border-[#64748b] bg-[#9ca3af] print:min-h-0 print:flex-none print:overflow-visible print:bg-white">
            <table className="w-full min-w-[880px] border-collapse bg-white text-left">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
                  <th className="w-10 border-r border-[#94a3b8] px-2 py-1 text-[11px] font-medium">
                    Sno
                  </th>
                  <th className="w-24 border-r border-[#94a3b8] px-2 py-1 text-[11px] font-medium">
                    Date
                  </th>
                  <th className="w-26 border-r border-[#94a3b8] px-2 py-1 text-[11px] font-medium">
                    Type
                  </th>
                  <th className="min-w-[160px] border-r border-[#94a3b8] px-2 py-1 text-[11px] font-medium">
                    Particulars
                  </th>
                  <th className="w-18 border-r border-[#94a3b8] px-2 py-1 text-[11px] font-medium">
                    E.No
                  </th>
                  <th className="w-22 border-r border-[#94a3b8] px-2 py-1 text-right text-[11px] font-medium">
                    PP Jama
                  </th>
                  <th className="w-22 border-r border-[#94a3b8] px-2 py-1 text-right text-[11px] font-medium">
                    PP Karchu
                  </th>
                  <th className="w-24 border-r border-[#94a3b8] px-2 py-1 text-right text-[11px] font-medium">
                    PP Closing
                  </th>
                  <th className="w-22 border-r border-[#94a3b8] px-2 py-1 text-right text-[11px] font-medium">
                    Jama
                  </th>
                  <th className="w-22 border-r border-[#94a3b8] px-2 py-1 text-right text-[11px] font-medium">
                    Kharchu
                  </th>
                  <th className="w-24 px-2 py-1 text-right text-[11px] font-medium">
                    Closing
                  </th>
                </tr>
              </thead>

              <tbody>
                {busy ? (
                  Array.from({ length: 4 }).map((_, idx) => (
                    <tr
                      key={`cb-skel-${idx}`}
                      className="border-b border-[#cbd5e1] bg-white"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/35 px-2 py-1 text-[11px] text-[#334155]">
                        {idx + 1}
                      </td>
                      {Array.from({ length: 10 }).map((__, colIdx) => (
                        <td
                          key={`cb-skel-${idx}-${colIdx}`}
                          className="border-r border-[#cbd5e1] px-2 py-1 last:border-r-0"
                        >
                          <div className="h-3 w-12 rounded bg-[#e2e8f0]" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : cashBookView.rows.length === 0 ? (
                  <tr className="border-b border-[#64748b] bg-white">
                    <td
                      colSpan={11}
                      className="px-3 py-4 text-center text-[11.5px] text-[#64748b]"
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
                      className="border-b border-[#cbd5e1] bg-white transition-colors hover:bg-[#fefce8]"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/30 px-2 py-1 text-[11px] text-[#334155]">
                        {idx + 1}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11px] text-[#334155]">
                        {formatDateReadable(row.date)}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11px] font-medium text-[#1e3a8a]">
                        {row.type}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] font-medium text-[#171717]">
                        {row.particulars}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11px] text-[#334155]">
                        {row.entryNo || "—"}
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/60 px-2 py-1 text-right text-[11.5px] font-medium tabular-nums text-[#155e75]">
                        {row.ppJama > 0 ? row.ppJama.toFixed(2) : ""}
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/60 px-2 py-1 text-right text-[11.5px] font-medium tabular-nums text-[#9d174d]">
                        {row.ppKarchu > 0 ? row.ppKarchu.toFixed(2) : ""}
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#e0f2fe]/65 px-2 py-1 text-right text-[11.5px] font-medium tabular-nums text-[#0369a1]">
                        {row.ppClosing.toFixed(2)}
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/60 px-2 py-1 text-right text-[11.5px] font-medium tabular-nums text-[#047857]">
                        {row.jama > 0 ? row.jama.toFixed(2) : ""}
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/55 px-2 py-1 text-right text-[11.5px] font-medium tabular-nums text-[#9d174d]">
                        {row.kharchu > 0 ? row.kharchu.toFixed(2) : ""}
                      </td>
                      <td className="bg-[#fef9c3]/80 px-2 py-1 text-right text-[11.5px] font-medium tabular-nums text-[#92400e]">
                        {row.closing.toFixed(2)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* MIDDLE 2-ROW SUMMARY STRIP (◆ TOTAL :) matching screenshot */}
          <div className="shrink-0 border-b border-[#64748b] bg-white px-3 py-1.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="shrink-0 text-[11px] font-medium tracking-[0.03em] text-[#991b1b]">
                &#9670; TOTAL :
              </span>

              <div className="grid flex-1 grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-3 lg:grid-cols-5">
                {/* Col 1: PP Jama & PP Karchu */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1.5 text-[11px]">
                    <span className="shrink-0 font-medium text-[#b91c1c]">
                      PP Jama
                    </span>
                    <div className="flex h-6 min-w-[74px] flex-1 items-center justify-end rounded-xs border border-[#64748b] bg-[#cdfaf8] px-1.5 text-[11px] font-medium tabular-nums text-[#0f172a]">
                      {cashBookView.totals.ppJama.toFixed(2)}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-1.5 text-[11px]">
                    <span className="shrink-0 font-medium text-[#b91c1c]">
                      PP Karchu
                    </span>
                    <div className="flex h-6 min-w-[74px] flex-1 items-center justify-end rounded-xs border border-[#64748b] bg-[#cdfaf8] px-1.5 text-[11px] font-medium tabular-nums text-[#0f172a]">
                      {cashBookView.totals.ppKarchu.toFixed(2)}
                    </div>
                  </div>
                </div>

                {/* Col 2: UPI CLOSING */}
                <div className="space-y-1">
                  <div className="flex h-6 items-center text-[11px] font-medium text-[#b91c1c]">
                    UPI CLOSING
                  </div>
                  <div className="flex h-6 items-center justify-end rounded-xs border border-[#64748b] bg-[#cdfaf8] px-1.5 text-[11px] font-medium tabular-nums text-[#0369a1]">
                    {cashBookView.totals.upiClosing.toFixed(2)}
                  </div>
                </div>

                {/* Col 3: JAMA & KHARCHU */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1.5 text-[11px]">
                    <span className="shrink-0 font-medium text-[#b91c1c]">
                      JAMA
                    </span>
                    <div className="flex h-6 min-w-[74px] flex-1 items-center justify-end rounded-xs border border-[#64748b] bg-[#cdfaf8] px-1.5 text-[11px] font-medium tabular-nums text-[#047857]">
                      {cashBookView.totals.jama.toFixed(2)}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-1.5 text-[11px]">
                    <span className="shrink-0 font-medium text-[#b91c1c]">
                      KHARCHU
                    </span>
                    <div className="flex h-6 min-w-[74px] flex-1 items-center justify-end rounded-xs border border-[#64748b] bg-[#f5c7cb] px-1.5 text-[11px] font-medium tabular-nums text-[#881337]">
                      {cashBookView.totals.kharchu.toFixed(2)}
                    </div>
                  </div>
                </div>

                {/* Col 4: CASH WDR & CASH DEP */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1.5 text-[11px]">
                    <span className="shrink-0 font-medium text-[#b91c1c]">
                      CASH WDR
                    </span>
                    <div className="flex h-6 min-w-[74px] flex-1 items-center justify-end rounded-xs border border-[#64748b] bg-[#cdfaf8] px-1.5 text-[11px] font-medium tabular-nums text-[#0f172a]">
                      {cashBookView.totals.cashWdr.toFixed(2)}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-1.5 text-[11px]">
                    <span className="shrink-0 font-medium text-[#b91c1c]">
                      CASH DEP
                    </span>
                    <div className="flex h-6 min-w-[74px] flex-1 items-center justify-end rounded-xs border border-[#64748b] bg-[#f5c7cb] px-1.5 text-[11px] font-medium tabular-nums text-[#881337]">
                      {cashBookView.totals.cashDep.toFixed(2)}
                    </div>
                  </div>
                </div>

                {/* Col 5: HUID & CLOSING */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1.5 text-[11px]">
                    <span className="shrink-0 font-medium text-[#b91c1c]">
                      HUID
                    </span>
                    <div className="flex h-6 min-w-[74px] flex-1 items-center justify-end rounded-xs border border-[#64748b] bg-[#cdfaf8] px-1.5 text-[11px] font-medium tabular-nums text-[#0f172a]">
                      {cashBookView.totals.huidCount}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-1.5 text-[11px]">
                    <span className="shrink-0 font-medium text-[#b91c1c]">
                      CLOSING
                    </span>
                    <div className="flex h-6 min-w-[74px] flex-1 items-center justify-end rounded-xs border border-[#64748b] bg-[#fef9c3] px-1.5 text-[11.5px] font-medium tabular-nums text-[#92400e]">
                      {cashBookView.totals.closing.toFixed(2)}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* LOWER TABLE: Bank / Cheque / Card Book */}
          <div
            className={`min-h-[140px] flex-1 overflow-auto border-b border-[#64748b] bg-[#9ca3af] print:min-h-0 print:flex-none print:overflow-visible print:bg-white ${
              cashPrintOnly ? "print:hidden" : ""
            }`}
          >
            <table className="w-full min-w-[720px] border-collapse bg-white text-left">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
                  <th className="w-11 border-r border-[#94a3b8] px-2 py-1 text-[11px] font-medium">
                    SNo
                  </th>
                  <th className="w-26 border-r border-[#94a3b8] px-2 py-1 text-[11px] font-medium">
                    Date
                  </th>
                  <th className="min-w-[180px] border-r border-[#94a3b8] px-2 py-1 text-[11px] font-medium">
                    Particulars
                  </th>
                  <th className="w-36 border-r border-[#94a3b8] px-2 py-1 text-[11px] font-medium">
                    Cheque \ Card No.
                  </th>
                  <th className="w-26 border-r border-[#94a3b8] px-2 py-1 text-right text-[11px] font-medium">
                    Credit
                  </th>
                  <th className="w-26 border-r border-[#94a3b8] px-2 py-1 text-right text-[11px] font-medium">
                    Debit
                  </th>
                  <th className="w-32 px-2 py-1 text-right text-[11px] font-medium">
                    Closing Balance
                  </th>
                </tr>
              </thead>

              <tbody>
                {busy ? (
                  Array.from({ length: 3 }).map((_, idx) => (
                    <tr
                      key={`bank-skel-${idx}`}
                      className="border-b border-[#cbd5e1] bg-white"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/35 px-2 py-1 text-[11px] text-[#334155]">
                        {idx + 1}
                      </td>
                      {Array.from({ length: 6 }).map((__, colIdx) => (
                        <td
                          key={`bank-skel-${idx}-${colIdx}`}
                          className="border-r border-[#cbd5e1] px-2 py-1 last:border-r-0"
                        >
                          <div className="h-3 w-16 rounded bg-[#e2e8f0]" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : bankBookView.rows.length === 0 ? (
                  <tr className="border-b border-[#64748b] bg-white">
                    <td
                      colSpan={7}
                      className="px-3 py-4 text-center text-[11.5px] text-[#64748b]"
                    >
                      No bank / RTGS / cheque entries in this date range.
                    </td>
                  </tr>
                ) : (
                  bankBookView.rows.map((row, idx) => (
                    <tr
                      key={row.id}
                      className="border-b border-[#cbd5e1] bg-white transition-colors hover:bg-[#fefce8]"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/30 px-2 py-1 text-[11px] text-[#334155]">
                        {idx + 1}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11px] text-[#334155]">
                        {formatDateReadable(row.date)}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] font-medium text-[#171717]">
                        {row.particulars}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11px] text-[#52525b]">
                        {row.chequeCardNo || "—"}
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/60 px-2 py-1 text-right text-[11.5px] font-medium tabular-nums text-[#047857]">
                        {row.credit > 0 ? row.credit.toFixed(2) : ""}
                      </td>
                      <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/55 px-2 py-1 text-right text-[11.5px] font-medium tabular-nums text-[#9d174d]">
                        {row.debit > 0 ? row.debit.toFixed(2) : ""}
                      </td>
                      <td className="bg-[#fef9c3]/80 px-2 py-1 text-right text-[11.5px] font-medium tabular-nums text-[#92400e]">
                        {row.closingBalance.toFixed(2)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Left Column Bottom Footer Strip: Balance : | Totals | Bal. : */}
          <div
            className={`flex shrink-0 flex-wrap items-center justify-between gap-3 bg-white px-4 py-1.5 text-[12px] ${
              cashPrintOnly ? "print:hidden" : ""
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="font-medium text-[#1e3a8a]">Balance :</span>
              <span className="font-medium tabular-nums text-[#171717]">
                {bankBookView.openingBank.toFixed(2)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 font-medium text-[#b91c1c]">
                &#9658; Totals
              </span>
              <div
                title="Total Bank Credit"
                className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#047857]"
              >
                {bankBookView.totals.credit.toFixed(2)}
              </div>
              <div
                title="Total Bank Debit"
                className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#9d174d]"
              >
                {bankBookView.totals.debit.toFixed(2)}
              </div>
              <span className="ml-1.5 font-medium text-[#b91c1c]">Bal. :</span>
              <div
                title="Bank Closing Balance"
                className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-[#fef9c3] px-1.5 text-[11.5px] font-medium tabular-nums text-[#92400e]"
              >
                {bankBookView.totals.closingBalance.toFixed(2)}
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT PANE: CREDIT BALANCE */}
        <aside
          className={`flex min-h-[260px] flex-col bg-[#9ca3af] lg:col-span-3 lg:min-h-0 print:mt-4 print:bg-white ${
            cashPrintOnly ? "print:hidden" : ""
          }`}
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#94a3b8] bg-white px-3 py-1.5">
            <h2 className="text-[12.5px] font-medium tracking-[0.02em] text-[#991b1b]">
              CREDIT BALANCE
            </h2>
            <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-[#991b1b]">
              <input
                type="checkbox"
                checked={totalOutstanding}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setTotalOutstanding(checked);
                  void handleShow(fromDate, toDate, checked);
                }}
                className="h-3.5 w-3.5 rounded accent-[#18a957]"
              />
              <span>2 Total Outstanding</span>
            </label>
          </div>

          <div className="min-h-0 flex-1 overflow-auto border-b border-[#64748b] print:overflow-visible">
            <table className="w-full border-collapse bg-white text-left">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
                  <th className="w-10 border-r border-[#94a3b8] px-2 py-1 text-[11px] font-medium">
                    Sno
                  </th>
                  <th className="border-r border-[#94a3b8] px-2 py-1 text-[11px] font-medium">
                    Customer Name
                  </th>
                  <th className="w-24 px-2 py-1 text-right text-[11px] font-medium">
                    Balance Amt
                  </th>
                </tr>
              </thead>
              <tbody>
                {busy ? (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr
                      key={`cred-skel-${idx}`}
                      className="border-b border-[#cbd5e1] bg-white"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/35 px-2 py-1 text-[11px] text-[#334155]">
                        {idx + 1}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2 py-1">
                        <div className="h-3 w-24 rounded bg-[#e2e8f0]" />
                      </td>
                      <td className="px-2 py-1">
                        <div className="ml-auto h-3 w-12 rounded bg-[#e2e8f0]" />
                      </td>
                    </tr>
                  ))
                ) : creditBalanceView.rows.length === 0 ? (
                  <tr className="border-b border-[#64748b] bg-white">
                    <td
                      colSpan={3}
                      className="px-3 py-6 text-center text-[11.5px] text-[#64748b]"
                    >
                      No credit balances found.
                    </td>
                  </tr>
                ) : (
                  creditBalanceView.rows.map((row, idx) => (
                    <tr
                      key={row.id}
                      className="border-b border-[#cbd5e1] bg-white transition-colors hover:bg-[#fefce8]"
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/30 px-2 py-1 text-[11px] text-[#334155]">
                        {idx + 1}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] font-medium text-[#171717]">
                        {row.customerName}
                      </td>
                      <td className="bg-[#f5c7cb]/45 px-2 py-1 text-right text-[11.5px] font-medium tabular-nums text-[#881337]">
                        {row.balanceAmt.toFixed(2)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Right Pane Bottom Footer: Cancel + Final Amt */}
          <div className="flex shrink-0 items-center justify-between gap-2 bg-white px-3 py-1.5">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex h-6.5 cursor-pointer items-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[11.5px] font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0] print:hidden"
            >
              Cancel
            </button>

            <div className="ml-auto flex items-center gap-1.5">
              <span className="text-[11.5px] font-medium text-[#1e3a8a]">
                Final Amt
              </span>
              <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#881337]">
                {creditBalanceView.finalAmt.toFixed(2)}
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* Print Date Selection & Thermal Receipt Preview Modal */}
      {printModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 print:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Cash Book Print Date Selection"
          onClick={() => {
            if (!isPrintingSlip) setPrintModalOpen(false);
          }}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-[420px] flex-col overflow-hidden border border-[#52525b] bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Copper Modal Bar */}
            <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
              <span className="text-[12.5px] font-medium uppercase">
                Cash Book Print — Select Date
              </span>
              <button
                type="button"
                onClick={() => setPrintModalOpen(false)}
                disabled={isPrintingSlip}
                aria-label="Close print modal"
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-white/30 bg-white/15 text-white hover:bg-white/25"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Date Selector */}
            <div className="flex items-center justify-between gap-3 border-b border-[#d4d4d8] bg-[#fafafa] px-4 py-2.5">
              <label
                htmlFor="cb-print-date"
                className="text-[12px] font-medium text-[#18181b]"
              >
                Select Date :
              </label>
              <div className="w-[170px]">
                <CustomDatePicker
                  id="cb-print-date"
                  ariaLabel="Print Date"
                  value={printDate}
                  onChange={handlePrintDateChange}
                  disabled={isPrintingSlip}
                  compact
                />
              </div>
            </div>

            {/* Thermal Slip Preview matching uploaded receipt */}
            <div className="flex-1 overflow-y-auto bg-[#e5e7eb] p-3">
              {isLoadingPrintSummary || !printSummary ? (
                <div className="border border-[#d4d4d8] bg-white py-10 text-center text-[12px] text-[#52525b]">
                  Calculating fresh Cash Book totals...
                </div>
              ) : (
                <div className="mx-auto w-full max-w-[310px] bg-white p-2.5 text-[11.5px] text-[#111827] shadow-xs">
                  <table className="w-full border-collapse border border-[#18181b]">
                    <tbody>
                      <tr className="border-b border-[#52525b]">
                        <td className="w-[46%] border-r border-[#52525b] px-2 py-1">
                          Date
                        </td>
                        <td className="px-2 py-1 text-center font-medium">
                          {formatTokenDateDisplay(printSummary.date)}
                        </td>
                      </tr>
                      <tr className="border-b border-[#52525b]">
                        <td className="border-r border-[#52525b] px-2 py-0.5">
                          Op. Cash
                        </td>
                        <td className="px-2 py-0.5 text-right font-medium tabular-nums">
                          {printSummary.opCash.toFixed(2)}
                        </td>
                      </tr>
                      <tr className="border-b border-[#52525b]">
                        <td className="border-r border-[#52525b] px-2 py-0.5">
                          Cash
                        </td>
                        <td className="px-2 py-0.5 text-right font-medium tabular-nums">
                          {printSummary.cash.toFixed(2)}
                        </td>
                      </tr>
                      <tr className="border-b border-[#52525b]">
                        <td className="border-r border-[#52525b] px-2 py-0.5">
                          Huid Cash
                        </td>
                        <td className="px-2 py-0.5 text-right font-medium tabular-nums">
                          {printSummary.huidCash.toFixed(2)}
                        </td>
                      </tr>
                      <tr className="border-b border-[#52525b]">
                        <td className="border-r border-[#52525b] px-2 py-0.5">
                          Cash Withdr
                        </td>
                        <td className="px-2 py-0.5 text-right tabular-nums">
                          {printSummary.cashWithdraw.toFixed(2)}
                        </td>
                      </tr>
                      <tr className="border-b border-[#52525b]">
                        <td className="border-r border-[#52525b] px-2 py-0.5">
                          Cash Deposit
                        </td>
                        <td className="px-2 py-0.5 text-right tabular-nums">
                          {printSummary.cashDeposit.toFixed(2)}
                        </td>
                      </tr>
                      <tr className="border-b border-[#52525b]">
                        <td className="border-r border-[#52525b] px-2 py-0.5">
                          Expences
                        </td>
                        <td className="px-2 py-0.5 text-right font-medium tabular-nums">
                          {printSummary.expenses.toFixed(2)}
                        </td>
                      </tr>
                      <tr className="border-b-4 border-double border-[#18181b]">
                        <td className="border-r border-[#52525b] px-2 py-1 font-medium">
                          Total Cash
                        </td>
                        <td className="px-2 py-1 text-right font-medium tabular-nums">
                          {printSummary.totalCash.toFixed(2)}
                        </td>
                      </tr>
                      <tr className="border-b border-[#52525b]">
                        <td className="border-r border-[#52525b] px-2 py-0.5 font-medium">
                          Op. UPI
                        </td>
                        <td className="px-2 py-0.5 text-right font-medium tabular-nums">
                          {printSummary.opUpi.toFixed(2)}
                        </td>
                      </tr>
                      <tr className="border-b border-[#52525b]">
                        <td className="border-r border-[#52525b] px-2 py-0.5">
                          UPI Jama
                        </td>
                        <td className="px-2 py-0.5 text-right tabular-nums">
                          {printSummary.upiJama.toFixed(2)}
                        </td>
                      </tr>
                      <tr className="border-b border-[#52525b]">
                        <td className="border-r border-[#52525b] px-2 py-0.5">
                          UPI Karchu
                        </td>
                        <td className="px-2 py-0.5 text-right tabular-nums">
                          {printSummary.upiKarchu.toFixed(2)}
                        </td>
                      </tr>
                      <tr className="border-b-4 border-double border-[#18181b]">
                        <td className="border-r border-[#52525b] px-2 py-1 font-medium">
                          Total UPI
                        </td>
                        <td className="px-2 py-1 text-right font-medium tabular-nums">
                          {printSummary.totalUpi.toFixed(2)}
                        </td>
                      </tr>
                      <tr className="border-b border-[#52525b]">
                        <td className="border-r border-[#52525b] px-2 py-0.5 font-medium">
                          Bank OP
                        </td>
                        <td className="px-2 py-0.5 text-right font-medium tabular-nums">
                          {printSummary.bankOp.toFixed(2)}
                        </td>
                      </tr>
                      <tr className="border-b border-[#52525b]">
                        <td className="border-r border-[#52525b] px-2 py-0.5">
                          Bank Jama
                        </td>
                        <td className="px-2 py-0.5 text-right tabular-nums">
                          {printSummary.bankJama.toFixed(2)}
                        </td>
                      </tr>
                      <tr className="border-b border-[#52525b]">
                        <td className="border-r border-[#52525b] px-2 py-0.5">
                          Bank Karchu
                        </td>
                        <td className="px-2 py-0.5 text-right tabular-nums">
                          {printSummary.bankKarchu.toFixed(2)}
                        </td>
                      </tr>
                      <tr className="border-b-4 border-double border-[#18181b]">
                        <td className="border-r border-[#52525b] px-2 py-1 font-medium">
                          Closing Bal
                        </td>
                        <td className="px-2 py-1 text-right font-medium tabular-nums">
                          {printSummary.closingBalance.toFixed(2)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#71717a] bg-[#8fd3f4] px-3.5 py-2">
              <span className="text-[11px] text-[#0f172a]">
                {connectedPrinter
                  ? `Printer: ${connectedPrinter.name}`
                  : "80mm Thermal Slip"}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isPrintingSlip || isLoadingPrintSummary}
                  onClick={() => void handleConfirmThermalPrint()}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 border border-[#71717a] bg-[#e4e4e7] px-4 text-[12px] font-medium text-[#18181b] shadow-2xs hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <PrintIcon className="h-3.5 w-3.5" />
                  <span>{isPrintingSlip ? "Printing..." : "Print"}</span>
                </button>
                <button
                  type="button"
                  disabled={isPrintingSlip}
                  onClick={() => setPrintModalOpen(false)}
                  className="inline-flex h-8 cursor-pointer items-center border border-[#71717a] bg-[#e4e4e7] px-3 text-[12px] font-medium text-[#18181b] shadow-2xs hover:bg-white disabled:opacity-60"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
