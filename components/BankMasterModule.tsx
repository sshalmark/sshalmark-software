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
  startAfter,
  Timestamp,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  createWriteBatch,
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
import { NumberInput } from "@/components/NumberInput";
import { useToast } from "@/components/ToastProvider";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

const PAGE_SIZE = 24;

const ACCOUNT_TYPE_OPTIONS: SelectOption[] = [
  { value: "Current Account", label: "Current Account" },
  { value: "Savings Account", label: "Savings Account" },
  { value: "OD / CC Account", label: "OD / CC Account" },
  { value: "UPI / Wallet", label: "UPI / Wallet" },
  { value: "Cash Reserve", label: "Cash Reserve" },
];

interface BankFormState {
  accountNo: string;
  accountName: string;
  accountType: string;
  amount: string;
  bankName: string;
  street: string;
  town: string;
  district: string;
  ifscCode: string;
  phoneNo: string;
  upiNo: string;
  cardCommPercent: string;
  currentBalance: string;
  isDefault: boolean;
}

interface BankRecord {
  id: string;
  accountNo: string;
  accountName: string;
  accountType: string;
  openingBalance: number;
  bankName: string;
  street: string;
  town: string;
  district: string;
  branch: string;
  ifscCode: string;
  phoneNo: string;
  upiNo: string;
  cardCommPercent: number;
  currentBalance: number;
  isDefault: boolean;
  createdAtMs: number;
  snapshot?: QueryDocumentSnapshot<DocumentData>;
}

const INITIAL_BANK_FORM: BankFormState = {
  accountNo: "",
  accountName: "",
  accountType: "Current Account",
  amount: "",
  bankName: "",
  street: "",
  town: "",
  district: "",
  ifscCode: "",
  phoneNo: "",
  upiNo: "",
  cardCommPercent: "",
  currentBalance: "",
  isDefault: false,
};

