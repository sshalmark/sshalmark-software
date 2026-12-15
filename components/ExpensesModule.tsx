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
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  serverAddDoc,
  serverDeleteDoc,
  serverGetDocs,
  serverUpdateDoc,
} from "@/lib/firestoreServer";
import { focusNextFormControl } from "@/lib/keyboardNav";
import { useAuth } from "@/components/AuthProvider";
import { CloseIcon } from "@/components/Icons";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { NumberInput } from "@/components/NumberInput";
import { useToast } from "@/components/ToastProvider";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

type ExpensePaymentMode = "Cash" | "PhonePe";

interface ExpenseVoucherRecord {
  id: string;
  voucherSequence: number;
  voucherNo: string;
  expenseDate: string;
  entryTime: string;
  ledgerName: string;
  paymentMode: ExpensePaymentMode;
  debitAmount: number;
  creditAmount: number;
  narration: string;
  createdAtMs: number;
}

const DEFAULT_EXPENSE_LEDGERS = [
  "Office Expenses",
  "Staff Salary",
  "Shop Rent",
  "Electricity Bill",
  "Lab Chemicals & Consumables",
  "Laser Machine Maintenance",
  "Tea & Refreshments",
  "Courier & Postage",
  "Printing & Stationery",
  "Travel & Conveyance",
  "Misc Expenses",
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

function formatTimeNow(): string {
  const now = new Date();
  let h = now.getHours();
  const m = String(now.getMinutes()).padStart(2, "0");
  const s = String(now.getSeconds()).padStart(2, "0");
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12;
  if (h === 0) h = 12;
  return `${String(h).padStart(2, "0")}:${m}:${s} ${ampm}`;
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
  return Date.now();
}

function mapDocToVoucher(
  docSnap: QueryDocumentSnapshot<DocumentData>
): ExpenseVoucherRecord {
  const d = docSnap.data();
  const modeRaw = String(d.paymentMode ?? "Cash");
  const paymentMode: ExpensePaymentMode =
    modeRaw.toLowerCase() === "phonepe" || modeRaw.toLowerCase() === "upi"
      ? "PhonePe"
      : "Cash";

  const debitRaw =
    typeof d.debitAmount === "number"
      ? d.debitAmount
      : Number(d.debitAmount ?? (d.entryType === "credit" ? 0 : d.amount ?? 0));
  const creditRaw =
    typeof d.creditAmount === "number"
      ? d.creditAmount
      : Number(d.creditAmount ?? (d.entryType === "credit" ? d.amount ?? 0 : 0));

  return {
    id: docSnap.id,
    voucherSequence:
      typeof d.voucherSequence === "number" ? d.voucherSequence : 0,
    voucherNo: String(d.voucherNo ?? d.entryNo ?? ""),
    expenseDate: String(d.expenseDate ?? d.entryDate ?? ""),
    entryTime: String(d.entryTime ?? ""),
    ledgerName: String(d.ledgerName ?? d.expenseName ?? d.particulars ?? ""),
    paymentMode,
    debitAmount: roundTwo(Number.isNaN(debitRaw) ? 0 : debitRaw),
    creditAmount: roundTwo(Number.isNaN(creditRaw) ? 0 : creditRaw),
    narration: String(d.narration ?? d.description ?? ""),
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

export function ExpensesModule() {
  const toast = useToast();
  const { isSuperAdmin } = useAuth();

  // Reference & recent records
  const [customerNames, setCustomerNames] = useState<string[]>([]);
  const [customLedgers, setCustomLedgers] = useState<string[]>([]);
  const [recentVouchers, setRecentVouchers] = useState<ExpenseVoucherRecord[]>(
    []
  );
  const [todayIso, setTodayIso] = useState("");
  const [liveTime, setLiveTime] = useState("");

  // Form state matching Journal Entry screenshot
  const [voucherSequence, setVoucherSequence] = useState(1);
  const [voucherNo, setVoucherNo] = useState("1");
  const [expenseDate, setExpenseDate] = useState("");
  const [ledgerName, setLedgerName] = useState("");
  const [paymentMode, setPaymentMode] = useState<ExpensePaymentMode>("Cash");
  const [debitAmount, setDebitAmount] = useState("");
  const [creditAmount, setCreditAmount] = useState("");
  const [narration, setNarration] = useState("");

  // Edit / Delete / Quick Custom Ledger modal state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [voucherListOpen, setVoucherListOpen] = useState(false);
  const [newLedgerOpen, setNewLedgerOpen] = useState(false);
  const [newLedgerInput, setNewLedgerInput] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ExpenseVoucherRecord | null>(
    null
  );
  const [isDeleting, setIsDeleting] = useState(false);

  // UI state
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const firstFieldRef = useRef<HTMLButtonElement>(null);
  const pendingFocusFirstRef = useRef(false);
  const isSubmittingRef = useRef(false);

  useEffect(() => {
    const today = getTodayIso();
    let active = true;

    const timer = setInterval(() => {
      if (active) setLiveTime(formatTimeNow());
    }, 1000);

    Promise.all([
      serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:expenses"
      ),
      serverGetDocs(
        query(
          collection(db, "expenses"),
          orderBy("createdAt", "desc"),
          limit(24)
        ),
        "expenses:recent"
      ),
    ])
      .then(([custSnap, expSnap]) => {
        if (!active) return;

        setTodayIso(today);
        setLiveTime(formatTimeNow());
        setExpenseDate((prev) => prev || today);

        setCustomerNames(
          custSnap.docs
            .map((d) => String(d.data().name ?? "").trim())
            .filter(Boolean)
        );

        const mapped = expSnap.docs
          .map(mapDocToVoucher)
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setRecentVouchers(mapped);

        let maxSeq = 0;
        for (const v of mapped) {
          if (v.voucherSequence > maxSeq) maxSeq = v.voucherSequence;
          else {
            const parsed = Number(v.voucherNo);
            if (Number.isFinite(parsed) && parsed > maxSeq) maxSeq = parsed;
          }
        }
        const nextSeq = maxSeq + 1;
        setVoucherSequence(nextSeq);
        setVoucherNo(String(nextSeq));
        setIsLoading(false);
        requestAnimationFrame(() => firstFieldRef.current?.focus());
      })
      .catch((err: unknown) => {
        if (!active) return;
        setTodayIso(today);
        setLiveTime(formatTimeNow());
        setExpenseDate((prev) => prev || today);
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Journal Entry data."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [toast]);

  useEffect(() => {
    if (!isSaving && pendingFocusFirstRef.current) {
      pendingFocusFirstRef.current = false;
      firstFieldRef.current?.focus();
    }
  }, [isSaving]);

  const ledgerOptions = useMemo<SelectOption[]>(() => {
    const usedLedgers = recentVouchers
      .map((v) => v.ledgerName.trim())
      .filter(Boolean);
    const merged = Array.from(
      new Set([
        ...DEFAULT_EXPENSE_LEDGERS,
        ...customLedgers,
        ...usedLedgers,
        ...customerNames,
      ])
    ).sort((a, b) => a.localeCompare(b));

    return merged.map((name) => ({ value: name, label: name }));
  }, [customerNames, customLedgers, recentVouchers]);

  const todaySummary = useMemo(() => {
    if (!todayIso) {
      return { count: 0, totalDebit: 0, totalCredit: 0 };
    }
    let count = 0;
    let totalDebit = 0;
    let totalCredit = 0;
    for (const v of recentVouchers) {
      if (v.expenseDate === todayIso) {
        count += 1;
        totalDebit += v.debitAmount;
        totalCredit += v.creditAmount;
      }
    }
    return {
      count,
      totalDebit: roundTwo(totalDebit),
      totalCredit: roundTwo(totalCredit),
    };
  }, [recentVouchers, todayIso]);

  const resetForm = (nextSeq: number) => {
    setEditingId(null);
    setVoucherSequence(nextSeq);
    setVoucherNo(String(nextSeq));
    setExpenseDate(todayIso || getTodayIso());
    setLedgerName("");
    setPaymentMode("Cash");
    setDebitAmount("");
    setCreditAmount("");
    setNarration("");
  };

  const handleEntryReset = () => {
    resetForm(voucherSequence);
    setVoucherListOpen(false);
    toast.info(`Ready for new Voucher #${voucherSequence}.`);
    requestAnimationFrame(() => firstFieldRef.current?.focus());
  };

  const handleStartEdit = (row: ExpenseVoucherRecord) => {
    if (!isSuperAdmin) {
      toast.error("Only Super Admin can edit Expense Vouchers.");
      return;
    }
    setEditingId(row.id);
    setVoucherNo(row.voucherNo);
    setExpenseDate(row.expenseDate);
    setLedgerName(row.ledgerName);
    setPaymentMode(row.paymentMode);
    setDebitAmount(row.debitAmount > 0 ? String(row.debitAmount) : "");
    setCreditAmount(row.creditAmount > 0 ? String(row.creditAmount) : "");
    setNarration(row.narration);
    setVoucherListOpen(false);
    toast.info(`Editing Voucher #${row.voucherNo}.`);
    requestAnimationFrame(() => firstFieldRef.current?.focus());
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingRef.current) return;

    if (editingId && !isSuperAdmin) {
      toast.error("Only Super Admin can update Expense Vouchers.");
      return;
    }
    if (!expenseDate) {
      toast.error("Please select a Date.");
      return;
    }
    if (!voucherNo.trim()) {
      toast.error("Voucher No. is required.");
      return;
    }
    if (!ledgerName.trim()) {
      toast.error("Please select a Ledger Name.");
      firstFieldRef.current?.focus();
      return;
    }

    const debitNum = roundTwo(Number(debitAmount || 0));
    const creditNum = roundTwo(Number(creditAmount || 0));

    if (
      Number.isNaN(debitNum) ||
      Number.isNaN(creditNum) ||
      debitNum < 0 ||
      creditNum < 0 ||
      (debitNum <= 0 && creditNum <= 0)
    ) {
      toast.error(
        "Please enter an amount in Debit / Payment / Kharchu or Credit / Receipt / Jama."
      );
      return;
    }
    if (debitNum > 0 && creditNum > 0) {
      toast.error(
        "Enter either Debit (Kharchu) or Credit (Jama) per voucher, not both."
      );
      return;
    }

    const activeSeq = editingId
      ? recentVouchers.find((v) => v.id === editingId)?.voucherSequence ??
        voucherSequence
      : Number(voucherNo) || voucherSequence;

    const currentTime = liveTime || formatTimeNow();
    const amountVal = debitNum > 0 ? debitNum : creditNum;
    const entryType = debitNum > 0 ? "debit" : "credit";

    const payloadBase = {
      voucherSequence: activeSeq,
      voucherNo: voucherNo.trim(),
      entryNo: voucherNo.trim(),
      expenseDate,
      entryDate: expenseDate,
      entryTime: currentTime,
      ledgerName: ledgerName.trim(),
      expenseName: ledgerName.trim(),
      particulars: ledgerName.trim(),
      paymentMode,
      debitAmount: debitNum,
      creditAmount: creditNum,
      amount: amountVal,
      entryType,
      narration: narration.trim(),
      description: narration.trim(),
    };

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      if (editingId) {
        await serverUpdateDoc(
          doc(db, "expenses", editingId),
          payloadBase,
          "expenses:update"
        );

        const existing = recentVouchers.find((v) => v.id === editingId);
        const updatedRecord: ExpenseVoucherRecord = {
          id: editingId,
          voucherSequence: activeSeq,
          voucherNo: payloadBase.voucherNo,
          expenseDate: payloadBase.expenseDate,
          entryTime: payloadBase.entryTime,
          ledgerName: payloadBase.ledgerName,
          paymentMode: payloadBase.paymentMode,
          debitAmount: payloadBase.debitAmount,
          creditAmount: payloadBase.creditAmount,
          narration: payloadBase.narration,
          createdAtMs: existing?.createdAtMs ?? Date.now(),
        };

        setRecentVouchers((prev) =>
          prev.map((v) => (v.id === editingId ? updatedRecord : v))
        );
        resetForm(voucherSequence);
        toast.success(`Voucher #${updatedRecord.voucherNo} updated.`);
        pendingFocusFirstRef.current = true;
      } else {
        const now = Timestamp.now();
        const docRef = await serverAddDoc(
          collection(db, "expenses"),
          {
            ...payloadBase,
            createdAt: now,
          },
          "expenses:create"
        );

        const newRecord: ExpenseVoucherRecord = {
          id: docRef.id,
          voucherSequence: activeSeq,
          voucherNo: payloadBase.voucherNo,
          expenseDate: payloadBase.expenseDate,
          entryTime: payloadBase.entryTime,
          ledgerName: payloadBase.ledgerName,
          paymentMode: payloadBase.paymentMode,
          debitAmount: payloadBase.debitAmount,
          creditAmount: payloadBase.creditAmount,
          narration: payloadBase.narration,
          createdAtMs: now.toMillis(),
        };

        setRecentVouchers((prev) => [newRecord, ...prev]);
        const nextSeq = Math.max(voucherSequence, activeSeq) + 1;
        resetForm(nextSeq);
        toast.success(`Voucher #${newRecord.voucherNo} saved.`);
        pendingFocusFirstRef.current = true;
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save Journal Entry."
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !isSuperAdmin) {
      setDeleteTarget(null);
      return;
    }
    setIsDeleting(true);

    try {
      await serverDeleteDoc(
        doc(db, "expenses", deleteTarget.id),
        "expenses:delete"
      );
      const deletedId = deleteTarget.id;
      setRecentVouchers((prev) => prev.filter((v) => v.id !== deletedId));
      if (editingId === deletedId) {
        resetForm(voucherSequence);
      }
      toast.success(`Voucher #${deleteTarget.voucherNo} deleted.`);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to delete Voucher."
      );
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleAddCustomLedger = () => {
    const clean = newLedgerInput.trim();
    if (!clean) {
      toast.error("Enter a Ledger Name.");
      return;
    }
    setCustomLedgers((prev) =>
      prev.some((x) => x.toLowerCase() === clean.toLowerCase())
        ? prev
        : [...prev, clean]
    );
    setLedgerName(clean);
    setNewLedgerInput("");
    setNewLedgerOpen(false);
    toast.info(`Selected ledger "${clean}".`);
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

  return (
    <>
      <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden">
        {/* Top ERP Window Title Bar */}
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
              JOURNAL ENTRY
            </span>
            <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
              Expenses &amp; Cash Vouchers
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={isSaving}
              onClick={handleEntryReset}
              className={`inline-flex h-6.5 cursor-pointer items-center rounded border px-3 text-[11.5px] font-medium transition-colors ${
                !editingId && !voucherListOpen
                  ? "border-[#f5d0a9] bg-white text-[#1e293b] shadow-2xs"
                  : "border-white/30 bg-white/15 text-white hover:bg-white/25"
              }`}
            >
              Entry
            </button>
            {isSuperAdmin ? (
              <>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setVoucherListOpen(true)}
                  className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25"
                >
                  Modify ({recentVouchers.length})
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => {
                    if (editingId) {
                      const found = recentVouchers.find((v) => v.id === editingId);
                      if (found) setDeleteTarget(found);
                    } else {
                      setVoucherListOpen(true);
                    }
                  }}
                  className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25"
                >
                  Delete
                </button>
              </>
            ) : null}
            <Link
              href="/views/expenses-register"
              className="hidden h-6.5 items-center rounded border border-white/30 bg-white/15 px-2.5 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25 sm:inline-flex"
            >
              Register
            </Link>
            <Link
              href="/"
              className="inline-flex h-6.5 items-center rounded border border-white/35 bg-[#f4f4f5] px-3 text-[11.5px] font-medium text-[#27272a] transition-colors hover:bg-white"
            >
              Exit
            </Link>
          </div>
        </div>

        {/* Single-Viewport Workspace */}
        <div className="relative flex flex-1 flex-col justify-between overflow-y-auto p-3 sm:p-4 lg:overflow-hidden">
          {/* Top-left Crimson Date / Time Readout + Quick Summary */}
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5 text-[12px] text-[#991b1b]">
              <div className="flex items-center gap-3">
                <span className="w-12 font-medium">Date</span>
                <span>:</span>
                <span className="font-medium">
                  {formatDateReadable(expenseDate || todayIso)}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="w-12 font-medium">Time</span>
                <span>:</span>
                <span className="font-medium">{liveTime || "—"}</span>
              </div>
            </div>

            {editingId && (
              <span className="rounded border border-[#bfdbfe] bg-[#eff6ff] px-2.5 py-1 text-[11.5px] font-medium text-[#1d4ed8]">
                Editing Voucher #{voucherNo}
              </span>
            )}
          </div>

          {/* Centered Journal Entry Card */}
          <div className="my-auto flex items-center justify-center py-2">
            <form
              onSubmit={handleSave}
              onKeyDown={handleFormKeyDown}
              className="w-full max-w-[560px] overflow-hidden rounded border border-[#64748b] bg-white shadow-sm"
            >
              {/* Gray Header Strip: Date + Voucher No. */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#94a3b8] bg-[#c7c9ce]/75 px-3.5 py-2">
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="je-date"
                    className="text-[12px] font-medium text-[#171717]"
                  >
                    Date :
                  </label>
                  <div className="w-36">
                    <CustomDatePicker
                      id="je-date"
                      ariaLabel="Voucher Date"
                      value={expenseDate}
                      onChange={setExpenseDate}
                      placeholder="Select date"
                      compact
                      disabled={isSaving}
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <label
                    htmlFor="je-voucher-no"
                    className="text-[12px] font-medium text-[#171717]"
                  >
                    Voucher No.
                  </label>
                  <input
                    id="je-voucher-no"
                    type="text"
                    value={voucherNo}
                    onChange={(e) => setVoucherNo(e.target.value)}
                    disabled={isSaving}
                    className="h-7 w-28 rounded-sm border border-[#94a3b8] bg-white px-2 text-center text-[13px] font-medium text-[#171717] focus:border-[#18a957] focus:outline-none"
                  />
                </div>
              </div>

              {/* Card Body */}
              <div className="space-y-4 px-5 py-4">
                {/* Ledger Name */}
                <div className="flex items-center gap-3">
                  <label
                    htmlFor="je-ledger"
                    className="w-28 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                  >
                    Ledger Name <span className="text-[#dc2626]">*</span>
                  </label>
                  <div className="min-w-0 flex-1">
                    <SearchableSelect
                      id="je-ledger"
                      ariaLabel="Ledger Name"
                      triggerRef={firstFieldRef}
                      value={ledgerName}
                      onChange={setLedgerName}
                      options={ledgerOptions}
                      placeholder={
                        isLoading ? "Loading ledgers..." : "Select Ledger Name"
                      }
                      searchPlaceholder="Search expense or customer ledger..."
                      emptyMessage="No matching ledgers"
                      allowClear
                      compact
                      disabled={isSaving}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setNewLedgerOpen(true)}
                    disabled={isSaving}
                    title="Add custom Ledger Name"
                    className="inline-flex h-7 shrink-0 cursor-pointer items-center rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 text-[11px] font-medium text-[#047857] hover:bg-[#d1fae5]"
                  >
                    + Add
                  </button>
                </div>

                {/* Inner Peach Frame: CASH TRANSACTIONS */}
                <div className="rounded-sm border border-[#e7d6c7] bg-[#fdf3eb] px-4 py-3.5">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium uppercase tracking-[0.02em] text-[#1d4ed8]">
                      CASH TRANSACTIONS
                    </span>

                    <div className="flex items-center gap-4 text-[12.5px] font-medium text-[#1d4ed8]">
                      {(["Cash", "PhonePe"] as const).map((modeOption) => (
                        <label
                          key={modeOption}
                          className="flex cursor-pointer items-center gap-1.5"
                        >
                          <input
                            type="radio"
                            name="jePaymentMode"
                            value={modeOption}
                            checked={paymentMode === modeOption}
                            onChange={() => setPaymentMode(modeOption)}
                            disabled={isSaving}
                            className="h-3.5 w-3.5 accent-[#1d4ed8]"
                          />
                          <span>{modeOption}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <label
                        htmlFor="je-debit"
                        className="text-[12.5px] font-medium text-[#171717]"
                      >
                        Debit / Payment / Kharchu
                      </label>
                      <NumberInput
                        id="je-debit"
                        maxDecimals={2}
                        value={debitAmount}
                        onValueChange={(val) => {
                          setDebitAmount(val);
                          if (val.trim()) setCreditAmount("");
                        }}
                        placeholder="0.00"
                        disabled={isSaving}
                        className="h-7 w-40 rounded-sm border border-[#94a3b8] bg-white px-2 text-right text-[12.5px] font-medium text-[#171717] placeholder:font-normal placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <label
                        htmlFor="je-credit"
                        className="text-[12.5px] font-medium text-[#171717]"
                      >
                        Credit / Receipt / Jama
                      </label>
                      <NumberInput
                        id="je-credit"
                        maxDecimals={2}
                        value={creditAmount}
                        onValueChange={(val) => {
                          setCreditAmount(val);
                          if (val.trim()) setDebitAmount("");
                        }}
                        placeholder="0.00"
                        disabled={isSaving}
                        className="h-7 w-40 rounded-sm border border-[#94a3b8] bg-white px-2 text-right text-[12.5px] font-medium text-[#171717] placeholder:font-normal placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Narration */}
                <div className="flex items-center gap-3">
                  <label
                    htmlFor="je-narration"
                    className="w-20 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                  >
                    Narration
                  </label>
                  <input
                    id="je-narration"
                    type="text"
                    value={narration}
                    onChange={(e) => setNarration(e.target.value)}
                    placeholder="Enter voucher remarks..."
                    disabled={isSaving}
                    className="h-7 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                  />
                </div>
              </div>

              {/* Sky-Blue Bottom Action Bar */}
              <div className="flex items-center justify-end gap-2 border-t border-[#6ba1c7] bg-gradient-to-b from-[#9bd0ef] to-[#7cbbe3] px-3.5 py-2">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex h-8 cursor-pointer items-center justify-center rounded border border-[#14904a] bg-[#18a957] px-5 text-[12.5px] font-medium text-white shadow-2xs transition-colors hover:bg-[#14904a] disabled:opacity-60"
                >
                  {isSaving
                    ? "Saving..."
                    : editingId
                      ? "Update"
                      : "Save"}
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => {
                    resetForm(voucherSequence);
                    toast.info("Entry cancelled.");
                    firstFieldRef.current?.focus();
                  }}
                  className="inline-flex h-8 cursor-pointer items-center justify-center rounded border border-[#64748b] bg-[#e9eaed] px-4 text-[12.5px] font-normal text-[#171717] transition-colors hover:bg-white disabled:opacity-60"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>

          {/* Slim Single-Viewport Bottom Summary Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#d4d4d8] bg-white px-3 py-1.5 text-[11.5px] text-[#52525b]">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                Today Vouchers:{" "}
                <span className="font-medium text-[#171717]">
                  {todaySummary.count}
                </span>
              </span>
              <span>
                Today Debit (Kharchu):{" "}
                <span className="font-medium text-[#b91c1c]">
                  ₹ {todaySummary.totalDebit.toFixed(2)}
                </span>
              </span>
              <span>
                Today Credit (Jama):{" "}
                <span className="font-medium text-[#047857]">
                  ₹ {todaySummary.totalCredit.toFixed(2)}
                </span>
              </span>
            </div>

            {isSuperAdmin ? (
              <button
                type="button"
                onClick={() => setVoucherListOpen(true)}
                className="cursor-pointer text-[11.5px] font-medium text-[#1e3a8a] hover:underline"
              >
                Browse / Modify Vouchers ({recentVouchers.length}) &rarr;
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Modify / Delete Recent Vouchers Modal */}
      {voucherListOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Recent Journal Vouchers"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4 py-6 backdrop-blur-[1px]"
          onClick={() => setVoucherListOpen(false)}
        >
          <div
            className="flex max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-[#d4d4d8] bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#e6e8eb] bg-[#fafafa] px-4 py-2.5">
              <div>
                <h2 className="text-[13.5px] font-medium text-[#171717]">
                  Recent Journal Vouchers
                </h2>
                <p className="text-[11px] font-normal text-[#6b7280]">
                  Latest 24 entries fetched from server. Click Edit to modify or
                  Delete to remove.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close vouchers list"
                onClick={() => setVoucherListOpen(false)}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#171717]"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-auto">
              <table className="w-full min-w-[640px] border-collapse text-left">
                <thead className="sticky top-0 border-b border-[#e6e8eb] bg-[#fafafa] text-[11.5px] font-medium text-[#52525b]">
                  <tr>
                    <th className="px-3 py-2">V.No</th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2">Date</th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2">
                      Ledger Name
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2">Mode</th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-right">
                      Debit
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-right">
                      Credit
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-right">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f1f3] text-[12px]">
                  {recentVouchers.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-4 py-8 text-center text-[#8b8d94]"
                      >
                        No journal vouchers saved yet.
                      </td>
                    </tr>
                  ) : (
                    recentVouchers.map((row) => (
                      <tr key={row.id} className="hover:bg-[#fafafa]">
                        <td className="px-3 py-2 font-medium text-[#171717]">
                          #{row.voucherNo}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2 text-[#3f3f46]">
                          {formatDateReadable(row.expenseDate)}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2">
                          <div className="font-medium text-[#171717]">
                            {row.ledgerName}
                          </div>
                          {row.narration && (
                            <div className="text-[11px] text-[#6b7280]">
                              {row.narration}
                            </div>
                          )}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2">
                          <span
                            className={`inline-flex rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                              row.paymentMode === "PhonePe"
                                ? "border-[#c7d2fe] bg-[#eef2ff] text-[#3730a3]"
                                : "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                            }`}
                          >
                            {row.paymentMode}
                          </span>
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2 text-right tabular-nums text-[#b91c1c]">
                          {row.debitAmount > 0
                            ? `₹ ${row.debitAmount.toFixed(2)}`
                            : "—"}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2 text-right tabular-nums text-[#047857]">
                          {row.creditAmount > 0
                            ? `₹ ${row.creditAmount.toFixed(2)}`
                            : "—"}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-1.5">
                          <div className="flex items-center justify-end gap-1.5">
                            <EditActionButton
                              onClick={() => handleStartEdit(row)}
                              label={`Edit Voucher #${row.voucherNo}`}
                            />
                            <DeleteActionButton
                              onClick={() => setDeleteTarget(row)}
                              label={`Delete Voucher #${row.voucherNo}`}
                            />
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Custom Ledger Name Quick Add Modal */}
      {newLedgerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add Custom Ledger Name"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4 backdrop-blur-[1px]"
          onClick={() => setNewLedgerOpen(false)}
        >
          <div
            className="w-full max-w-sm overflow-hidden rounded-lg border border-[#e4e4e7] bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#f0f1f3] px-4 py-2.5">
              <h3 className="text-[13px] font-medium text-[#171717]">
                Add Custom Ledger Name
              </h3>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setNewLedgerOpen(false)}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[#71717a] hover:bg-[#f4f4f5]"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-3 p-4">
              <input
                type="text"
                autoFocus
                value={newLedgerInput}
                onChange={(e) => setNewLedgerInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddCustomLedger();
                  }
                }}
                placeholder="e.g. Lab Calibration / Petrol / Repair"
                className="h-8 w-full rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setNewLedgerOpen(false)}
                  className="inline-flex h-7.5 cursor-pointer items-center rounded border border-[#d4d4d8] bg-white px-3 text-[12px] text-[#3f3f46] hover:bg-[#f4f4f5]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleAddCustomLedger}
                  className="inline-flex h-7.5 cursor-pointer items-center rounded bg-[#18a957] px-3.5 text-[12px] font-medium text-white hover:bg-[#14904a]"
                >
                  Add &amp; Select
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete Journal Voucher"
        description={`Are you sure you want to delete Voucher "#${
          deleteTarget?.voucherNo ?? ""
        }" (${deleteTarget?.ledgerName ?? ""})? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </>
  );
}
