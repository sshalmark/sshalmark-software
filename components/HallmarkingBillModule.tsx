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
  limit,
  orderBy,
  query,
  Timestamp,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverAddDoc, serverGetCount, serverGetDocs } from "@/lib/firestoreServer";
import { focusNextFormControl } from "@/lib/keyboardNav";
import { amountToIndianWords } from "@/lib/numberToWords";
import {
  DEFAULT_BANK_SETTINGS,
  DEFAULT_GST_SETTINGS,
  DEFAULT_HALLMARK_BILL_MODULE_SETTINGS,
  DEFAULT_INFO_SETTINGS,
  fetchBusinessSettings,
  fetchModuleSettings,
  type AllBusinessSettings,
  type HallmarkBillModuleSettings,
} from "@/lib/settings";
import { SubMenuIcon } from "@/components/Icons";
import { DeleteActionButton } from "@/components/ActionButtons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { NumberInput } from "@/components/NumberInput";
import { useToast } from "@/components/ToastProvider";
import type {
  HallmarkingBillItem,
  PrintableHallmarkingBill,
} from "@/components/HallmarkingBillPrintModal";
import type { CustomerPartyOption } from "@/components/QuickNewPartyModal";

const HallmarkingBillPrintModal = dynamic(
  () =>
    import("@/components/HallmarkingBillPrintModal").then(
      (m) => m.HallmarkingBillPrintModal
    ),
  { ssr: false }
);

const QuickNewPartyModal = dynamic(
  () =>
    import("@/components/QuickNewPartyModal").then(
      (m) => m.QuickNewPartyModal
    ),
  { ssr: false }
);

interface ProductOption {
  id: string;
  productName: string;
  hsnCode: string;
}

interface ItemDraft {
  productId: string;
  productName: string;
  requestNo: string;
  recWeight: string;
  recPieces: string;
  rejectedPcs: string;
  rate: string;
  amount: string;
  hsnCode: string;
  c2: boolean;
}

const INITIAL_ITEM_DRAFT: ItemDraft = {
  productId: "",
  productName: "",
  requestNo: "",
  recWeight: "",
  recPieces: "",
  rejectedPcs: "",
  rate: "",
  amount: "",
  hsnCode: "",
  c2: false,
};

const INITIAL_SETTINGS: AllBusinessSettings = {
  info: DEFAULT_INFO_SETTINGS,
  gst: DEFAULT_GST_SETTINGS,
  bank: DEFAULT_BANK_SETTINGS,
  hasSavedGst: false,
};

