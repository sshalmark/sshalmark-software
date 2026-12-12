"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  collection,
  doc,
  limit,
  orderBy,
  query,
  Timestamp,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  serverAddDoc,
  serverDeleteDoc,
  serverGetCount,
  serverGetDocs,
  serverUpdateDoc,
} from "@/lib/firestoreServer";
import { focusNextFormControl } from "@/lib/keyboardNav";
import { fetchBusinessSettings } from "@/lib/settings";
import { SubMenuIcon } from "@/components/Icons";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { NumberInput } from "@/components/NumberInput";
import { useToast } from "@/components/ToastProvider";
import type { CustomerPartyOption } from "@/components/QuickNewPartyModal";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

const QuickNewPartyModal = dynamic(
  () =>
    import("@/components/QuickNewPartyModal").then(
      (m) => m.QuickNewPartyModal
    ),
  { ssr: false }
);

type PaymentMode = "Cash" | "RTGS";
type HallmarkBillStatus = "Paid" | "Partial" | "Not Paid";

interface CustomerWithCategory extends CustomerPartyOption {
  category: string;
}

interface HallmarkBillSummary {
  id: string;
  billNo: string;
  billDate: string;
  recWeight: number;
  recPieces: number;
  netAmount: number;
  paidAmount: number;
  pendingAmount: number;
  status: HallmarkBillStatus;
}

interface HallmarkLedgerState {
  balance: number;
  bills: HallmarkBillSummary[];
}

