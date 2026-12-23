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
import { useRouter } from "next/navigation";
import {
  collection,
  doc,
  limit,
  orderBy,
  query,
  Timestamp,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  serverAddDoc,
  serverGetCount,
  serverGetDoc,
  serverGetDocs,
  serverUpdateDoc,
} from "@/lib/firestoreServer";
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
import { useAuth } from "@/components/AuthProvider";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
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

const MIN_HALLMARK_BILL_SEQ = 433;

function formatBillNo(seq: number): string {
  return `HB-${String(seq).padStart(4, "0")}`;
}

async function resolveNextHallmarkingBillSequence(
  metricLabel: string
): Promise<number> {
  const latestBillSnap = await serverGetDocs(
    query(
      collection(db, "hallmarkingBills"),
      orderBy("billSequence", "desc"),
      limit(1)
    ),
    metricLabel
  );

  const latestSeqRaw = latestBillSnap.docs[0]?.data()?.billSequence;
  let nextSeq = MIN_HALLMARK_BILL_SEQ;
  if (!latestBillSnap.empty) {
    if (typeof latestSeqRaw === "number" && Number.isFinite(latestSeqRaw)) {
      nextSeq = latestSeqRaw + 1;
    } else {
      const countSnap = await serverGetCount(
        collection(db, "hallmarkingBills"),
        `${metricLabel}:countFallback`
      );
      nextSeq = countSnap.data().count + 1;
    }
  }
  return Math.max(MIN_HALLMARK_BILL_SEQ, nextSeq);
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

function createItemRowId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function HallmarkingBillModule() {
  const toast = useToast();
  const router = useRouter();
  const { isLoading: isAuthLoading } = useAuth();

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

  // 2. Invoice Details (starts at 433 and increments sequentially)
  const [billSequence, setBillSequence] = useState(MIN_HALLMARK_BILL_SEQ);
  const [billDate, setBillDate] = useState("");
  const [editingBillId, setEditingBillId] = useState<string | null>(null);
  const [editingBillNo, setEditingBillNo] = useState("");
  const [cancelled, setCancelled] = useState(false);

  // 3. Product / Item Entry & 4. Product Details Grid
  const [itemDraft, setItemDraft] = useState<ItemDraft>(INITIAL_ITEM_DRAFT);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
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
  const loadedEditIdRef = useRef<string | null>(null);
  const returnToRegisterAfterPrintRef = useRef(false);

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
      resolveNextHallmarkingBillSequence("hallmarkingBills:latestSeq"),
    ])
      .then(
        ([
          citiesSnap,
          statesSnap,
          customersSnap,
          productsSnap,
          bizSettings,
          modSettings,
          resolvedNextSeq,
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

          setBillSequence(resolvedNextSeq);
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

  // Load existing Hallmarking Bill when opened from Register with ?editId=<id> (allowed for all users)
  useEffect(() => {
    if (isLoading || isAuthLoading || typeof window === "undefined") return;
    const editIdParam =
      new URLSearchParams(window.location.search).get("editId")?.trim() ?? "";
    if (!editIdParam || loadedEditIdRef.current === editIdParam) return;

    loadedEditIdRef.current = editIdParam;
    let active = true;

    serverGetDoc(
      doc(db, "hallmarkingBills", editIdParam),
      "hallmarkingBills:editLoad"
    )
      .then((snap) => {
        if (!active) return;
        if (!snap.exists()) {
          toast.error("Hallmarking Bill record not found.");
          router.replace("/views/hallmarking-bill-reg");
          return;
        }
        const d = snap.data();
        const rawItems = Array.isArray(d.items)
          ? (d.items as Array<Partial<HallmarkingBillItem>>)
          : [];
        const loadedItems: HallmarkingBillItem[] = rawItems.map((it, idx) => ({
          id:
            typeof it.id === "string" && it.id
              ? it.id
              : `loaded-${idx}-${Date.now()}`,
          productId: String(it.productId ?? ""),
          productName: String(it.productName ?? ""),
          requestNo: String(it.requestNo ?? ""),
          recWeight: Number(it.recWeight ?? 0),
          recPieces: Number(it.recPieces ?? 0),
          rejectedPcs: Number(it.rejectedPcs ?? 0),
          rate: Number(it.rate ?? 0),
          amount: Number(it.amount ?? 0),
          hsnCode: String(it.hsnCode ?? ""),
          c2: Boolean(it.c2),
        }));

        const seqNum =
          typeof d.billSequence === "number" && Number.isFinite(d.billSequence)
            ? d.billSequence
            : MIN_HALLMARK_BILL_SEQ;

        setEditingBillId(snap.id);
        setEditingBillNo(String(d.billNo ?? formatBillNo(seqNum)));
        setBillSequence(seqNum);
        setBillDate(String(d.billDate ?? getTodayIso()));
        setSelectedCity(String(d.city ?? ""));
        setSelectedPartyId(String(d.partyId ?? ""));
        setPartyName(String(d.partyName ?? ""));
        setAddress(String(d.address ?? ""));
        setBisLicensee(String(d.bisLicensee ?? ""));
        setMobileNo(String(d.mobileNo ?? ""));
        setStateName(String(d.state ?? ""));
        setGstin(String(d.gstin ?? ""));
        setPartyCode(String(d.partyCode ?? ""));
        setStationType(
          d.stationType === "Out Station" ? "Out Station" : "Local"
        );
        setBillItems(loadedItems);
        setGstEnabled(
          typeof d.gstEnabled === "boolean" ? d.gstEnabled : true
        );
        setCustomInWords(
          typeof d.inWords === "string" && d.inWords.trim()
            ? d.inWords
            : null
        );
        setNarration(String(d.narration ?? ""));
        setPrintOption(
          d.printOption === "without_ref_pcs"
            ? "without_ref_pcs"
            : "with_ref_pcs"
        );
        setPrintPdf(Boolean(d.printPdf));
        setCancelled(Boolean(d.cancelled));

        toast.info(
          `Editing Tax Invoice ${String(d.billNo ?? formatBillNo(seqNum))}.`
        );
      })
      .catch((err: unknown) => {
        if (!active) return;
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Hallmarking Bill for editing."
        );
      });

    return () => {
      active = false;
    };
  }, [isAuthLoading, isLoading, router, toast]);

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
    const rate = Number(itemDraft.rate || moduleRates.rate);
    const autoAmount = itemDraft.c2
      ? roundTwo(moduleRates.c2Rate)
      : roundTwo((recPieces + rejectedPcs) * rate);
    const manualAmount =
      itemDraft.amount.trim() !== "" ? Number(itemDraft.amount) : NaN;
    const computedAmount = !Number.isNaN(manualAmount)
      ? roundTwo(manualAmount)
      : autoAmount;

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

    const rowPayload: HallmarkingBillItem = {
      id: editingItemId ?? createItemRowId(),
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

    if (editingItemId) {
      setBillItems((prev) =>
        prev.map((row) => (row.id === editingItemId ? rowPayload : row))
      );
      setEditingItemId(null);
      toast.info(`Updated "${rowPayload.productName}" in bill grid.`);
    } else {
      setBillItems((prev) => [...prev, rowPayload]);
      toast.info(`Added "${rowPayload.productName}" to bill grid.`);
    }

    setItemDraft({
      ...INITIAL_ITEM_DRAFT,
      rate: moduleRates.rate.toFixed(2),
    });
    setCustomInWords(null);
    requestAnimationFrame(() => productSelectRef.current?.focus());
  };

  const handleEditItem = (row: HallmarkingBillItem) => {
    const matchedProduct =
      products.find((p) => p.id === row.productId) ??
      products.find(
        (p) =>
          p.productName.trim().toLowerCase() ===
          row.productName.trim().toLowerCase()
      );
    setEditingItemId(row.id);
    setItemDraft({
      productId: matchedProduct?.id ?? row.productId,
      productName: matchedProduct?.productName ?? row.productName,
      requestNo: row.requestNo,
      recWeight: row.recWeight ? String(row.recWeight) : "",
      recPieces: String(row.recPieces),
      rejectedPcs: String(row.rejectedPcs),
      rate: (row.rate || moduleRates.rate).toFixed(2),
      amount: row.amount.toFixed(2),
      hsnCode: row.hsnCode || matchedProduct?.hsnCode || "",
      c2: row.c2,
    });
    requestAnimationFrame(() => productSelectRef.current?.focus());
  };

  const handleCancelEditItem = () => {
    setEditingItemId(null);
    setItemDraft({
      ...INITIAL_ITEM_DRAFT,
      rate: moduleRates.rate.toFixed(2),
    });
    requestAnimationFrame(() => productSelectRef.current?.focus());
  };

  const handleRemoveItem = (id: string) => {
    setBillItems((prev) => prev.filter((row) => row.id !== id));
    if (editingItemId === id) {
      setEditingItemId(null);
      setItemDraft({
        ...INITIAL_ITEM_DRAFT,
        rate: moduleRates.rate.toFixed(2),
      });
    }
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
    setEditingBillId(null);
    setEditingBillNo("");
    setCancelled(false);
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
    setBillSequence(Math.max(MIN_HALLMARK_BILL_SEQ, nextSeq));
    setBillDate(getTodayIso());
    setItemDraft({
      ...INITIAL_ITEM_DRAFT,
      rate: moduleRates.rate.toFixed(2),
    });
    setEditingItemId(null);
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

    const currentBillNo =
      editingBillId && editingBillNo.trim()
        ? editingBillNo.trim()
        : formatBillNo(billSequence);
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
      if (editingBillId) {
        await serverUpdateDoc(
          doc(db, "hallmarkingBills", editingBillId),
          {
            ...printable,
            billSequence,
            partyId: selectedPartyId,
            cancelled,
            bankDetails: settings.bank,
            businessInfo: settings.info,
            businessGstNumber: settings.gst.gstNumber,
            updatedAt: Timestamp.now(),
          },
          "hallmarkingBills:update"
        );

        toast.success(`Hallmarking Bill ${currentBillNo} updated.`);

        if (shouldPrint) {
          returnToRegisterAfterPrintRef.current = true;
          setPrintInvoice(printable);
          setTimeout(() => {
            window.print();
          }, 120);
        } else {
          router.push("/views/hallmarking-bill-reg");
        }
      } else {
        await serverAddDoc(
          collection(db, "hallmarkingBills"),
          {
            ...printable,
            billSequence,
            partyId: selectedPartyId,
            cancelled: false,
            bankDetails: settings.bank,
            businessInfo: settings.info,
            businessGstNumber: settings.gst.gstNumber,
            createdAt: Timestamp.now(),
          },
          "hallmarkingBills:create"
        );

        const nextSeq = Math.max(MIN_HALLMARK_BILL_SEQ, billSequence + 1);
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

  const [isRefreshing, setIsRefreshing] = useState(false);

  const handleRefreshInvoice = async () => {
    setIsRefreshing(true);
    try {
      const [nextSeq, bizSettings, modSettings] = await Promise.all([
        resolveNextHallmarkingBillSequence("hallmarkingBills:refreshSeq"),
        fetchBusinessSettings(),
        fetchModuleSettings(),
      ]);

      setSettings(bizSettings);
      setModuleRates(modSettings.hallmarkBill);
      resetBillForm(nextSeq);

      toast.info(`Invoice refreshed — Bill No: ${formatBillNo(nextSeq)}`);
      requestAnimationFrame(() => firstFieldRef.current?.focus());
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to refresh invoice."
      );
    } finally {
      setIsRefreshing(false);
    }
  };

  const billNoDisplay =
    editingBillId && editingBillNo.trim()
      ? editingBillNo.trim()
      : formatBillNo(billSequence);

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSaveBill(false);
        }}
        onKeyDown={handleFormKeyDown}
        className="flex flex-1 flex-col bg-[#e9eaec] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:hidden"
      >
        {/* Top ERP Window Title Bar (Terracotta-Gold Gradient matching Tax Invoice UI) */}
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
              {editingBillId
                ? `EDIT TAX INVOICE · ${billNoDisplay}`
                : "TAX INVOICE"}
            </span>
            <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
              Hallmarking Bill
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {editingBillId ? (
              <Link
                href="/views/hallmarking-bill-reg"
                className="inline-flex h-6.5 items-center rounded border border-[#f5d0a9] bg-white px-2.5 text-[11.5px] font-medium text-[#1e293b] shadow-2xs transition-colors hover:bg-[#fff7ed]"
              >
                Cancel Edit
              </Link>
            ) : (
              <button
                type="button"
                disabled={isRefreshing || isSaving}
                onClick={() => void handleRefreshInvoice()}
                className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#f5d0a9] bg-white px-2.5 text-[11.5px] font-medium text-[#1e293b] shadow-2xs transition-colors hover:bg-[#fff7ed] disabled:opacity-60"
              >
                {isRefreshing ? "Refreshing..." : "Refresh Invoice"}
              </button>
            )}
            <Link
              href="/views/hallmarking-bill-reg"
              className="hidden h-6.5 items-center rounded border border-white/30 bg-white/15 px-2.5 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25 sm:inline-flex"
            >
              Register
            </Link>
            <Link
              href="/utilities/settings"
              className="hidden h-6.5 items-center rounded border border-white/30 bg-white/15 px-2.5 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25 sm:inline-flex"
            >
              Settings
            </Link>
            <Link
              href="/"
              className="inline-flex h-6.5 items-center rounded border border-white/35 bg-[#f4f4f5] px-2.5 text-[11.5px] font-medium text-[#27272a] transition-colors hover:bg-white"
            >
              Exit
            </Link>
          </div>
        </div>

        {/* 1. Customer / Party Details + 2. Invoice Details */}
        <section className="shrink-0 border-b border-[#cbd5e1] bg-[#f7f7f8] px-3 py-2">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
            {/* Left: Party Fields (compact 2-column inline labels matching ERP layout) */}
            <div className="grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-12 lg:col-span-8">
              {/* Row 1: CITY + New Button */}
              <div className="flex items-center gap-2 sm:col-span-12">
                <label
                  htmlFor="hb-city"
                  className="w-24 shrink-0 text-[11px] font-medium uppercase tracking-[0.02em] text-[#7c2378]"
                >
                  CITY
                </label>
                <div className="min-w-0 flex-1 max-w-[380px]">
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
                    compact
                    disabled={isSaving}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setNewPartyOpen(true)}
                  disabled={isSaving}
                  className="inline-flex h-7 cursor-pointer items-center rounded border border-[#b4b8bf] bg-[#e9eaed] px-3 text-[11.5px] font-medium text-[#171717] transition-colors hover:border-[#18a957] hover:bg-[#ecfdf5] hover:text-[#047857]"
                >
                  New
                </button>
              </div>

              {/* Row 2: PARTY NAME */}
              <div className="flex items-center gap-2 sm:col-span-12">
                <label
                  htmlFor="hb-party"
                  className="w-24 shrink-0 text-[11px] font-medium uppercase tracking-[0.02em] text-[#7c2378]"
                >
                  PARTY NAME <span className="text-[#dc2626]">*</span>
                </label>
                <div className="min-w-0 flex-1 max-w-[440px]">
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
                    compact
                    disabled={isSaving}
                  />
                </div>
              </div>

              {/* Row 3: ADDRESS */}
              <div className="flex items-center gap-2 sm:col-span-12">
                <label
                  htmlFor="hb-address"
                  className="w-24 shrink-0 text-[11px] font-medium uppercase tracking-[0.02em] text-[#7c2378]"
                >
                  ADDRESS
                </label>
                <input
                  id="hb-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Party address"
                  disabled={isSaving}
                  className="h-6.5 min-w-0 flex-1 max-w-[440px] rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                />
              </div>

              {/* Row 4: BIS LICENSEE */}
              <div className="flex items-center gap-2 sm:col-span-12">
                <label
                  htmlFor="hb-bis"
                  className="w-24 shrink-0 text-[11px] font-medium uppercase tracking-[0.02em] text-[#7c2378]"
                >
                  BIS LICENSEE
                </label>
                <input
                  id="hb-bis"
                  type="text"
                  value={bisLicensee}
                  onChange={(e) => setBisLicensee(e.target.value)}
                  placeholder="BIS Licensee No."
                  disabled={isSaving}
                  className="h-6.5 min-w-0 flex-1 max-w-[440px] rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                />
              </div>

              {/* Row 5: MOBILE NO + GSTIN */}
              <div className="flex items-center gap-2 sm:col-span-6">
                <label
                  htmlFor="hb-mobile"
                  className="w-24 shrink-0 text-[11px] font-medium uppercase tracking-[0.02em] text-[#7c2378]"
                >
                  MOBILE NO
                </label>
                <input
                  id="hb-mobile"
                  type="text"
                  value={mobileNo}
                  onChange={(e) => setMobileNo(e.target.value)}
                  placeholder="Mobile number"
                  disabled={isSaving}
                  className="h-6.5 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2 sm:col-span-6">
                <label
                  htmlFor="hb-gstin"
                  className="w-14 shrink-0 text-[11px] font-medium uppercase tracking-[0.02em] text-[#7c2378]"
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
                  className="h-6.5 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] uppercase text-[#171717] placeholder:normal-case focus:border-[#18a957] focus:outline-none"
                />
              </div>

              {/* Row 6: STATE + CODE + LOCAL / OUT STATION */}
              <div className="flex items-center gap-2 sm:col-span-6">
                <label
                  htmlFor="hb-state"
                  className="w-24 shrink-0 text-[11px] font-medium uppercase tracking-[0.02em] text-[#7c2378]"
                >
                  STATE
                </label>
                <input
                  id="hb-state"
                  type="text"
                  value={stateName}
                  onChange={(e) => setStateName(e.target.value)}
                  placeholder="State"
                  disabled={isSaving}
                  className="h-6.5 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2 sm:col-span-6">
                <label
                  htmlFor="hb-code"
                  className="w-14 shrink-0 text-[11px] font-medium uppercase tracking-[0.02em] text-[#7c2378]"
                >
                  CODE
                </label>
                <input
                  id="hb-code"
                  type="text"
                  value={partyCode}
                  onChange={(e) => setPartyCode(e.target.value)}
                  placeholder="Code"
                  disabled={isSaving}
                  className="h-6.5 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    setStationType((prev) =>
                      prev === "Local" ? "Out Station" : "Local"
                    )
                  }
                  title="Click to toggle Local / Out Station"
                  className={`inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1 rounded border px-2 text-[11px] font-medium uppercase transition-colors ${
                    stationType === "Local"
                      ? "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                      : "border-[#fde68a] bg-[#fffbeb] text-[#b45309]"
                  }`}
                >
                  <span>{stationType}</span>
                </button>
              </div>
            </div>

            {/* Right: Bill No, Date & Compact Rate/GST Strip */}
            <div className="flex flex-col justify-between gap-2 border-t border-[#e2e8f0] pt-2 lg:col-span-4 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="flex w-20 shrink-0 items-center gap-1 text-[11.5px] font-medium uppercase text-[#171717]">
                    <span className="text-[10px] text-[#dc2626]">&#9654;</span>
                    <span>BILL NO</span>
                  </span>
                  <div className="flex h-7 flex-1 items-center justify-center rounded-sm border border-[#94a3b8] bg-white px-3 text-[14px] font-medium tracking-[0.02em] text-[#171717]">
                    {billNoDisplay}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <label
                    htmlFor="hb-date"
                    className="flex w-20 shrink-0 items-center gap-1 text-[11.5px] font-medium uppercase text-[#171717]"
                  >
                    <span className="text-[10px] text-[#dc2626]">&#9654;</span>
                    <span>DATE</span>
                  </label>
                  <div className="flex-1">
                    <CustomDatePicker
                      id="hb-date"
                      ariaLabel="Invoice Date"
                      value={billDate}
                      onChange={setBillDate}
                      placeholder="Select date"
                      compact
                      disabled={isSaving}
                    />
                  </div>
                </div>
              </div>

              {/* Quick Info Strip inside top-right dead space */}
              <div className="flex flex-wrap items-center justify-between gap-1.5 rounded border border-[#d8dee6] bg-white px-2.5 py-1.5 text-[11px] text-[#475569]">
                <span>
                  Rate:{" "}
                  <span className="font-medium text-[#171717]">
                    ₹{moduleRates.rate.toFixed(2)}
                  </span>{" "}
                  · C2:{" "}
                  <span className="font-medium text-[#047857]">
                    ₹{moduleRates.c2Rate.toFixed(2)}
                  </span>
                </span>
                <span className="text-[#64748b]">
                  {gstEnabled
                    ? stationType === "Local"
                      ? `CGST ${settings.gst.cgstPercent}% + SGST ${settings.gst.sgstPercent}%`
                      : `IGST ${settings.gst.igstPercent}%`
                    : "GST Off"}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* 3. Product / Item Entry Strip (Navy Header Labels + Soft Mint Inputs matching ERP design) */}
        <section
          ref={itemEntrySectionRef}
          className="shrink-0 border-b border-[#94a3b8] bg-white px-3 py-1.5"
        >
          <div className="grid grid-cols-2 items-end gap-1.5 sm:grid-cols-6 lg:grid-cols-12">
            {/* C2 Checkbox */}
            <div className="flex h-7 items-center gap-1 lg:col-span-1">
              <label className="flex h-7 w-full cursor-pointer items-center justify-center gap-1 rounded-sm border border-[#cbd5e1] bg-[#f8fafc] px-1.5 text-[11.5px] font-medium text-[#1e3a8a] hover:bg-[#edf9ee]">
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
            </div>

            {/* Product Name */}
            <div className="col-span-2 flex flex-col gap-0.5 lg:col-span-3">
              <label
                htmlFor="hb-prod"
                className="text-center text-[11px] font-medium text-[#1e3a8a]"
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
                compact
                triggerClassName="border-[#9ab59f] bg-[#edf9ee] hover:border-[#18a957]"
                disabled={isSaving}
              />
            </div>

            {/* Request No */}
            <div className="flex flex-col gap-0.5 lg:col-span-1">
              <label
                htmlFor="hb-req"
                className="text-center text-[11px] font-medium text-[#1e3a8a]"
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
                className="h-7 rounded-sm border border-[#9ab59f] bg-[#edf9ee] px-1.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:bg-white focus:outline-none"
              />
            </div>

            {/* Rec Weight */}
            <div className="flex flex-col gap-0.5 lg:col-span-1">
              <label
                htmlFor="hb-wt"
                className="text-center text-[11px] font-medium text-[#1e3a8a]"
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
                className="h-7 rounded-sm border border-[#9ab59f] bg-[#edf9ee] px-1.5 text-right text-[12px] text-[#171717] placeholder:text-[#78927d] focus:border-[#18a957] focus:bg-white focus:outline-none"
              />
            </div>

            {/* Rec Pieces */}
            <div className="flex flex-col gap-0.5 lg:col-span-1">
              <label
                htmlFor="hb-pcs"
                className="text-center text-[11px] font-medium text-[#1e3a8a]"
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
                placeholder="Pcs"
                disabled={isSaving}
                className="h-7 rounded-sm border border-[#9ab59f] bg-[#edf9ee] px-1.5 text-right text-[12px] text-[#171717] placeholder:text-[#78927d] focus:border-[#18a957] focus:bg-white focus:outline-none"
              />
            </div>

            {/* Rejected Pcs */}
            <div className="flex flex-col gap-0.5 lg:col-span-1">
              <label
                htmlFor="hb-rej"
                className="text-center text-[11px] font-medium text-[#1e3a8a]"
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
                placeholder="Rej"
                disabled={isSaving}
                className="h-7 rounded-sm border border-[#9ab59f] bg-[#edf9ee] px-1.5 text-right text-[12px] text-[#171717] placeholder:text-[#78927d] focus:border-[#18a957] focus:bg-white focus:outline-none"
              />
            </div>

            {/* Rate */}
            <div className="flex flex-col gap-0.5 lg:col-span-1">
              <label
                htmlFor="hb-rate"
                className="text-center text-[11px] font-medium text-[#1e3a8a]"
              >
                Rate
              </label>
              <input
                id="hb-rate"
                type="text"
                value={itemDraft.rate}
                readOnly
                disabled
                tabIndex={-1}
                placeholder="0.00"
                className="h-7 cursor-not-allowed rounded-sm border border-[#9ab59f] bg-[#e3f3e6] px-1.5 text-right text-[12px] font-medium text-[#334155] focus:outline-none"
              />
            </div>

            {/* Amount */}
            <div className="flex flex-col gap-0.5 lg:col-span-1">
              <label
                htmlFor="hb-amt"
                className="text-center text-[11px] font-medium text-[#1e3a8a]"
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
                placeholder="Amt"
                disabled={isSaving}
                className="h-7 rounded-sm border border-[#9ab59f] bg-[#edf9ee] px-1.5 text-right text-[12px] font-medium text-[#171717] placeholder:text-[#78927d] focus:border-[#18a957] focus:bg-white focus:outline-none"
              />
            </div>

            {/* HSN Code + Add Button */}
            <div className="col-span-2 flex items-end gap-1 lg:col-span-2">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <label
                  htmlFor="hb-hsn"
                  className="text-center text-[11px] font-medium text-[#1e3a8a]"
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
                  className="h-7 w-full rounded-sm border border-[#9ab59f] bg-[#edf9ee] px-1.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:bg-white focus:outline-none"
                />
              </div>

              <button
                type="button"
                onClick={handleAddItem}
                disabled={isSaving}
                className={`inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-sm px-3 text-[11.5px] font-medium text-white transition-colors disabled:opacity-60 ${
                  editingItemId
                    ? "bg-[#2563eb] hover:bg-[#1d4ed8]"
                    : "bg-[#18a957] hover:bg-[#14904a]"
                }`}
              >
                {editingItemId ? "Update" : "+ Add"}
              </button>
              {editingItemId && (
                <button
                  type="button"
                  onClick={handleCancelEditItem}
                  disabled={isSaving}
                  className="inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-sm border border-[#94a3b8] bg-white px-2 text-[11px] font-medium text-[#334155] transition-colors hover:bg-[#f1f5f9] disabled:opacity-60"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        </section>

        {/* 4. Product Details Grid (Fills remaining viewport height cleanly with internal scroll!) */}
        <section className="flex min-h-[120px] flex-1 flex-col overflow-hidden border-b border-[#94a3b8] bg-[#949aa4]/45">
          <div className="flex-1 overflow-auto">
            <table className="w-full min-w-[820px] border-collapse text-left">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-[#6ba1c7] bg-gradient-to-b from-[#9bd0ef] to-[#7cbbe3] text-[11.5px] font-medium text-[#142d4c]">
                  <th className="w-12 border-r border-[#6ba1c7]/70 px-2.5 py-1.5">
                    Sno
                  </th>
                  <th className="border-r border-[#6ba1c7]/70 px-2.5 py-1.5">
                    Product Name
                  </th>
                  <th className="border-r border-[#6ba1c7]/70 px-2.5 py-1.5">
                    Request No
                  </th>
                  <th className="border-r border-[#6ba1c7]/70 px-2.5 py-1.5 text-right">
                    Received Wt
                  </th>
                  <th className="border-r border-[#6ba1c7]/70 px-2.5 py-1.5 text-right">
                    Received Pcs
                  </th>
                  <th className="border-r border-[#6ba1c7]/70 px-2.5 py-1.5 text-right">
                    Rejected Pcs
                  </th>
                  <th className="border-r border-[#6ba1c7]/70 px-2.5 py-1.5 text-right">
                    Rate
                  </th>
                  <th className="border-r border-[#6ba1c7]/70 px-2.5 py-1.5 text-right">
                    Amount
                  </th>
                  <th className="border-r border-[#6ba1c7]/70 px-2.5 py-1.5">
                    HSN Code
                  </th>
                  <th className="w-20 px-2 py-1.5 text-center">Action</th>
                </tr>
              </thead>
              <tbody>
                {billItems.length === 0 ? (
                  <tr className="bg-white/90">
                    <td
                      colSpan={10}
                      className="border-b border-[#cbd5e1] px-4 py-3 text-center text-[12px] text-[#64748b]"
                    >
                      Select Product Name above, fill Weight / Pieces, and press
                      Enter on C2 (or click + Add) to add items.
                    </td>
                  </tr>
                ) : (
                  billItems.map((row, idx) => (
                    <tr
                      key={row.id}
                      className={`border-b border-[#cbd5e1] transition-colors ${
                        editingItemId === row.id
                          ? "bg-[#e0f2fe]"
                          : "bg-white hover:bg-[#f8fafc]"
                      }`}
                    >
                      <td className="border-r border-[#cbd5e1] bg-[#d8eefb]/60 px-2.5 py-1 text-[11.5px] font-medium text-[#334155]">
                        {idx + 1}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-[12px] font-medium text-[#171717]">
                        {row.productName}
                        {row.c2 && (
                          <span className="ml-1.5 rounded border border-[#bbf7d0] bg-[#ecfdf5] px-1.5 py-0.5 text-[10px] font-medium text-[#047857]">
                            C2
                          </span>
                        )}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-[12px] text-[#334155]">
                        {row.requestNo || "—"}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-right text-[12px] tabular-nums text-[#171717]">
                        {row.recWeight.toFixed(3)}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-right text-[12px] tabular-nums text-[#171717]">
                        {row.recPieces}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-right text-[12px] tabular-nums text-[#171717]">
                        {row.rejectedPcs}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-right text-[12px] tabular-nums text-[#334155]">
                        {row.rate.toFixed(2)}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-right text-[12px] font-medium tabular-nums text-[#171717]">
                        {row.amount.toFixed(2)}
                      </td>
                      <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-[12px] text-[#334155]">
                        {row.hsnCode || "—"}
                      </td>
                      <td className="px-2 py-0.5 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <EditActionButton
                            allowAllUsers
                            onClick={() => handleEditItem(row)}
                            label={`Edit ${row.productName}`}
                          />
                          <DeleteActionButton
                            allowAllUsers
                            onClick={() => handleRemoveItem(row.id)}
                            label={`Remove ${row.productName}`}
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

        {/* 5. Bank Details | 6. Received Summary & UPI | 7. Tax & Net Amount */}
        <section className="shrink-0 bg-[#f4f4f5] px-3 py-2">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
            {/* 5. Bank Details Frame */}
            <div className="rounded border border-[#cbd5e1] bg-[#f8f9fa] px-2.5 py-1.5 lg:col-span-4">
              <div className="mb-1 flex items-center justify-between border-b border-[#e2e8f0] pb-0.5">
                <span className="text-[11px] font-medium text-[#334155]">
                  Bank Details
                </span>
                <Link
                  href="/utilities/settings"
                  className="text-[10.5px] font-medium text-[#047857] hover:underline"
                >
                  Edit in Settings
                </Link>
              </div>
              <div className="grid grid-cols-1 gap-y-1 text-[11.5px]">
                <div className="flex items-center gap-2">
                  <span className="w-24 shrink-0 text-[#475569]">
                    Company Name
                  </span>
                  <div className="h-6 flex-1 truncate rounded-sm border border-[#cbd5e1] bg-white px-2 leading-6 font-medium text-[#171717]">
                    {settings.bank.companyName || "—"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-24 shrink-0 text-[#475569]">Place</span>
                  <div className="h-6 flex-1 truncate rounded-sm border border-[#cbd5e1] bg-white px-2 leading-6 text-[#171717]">
                    {settings.bank.place || "—"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-24 shrink-0 text-[#475569]">Bank Name</span>
                  <div className="h-6 flex-1 truncate rounded-sm border border-[#cbd5e1] bg-white px-2 leading-6 text-[#171717]">
                    {settings.bank.bankName || "—"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-24 shrink-0 text-[#475569]">Branch</span>
                  <div className="h-6 flex-1 truncate rounded-sm border border-[#cbd5e1] bg-white px-2 leading-6 text-[#171717]">
                    {settings.bank.branch || "—"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-24 shrink-0 text-[#475569]">Bank A/C</span>
                  <div className="h-6 flex-1 truncate rounded-sm border border-[#cbd5e1] bg-white px-2 leading-6 text-[#171717]">
                    {settings.bank.bankAccount || "—"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-24 shrink-0 text-[#475569]">
                    IFSC Code
                  </span>
                  <div className="h-6 flex-1 truncate rounded-sm border border-[#cbd5e1] bg-white px-2 leading-6 text-[#171717]">
                    {settings.bank.ifscCode || "—"}
                  </div>
                </div>
              </div>
            </div>

            {/* 6. Received Summary + UPI No + GST Toggle + In Words */}
            <div className="flex flex-col justify-between gap-2 lg:col-span-4">
              {/* Received Wt / Pcs / Rejected Pcs Boxes */}
              <div className="grid grid-cols-3 gap-1.5">
                <div>
                  <div className="mb-0.5 text-center text-[11px] font-medium text-[#171717]">
                    Received Wt
                  </div>
                  <div className="flex h-7 items-center justify-center rounded-sm border border-[#cbd5e1] bg-white px-2 text-[12.5px] font-medium tabular-nums text-[#171717]">
                    {summary.totalRecWeight.toFixed(3)}
                  </div>
                </div>
                <div>
                  <div className="mb-0.5 text-center text-[11px] font-medium text-[#171717]">
                    Received Pcs
                  </div>
                  <div className="flex h-7 items-center justify-center rounded-sm border border-[#cbd5e1] bg-white px-2 text-[12.5px] font-medium tabular-nums text-[#171717]">
                    {summary.totalRecPieces}
                  </div>
                </div>
                <div>
                  <div className="mb-0.5 text-center text-[11px] font-medium text-[#171717]">
                    Rejected Pcs
                  </div>
                  <div className="flex h-7 items-center justify-center rounded-sm border border-[#cbd5e1] bg-white px-2 text-[12.5px] font-medium tabular-nums text-[#171717]">
                    {summary.totalRejectedPcs}
                  </div>
                </div>
              </div>

              {/* UPI No + GST Checkbox */}
              <div className="flex items-end justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="mb-0.5 text-[11px] font-medium text-[#171717]">
                    UPI No :-
                  </div>
                  <div className="h-6.5 truncate rounded-sm border border-[#cbd5e1] bg-white px-2 leading-6.5 text-[12px] text-[#171717]">
                    {settings.bank.upiNo || "—"}
                  </div>
                </div>

                <label className="flex h-6.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-sm border border-[#cbd5e1] bg-white px-2.5 text-[12px] font-medium text-[#171717]">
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

              {/* In Words */}
              <div className="flex items-center gap-2">
                <label
                  htmlFor="hb-inwords"
                  className="shrink-0 text-[11.5px] font-medium text-[#1e3a8a]"
                >
                  In Words :
                </label>
                <input
                  id="hb-inwords"
                  type="text"
                  value={effectiveInWords}
                  onChange={(e) => setCustomInWords(e.target.value)}
                  disabled={isSaving}
                  className="h-6.5 min-w-0 flex-1 rounded-sm border border-[#cbd5e1] bg-white px-2 text-[11.5px] text-[#1e3a8a] focus:border-[#18a957] focus:outline-none"
                />
              </div>
            </div>

            {/* 7. Tax & Amount Details Panel */}
            <div className="flex flex-col justify-between gap-1.5 lg:col-span-4">
              <div className="space-y-1 rounded border border-[#cbd5e1] bg-[#f8f9fa] p-2">
                <div className="flex items-center gap-2">
                  <span className="flex w-36 shrink-0 items-center gap-1 text-[11.5px] font-medium text-[#b91c1c]">
                    <span className="text-[10px]">&#9654;</span>
                    <span>Amount Before Tax</span>
                  </span>
                  <div className="flex h-6.5 flex-1 items-center justify-end rounded-sm border border-[#cbd5e1] bg-white px-2 text-[12px] font-medium tabular-nums text-[#171717]">
                    {summary.amountBeforeTax.toFixed(2)}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="w-36 shrink-0 pl-3.5 text-[11.5px] font-medium text-[#171717]">
                    CGST {settings.gst.cgstPercent}%
                  </span>
                  <div className="flex h-6 flex-1 items-center justify-end rounded-sm border border-[#cbd5e1] bg-white px-2 text-[12px] tabular-nums text-[#171717]">
                    {summary.cgstAmount.toFixed(2)}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="w-36 shrink-0 pl-3.5 text-[11.5px] font-medium text-[#171717]">
                    SGST {settings.gst.sgstPercent}%
                  </span>
                  <div className="flex h-6 flex-1 items-center justify-end rounded-sm border border-[#cbd5e1] bg-white px-2 text-[12px] tabular-nums text-[#171717]">
                    {summary.sgstAmount.toFixed(2)}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="w-36 shrink-0 pl-3.5 text-[11.5px] font-medium text-[#171717]">
                    IGST {settings.gst.igstPercent}%
                  </span>
                  <div className="flex h-6 flex-1 items-center justify-end rounded-sm border border-[#cbd5e1] bg-white px-2 text-[12px] tabular-nums text-[#171717]">
                    {summary.igstAmount.toFixed(2)}
                  </div>
                </div>
              </div>

              {/* Net Amount Highlighted Row */}
              <div className="flex items-center gap-2 rounded border border-[#94a3b8] bg-white px-2 py-1.5">
                <span className="flex w-36 shrink-0 items-center gap-1 text-[12px] font-medium text-[#b91c1c]">
                  <span className="text-[10px]">&#9654;</span>
                  <span>Net Amount</span>
                </span>
                <div className="flex h-7 flex-1 items-center justify-end rounded-sm border border-[#86efac] bg-[#edf9ee] px-2.5 text-[14px] font-medium tabular-nums text-[#047857]">
                  ₹ {summary.netAmount.toFixed(2)}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Bottom Action Bar: Narration + Print Options + Save / Save & Print */}
        <section className="shrink-0 border-t border-[#cbd5e1] bg-[#e9eaed] px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-[220px] flex-1 items-center gap-2">
              <label
                htmlFor="hb-narration"
                className="shrink-0 text-[12px] font-medium text-[#171717]"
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
                className="h-7 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[12px]">
              <label className="flex cursor-pointer items-center gap-1 text-[#171717]">
                <input
                  type="radio"
                  name="printOption"
                  value="with_ref_pcs"
                  checked={printOption === "with_ref_pcs"}
                  onChange={() => setPrintOption("with_ref_pcs")}
                  disabled={isSaving}
                  className="h-3.5 w-3.5 accent-[#18a957]"
                />
                <span>1 With Rej Pcs</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1 text-[#171717]">
                <input
                  type="radio"
                  name="printOption"
                  value="without_ref_pcs"
                  checked={printOption === "without_ref_pcs"}
                  onChange={() => setPrintOption("without_ref_pcs")}
                  disabled={isSaving}
                  className="h-3.5 w-3.5 accent-[#18a957]"
                />
                <span>2 Without Rej Pcs</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1 font-medium text-[#b91c1c]">
                <input
                  type="checkbox"
                  checked={printPdf}
                  onChange={(e) => setPrintPdf(e.target.checked)}
                  disabled={isSaving}
                  className="h-3.5 w-3.5 accent-[#b91c1c]"
                />
                <span>3 PDF</span>
              </label>

              {editingBillId && (
                <label className="flex cursor-pointer items-center gap-1 font-medium text-[#991b1b]">
                  <input
                    type="checkbox"
                    checked={cancelled}
                    onChange={(e) => setCancelled(e.target.checked)}
                    disabled={isSaving}
                    className="h-3.5 w-3.5 accent-[#991b1b]"
                  />
                  <span>Cancelled</span>
                </label>
              )}

              <div className="flex items-center gap-1.5 pl-1">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex h-8 cursor-pointer items-center justify-center rounded border border-[#94a3b8] bg-[#f8fafc] px-5 text-[12.5px] font-medium text-[#171717] shadow-2xs transition-colors hover:bg-white disabled:opacity-60"
                >
                  {isSaving ? "Saving..." : editingBillId ? "Update" : "Save"}
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => void handleSaveBill(true)}
                  className="inline-flex h-8 cursor-pointer items-center justify-center rounded border border-[#14904a] bg-[#18a957] px-5 text-[12.5px] font-medium text-white shadow-2xs transition-colors hover:bg-[#14904a] disabled:opacity-60"
                >
                  {isSaving
                    ? "Saving..."
                    : editingBillId
                      ? "Update & Print"
                      : "Save & Print"}
                </button>
              </div>
            </div>
          </div>
        </section>
      </form>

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
          if (returnToRegisterAfterPrintRef.current) {
            returnToRegisterAfterPrintRef.current = false;
            router.push("/views/hallmarking-bill-reg");
            return;
          }
          requestAnimationFrame(() => firstFieldRef.current?.focus());
        }}
      />
    </>
  );
}
