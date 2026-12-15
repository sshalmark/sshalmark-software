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

interface CustomerItem {
  id: string;
  name: string;
  city: string;
  mobileNo: string;
}

interface CashReceiptRecord {
  id: string;
  entrySequence: number;
  entryNo: string;
  entryDate: string;
  fromDate: string;
  toDate: string;
  customerId: string;
  customerName: string;
  openingBalance: number;
  paidCash: number;
  closingBalance: number;
  description: string;
  createdAtMs: number;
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
  return 0;
}

function mapDocToCashReceipt(
  docSnap: QueryDocumentSnapshot<DocumentData>
): CashReceiptRecord {
  const d = docSnap.data();
  return {
    id: docSnap.id,
    entrySequence:
      typeof d.entrySequence === "number" ? d.entrySequence : 0,
    entryNo: String(d.entryNo ?? d.receiptNo ?? "").trim(),
    entryDate: String(d.entryDate ?? d.receiptDate ?? "").trim(),
    fromDate: String(d.fromDate ?? "").trim(),
    toDate: String(d.toDate ?? "").trim(),
    customerId: String(d.customerId ?? d.ledgerId ?? "").trim(),
    customerName: String(
      d.customerName ?? d.ledgerName ?? d.luggageName ?? ""
    ).trim(),
    openingBalance: roundTwo(Number(d.openingBalance ?? 0)),
    paidCash: roundTwo(Number(d.paidCash ?? d.amount ?? 0)),
    closingBalance: roundTwo(Number(d.closingBalance ?? 0)),
    description: String(d.description ?? d.narration ?? "").trim(),
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

async function fetchCustomerCashBalance(
  customerId: string,
  fromDate: string,
  toDate: string,
  excludeReceiptId: string | null
): Promise<number> {
  if (!customerId) return 0;

  const [cbSnap, crSnap, rcSnap] = await Promise.all([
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
      "cashBills:cashReceiptBal"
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
      "cashReceipts:cashReceiptBal"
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
      "receipts:cashReceiptBal"
    ),
  ]);

  let totalBilledPending = 0;
  for (const docSnap of cbSnap.docs) {
    const d = docSnap.data();
    const billDate = String(d.billDate ?? "").trim();
    if (fromDate && billDate && billDate < fromDate) continue;

    const finalAmt = Number(d.finalAmount ?? 0);
    const paidOnBill = Number(d.cashAmount ?? 0) + Number(d.upiAmount ?? 0);
    totalBilledPending += roundTwo(finalAmt - paidOnBill);
  }

  let totalReceived = 0;
  for (const docSnap of crSnap.docs) {
    if (excludeReceiptId && docSnap.id === excludeReceiptId) continue;
    const d = docSnap.data();
    const rDate = String(d.entryDate ?? d.receiptDate ?? "").trim();
    if (fromDate && rDate && rDate < fromDate) continue;

    totalReceived += roundTwo(
      Number(d.paidCash ?? d.amount ?? 0) + Number(d.discount ?? 0)
    );
  }

  for (const docSnap of rcSnap.docs) {
    const d = docSnap.data();
    if (d.paymentMode !== "Cash") continue;
    const rDate = String(d.entryDate ?? "").trim();
    if (fromDate && rDate && rDate < fromDate) continue;

    totalReceived += roundTwo(
      Number(d.paidCash ?? 0) + Number(d.discount ?? 0)
    );
  }

  return roundTwo(totalBilledPending - totalReceived);
}

export function CashReceiptsModule() {
  const toast = useToast();
  const { isSuperAdmin } = useAuth();

  // Reference & date state
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [todayIso, setTodayIso] = useState("");
  const [fyStartIso, setFyStartIso] = useState("");
  const [liveTime, setLiveTime] = useState("");

  // Form fields matching CASH RECEIPT layout
  const [entrySequence, setEntrySequence] = useState(1);
  const [entryNo, setEntryNo] = useState("1");
  const [entryDate, setEntryDate] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [paidCash, setPaidCash] = useState("");
  const [description, setDescription] = useState("");

  // Live ledger cash balance
  const [openingBalance, setOpeningBalance] = useState<number>(0);
  const [hasLoadedBalance, setHasLoadedBalance] = useState(false);
  const [isLoadingBalance, setIsLoadingBalance] = useState(false);

  // Recent records modal / modify / delete
  const [recentReceipts, setRecentReceipts] = useState<CashReceiptRecord[]>([]);
  const [historySearch, setHistorySearch] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CashReceiptRecord | null>(
    null
  );
  const [isDeleting, setIsDeleting] = useState(false);

  // Loading & submission state
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const firstFieldRef = useRef<HTMLButtonElement>(null);
  const pendingFocusFirstRef = useRef(false);
  const isSubmittingRef = useRef(false);

  // Live clock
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

  // Initial server data load (no caching)
  useEffect(() => {
    const today = getTodayIso();
    const fyStart = getFyStartIso();
    let active = true;

    Promise.all([
      serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:cashReceipts"
      ),
      serverGetDocs(
        query(
          collection(db, "cashReceipts"),
          orderBy("createdAt", "desc"),
          limit(50)
        ),
        "cashReceipts:recent"
      ),
    ])
      .then(async ([custSnap, recentSnap]) => {
        if (!active) return;

        setTodayIso(today);
        setFyStartIso(fyStart);
        setEntryDate((prev) => prev || today);
        setFromDate((prev) => prev || fyStart);
        setToDate((prev) => prev || today);

        setCustomers(
          custSnap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              name: String(data.name ?? "").trim(),
              city: String(data.city ?? "").trim(),
              mobileNo: String(data.mobileNo ?? "").trim(),
            };
          })
        );

        const list = recentSnap.docs
          .map(mapDocToCashReceipt)
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setRecentReceipts(list);

        let nextSeq = 1;
        if (!recentSnap.empty) {
          const maxSeq = list.reduce(
            (max, item) =>
              item.entrySequence > max ? item.entrySequence : max,
            0
          );
          if (maxSeq > 0) {
            nextSeq = maxSeq + 1;
          } else {
            const countSnap = await serverGetCount(
              collection(db, "cashReceipts"),
              "cashReceipts:countFallback"
            );
            nextSeq = countSnap.data().count + 1;
          }
        }
        if (!active) return;
        setEntrySequence(nextSeq);
        setEntryNo(String(nextSeq));
        setIsLoading(false);
        firstFieldRef.current?.focus();
      })
      .catch((err: unknown) => {
        if (!active) return;
        setTodayIso(today);
        setFyStartIso(fyStart);
        setEntryDate((prev) => prev || today);
        setFromDate((prev) => prev || fyStart);
        setToDate((prev) => prev || today);
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Cash Receipt module."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  // Recalculate balance whenever Ledger, From Date, To Date, or editingId changes
  useEffect(() => {
    let active = true;

    if (!customerId) {
      return () => {
        active = false;
      };
    }

    const startFetch = async () => {
      await Promise.resolve();
      if (!active) return;
      setIsLoadingBalance(true);
      try {
        const bal = await fetchCustomerCashBalance(
          customerId,
          fromDate,
          toDate,
          editingId
        );
        if (!active) return;
        setOpeningBalance(bal);
        setHasLoadedBalance(true);
      } catch {
        if (!active) return;
        setOpeningBalance(0);
        setHasLoadedBalance(true);
      } finally {
        if (active) setIsLoadingBalance(false);
      }
    };

    void startFetch();

    return () => {
      active = false;
    };
  }, [customerId, fromDate, toDate, editingId]);

  useEffect(() => {
    if (!isSaving && pendingFocusFirstRef.current) {
      pendingFocusFirstRef.current = false;
      firstFieldRef.current?.focus();
    }
  }, [isSaving]);

  const customerOptions = useMemo<SelectOption[]>(
    () =>
      customers.map((c) => ({
        value: c.id,
        label: c.city ? `${c.name} (${c.city})` : c.name,
      })),
    [customers]
  );

  const closingBalance = useMemo(() => {
    const paid = Number(paidCash || 0);
    const validPaid = Number.isNaN(paid) ? 0 : paid;
    return roundTwo(openingBalance - validPaid);
  }, [openingBalance, paidCash]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return recentReceipts;
    return recentReceipts.filter(
      (r) =>
        r.entryNo.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q)
    );
  }, [historySearch, recentReceipts]);

  const resetForm = (nextSeq: number) => {
    const today = todayIso || getTodayIso();
    const fyStart = fyStartIso || getFyStartIso();
    setEditingId(null);
    setEntrySequence(nextSeq);
    setEntryNo(String(nextSeq));
    setEntryDate(today);
    setFromDate(fyStart);
    setToDate(today);
    setCustomerId("");
    setCustomerName("");
    setPaidCash("");
    setDescription("");
    setOpeningBalance(0);
    setHasLoadedBalance(false);
    pendingFocusFirstRef.current = true;
    setTimeout(() => firstFieldRef.current?.focus(), 0);
  };

  const handleAddMode = () => {
    const maxSeq = recentReceipts.reduce(
      (max, r) => (r.entrySequence > max ? r.entrySequence : max),
      0
    );
    const nextSeq = Math.max(entrySequence, maxSeq + 1);
    resetForm(nextSeq);
  };

  const handleLedgerSelect = (selectedId: string) => {
    if (!selectedId) {
      setCustomerId("");
      setCustomerName("");
      setOpeningBalance(0);
      setHasLoadedBalance(false);
      return;
    }
    const found = customers.find((c) => c.id === selectedId);
    if (!found) return;
    setCustomerId(found.id);
    setCustomerName(found.name);
  };

  const handleLoadForEdit = (record: CashReceiptRecord) => {
    setEditingId(record.id);
    setEntrySequence(record.entrySequence || 1);
    setEntryNo(record.entryNo);
    setEntryDate(record.entryDate || todayIso || getTodayIso());
    setFromDate(record.fromDate || fyStartIso || getFyStartIso());
    setToDate(record.toDate || todayIso || getTodayIso());
    setCustomerId(record.customerId);
    setCustomerName(record.customerName);
    setPaidCash(record.paidCash > 0 ? String(record.paidCash) : "");
    setDescription(record.description);
    setHistoryOpen(false);
    setTimeout(() => firstFieldRef.current?.focus(), 0);
  };

  const handleSave = async (event?: FormEvent) => {
    event?.preventDefault();
    if (isSubmittingRef.current) return;

    if (!entryDate.trim()) {
      toast.error("Please select a Date.");
      return;
    }
    if (!customerId || !customerName.trim()) {
      toast.error("Please select a Ledger Name.");
      firstFieldRef.current?.focus();
      return;
    }

    const paidNum = roundTwo(Number(paidCash || 0));
    if (Number.isNaN(paidNum) || paidNum <= 0) {
      toast.error("Please enter a valid Paid Cash amount greater than 0.");
      return;
    }

    isSubmittingRef.current = true;
    setIsSaving(true);

    try {
      const freshOpening = await fetchCustomerCashBalance(
        customerId,
        fromDate,
        toDate,
        editingId
      );
      const computedClosing = roundTwo(freshOpening - paidNum);
      const cleanDesc = description.trim();
      const nowMs = Date.now();

      if (editingId) {
        if (!isSuperAdmin) {
          toast.error("Only Super Admin can update Cash Receipts.");
          return;
        }
        const updatePayload = {
          entryDate,
          receiptDate: entryDate,
          fromDate,
          toDate,
          customerId,
          ledgerId: customerId,
          customerName,
          ledgerName: customerName,
          luggageName: customerName,
          openingBalance: freshOpening,
          paidCash: paidNum,
          amount: paidNum,
          discount: 0,
          paymentMode: "Cash",
          closingBalance: computedClosing,
          description: cleanDesc,
          updatedAt: Timestamp.now(),
        };

        await serverUpdateDoc(
          doc(db, "cashReceipts", editingId),
          updatePayload,
          "cashReceipts:update"
        );

        const updatedRecord: CashReceiptRecord = {
          id: editingId,
          entrySequence,
          entryNo,
          entryDate,
          fromDate,
          toDate,
          customerId,
          customerName,
          openingBalance: freshOpening,
          paidCash: paidNum,
          closingBalance: computedClosing,
          description: cleanDesc,
          createdAtMs:
            recentReceipts.find((r) => r.id === editingId)?.createdAtMs ?? nowMs,
        };

        const updatedList = recentReceipts.map((r) =>
          r.id === editingId ? updatedRecord : r
        );
        setRecentReceipts(updatedList);
        toast.success(`Cash Receipt #${entryNo} updated.`);

        const maxSeq = updatedList.reduce(
          (max, r) => (r.entrySequence > max ? r.entrySequence : max),
          0
        );
        resetForm(Math.max(entrySequence, maxSeq + 1));
      } else {
        let seqToUse = entrySequence;
        try {
          const latestSnap = await serverGetDocs(
            query(
              collection(db, "cashReceipts"),
              orderBy("createdAt", "desc"),
              limit(1)
            ),
            "cashReceipts:nextSeqCheck"
          );
          const latestSeq = latestSnap.docs[0]?.data()?.entrySequence;
          if (typeof latestSeq === "number" && latestSeq >= seqToUse) {
            seqToUse = latestSeq + 1;
          }
        } catch {
          // Keep current sequence fallback if query fails
        }

        const entryNoToSave = String(seqToUse);
        const nowTs = Timestamp.now();

        const createPayload = {
          entrySequence: seqToUse,
          entryNo: entryNoToSave,
          receiptNo: entryNoToSave,
          entryDate,
          receiptDate: entryDate,
          fromDate,
          toDate,
          customerId,
          ledgerId: customerId,
          customerName,
          ledgerName: customerName,
          luggageName: customerName,
          transactionType: "DIRECT PAYMENT",
          openingBalance: freshOpening,
          paidCash: paidNum,
          amount: paidNum,
          discount: 0,
          paymentMode: "Cash",
          closingBalance: computedClosing,
          description: cleanDesc,
          createdAt: nowTs,
          updatedAt: nowTs,
        };

        const docRef = await serverAddDoc(
          collection(db, "cashReceipts"),
          createPayload,
          "cashReceipts:create"
        );

        const newRecord: CashReceiptRecord = {
          id: docRef.id,
          entrySequence: seqToUse,
          entryNo: entryNoToSave,
          entryDate,
          fromDate,
          toDate,
          customerId,
          customerName,
          openingBalance: freshOpening,
          paidCash: paidNum,
          closingBalance: computedClosing,
          description: cleanDesc,
          createdAtMs: nowMs,
        };

        setRecentReceipts((prev) => [newRecord, ...prev]);
        toast.success(
          `Cash Receipt #${entryNoToSave} saved for ${customerName}.`
        );
        resetForm(seqToUse + 1);
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save Cash Receipt."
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
        doc(db, "cashReceipts", deleteTarget.id),
        "cashReceipts:delete"
      );
      const deletedId = deleteTarget.id;
      const remaining = recentReceipts.filter((r) => r.id !== deletedId);
      setRecentReceipts(remaining);

      if (editingId === deletedId) {
        const maxSeq = remaining.reduce(
          (max, r) => (r.entrySequence > max ? r.entrySequence : max),
          0
        );
        resetForm(Math.max(1, maxSeq + 1));
      }

      toast.success(`Cash Receipt #${deleteTarget.entryNo} deleted.`);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to delete Cash Receipt."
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

  return (
    <>
      <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden">
        {/* Top ERP Window Title Bar */}
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
              CASH RECEIPT
            </span>
            <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
              Cash Customer Direct Collections
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={isSaving}
              onClick={handleAddMode}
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
              href="/crm/cash-receipt-reg"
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
                Editing Entry #{entryNo}
              </span>
            )}
          </div>

          {/* Centered Classic ERP Cash Receipt Card */}
          <div className="my-auto flex items-center justify-center py-2">
            <form
              onSubmit={handleSave}
              onKeyDown={handleFormKeyDown}
              className="w-full max-w-[740px] overflow-hidden rounded border border-[#64748b] bg-white shadow-sm"
            >
              {/* Top Two-Column Entry & Opening Cash Balance Strip */}
              <div className="grid grid-cols-1 border-b border-[#64748b] bg-white sm:grid-cols-2">
                {/* Left Column: Entry No. + Date */}
                <div className="space-y-2 border-b border-[#94a3b8] px-6 py-3 sm:border-r sm:border-b-0">
                  <div className="flex items-center gap-3">
                    <label
                      htmlFor="cr-entry-no"
                      className="w-20 shrink-0 text-[12px] font-medium text-[#171717]"
                    >
                      Entry No.
                    </label>
                    <input
                      id="cr-entry-no"
                      type="text"
                      readOnly
                      tabIndex={-1}
                      value={entryNo}
                      className="h-7 w-28 rounded-sm border border-[#94a3b8] bg-[#fcf0f3] px-2 text-center text-[13px] font-medium text-[#1e3a8a] focus:outline-none"
                    />
                  </div>

                  <div className="flex items-center gap-3">
                    <label
                      htmlFor="cr-date"
                      className="w-20 shrink-0 text-[12px] font-medium text-[#171717]"
                    >
                      Date
                    </label>
                    <div className="w-36">
                      <CustomDatePicker
                        id="cr-date"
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

                {/* Right Column: ◆ Cash Balance : */}
                <div className="flex items-center justify-start px-6 py-3 sm:justify-center">
                  <div className="flex items-center gap-3">
                    <span className="text-[12.5px] font-medium text-[#171717]">
                      &#9670; Cash Balance :
                    </span>
                    <div
                      aria-live="polite"
                      className="flex h-7 w-32 items-center justify-end rounded-sm border border-[#94a3b8] bg-white px-2 text-[12.5px] font-medium text-[#171717]"
                    >
                      {isLoadingBalance
                        ? "..."
                        : hasLoadedBalance
                          ? openingBalance.toFixed(2)
                          : ""}
                    </div>
                  </div>
                </div>
              </div>

              {/* Amber Divider Header: DIRECT PAYMENT */}
              <div className="border-b border-[#9a5c1f] bg-[#c98137] py-1 text-center text-[11.5px] font-medium uppercase tracking-[0.04em] text-white">
                DIRECT PAYMENT
              </div>

              {/* Center Area: Peach CASH PAYMENT Sub-box */}
              <div className="flex justify-center bg-white px-4 py-6 sm:px-6 sm:py-8">
                <div className="w-full max-w-[440px] rounded-sm border border-[#e7d6c7] bg-[#fdf3eb] px-5 pb-5 pt-2.5">
                  <div className="mb-3 text-[10.5px] font-medium uppercase tracking-[0.03em] text-[#1d4ed8]">
                    CASH PAYMENT
                  </div>

                  <div className="space-y-3">
                    {/* From & To Dates */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="flex items-center gap-2">
                        <label
                          htmlFor="cr-from-date"
                          className="w-10 shrink-0 text-[12px] font-medium text-[#171717]"
                        >
                          From
                        </label>
                        <div className="min-w-0 flex-1">
                          <CustomDatePicker
                            id="cr-from-date"
                            ariaLabel="From Date"
                            value={fromDate}
                            onChange={setFromDate}
                            placeholder="From date"
                            compact
                            disabled={isSaving}
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <label
                          htmlFor="cr-to-date"
                          className="w-6 shrink-0 text-[12px] font-medium text-[#171717]"
                        >
                          To
                        </label>
                        <div className="min-w-0 flex-1">
                          <CustomDatePicker
                            id="cr-to-date"
                            ariaLabel="To Date"
                            value={toDate}
                            onChange={setToDate}
                            placeholder="To date"
                            compact
                            disabled={isSaving}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Ledger Name */}
                    <div className="flex items-center gap-2.5">
                      <label
                        htmlFor="cr-ledger"
                        className="w-24 shrink-0 text-[12px] font-medium text-[#171717]"
                      >
                        Ledger Name <span className="text-[#dc2626]">*</span>
                      </label>
                      <div className="min-w-0 flex-1">
                        <SearchableSelect
                          id="cr-ledger"
                          ariaLabel="Ledger Name"
                          triggerRef={firstFieldRef}
                          value={customerId}
                          onChange={handleLedgerSelect}
                          options={customerOptions}
                          placeholder={
                            isLoading
                              ? "Loading customers..."
                              : "Select Customer / Ledger"
                          }
                          searchPlaceholder="Search customer name or city..."
                          emptyMessage="No matching customers"
                          allowClear
                          compact
                          disabled={isSaving}
                        />
                      </div>
                    </div>

                    {/* Paid Cash */}
                    <div className="flex items-center gap-2.5 pt-0.5">
                      <label
                        htmlFor="cr-paid-cash"
                        className="w-24 shrink-0 text-[12px] font-medium text-[#171717]"
                      >
                        Paid Cash <span className="text-[#dc2626]">*</span>
                      </label>
                      <NumberInput
                        id="cr-paid-cash"
                        maxDecimals={2}
                        value={paidCash}
                        onValueChange={setPaidCash}
                        placeholder=""
                        disabled={isSaving}
                        className="h-7 w-40 rounded-sm border border-[#94a3b8] bg-[#e5e7eb] px-2 text-right text-[12.5px] font-medium text-[#171717] transition-colors focus:border-[#18a957] focus:bg-white focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Description + Closing Cash Balance Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#94a3b8] bg-white px-4 py-2.5">
                <div className="flex min-w-[240px] flex-1 items-center gap-2">
                  <label
                    htmlFor="cr-description"
                    className="shrink-0 text-[12px] font-medium text-[#1d4ed8]"
                  >
                    Description :
                  </label>
                  <input
                    id="cr-description"
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Enter receipt remarks..."
                    disabled={isSaving}
                    className="h-7 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-[12px] font-medium text-[#171717]">
                    Cash Balance
                  </span>
                  <div className="flex h-7 w-28 items-center justify-end rounded-sm border border-[#94a3b8] bg-[#e6e6f5] px-2 text-[12.5px] font-medium text-[#171717]">
                    {hasLoadedBalance || paidCash.trim()
                      ? closingBalance.toFixed(2)
                      : ""}
                  </div>
                </div>
              </div>

              {/* Sky-Blue Bottom Footer */}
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
                  onClick={() => resetForm(entrySequence)}
                  className="inline-flex h-7 min-w-[82px] cursor-pointer items-center justify-center rounded-sm border border-[#71717a] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] shadow-2xs transition-colors hover:from-white hover:to-[#e2e8f0] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>

          {/* Subtle Bottom Legend */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748b]">
            <span>
              Tip: Press Enter to advance fields. Select Ledger Name to compute
              live Cash Bill balance for From/To period.
            </span>
            <span>Recent Entries Loaded: {recentReceipts.length}</span>
          </div>
        </div>
      </div>

      {/* Recent Cash Receipts Lookup Modal (Modify / Delete) */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cr-history-title"
        >
          <div className="flex max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded border border-[#64748b] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3.5 py-2 text-white">
              <h2 id="cr-history-title" className="text-[13px] font-medium">
                Saved Cash Receipts (Latest 50)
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
                placeholder="Search by Entry No., Ledger Name, or Description..."
                className="h-8 w-full rounded border border-[#cbd5e1] bg-white px-2.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-auto">
              {filteredHistory.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] text-[#64748b]">
                  No Cash Receipts found.
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-[12px]">
                  <thead className="sticky top-0 bg-[#bae6fd] text-[#0f172a]">
                    <tr className="border-b border-[#94a3b8]">
                      <th className="px-2.5 py-1.5 font-medium">Entry No</th>
                      <th className="px-2.5 py-1.5 font-medium">Date</th>
                      <th className="px-2.5 py-1.5 font-medium">Ledger Name</th>
                      <th className="px-2.5 py-1.5 text-right font-medium">
                        Paid Cash
                      </th>
                      <th className="px-2.5 py-1.5 font-medium">Description</th>
                      <th className="px-2.5 py-1.5 text-center font-medium">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredHistory.map((item) => (
                      <tr
                        key={item.id}
                        className="border-b border-[#e2e8f0] hover:bg-[#fefce8]"
                      >
                        <td className="px-2.5 py-1.5 font-medium text-[#1e3a8a]">
                          {item.entryNo}
                        </td>
                        <td className="px-2.5 py-1.5 text-[#334155]">
                          {formatDateReadable(item.entryDate)}
                        </td>
                        <td className="px-2.5 py-1.5 font-medium text-[#171717]">
                          {item.customerName}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-medium text-[#047857]">
                          {item.paidCash.toFixed(2)}
                        </td>
                        <td className="max-w-[180px] truncate px-2.5 py-1.5 text-[#475569]">
                          {item.description || "—"}
                        </td>
                        <td className="px-2.5 py-1.5">
                          <div className="flex items-center justify-center gap-1.5">
                            <EditActionButton
                              label="Edit Cash Receipt"
                              onClick={() => handleLoadForEdit(item)}
                            />
                            <DeleteActionButton
                              label="Delete Cash Receipt"
                              onClick={() => {
                                setHistoryOpen(false);
                                setDeleteTarget(item);
                              }}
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

      {/* Delete Confirmation */}
      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete Cash Receipt"
        description={
          deleteTarget
            ? `Delete Cash Receipt #${deleteTarget.entryNo} (${deleteTarget.customerName} · ₹${deleteTarget.paidCash.toFixed(2)})?`
            : ""
        }
        isDeleting={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </>
  );
}