interface ReceiptRecord {
  id: string;
  entrySequence: number;
  entryNo: string;
  entryDate: string;
  groupName: string;
  ledgerId: string;
  ledgerName: string;
  openingBalance: number;
  transactionType: "DIRECT PAYMENT";
  paidCash: number;
  discount: number;
  accountNo: string;
  paymentMode: PaymentMode;
  description: string;
  closingBalance: number;
  billCategory?: string;
  createdAtMs: number;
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

function mapDocToReceipt(
  docSnap: QueryDocumentSnapshot<DocumentData>
): ReceiptRecord {
  const d = docSnap.data();
  const paymentMode: PaymentMode = d.paymentMode === "RTGS" ? "RTGS" : "Cash";
  return {
    id: docSnap.id,
    entrySequence: typeof d.entrySequence === "number" ? d.entrySequence : 0,
    entryNo: String(d.entryNo ?? ""),
    entryDate: String(d.entryDate ?? ""),
    groupName: String(d.groupName ?? "Customer"),
    ledgerId: String(d.ledgerId ?? ""),
    ledgerName: String(d.ledgerName ?? ""),
    openingBalance: Number(d.openingBalance ?? 0),
    transactionType: "DIRECT PAYMENT",
    paidCash: Number(d.paidCash ?? 0),
    discount: Number(d.discount ?? 0),
    accountNo: String(d.accountNo ?? ""),
    paymentMode,
    description: String(d.description ?? ""),
    closingBalance: Number(d.closingBalance ?? 0),
    billCategory: d.billCategory ? String(d.billCategory) : undefined,
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

async function fetchHallmarkingLedgerState(
  customerId: string
): Promise<HallmarkLedgerState> {
  const [hbSnap, rcSnap] = await Promise.all([
    serverGetDocs(
      query(
        collection(db, "hallmarkingBills"),
        where("partyId", "==", customerId)
      ),
      "hallmarkingBills:balance"
    ),
    serverGetDocs(
      query(collection(db, "receipts"), where("ledgerId", "==", customerId)),
      "receipts:balance"
    ),
  ]);

  let totalBilled = 0;
  const rawBills: Array<{
    id: string;
    billNo: string;
    billDate: string;
    recWeight: number;
    recPieces: number;
    netAmount: number;
    createdAtMs: number;
  }> = [];

  for (const docSnap of hbSnap.docs) {
    const d = docSnap.data();
    const netAmt = roundTwo(Number(d.netAmount ?? 0));
    totalBilled += netAmt;
    rawBills.push({
      id: docSnap.id,
      billNo: String(d.billNo ?? docSnap.id),
      billDate: String(d.billDate ?? ""),
      recWeight: roundTwo(Number(d.totalRecWeight ?? 0)),
      recPieces: Math.round(Number(d.totalRecPieces ?? 0)),
      netAmount: netAmt,
      createdAtMs: extractCreatedAtMs(d.createdAt),
    });
  }

  let receiptPool = 0;
  for (const docSnap of rcSnap.docs) {
    const d = docSnap.data();
    receiptPool += Number(d.paidCash ?? 0) + Number(d.discount ?? 0);
  }
  receiptPool = roundTwo(receiptPool);

  // Allocate receipts chronologically (FIFO) across hallmarking bills
  rawBills.sort((a, b) => {
    const cmp = a.billDate.localeCompare(b.billDate);
    if (cmp !== 0) return cmp;
    return a.createdAtMs - b.createdAtMs;
  });

  let remainingPool = receiptPool;
  const billsAsc: HallmarkBillSummary[] = rawBills.map((b) => {
    const applied =
      b.netAmount > 0 && remainingPool > 0
        ? roundTwo(Math.min(b.netAmount, remainingPool))
        : 0;
    remainingPool = roundTwo(Math.max(0, remainingPool - applied));
    const pending = roundTwo(Math.max(0, b.netAmount - applied));
    let status: HallmarkBillStatus = "Not Paid";
    if (b.netAmount <= 0 || pending <= 0.01) {
      status = "Paid";
    } else if (applied > 0.01) {
      status = "Partial";
    }
    return {
      id: b.id,
      billNo: b.billNo,
      billDate: b.billDate,
      recWeight: b.recWeight,
      recPieces: b.recPieces,
      netAmount: b.netAmount,
      paidAmount: applied,
      pendingAmount: pending,
      status,
    };
  });

  // Display newest hallmarking bills first
  billsAsc.reverse();

  return {
    balance: roundTwo(totalBilled - receiptPool),
    bills: billsAsc,
  };
}

export function ReceiptModule() {
  const toast = useToast();

  // Reference data
  const [customers, setCustomers] = useState<CustomerWithCategory[]>([]);
  const [defaultBankAccount, setDefaultBankAccount] = useState("");
  const [todayIso, setTodayIso] = useState("");

  // 1. Entry Details
  const [entrySequence, setEntrySequence] = useState(1);
  const [entryNo, setEntryNo] = useState("");
  const [entryDate, setEntryDate] = useState("");
  const [groupName, setGroupName] = useState("Customer");
  const [ledgerId, setLedgerId] = useState("");
  const [ledgerName, setLedgerName] = useState("");
  const [currentBalance, setCurrentBalance] = useState<number>(0);
  const [hallmarkBills, setHallmarkBills] = useState<HallmarkBillSummary[]>([]);
  const [isLoadingBalance, setIsLoadingBalance] = useState(false);

  // 3. Cash Payment Details & 4. Payment Mode Options
  const [paidCash, setPaidCash] = useState("");
  const [discount, setDiscount] = useState("");
  const [accountNo, setAccountNo] = useState("");
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("Cash");

  // 5. Additional Details
  const [description, setDescription] = useState("");

  // Today's receipts list
  const [todayReceipts, setTodayReceipts] = useState<ReceiptRecord[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ReceiptRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // UI state
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [newPartyOpen, setNewPartyOpen] = useState(false);

  const firstFieldRef = useRef<HTMLInputElement>(null);
  const pendingFocusFirstRef = useRef(false);
  const isSubmittingRef = useRef(false);

  useEffect(() => {
    firstFieldRef.current?.focus();
    const today = getTodayIso();
    let active = true;

    Promise.all([
      serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:list"
      ),
      fetchBusinessSettings(),
      serverGetDocs(
        query(collection(db, "receipts"), orderBy("createdAt", "desc"), limit(1)),
        "receipts:latestSeq"
      ),
      serverGetDocs(
        query(collection(db, "receipts"), where("entryDate", "==", today)),
        "receipts:today"
      ),
    ])
      .then(
        async ([
          customersSnap,
          bizSettings,
          latestReceiptSnap,
          todaySnap,
        ]) => {
          if (!active) return;

          setTodayIso(today);
          setEntryDate((prev) => prev || today);
          setDefaultBankAccount(bizSettings.bank.bankAccount);

          setCustomers(
            customersSnap.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                category: String(data.category ?? "Customer").trim() || "Customer",
                name: String(data.name ?? "").trim(),
                city: String(data.city ?? "").trim(),
                state: String(data.state ?? "").trim(),
                address: String(data.address ?? "").trim(),
                bisLicensee: String(data.bisLicensee ?? "").trim(),
                mobileNo: String(data.mobileNo ?? "").trim(),
                mobileNo2: String(data.mobileNo2 ?? "").trim(),
                gstin: String(data.gstin ?? "").trim(),
                stationType:
                  data.stationType === "Out Station" ? "Out Station" : "Local",
              };
            })
          );

          const latestSeqRaw = latestReceiptSnap.docs[0]?.data()?.entrySequence;
          let nextSeq = 1;
          if (!latestReceiptSnap.empty) {
            if (typeof latestSeqRaw === "number" && Number.isFinite(latestSeqRaw)) {
              nextSeq = latestSeqRaw + 1;
            } else {
              const countSnap = await serverGetCount(
                collection(db, "receipts"),
                "receipts:countFallback"
              );
              nextSeq = countSnap.data().count + 1;
            }
          }
          if (!active) return;
          setEntrySequence(nextSeq);
          setEntryNo(String(nextSeq));

          const todays = todaySnap.docs
            .map(mapDocToReceipt)
            .sort((a, b) => b.createdAtMs - a.createdAtMs);
          setTodayReceipts(todays);
          setIsLoading(false);
        }
      )
      .catch((err: unknown) => {
        if (!active) return;
        setTodayIso(today);
        setEntryDate((prev) => prev || today);
        toast.error(
          err instanceof Error ? err.message : "Failed to load Receipt data."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  useEffect(() => {
    if (!isSaving && pendingFocusFirstRef.current) {
      pendingFocusFirstRef.current = false;
      firstFieldRef.current?.focus();
    }
  }, [isSaving]);

  const groupOptions = useMemo(() => {
    const fromCustomers = customers
      .map((c) => c.category)
      .filter(Boolean);
    return Array.from(new Set([...DEFAULT_GROUPS, ...fromCustomers]));
  }, [customers]);

  const filteredLedgers = useMemo(() => {
    if (!groupName || groupName === "All Ledgers") return customers;
    const matched = customers.filter(
      (c) => c.category.toLowerCase() === groupName.toLowerCase()
    );
    return matched.length > 0 ? matched : customers;
  }, [customers, groupName]);

  const ledgerOptions = useMemo<SelectOption[]>(
    () =>
      filteredLedgers.map((c) => ({
        value: c.id,
        label: c.city ? `${c.name} (${c.city})` : c.name,
      })),
    [filteredLedgers]
  );

  const handleLedgerSelect = (selectedId: string) => {
    if (!selectedId) {
      setLedgerId("");
      setLedgerName("");
      setCurrentBalance(0);
      setHallmarkBills([]);
      setAccountNo("");
      return;
    }

    const found = customers.find((c) => c.id === selectedId);
    if (!found) return;

    setLedgerId(found.id);
    setLedgerName(found.name);
    setGroupName(found.category || "Customer");
    if (paymentMode === "RTGS" && defaultBankAccount) {
      setAccountNo(defaultBankAccount);
    } else {
      setAccountNo(found.id.slice(0, 8).toUpperCase());
    }

    setIsLoadingBalance(true);
    fetchHallmarkingLedgerState(found.id)
      .then((state) => {
        setCurrentBalance(state.balance);
        setHallmarkBills(state.bills);
      })
      .catch(() => {
        setCurrentBalance(0);
        setHallmarkBills([]);
      })
      .finally(() => {
        setIsLoadingBalance(false);
      });
  };

  const handlePaymentModeChange = (mode: PaymentMode) => {
    setPaymentMode(mode);
    if (mode === "RTGS" && defaultBankAccount) {
      setAccountNo(defaultBankAccount);
    } else if (mode === "Cash" && ledgerId) {
      setAccountNo(ledgerId.slice(0, 8).toUpperCase());
    }
  };

  const remainingBalance = useMemo(() => {
    const paid = Number(paidCash || 0);
    const disc = Number(discount || 0);
    return roundTwo(
      currentBalance -
        ((Number.isNaN(paid) ? 0 : paid) + (Number.isNaN(disc) ? 0 : disc))
    );
  }, [currentBalance, discount, paidCash]);

  const resetForm = (nextSeq: number) => {
    setEditingId(null);
    setEntrySequence(nextSeq);
    setEntryNo(String(nextSeq));
    setEntryDate(todayIso || getTodayIso());
    setGroupName("Customer");
    setLedgerId("");
    setLedgerName("");
    setCurrentBalance(0);
    setHallmarkBills([]);
    setPaidCash("");
    setDiscount("");
    setAccountNo("");
    setPaymentMode("Cash");
    setDescription("");
  };

  const handleStartEdit = (row: ReceiptRecord) => {
    setEditingId(row.id);
    setEntryNo(row.entryNo);
    setEntryDate(row.entryDate);
    setGroupName(row.groupName || "Customer");
    setLedgerId(row.ledgerId);
    setLedgerName(row.ledgerName);
    setCurrentBalance(row.openingBalance);
    setPaidCash(row.paidCash ? String(row.paidCash) : "");
    setDiscount(row.discount ? String(row.discount) : "");
    setAccountNo(row.accountNo);
    setPaymentMode(row.paymentMode);
    setDescription(row.description);
    if (row.ledgerId) {
      fetchHallmarkingLedgerState(row.ledgerId)
        .then((state) => setHallmarkBills(state.bills))
        .catch(() => setHallmarkBills([]));
    }
    toast.info(`Editing Receipt #${row.entryNo}.`);
    firstFieldRef.current?.focus();
  };

  const handleCancelEdit = () => {
    resetForm(entrySequence);
    toast.info("Edit cancelled.");
    firstFieldRef.current?.focus();
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingRef.current) return;

    if (!entryNo.trim()) {
      toast.error("Entry No. is required.");
      firstFieldRef.current?.focus();
      return;
    }
    if (!entryDate) {
      toast.error("Please select a Date.");
      return;
    }
    if (!ledgerName.trim()) {
      toast.error("Please select a Ledger Name.");
      return;
    }

    const paidCashNum = roundTwo(Number(paidCash || 0));
    const discountNum = roundTwo(Number(discount || 0));
    if (
      Number.isNaN(paidCashNum) ||
      Number.isNaN(discountNum) ||
      (paidCashNum <= 0 && discountNum <= 0)
    ) {
      toast.error("Please enter a valid Paid Cash or Discount amount.");
      return;
    }

    const activeSeq = editingId
      ? todayReceipts.find((r) => r.id === editingId)?.entrySequence ??
        entrySequence
      : Number(entryNo) || entrySequence;

    const payloadBase = {
      entrySequence: activeSeq,
      entryNo: entryNo.trim(),
      entryDate,
      groupName: groupName.trim() || "Customer",
      ledgerId,
      ledgerName: ledgerName.trim(),
      openingBalance: currentBalance,
      transactionType: "DIRECT PAYMENT" as const,
      paidCash: paidCashNum,
      discount: discountNum,
      accountNo: accountNo.trim(),
      paymentMode,
      description: description.trim(),
      closingBalance: remainingBalance,
      billCategory: "hallmarking",
    };

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      const currentToday = todayIso || getTodayIso();

      if (editingId) {
        await serverUpdateDoc(
          doc(db, "receipts", editingId),
          payloadBase,
          "receipts:update"
        );

        const existing = todayReceipts.find((r) => r.id === editingId);
        const updatedRecord: ReceiptRecord = {
          id: editingId,
          ...payloadBase,
          createdAtMs: existing?.createdAtMs ?? Date.now(),
        };

        setTodayReceipts((prev) =>
          payloadBase.entryDate === currentToday
            ? prev.map((r) => (r.id === editingId ? updatedRecord : r))
            : prev.filter((r) => r.id !== editingId)
        );

        resetForm(entrySequence);
        toast.success(`Receipt #${updatedRecord.entryNo} updated.`);
        pendingFocusFirstRef.current = true;
      } else {
        const now = Timestamp.now();
        const docRef = await serverAddDoc(
          collection(db, "receipts"),
          {
            ...payloadBase,
            createdAt: now,
          },
          "receipts:create"
        );

        const newRecord: ReceiptRecord = {
          id: docRef.id,
          ...payloadBase,
          createdAtMs: now.toMillis(),
        };

        if (payloadBase.entryDate === currentToday) {
          setTodayReceipts((prev) => [newRecord, ...prev]);
        }

        const nextSeq = Math.max(entrySequence, activeSeq) + 1;
        resetForm(nextSeq);
        toast.success(`Receipt #${newRecord.entryNo} saved.`);
        pendingFocusFirstRef.current = true;
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save Receipt."
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);

    try {
      await serverDeleteDoc(
        doc(db, "receipts", deleteTarget.id),
        "receipts:delete"
      );
      const deletedId = deleteTarget.id;

      setTodayReceipts((prev) => prev.filter((r) => r.id !== deletedId));
      if (editingId === deletedId) {
        resetForm(entrySequence);
      }
      setDeleteTarget(null);
      toast.success(`Receipt #${deleteTarget.entryNo} deleted.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to delete Receipt."
      );
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleFormKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Enter") return;

    const target = event.target as HTMLElement | null;
    if (!target) return;

    if (
      target.closest('[data-popover-panel="true"]') ||
      target.hasAttribute("data-enter-control") ||
      target.tagName === "BUTTON"
    ) {
      return;
    }

    if (target.tagName === "TEXTAREA" && event.shiftKey) return;

    event.preventDefault();
    focusNextFormControl(target);
  };

  const todayTotalPaid = useMemo(
    () =>
      roundTwo(todayReceipts.reduce((sum, row) => sum + row.paidCash, 0)),
    [todayReceipts]
  );

  return (
    <>
      <div className="flex flex-1 flex-col bg-[#fafafa]">
        {/* Secondary Toolbar */}
        <div className="flex h-11 w-full items-center justify-between border-b border-[#e6e8eb] bg-white px-4">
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
            <span className="truncate font-medium text-[#171717]">Receipt</span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b]">
              Entry No:{" "}
              <span className="font-medium text-[#171717]">
                {entryNo || "..."}
              </span>
            </span>
            <span className="hidden items-center gap-1.5 rounded-md border border-[#bbf7d0] bg-[#ecfdf5] px-2.5 py-1 text-[11.5px] font-medium text-[#047857] sm:inline-flex">
              Today: ₹ {todayTotalPaid.toFixed(2)}
            </span>
          </div>
        </div>

        {/* Main Workspace */}
        <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 sm:p-5">
          <form onSubmit={handleSave} onKeyDown={handleFormKeyDown} className="space-y-4">
            {/* Top Row: 1. Entry Details + 2. Transaction Type */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
              {/* 1. Entry Details */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white lg:col-span-3">
                <div className="flex items-center justify-between border-b border-[#f0f1f3] px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                      <SubMenuIcon name="receipt" className="h-3.5 w-3.5" />
                    </span>
                    <h1 className="text-[13.5px] font-medium text-[#171717]">
                      {editingId
                        ? `Edit Receipt #${entryNo}`
                        : "1. Entry Details"}
                    </h1>
                  </div>
                  {editingId && (
                    <span className="rounded border border-[#bfdbfe] bg-[#eff6ff] px-2 py-0.5 text-[11px] font-medium text-[#1d4ed8]">
                      Editing #{entryNo}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="rc-entry-no"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Entry No.
                    </label>
                    <NumberInput
                      ref={firstFieldRef}
                      id="rc-entry-no"
                      allowDecimal={false}
                      value={entryNo}
                      onValueChange={setEntryNo}
                      placeholder="Entry No."
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-medium text-[#171717] placeholder:font-normal placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="rc-date"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Date
                    </label>
                    <CustomDatePicker
                      id="rc-date"
                      ariaLabel="Receipt Date"
                      value={entryDate}
                      onChange={setEntryDate}
                      placeholder="Select date"
                      disabled={isSaving}
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="rc-group"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Group Name
                    </label>
                    <SearchableSelect
                      id="rc-group"
                      ariaLabel="Group Name"
                      value={groupName}
                      onChange={setGroupName}
                      options={groupOptions}
                      placeholder="Select Group"
                      searchPlaceholder="Search group..."
                      disabled={isSaving}
                    />
                  </div>

                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="rc-ledger"
                        className="text-[11.5px] font-medium text-[#52525b]"
                      >
                        Ledger Name <span className="text-[#dc2626]">*</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setNewPartyOpen(true)}
                        disabled={isSaving}
                        className="cursor-pointer rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 py-0.5 text-[10.5px] font-medium text-[#047857] transition-colors hover:bg-[#d1fae5]"
                      >
                        + New
                      </button>
                    </div>
                    <SearchableSelect
                      id="rc-ledger"
                      ariaLabel="Ledger Name"
                      value={ledgerId}
                      onChange={handleLedgerSelect}
                      options={ledgerOptions}
                      placeholder={
                        isLoading ? "Loading ledgers..." : "Select Ledger Name"
                      }
                      searchPlaceholder="Search ledger / customer..."
                      emptyMessage="No ledgers found"
                      allowClear
                      disabled={isSaving}
                    />
                  </div>

                  <div className="flex flex-col gap-1 sm:col-span-2 lg:col-span-2">
                    <span className="text-[11.5px] font-medium text-[#52525b]">
                      Hallmarking Balance
                    </span>
                    <div className="flex h-8 items-center justify-between rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 text-[12.5px]">
                      <span className="text-[#6b7280]">Hallmarking Due</span>
                      <span className="font-medium text-[#171717]">
                        {isLoadingBalance
                          ? "Calculating..."
                          : `₹ ${currentBalance.toFixed(2)}`}
                      </span>
                    </div>
                  </div>
                </div>
              </section>

              {/* 2. Transaction Type */}
              <section className="flex flex-col justify-between rounded-lg border border-[#e6e8eb] bg-white">
                <div className="border-b border-[#f0f1f3] px-4 py-2.5">
                  <h2 className="text-[13.5px] font-medium text-[#171717]">
                    2. Transaction Type
                  </h2>
                </div>

                <div className="flex flex-1 flex-col justify-center p-4">
                  <div className="rounded-md border border-[#bbf7d0] bg-[#ecfdf5] px-3.5 py-3 text-center">
                    <div className="text-[10.5px] font-normal uppercase tracking-[0.05em] text-[#047857]">
                      Transaction Mode
                    </div>
                    <div className="mt-1 text-[14px] font-medium tracking-[0.03em] text-[#065f46]">
                      DIRECT PAYMENT
                    </div>
                  </div>
                </div>
              </section>
            </div>

            {/* Bottom Row: 3. Cash Payment Details | 4. Payment Mode Options | 5. Additional Details + Save */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* 3. Cash Payment Details */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white">
                <div className="border-b border-[#f0f1f3] px-4 py-2.5">
                  <h2 className="text-[13.5px] font-medium text-[#171717]">
                    3. Cash Payment Details
                  </h2>
                </div>

                <div className="space-y-3 p-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="rc-paid-cash"
                        className="text-[11.5px] font-medium text-[#52525b]"
                      >
                        Paid Cash
                      </label>
                      <NumberInput
                        id="rc-paid-cash"
                        maxDecimals={2}
                        value={paidCash}
                        onValueChange={setPaidCash}
                        placeholder="Paid amount"
                        disabled={isSaving}
                        className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>

                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="rc-discount"
                        className="text-[11.5px] font-medium text-[#52525b]"
                      >
                        Discount
                      </label>
                      <NumberInput
                        id="rc-discount"
                        maxDecimals={2}
                        value={discount}
                        onValueChange={setDiscount}
                        placeholder="Discount"
                        disabled={isSaving}
                        className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="rc-account-no"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Account No.
                    </label>
                    <input
                      id="rc-account-no"
                      type="text"
                      value={accountNo}
                      onChange={(e) => setAccountNo(e.target.value)}
                      placeholder="Account number / reference"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>
                </div>
              </section>

              {/* 4. Payment Mode Options */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white">
                <div className="border-b border-[#f0f1f3] px-4 py-2.5">
                  <h2 className="text-[13.5px] font-medium text-[#171717]">
                    4. Payment Mode Options
                  </h2>
                </div>

                <div className="space-y-2.5 p-4">
                  {(
                    [
                      {
                        value: "Cash",
                        desc: "Direct cash receipt entry",
                      },
                      {
                        value: "RTGS",
                        desc: "Bank RTGS / NEFT transfer",
                      },
                    ] as const
                  ).map((opt) => (
                    <label
                      key={opt.value}
                      className={`flex cursor-pointer items-center justify-between rounded-md border px-3 py-2.5 text-[12.5px] transition-colors ${
                        paymentMode === opt.value
                          ? "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                          : "border-[#e4e4e7] bg-[#fafafa] text-[#27272a] hover:bg-white"
                      }`}
                    >
                      <span className="flex items-center gap-2 font-medium">
                        <input
                          type="radio"
                          name="paymentMode"
                          value={opt.value}
                          checked={paymentMode === opt.value}
                          onChange={() => handlePaymentModeChange(opt.value)}
                          disabled={isSaving}
                          className="h-3.5 w-3.5 accent-[#18a957]"
                        />
                        <span>{opt.value}</span>
                      </span>
                      <span className="text-[11px] font-normal text-[#6b7280]">
                        {opt.desc}
                      </span>
                    </label>
                  ))}
                </div>
              </section>

              {/* 5. Additional Details + Save */}
              <section className="flex flex-col justify-between rounded-lg border border-[#e6e8eb] bg-white">
                <div>
                  <div className="border-b border-[#f0f1f3] px-4 py-2.5">
                    <h2 className="text-[13.5px] font-medium text-[#171717]">
                      5. Additional Details
                    </h2>
                  </div>

                  <div className="space-y-3 p-4">
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="rc-description"
                        className="text-[11.5px] font-medium text-[#52525b]"
                      >
                        Description
                      </label>
                      <input
                        id="rc-description"
                        type="text"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Receipt notes / remarks"
                        disabled={isSaving}
                        className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>

                    <div className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-medium text-[#52525b]">
                        Cash Balance
                      </span>
                      <div className="flex h-8 items-center justify-between rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 text-[12.5px]">
                        <span className="text-[#6b7280]">
                          Remaining Balance
                        </span>
                        <span
                          className={`font-medium ${
                            remainingBalance > 0
                              ? "text-[#b45309]"
                              : "text-[#047857]"
                          }`}
                        >
                          ₹ {remainingBalance.toFixed(2)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-[#e6e8eb] bg-[#fafafa] px-4 py-3">
                  {editingId && (
                    <button
                      type="button"
                      onClick={handleCancelEdit}
                      disabled={isSaving}
                      className="inline-flex h-8 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-3 text-[12.5px] font-normal text-[#3f3f46] hover:bg-[#f4f4f5]"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="inline-flex h-8 cursor-pointer items-center justify-center rounded-md bg-[#18a957] px-5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:opacity-60"
                  >
                    {isSaving
                      ? "Saving..."
                      : editingId
                        ? "Update Receipt"
                        : "Save Receipt"}
                  </button>
                </div>
              </section>
            </div>
          </form>

          {/* Customer Hallmarking Bills Status */}
          {ledgerId && (
            <section className="overflow-hidden rounded-lg border border-[#e6e8eb] bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e6e8eb] bg-white px-4 py-2.5">
                <div className="flex items-center gap-2 text-[12.5px]">
                  <span className="font-medium text-[#171717]">
                    Hallmarking Bills — {ledgerName}
                  </span>
                  <span className="rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 py-0.5 text-[11px] font-medium text-[#047857]">
                    {hallmarkBills.length}{" "}
                    {hallmarkBills.length === 1 ? "bill" : "bills"}
                  </span>
                </div>
                <span className="text-[11.5px] text-[#6b7280]">
                  Showing Hallmarking Bills only · Click a bill to fill description
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[#e6e8eb] bg-[#fafafa] text-[11px] font-medium uppercase tracking-[0.04em] text-[#52525b]">
                      <th className="px-3 py-2">S.No</th>
                      <th className="px-3 py-2">Bill No</th>
                      <th className="px-3 py-2">Bill Date</th>
                      <th className="px-3 py-2 text-right">Rec Wt (g)</th>
                      <th className="px-3 py-2 text-right">Rec Pcs</th>
                      <th className="px-3 py-2 text-right">Net Amt</th>
                      <th className="px-3 py-2 text-right">Paid</th>
                      <th className="px-3 py-2 text-right">Balance</th>
                      <th className="px-3 py-2 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f0f1f3] text-[12.5px]">
                    {isLoadingBalance ? (
                      <tr>
                        <td
                          colSpan={9}
                          className="px-3 py-5 text-center text-[12.5px] text-[#6b7280]"
                        >
                          Loading hallmarking bills...
                        </td>
                      </tr>
                    ) : hallmarkBills.length === 0 ? (
                      <tr>
                        <td
                          colSpan={9}
                          className="px-3 py-5 text-center text-[12.5px] text-[#6b7280]"
                        >
                          No hallmarking bills found for {ledgerName}.
                        </td>
                      </tr>
                    ) : (
                      hallmarkBills.map((bill, idx) => (
                        <tr
                          key={bill.id}
                          onClick={() =>
                            setDescription(`Payment against ${bill.billNo}`)
                          }
                          className="cursor-pointer transition-colors hover:bg-[#fafafa]"
                        >
                          <td className="px-3 py-2 text-[#6b7280]">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-2 font-medium text-[#171717]">
                            {bill.billNo}
                          </td>
                          <td className="px-3 py-2 text-[#52525b]">
                            {bill.billDate || "—"}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-[#3f3f46]">
                            {bill.recWeight.toFixed(3)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-[#3f3f46]">
                            {bill.recPieces}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums font-medium text-[#171717]">
                            ₹ {bill.netAmount.toFixed(2)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-[#047857]">
                            ₹ {bill.paidAmount.toFixed(2)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums font-medium text-[#b45309]">
                            ₹ {bill.pendingAmount.toFixed(2)}
                          </td>
                          <td className="px-3 py-2 text-center">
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
                </table>
              </div>
            </section>
          )}

          {/* Today's Receipts List */}
          <section className="overflow-hidden rounded-lg border border-[#e6e8eb] bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e6e8eb] bg-white px-4 py-2.5">
              <div className="flex items-center gap-2 text-[12.5px]">
                <span className="font-medium text-[#171717]">
                  Today&apos;s Receipts
                </span>
                <span className="rounded border border-[#e4e4e7] bg-[#fafafa] px-2 py-0.5 text-[11px] text-[#52525b]">
                  {todayIso || "Today"}
                </span>
                <span className="rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 py-0.5 text-[11px] font-medium text-[#047857]">
                  {todayReceipts.length}{" "}
                  {todayReceipts.length === 1 ? "entry" : "entries"}
                </span>
              </div>

              <span className="text-[12px] text-[#52525b]">
                Total Received:{" "}
                <span className="font-medium text-[#047857]">
                  ₹ {todayTotalPaid.toFixed(2)}
                </span>
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                    <th className="w-12 px-4 py-2 text-[11.5px] font-medium text-[#8b8d94]">
                      #
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Entry No.
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Date
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Group / Ledger
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Mode
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Account No.
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                      Paid Cash
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                      Discount
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                      Cash Balance
                    </th>
                    <th className="w-24 border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    Array.from({ length: 4 }).map((_, idx) => (
                      <tr
                        key={`rc-skel-${idx}`}
                        className="border-b border-[#f0f1f3] last:border-b-0"
                      >
                        <td className="px-4 py-2.5 text-[12px] text-[#a1a1aa]">
                          {idx + 1}
                        </td>
                        {Array.from({ length: 9 }).map((__, colIdx) => (
                          <td
                            key={`rc-skel-${idx}-${colIdx}`}
                            className="border-l border-[#f4f4f6] px-3 py-2.5"
                          >
                            <div className="h-3.5 w-20 rounded bg-[#f4f4f5]" />
                          </td>
                        ))}
                      </tr>
                    ))
                  ) : todayReceipts.length === 0 ? (
                    <tr>
                      <td
                        colSpan={10}
                        className="px-4 py-8 text-center text-[12.5px] text-[#8b8d94]"
                      >
                        No receipts recorded for today yet.
                      </td>
                    </tr>
                  ) : (
                    todayReceipts.map((row, idx) => (
                      <tr
                        key={row.id}
                        className={`border-b border-[#f0f1f3] transition-colors last:border-b-0 ${
                          editingId === row.id
                            ? "bg-[#eff6ff]/60"
                            : "hover:bg-[#fafafa]"
                        }`}
                      >
                        <td className="px-4 py-2.5 text-[12px] text-[#8b8d94]">
                          {idx + 1}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12.5px] font-medium text-[#171717]">
                          {row.entryNo}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                          {row.entryDate}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12.5px]">
                          <div className="font-medium text-[#171717]">
                            {row.ledgerName}
                          </div>
                          <div className="text-[11px] text-[#8b8d94]">
                            {row.groupName}
                            {row.description ? ` · ${row.description}` : ""}
                          </div>
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[11.5px]">
                          <span className="inline-flex rounded border border-[#e4e4e7] bg-[#fafafa] px-2 py-0.5 text-[#3f3f46]">
                            {row.paymentMode}
                          </span>
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                          {row.accountNo || "—"}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-right text-[12.5px] font-medium text-[#047857]">
                          ₹ {row.paidCash.toFixed(2)}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-right text-[12px] text-[#3f3f46]">
                          ₹ {row.discount.toFixed(2)}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-right text-[12px] font-medium text-[#171717]">
                          ₹ {row.closingBalance.toFixed(2)}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2">
                          <div className="flex items-center justify-end gap-1.5">
                            <EditActionButton
                              onClick={() => handleStartEdit(row)}
                              label={`Edit Receipt #${row.entryNo}`}
                            />
                            <DeleteActionButton
                              onClick={() => setDeleteTarget(row)}
                              label={`Delete Receipt #${row.entryNo}`}
                            />
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </main>
      </div>

      <QuickNewPartyModal
        open={newPartyOpen}
        onClose={() => setNewPartyOpen(false)}
        onCreated={(newParty) => {
          const withCategory: CustomerWithCategory = {
            ...newParty,
            category: "Customer",
          };
          setCustomers((prev) =>
            [...prev, withCategory].sort((a, b) => a.name.localeCompare(b.name))
          );
          setLedgerId(withCategory.id);
          setLedgerName(withCategory.name);
          setGroupName("Customer");
          setCurrentBalance(0);
          setAccountNo(
            paymentMode === "RTGS" && defaultBankAccount
              ? defaultBankAccount
              : withCategory.id.slice(0, 8).toUpperCase()
          );
        }}
      />

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete Receipt"
        description={`Are you sure you want to delete Receipt "#${
          deleteTarget?.entryNo ?? ""
        }"? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </>
  );
}
