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
  serverGetDocs,
  serverUpdateDoc,
} from "@/lib/firestoreServer";
import { focusNextFormControl } from "@/lib/keyboardNav";
import {
  DEFAULT_INFO_SETTINGS,
  fetchBusinessSettings,
  type BusinessInfoSettings,
} from "@/lib/settings";
import {
  buildHuidTokenEscPosPayload,
  openBrowserHuidThermalPrint,
} from "@/lib/thermalPrinter";
import { PrintIcon, SubMenuIcon } from "@/components/Icons";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { NumberInput } from "@/components/NumberInput";
import { usePrinter } from "@/components/PrinterProvider";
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

interface HuidTokenRecord {
  id: string;
  billSequence: number;
  billNo: string;
  tokenDate: string;
  customerId: string;
  customerName: string;
  licenceNo: string;
  noOfItems: number;
  totalWeight: number;
  boxNo: string;
  delivery: boolean;
  createdAtMs: number;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatYearSerialBillNo(year: string, seq: number): string {
  const safeYear = /^\d{4}$/.test(year) ? year : String(new Date().getFullYear());
  return `${safeYear}${Math.max(1, seq)}`;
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

function mapDocToToken(
  docSnap: QueryDocumentSnapshot<DocumentData>
): HuidTokenRecord {
  const d = docSnap.data();
  return {
    id: docSnap.id,
    billSequence: typeof d.billSequence === "number" ? d.billSequence : 0,
    billNo: String(d.billNo ?? ""),
    tokenDate: String(d.tokenDate ?? ""),
    customerId: String(d.customerId ?? ""),
    customerName: String(d.customerName ?? ""),
    licenceNo: String(d.licenceNo ?? ""),
    noOfItems: Number(d.noOfItems ?? 0),
    totalWeight: Number(d.totalWeight ?? 0),
    boxNo: String(d.boxNo ?? ""),
    delivery: Boolean(d.delivery),
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

export function HuidTokenModule() {
  const toast = useToast();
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

  // 1. Bill Details
  const [billSequence, setBillSequence] = useState(1);
  const [billNo, setBillNo] = useState("");
  const [tokenDate, setTokenDate] = useState("");

  // 2. Customer Details
  const [customerId, setCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [licenceNo, setLicenceNo] = useState("");

  // 3. Item Details
  const [noOfItems, setNoOfItems] = useState("");
  const [totalWeight, setTotalWeight] = useState("");
  const [boxNo, setBoxNo] = useState("");

  // 4. Delivery Option
  const [delivery, setDelivery] = useState(false);

  // Today's list
  const [todayTokens, setTodayTokens] = useState<HuidTokenRecord[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<HuidTokenRecord | null>(
    null
  );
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
      serverGetDocs(
        query(
          collection(db, "huidTokens"),
          orderBy("createdAt", "desc"),
          limit(1)
        ),
        "huidTokens:latestSeq"
      ),
      serverGetDocs(
        query(collection(db, "huidTokens"), where("tokenDate", "==", today)),
        "huidTokens:today"
      ),
      fetchBusinessSettings().catch(() => null),
    ])
      .then(async ([customersSnap, latestTokenSnap, todaySnap, settings]) => {
        if (!active) return;

        if (settings?.info) {
          setBusinessInfo(settings.info);
        }

        const currentYear = today.slice(0, 4);
        setTodayIso(today);
        setTokenDate((prev) => prev || today);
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

        let nextSeq = 1;
        if (!latestTokenSnap.empty) {
          const latestData = latestTokenSnap.docs[0].data();
          const latestBillNo = String(latestData.billNo ?? "");
          const latestYear = String(
            latestData.tokenYear ??
              String(latestData.tokenDate ?? "").slice(0, 4)
          );
          const hasYearFormat =
            latestData.tokenYear === currentYear ||
            (latestBillNo.startsWith(currentYear) && latestBillNo.length > 4);

          if (latestYear === currentYear && hasYearFormat) {
            if (
              typeof latestData.billSequence === "number" &&
              Number.isFinite(latestData.billSequence)
            ) {
              nextSeq = latestData.billSequence + 1;
            } else {
              const suffixNum = Number(latestBillNo.slice(4));
              nextSeq =
                Number.isFinite(suffixNum) && suffixNum > 0
                  ? suffixNum + 1
                  : 1;
            }
          }
        }
        if (!active) return;
        setBillSequence(nextSeq);
        setBillNo(formatYearSerialBillNo(currentYear, nextSeq));

        const todays = todaySnap.docs
          .map(mapDocToToken)
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setTodayTokens(todays);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setTodayIso(today);
        setTokenDate((prev) => prev || today);
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load HUID Token data."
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
      setLicenceNo("");
      return;
    }
    const found = customers.find((c) => c.id === selectedId);
    if (found) {
      setCustomerId(found.id);
      setCustomerName(found.name);
      setLicenceNo(found.bisLicensee);
    }
  };

  const resetForm = (nextSeq: number) => {
    const activeDate = todayIso || getTodayIso();
    const year = activeDate.slice(0, 4);
    setEditingId(null);
    setBillSequence(nextSeq);
    setBillNo(formatYearSerialBillNo(year, nextSeq));
    setTokenDate(activeDate);
    setCustomerId("");
    setCustomerName("");
    setLicenceNo("");
    setNoOfItems("");
    setTotalWeight("");
    setBoxNo("");
    setDelivery(false);
  };

  const initiateThermalPrint = async (token: HuidTokenRecord) => {
    if (connectedPrinter || rememberedPrinter) {
      const payload = await buildHuidTokenEscPosPayload(token, businessInfo, 2);
      const printed = await printEscPos(payload);
      if (printed) {
        const label =
          connectedPrinter?.name ?? rememberedPrinter?.name ?? "Thermal Printer";
        toast.success(
          `Printed HUID Token #${token.billNo} (2 copies) on ${label}.`
        );
        return;
      }
    }
    openBrowserHuidThermalPrint(token, businessInfo, 2);
  };

  const handleStartEdit = (row: HuidTokenRecord) => {
    setEditingId(row.id);
    setBillNo(row.billNo);
    setTokenDate(row.tokenDate);
    setCustomerId(row.customerId);
    setCustomerName(row.customerName);
    setLicenceNo(row.licenceNo);
    setNoOfItems(row.noOfItems ? String(row.noOfItems) : "");
    setTotalWeight(row.totalWeight ? String(row.totalWeight) : "");
    setBoxNo(row.boxNo);
    setDelivery(row.delivery);
    toast.info(`Editing Token #${row.billNo}.`);
    firstFieldRef.current?.focus();
  };

  const handleCancelEdit = () => {
    resetForm(billSequence);
    toast.info("Edit cancelled.");
    firstFieldRef.current?.focus();
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingRef.current) return;

    if (!billNo.trim()) {
      toast.error("Bill No. is required.");
      firstFieldRef.current?.focus();
      return;
    }
    if (!tokenDate) {
      toast.error("Please select a Date.");
      return;
    }
    if (!customerName.trim()) {
      toast.error("Please select a Customer Name.");
      return;
    }

    const tokenYear = tokenDate.slice(0, 4) || (todayIso || getTodayIso()).slice(0, 4);
    let activeSeq = billSequence;
    if (editingId) {
      activeSeq =
        todayTokens.find((t) => t.id === editingId)?.billSequence ??
        billSequence;
    } else if (billNo.trim().startsWith(tokenYear) && billNo.trim().length > 4) {
      const parsedSuffix = Number(billNo.trim().slice(4));
      if (Number.isFinite(parsedSuffix) && parsedSuffix > 0) {
        activeSeq = parsedSuffix;
      }
    }

    const payloadBase = {
      tokenYear,
      billSequence: activeSeq,
      billNo: billNo.trim(),
      tokenDate,
      customerId,
      customerName: customerName.trim(),
      licenceNo: licenceNo.trim(),
      noOfItems: Number(noOfItems || 0),
      totalWeight: Number(totalWeight || 0),
      boxNo: boxNo.trim(),
      delivery,
    };

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      const currentToday = todayIso || getTodayIso();

      if (editingId) {
        await serverUpdateDoc(
          doc(db, "huidTokens", editingId),
          payloadBase,
          "huidTokens:update"
        );

        const existing = todayTokens.find((t) => t.id === editingId);
        const updatedRecord: HuidTokenRecord = {
          id: editingId,
          ...payloadBase,
          createdAtMs: existing?.createdAtMs ?? Date.now(),
        };

        setTodayTokens((prev) =>
          payloadBase.tokenDate === currentToday
            ? prev.map((t) => (t.id === editingId ? updatedRecord : t))
            : prev.filter((t) => t.id !== editingId)
        );

        resetForm(billSequence);
        toast.success(`HUID Token #${updatedRecord.billNo} updated.`);
        pendingFocusFirstRef.current = true;
      } else {
        const now = Timestamp.now();
        const docRef = await serverAddDoc(
          collection(db, "huidTokens"),
          {
            ...payloadBase,
            createdAt: now,
          },
          "huidTokens:create"
        );

        const newRecord: HuidTokenRecord = {
          id: docRef.id,
          ...payloadBase,
          createdAtMs: now.toMillis(),
        };

        if (payloadBase.tokenDate === currentToday) {
          setTodayTokens((prev) => [newRecord, ...prev]);
        }

        const nextSeq = Math.max(billSequence, activeSeq) + 1;
        resetForm(nextSeq);
        toast.success(
          connectedPrinter
            ? `HUID Token #${newRecord.billNo} generated. Printing 2 copies...`
            : `HUID Token #${newRecord.billNo} generated. Opening thermal print (2 copies)...`
        );
        void initiateThermalPrint(newRecord);
        pendingFocusFirstRef.current = true;
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save HUID Token."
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
        doc(db, "huidTokens", deleteTarget.id),
        "huidTokens:delete"
      );
      const deletedId = deleteTarget.id;

      setTodayTokens((prev) => prev.filter((t) => t.id !== deletedId));
      if (editingId === deletedId) {
        resetForm(billSequence);
      }
      setDeleteTarget(null);
      toast.success(`HUID Token #${deleteTarget.billNo} deleted.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to delete HUID Token."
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

    event.preventDefault();
    focusNextFormControl(target);
  };

  const todaySummary = useMemo(() => {
    let itemsSum = 0;
    let weightSum = 0;
    for (const row of todayTokens) {
      itemsSum += row.noOfItems;
      weightSum += row.totalWeight;
    }
    return { itemsSum, weightSum };
  }, [todayTokens]);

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
            <span className="text-[#6b7280]">Transactions</span>
            <span className="text-[#d4d4d8]">/</span>
            <span className="truncate font-medium text-[#171717]">
              HUID Token
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={openPrinterModal}
              className={`hidden cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11.5px] font-medium transition-colors sm:inline-flex ${
                connectedPrinter
                  ? "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                  : "border-[#e4e4e7] bg-[#fafafa] text-[#52525b] hover:bg-white hover:text-[#171717]"
              }`}
            >
              <PrintIcon className="h-3.5 w-3.5" />
              <span>
                {connectedPrinter
                  ? `Thermal: ${connectedPrinter.name}`
                  : "Printer Not Connected"}
              </span>
            </button>
            <span className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b]">
              Bill No:{" "}
              <span className="font-medium text-[#171717]">
                {billNo || "..."}
              </span>
            </span>
            <span className="hidden items-center gap-1.5 rounded-md border border-[#bbf7d0] bg-[#ecfdf5] px-2.5 py-1 text-[11.5px] font-medium text-[#047857] sm:inline-flex">
              Today: {todayTokens.length}{" "}
              {todayTokens.length === 1 ? "token" : "tokens"}
            </span>
          </div>
        </div>

        {/* Main Content */}
        <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 sm:p-5">
          <form
            onSubmit={handleSave}
            onKeyDown={handleFormKeyDown}
            className="rounded-lg border border-[#e6e8eb] bg-white"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f0f1f3] px-4 py-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-md border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                  <SubMenuIcon name="tag" className="h-3.5 w-3.5" />
                </span>
                <div>
                  <h1 className="text-[14px] font-medium text-[#171717]">
                    {editingId ? `Edit HUID Token #${billNo}` : "HUID Token"}
                  </h1>
                  <p className="text-[11.5px] font-normal text-[#6b7280]">
                    Issue and track HUID tokens. Today&apos;s tokens are listed below.
                  </p>
                </div>
              </div>
              {editingId && (
                <span className="rounded border border-[#bfdbfe] bg-[#eff6ff] px-2 py-0.5 text-[11px] font-medium text-[#1d4ed8]">
                  Editing #{billNo}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-4">
              {/* 1. Bill Details */}
              <div className="space-y-3 rounded-md border border-[#f0f1f3] bg-[#fafafa] p-3.5">
                <div className="text-[11.5px] font-medium uppercase tracking-[0.04em] text-[#6b7280]">
                  1. Bill Details
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="ht-bill-no"
                    className="text-[11.5px] font-medium text-[#52525b]"
                  >
                    Bill No.
                  </label>
                  <NumberInput
                    ref={firstFieldRef}
                    id="ht-bill-no"
                    allowDecimal={false}
                    value={billNo}
                    onValueChange={setBillNo}
                    placeholder="Bill No."
                    disabled={isSaving}
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-medium text-[#171717] placeholder:font-normal placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="ht-date"
                    className="text-[11.5px] font-medium text-[#52525b]"
                  >
                    Date
                  </label>
                  <CustomDatePicker
                    id="ht-date"
                    ariaLabel="Token Date"
                    value={tokenDate}
                    onChange={setTokenDate}
                    placeholder="Select date"
                    disabled={isSaving}
                  />
                </div>
              </div>

              {/* 2. Customer Details */}
              <div className="space-y-3 rounded-md border border-[#f0f1f3] bg-[#fafafa] p-3.5">
                <div className="text-[11.5px] font-medium uppercase tracking-[0.04em] text-[#6b7280]">
                  2. Customer Details
                </div>

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="ht-customer"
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
                    id="ht-customer"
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
                    htmlFor="ht-licence"
                    className="text-[11.5px] font-medium text-[#52525b]"
                  >
                    Licence No
                  </label>
                  <input
                    id="ht-licence"
                    type="text"
                    value={licenceNo}
                    onChange={(e) => setLicenceNo(e.target.value)}
                    placeholder="BIS Licence No."
                    disabled={isSaving}
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>
              </div>

              {/* 3. Item Details */}
              <div className="space-y-3 rounded-md border border-[#f0f1f3] bg-[#fafafa] p-3.5">
                <div className="text-[11.5px] font-medium uppercase tracking-[0.04em] text-[#6b7280]">
                  3. Item Details
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="ht-items"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      No of Items
                    </label>
                    <NumberInput
                      id="ht-items"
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
                      htmlFor="ht-weight"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Total Weight
                    </label>
                    <NumberInput
                      id="ht-weight"
                      maxDecimals={3}
                      value={totalWeight}
                      onValueChange={setTotalWeight}
                      placeholder="Weight"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="ht-box"
                    className="text-[11.5px] font-medium text-[#52525b]"
                  >
                    Box No
                  </label>
                  <input
                    id="ht-box"
                    type="text"
                    value={boxNo}
                    onChange={(e) => setBoxNo(e.target.value)}
                    placeholder="Box number"
                    disabled={isSaving}
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>
              </div>

              {/* 4. Delivery Option */}
              <div className="flex flex-col justify-between rounded-md border border-[#f0f1f3] bg-[#fafafa] p-3.5">
                <div className="space-y-3">
                  <div className="text-[11.5px] font-medium uppercase tracking-[0.04em] text-[#6b7280]">
                    4. Delivery Option
                  </div>

                  <label className="flex cursor-pointer items-center gap-2.5 rounded-md border border-[#e4e4e7] bg-white px-3 py-2.5 text-[12.5px] font-medium text-[#171717] transition-colors hover:border-[#d4d4d8]">
                    <input
                      id="ht-delivery"
                      type="checkbox"
                      checked={delivery}
                      onChange={(e) => setDelivery(e.target.checked)}
                      disabled={isSaving}
                      className="h-4 w-4 accent-[#18a957]"
                    />
                    <span>Delivery</span>
                  </label>
                </div>

                <div className="mt-4 flex items-center justify-end gap-2 pt-2">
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
                        ? "Update Token"
                        : "Generate & Print (2 Copies)"}
                  </button>
                </div>
              </div>
            </div>
          </form>

          {/* Today's Tokens List */}
          <section className="overflow-hidden rounded-lg border border-[#e6e8eb] bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e6e8eb] bg-white px-4 py-2.5">
              <div className="flex items-center gap-2 text-[12.5px]">
                <span className="font-medium text-[#171717]">
                  Today&apos;s Tokens
                </span>
                <span className="rounded border border-[#e4e4e7] bg-[#fafafa] px-2 py-0.5 text-[11px] text-[#52525b]">
                  {todayIso || "Today"}
                </span>
                <span className="rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 py-0.5 text-[11px] font-medium text-[#047857]">
                  {todayTokens.length}{" "}
                  {todayTokens.length === 1 ? "token" : "tokens"}
                </span>
              </div>

              <div className="flex items-center gap-3 text-[12px] text-[#52525b]">
                <span>
                  Items:{" "}
                  <span className="font-medium text-[#171717]">
                    {todaySummary.itemsSum}
                  </span>
                </span>
                <span>
                  Weight:{" "}
                  <span className="font-medium text-[#171717]">
                    {todaySummary.weightSum.toFixed(3)} g
                  </span>
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                    <th className="w-12 px-4 py-2 text-[11.5px] font-medium text-[#8b8d94]">
                      #
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Bill No.
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Date
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Customer Name
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Licence No
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                      No of Items
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                      Total Weight
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Box No
                    </th>
                    <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                      Delivery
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
                        key={`ht-skel-${idx}`}
                        className="border-b border-[#f0f1f3] last:border-b-0"
                      >
                        <td className="px-4 py-2.5 text-[12px] text-[#a1a1aa]">
                          {idx + 1}
                        </td>
                        {Array.from({ length: 9 }).map((__, colIdx) => (
                          <td
                            key={`ht-skel-${idx}-${colIdx}`}
                            className="border-l border-[#f4f4f6] px-3 py-2.5"
                          >
                            <div className="h-3.5 w-20 rounded bg-[#f4f4f5]" />
                          </td>
                        ))}
                      </tr>
                    ))
                  ) : todayTokens.length === 0 ? (
                    <tr>
                      <td
                        colSpan={10}
                        className="px-4 py-8 text-center text-[12.5px] text-[#8b8d94]"
                      >
                        No HUID tokens recorded for today yet.
                      </td>
                    </tr>
                  ) : (
                    todayTokens.map((row, idx) => (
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
                          {row.billNo}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                          {row.tokenDate}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12.5px] font-medium text-[#171717]">
                          {row.customerName}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                          {row.licenceNo || "—"}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-right text-[12px] text-[#3f3f46]">
                          {row.noOfItems}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-right text-[12px] text-[#3f3f46]">
                          {row.totalWeight.toFixed(3)} g
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                          {row.boxNo || "—"}
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[11.5px]">
                          <span
                            className={`inline-flex rounded border px-2 py-0.5 ${
                              row.delivery
                                ? "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                                : "border-[#e4e4e7] bg-[#fafafa] text-[#6b7280]"
                            }`}
                          >
                            {row.delivery ? "Delivery" : "No"}
                          </span>
                        </td>
                        <td className="border-l border-[#f4f4f6] px-3 py-2">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => void initiateThermalPrint(row)}
                              title={`Print 2 copies of Token #${row.billNo}`}
                              aria-label={`Print Token #${row.billNo}`}
                              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[#bbf7d0] bg-[#ecfdf5] text-[#047857] transition-colors hover:bg-[#d1fae5]"
                            >
                              <PrintIcon className="h-3.5 w-3.5" />
                            </button>
                            <EditActionButton
                              onClick={() => handleStartEdit(row)}
                              label={`Edit Token #${row.billNo}`}
                            />
                            <DeleteActionButton
                              onClick={() => setDeleteTarget(row)}
                              label={`Delete Token #${row.billNo}`}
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
          setLicenceNo(newParty.bisLicensee);
        }}
      />

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete HUID Token"
        description={`Are you sure you want to delete HUID Token "#${
          deleteTarget?.billNo ?? ""
        }"? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </>
  );
}