function roundTwo(n: number): number {
  return Math.round(n * 100) / 100;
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

function mapDocToBank(docSnap: QueryDocumentSnapshot<DocumentData>): BankRecord {
  const d = docSnap.data();
  const street = String(d.street ?? "").trim();
  const town = String(d.town ?? "").trim();
  const district = String(d.district ?? "").trim();
  const branch =
    String(d.branch ?? "").trim() ||
    [street, town, district].filter(Boolean).join(", ");
  const openingBalance = roundTwo(Number(d.openingBalance ?? d.amount ?? 0));
  const currentBalance = roundTwo(
    Number(d.currentBalance ?? d.openingBalance ?? d.amount ?? 0)
  );

  return {
    id: docSnap.id,
    accountNo: String(d.accountNo ?? d.bankAccount ?? "").trim(),
    accountName: String(d.accountName ?? d.companyName ?? "").trim(),
    accountType: String(d.accountType ?? "Current Account").trim(),
    openingBalance,
    bankName: String(d.bankName ?? "").trim(),
    street: street || branch,
    town,
    district,
    branch,
    ifscCode: String(d.ifscCode ?? "").trim(),
    phoneNo: String(d.phoneNo ?? "").trim(),
    upiNo: String(d.upiNo ?? "").trim(),
    cardCommPercent: roundTwo(Number(d.cardCommPercent ?? 0)),
    currentBalance,
    isDefault: Boolean(d.isDefault),
    createdAtMs: extractCreatedAtMs(d.createdAt),
    snapshot: docSnap,
  };
}

async function fetchBanksPage(
  cursor: QueryDocumentSnapshot<DocumentData> | Timestamp | null,
  includeCount: boolean
): Promise<{ records: BankRecord[]; count: number | null }> {
  const colRef = collection(db, "banks");
  const pageQuery = cursor
    ? query(
        colRef,
        orderBy("createdAt", "desc"),
        startAfter(cursor),
        limit(PAGE_SIZE)
      )
    : query(colRef, orderBy("createdAt", "desc"), limit(PAGE_SIZE));

  const [snapshot, countSnap] = await Promise.all([
    serverGetDocs(pageQuery, "banks:page"),
    includeCount ? serverGetCount(colRef, "banks:count") : Promise.resolve(null),
  ]);

  return {
    records: snapshot.docs.map(mapDocToBank),
    count: countSnap ? countSnap.data().count : null,
  };
}

export function BankMasterModule() {
  const toast = useToast();
  const { isSuperAdmin } = useAuth();

  const [form, setForm] = useState<BankFormState>(INITIAL_BANK_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BankRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [items, setItems] = useState<BankRecord[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [lookupOpen, setLookupOpen] = useState(false);
  const [lookupFilter, setLookupFilter] = useState("");

  const cursorsRef = useRef<
    Array<QueryDocumentSnapshot<DocumentData> | Timestamp | null>
  >([null]);
  const isSubmittingRef = useRef(false);
  const firstInputRef = useRef<HTMLInputElement>(null);
  const bankNameRef = useRef<HTMLInputElement>(null);
  const pendingFocusFirstRef = useRef(false);

  useEffect(() => {
    firstInputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!isSaving && pendingFocusFirstRef.current) {
      pendingFocusFirstRef.current = false;
      firstInputRef.current?.focus();
    }
  }, [isSaving]);

  useEffect(() => {
    let active = true;
    cursorsRef.current = [null];

    fetchBanksPage(null, true)
      .then(({ records, count }) => {
        if (!active) return;
        setItems(records);
        setPageIndex(0);
        if (count !== null) {
          setTotalCount(count);
        }
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setFetchError(
          err instanceof Error
            ? err.message
            : "Failed to fetch bank accounts from Firestore."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const updateField = <K extends keyof BankFormState>(
    key: K,
    value: BankFormState[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const resetForm = () => {
    setForm(INITIAL_BANK_FORM);
    setEditingId(null);
  };

  const handleAddMode = () => {
    resetForm();
    setLookupOpen(false);
    firstInputRef.current?.focus();
  };

  const handleStartEdit = (record: BankRecord) => {
    if (!isSuperAdmin) {
      toast.error("Only Super Admin can edit bank accounts.");
      return;
    }
    setEditingId(record.id);
    setForm({
      accountNo: record.accountNo,
      accountName: record.accountName,
      accountType: record.accountType || "Current Account",
      amount: record.openingBalance ? String(record.openingBalance) : "",
      bankName: record.bankName,
      street: record.street,
      town: record.town,
      district: record.district,
      ifscCode: record.ifscCode,
      phoneNo: record.phoneNo,
      upiNo: record.upiNo,
      cardCommPercent: record.cardCommPercent
        ? String(record.cardCommPercent)
        : "",
      currentBalance: record.currentBalance
        ? String(record.currentBalance)
        : "",
      isDefault: record.isDefault,
    });
    setLookupOpen(false);
    toast.info(`Editing ${record.bankName || record.accountNo}.`);
    window.setTimeout(() => firstInputRef.current?.focus(), 0);
  };

  const handleCancelEdit = () => {
    resetForm();
    toast.info(editingId ? "Edit cancelled." : "Form cleared.");
    firstInputRef.current?.focus();
  };

  const handleFormKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Enter") return;

    const target = event.target as HTMLElement | null;
    if (
      !target ||
      target.closest('[data-popover-panel="true"]') ||
      target.hasAttribute("data-enter-control") ||
      target.tagName === "BUTTON"
    ) {
      return;
    }

    event.preventDefault();
    focusNextFormControl(target);
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingRef.current) return;

    if (editingId && !isSuperAdmin) {
      toast.error("Only Super Admin can edit bank accounts.");
      return;
    }
    const accountNo = form.accountNo.trim();
    const accountName = form.accountName.trim();
    const bankName = form.bankName.trim();

    if (!accountNo) {
      toast.error("Account Number is required.");
      firstInputRef.current?.focus();
      return;
    }
    if (!bankName) {
      toast.error("Bank Name is required.");
      bankNameRef.current?.focus();
      return;
    }

    const amountVal = roundTwo(Number(form.amount || 0));
    const currentBalanceVal = form.currentBalance
      ? roundTwo(Number(form.currentBalance))
      : amountVal;
    const cardCommVal = roundTwo(Number(form.cardCommPercent || 0));

    const street = form.street.trim();
    const town = form.town.trim();
    const district = form.district.trim();
    const branch = [street, town, district].filter(Boolean).join(", ");

    const payload = {
      accountNo,
      accountName: accountName || bankName,
      accountType: form.accountType.trim() || "Current Account",
      openingBalance: Number.isNaN(amountVal) ? 0 : amountVal,
      currentBalance: Number.isNaN(currentBalanceVal) ? 0 : currentBalanceVal,
      bankName,
      street,
      town,
      district,
      branch,
      ifscCode: form.ifscCode.trim().toUpperCase(),
      phoneNo: form.phoneNo.trim(),
      upiNo: form.upiNo.trim(),
      cardCommPercent: Number.isNaN(cardCommVal) ? 0 : cardCommVal,
      isDefault: form.isDefault,
    };

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      // If setting this bank as default, clear isDefault on previously default docs
      if (payload.isDefault) {
        const defaultSnap = await serverGetDocs(
          query(collection(db, "banks"), where("isDefault", "==", true)),
          "banks:defaultLookup"
        );
        const batch = createWriteBatch();
        let hasUpdates = false;
        for (const d of defaultSnap.docs) {
          if (d.id !== editingId) {
            batch.update(doc(db, "banks", d.id), { isDefault: false });
            hasUpdates = true;
          }
        }
        if (hasUpdates) {
          await batch.commit();
        }
      }

      if (editingId) {
        await serverUpdateDoc(
          doc(db, "banks", editingId),
          payload,
          "banks:update"
        );

        setItems((prev) =>
          prev.map((row) => {
            if (row.id === editingId) {
              return { ...row, ...payload };
            }
            return payload.isDefault ? { ...row, isDefault: false } : row;
          })
        );
        resetForm();
        toast.success("Bank account updated successfully.");
        pendingFocusFirstRef.current = true;
      } else {
        const now = Timestamp.now();
        const docRef = await serverAddDoc(
          collection(db, "banks"),
          {
            ...payload,
            createdAt: now,
          },
          "banks:create"
        );

        const newRecord: BankRecord = {
          id: docRef.id,
          ...payload,
          createdAtMs: now.toMillis(),
        };

        setTotalCount((prev) => (prev ?? 0) + 1);
        if (pageIndex === 0) {
          setItems((prev) => {
            const cleaned = payload.isDefault
              ? prev.map((r) => ({ ...r, isDefault: false }))
              : prev;
            return [newRecord, ...cleaned].slice(0, PAGE_SIZE);
          });
        } else {
          cursorsRef.current = [null];
          void navigateToPage(0, null);
        }

        resetForm();
        toast.success("Bank account saved successfully.");
        pendingFocusFirstRef.current = true;
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to save bank account."
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  };

  const navigateToPage = async (
    targetPage: number,
    cursor: QueryDocumentSnapshot<DocumentData> | Timestamp | null
  ) => {
    setIsLoading(true);
    setFetchError(null);
    try {
      const { records } = await fetchBanksPage(cursor, false);
      setItems(records);
      setPageIndex(targetPage);
    } catch (err) {
      setFetchError(
        err instanceof Error
          ? err.message
          : "Failed to fetch bank accounts from Firestore."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !isSuperAdmin) {
      setDeleteTarget(null);
      return;
    }
    setIsDeleting(true);
    setFetchError(null);

    try {
      await serverDeleteDoc(
        doc(db, "banks", deleteTarget.id),
        "banks:delete"
      );

      const deletedId = deleteTarget.id;
      const nextTotal = Math.max(0, (totalCount ?? items.length) - 1);
      const remainingOnPage = items.filter((row) => row.id !== deletedId);

      if (editingId === deletedId) {
        resetForm();
      }

      setTotalCount(nextTotal);
      setDeleteTarget(null);

      if (remainingOnPage.length === 0 && pageIndex > 0) {
        const prevPage = pageIndex - 1;
        const cursor = cursorsRef.current[prevPage] ?? null;
        void navigateToPage(prevPage, cursor);
      } else {
        setItems(remainingOnPage);
      }

      toast.success("Bank account deleted.");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unable to delete bank account.";
      setFetchError(message);
      toast.error(message);
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleNextPage = () => {
    if (isLoading || items.length < PAGE_SIZE) return;
    const lastItem = items[items.length - 1];
    if (!lastItem) return;

    const cursor =
      lastItem.snapshot ?? Timestamp.fromMillis(lastItem.createdAtMs);
    const nextPage = pageIndex + 1;
    cursorsRef.current[nextPage] = cursor;
    void navigateToPage(nextPage, cursor);
  };

  const handlePrevPage = () => {
    if (isLoading || pageIndex === 0) return;
    const prevPage = pageIndex - 1;
    const cursor = cursorsRef.current[prevPage] ?? null;
    void navigateToPage(prevPage, cursor);
  };

  const filteredModalItems = useMemo(() => {
    const term = lookupFilter.trim().toLowerCase();
    if (!term) return items;
    return items.filter(
      (row) =>
        row.accountNo.toLowerCase().includes(term) ||
        row.accountName.toLowerCase().includes(term) ||
        row.bankName.toLowerCase().includes(term) ||
        row.ifscCode.toLowerCase().includes(term)
    );
  }, [items, lookupFilter]);

  const totalItems = totalCount ?? items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const hasNextPage =
    !isLoading &&
    items.length === PAGE_SIZE &&
    (pageIndex + 1) * PAGE_SIZE < totalItems;
  const hasPrevPage = !isLoading && pageIndex > 0;

  const startSerial = pageIndex * PAGE_SIZE;
  const rangeStart = totalItems === 0 ? 0 : startSerial + 1;
  const rangeEnd = startSerial + items.length;

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden">
      {/* Top Copper Title Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            BANK MASTER
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            Total: {totalCount === null ? "..." : totalCount}
          </span>
          {editingId ? (
            <span className="rounded border border-[#fef08a]/60 bg-[#fef08a]/20 px-2 py-0.5 text-[10.5px] font-medium text-[#fef9c3]">
              Editing Account
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={isSaving}
            onClick={handleAddMode}
            className={`inline-flex h-6.5 cursor-pointer items-center rounded border px-3 text-[11.5px] font-medium transition-colors ${
              !editingId && !lookupOpen
                ? "border-[#7dd3fc] bg-white text-[#1e293b] shadow-2xs"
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
                onClick={() => setLookupOpen(true)}
                className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25"
              >
                Modify
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => {
                  if (editingId) {
                    const current = items.find((r) => r.id === editingId);
                    if (current) {
                      setDeleteTarget(current);
                      return;
                    }
                  }
                  setLookupOpen(true);
                }}
                className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25"
              >
                Delete
              </button>
            </>
          ) : null}
          <Link
            href="/"
            className="inline-flex h-6.5 items-center rounded border border-white/35 bg-[#f4f4f5] px-3 text-[11.5px] font-medium text-[#27272a] transition-colors hover:bg-white"
          >
            Exit
          </Link>
        </div>
      </div>

      {/* Centered Single-Viewport Card */}
      <div className="flex flex-1 items-center justify-center overflow-y-auto p-3 sm:p-4 lg:overflow-hidden">
        <form
          onSubmit={handleSave}
          onKeyDown={handleFormKeyDown}
          className="w-full max-w-[740px] border border-[#71717a] bg-white shadow-xs"
        >
          {/* Top Gray Strip */}
          <div className="grid grid-cols-1 gap-x-6 gap-y-2 border-b border-[#9ca3af] bg-[#d4d4d8] px-4 py-2.5 sm:grid-cols-12">
            <div className="space-y-1.5 sm:col-span-7">
              <div className="grid grid-cols-[115px_1fr] items-center gap-2">
                <label
                  htmlFor="bank-accountNo"
                  className="text-[11.5px] font-normal text-[#18181b]"
                >
                  Account Number
                </label>
                <input
                  ref={firstInputRef}
                  id="bank-accountNo"
                  type="text"
                  maxLength={40}
                  value={form.accountNo}
                  onChange={(e) => updateField("accountNo", e.target.value)}
                  disabled={isSaving}
                  className="h-6.5 w-full max-w-[215px] border border-[#71717a] bg-[#f9dcc4] px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                />
              </div>

              <div className="grid grid-cols-[115px_1fr] items-center gap-2">
                <label
                  htmlFor="bank-accountName"
                  className="text-[11.5px] font-normal text-[#18181b]"
                >
                  Account Name
                </label>
                <input
                  id="bank-accountName"
                  type="text"
                  maxLength={120}
                  value={form.accountName}
                  onChange={(e) => updateField("accountName", e.target.value)}
                  disabled={isSaving}
                  className="h-6.5 w-full border border-[#71717a] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                />
              </div>
            </div>

            <div className="space-y-1.5 sm:col-span-5">
              <div className="grid grid-cols-[70px_1fr] items-center gap-2">
                <label
                  htmlFor="bank-accountType"
                  className="text-[11.5px] font-normal text-[#1d4ed8]"
                >
                  Type
                </label>
                <SearchableSelect
                  id="bank-accountType"
                  ariaLabel="Account Type"
                  value={form.accountType}
                  onChange={(val) => updateField("accountType", val)}
                  options={ACCOUNT_TYPE_OPTIONS}
                  disabled={isSaving}
                  advanceOnEnterSelect
                  compact
                />
              </div>

              <div className="grid grid-cols-[70px_1fr] items-center gap-2">
                <label
                  htmlFor="bank-amount"
                  className="text-[11.5px] font-normal text-[#1d4ed8]"
                >
                  Amount
                </label>
                <NumberInput
                  id="bank-amount"
                  value={form.amount}
                  onValueChange={(val) => {
                    setForm((prev) => ({
                      ...prev,
                      amount: val,
                      currentBalance: !editingId ? val : prev.currentBalance,
                    }));
                  }}
                  maxDecimals={2}
                  disabled={isSaving}
                  className="h-6.5 w-full border border-[#71717a] bg-white px-2 text-right text-[11.5px] text-[#171717] tabular-nums outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                />
              </div>
            </div>
          </div>

          {/* White Middle Section - Bank Details */}
          <div className="px-4 pt-2 pb-3">
            <span className="inline-block border border-[#d4d4d8] bg-[#e5e7eb] px-2 py-0.5 text-[11px] font-medium text-[#b91c1c]">
              Bank Details :
            </span>

            <div className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-12">
              <div className="space-y-1.5 sm:col-span-7">
                <div className="grid grid-cols-[115px_1fr] items-center gap-2">
                  <label
                    htmlFor="bank-bankName"
                    className="text-[11.5px] font-normal text-[#18181b]"
                  >
                    Bank Name
                  </label>
                  <input
                    ref={bankNameRef}
                    id="bank-bankName"
                    type="text"
                    maxLength={120}
                    value={form.bankName}
                    onChange={(e) => updateField("bankName", e.target.value)}
                    disabled={isSaving}
                    className="h-6.5 w-full border border-[#71717a] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                  />
                </div>

                <div className="grid grid-cols-[115px_1fr] items-center gap-2">
                  <label
                    htmlFor="bank-street"
                    className="text-[11.5px] font-normal text-[#18181b]"
                  >
                    Street
                  </label>
                  <input
                    id="bank-street"
                    type="text"
                    maxLength={120}
                    value={form.street}
                    onChange={(e) => updateField("street", e.target.value)}
                    disabled={isSaving}
                    className="h-6.5 w-full max-w-[215px] border border-[#71717a] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                  />
                </div>

                <div className="grid grid-cols-[115px_1fr] items-center gap-2">
                  <label
                    htmlFor="bank-town"
                    className="text-[11.5px] font-normal text-[#18181b]"
                  >
                    Town
                  </label>
                  <input
                    id="bank-town"
                    type="text"
                    maxLength={100}
                    value={form.town}
                    onChange={(e) => updateField("town", e.target.value)}
                    disabled={isSaving}
                    className="h-6.5 w-full max-w-[215px] border border-[#71717a] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                  />
                </div>

                <div className="grid grid-cols-[115px_1fr] items-center gap-2">
                  <label
                    htmlFor="bank-district"
                    className="text-[11.5px] font-normal text-[#18181b]"
                  >
                    District
                  </label>
                  <input
                    id="bank-district"
                    type="text"
                    maxLength={100}
                    value={form.district}
                    onChange={(e) => updateField("district", e.target.value)}
                    disabled={isSaving}
                    className="h-6.5 w-full max-w-[215px] border border-[#71717a] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                  />
                </div>

                <div className="grid grid-cols-[115px_1fr] items-center gap-2">
                  <label
                    htmlFor="bank-ifscCode"
                    className="text-[11.5px] font-normal text-[#18181b]"
                  >
                    IFSC CODE
                  </label>
                  <input
                    id="bank-ifscCode"
                    type="text"
                    maxLength={24}
                    value={form.ifscCode}
                    onChange={(e) =>
                      updateField("ifscCode", e.target.value.toUpperCase())
                    }
                    disabled={isSaving}
                    className="h-6.5 w-full max-w-[215px] border border-[#71717a] bg-white px-2 text-[11.5px] text-[#171717] uppercase outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                  />
                </div>

                <div className="grid grid-cols-[115px_1fr] items-center gap-2">
                  <label
                    htmlFor="bank-phoneNo"
                    className="text-[11.5px] font-normal text-[#18181b]"
                  >
                    Phone No.
                  </label>
                  <input
                    id="bank-phoneNo"
                    type="text"
                    maxLength={20}
                    value={form.phoneNo}
                    onChange={(e) => updateField("phoneNo", e.target.value)}
                    disabled={isSaving}
                    className="h-6.5 w-full max-w-[215px] border border-[#71717a] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                  />
                </div>
              </div>

              {/* Right Column: UPI + Hint + Card Comm */}
              <div className="flex flex-col justify-between gap-4 sm:col-span-5 sm:pt-7">
                <div className="space-y-1.5">
                  <div className="grid grid-cols-[60px_1fr] items-center gap-2">
                    <label
                      htmlFor="bank-upiNo"
                      className="text-[11.5px] font-normal text-[#18181b]"
                    >
                      UPI No
                    </label>
                    <input
                      id="bank-upiNo"
                      type="text"
                      maxLength={80}
                      value={form.upiNo}
                      onChange={(e) => updateField("upiNo", e.target.value)}
                      disabled={isSaving}
                      className="h-6.5 w-full border border-[#71717a] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                    />
                  </div>
                  <p className="text-[11px] text-[#18181b]">
                    Exp :- Phonepe &amp; Gpay : XXXXX 12345
                  </p>
                </div>

                <div className="grid grid-cols-[110px_1fr] items-center gap-2">
                  <label
                    htmlFor="bank-cardComm"
                    className="text-[11.5px] font-normal text-[#18181b]"
                  >
                    Card Comm. (%)
                  </label>
                  <NumberInput
                    id="bank-cardComm"
                    value={form.cardCommPercent}
                    onValueChange={(val) => updateField("cardCommPercent", val)}
                    maxDecimals={2}
                    disabled={isSaving}
                    className="h-6.5 w-full border border-[#71717a] bg-white px-2 text-right text-[11.5px] text-[#171717] tabular-nums outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Sky-Blue Footer Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#71717a] bg-[#8fd3f4] px-4 py-2">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2.5">
                <label
                  htmlFor="bank-currentBalance"
                  className="text-[11.5px] font-normal text-[#18181b]"
                >
                  Current Balance
                </label>
                <NumberInput
                  id="bank-currentBalance"
                  value={form.currentBalance}
                  onValueChange={(val) => updateField("currentBalance", val)}
                  maxDecimals={2}
                  disabled={isSaving}
                  className="h-7 w-[155px] border border-[#71717a] bg-white px-2 text-right text-[11.5px] text-[#171717] tabular-nums outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                />
              </div>

              <label
                htmlFor="bank-isDefault"
                className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] font-normal text-[#dc2626]"
              >
                <input
                  id="bank-isDefault"
                  type="checkbox"
                  checked={form.isDefault}
                  onChange={(e) => updateField("isDefault", e.target.checked)}
                  disabled={isSaving}
                  className="h-3.5 w-3.5 rounded border-[#71717a] text-[#dc2626] focus:ring-[#dc2626]/25"
                />
                <span>Default Account</span>
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex h-8 min-w-[92px] cursor-pointer items-center justify-center border border-[#71717a] bg-[#e4e4e7] px-4 text-[12px] font-medium text-[#18181b] shadow-2xs transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSaving ? "Saving..." : editingId ? "Update" : "Save"}
              </button>
              <button
                type="button"
                onClick={handleCancelEdit}
                disabled={isSaving}
                className="inline-flex h-8 min-w-[92px] cursor-pointer items-center justify-center border border-[#71717a] bg-[#e4e4e7] px-4 text-[12px] font-medium text-[#18181b] shadow-2xs transition-colors hover:bg-white disabled:opacity-60"
              >
                Cancel
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Modify / Delete Paginated Modal (limit 24 + count) */}
      {lookupOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Bank Accounts Directory"
        >
          <div className="flex max-h-[85vh] w-full max-w-[960px] flex-col border border-[#52525b] bg-white shadow-xl">
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3.5 text-white">
              <div className="flex items-center gap-2.5">
                <span className="text-[12.5px] font-medium uppercase">
                  Bank Accounts — Modify / Delete
                </span>
                <span className="rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px]">
                  Total: {totalCount === null ? "..." : totalCount} · Latest{" "}
                  {PAGE_SIZE}/page
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLookupOpen(false)}
                aria-label="Close bank accounts list"
                className="inline-flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded border border-white/30 bg-white/15 text-white hover:bg-white/25"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e4e4e7] bg-[#fafafa] px-3.5 py-2">
              <input
                type="text"
                value={lookupFilter}
                onChange={(e) => setLookupFilter(e.target.value)}
                placeholder="Filter current page by Account No, Account Name, Bank Name, IFSC..."
                className="h-7 w-full max-w-[360px] rounded border border-[#d4d4d8] bg-white px-2.5 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7]"
              />
              <span className="text-[11px] text-[#52525b]">
                Showing {rangeStart}-{rangeEnd} of {totalItems}
              </span>
            </div>

            {fetchError ? (
              <div className="mx-3.5 mt-2 rounded border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[11.5px] text-[#b91c1c]">
                {fetchError}
              </div>
            ) : null}

            <div className="flex-1 overflow-auto bg-[#e5e7eb]">
              <table className="w-full min-w-[760px] border-collapse bg-white text-left">
                <thead className="sticky top-0 z-10 bg-[#89c9e8] text-[11px] font-medium text-[#0f172a]">
                  <tr>
                    <th className="w-12 border-r border-b border-[#64748b] px-2 py-1.5 text-center">
                      SNo
                    </th>
                    <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                      Account No
                    </th>
                    <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                      Account Name
                    </th>
                    <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                      Type
                    </th>
                    <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                      Bank Name
                    </th>
                    <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                      IFSC
                    </th>
                    <th className="border-r border-b border-[#64748b] px-2.5 py-1.5 text-right">
                      Balance
                    </th>
                    <th className="w-24 border-b border-[#64748b] px-2 py-1.5 text-center">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="text-[11.5px] text-[#18181b]">
                  {isLoading ? (
                    <tr>
                      <td
                        colSpan={8}
                        className="py-10 text-center text-[#6b7280]"
                      >
                        Loading bank accounts...
                      </td>
                    </tr>
                  ) : filteredModalItems.length === 0 ? (
                    <tr>
                      <td
                        colSpan={8}
                        className="py-10 text-center text-[#6b7280]"
                      >
                        No bank accounts found.
                      </td>
                    </tr>
                  ) : (
                    filteredModalItems.map((row, idx) => (
                      <tr
                        key={row.id}
                        className="border-b border-[#e4e4e7] hover:bg-[#fefce8]"
                      >
                        <td className="border-r border-[#e4e4e7] px-2 py-1 text-center text-[#52525b]">
                          {startSerial + idx + 1}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1 font-medium tabular-nums">
                          {row.accountNo}
                          {row.isDefault ? (
                            <span className="ml-1.5 rounded bg-[#fee2e2] px-1.5 py-0.5 text-[9.5px] font-medium text-[#b91c1c]">
                              Default
                            </span>
                          ) : null}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1">
                          {row.accountName || "—"}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1 text-[#52525b]">
                          {row.accountType}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1">
                          {row.bankName}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1 tabular-nums">
                          {row.ifscCode || "—"}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1 text-right tabular-nums">
                          {row.currentBalance.toFixed(2)}
                        </td>
                        <td className="px-2 py-1">
                          <div className="flex items-center justify-center gap-1.5">
                            <EditActionButton
                              label={`Edit ${row.accountNo}`}
                              onClick={() => handleStartEdit(row)}
                            />
                            <DeleteActionButton
                              label={`Delete ${row.accountNo}`}
                              onClick={() => setDeleteTarget(row)}
                            />
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex shrink-0 items-center justify-between border-t border-[#d4d4d8] bg-[#fafafa] px-3.5 py-2 text-[11.5px]">
              <span className="text-[#52525b]">
                Page {pageIndex + 1} of {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePrevPage}
                  disabled={!hasPrevPage}
                  className="inline-flex h-7 cursor-pointer items-center rounded border border-[#d4d4d8] bg-white px-3 text-[#18181b] hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Previous
                </button>
                <button
                  type="button"
                  onClick={handleNextPage}
                  disabled={!hasNextPage}
                  className="inline-flex h-7 cursor-pointer items-center rounded border border-[#d4d4d8] bg-white px-3 text-[#18181b] hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete Bank Account"
        description={`Are you sure you want to delete "${
          deleteTarget
            ? `${deleteTarget.bankName} (${deleteTarget.accountNo})`
            : ""
        }"? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => {
          if (!isDeleting) setDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
