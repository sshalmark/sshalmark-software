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
import {
  buildCashBillEscPosPayload,
  openBrowserCashBillThermalPrint,
} from "@/lib/thermalPrinter";
import { useAuth } from "@/components/AuthProvider";
import { PrintIcon } from "@/components/Icons";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { NumberInput } from "@/components/NumberInput";
import { usePrinter } from "@/components/PrinterProvider";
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

type PaymentType = "Cash" | "Credit";
type CardPaperType = "Card" | "Paper";

function getMonthYearKey(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})/.exec(isoDate);
  if (match) return `${match[2]}${match[1]}`;
  const now = new Date();
  return `${String(now.getMonth() + 1).padStart(2, "0")}${now.getFullYear()}`;
}

function formatBillNo(monthKey: string, seq: number): string {
  return `${monthKey}${Math.max(1, seq)}`;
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
  const paymentType: "Cash" | "Credit" | "Delivery" =
    paymentRaw === "Credit" || paymentRaw === "Delivery" ? paymentRaw : "Cash";
  const delivered =
    typeof d.delivered === "boolean"
      ? d.delivered
      : paymentRaw === "Delivery";
  const cardPaperType: CardPaperType =
    d.cardPaperType === "Paper" ? "Paper" : "Card";
  const billDate = String(d.billDate ?? "");

  return {
    id: docSnap.id,
    billMonthKey:
      typeof d.billMonthKey === "string" && d.billMonthKey
        ? d.billMonthKey
        : getMonthYearKey(billDate),
    billSequence: typeof d.billSequence === "number" ? d.billSequence : 0,
    billNo: String(d.billNo ?? ""),
    billDate,
    customerId: String(d.customerId ?? ""),
    customerName: String(d.customerName ?? ""),
    cell: String(d.cell ?? ""),
    seal: String(d.seal ?? ""),
    paymentType,
    delivered,
    noOfItems: Number(d.noOfItems ?? 0),
    totalWeight: Number(d.totalWeight ?? 0),
    cardOrPaper: String(d.cardOrPaper ?? ""),
    noOfLogos: Number(d.noOfLogos ?? 0),
    cardPaperType,
    pcsRate: Number(d.pcsRate ?? 0),
    cardPaperRate: Number(d.cardPaperRate ?? 0),
    boxNo: String(d.boxNo ?? ""),
    logoEnabled: Boolean(d.logoEnabled),
    logoLabel: String(d.logoLabel ?? "").trim(),
    testingEnabled: Boolean(d.testingEnabled),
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
  const { isSuperAdmin } = useAuth();
  const {
    connectedPrinter,
    rememberedPrinter,
    printEscPos,
    openPrinterModal,
  } = usePrinter();

  // Reference data
  const [customers, setCustomers] = useState<CustomerPartyOption[]>([]);
  const [businessInfo, setBusinessInfo] = useState<BusinessInfoSettings>(
    DEFAULT_INFO_SETTINGS
  );
  const [todayIso, setTodayIso] = useState("");
  const [liveTime, setLiveTime] = useState("");

  // Print copy checkboxes
  const [custCopyEnabled, setCustCopyEnabled] = useState(true);
  const [officeCopyEnabled, setOfficeCopyEnabled] = useState(true);

  // Right-side list filter & selection
  const [searchFromDate, setSearchFromDate] = useState("");
  const [searchToDate, setSearchToDate] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "ALL" | "CREDIT" | "CASH" | "UPI" | "PENDING" | "DELIVERY"
  >("ALL");
  const [searchCustomerId, setSearchCustomerId] = useState("");
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [isSearchingList, setIsSearchingList] = useState(false);

  // 1. Bill & Customer Details
  const [billMonthKey, setBillMonthKey] = useState("");
  const [billSequence, setBillSequence] = useState(1);
  const [billNo, setBillNo] = useState("");
  const [billDate, setBillDate] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [cell, setCell] = useState("");
  const [seal, setSeal] = useState("");

  // 2. Payment Type Options (Credit selected by default) + Delivery Checkbox
  const [paymentType, setPaymentType] = useState<PaymentType | "">("Credit");
  const [delivered, setDelivered] = useState(false);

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

  // 5. Logo & Testing Options
  const [logoEnabled, setLogoEnabled] = useState(false);
  const [logoLabel, setLogoLabel] = useState("");
  const [testingEnabled, setTestingEnabled] = useState(false);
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
  const [isRestrictedCardEdit, setIsRestrictedCardEdit] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CashBillRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // UI state
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [newPartyOpen, setNewPartyOpen] = useState(false);

  const firstFieldRef = useRef<HTMLInputElement>(null);
  const firstRestrictedEditRef = useRef<HTMLInputElement>(null);
  const pendingFocusFirstRef = useRef(false);
  const isSubmittingRef = useRef(false);

  useEffect(() => {
    firstFieldRef.current?.focus();
    const today = getTodayIso();
    const currentMonthKey = getMonthYearKey(today);
    let active = true;

    const timer = setInterval(() => {
      if (active) setLiveTime(formatTimeNow());
    }, 1000);

    Promise.all([
      serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:list"
      ),
      fetchBusinessSettings(),
      serverGetDocs(
        query(
          collection(db, "cashBills"),
          where("billMonthKey", "==", currentMonthKey)
        ),
        "cashBills:monthSeq"
      ),
      serverGetDocs(
        query(collection(db, "cashBills"), where("billDate", "==", today)),
        "cashBills:today"
      ),
    ])
      .then(
        ([
          customersSnap,
          bizSettings,
          monthBillsSnap,
          todaySnap,
        ]) => {
          if (!active) return;

          setTodayIso(today);
          setLiveTime(formatTimeNow());
          setSearchFromDate((prev) => prev || today);
          setSearchToDate((prev) => prev || today);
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

          let maxSeq = 0;
          for (const docSnap of monthBillsSnap.docs) {
            const seqRaw = docSnap.data().billSequence;
            if (typeof seqRaw === "number" && Number.isFinite(seqRaw) && seqRaw > maxSeq) {
              maxSeq = seqRaw;
            }
          }
          const nextSeq = maxSeq + 1;

          setBillMonthKey(currentMonthKey);
          setBillSequence(nextSeq);
          setBillNo(formatBillNo(currentMonthKey, nextSeq));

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
        setLiveTime(formatTimeNow());
        setSearchFromDate((prev) => prev || today);
        setSearchToDate((prev) => prev || today);
        setBillDate((prev) => prev || today);
        setBillMonthKey(currentMonthKey);
        setBillSequence(1);
        setBillNo(formatBillNo(currentMonthKey, 1));
        toast.error(
          err instanceof Error ? err.message : "Failed to load Cash Bill data."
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

  const handleBillDateChange = async (nextDate: string) => {
    setBillDate(nextDate);
    if (editingBillId || !nextDate) return;

    const targetMonthKey = getMonthYearKey(nextDate);
    if (targetMonthKey === billMonthKey) return;

    try {
      const snap = await serverGetDocs(
        query(
          collection(db, "cashBills"),
          where("billMonthKey", "==", targetMonthKey)
        ),
        "cashBills:monthSeqSwitch"
      );
      let maxSeq = 0;
      for (const docSnap of snap.docs) {
        const seqRaw = docSnap.data().billSequence;
        if (typeof seqRaw === "number" && Number.isFinite(seqRaw) && seqRaw > maxSeq) {
          maxSeq = seqRaw;
        }
      }
      const nextSeq = maxSeq + 1;
      setBillMonthKey(targetMonthKey);
      setBillSequence(nextSeq);
      setBillNo(formatBillNo(targetMonthKey, nextSeq));
    } catch {
      const nextSeq = 1;
      setBillMonthKey(targetMonthKey);
      setBillSequence(nextSeq);
      setBillNo(formatBillNo(targetMonthKey, nextSeq));
    }
  };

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

  const initiateThermalPrint = async (bill: CashBillRecord) => {
    if (connectedPrinter || rememberedPrinter) {
      const payload = await buildCashBillEscPosPayload(bill, businessInfo);
      const printed = await printEscPos(payload);
      if (printed) {
        const label =
          connectedPrinter?.name ?? rememberedPrinter?.name ?? "Thermal Printer";
        toast.success(
          `Printed Cash Bill #${bill.billNo} (Customer & Office slips) on ${label}.`
        );
        return;
      }
    }
    openBrowserCashBillThermalPrint(bill, businessInfo);
  };

  const resetForm = (nextSeq: number, targetMonthKey?: string) => {
    const activeDate = todayIso || getTodayIso();
    const resolvedMonthKey = targetMonthKey || getMonthYearKey(activeDate);
    setEditingBillId(null);
    setIsRestrictedCardEdit(false);
    setBillMonthKey(resolvedMonthKey);
    setBillSequence(nextSeq);
    setBillNo(formatBillNo(resolvedMonthKey, nextSeq));
    setBillDate(activeDate);
    setCustomerId("");
    setCustomerName("");
    setCell("");
    setSeal("");
    setPaymentType("Credit");
    setDelivered(false);
    setNoOfItems("");
    setTotalWeight("");
    setCardOrPaper("");
    setNoOfLogos("");
    setCardPaperType("Card");
    setPcsRate("");
    setCardPaperRate("");
    setBoxNo("");
    setLogoEnabled(false);
    setLogoLabel("");
    setTestingEnabled(false);
    setLogoRate("");
    setDiscount("");
    setCashAmount("");
    setUpiAmount("");
    setNarration("");
    setCustomInWords(null);
  };

  const populateFormFromBill = (row: CashBillRecord) => {
    setEditingBillId(row.id);
    setSelectedRowId(row.id);
    setBillMonthKey(row.billMonthKey || getMonthYearKey(row.billDate));
    setBillNo(row.billNo);
    setBillDate(row.billDate);
    setCustomerId(row.customerId);
    setCustomerName(row.customerName);
    setCell(row.cell);
    setSeal(row.seal);
    setPaymentType(row.paymentType === "Credit" ? "Credit" : "Cash");
    setDelivered(Boolean(row.delivered) || row.paymentType === "Delivery");
    setNoOfItems(row.noOfItems ? String(row.noOfItems) : "");
    setTotalWeight(row.totalWeight ? String(row.totalWeight) : "");
    setCardOrPaper(row.cardOrPaper);
    setNoOfLogos(row.noOfLogos ? String(row.noOfLogos) : "");
    setCardPaperType(row.cardPaperType);
    setPcsRate(row.pcsRate ? String(row.pcsRate) : "");
    setCardPaperRate(row.cardPaperRate ? String(row.cardPaperRate) : "");
    setBoxNo(row.boxNo);
    setLogoEnabled(row.logoEnabled);
    setLogoLabel(row.logoLabel ?? "");
    setTestingEnabled(Boolean(row.testingEnabled));
    setLogoRate(row.logoRate ? String(row.logoRate) : "");
    setDiscount(row.discount ? String(row.discount) : "");
    setCashAmount(row.cashAmount ? String(row.cashAmount) : "");
    setUpiAmount(row.upiAmount ? String(row.upiAmount) : "");
    setNarration(row.narration);
    setCustomInWords(row.inWords || null);
  };

  const handleOpenBillFromList = (row: CashBillRecord) => {
    populateFormFromBill(row);
    setIsRestrictedCardEdit(true);
    toast.info(
      `Opened ${row.billNo}. Only Cash/Credit/Delivery & Amount details can be edited.`
    );
    requestAnimationFrame(() => firstRestrictedEditRef.current?.focus());
  };

  const handleStartEdit = (row: CashBillRecord) => {
    if (!isSuperAdmin) {
      toast.error("Only Super Admin can edit Cash Bills.");
      return;
    }
    populateFormFromBill(row);
    setIsRestrictedCardEdit(false);
    toast.info(`Editing ${row.billNo}.`);
    firstFieldRef.current?.focus();
  };

  const handleCancelEdit = () => {
    resetForm(billSequence, billMonthKey);
    setSelectedRowId(null);
    toast.info("Edit cancelled.");
    firstFieldRef.current?.focus();
  };

  const handleSaveBill = async (shouldPrint: boolean) => {
    if (isSubmittingRef.current) return;
    if (editingBillId && !isRestrictedCardEdit && !isSuperAdmin) {
      toast.error("Only Super Admin can edit all Cash Bill fields.");
      return;
    }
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
    if (paymentType !== "Cash" && paymentType !== "Credit") {
      toast.error("Please select Payment Type (Cash or Credit).");
      return;
    }

    const activeMonthKey = getMonthYearKey(billDate);
    const activeSeq = editingBillId
      ? todayBills.find((b) => b.id === editingBillId)?.billSequence ??
        billSequence
      : billSequence;

    const payloadBase = {
      billMonthKey: activeMonthKey,
      billSequence: activeSeq,
      billNo: editingBillId
        ? billNo.trim()
        : formatBillNo(activeMonthKey, activeSeq),
      billDate,
      customerId,
      customerName: customerName.trim(),
      cell: cell.trim(),
      seal: seal.trim(),
      paymentType,
      delivered,
      noOfItems: Number(noOfItems || 0),
      totalWeight: Number(totalWeight || 0),
      cardOrPaper: cardOrPaper.trim(),
      noOfLogos: Number(noOfLogos || 0),
      cardPaperType,
      pcsRate: Number(pcsRate || 0),
      cardPaperRate: Number(cardPaperRate || 0),
      boxNo: boxNo.trim(),
      logoEnabled,
      logoLabel: logoLabel.trim(),
      testingEnabled,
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
        const existing = todayBills.find((b) => b.id === editingBillId);

        if (isRestrictedCardEdit && existing) {
          const limitedPatch = {
            paymentType: payloadBase.paymentType,
            delivered: payloadBase.delivered,
            discount: payloadBase.discount,
            finalAmount: roundTwo(
              Math.max(0, existing.grossAmount - payloadBase.discount)
            ),
            cashAmount: payloadBase.cashAmount,
            upiAmount: payloadBase.upiAmount,
            inWords: amountToIndianWords(
              roundTwo(Math.max(0, existing.grossAmount - payloadBase.discount))
            ),
          };
          await serverUpdateDoc(
            doc(db, "cashBills", editingBillId),
            limitedPatch,
            "cashBills:updateLimited"
          );

          const updatedRecord: CashBillRecord = {
            ...existing,
            ...limitedPatch,
          };

          const matchesRange =
            (!searchFromDate || updatedRecord.billDate >= searchFromDate) &&
            (!searchToDate || updatedRecord.billDate <= searchToDate);
          setTodayBills((prev) =>
            updatedRecord.billDate === currentToday || matchesRange
              ? prev.map((b) => (b.id === editingBillId ? updatedRecord : b))
              : prev.filter((b) => b.id !== editingBillId)
          );

          resetForm(billSequence, getMonthYearKey(currentToday));
          setSelectedRowId(null);
          toast.success(`Cash Bill ${updatedRecord.billNo} updated.`);

          if (shouldPrint) {
            void initiateThermalPrint(updatedRecord);
          }
          pendingFocusFirstRef.current = true;
        } else {
          await serverUpdateDoc(
            doc(db, "cashBills", editingBillId),
            payloadBase,
            "cashBills:update"
          );

          const updatedRecord: CashBillRecord = {
            id: editingBillId,
            ...payloadBase,
            createdAtMs: existing?.createdAtMs ?? Date.now(),
          };

          const matchesRange =
            (!searchFromDate || payloadBase.billDate >= searchFromDate) &&
            (!searchToDate || payloadBase.billDate <= searchToDate);
          setTodayBills((prev) =>
            payloadBase.billDate === currentToday || matchesRange
              ? prev.map((b) => (b.id === editingBillId ? updatedRecord : b))
              : prev.filter((b) => b.id !== editingBillId)
          );

          resetForm(billSequence, getMonthYearKey(currentToday));
          setSelectedRowId(null);
          toast.success(`Cash Bill ${updatedRecord.billNo} updated.`);

          if (shouldPrint) {
            void initiateThermalPrint(updatedRecord);
          }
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

        const matchesRange =
          (!searchFromDate || payloadBase.billDate >= searchFromDate) &&
          (!searchToDate || payloadBase.billDate <= searchToDate);
        if (payloadBase.billDate === currentToday || matchesRange) {
          setTodayBills((prev) => [newRecord, ...prev]);
        }

        const todayMonthKey = getMonthYearKey(currentToday);
        if (activeMonthKey === todayMonthKey) {
          resetForm(billSequence + 1, todayMonthKey);
        } else {
          // Reset back to today's month counter if saving a backdated month bill
          const todayMonthSnap = await serverGetDocs(
            query(
              collection(db, "cashBills"),
              where("billMonthKey", "==", todayMonthKey)
            ),
            "cashBills:todayMonthSeq"
          );
          let maxTodaySeq = 0;
          for (const snapDoc of todayMonthSnap.docs) {
            const seqRaw = snapDoc.data().billSequence;
            if (typeof seqRaw === "number" && Number.isFinite(seqRaw) && seqRaw > maxTodaySeq) {
              maxTodaySeq = seqRaw;
            }
          }
          resetForm(maxTodaySeq + 1, todayMonthKey);
        }

        toast.success(
          connectedPrinter
            ? `Cash Bill ${newRecord.billNo} saved. Printing Customer & Office slips...`
            : `Cash Bill ${newRecord.billNo} saved. Opening thermal print (Customer & Office slips)...`
        );
        void initiateThermalPrint(newRecord);
        pendingFocusFirstRef.current = true;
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
    if (!deleteTarget || !isSuperAdmin) {
      setDeleteTarget(null);
      return;
    }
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

  const handleSearchBills = async () => {
    if (searchFromDate && searchToDate && searchFromDate > searchToDate) {
      toast.error("From date cannot be later than To date.");
      return;
    }
    setIsSearchingList(true);
    try {
      const colRef = collection(db, "cashBills");
      const q =
        searchFromDate && searchToDate
          ? query(
              colRef,
              where("billDate", ">=", searchFromDate),
              where("billDate", "<=", searchToDate),
              orderBy("billDate", "desc")
            )
          : searchFromDate
            ? query(
                colRef,
                where("billDate", ">=", searchFromDate),
                orderBy("billDate", "desc")
              )
            : searchToDate
              ? query(
                  colRef,
                  where("billDate", "<=", searchToDate),
                  orderBy("billDate", "desc")
                )
              : query(colRef, orderBy("billDate", "desc"));

      const snap = await serverGetDocs(q, "cashBills:searchRange");
      const list = snap.docs
        .map(mapDocToCashBill)
        .sort((a, b) => {
          if (a.billDate !== b.billDate) {
            return b.billDate.localeCompare(a.billDate);
          }
          return b.createdAtMs - a.createdAtMs;
        });
      setTodayBills(list);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to search Cash Bills."
      );
    } finally {
      setIsSearchingList(false);
    }
  };

  const displayedBills = useMemo(() => {
    return todayBills.filter((row) => {
      if (searchCustomerId && row.customerId !== searchCustomerId) return false;
      if (statusFilter === "CREDIT" && row.paymentType !== "Credit") return false;
      if (
        statusFilter === "CASH" &&
        !(
          row.cashAmount > 0 ||
          (row.paymentType === "Cash" && row.upiAmount <= 0)
        )
      ) {
        return false;
      }
      if (statusFilter === "UPI" && row.upiAmount <= 0) return false;
      if (statusFilter === "PENDING" && row.delivered) return false;
      if (statusFilter === "DELIVERY" && !row.delivered) return false;
      return true;
    });
  }, [searchCustomerId, statusFilter, todayBills]);

  const listSummary = useMemo(() => {
    let totalPcs = 0;
    let totalFinal = 0;
    for (const row of displayedBills) {
      totalPcs += row.noOfItems;
      totalFinal += row.finalAmount;
    }
    return {
      totalPcs,
      totalFinal: roundTwo(totalFinal),
    };
  }, [displayedBills]);

  const discountPercentDisplay = useMemo(() => {
    if (amounts.grossAmount <= 0 || amounts.cleanDiscount <= 0) return "";
    return `${roundTwo((amounts.cleanDiscount / amounts.grossAmount) * 100).toFixed(
      1
    )}%`;
  }, [amounts.cleanDiscount, amounts.grossAmount]);

  return (
    <>
      <div className="flex flex-1 flex-col bg-[#f4f4f6] print:hidden lg:h-[calc(100vh-48px)] lg:overflow-hidden">
        {/* Top ERP Window Title Bar */}
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
              CASH BILL
            </span>
            <button
              type="button"
              onClick={openPrinterModal}
              className={`hidden cursor-pointer items-center gap-1.5 rounded border px-2 py-0.5 text-[10.5px] font-medium transition-colors sm:inline-flex ${
                connectedPrinter
                  ? "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                  : "border-white/30 bg-black/15 text-white hover:bg-black/25"
              }`}
            >
              <PrintIcon className="h-3 w-3" />
              <span>
                {connectedPrinter
                  ? `Thermal: ${connectedPrinter.name}`
                  : rememberedPrinter
                    ? `Saved: ${rememberedPrinter.name}`
                    : "Connect Printer"}
              </span>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => {
                resetForm(billSequence, getMonthYearKey(todayIso || getTodayIso()));
                setSelectedRowId(null);
                toast.info("New Cash Bill ready.");
                firstFieldRef.current?.focus();
              }}
              className={`inline-flex h-6.5 cursor-pointer items-center rounded border px-3 text-[11.5px] font-medium transition-colors ${
                !editingBillId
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
                  onClick={() => {
                    const target =
                      todayBills.find((b) => b.id === selectedRowId) ??
                      displayedBills[0];
                    if (!target) {
                      toast.info("No cash bill selected to modify.");
                      return;
                    }
                    handleStartEdit(target);
                  }}
                  className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25"
                >
                  Modify
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => {
                    const target = todayBills.find(
                      (b) => b.id === (editingBillId ?? selectedRowId)
                    );
                    if (!target) {
                      toast.info("Select a bill row on the right to delete.");
                      return;
                    }
                    setDeleteTarget(target);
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

        {/* Split-Screen Single-Viewport Workspace */}
        <div className="grid flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-12 lg:overflow-hidden">
          {/* Left Panel: Date/Time + Cash Bill Form Card */}
          <div className="flex flex-col border-b border-[#cbd5e1] bg-[#f4f4f6] p-2 sm:p-2.5 lg:col-span-7 lg:overflow-hidden lg:border-b-0 lg:border-r">
            <div className="grid flex-1 grid-cols-1 gap-2 sm:grid-cols-12">
              {/* Far-left Date / Time & Edit indicator */}
              <div className="flex flex-row justify-between gap-2 pt-1 text-[11px] text-[#991b1b] sm:col-span-3 sm:flex-col sm:justify-start">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span className="w-9 font-medium">Date</span>
                    <span>:</span>
                    <span className="font-medium">
                      {formatDateReadable(billDate || todayIso)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-9 font-medium">Time</span>
                    <span>:</span>
                    <span className="font-medium">{liveTime || "—"}</span>
                  </div>
                </div>

                {editingBillId && (
                  <div className="space-y-1 pt-1">
                    <span className="inline-flex rounded border border-[#bfdbfe] bg-[#eff6ff] px-2 py-0.5 text-[10.5px] font-medium text-[#1d4ed8]">
                      {isRestrictedCardEdit
                        ? `Card Edit: ${billNo}`
                        : `Editing ${billNo}`}
                    </span>
                    {isRestrictedCardEdit && (
                      <p className="text-[10px] leading-snug text-[#52525b]">
                        Only Cash / Credit / Delivery &amp; Amount below are editable.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Framed Cash Bill Entry Card */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSaveBill(false);
                }}
                onKeyDown={handleFormKeyDown}
                className="flex flex-col justify-between overflow-hidden rounded border border-[#64748b] bg-white shadow-sm sm:col-span-9"
              >
                <div>
                  {/* Gray Header Strip: Bill No. & Date */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#94a3b8] bg-[#c7c9ce]/75 px-3 py-1">
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="cb-bill-no"
                        className="text-[11.5px] font-medium text-[#171717]"
                      >
                        Bill No.
                      </label>
                      <input
                        ref={firstFieldRef}
                        id="cb-bill-no"
                        type="text"
                        value={billNo}
                        readOnly
                        aria-readonly="true"
                        placeholder="MMYYYY1"
                        className="h-6.5 w-28 cursor-not-allowed rounded-sm border border-[#94a3b8] bg-white px-2 text-center text-[12.5px] font-medium text-[#171717] focus:outline-none"
                      />
                    </div>

                    <div className="flex items-center gap-1.5">
                      <label
                        htmlFor="cb-date"
                        className="text-[11.5px] font-medium text-[#171717]"
                      >
                        Date :
                      </label>
                      <div className="w-36">
                        <CustomDatePicker
                          id="cb-date"
                          ariaLabel="Cash Bill Date"
                          value={billDate}
                          onChange={(d) => void handleBillDateChange(d)}
                          placeholder="Select date"
                          compact
                          disabled={isSaving || isRestrictedCardEdit}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Customer Name, Cell & SEAL */}
                  <div className="grid grid-cols-1 gap-x-2 gap-y-1 px-3 py-1.5 sm:grid-cols-12">
                    <div className="flex items-center gap-2 sm:col-span-8">
                      <label
                        htmlFor="cb-customer"
                        className="w-24 shrink-0 text-[11.5px] font-medium text-[#1e3a8a]"
                      >
                        Customer Name <span className="text-[#dc2626]">*</span>
                      </label>
                      <div className="min-w-0 flex-1">
                        <SearchableSelect
                          id="cb-customer"
                          ariaLabel="Customer Name"
                          value={customerId}
                          onChange={handleCustomerSelect}
                          options={customerOptions}
                          placeholder={
                            isLoading ? "Loading..." : "Select Customer"
                          }
                          searchPlaceholder="Search customer..."
                          emptyMessage="No customers found"
                          allowClear
                          compact
                          disabled={isSaving || isRestrictedCardEdit}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setNewPartyOpen(true)}
                        disabled={isSaving || isRestrictedCardEdit}
                        className="inline-flex h-7 shrink-0 cursor-pointer items-center rounded border border-[#bbf7d0] bg-[#ecfdf5] px-1.5 text-[10.5px] font-medium text-[#047857] hover:bg-[#d1fae5] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        +New
                      </button>
                    </div>

                    <div className="flex flex-col items-center justify-end sm:col-span-4">
                      <label
                        htmlFor="cb-seal"
                        className="text-[11px] font-medium text-[#1e3a8a]"
                      >
                        SEAL
                      </label>
                    </div>

                    <div className="flex items-center gap-2 sm:col-span-8">
                      <label
                        htmlFor="cb-cell"
                        className="w-24 shrink-0 text-right text-[11.5px] font-medium text-[#1e3a8a]"
                      >
                        Cell:
                      </label>
                      <input
                        id="cb-cell"
                        type="text"
                        value={cell}
                        onChange={(e) => setCell(e.target.value)}
                        placeholder="Mobile number"
                        disabled={isSaving || isRestrictedCardEdit}
                        className="h-6.5 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                      />
                    </div>

                    <div className="sm:col-span-4">
                      <input
                        id="cb-seal"
                        type="text"
                        value={seal}
                        onChange={(e) => setSeal(e.target.value)}
                        placeholder="SEAL"
                        disabled={isSaving || isRestrictedCardEdit}
                        className="h-6.5 w-full rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                      />
                    </div>
                  </div>

                  {/* Pink Payment & Delivery Strip: 1 Cash | 2 Credit (No Default) | 3 Delivery Checkbox */}
                  <div className="flex flex-wrap items-center justify-around gap-3 border-y border-[#e7c7c7] bg-[#fceeee] px-3 py-1.5 text-[12px] font-medium text-[#991b1b]">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        ref={firstRestrictedEditRef}
                        type="radio"
                        name="paymentType"
                        value="Cash"
                        checked={paymentType === "Cash"}
                        onChange={() => setPaymentType("Cash")}
                        disabled={isSaving}
                        className="h-3.5 w-3.5 accent-[#991b1b]"
                      />
                      <span>1 Cash</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        name="paymentType"
                        value="Credit"
                        checked={paymentType === "Credit"}
                        onChange={() => setPaymentType("Credit")}
                        disabled={isSaving}
                        className="h-3.5 w-3.5 accent-[#991b1b]"
                      />
                      <span>2 Credit</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={delivered}
                        onChange={(e) => setDelivered(e.target.checked)}
                        disabled={isSaving}
                        className="h-3.5 w-3.5 accent-[#991b1b]"
                      />
                      <span>3 Delivery</span>
                    </label>
                  </div>

                  {/* Item Details & Rates Block */}
                  <div className="space-y-1.5 border-b border-[#e2e8f0] px-3 py-1.5">
                    <div className="grid grid-cols-1 gap-x-2 gap-y-1 sm:grid-cols-12">
                      <div className="flex items-center gap-1.5 sm:col-span-5">
                        <label
                          htmlFor="cb-items"
                          className="w-20 shrink-0 text-[11px] font-medium text-[#1e3a8a]"
                        >
                          No of Items
                        </label>
                        <NumberInput
                          id="cb-items"
                          allowDecimal={false}
                          value={noOfItems}
                          onValueChange={setNoOfItems}
                          placeholder="Items"
                          disabled={isSaving || isRestrictedCardEdit}
                          className="h-6 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-right text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                        />
                      </div>

                      <div className="flex items-center gap-1.5 sm:col-span-4">
                        <label
                          htmlFor="cb-card-paper"
                          className="shrink-0 text-[11px] font-medium text-[#1e3a8a]"
                        >
                          Card/Paper
                        </label>
                        <input
                          id="cb-card-paper"
                          type="text"
                          value={cardOrPaper}
                          onChange={(e) => setCardOrPaper(e.target.value)}
                          placeholder="0"
                          disabled={isSaving || isRestrictedCardEdit}
                          className="h-6 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-right text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                        />
                      </div>

                      <div className="flex items-center gap-1.5 sm:col-span-3">
                        <label
                          htmlFor="cb-logos-item"
                          className="shrink-0 text-[11px] font-medium text-[#1e3a8a]"
                        >
                          No of Logos
                        </label>
                        <NumberInput
                          id="cb-logos-item"
                          allowDecimal={false}
                          value={noOfLogos}
                          onValueChange={setNoOfLogos}
                          placeholder="0"
                          disabled={isSaving || isRestrictedCardEdit}
                          className="h-6 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-right text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                        />
                      </div>

                      <div className="flex items-center gap-1.5 sm:col-span-5">
                        <label
                          htmlFor="cb-weight"
                          className="w-20 shrink-0 text-[11px] font-medium text-[#1e3a8a]"
                        >
                          Total Weight
                        </label>
                        <NumberInput
                          id="cb-weight"
                          maxDecimals={3}
                          value={totalWeight}
                          onValueChange={setTotalWeight}
                          placeholder="Weight"
                          disabled={isSaving || isRestrictedCardEdit}
                          className="h-6 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-right text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11.5px] font-medium text-[#171717] sm:col-span-7">
                        <label
                          className={`flex items-center gap-1 ${
                            isRestrictedCardEdit ? "cursor-not-allowed opacity-70" : "cursor-pointer"
                          }`}
                        >
                          <input
                            type="radio"
                            name="cardPaperType"
                            value="Card"
                            checked={cardPaperType === "Card"}
                            onChange={() => setCardPaperType("Card")}
                            disabled={isSaving || isRestrictedCardEdit}
                            className="h-3.5 w-3.5 accent-[#18a957]"
                          />
                          <span>Card</span>
                        </label>
                        <label
                          className={`flex items-center gap-1 ${
                            isRestrictedCardEdit ? "cursor-not-allowed opacity-70" : "cursor-pointer"
                          }`}
                        >
                          <input
                            type="radio"
                            name="cardPaperType"
                            value="Paper"
                            checked={cardPaperType === "Paper"}
                            onChange={() => setCardPaperType("Paper")}
                            disabled={isSaving || isRestrictedCardEdit}
                            className="h-3.5 w-3.5 accent-[#18a957]"
                          />
                          <span>Paper</span>
                        </label>
                        <div className="flex items-center gap-1.5">
                          <label
                            className={`flex items-center gap-1 text-[#1e3a8a] ${
                              isRestrictedCardEdit ? "cursor-not-allowed opacity-70" : "cursor-pointer"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={logoEnabled}
                              onChange={(e) => setLogoEnabled(e.target.checked)}
                              disabled={isSaving || isRestrictedCardEdit}
                              className="h-3.5 w-3.5 accent-[#18a957]"
                            />
                            <span>Logo</span>
                          </label>
                          <input
                            id="cb-logo-label"
                            type="text"
                            value={logoLabel}
                            onChange={(e) => setLogoLabel(e.target.value)}
                            placeholder="Logo label"
                            aria-label="Logo Label"
                            disabled={isSaving || isRestrictedCardEdit}
                            className="h-6 w-24 rounded-sm border border-[#94a3b8] bg-white px-1.5 text-[11px] font-normal text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                          />
                        </div>
                        <label
                          className={`flex items-center gap-1 text-[#1e3a8a] ${
                            isRestrictedCardEdit ? "cursor-not-allowed opacity-70" : "cursor-pointer"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={testingEnabled}
                            onChange={(e) => setTestingEnabled(e.target.checked)}
                            disabled={isSaving || isRestrictedCardEdit}
                            className="h-3.5 w-3.5 accent-[#18a957]"
                          />
                          <span>Testing</span>
                        </label>
                      </div>
                    </div>

                    {/* 4-Column Rates Bar */}
                    <div className="grid grid-cols-4 gap-1.5">
                      <div className="flex flex-col">
                        <label
                          htmlFor="cb-box-no"
                          className="text-center text-[10.5px] font-medium text-[#1e3a8a]"
                        >
                          Box No
                        </label>
                        <input
                          id="cb-box-no"
                          type="text"
                          value={boxNo}
                          onChange={(e) => setBoxNo(e.target.value)}
                          placeholder="Box"
                          disabled={isSaving || isRestrictedCardEdit}
                          className="h-6 rounded-sm border border-[#94a3b8] bg-white px-2 text-[11.5px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                        />
                      </div>
                      <div className="flex flex-col">
                        <label
                          htmlFor="cb-pcs-rate"
                          className="text-center text-[10.5px] font-medium text-[#1e3a8a]"
                        >
                          Pcs Rate
                        </label>
                        <NumberInput
                          id="cb-pcs-rate"
                          maxDecimals={2}
                          value={pcsRate}
                          onValueChange={setPcsRate}
                          placeholder="0.00"
                          disabled={isSaving || isRestrictedCardEdit}
                          className="h-6 rounded-sm border border-[#94a3b8] bg-white px-2 text-right text-[11.5px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                        />
                      </div>
                      <div className="flex flex-col">
                        <label
                          htmlFor="cb-cp-rate"
                          className="text-center text-[10.5px] font-medium text-[#1e3a8a]"
                        >
                          Card/Paper Rate
                        </label>
                        <NumberInput
                          id="cb-cp-rate"
                          maxDecimals={2}
                          value={cardPaperRate}
                          onValueChange={setCardPaperRate}
                          placeholder="0.00"
                          disabled={isSaving || isRestrictedCardEdit}
                          className="h-6 rounded-sm border border-[#94a3b8] bg-white px-2 text-right text-[11.5px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                        />
                      </div>
                      <div className="flex flex-col">
                        <label
                          htmlFor="cb-logo-rate"
                          className="text-center text-[10.5px] font-medium text-[#1e3a8a]"
                        >
                          Logo Rate
                        </label>
                        <NumberInput
                          id="cb-logo-rate"
                          maxDecimals={2}
                          value={logoRate}
                          onValueChange={setLogoRate}
                          placeholder="0.00"
                          disabled={isSaving || isRestrictedCardEdit || !logoEnabled}
                          className="h-6 rounded-sm border border-[#94a3b8] bg-white px-2 text-right text-[11.5px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Color-Coded Amount Stack */}
                  <div className="mx-auto max-w-[420px] space-y-1 px-3 py-1.5 text-[11.5px]">
                    <div className="flex items-center gap-2">
                      <span className="w-40 shrink-0 text-right font-medium text-[#1e3a8a]">
                        Total Hallmark Amount :
                      </span>
                      <div className="flex h-6 flex-1 items-center justify-end rounded-sm border border-[#94a3b8] bg-[#e5e7eb] px-2 font-medium tabular-nums text-[#171717]">
                        {amounts.totalHallmarkAmount.toFixed(2)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="w-40 shrink-0 text-right font-medium text-[#1e3a8a]">
                        Total Photo Amount :
                      </span>
                      <div className="flex h-6 flex-1 items-center justify-end rounded-sm border border-[#94a3b8] bg-[#e5e7eb] px-2 font-medium tabular-nums text-[#171717]">
                        {amounts.totalPhotoAmount.toFixed(2)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="w-40 shrink-0 text-right font-medium text-[#1e3a8a]">
                        Total Logo Amount :
                      </span>
                      <div className="flex h-6 flex-1 items-center justify-end rounded-sm border border-[#94a3b8] bg-[#e5e7eb] px-2 font-medium tabular-nums text-[#171717]">
                        {amounts.totalLogoAmount.toFixed(2)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="w-40 shrink-0 text-right font-medium text-[#1e3a8a]">
                        Gross Amount :
                      </span>
                      <div className="flex h-6 flex-1 items-center justify-end rounded-sm border border-[#94a3b8] bg-[#e5e7eb] px-2 font-medium tabular-nums text-[#171717]">
                        {amounts.grossAmount.toFixed(2)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="cb-discount"
                        className="w-40 shrink-0 text-right font-medium text-[#1e3a8a]"
                      >
                        Discount :
                      </label>
                      <div className="flex flex-1 items-center gap-1">
                        <div className="flex h-6 w-14 items-center justify-center rounded-sm border border-[#94a3b8] bg-white px-1 text-[11px] text-[#52525b]">
                          {discountPercentDisplay || "—"}
                        </div>
                        <NumberInput
                          id="cb-discount"
                          maxDecimals={2}
                          value={discount}
                          onValueChange={(val) => {
                            setDiscount(val);
                            setCustomInWords(null);
                          }}
                          placeholder="0.00"
                          disabled={isSaving}
                          className="h-6 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-right text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="w-40 shrink-0 text-right font-medium text-[#1e3a8a]">
                        Final Amount :
                      </span>
                      <div className="flex h-6 flex-1 items-center justify-end rounded-sm border border-[#ca8a04]/50 bg-[#fef9c3] px-2 text-[12.5px] font-medium tabular-nums text-[#171717]">
                        {amounts.finalAmount.toFixed(2)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="cb-cash-paid"
                        className="w-40 shrink-0 text-right font-medium text-[#1e3a8a]"
                      >
                        4 Cash :
                      </label>
                      <NumberInput
                        id="cb-cash-paid"
                        maxDecimals={2}
                        value={cashAmount}
                        onValueChange={setCashAmount}
                        placeholder="0.00"
                        disabled={isSaving}
                        className="h-6 flex-1 rounded-sm border border-[#fb923c]/60 bg-[#fed7aa]/55 px-2 text-right text-[12px] font-medium text-[#171717] placeholder:font-normal placeholder:text-[#78716c] focus:border-[#18a957] focus:bg-white focus:outline-none"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="cb-upi-paid"
                        className="w-40 shrink-0 text-right font-medium text-[#1e3a8a]"
                      >
                        5 UPI :
                      </label>
                      <NumberInput
                        id="cb-upi-paid"
                        maxDecimals={2}
                        value={upiAmount}
                        onValueChange={setUpiAmount}
                        placeholder="0.00"
                        disabled={isSaving}
                        className="h-6 flex-1 rounded-sm border border-[#4ade80]/60 bg-[#bbf7d0]/60 px-2 text-right text-[12px] font-medium text-[#171717] placeholder:font-normal placeholder:text-[#6b7280] focus:border-[#18a957] focus:bg-white focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Narration & In Words */}
                  <div className="space-y-1 border-t border-[#e2e8f0] px-3 py-1">
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="cb-narration"
                        className="w-16 shrink-0 text-[11px] font-medium text-[#1e3a8a]"
                      >
                        Narration
                      </label>
                      <input
                        id="cb-narration"
                        type="text"
                        value={narration}
                        onChange={(e) => setNarration(e.target.value)}
                        placeholder="Remarks..."
                        disabled={isSaving || isRestrictedCardEdit}
                        className="h-6 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-[11.5px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="cb-inwords"
                        className="w-16 shrink-0 text-[11px] font-medium text-[#1e3a8a]"
                      >
                        In Words :
                      </label>
                      <input
                        id="cb-inwords"
                        type="text"
                        value={effectiveInWords}
                        onChange={(e) => setCustomInWords(e.target.value)}
                        disabled={isSaving || isRestrictedCardEdit}
                        className="h-6 min-w-0 flex-1 rounded-sm border border-[#e2e8f0] bg-[#fafafa] px-2 text-[11px] text-[#1e3a8a] focus:border-[#18a957] focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                      />
                    </div>
                  </div>
                </div>

                {/* Bottom Action Strip: Cust Copy / Office Copy | Save / Save Print / Reprint / Cancel */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#94a3b8] bg-[#c7c9ce]/75 px-3 py-1.5">
                  <div className="flex flex-col gap-0.5 text-[11px] font-medium text-[#991b1b]">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={custCopyEnabled}
                        onChange={(e) => setCustCopyEnabled(e.target.checked)}
                        className="h-3 w-3 accent-[#991b1b]"
                      />
                      <span>Cust Copy</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={officeCopyEnabled}
                        onChange={(e) => setOfficeCopyEnabled(e.target.checked)}
                        className="h-3 w-3 accent-[#991b1b]"
                      />
                      <span>Office Copy</span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="submit"
                      disabled={isSaving}
                      className="inline-flex h-7.5 cursor-pointer items-center justify-center rounded border border-[#14904a] bg-[#18a957] px-4 text-[12px] font-medium text-white shadow-2xs transition-colors hover:bg-[#14904a] disabled:opacity-60"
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
                      className="inline-flex h-7.5 cursor-pointer items-center justify-center rounded border border-[#64748b] bg-[#f8fafc] px-3.5 text-[12px] font-medium text-[#171717] shadow-2xs transition-colors hover:bg-white disabled:opacity-60"
                    >
                      Save Print
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => {
                        const target =
                          todayBills.find(
                            (b) => b.id === (editingBillId ?? selectedRowId)
                          ) ?? displayedBills[0];
                        if (!target) {
                          toast.info("Select a Cash Bill row on the right to reprint.");
                          return;
                        }
                        void initiateThermalPrint(target);
                      }}
                      className="inline-flex h-7.5 cursor-pointer items-center justify-center rounded border border-[#64748b] bg-[#e9eaed] px-3 text-[12px] font-normal text-[#171717] transition-colors hover:bg-white disabled:opacity-60"
                    >
                      Reprint
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={handleCancelEdit}
                      className="inline-flex h-7.5 cursor-pointer items-center justify-center rounded border border-[#64748b] bg-[#e9eaed] px-3 text-[12px] font-normal text-[#171717] transition-colors hover:bg-white disabled:opacity-60"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>

          {/* Right Panel: Filter Strip + Cash Bills Register Grid + Bottom Totals */}
          <div className="flex min-h-[280px] flex-col bg-white lg:col-span-5 lg:overflow-hidden">
            {/* Filter Toolbar */}
            <div className="space-y-1.5 border-b border-[#cbd5e1] bg-[#f8f9fa] px-2.5 py-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center gap-1">
                  <span className="w-8 text-[11px] font-medium text-[#171717]">
                    Date :
                  </span>
                  <div className="w-[120px]">
                    <CustomDatePicker
                      id="cb-search-from"
                      ariaLabel="Search From Date"
                      value={searchFromDate}
                      onChange={setSearchFromDate}
                      placeholder="From"
                      compact
                    />
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-medium text-[#171717]">
                    Status
                  </span>
                  <div className="w-28">
                    <SearchableSelect
                      id="cb-status-filter"
                      ariaLabel="Status Filter"
                      value={statusFilter}
                      onChange={(v) =>
                        setStatusFilter(
                          v === "CREDIT" ||
                            v === "CASH" ||
                            v === "UPI" ||
                            v === "PENDING" ||
                            v === "DELIVERY"
                            ? v
                            : "ALL"
                        )
                      }
                      options={[
                        { value: "ALL", label: "All" },
                        { value: "CREDIT", label: "Credit" },
                        { value: "CASH", label: "Cash" },
                        { value: "UPI", label: "UPI" },
                        { value: "PENDING", label: "Pending" },
                        { value: "DELIVERY", label: "Delivery" },
                      ]}
                      compact
                      advanceOnEnterSelect={false}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isSearchingList}
                  onClick={() => void handleSearchBills()}
                  className="inline-flex h-7 cursor-pointer items-center justify-center rounded border border-[#94a3b8] bg-[#e9eaed] px-3 text-[11.5px] font-medium text-[#171717] hover:bg-white disabled:opacity-60"
                >
                  {isSearchingList ? "..." : "Search"}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center gap-1">
                  <span className="w-8 text-[11px] font-medium text-[#171717]">
                    To :
                  </span>
                  <div className="w-[120px]">
                    <CustomDatePicker
                      id="cb-search-to"
                      ariaLabel="Search To Date"
                      value={searchToDate}
                      onChange={setSearchToDate}
                      placeholder="To"
                      compact
                    />
                  </div>
                </div>

                <div className="flex min-w-0 flex-1 items-center gap-1">
                  <span className="text-[11px] font-medium text-[#171717]">
                    Name
                  </span>
                  <div className="min-w-[130px] flex-1">
                    <SearchableSelect
                      id="cb-search-cust"
                      ariaLabel="Filter by Customer"
                      value={searchCustomerId}
                      onChange={setSearchCustomerId}
                      options={customerOptions}
                      placeholder="All Customers"
                      searchPlaceholder="Search customer..."
                      allowClear
                      compact
                      advanceOnEnterSelect={false}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Sky-Blue Table Header + Slate-Gray Canvas */}
            <div className="flex-1 overflow-auto bg-[#949aa4]/45">
              <table className="w-full min-w-[560px] border-collapse text-left">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-[#6ba1c7] bg-gradient-to-b from-[#9bd0ef] to-[#7cbbe3] text-[11.5px] font-medium text-[#142d4c]">
                    <th className="w-10 border-r border-[#6ba1c7]/70 px-2 py-1.5">
                      SNo
                    </th>
                    <th className="border-r border-[#6ba1c7]/70 px-2 py-1.5">
                      Entry
                    </th>
                    <th className="border-r border-[#6ba1c7]/70 px-2 py-1.5">
                      Date
                    </th>
                    <th className="border-r border-[#6ba1c7]/70 px-2 py-1.5">
                      CustName
                    </th>
                    <th className="border-r border-[#6ba1c7]/70 px-2 py-1.5">
                      BoxNo
                    </th>
                    <th className="border-r border-[#6ba1c7]/70 px-2 py-1.5 text-right">
                      T.Pcs
                    </th>
                    <th className="border-r border-[#6ba1c7]/70 px-2 py-1.5 text-right">
                      Final Amt
                    </th>
                    <th className="w-20 px-2 py-1.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading || isSearchingList ? (
                    Array.from({ length: 4 }).map((_, idx) => (
                      <tr
                        key={`cb-skel-${idx}`}
                        className="border-b border-[#cbd5e1] bg-white"
                      >
                        <td className="border-r border-[#cbd5e1] bg-[#d8eefb]/60 px-2 py-1.5 text-[11px] text-[#64748b]">
                          {idx + 1}
                        </td>
                        {Array.from({ length: 7 }).map((__, colIdx) => (
                          <td
                            key={`cb-skel-${idx}-${colIdx}`}
                            className="border-r border-[#cbd5e1] px-2 py-1.5"
                          >
                            <div className="h-3 w-12 rounded bg-[#e2e8f0]" />
                          </td>
                        ))}
                      </tr>
                    ))
                  ) : displayedBills.length === 0 ? (
                    <tr className="bg-white/90">
                      <td
                        colSpan={8}
                        className="border-b border-[#cbd5e1] px-3 py-5 text-center text-[12px] text-[#64748b]"
                      >
                        No cash bills match this filter.
                      </td>
                    </tr>
                  ) : (
                    displayedBills.map((row, idx) => (
                      <tr
                        key={row.id}
                        onClick={() => handleOpenBillFromList(row)}
                        className={`cursor-pointer border-b border-[#cbd5e1] transition-colors ${
                          editingBillId === row.id || selectedRowId === row.id
                            ? "bg-[#eff6ff]"
                            : "bg-white hover:bg-[#f8fafc]"
                        }`}
                      >
                        <td className="border-r border-[#cbd5e1] bg-[#d8eefb]/65 px-2 py-1 text-[11px] font-medium text-[#334155]">
                          {idx + 1}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] font-medium text-[#171717]">
                          <div>{row.billNo}</div>
                          <div className="text-[10px] font-normal text-[#64748b]">
                            {row.paymentType}
                            {row.delivered ? " · Del" : ""}
                          </div>
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11px] text-[#334155]">
                          {formatDateReadable(row.billDate)}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] font-medium text-[#171717]">
                          <div className="max-w-[130px] truncate">
                            {row.customerName}
                          </div>
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11px] text-[#334155]">
                          {row.boxNo || "—"}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2 py-1 text-right text-[11.5px] tabular-nums text-[#171717]">
                          {row.noOfItems}
                        </td>
                        <td className="border-r border-[#cbd5e1] bg-[#ecfdf5]/65 px-2 py-1 text-right text-[11.5px] font-medium tabular-nums text-[#047857]">
                          {row.finalAmount.toFixed(2)}
                        </td>
                        <td
                          className="px-1.5 py-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => void initiateThermalPrint(row)}
                              title={`Print ${row.billNo} (Customer & Office slips)`}
                              aria-label={`Print ${row.billNo}`}
                              className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-[#bbf7d0] bg-[#ecfdf5] text-[#047857] hover:bg-[#d1fae5]"
                            >
                              <PrintIcon className="h-3 w-3" />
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

            {/* Bottom Cream Totals Footer: Logo Rate / Total Pcs / Final Amt */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#cbd5e1] bg-[#fefce8] px-3 py-1.5">
              <div className="text-[11.5px] font-medium text-[#1e3a8a]">
                Logo Rate ·{" "}
                <span className="font-normal text-[#52525b]">
                  {displayedBills.length}{" "}
                  {displayedBills.length === 1 ? "bill" : "bills"}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex flex-col items-center">
                  <span className="text-[10.5px] font-medium text-[#1e3a8a]">
                    Total Pcs
                  </span>
                  <div className="flex h-6.5 w-20 items-center justify-center rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] font-medium tabular-nums text-[#171717]">
                    {listSummary.totalPcs}
                  </div>
                </div>
                <div className="flex flex-col items-center">
                  <span className="text-[10.5px] font-medium text-[#1e3a8a]">
                    Final Amt
                  </span>
                  <div className="flex h-6.5 w-24 items-center justify-center rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] font-medium tabular-nums text-[#171717]">
                    {listSummary.totalFinal.toFixed(2)}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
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
