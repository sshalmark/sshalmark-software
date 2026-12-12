"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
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
import { amountToIndianWords } from "@/lib/numberToWords";
import {
  DEFAULT_INFO_SETTINGS,
  fetchBusinessSettings,
  type BusinessInfoSettings,
} from "@/lib/settings";
import { PrintIcon, SubMenuIcon } from "@/components/Icons";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { NumberInput } from "@/components/NumberInput";
import { useToast } from "@/components/ToastProvider";
import type { CustomerPartyOption } from "@/components/QuickNewPartyModal";
import type { CashBillRecord } from "@/components/CashBillPrintModal";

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

const CashBillPrintModal = dynamic(
  () =>
    import("@/components/CashBillPrintModal").then(
      (m) => m.CashBillPrintModal
    ),
  { ssr: false }
);

type PaymentType = "Cash" | "Credit" | "Delivery";
type CardPaperType = "Card" | "Paper";

function formatBillNo(seq: number): string {
  return `CB-${String(seq).padStart(4, "0")}`;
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

function mapDocToCashBill(
  docSnap: QueryDocumentSnapshot<DocumentData>
): CashBillRecord {
  const d = docSnap.data();
  const paymentRaw = d.paymentType;
  const paymentType: PaymentType =
    paymentRaw === "Credit" || paymentRaw === "Delivery" ? paymentRaw : "Cash";
  const cardPaperType: CardPaperType =
    d.cardPaperType === "Paper" ? "Paper" : "Card";

  return {
    id: docSnap.id,
    billSequence: typeof d.billSequence === "number" ? d.billSequence : 0,
    billNo: String(d.billNo ?? ""),
    billDate: String(d.billDate ?? ""),
    customerId: String(d.customerId ?? ""),
    customerName: String(d.customerName ?? ""),
    cell: String(d.cell ?? ""),
    seal: String(d.seal ?? ""),
    paymentType,
    noOfItems: Number(d.noOfItems ?? 0),
    totalWeight: Number(d.totalWeight ?? 0),
    cardOrPaper: String(d.cardOrPaper ?? ""),
    noOfLogos: Number(d.noOfLogos ?? 0),
    cardPaperType,
    pcsRate: Number(d.pcsRate ?? 0),
    cardPaperRate: Number(d.cardPaperRate ?? 0),
    boxNo: String(d.boxNo ?? ""),
    logoEnabled: Boolean(d.logoEnabled),
    logoRate: Number(d.logoRate ?? 0),
    totalHallmarkAmount: Number(d.totalHallmarkAmount ?? 0),
    totalPhotoAmount: Number(d.totalPhotoAmount ?? 0),
    totalLogoAmount: Number(d.totalLogoAmount ?? 0),
    grossAmount: Number(d.grossAmount ?? 0),
    discount: Number(d.discount ?? 0),
    finalAmount: Number(d.finalAmount ?? 0),
    cashAmount: Number(d.cashAmount ?? 0),
    upiAmount: Number(d.upiAmount ?? 0),
    narration: String(d.narration ?? ""),
    inWords: String(d.inWords ?? ""),
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

export function CashBillModule() {
  const toast = useToast();

  // Reference data
  const [customers, setCustomers] = useState<CustomerPartyOption[]>([]);
  const [businessInfo, setBusinessInfo] = useState<BusinessInfoSettings>(
    DEFAULT_INFO_SETTINGS
  );
  const [todayIso, setTodayIso] = useState("");

  // 1. Bill & Customer Details
  const [billSequence, setBillSequence] = useState(1);
  const [billNo, setBillNo] = useState(formatBillNo(1));
  const [billDate, setBillDate] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [cell, setCell] = useState("");
  const [seal, setSeal] = useState("");

  // 2. Payment Type Options
  const [paymentType, setPaymentType] = useState<PaymentType>("Cash");

  // 3. Item Details
  const [noOfItems, setNoOfItems] = useState("");
  const [totalWeight, setTotalWeight] = useState("");
  const [cardOrPaper, setCardOrPaper] = useState("");
  const [noOfLogos, setNoOfLogos] = useState("");

  // 4. Card / Paper Options
  const [cardPaperType, setCardPaperType] = useState<CardPaperType>("Card");
  const [pcsRate, setPcsRate] = useState("");
  const [cardPaperRate, setCardPaperRate] = useState("");
  const [boxNo, setBoxNo] = useState("");

  // 5. Logo Options
  const [logoEnabled, setLogoEnabled] = useState(false);
  const [logoRate, setLogoRate] = useState("");

  // 6. Amount Details (Discount manual)
  const [discount, setDiscount] = useState("");

  // 7. Payment Details
  const [cashAmount, setCashAmount] = useState("");
  const [upiAmount, setUpiAmount] = useState("");

  // 8. Additional Details
  const [narration, setNarration] = useState("");
  const [customInWords, setCustomInWords] = useState<string | null>(null);

  // Today's Cash Bills List
  const [todayBills, setTodayBills] = useState<CashBillRecord[]>([]);
  const [editingBillId, setEditingBillId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CashBillRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // UI state
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [newPartyOpen, setNewPartyOpen] = useState(false);
  const [printBill, setPrintBill] = useState<CashBillRecord | null>(null);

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
        query(collection(db, "cashBills"), orderBy("createdAt", "desc"), limit(1)),
        "cashBills:latestSeq"
      ),
      serverGetDocs(
        query(collection(db, "cashBills"), where("billDate", "==", today)),
        "cashBills:today"
      ),
    ])
      .then(
        async ([
          customersSnap,
          bizSettings,
          latestBillSnap,
          todaySnap,
        ]) => {
          if (!active) return;

          setTodayIso(today);
          setBillDate((prev) => prev || today);
          setBusinessInfo(bizSettings.info);

          setCustomers(
            customersSnap.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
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

          const latestSeqRaw = latestBillSnap.docs[0]?.data()?.billSequence;
          let nextSeq = 1;
          if (!latestBillSnap.empty) {
            if (typeof latestSeqRaw === "number" && Number.isFinite(latestSeqRaw)) {
              nextSeq = latestSeqRaw + 1;
            } else {
              const countSnap = await serverGetCount(
                collection(db, "cashBills"),
                "cashBills:countFallback"
              );
              nextSeq = countSnap.data().count + 1;
            }
          }
          if (!active) return;
          setBillSequence(nextSeq);
          setBillNo(formatBillNo(nextSeq));

          const todays = todaySnap.docs
            .map(mapDocToCashBill)
            .sort((a, b) => b.createdAtMs - a.createdAtMs);
          setTodayBills(todays);
          setIsLoading(false);
        }
      )
      .catch((err: unknown) => {
        if (!active) return;
        setTodayIso(today);
        setBillDate((prev) => prev || today);
        toast.error(
          err instanceof Error ? err.message : "Failed to load Cash Bill data."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  useEffect(() => {
    if (!isSaving && pendingFocusFirstRef.current && !printBill) {
      pendingFocusFirstRef.current = false;
      firstFieldRef.current?.focus();
    }
  }, [isSaving, printBill]);

  const customerOptions = useMemo<SelectOption[]>(
    () =>
      customers.map((c) => ({
        value: c.id,
        label: c.city ? `${c.name} (${c.city})` : c.name,
      })),
    [customers]
  );

  const handleCustomerSelect = (selectedId: string) => {
    if (!selectedId) {
      setCustomerId("");
      setCustomerName("");
      setCell("");
      return;
    }
    const found = customers.find((c) => c.id === selectedId);
    if (found) {
      setCustomerId(found.id);
      setCustomerName(found.name);
      setCell(found.mobileNo || found.mobileNo2);
    }
  };

  // Auto-calculated amounts
  const amounts = useMemo(() => {
    const itemsNum = Number(noOfItems || 0);
    const pcsRateNum = Number(pcsRate || 0);
    const totalHallmarkAmount = roundTwo(
      (Number.isNaN(itemsNum) ? 0 : itemsNum) *
        (Number.isNaN(pcsRateNum) ? 0 : pcsRateNum)
    );

    const cardPaperNum = Number(cardOrPaper || 0);
    const cpRateNum = Number(cardPaperRate || 0);
    const totalPhotoAmount = roundTwo(
      (Number.isNaN(cardPaperNum) ? 0 : cardPaperNum) *
        (Number.isNaN(cpRateNum) ? 0 : cpRateNum)
    );

    const logosNum = Number(noOfLogos || 0);
    const logoRateNum = Number(logoRate || 0);
    const totalLogoAmount = logoEnabled
      ? roundTwo(
          (Number.isNaN(logosNum) ? 0 : logosNum) *
            (Number.isNaN(logoRateNum) ? 0 : logoRateNum)
        )
      : 0;

    const grossAmount = roundTwo(
      totalHallmarkAmount + totalPhotoAmount + totalLogoAmount
    );

    const discountNum = Number(discount || 0);
    const cleanDiscount = Number.isNaN(discountNum)
      ? 0
      : roundTwo(Math.max(0, discountNum));
    const finalAmount = roundTwo(Math.max(0, grossAmount - cleanDiscount));

    const cashNum = Number(cashAmount || 0);
    const upiNum = Number(upiAmount || 0);
    const totalPaid = roundTwo(
      (Number.isNaN(cashNum) ? 0 : cashNum) +
        (Number.isNaN(upiNum) ? 0 : upiNum)
    );
    const balance = roundTwo(finalAmount - totalPaid);

    return {
      totalHallmarkAmount,
      totalPhotoAmount,
      totalLogoAmount,
      grossAmount,
      cleanDiscount,
      finalAmount,
      totalPaid,
      balance,
      autoInWords: amountToIndianWords(finalAmount),
    };
  }, [
    cardOrPaper,
    cardPaperRate,
    cashAmount,
    discount,
    logoEnabled,
    logoRate,
    noOfItems,
    noOfLogos,
    pcsRate,
    upiAmount,
  ]);

  const effectiveInWords = customInWords ?? amounts.autoInWords;

  const resetForm = (nextSeq: number) => {
    setEditingBillId(null);
    setBillSequence(nextSeq);
    setBillNo(formatBillNo(nextSeq));
    setBillDate(todayIso || getTodayIso());
    setCustomerId("");
    setCustomerName("");
    setCell("");
    setSeal("");
    setPaymentType("Cash");
    setNoOfItems("");
    setTotalWeight("");
    setCardOrPaper("");
    setNoOfLogos("");
    setCardPaperType("Card");
    setPcsRate("");
    setCardPaperRate("");
    setBoxNo("");
    setLogoEnabled(false);
    setLogoRate("");
    setDiscount("");
    setCashAmount("");
    setUpiAmount("");
    setNarration("");
    setCustomInWords(null);
  };

  const handleStartEdit = (row: CashBillRecord) => {
    setEditingBillId(row.id);
    setBillNo(row.billNo);
    setBillDate(row.billDate);
    setCustomerId(row.customerId);
    setCustomerName(row.customerName);
    setCell(row.cell);
    setSeal(row.seal);
    setPaymentType(row.paymentType);
    setNoOfItems(row.noOfItems ? String(row.noOfItems) : "");
    setTotalWeight(row.totalWeight ? String(row.totalWeight) : "");
    setCardOrPaper(row.cardOrPaper);
    setNoOfLogos(row.noOfLogos ? String(row.noOfLogos) : "");
    setCardPaperType(row.cardPaperType);
    setPcsRate(row.pcsRate ? String(row.pcsRate) : "");
    setCardPaperRate(row.cardPaperRate ? String(row.cardPaperRate) : "");
    setBoxNo(row.boxNo);
    setLogoEnabled(row.logoEnabled);
    setLogoRate(row.logoRate ? String(row.logoRate) : "");
    setDiscount(row.discount ? String(row.discount) : "");
    setCashAmount(row.cashAmount ? String(row.cashAmount) : "");
    setUpiAmount(row.upiAmount ? String(row.upiAmount) : "");
    setNarration(row.narration);
    setCustomInWords(row.inWords || null);

    toast.info(`Editing ${row.billNo}.`);
    firstFieldRef.current?.focus();
  };

  const handleCancelEdit = () => {
    resetForm(billSequence);
    toast.info("Edit cancelled.");
    firstFieldRef.current?.focus();
  };

  const handleSaveBill = async (shouldPrint: boolean) => {
    if (isSubmittingRef.current) return;
    if (!billNo.trim()) {
      toast.error("Bill No. is required.");
      firstFieldRef.current?.focus();
      return;
    }
    if (!billDate) {
      toast.error("Please select a Date.");
      return;
    }
    if (!customerName.trim()) {
      toast.error("Please select a Customer Name.");
      return;
    }

    const activeSeq = editingBillId
      ? todayBills.find((b) => b.id === editingBillId)?.billSequence ??
        billSequence
      : billSequence;

    const payloadBase = {
      billSequence: activeSeq,
      billNo: billNo.trim(),
      billDate,
      customerId,
      customerName: customerName.trim(),
      cell: cell.trim(),
      seal: seal.trim(),
      paymentType,
      noOfItems: Number(noOfItems || 0),
      totalWeight: Number(totalWeight || 0),
      cardOrPaper: cardOrPaper.trim(),
      noOfLogos: Number(noOfLogos || 0),
      cardPaperType,
      pcsRate: Number(pcsRate || 0),
      cardPaperRate: Number(cardPaperRate || 0),
      boxNo: boxNo.trim(),
      logoEnabled,
      logoRate: logoEnabled ? Number(logoRate || 0) : 0,
      totalHallmarkAmount: amounts.totalHallmarkAmount,
      totalPhotoAmount: amounts.totalPhotoAmount,
      totalLogoAmount: amounts.totalLogoAmount,
      grossAmount: amounts.grossAmount,
      discount: amounts.cleanDiscount,
      finalAmount: amounts.finalAmount,
      cashAmount: roundTwo(Number(cashAmount || 0)),
      upiAmount: roundTwo(Number(upiAmount || 0)),
      narration: narration.trim(),
      inWords: effectiveInWords,
    };

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      const currentToday = todayIso || getTodayIso();

      if (editingBillId) {
        await serverUpdateDoc(
          doc(db, "cashBills", editingBillId),
          payloadBase,
          "cashBills:update"
        );

        const existing = todayBills.find((b) => b.id === editingBillId);
        const updatedRecord: CashBillRecord = {
          id: editingBillId,
          ...payloadBase,
          createdAtMs: existing?.createdAtMs ?? Date.now(),
        };

        setTodayBills((prev) =>
          payloadBase.billDate === currentToday
            ? prev.map((b) => (b.id === editingBillId ? updatedRecord : b))
            : prev.filter((b) => b.id !== editingBillId)
        );

        resetForm(billSequence);
        toast.success(`Cash Bill ${updatedRecord.billNo} updated.`);

        if (shouldPrint) {
          setPrintBill(updatedRecord);
          setTimeout(() => window.print(), 120);
        } else {
          pendingFocusFirstRef.current = true;
        }
      } else {
        const now = Timestamp.now();
        const docRef = await serverAddDoc(
          collection(db, "cashBills"),
          {
            ...payloadBase,
            createdAt: now,
          },
          "cashBills:create"
        );

        const newRecord: CashBillRecord = {
          id: docRef.id,
          ...payloadBase,
          createdAtMs: now.toMillis(),
        };

        if (payloadBase.billDate === currentToday) {
          setTodayBills((prev) => [newRecord, ...prev]);
        }

        const nextSeq = billSequence + 1;
        resetForm(nextSeq);
        toast.success(`Cash Bill ${newRecord.billNo} saved.`);

        if (shouldPrint) {
          setPrintBill(newRecord);
          setTimeout(() => window.print(), 120);
        } else {
          pendingFocusFirstRef.current = true;
        }
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save Cash Bill."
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
        doc(db, "cashBills", deleteTarget.id),
        "cashBills:delete"
      );
      const deletedId = deleteTarget.id;

      setTodayBills((prev) => prev.filter((b) => b.id !== deletedId));
      if (editingBillId === deletedId) {
        resetForm(billSequence);
      }
      setDeleteTarget(null);
      toast.success(`Cash Bill ${deleteTarget.billNo} deleted.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to delete Cash Bill."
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

  const todaySummary = useMemo(() => {
    let totalFinal = 0;
    let totalCash = 0;
    let totalUpi = 0;
    for (const row of todayBills) {
      totalFinal += row.finalAmount;
      totalCash += row.cashAmount;
      totalUpi += row.upiAmount;
    }
    return {
      totalFinal: roundTwo(totalFinal),
      totalCash: roundTwo(totalCash),
      totalUpi: roundTwo(totalUpi),
    };
  }, [todayBills]);

  return (
    <>
      <div className="flex flex-1 flex-col bg-[#fafafa] print:hidden">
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
            <span className="text-[#6b7280]">Transactions</span>
            <span className="text-[#d4d4d8]">/</span>
            <span className="truncate font-medium text-[#171717]">
              Cash Bill
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b]">
              Bill No:{" "}
              <span className="font-medium text-[#171717]">{billNo}</span>
            </span>
            <span className="hidden items-center gap-1.5 rounded-md border border-[#bbf7d0] bg-[#ecfdf5] px-2.5 py-1 text-[11.5px] font-medium text-[#047857] sm:inline-flex">
              Today: {todayBills.length}{" "}
              {todayBills.length === 1 ? "bill" : "bills"}
            </span>
          </div>
        </div>

        {/* Main Workspace */}
        <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 sm:p-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveBill(false);
            }}
            onKeyDown={handleFormKeyDown}
            className="space-y-4"
          >
            {/* Row 1: 1. Bill & Customer Details + 2. Payment Type Options */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
              {/* 1. Bill & Customer Details */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white lg:col-span-3">
                <div className="flex items-center justify-between border-b border-[#f0f1f3] px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                      <SubMenuIcon name="banknote" className="h-3.5 w-3.5" />
                    </span>
                    <h1 className="text-[13.5px] font-medium text-[#171717]">
                      {editingBillId
                        ? "Edit Cash Bill"
                        : "1. Bill & Customer Details"}
                    </h1>
                  </div>
                  {editingBillId && (
                    <span className="rounded border border-[#bfdbfe] bg-[#eff6ff] px-2 py-0.5 text-[11px] font-medium text-[#1d4ed8]">
                      Editing {billNo}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="cb-bill-no"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Bill No.
                    </label>
                    <input
                      ref={firstFieldRef}
                      id="cb-bill-no"
                      type="text"
                      value={billNo}
                      onChange={(e) => setBillNo(e.target.value)}
                      placeholder="CB-0001"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-medium text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="cb-date"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Date
                    </label>
                    <CustomDatePicker
                      id="cb-date"
                      ariaLabel="Cash Bill Date"
                      value={billDate}
                      onChange={setBillDate}
                      placeholder="Select date"
                      disabled={isSaving}
                    />
                  </div>

                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="cb-customer"
                        className="text-[11.5px] font-medium text-[#52525b]"
                      >
                        Customer Name <span className="text-[#dc2626]">*</span>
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
                      id="cb-customer"
                      ariaLabel="Customer Name"
                      value={customerId}
                      onChange={handleCustomerSelect}
                      options={customerOptions}
                      placeholder={
                        isLoading ? "Loading customers..." : "Select Customer"
                      }
                      searchPlaceholder="Search customer..."
                      emptyMessage="No customers found"
                      allowClear
                      disabled={isSaving}
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="cb-cell"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Cell
                    </label>
                    <input
                      id="cb-cell"
                      type="text"
                      value={cell}
                      onChange={(e) => setCell(e.target.value)}
                      placeholder="Mobile number"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <label
                      htmlFor="cb-seal"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      SEAL
                    </label>
                    <input
                      id="cb-seal"
                      type="text"
                      value={seal}
                      onChange={(e) => setSeal(e.target.value)}
                      placeholder="Enter SEAL"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>
                </div>
              </section>

              {/* 2. Payment Type Options */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white">
                <div className="border-b border-[#f0f1f3] px-4 py-2.5">
                  <h2 className="text-[13.5px] font-medium text-[#171717]">
                    2. Payment Type Options
                  </h2>
                </div>

                <div className="space-y-2 p-4">
                  {(
                    [
                      { value: "Cash", desc: "Cash transaction" },
                      { value: "Credit", desc: "Credit transaction" },
                      { value: "Delivery", desc: "Delivery transaction" },
                    ] as const
                  ).map((opt) => (
                    <label
                      key={opt.value}
                      className={`flex cursor-pointer items-center justify-between rounded-md border px-3 py-2 text-[12px] transition-colors ${
                        paymentType === opt.value
                          ? "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                          : "border-[#e4e4e7] bg-[#fafafa] text-[#27272a] hover:bg-white"
                      }`}
                    >
                      <span className="flex items-center gap-2 font-medium">
                        <input
                          type="radio"
                          name="paymentType"
                          value={opt.value}
                          checked={paymentType === opt.value}
                          onChange={() => setPaymentType(opt.value)}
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
            </div>

            {/* Row 2: 3. Item Details + 4. Card/Paper Options + 5. Logo Options */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* 3. Item Details */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white">
                <div className="border-b border-[#f0f1f3] px-4 py-2.5">
                  <h2 className="text-[13.5px] font-medium text-[#171717]">
                    3. Item Details
                  </h2>
                </div>

                <div className="grid grid-cols-2 gap-3 p-4">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="cb-items"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      No of Items
                    </label>
                    <NumberInput
                      id="cb-items"
                      allowDecimal={false}
                      value={noOfItems}
                      onValueChange={setNoOfItems}
                      placeholder="Items"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="cb-weight"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Total Weight (g)
                    </label>
                    <NumberInput
                      id="cb-weight"
                      maxDecimals={3}
                      value={totalWeight}
                      onValueChange={setTotalWeight}
                      placeholder="Weight"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="cb-card-paper"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Card/Paper
                    </label>
                    <input
                      id="cb-card-paper"
                      type="text"
                      value={cardOrPaper}
                      onChange={(e) => setCardOrPaper(e.target.value)}
                      placeholder="Qty / value"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="cb-logos-item"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      No of Logos
                    </label>
                    <NumberInput
                      id="cb-logos-item"
                      allowDecimal={false}
                      value={noOfLogos}
                      onValueChange={setNoOfLogos}
                      placeholder="Logos"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>
                </div>
              </section>

              {/* 4. Card / Paper Options */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white">
                <div className="flex items-center justify-between border-b border-[#f0f1f3] px-4 py-2.5">
                  <h2 className="text-[13.5px] font-medium text-[#171717]">
                    4. Card / Paper Options
                  </h2>
                  <div className="flex items-center gap-3 text-[12px]">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        name="cardPaperType"
                        value="Card"
                        checked={cardPaperType === "Card"}
                        onChange={() => setCardPaperType("Card")}
                        disabled={isSaving}
                        className="h-3.5 w-3.5 accent-[#18a957]"
                      />
                      <span>Card</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        name="cardPaperType"
                        value="Paper"
                        checked={cardPaperType === "Paper"}
                        onChange={() => setCardPaperType("Paper")}
                        disabled={isSaving}
                        className="h-3.5 w-3.5 accent-[#18a957]"
                      />
                      <span>Paper</span>
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-3">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="cb-pcs-rate"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Pcs Rate
                    </label>
                    <NumberInput
                      id="cb-pcs-rate"
                      maxDecimals={2}
                      value={pcsRate}
                      onValueChange={setPcsRate}
                      placeholder="Rate"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="cb-cp-rate"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Card/Paper Rate
                    </label>
                    <NumberInput
                      id="cb-cp-rate"
                      maxDecimals={2}
                      value={cardPaperRate}
                      onValueChange={setCardPaperRate}
                      placeholder="Rate"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="cb-box-no"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Box No
                    </label>
                    <input
                      id="cb-box-no"
                      type="text"
                      value={boxNo}
                      onChange={(e) => setBoxNo(e.target.value)}
                      placeholder="Box no"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>
                </div>
              </section>

              {/* 5. Logo Options */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white">
                <div className="flex items-center justify-between border-b border-[#f0f1f3] px-4 py-2.5">
                  <h2 className="text-[13.5px] font-medium text-[#171717]">
                    5. Logo Options
                  </h2>
                  <label className="flex cursor-pointer items-center gap-1.5 text-[12px] font-medium text-[#171717]">
                    <input
                      id="cb-logo-enabled"
                      type="checkbox"
                      checked={logoEnabled}
                      onChange={(e) => setLogoEnabled(e.target.checked)}
                      disabled={isSaving}
                      className="h-3.5 w-3.5 accent-[#18a957]"
                    />
                    <span>Logo</span>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-3 p-4">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="cb-logo-rate"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Logo Rate
                    </label>
                    <NumberInput
                      id="cb-logo-rate"
                      maxDecimals={2}
                      value={logoRate}
                      onValueChange={setLogoRate}
                      placeholder="Logo rate"
                      disabled={isSaving || !logoEnabled}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5]"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="cb-logos-opt"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      No of Logos
                    </label>
                    <NumberInput
                      id="cb-logos-opt"
                      allowDecimal={false}
                      value={noOfLogos}
                      onValueChange={setNoOfLogos}
                      placeholder="Logos"
                      disabled={isSaving || !logoEnabled}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5]"
                    />
                  </div>
                </div>
              </section>
            </div>

            {/* Row 3: 8. Additional Details | 7. Payment Details | 6. Amount Details */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* 8. Additional Details */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white">
                <div className="border-b border-[#f0f1f3] px-4 py-2.5">
                  <h2 className="text-[13.5px] font-medium text-[#171717]">
                    8. Additional Details
                  </h2>
                </div>

                <div className="space-y-3 p-4">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="cb-narration"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Narration
                    </label>
                    <textarea
                      id="cb-narration"
                      rows={2}
                      value={narration}
                      onChange={(e) => setNarration(e.target.value)}
                      placeholder="Remarks / narration (Shift+Enter for new line)..."
                      disabled={isSaving}
                      className="w-full resize-y rounded-md border border-[#d4d4d8] bg-white px-2.5 py-1.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="cb-inwords"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      In Words
                    </label>
                    <input
                      id="cb-inwords"
                      type="text"
                      value={effectiveInWords}
                      onChange={(e) => setCustomInWords(e.target.value)}
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>
                </div>
              </section>

              {/* 7. Payment Details */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white">
                <div className="border-b border-[#f0f1f3] px-4 py-2.5">
                  <h2 className="text-[13.5px] font-medium text-[#171717]">
                    7. Payment Details
                  </h2>
                </div>

                <div className="space-y-3 p-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="cb-cash-paid"
                        className="text-[11.5px] font-medium text-[#52525b]"
                      >
                        Cash (Payment Amount)
                      </label>
                      <NumberInput
                        id="cb-cash-paid"
                        maxDecimals={2}
                        value={cashAmount}
                        onValueChange={setCashAmount}
                        placeholder="Cash amount"
                        disabled={isSaving}
                        className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>

                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="cb-upi-paid"
                        className="text-[11.5px] font-medium text-[#52525b]"
                      >
                        UPI (Payment Amount)
                      </label>
                      <NumberInput
                        id="cb-upi-paid"
                        maxDecimals={2}
                        value={upiAmount}
                        onValueChange={setUpiAmount}
                        placeholder="UPI amount"
                        disabled={isSaving}
                        className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-3 py-2 text-[12px]">
                    <div>
                      <span className="text-[#6b7280]">Total Paid: </span>
                      <span className="font-medium text-[#171717]">
                        ₹ {amounts.totalPaid.toFixed(2)}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-[#6b7280]">Balance: </span>
                      <span
                        className={`font-medium ${
                          amounts.balance > 0
                            ? "text-[#b45309]"
                            : "text-[#047857]"
                        }`}
                      >
                        ₹ {amounts.balance.toFixed(2)}
                      </span>
                    </div>
                  </div>
                </div>
              </section>

              {/* 6. Amount Details + Save & Save & Print */}
              <section className="flex flex-col justify-between rounded-lg border border-[#e6e8eb] bg-white">
                <div>
                  <div className="border-b border-[#f0f1f3] px-4 py-2.5">
                    <h2 className="text-[13.5px] font-medium text-[#171717]">
                      6. Amount Details
                    </h2>
                  </div>

                  <div className="space-y-2 p-4 text-[12px]">
                    <div className="flex items-center justify-between">
                      <span className="text-[#52525b]">
                        Total Hallmark Amount
                      </span>
                      <span className="font-medium text-[#171717]">
                        ₹ {amounts.totalHallmarkAmount.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#52525b]">Total Photo Amount</span>
                      <span className="font-medium text-[#171717]">
                        ₹ {amounts.totalPhotoAmount.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#52525b]">Total Logo Amount</span>
                      <span className="font-medium text-[#171717]">
                        ₹ {amounts.totalLogoAmount.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-t border-[#f0f1f3] pt-2">
                      <span className="text-[#52525b]">Gross Amount</span>
                      <span className="font-medium text-[#171717]">
                        ₹ {amounts.grossAmount.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <label
                        htmlFor="cb-discount"
                        className="text-[#52525b]"
                      >
                        Discount
                      </label>
                      <NumberInput
                        id="cb-discount"
                        maxDecimals={2}
                        value={discount}
                        onValueChange={(val) => {
                          setDiscount(val);
                          setCustomInWords(null);
                        }}
                        placeholder="Discount"
                        disabled={isSaving}
                        className="h-7 w-28 rounded-md border border-[#d4d4d8] bg-white px-2 text-right text-[12px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center justify-between border-t border-[#e6e8eb] pt-2 text-[14px] font-medium text-[#171717]">
                      <span>Final Amount</span>
                      <span className="text-[#047857]">
                        ₹ {amounts.finalAmount.toFixed(2)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#e6e8eb] bg-[#fafafa] px-4 py-3">
                  {editingBillId && (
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
                    className="inline-flex h-8 cursor-pointer items-center justify-center rounded-md border border-[#d4d4d8] bg-white px-4 text-[12.5px] font-medium text-[#171717] transition-colors hover:bg-[#f4f4f5] disabled:opacity-60"
                  >
                    {isSaving
                      ? "Saving..."
                      : editingBillId
                        ? "Update"
                        : "Save"}
                  </button>
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => void handleSaveBill(true)}
                    className="inline-flex h-8 cursor-pointer items-center justify-center rounded-md bg-[#18a957] px-4 text-[12.5px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:opacity-60"
                  >
                    {isSaving
                      ? "Saving..."
                      : editingBillId
                        ? "Update & Print"
                        : "Save & Print"}
                  </button>
                </div>
              </section>
            </div>
          </form>

          {/* Today's Cash Bills List */}
          <section className="overflow-hidden rounded-lg border border-[#e6e8eb] bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e6e8eb] bg-white px-4 py-2.5">
              <div className="flex items-center gap-2 text-[12.5px]">
                <span className="font-medium text-[#171717]">
                  Today&apos;s Cash Bills
                </span>
                <span className="rounded border border-[#e4e4e7] bg-[#fafafa] px-2 py-0.5 text-[11px] text-[#52525b]">
                  {todayIso || "Today"}
                </span>
                <span className="rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 py-0.5 text-[11px] font-medium text-[#047857]">
                  {todayBills.length}{" "}
                  {todayBills.length === 1 ? "bill" : "bills"}
                </span>
              </div>

              <div className="flex items-center gap-3 text-[12px] text-[#52525b]">
                <span>
                  Cash:{" "}
                  <span className="font-medium text-[#171717]">
                    ₹ {todaySummary.totalCash.toFixed(2)}
                  </span>
                </span>
                <span>
                  UPI:{" "}
                  <span className="font-medium text-[#171717]">
                    ₹ {todaySummary.totalUpi.toFixed(2)}
                  </span>
                </span>
                <span>
                  Total:{" "}
                  <span className="font-medium text-[#047857]">
                    ₹ {todaySummary.totalFinal.toFixed(2)}
                  </span>
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                    <th className="w-12 px-4 py-2 text-[11.5px] font-medium text-[#8b8d94]">
                      #
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Bill No.
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Customer Name
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Cell / SEAL
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Type
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                      Items / Wt
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                      Gross
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                      Final Amt
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                      Cash / UPI
                    </th>
                    <th className="w-28 border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    Array.from({ length: 4 }).map((_, idx) => (
                      <tr
                        key={`cb-skel-${idx}`}
                        className="border-b border-[#f0f1f3] last:border-b-0"
                      >
                        <td className="px-4 py-2.5 text-[12px] text-[#a1a1aa]">
                          {idx + 1}
                        </td>
                        {Array.from({ length: 9 }).map((__, colIdx) => (
                          <td
                            key={`cb-skel-${idx}-${colIdx}`}
                            className="border-l border-[#f4f4f6] px-3 py-2.5"
                          >
                            <div className="h-3.5 w-20 rounded bg-[#f4f4f5]" />
                          </td>
                        ))}
                      </tr>
                    ))
                  ) : todayBills.length === 0 ? (
                    <tr>
                      <td
                        colSpan={10}
                        className="px-4 py-8 text-center text-[12.5px] text-[#8b8d94]"
                      >
                        No cash bills recorded for today yet.
                      </td>
                    </tr>
                  ) : (
                    todayBills.map((row, idx) => (
                      <tr
                        key={row.id}
                        className={`border-b border-[#f0f1f3] transition-colors last:border-b-0 ${
                          editingBillId === row.id
                            ? "bg-[#eff6ff]/60"
                            : "hover:bg-[#fafafa]"
                        }`}
                      >
                        <td className="px-4 py-2.5 text-[12px] text-[#8b8d94]">
                          {idx + 1}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12.5px] font-medium text-[#171717]">
                          {row.billNo}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12.5px] font-medium text-[#171717]">
                          {row.customerName}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                          <div>{row.cell || "—"}</div>
                          {row.seal && (
                            <div className="text-[11px] text-[#8b8d94]">
                              SEAL: {row.seal}
                            </div>
                          )}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[11.5px]">
                          <span className="inline-flex rounded border border-[#e4e4e7] bg-[#fafafa] px-2 py-0.5 text-[#3f3f46]">
                            {row.paymentType}
                          </span>
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-right text-[12px] text-[#3f3f46]">
                          <div>{row.noOfItems} pcs</div>
                          <div className="text-[11px] text-[#8b8d94]">
                            {row.totalWeight.toFixed(3)} g
                          </div>
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-right text-[12px] text-[#3f3f46]">
                          ₹ {row.grossAmount.toFixed(2)}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-right text-[12.5px] font-medium text-[#047857]">
                          ₹ {row.finalAmount.toFixed(2)}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-right text-[11.5px] text-[#52525b]">
                          <div>Cash: ₹ {row.cashAmount.toFixed(2)}</div>
                          <div>UPI: ₹ {row.upiAmount.toFixed(2)}</div>
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPrintBill(row)}
                              title={`Print ${row.billNo}`}
                              aria-label={`Print ${row.billNo}`}
                              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[#bbf7d0] bg-[#ecfdf5] text-[#047857] transition-colors hover:bg-[#d1fae5]"
                            >
                              <PrintIcon className="h-3.5 w-3.5" />
                            </button>
                            <EditActionButton
                              onClick={() => handleStartEdit(row)}
                              label={`Edit ${row.billNo}`}
                            />
                            <DeleteActionButton
                              onClick={() => setDeleteTarget(row)}
                              label={`Delete ${row.billNo}`}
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
          setCustomers((prev) =>
            [...prev, newParty].sort((a, b) => a.name.localeCompare(b.name))
          );
          setCustomerId(newParty.id);
          setCustomerName(newParty.name);
          setCell(newParty.mobileNo || newParty.mobileNo2);
        }}
      />

      <CashBillPrintModal
        bill={printBill}
        businessInfo={businessInfo}
        onClose={() => {
          setPrintBill(null);
          requestAnimationFrame(() => firstFieldRef.current?.focus());
        }}
      />

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete Cash Bill"
        description={`Are you sure you want to delete Cash Bill "${
          deleteTarget?.billNo ?? ""
        }"? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </>
  );
}
