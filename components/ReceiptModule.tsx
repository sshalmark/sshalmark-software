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
import { useAuth } from "@/components/AuthProvider";
import { CloseIcon } from "@/components/Icons";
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
  const { isSuperAdmin } = useAuth();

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

  // Recent receipts list & modals
  const [recentReceipts, setRecentReceipts] = useState<ReceiptRecord[]>([]);
  const [liveTime, setLiveTime] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [billsModalOpen, setBillsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ReceiptRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // UI state
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [newPartyOpen, setNewPartyOpen] = useState(false);

  const firstFieldRef = useRef<HTMLButtonElement>(null);
  const pendingFocusFirstRef = useRef(false);
  const isSubmittingRef = useRef(false);

  useEffect(() => {
    const initialTick = window.setTimeout(() => {
      setLiveTime(formatTimeNow());
    }, 0);
    const timer = window.setInterval(() => {
      setLiveTime(formatTimeNow());
    }, 1000);
    return () => {
      window.clearTimeout(initialTick);
      window.clearInterval(timer);
    };
  }, []);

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
        query(collection(db, "receipts"), orderBy("createdAt", "desc"), limit(50)),
        "receipts:recentSeq"
      ),
    ])
      .then(
        async ([customersSnap, bizSettings, recentReceiptSnap]) => {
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

          const recentList = recentReceiptSnap.docs
            .map(mapDocToReceipt)
            .sort((a, b) => b.createdAtMs - a.createdAtMs);
          setRecentReceipts(recentList);

          let nextSeq = 1;
          if (recentList.length > 0) {
            const maxSeq = recentList.reduce(
              (max, r) => (r.entrySequence > max ? r.entrySequence : max),
              0
            );
            if (maxSeq > 0) {
              nextSeq = maxSeq + 1;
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
    if (!isSuperAdmin) {
      toast.error("Only Super Admin can edit Receipts.");
      return;
    }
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
    if (editingId && !isSuperAdmin) {
      toast.error("Only Super Admin can update Receipts.");
      return;
    }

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
      ? recentReceipts.find((r) => r.id === editingId)?.entrySequence ??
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
      if (editingId) {
        await serverUpdateDoc(
          doc(db, "receipts", editingId),
          payloadBase,
          "receipts:update"
        );

        const existing = recentReceipts.find((r) => r.id === editingId);
        const updatedRecord: ReceiptRecord = {
          id: editingId,
          ...payloadBase,
          createdAtMs: existing?.createdAtMs ?? Date.now(),
        };

        setRecentReceipts((prev) =>
          prev.map((r) => (r.id === editingId ? updatedRecord : r))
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

        setRecentReceipts((prev) => [newRecord, ...prev]);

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
    if (!deleteTarget || !isSuperAdmin) {
      setDeleteTarget(null);
      return;
    }
    setIsDeleting(true);

    try {
      await serverDeleteDoc(
        doc(db, "receipts", deleteTarget.id),
        "receipts:delete"
      );
      const deletedId = deleteTarget.id;

      setRecentReceipts((prev) => prev.filter((r) => r.id !== deletedId));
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

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return recentReceipts;
    return recentReceipts.filter(
      (r) =>
        r.entryNo.toLowerCase().includes(q) ||
        r.ledgerName.toLowerCase().includes(q) ||
        r.groupName.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q)
    );
  }, [historySearch, recentReceipts]);

  return (
    <>
      <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden">
        {/* Top ERP Window Title Bar */}
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
              RECEIPT
            </span>
            <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
              Hallmarking Bills Collection
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => {
                const maxSeq = recentReceipts.reduce(
                  (max, r) => (r.entrySequence > max ? r.entrySequence : max),
                  0
                );
                resetForm(Math.max(entrySequence, maxSeq + 1));
                firstFieldRef.current?.focus();
              }}
              className={`inline-flex h-6.5 cursor-pointer items-center rounded border px-3 text-[11.5px] font-medium transition-colors ${
                !editingId && !historyOpen
                  ? "border-[#f5d0a9] bg-white text-[#1e293b] shadow-2xs"
                  : "border-white/30 bg-white/15 text-white hover:bg-white/25"
              }`}
            >
              Add
            </button>
            {isSuperAdmin ? (
              <>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setHistoryOpen(true)}
                  className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25"
                >
                  Modify ({recentReceipts.length})
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => {
                    if (editingId) {
                      const found = recentReceipts.find((r) => r.id === editingId);
                      if (found) setDeleteTarget(found);
                    } else {
                      setHistoryOpen(true);
                    }
                  }}
                  className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25"
                >
                  Delete
                </button>
              </>
            ) : null}
            <Link
              href="/crm/receipt-register"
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
          {/* Top-left Crimson Date / Time Readout + Editing Status */}
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5 text-[12px] text-[#991b1b]">
              <div className="flex items-center gap-3">
                <span className="w-12 font-medium">Date</span>
                <span>:</span>
                <span className="font-medium">
                  {formatDateReadable(entryDate || todayIso)}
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
                Editing Receipt #{entryNo}
              </span>
            )}
          </div>

          {/* Centered Classic ERP Receipt Card */}
          <div className="my-auto flex items-center justify-center py-2">
            <form
              onSubmit={handleSave}
              onKeyDown={handleFormKeyDown}
              className="w-full max-w-[780px] overflow-hidden rounded border border-[#64748b] bg-white shadow-sm"
            >
              {/* Top Two-Column Header: Entry No + Date + Group + Ledger | ◆ Cash Balance */}
              <div className="grid grid-cols-1 border-b border-[#64748b] bg-white sm:grid-cols-12">
                {/* Left Column */}
                <div className="space-y-2 border-b border-[#94a3b8] px-5 py-2.5 sm:col-span-7 sm:border-r sm:border-b-0">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="rc-entry-no"
                        className="w-20 shrink-0 text-[12px] font-medium text-[#171717]"
                      >
                        Entry No.
                      </label>
                      <input
                        id="rc-entry-no"
                        type="text"
                        readOnly
                        tabIndex={-1}
                        value={entryNo}
                        className="h-7 w-24 rounded-sm border border-[#94a3b8] bg-[#fcf0f3] px-2 text-center text-[13px] font-medium text-[#1e3a8a] focus:outline-none"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="rc-date"
                        className="shrink-0 text-[12px] font-medium text-[#171717]"
                      >
                        Date
                      </label>
                      <div className="w-36">
                        <CustomDatePicker
                          id="rc-date"
                          ariaLabel="Receipt Date"
                          value={entryDate}
                          onChange={setEntryDate}
                          placeholder="Select date"
                          compact
                          disabled={isSaving}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="rc-group"
                      className="w-20 shrink-0 text-[12px] font-medium text-[#171717]"
                    >
                      Group Name
                    </label>
                    <div className="min-w-0 flex-1">
                      <SearchableSelect
                        id="rc-group"
                        ariaLabel="Group Name"
                        value={groupName}
                        onChange={setGroupName}
                        options={groupOptions}
                        placeholder="Select Group"
                        searchPlaceholder="Search group..."
                        compact
                        disabled={isSaving}
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="rc-ledger"
                      className="w-20 shrink-0 text-[12px] font-medium text-[#171717]"
                    >
                      Ledger Name
                    </label>
                    <div className="min-w-0 flex-1">
                      <SearchableSelect
                        id="rc-ledger"
                        ariaLabel="Ledger Name"
                        triggerRef={firstFieldRef}
                        value={ledgerId}
                        onChange={handleLedgerSelect}
                        options={ledgerOptions}
                        placeholder={
                          isLoading ? "Loading ledgers..." : "Select Ledger Name"
                        }
                        searchPlaceholder="Search ledger / customer..."
                        emptyMessage="No ledgers found"
                        allowClear
                        compact
                        disabled={isSaving}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setNewPartyOpen(true)}
                      disabled={isSaving}
                      className="inline-flex h-7 shrink-0 cursor-pointer items-center rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 text-[11px] font-medium text-[#047857] hover:bg-[#d1fae5]"
                    >
                      + New
                    </button>
                  </div>
                </div>

                {/* Right Column: ◆ Cash Balance */}
                <div className="flex flex-col items-start justify-center gap-2 px-5 py-3 sm:col-span-5 sm:items-center">
                  <div className="flex items-center gap-2.5">
                    <span className="text-[12.5px] font-medium text-[#171717]">
                      &#9670; Cash Balance :
                    </span>
                    <div className="flex h-7 w-28 items-center justify-end rounded-sm border border-[#94a3b8] bg-white px-2 text-[12.5px] font-medium tabular-nums text-[#171717]">
                      {isLoadingBalance
                        ? "..."
                        : ledgerId
                          ? currentBalance.toFixed(2)
                          : ""}
                    </div>
                  </div>

                  {ledgerId && (
                    <button
                      type="button"
                      onClick={() => setBillsModalOpen(true)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#bae6fd] bg-[#f0f9ff] px-2.5 py-0.5 text-[11px] font-medium text-[#0369a1] hover:bg-[#e0f2fe]"
                    >
                      <span>
                        Hallmarking Bills ({hallmarkBills.length}) — Click to
                        autofill
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {/* Amber Divider Strip: DIRECT PAYMENT */}
              <div className="border-b border-[#9a5c1f] bg-[#c98137] py-1 text-center text-[11.5px] font-medium uppercase tracking-[0.04em] text-white">
                DIRECT PAYMENT
              </div>

              {/* Center Area: Peach CASH PAYMENT Box + Account No. */}
              <div className="flex flex-col items-center justify-center gap-3 bg-white px-4 py-6 sm:px-6">
                <div className="w-full max-w-[430px] rounded-sm border border-[#e7d6c7] bg-[#fdf3eb] px-4 pb-4 pt-2">
                  <div className="mb-2.5 text-[10.5px] font-medium uppercase tracking-[0.03em] text-[#1d4ed8]">
                    CASH PAYMENT
                  </div>

                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    {/* Left: Paid Cash & Discount */}
                    <div className="flex-1 space-y-2">
                      <div className="flex items-center gap-2.5">
                        <label
                          htmlFor="rc-paid-cash"
                          className="w-20 shrink-0 text-[12px] font-medium text-[#171717]"
                        >
                          Paid Cash
                        </label>
                        <NumberInput
                          id="rc-paid-cash"
                          maxDecimals={2}
                          value={paidCash}
                          onValueChange={setPaidCash}
                          placeholder=""
                          disabled={isSaving}
                          className="h-7 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-right text-[12.5px] font-medium text-[#171717] focus:border-[#18a957] focus:outline-none"
                        />
                      </div>

                      <div className="flex items-center gap-2.5">
                        <label
                          htmlFor="rc-discount"
                          className="w-20 shrink-0 text-[12px] font-medium text-[#171717]"
                        >
                          Discount
                        </label>
                        <NumberInput
                          id="rc-discount"
                          maxDecimals={2}
                          value={discount}
                          onValueChange={setDiscount}
                          placeholder=""
                          disabled={isSaving}
                          className="h-7 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-right text-[12.5px] font-medium text-[#171717] focus:border-[#18a957] focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Right: White Payment Mode Sub-box (Cash / RTGS) */}
                    <div className="flex shrink-0 flex-row gap-4 rounded-sm border border-[#e2e8f0] bg-white px-3.5 py-2.5 text-[12.5px] font-medium text-[#15803d] sm:flex-col sm:gap-2">
                      {(["Cash", "RTGS"] as const).map((opt) => (
                        <label
                          key={opt}
                          className="flex cursor-pointer items-center gap-2"
                        >
                          <input
                            type="radio"
                            name="paymentMode"
                            value={opt}
                            checked={paymentMode === opt}
                            onChange={() => handlePaymentModeChange(opt)}
                            disabled={isSaving}
                            className="h-3.5 w-3.5 accent-[#15803d]"
                          />
                          <span>{opt}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Account No. row below peach box */}
                <div className="flex w-full max-w-[430px] items-center gap-2.5">
                  <label
                    htmlFor="rc-account-no"
                    className="w-24 shrink-0 text-right text-[12px] font-medium text-[#1e3a8a]"
                  >
                    Account No.
                  </label>
                  <input
                    id="rc-account-no"
                    type="text"
                    value={accountNo}
                    onChange={(e) => setAccountNo(e.target.value)}
                    placeholder={
                      paymentMode === "RTGS"
                        ? defaultBankAccount || "Bank Account No."
                        : "Account Reference"
                    }
                    disabled={isSaving}
                    className={`h-7 min-w-0 flex-1 rounded-sm border border-[#94a3b8] px-2 text-[12px] focus:border-[#18a957] focus:outline-none ${
                      paymentMode === "Cash"
                        ? "bg-[#f1f5f9] text-[#475569]"
                        : "bg-white text-[#171717]"
                    }`}
                  />
                </div>
              </div>

              {/* Description + Closing Cash Balance Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#94a3b8] bg-white px-4 py-2">
                <div className="flex min-w-[240px] flex-1 items-center gap-2">
                  <label
                    htmlFor="rc-description"
                    className="shrink-0 text-[12px] font-medium text-[#1d4ed8]"
                  >
                    Description :
                  </label>
                  <input
                    id="rc-description"
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Enter receipt remarks or bill number..."
                    disabled={isSaving}
                    className="h-7 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-[12px] font-medium text-[#171717]">
                    Cash Balance
                  </span>
                  <div className="flex h-7 w-28 items-center justify-end rounded-sm border border-[#94a3b8] bg-[#e6e6f5] px-2 text-[12.5px] font-medium tabular-nums text-[#171717]">
                    {ledgerId || paidCash.trim() || discount.trim()
                      ? remainingBalance.toFixed(2)
                      : ""}
                  </div>
                </div>
              </div>

              {/* Sky-Blue Bottom Footer Strip */}
              <div className="flex items-center justify-center gap-2 border-t border-[#64748b] bg-[#8cc8e8] px-4 py-2">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex h-7 min-w-[82px] cursor-pointer items-center justify-center rounded-sm border border-[#71717a] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] shadow-2xs transition-colors hover:from-white hover:to-[#e2e8f0] disabled:cursor-not-allowed disabled:opacity-60"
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
                  onClick={handleCancelEdit}
                  className="inline-flex h-7 min-w-[82px] cursor-pointer items-center justify-center rounded-sm border border-[#71717a] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] shadow-2xs transition-colors hover:from-white hover:to-[#e2e8f0] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>

          {/* Subtle Bottom Info */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748b]">
            <span>
              Tip: Press Enter to advance fields. Select a Ledger Name to check
              Hallmarking Bills &amp; live due balance.
            </span>
            <span>Recent Receipts Loaded: {recentReceipts.length}</span>
          </div>
        </div>
      </div>

      {/* Saved Receipts Lookup Modal (Modify / Delete) */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rc-history-title"
        >
          <div className="flex max-h-[82vh] w-full max-w-4xl flex-col overflow-hidden rounded border border-[#64748b] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3.5 py-2 text-white">
              <h2 id="rc-history-title" className="text-[13px] font-medium">
                Saved Hallmarking Receipts (Latest 50)
              </h2>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-white/30 bg-white/15 text-white hover:bg-white/25"
                aria-label="Close"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="border-b border-[#e2e8f0] bg-[#f8fafc] px-3.5 py-2">
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search by Entry No., Ledger Name, Group, or Description..."
                className="h-8 w-full rounded border border-[#cbd5e1] bg-white px-2.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-auto">
              {filteredHistory.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] text-[#64748b]">
                  No Receipts found.
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-[12px]">
                  <thead className="sticky top-0 bg-[#bae6fd] text-[#0f172a]">
                    <tr className="border-b border-[#94a3b8]">
                      <th className="px-2.5 py-1.5 font-medium">Entry No</th>
                      <th className="px-2.5 py-1.5 font-medium">Date</th>
                      <th className="px-2.5 py-1.5 font-medium">Ledger Name</th>
                      <th className="px-2.5 py-1.5 font-medium">Mode</th>
                      <th className="px-2.5 py-1.5 text-right font-medium">
                        Paid Cash
                      </th>
                      <th className="px-2.5 py-1.5 text-right font-medium">
                        Discount
                      </th>
                      <th className="px-2.5 py-1.5 font-medium">Description</th>
                      <th className="px-2.5 py-1.5 text-center font-medium">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredHistory.map((row) => (
                      <tr
                        key={row.id}
                        className="border-b border-[#e2e8f0] hover:bg-[#fefce8]"
                      >
                        <td className="px-2.5 py-1.5 font-medium text-[#1e3a8a]">
                          {row.entryNo}
                        </td>
                        <td className="px-2.5 py-1.5 text-[#334155]">
                          {formatDateReadable(row.entryDate)}
                        </td>
                        <td className="px-2.5 py-1.5 font-medium text-[#171717]">
                          {row.ledgerName}
                        </td>
                        <td className="px-2.5 py-1.5 text-[#334155]">
                          {row.paymentMode}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-medium text-[#047857]">
                          {row.paidCash.toFixed(2)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right text-[#155e75]">
                          {row.discount.toFixed(2)}
                        </td>
                        <td className="max-w-[160px] truncate px-2.5 py-1.5 text-[#475569]">
                          {row.description || "—"}
                        </td>
                        <td className="px-2.5 py-1.5">
                          <div className="flex items-center justify-center gap-1.5">
                            <EditActionButton
                              onClick={() => {
                                setHistoryOpen(false);
                                handleStartEdit(row);
                              }}
                              label={`Edit Receipt #${row.entryNo}`}
                            />
                            <DeleteActionButton
                              onClick={() => {
                                setHistoryOpen(false);
                                setDeleteTarget(row);
                              }}
                              label={`Delete Receipt #${row.entryNo}`}
                            />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Hallmarking Bills Status Modal for Selected Customer */}
      {billsModalOpen && ledgerId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rc-bills-title"
        >
          <div className="flex max-h-[82vh] w-full max-w-4xl flex-col overflow-hidden rounded border border-[#64748b] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3.5 py-2 text-white">
              <h2 id="rc-bills-title" className="text-[13px] font-medium">
                Hallmarking Bills — {ledgerName} ({hallmarkBills.length})
              </h2>
              <button
                type="button"
                onClick={() => setBillsModalOpen(false)}
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-white/30 bg-white/15 text-white hover:bg-white/25"
                aria-label="Close"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex-1 overflow-auto">
              {hallmarkBills.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] text-[#64748b]">
                  No hallmarking bills found for {ledgerName}.
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-[12px]">
                  <thead className="sticky top-0 bg-[#bae6fd] text-[#0f172a]">
                    <tr className="border-b border-[#94a3b8]">
                      <th className="px-2.5 py-1.5 font-medium">S.No</th>
                      <th className="px-2.5 py-1.5 font-medium">Bill No</th>
                      <th className="px-2.5 py-1.5 font-medium">Date</th>
                      <th className="px-2.5 py-1.5 text-right font-medium">
                        Rec Wt (g)
                      </th>
                      <th className="px-2.5 py-1.5 text-right font-medium">
                        Rec Pcs
                      </th>
                      <th className="px-2.5 py-1.5 text-right font-medium">
                        Net Amt
                      </th>
                      <th className="px-2.5 py-1.5 text-right font-medium">
                        Paid
                      </th>
                      <th className="px-2.5 py-1.5 text-right font-medium">
                        Balance
                      </th>
                      <th className="px-2.5 py-1.5 text-center font-medium">
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {hallmarkBills.map((bill, idx) => (
                      <tr
                        key={bill.id}
                        onClick={() => {
                          setDescription(`Payment against ${bill.billNo}`);
                          setBillsModalOpen(false);
                          toast.info(`Selected ${bill.billNo} in description.`);
                        }}
                        className="cursor-pointer border-b border-[#e2e8f0] hover:bg-[#fefce8]"
                      >
                        <td className="px-2.5 py-1.5 text-[#475569]">
                          {idx + 1}
                        </td>
                        <td className="px-2.5 py-1.5 font-medium text-[#171717]">
                          {bill.billNo}
                        </td>
                        <td className="px-2.5 py-1.5 text-[#334155]">
                          {formatDateReadable(bill.billDate)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right tabular-nums">
                          {bill.recWeight.toFixed(3)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right tabular-nums">
                          {bill.recPieces}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-medium tabular-nums">
                          ₹ {bill.netAmount.toFixed(2)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right tabular-nums text-[#047857]">
                          ₹ {bill.paidAmount.toFixed(2)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-medium tabular-nums text-[#b45309]">
                          ₹ {bill.pendingAmount.toFixed(2)}
                        </td>
                        <td className="px-2.5 py-1.5 text-center">
                          <span
                            className={`inline-flex rounded px-1.5 py-0.5 text-[11px] font-medium ${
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
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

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