function formatBillNo(seq: number): string {
  return `HB-${String(seq).padStart(4, "0")}`;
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

export function HallmarkingBillModule() {
  const toast = useToast();

  // Reference data
  const [cities, setCities] = useState<string[]>([]);
  const [states, setStates] = useState<string[]>([]);
  const [stateCodeMap, setStateCodeMap] = useState<Record<string, string>>({});
  const [customers, setCustomers] = useState<CustomerPartyOption[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [settings, setSettings] =
    useState<AllBusinessSettings>(INITIAL_SETTINGS);
  const [moduleRates, setModuleRates] = useState<HallmarkBillModuleSettings>(
    DEFAULT_HALLMARK_BILL_MODULE_SETTINGS
  );

  // 1. Customer / Party Details
  const [selectedCity, setSelectedCity] = useState("");
  const [selectedPartyId, setSelectedPartyId] = useState("");
  const [partyName, setPartyName] = useState("");
  const [address, setAddress] = useState("");
  const [bisLicensee, setBisLicensee] = useState("");
  const [mobileNo, setMobileNo] = useState("");
  const [stateName, setStateName] = useState("");
  const [gstin, setGstin] = useState("");
  const [partyCode, setPartyCode] = useState("");
  const [stationType, setStationType] = useState<"Local" | "Out Station">(
    "Local"
  );

  // 2. Invoice Details
  const [billSequence, setBillSequence] = useState(1);
  const [billDate, setBillDate] = useState("");

  // 3. Product / Item Entry & 4. Product Details Grid
  const [itemDraft, setItemDraft] = useState<ItemDraft>(INITIAL_ITEM_DRAFT);
  const [billItems, setBillItems] = useState<HallmarkingBillItem[]>([]);

  // 7. Tax & Amount Details + 8. Additional Details + 9. Print Options
  const [gstEnabled, setGstEnabled] = useState(true);
  const [customInWords, setCustomInWords] = useState<string | null>(null);
  const [narration, setNarration] = useState("");
  const [printOption, setPrintOption] = useState<
    "with_ref_pcs" | "without_ref_pcs"
  >("with_ref_pcs");
  const [printPdf, setPrintPdf] = useState(false);

  // UI state
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [newPartyOpen, setNewPartyOpen] = useState(false);
  const [printInvoice, setPrintInvoice] =
    useState<PrintableHallmarkingBill | null>(null);

  const firstFieldRef = useRef<HTMLButtonElement>(null);
  const productSelectRef = useRef<HTMLButtonElement>(null);
  const itemEntrySectionRef = useRef<HTMLDivElement>(null);
  const pendingFocusFirstRef = useRef(false);
  const isSubmittingRef = useRef(false);

  useEffect(() => {
    firstFieldRef.current?.focus();

    let active = true;

    Promise.all([
      serverGetDocs(
        query(collection(db, "cities"), orderBy("cityName", "asc")),
        "cities:list"
      ),
      serverGetDocs(
        query(collection(db, "states"), orderBy("stateName", "asc")),
        "states:list"
      ),
      serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:list"
      ),
      serverGetDocs(
        query(collection(db, "products"), orderBy("productName", "asc")),
        "products:list"
      ),
      fetchBusinessSettings(),
      fetchModuleSettings(),
      serverGetDocs(
        query(
          collection(db, "hallmarkingBills"),
          orderBy("createdAt", "desc"),
          limit(1)
        ),
        "hallmarkingBills:latestSeq"
      ),
    ])
      .then(
        async ([
          citiesSnap,
          statesSnap,
          customersSnap,
          productsSnap,
          bizSettings,
          modSettings,
          latestBillSnap,
        ]) => {
          if (!active) return;

          setCities(
            Array.from(
              new Set(
                citiesSnap.docs
                  .map((d) => String(d.data().cityName ?? "").trim())
                  .filter(Boolean)
              )
            )
          );
          const nextStates: string[] = [];
          const nextStateCodeMap: Record<string, string> = {};
          for (const d of statesSnap.docs) {
            const sName = String(d.data().stateName ?? "").trim();
            const sCode = String(d.data().stateCode ?? "").trim();
            if (sName) {
              nextStates.push(sName);
              if (sCode) {
                nextStateCodeMap[sName.toLowerCase()] = sCode;
              }
            }
          }
          setStates(Array.from(new Set(nextStates)));
          setStateCodeMap(nextStateCodeMap);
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
          setProducts(
            productsSnap.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                productName: String(data.productName ?? "").trim(),
                hsnCode: String(data.hsnCode ?? "").trim(),
              };
            })
          );
          setSettings(bizSettings);
          setModuleRates(modSettings.hallmarkBill);
          setItemDraft((prev) => {
            const baseRate = modSettings.hallmarkBill.rate;
            const totalPcs =
              Number(prev.recPieces || 0) + Number(prev.rejectedPcs || 0);
            return {
              ...prev,
              rate: baseRate.toFixed(2),
              amount: prev.c2
                ? roundTwo(modSettings.hallmarkBill.c2Rate).toFixed(2)
                : totalPcs > 0
                  ? roundTwo(totalPcs * baseRate).toFixed(2)
                  : "",
            };
          });

          const latestSeqRaw = latestBillSnap.docs[0]?.data()?.billSequence;
          let nextSeq = 1;
          if (!latestBillSnap.empty) {
            if (typeof latestSeqRaw === "number" && Number.isFinite(latestSeqRaw)) {
              nextSeq = latestSeqRaw + 1;
            } else {
              const countSnap = await serverGetCount(
                collection(db, "hallmarkingBills"),
                "hallmarkingBills:countFallback"
              );
              nextSeq = countSnap.data().count + 1;
            }
          }
          if (!active) return;
          setBillSequence(nextSeq);
          setBillDate((prev) => prev || getTodayIso());
          setIsLoading(false);
        }
      )
      .catch((err: unknown) => {
        if (!active) return;
        setBillDate((prev) => prev || getTodayIso());
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Hallmarking Bill data."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  useEffect(() => {
    if (!isSaving && pendingFocusFirstRef.current && !printInvoice) {
      pendingFocusFirstRef.current = false;
      firstFieldRef.current?.focus();
    }
  }, [isSaving, printInvoice]);

  const filteredCustomers = useMemo(() => {
    if (!selectedCity) return customers;
    const byCity = customers.filter(
      (c) => c.city.toLowerCase() === selectedCity.toLowerCase()
    );
    return byCity.length > 0 ? byCity : customers;
  }, [customers, selectedCity]);

  const partyOptions = useMemo<SelectOption[]>(
    () =>
      filteredCustomers.map((c) => ({
        value: c.id,
        label: c.city ? `${c.name} (${c.city})` : c.name,
      })),
    [filteredCustomers]
  );

  const productOptions = useMemo<SelectOption[]>(
    () =>
      products.map((p) => ({
        value: p.id,
        label: p.hsnCode ? `${p.productName} (${p.hsnCode})` : p.productName,
      })),
    [products]
  );

  const applySelectedCustomer = (customer: CustomerPartyOption) => {
    setSelectedPartyId(customer.id);
    setPartyName(customer.name);
    if (customer.city) setSelectedCity(customer.city);
    setAddress(customer.address);
    setBisLicensee(customer.bisLicensee);
    setMobileNo(customer.mobileNo || customer.mobileNo2);
    setStateName(customer.state);
    setGstin(customer.gstin);
    setPartyCode(customer.id.slice(0, 8).toUpperCase());
    setStationType(customer.stationType);
  };

  const handlePartyChange = (customerId: string) => {
    if (!customerId) {
      setSelectedPartyId("");
      setPartyName("");
      setAddress("");
      setBisLicensee("");
      setMobileNo("");
      setStateName("");
      setGstin("");
      setPartyCode("");
      setStationType("Local");
      return;
    }
    const found = customers.find((c) => c.id === customerId);
    if (found) {
      applySelectedCustomer(found);
    }
  };

  const handleProductSelect = (productId: string) => {
    const found = products.find((p) => p.id === productId);
    if (!found) {
      setItemDraft((prev) => ({
        ...prev,
        productId: "",
        productName: "",
        hsnCode: "",
      }));
      return;
    }
    setItemDraft((prev) => ({
      ...prev,
      productId: found.id,
      productName: found.productName,
      hsnCode: found.hsnCode,
    }));
  };

  const updateItemNumberAndAmount = (
    patch: Partial<Pick<ItemDraft, "recPieces" | "rejectedPcs" | "c2">>
  ) => {
    setItemDraft((prev) => {
      const next = { ...prev, ...patch };
      const baseRate = moduleRates.rate;
      next.rate = baseRate.toFixed(2);
      const recPcs = Number(next.recPieces || 0);
      const rejPcs = Number(next.rejectedPcs || 0);

      if (next.c2) {
        next.amount = roundTwo(moduleRates.c2Rate).toFixed(2);
      } else if (
        (next.recPieces !== "" || next.rejectedPcs !== "") &&
        !Number.isNaN(recPcs) &&
        !Number.isNaN(rejPcs)
      ) {
        next.amount = roundTwo((recPcs + rejPcs) * baseRate).toFixed(2);
      } else {
        next.amount = "";
      }
      return next;
    });
  };

  const handleAddItem = () => {
    if (!itemDraft.productName.trim()) {
      toast.error("Select a Product Name before adding.");
      productSelectRef.current?.focus();
      return;
    }

    const recWeight = Number(itemDraft.recWeight || 0);
    const recPieces = Number(itemDraft.recPieces || 0);
    const rejectedPcs = Number(itemDraft.rejectedPcs || 0);
    const rate = moduleRates.rate;
    const computedAmount = itemDraft.c2
      ? roundTwo(moduleRates.c2Rate)
      : roundTwo((recPieces + rejectedPcs) * rate);

    if (
      Number.isNaN(recWeight) ||
      Number.isNaN(recPieces) ||
      Number.isNaN(rejectedPcs) ||
      Number.isNaN(rate) ||
      Number.isNaN(computedAmount)
    ) {
      toast.error("Please enter valid numeric values for weight, pieces, rate, and amount.");
      return;
    }

    const newRow: HallmarkingBillItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      productId: itemDraft.productId,
      productName: itemDraft.productName.trim(),
      requestNo: itemDraft.requestNo.trim(),
      recWeight,
      recPieces,
      rejectedPcs,
      rate,
      amount: roundTwo(computedAmount),
      hsnCode: itemDraft.hsnCode.trim(),
      c2: itemDraft.c2,
    };

    setBillItems((prev) => [...prev, newRow]);
    setItemDraft({
      ...INITIAL_ITEM_DRAFT,
      rate: moduleRates.rate.toFixed(2),
    });
    setCustomInWords(null);
    toast.info(`Added "${newRow.productName}" to bill grid.`);
    requestAnimationFrame(() => productSelectRef.current?.focus());
  };

  const handleRemoveItem = (id: string) => {
    setBillItems((prev) => prev.filter((row) => row.id !== id));
    setCustomInWords(null);
    toast.info("Item removed from bill grid.");
  };

  // Summary & Tax Calculations
  const summary = useMemo(() => {
    let totalRecWeight = 0;
    let totalRecPieces = 0;
    let totalRejectedPcs = 0;
    let amountBeforeTax = 0;

    for (const item of billItems) {
      totalRecWeight += item.recWeight;
      totalRecPieces += item.recPieces;
      totalRejectedPcs += item.rejectedPcs;
      amountBeforeTax += item.amount;
    }

    amountBeforeTax = roundTwo(amountBeforeTax);
    const { cgstPercent, sgstPercent, igstPercent } = settings.gst;

    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;

    if (gstEnabled) {
      if (stationType === "Local") {
        cgstAmount = roundTwo((amountBeforeTax * cgstPercent) / 100);
        sgstAmount = roundTwo((amountBeforeTax * sgstPercent) / 100);
      } else {
        igstAmount = roundTwo((amountBeforeTax * igstPercent) / 100);
      }
    }

    const netAmount = roundTwo(
      amountBeforeTax + cgstAmount + sgstAmount + igstAmount
    );

    return {
      totalRecWeight,
      totalRecPieces,
      totalRejectedPcs,
      amountBeforeTax,
      cgstAmount,
      sgstAmount,
      igstAmount,
      netAmount,
      autoInWords: amountToIndianWords(netAmount),
    };
  }, [billItems, gstEnabled, settings.gst, stationType]);

  const effectiveInWords = customInWords ?? summary.autoInWords;

  const resetBillForm = (nextSeq: number) => {
    setSelectedCity("");
    setSelectedPartyId("");
    setPartyName("");
    setAddress("");
    setBisLicensee("");
    setMobileNo("");
    setStateName("");
    setGstin("");
    setPartyCode("");
    setStationType("Local");
    setBillSequence(nextSeq);
    setBillDate(getTodayIso());
    setItemDraft({
      ...INITIAL_ITEM_DRAFT,
      rate: moduleRates.rate.toFixed(2),
    });
    setBillItems([]);
    setGstEnabled(true);
    setCustomInWords(null);
    setNarration("");
    setPrintOption("with_ref_pcs");
    setPrintPdf(false);
  };

  const handleSaveBill = async (shouldPrint: boolean) => {
    if (isSubmittingRef.current) return;
    if (!partyName.trim()) {
      toast.error("Please select a Party Name.");
      return;
    }
    if (!billDate) {
      toast.error("Please select a Bill Date.");
      return;
    }
    if (billItems.length === 0) {
      toast.error("Please add at least one product row to the Product Details Grid.");
      productSelectRef.current?.focus();
      return;
    }

    const resolvedPartyStateCode =
      stateCodeMap[stateName.trim().toLowerCase()] ?? "";
    const resolvedBusinessStateCode =
      settings.info.stateCode.trim() ||
      stateCodeMap[settings.info.state.trim().toLowerCase()] ||
      "";

    const currentBillNo = formatBillNo(billSequence);
    const printable: PrintableHallmarkingBill = {
      billNo: currentBillNo,
      billDate,
      partyName: partyName.trim(),
      partyCode: partyCode.trim(),
      city: selectedCity.trim(),
      state: stateName.trim(),
      partyStateCode: resolvedPartyStateCode,
      businessStateCode: resolvedBusinessStateCode,
      address: address.trim(),
      bisLicensee: bisLicensee.trim(),
      mobileNo: mobileNo.trim(),
      gstin: gstin.trim().toUpperCase(),
      stationType,
      items: billItems,
      totalRecWeight: summary.totalRecWeight,
      totalRecPieces: summary.totalRecPieces,
      totalRejectedPcs: summary.totalRejectedPcs,
      gstEnabled,
      cgstPercent: settings.gst.cgstPercent,
      sgstPercent: settings.gst.sgstPercent,
      igstPercent: settings.gst.igstPercent,
      amountBeforeTax: summary.amountBeforeTax,
      cgstAmount: summary.cgstAmount,
      sgstAmount: summary.sgstAmount,
      igstAmount: summary.igstAmount,
      netAmount: summary.netAmount,
      inWords: effectiveInWords,
      narration: narration.trim(),
      printOption,
      printPdf,
    };

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      await serverAddDoc(
        collection(db, "hallmarkingBills"),
        {
          ...printable,
          billSequence,
          partyId: selectedPartyId,
          bankDetails: settings.bank,
          businessInfo: settings.info,
          businessGstNumber: settings.gst.gstNumber,
          createdAt: Timestamp.now(),
        },
        "hallmarkingBills:create"
      );

      const nextSeq = billSequence + 1;
      resetBillForm(nextSeq);
      toast.success(`Hallmarking Bill ${currentBillNo} saved.`);

      if (shouldPrint) {
        setPrintInvoice(printable);
        setTimeout(() => {
          window.print();
        }, 120);
      } else {
        pendingFocusFirstRef.current = true;
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save Hallmarking Bill."
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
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

    // Inside Product Item Entry row, Enter on C2 checkbox adds the item directly
    if (
      itemEntrySectionRef.current?.contains(target) &&
      target.id === "hb-c2"
    ) {
      event.preventDefault();
      handleAddItem();
      return;
    }

    event.preventDefault();
    focusNextFormControl(target);
  };

  const billNoDisplay = formatBillNo(billSequence);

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
              Hallmarking Bill
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b]">
              Bill No:{" "}
              <span className="font-medium text-[#171717]">
                {billNoDisplay}
              </span>
            </span>
            <Link
              href="/utilities/settings"
              className="hidden rounded-md border border-[#e4e4e7] bg-white px-2.5 py-1 text-[11.5px] text-[#52525b] transition-colors hover:border-[#d4d4d8] hover:text-[#171717] sm:inline-flex"
            >
              Settings
            </Link>
          </div>
        </div>

        {/* Main Workspace Form */}
        <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 sm:p-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveBill(false);
            }}
            onKeyDown={handleFormKeyDown}
            className="space-y-4"
          >
            {/* Top Grid: 1. Customer / Party Details + 2. Invoice Details */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
              {/* 1. Customer / Party Details */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white lg:col-span-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f0f1f3] px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                      <SubMenuIcon name="users" className="h-3.5 w-3.5" />
                    </span>
                    <h1 className="text-[13.5px] font-medium text-[#171717]">
                      1. Customer / Party Details
                    </h1>
                  </div>

                  {/* Local / Out Station indicator */}
                  <button
                    type="button"
                    onClick={() =>
                      setStationType((prev) =>
                        prev === "Local" ? "Out Station" : "Local"
                      )
                    }
                    title="Click to toggle Local / Out Station"
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[11.5px] font-medium ${
                      stationType === "Local"
                        ? "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                        : "border-[#fde68a] bg-[#fffbeb] text-[#b45309]"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        stationType === "Local"
                          ? "bg-[#18a957]"
                          : "bg-[#d97706]"
                      }`}
                    />
                    <span>{stationType}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
                  {/* City Dropdown */}
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="hb-city"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      City
                    </label>
                    <SearchableSelect
                      id="hb-city"
                      ariaLabel="City"
                      triggerRef={firstFieldRef}
                      value={selectedCity}
                      onChange={setSelectedCity}
                      options={cities}
                      placeholder={isLoading ? "Loading..." : "Select City"}
                      searchPlaceholder="Search city..."
                      allowClear
                      disabled={isSaving}
                    />
                  </div>

                  {/* Party Name Dropdown + New button */}
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="hb-party"
                        className="text-[11.5px] font-medium text-[#52525b]"
                      >
                        Party Name <span className="text-[#dc2626]">*</span>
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
                      id="hb-party"
                      ariaLabel="Party Name"
                      value={selectedPartyId}
                      onChange={handlePartyChange}
                      options={partyOptions}
                      placeholder={
                        isLoading ? "Loading customers..." : "Select Party Name"
                      }
                      searchPlaceholder="Search customer name..."
                      emptyMessage="No customers found"
                      allowClear
                      disabled={isSaving}
                    />
                  </div>

                  {/* Code */}
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="hb-code"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Code
                    </label>
                    <input
                      id="hb-code"
                      type="text"
                      value={partyCode}
                      onChange={(e) => setPartyCode(e.target.value)}
                      placeholder="Party code"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* Address */}
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <label
                      htmlFor="hb-address"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Address
                    </label>
                    <input
                      id="hb-address"
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Party address"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* BIS Licensee */}
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="hb-bis"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      BIS Licensee
                    </label>
                    <input
                      id="hb-bis"
                      type="text"
                      value={bisLicensee}
                      onChange={(e) => setBisLicensee(e.target.value)}
                      placeholder="BIS Licensee No."
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* Mobile No */}
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="hb-mobile"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Mobile No
                    </label>
                    <input
                      id="hb-mobile"
                      type="text"
                      value={mobileNo}
                      onChange={(e) => setMobileNo(e.target.value)}
                      placeholder="Mobile number"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* State */}
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="hb-state"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      State
                    </label>
                    <input
                      id="hb-state"
                      type="text"
                      value={stateName}
                      onChange={(e) => setStateName(e.target.value)}
                      placeholder="State"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* GSTIN */}
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="hb-gstin"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      GSTIN
                    </label>
                    <input
                      id="hb-gstin"
                      type="text"
                      value={gstin}
                      onChange={(e) => setGstin(e.target.value)}
                      placeholder="Party GSTIN"
                      maxLength={15}
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] uppercase text-[#171717] placeholder:normal-case focus:border-[#18a957] focus:outline-none"
                    />
                  </div>
                </div>
              </section>

              {/* 2. Invoice Details */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white">
                <div className="flex items-center gap-2 border-b border-[#f0f1f3] px-4 py-2.5">
                  <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                    <SubMenuIcon name="fileText" className="h-3.5 w-3.5" />
                  </span>
                  <h2 className="text-[13.5px] font-medium text-[#171717]">
                    2. Invoice Details
                  </h2>
                </div>

                <div className="space-y-3 p-4">
                  <div className="flex flex-col gap-1">
                    <span className="text-[11.5px] font-medium text-[#52525b]">
                      Bill No
                    </span>
                    <div className="flex h-8 items-center rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 text-[12.5px] font-medium text-[#171717]">
                      {billNoDisplay}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="hb-date"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Date
                    </label>
                    <CustomDatePicker
                      id="hb-date"
                      ariaLabel="Invoice Date"
                      value={billDate}
                      onChange={setBillDate}
                      placeholder="Select date"
                      disabled={isSaving}
                    />
                  </div>
                </div>
              </section>
            </div>

            {/* 3. Product / Item Details + 4. Product Details Grid */}
            <section className="rounded-lg border border-[#e6e8eb] bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f0f1f3] px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                    <SubMenuIcon name="package" className="h-3.5 w-3.5" />
                  </span>
                  <h2 className="text-[13.5px] font-medium text-[#171717]">
                    3. Product / Item Details &amp; 4. Product Details Grid
                  </h2>
                </div>
              </div>

              {/* Item Entry Bar */}
              <div
                ref={itemEntrySectionRef}
                className="grid grid-cols-2 gap-2.5 border-b border-[#e6e8eb] bg-[#fafafa] p-4 sm:grid-cols-4 lg:grid-cols-10"
              >
                <div className="col-span-2 flex flex-col gap-1">
                  <label
                    htmlFor="hb-prod"
                    className="text-[11px] font-medium text-[#52525b]"
                  >
                    Product Name
                  </label>
                  <SearchableSelect
                    id="hb-prod"
                    ariaLabel="Product Name"
                    triggerRef={productSelectRef}
                    value={itemDraft.productId}
                    onChange={handleProductSelect}
                    options={productOptions}
                    placeholder="Select Product"
                    searchPlaceholder="Search product..."
                    emptyMessage="No products found"
                    allowClear
                    disabled={isSaving}
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hb-req"
                    className="text-[11px] font-medium text-[#52525b]"
                  >
                    Request No
                  </label>
                  <input
                    id="hb-req"
                    type="text"
                    value={itemDraft.requestNo}
                    onChange={(e) =>
                      setItemDraft((p) => ({ ...p, requestNo: e.target.value }))
                    }
                    placeholder="Req no"
                    disabled={isSaving}
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hb-wt"
                    className="text-[11px] font-medium text-[#52525b]"
                  >
                    Rec Weight
                  </label>
                  <NumberInput
                    id="hb-wt"
                    maxDecimals={3}
                    value={itemDraft.recWeight}
                    onValueChange={(val) =>
                      setItemDraft((p) => ({ ...p, recWeight: val }))
                    }
                    placeholder="Weight"
                    disabled={isSaving}
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2 text-[12px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hb-pcs"
                    className="text-[11px] font-medium text-[#52525b]"
                  >
                    Rec Pieces
                  </label>
                  <NumberInput
                    id="hb-pcs"
                    allowDecimal={false}
                    value={itemDraft.recPieces}
                    onValueChange={(val) =>
                      updateItemNumberAndAmount({ recPieces: val })
                    }
                    placeholder="Pieces"
                    disabled={isSaving}
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2 text-[12px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hb-rej"
                    className="text-[11px] font-medium text-[#52525b]"
                  >
                    Rejected Pcs
                  </label>
                  <NumberInput
                    id="hb-rej"
                    allowDecimal={false}
                    value={itemDraft.rejectedPcs}
                    onValueChange={(val) =>
                      updateItemNumberAndAmount({ rejectedPcs: val })
                    }
                    placeholder="Rejected"
                    disabled={isSaving}
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2 text-[12px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hb-rate"
                    className="text-[11px] font-medium text-[#52525b]"
                  >
                    Rate (Auto)
                  </label>
                  <input
                    id="hb-rate"
                    type="text"
                    value={itemDraft.rate}
                    readOnly
                    disabled
                    tabIndex={-1}
                    placeholder="0.00"
                    className="h-8 cursor-not-allowed rounded-md border border-[#e4e4e7] bg-[#f4f4f5] px-2 text-[12px] font-medium text-[#52525b] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hb-amt"
                    className="text-[11px] font-medium text-[#52525b]"
                  >
                    Amount
                  </label>
                  <NumberInput
                    id="hb-amt"
                    maxDecimals={2}
                    value={itemDraft.amount}
                    onValueChange={(val) =>
                      setItemDraft((p) => ({ ...p, amount: val }))
                    }
                    placeholder="Amount"
                    disabled={isSaving}
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2 text-[12px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hb-hsn"
                    className="text-[11px] font-medium text-[#52525b]"
                  >
                    HSN Code
                  </label>
                  <input
                    id="hb-hsn"
                    type="text"
                    value={itemDraft.hsnCode}
                    onChange={(e) =>
                      setItemDraft((p) => ({ ...p, hsnCode: e.target.value }))
                    }
                    placeholder="HSN"
                    disabled={isSaving}
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex items-end gap-2">
                  <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] text-[#27272a]">
                    <input
                      id="hb-c2"
                      type="checkbox"
                      checked={itemDraft.c2}
                      onChange={(e) =>
                        updateItemNumberAndAmount({ c2: e.target.checked })
                      }
                      disabled={isSaving}
                      className="h-3.5 w-3.5 accent-[#18a957]"
                    />
                    <span>C2</span>
                  </label>

                  <button
                    type="button"
                    onClick={handleAddItem}
                    disabled={isSaving}
                    className="inline-flex h-8 flex-1 cursor-pointer items-center justify-center rounded-md bg-[#18a957] px-3 text-[12px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:opacity-60"
                  >
                    + Add
                  </button>
                </div>
              </div>

              {/* Product Details Grid */}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                      <th className="w-12 px-3 py-2 text-[11.5px] font-medium text-[#8b8d94]">
                        S.No
                      </th>
                      <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                        Product Name
                      </th>
                      <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                        Request No
                      </th>
                      <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                        Received Wt
                      </th>
                      <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                        Received Pcs
                      </th>
                      <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                        Rejected Pcs
                      </th>
                      <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                        Rate
                      </th>
                      <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                        Amount
                      </th>
                      <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                        HSN Code
                      </th>
                      <th className="w-14 border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                        Del
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {billItems.length === 0 ? (
                      <tr>
                        <td
                          colSpan={10}
                          className="px-4 py-8 text-center text-[12.5px] text-[#8b8d94]"
                        >
                          No items added yet. Select a product above and press Enter on C2 (or click + Add) to add items.
                        </td>
                      </tr>
                    ) : (
                      billItems.map((row, idx) => (
                        <tr
                          key={row.id}
                          className="border-b border-[#f0f1f3] last:border-b-0 hover:bg-[#fafafa]"
                        >
                          <td className="px-3 py-2 text-[12px] text-[#8b8d94]">
                            {idx + 1}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-3 py-2 text-[12.5px] font-medium text-[#171717]">
                            {row.productName}
                            {row.c2 && (
                              <span className="ml-1.5 rounded border border-[#bbf7d0] bg-[#ecfdf5] px-1.5 py-0.5 text-[10px] font-medium text-[#047857]">
                                C2
                              </span>
                            )}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-3 py-2 text-[12px] text-[#3f3f46]">
                            {row.requestNo || "—"}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-3 py-2 text-right text-[12px] text-[#3f3f46]">
                            {row.recWeight.toFixed(3)}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-3 py-2 text-right text-[12px] text-[#3f3f46]">
                            {row.recPieces}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-3 py-2 text-right text-[12px] text-[#3f3f46]">
                            {row.rejectedPcs}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-3 py-2 text-right text-[12px] text-[#3f3f46]">
                            {row.rate.toFixed(2)}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-3 py-2 text-right text-[12.5px] font-medium text-[#171717]">
                            {row.amount.toFixed(2)}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-3 py-2 text-[12px] text-[#3f3f46]">
                            {row.hsnCode || "—"}
                          </td>
                          <td className="border-l border-[#f4f4f6] px-3 py-1.5 text-right">
                            <DeleteActionButton
                              onClick={() => handleRemoveItem(row.id)}
                              label={`Remove ${row.productName}`}
                            />
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Bottom Grid: 5. Bank Details | 6. Received Summary + 8. Additional + 9. Print | 7. Tax & Amount */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* 5. Bank Details (from Settings) */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white">
                <div className="flex items-center justify-between border-b border-[#f0f1f3] px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                      <SubMenuIcon name="landmark" className="h-3.5 w-3.5" />
                    </span>
                    <h2 className="text-[13.5px] font-medium text-[#171717]">
                      5. Bank Details
                    </h2>
                  </div>
                  <Link
                    href="/utilities/settings"
                    className="text-[11px] font-medium text-[#047857] hover:underline"
                  >
                    Edit in Settings
                  </Link>
                </div>

                <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 p-4 text-[12px]">
                  <div>
                    <div className="text-[11px] text-[#8b8d94]">
                      Company Name
                    </div>
                    <div className="font-medium text-[#171717]">
                      {settings.bank.companyName || "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#8b8d94]">Place</div>
                    <div className="text-[#27272a]">
                      {settings.bank.place || "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#8b8d94]">Bank Name</div>
                    <div className="text-[#27272a]">
                      {settings.bank.bankName || "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#8b8d94]">Branch</div>
                    <div className="text-[#27272a]">
                      {settings.bank.branch || "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#8b8d94]">Bank A/C</div>
                    <div className="text-[#27272a]">
                      {settings.bank.bankAccount || "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#8b8d94]">IFSC Code</div>
                    <div className="text-[#27272a]">
                      {settings.bank.ifscCode || "—"}
                    </div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-[11px] text-[#8b8d94]">UPI No</div>
                    <div className="text-[#27272a]">
                      {settings.bank.upiNo || "—"}
                    </div>
                  </div>
                </div>
              </section>

              {/* 6. Received Summary + 8. Additional Details + 9. Print Options */}
              <section className="flex flex-col justify-between rounded-lg border border-[#e6e8eb] bg-white">
                <div>
                  <div className="border-b border-[#f0f1f3] px-4 py-2.5">
                    <h2 className="text-[13.5px] font-medium text-[#171717]">
                      6. Received Summary &amp; 8. Additional Details
                    </h2>
                  </div>

                  <div className="space-y-3 p-4">
                    <div className="grid grid-cols-3 gap-2 rounded-md border border-[#e4e4e7] bg-[#fafafa] p-2.5 text-center">
                      <div>
                        <div className="text-[10.5px] text-[#6b7280]">
                          Received Wt
                        </div>
                        <div className="text-[13px] font-medium text-[#171717]">
                          {summary.totalRecWeight.toFixed(3)}
                        </div>
                      </div>
                      <div className="border-l border-[#e4e4e7]">
                        <div className="text-[10.5px] text-[#6b7280]">
                          Received Pcs
                        </div>
                        <div className="text-[13px] font-medium text-[#171717]">
                          {summary.totalRecPieces}
                        </div>
                      </div>
                      <div className="border-l border-[#e4e4e7]">
                        <div className="text-[10.5px] text-[#6b7280]">
                          Rejected Pcs
                        </div>
                        <div className="text-[13px] font-medium text-[#171717]">
                          {summary.totalRejectedPcs}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="hb-inwords"
                        className="text-[11.5px] font-medium text-[#52525b]"
                      >
                        In Words
                      </label>
                      <input
                        id="hb-inwords"
                        type="text"
                        value={effectiveInWords}
                        onChange={(e) => setCustomInWords(e.target.value)}
                        disabled={isSaving}
                        className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>

                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="hb-narration"
                        className="text-[11.5px] font-medium text-[#52525b]"
                      >
                        Narration
                      </label>
                      <input
                        id="hb-narration"
                        type="text"
                        value={narration}
                        onChange={(e) => setNarration(e.target.value)}
                        placeholder="Remarks / narration..."
                        disabled={isSaving}
                        className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>

                    {/* 9. Print Options */}
                    <div className="space-y-1.5 pt-1">
                      <div className="text-[11.5px] font-medium text-[#52525b]">
                        9. Print Options
                      </div>
                      <div className="flex flex-wrap items-center gap-4 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-3 py-2 text-[12px] text-[#27272a]">
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="radio"
                            name="printOption"
                            value="with_ref_pcs"
                            checked={printOption === "with_ref_pcs"}
                            onChange={() => setPrintOption("with_ref_pcs")}
                            disabled={isSaving}
                            className="h-3.5 w-3.5 accent-[#18a957]"
                          />
                          <span>With Ref Pcs</span>
                        </label>
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="radio"
                            name="printOption"
                            value="without_ref_pcs"
                            checked={printOption === "without_ref_pcs"}
                            onChange={() => setPrintOption("without_ref_pcs")}
                            disabled={isSaving}
                            className="h-3.5 w-3.5 accent-[#18a957]"
                          />
                          <span>Without Ref Pcs</span>
                        </label>
                        <label className="flex cursor-pointer items-center gap-1.5 border-l border-[#e4e4e7] pl-3">
                          <input
                            type="checkbox"
                            checked={printPdf}
                            onChange={(e) => setPrintPdf(e.target.checked)}
                            disabled={isSaving}
                            className="h-3.5 w-3.5 accent-[#18a957]"
                          />
                          <span>PDF</span>
                        </label>
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              {/* 7. Tax & Amount Details + Save / Save & Print */}
              <section className="flex flex-col justify-between rounded-lg border border-[#e6e8eb] bg-white">
                <div>
                  <div className="flex items-center justify-between border-b border-[#f0f1f3] px-4 py-2.5">
                    <h2 className="text-[13.5px] font-medium text-[#171717]">
                      7. Tax &amp; Amount Details
                    </h2>

                    <label className="flex cursor-pointer items-center gap-1.5 text-[12px] font-medium text-[#171717]">
                      <input
                        type="checkbox"
                        checked={gstEnabled}
                        onChange={(e) => {
                          setGstEnabled(e.target.checked);
                          setCustomInWords(null);
                        }}
                        disabled={isSaving}
                        className="h-3.5 w-3.5 accent-[#18a957]"
                      />
                      <span>GST</span>
                    </label>
                  </div>

                  <div className="space-y-2.5 p-4 text-[12.5px]">
                    <div className="flex items-center justify-between">
                      <span className="text-[#52525b]">Amount Before Tax</span>
                      <span className="font-medium text-[#171717]">
                        ₹ {summary.amountBeforeTax.toFixed(2)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-[#52525b]">
                        CGST {settings.gst.cgstPercent}%
                      </span>
                      <span className="text-[#27272a]">
                        ₹ {summary.cgstAmount.toFixed(2)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-[#52525b]">
                        SGST {settings.gst.sgstPercent}%
                      </span>
                      <span className="text-[#27272a]">
                        ₹ {summary.sgstAmount.toFixed(2)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-[#52525b]">
                        IGST {settings.gst.igstPercent}%
                      </span>
                      <span className="text-[#27272a]">
                        ₹ {summary.igstAmount.toFixed(2)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between border-t border-[#e6e8eb] pt-2.5 text-[14px] font-medium text-[#171717]">
                      <span>Net Amount</span>
                      <span className="text-[#047857]">
                        ₹ {summary.netAmount.toFixed(2)}
                      </span>
                    </div>

                    {settings.gst.gstNumber && (
                      <div className="rounded border border-[#f0f1f3] bg-[#fafafa] px-2.5 py-1.5 text-[11px] text-[#6b7280]">
                        Company GSTIN:{" "}
                        <span className="font-medium text-[#27272a]">
                          {settings.gst.gstNumber}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Save & Save & Print Buttons */}
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#e6e8eb] bg-[#fafafa] px-4 py-3">
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="inline-flex h-8 cursor-pointer items-center justify-center rounded-md border border-[#d4d4d8] bg-white px-4 text-[12.5px] font-medium text-[#171717] transition-colors hover:bg-[#f4f4f5] disabled:opacity-60"
                  >
                    {isSaving ? "Saving..." : "Save"}
                  </button>
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => void handleSaveBill(true)}
                    className="inline-flex h-8 cursor-pointer items-center justify-center rounded-md bg-[#18a957] px-4 text-[12.5px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:opacity-60"
                  >
                    {isSaving ? "Saving..." : "Save & Print"}
                  </button>
                </div>
              </section>
            </div>
          </form>
        </main>
      </div>

      <QuickNewPartyModal
        open={newPartyOpen}
        cityOptions={cities}
        stateOptions={states}
        onClose={() => setNewPartyOpen(false)}
        onCreated={(newParty) => {
          setCustomers((prev) =>
            [...prev, newParty].sort((a, b) => a.name.localeCompare(b.name))
          );
          applySelectedCustomer(newParty);
        }}
      />

      <HallmarkingBillPrintModal
        bill={printInvoice}
        settings={settings}
        onClose={() => {
          setPrintInvoice(null);
          requestAnimationFrame(() => firstFieldRef.current?.focus());
        }}
      />
    </>
  );
}
