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
  DEFAULT_INFO_SETTINGS,
  fetchBusinessSettings,
  type AllBusinessSettings,
} from "@/lib/settings";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { NumberInput } from "@/components/NumberInput";
import { useToast } from "@/components/ToastProvider";
import type { CustomerPartyOption } from "@/components/QuickNewPartyModal";
import type { PrintableTestCertificateBill } from "@/components/TestCertificateBillPrintModal";

const QuickNewPartyModal = dynamic(
  () =>
    import("@/components/QuickNewPartyModal").then(
      (m) => m.QuickNewPartyModal
    ),
  { ssr: false }
);

const TestCertificateBillPrintModal = dynamic(
  () =>
    import("@/components/TestCertificateBillPrintModal").then(
      (m) => m.TestCertificateBillPrintModal
    ),
  { ssr: false }
);

const INITIAL_SETTINGS: AllBusinessSettings = {
  info: DEFAULT_INFO_SETTINGS,
  gst: DEFAULT_GST_SETTINGS,
  bank: DEFAULT_BANK_SETTINGS,
  hasSavedGst: false,
};

function formatBillNo(seq: number): string {
  return `TC-${String(seq).padStart(4, "0")}`;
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

function getNowDateTimeIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const hh = String(now.getHours()).padStart(2, "0");
  const min = String(now.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${d}T${hh}:${min}`;
}

function splitDateTimeDisplay(raw: string): { date: string; time: string } {
  if (!raw) return { date: "—", time: "—" };
  const [datePart, timePart] = raw.split("T");
  let dateLabel = "—";
  if (datePart) {
    const parts = datePart.split("-").map(Number);
    if (parts.length === 3 && !parts.some(Number.isNaN)) {
      dateLabel = new Intl.DateTimeFormat("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(new Date(parts[0], parts[1] - 1, parts[2]));
    }
  }
  let timeLabel = "—";
  if (timePart) {
    const [hStr, mStr] = timePart.split(":");
    const h24 = Number(hStr);
    const min = Number(mStr);
    if (!Number.isNaN(h24) && !Number.isNaN(min)) {
      const meridiem = h24 >= 12 ? "PM" : "AM";
      const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
      timeLabel = `${String(h12).padStart(2, "0")}:${String(min).padStart(
        2,
        "0"
      )} ${meridiem}`;
    }
  }
  return { date: dateLabel, time: timeLabel };
}

export function TestCertificateBillModule() {
  const toast = useToast();

  // Reference data
  const [cities, setCities] = useState<string[]>([]);
  const [states, setStates] = useState<string[]>([]);
  const [customers, setCustomers] = useState<CustomerPartyOption[]>([]);
  const [settings, setSettings] =
    useState<AllBusinessSettings>(INITIAL_SETTINGS);

  // 1. Bill Details
  const [billSequence, setBillSequence] = useState(1);
  const [billNo, setBillNo] = useState(formatBillNo(1));
  const [billDate, setBillDate] = useState("");

  // 2. Customer Details
  const [selectedCity, setSelectedCity] = useState("");
  const [selectedPartyId, setSelectedPartyId] = useState("");
  const [partyName, setPartyName] = useState("");
  const [address, setAddress] = useState("");
  const [bisLicense, setBisLicense] = useState("");
  const [mobileNo, setMobileNo] = useState("");
  const [gstin, setGstin] = useState("");
  const [stateName, setStateName] = useState("");
  const [partyCode, setPartyCode] = useState("");
  const [isLocal, setIsLocal] = useState(true);

  // 3. Assaying / Service Details
  const [totalWeight, setTotalWeight] = useState("");
  const [logoMark, setLogoMark] = useState("");
  const [lmRate, setLmRate] = useState("");
  const [logoMarkNote, setLogoMarkNote] = useState("");
  const [logoMarkAmount, setLogoMarkAmount] = useState("");
  const [photos, setPhotos] = useState("");
  const [photoRate, setPhotoRate] = useState("");
  const [photosAmount, setPhotosAmount] = useState("");

  // 4. Bank Details
  const [bankCompanyName, setBankCompanyName] = useState("");
  const [bankPlace, setBankPlace] = useState("");
  const [bankName, setBankName] = useState("");
  const [bankBranch, setBankBranch] = useState("");
  const [bankAccount, setBankAccount] = useState("");
  const [ifscCode, setIfscCode] = useState("");

  // 5. Payment / GST Details
  const [upiNo, setUpiNo] = useState("");
  const [gstEnabled, setGstEnabled] = useState(true);
  const [cgstPercent, setCgstPercent] = useState("");
  const [sgstPercent, setSgstPercent] = useState("");
  const [igstPercent, setIgstPercent] = useState("");

  // 6. Additional Details
  const [narration, setNarration] = useState("");
  const [customInWords, setCustomInWords] = useState<string | null>(null);
  const [printPdf, setPrintPdf] = useState(false);

  // 7. Date and Time Information
  const [dateTime, setDateTime] = useState("");

  // UI state
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [newPartyOpen, setNewPartyOpen] = useState(false);
  const [printInvoice, setPrintInvoice] =
    useState<PrintableTestCertificateBill | null>(null);

  const firstFieldRef = useRef<HTMLInputElement>(null);
  const pendingFocusFirstRef = useRef(false);
  const isSubmittingRef = useRef(false);

  const applySettingsToForm = (biz: AllBusinessSettings) => {
    setBankCompanyName(biz.bank.companyName);
    setBankPlace(biz.bank.place);
    setBankName(biz.bank.bankName);
    setBankBranch(biz.bank.branch);
    setBankAccount(biz.bank.bankAccount);
    setIfscCode(biz.bank.ifscCode);
    setUpiNo(biz.bank.upiNo);
    if (biz.hasSavedGst) {
      setCgstPercent(String(biz.gst.cgstPercent));
      setSgstPercent(String(biz.gst.sgstPercent));
      setIgstPercent(String(biz.gst.igstPercent));
    }
  };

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
      fetchBusinessSettings(),
      serverGetDocs(
        query(
          collection(db, "testCertificateBills"),
          orderBy("createdAt", "desc"),
          limit(1)
        ),
        "testCertificateBills:latestSeq"
      ),
    ])
      .then(
        async ([
          citiesSnap,
          statesSnap,
          customersSnap,
          bizSettings,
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
          setStates(
            Array.from(
              new Set(
                statesSnap.docs
                  .map((d) => String(d.data().stateName ?? "").trim())
                  .filter(Boolean)
              )
            )
          );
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

          setSettings(bizSettings);
          applySettingsToForm(bizSettings);

          const latestSeqRaw = latestBillSnap.docs[0]?.data()?.billSequence;
          let nextSeq = 1;
          if (!latestBillSnap.empty) {
            if (typeof latestSeqRaw === "number" && Number.isFinite(latestSeqRaw)) {
              nextSeq = latestSeqRaw + 1;
            } else {
              const countSnap = await serverGetCount(
                collection(db, "testCertificateBills"),
                "testCertificateBills:countFallback"
              );
              nextSeq = countSnap.data().count + 1;
            }
          }
          if (!active) return;
          setBillSequence(nextSeq);
          setBillNo(formatBillNo(nextSeq));
          setBillDate((prev) => prev || getTodayIso());
          setDateTime((prev) => prev || getNowDateTimeIso());
          setIsLoading(false);
        }
      )
      .catch((err: unknown) => {
        if (!active) return;
        setBillDate((prev) => prev || getTodayIso());
        setDateTime((prev) => prev || getNowDateTimeIso());
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Test Certificate Bill data."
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

  const applySelectedCustomer = (customer: CustomerPartyOption) => {
    setSelectedPartyId(customer.id);
    setPartyName(customer.name);
    if (customer.city) setSelectedCity(customer.city);
    setAddress(customer.address);
    setBisLicense(customer.bisLicensee);
    setMobileNo(customer.mobileNo || customer.mobileNo2);
    setGstin(customer.gstin);
    setStateName(customer.state);
    setPartyCode(customer.id.slice(0, 8).toUpperCase());
    setIsLocal(customer.stationType === "Local");
    // Re-sync bank details from saved settings on customer select
    applySettingsToForm(settings);
    setCustomInWords(null);
  };

  const handlePartyChange = (customerId: string) => {
    if (!customerId) {
      setSelectedPartyId("");
      setPartyName("");
      setAddress("");
      setBisLicense("");
      setMobileNo("");
      setGstin("");
      setStateName("");
      setPartyCode("");
      setIsLocal(true);
      return;
    }
    const found = customers.find((c) => c.id === customerId);
    if (found) {
      applySelectedCustomer(found);
    }
  };

  const handleLogoMarkChange = (nextLogoMark: string) => {
    setLogoMark(nextLogoMark);
    setCustomInWords(null);
    const qty = Number(nextLogoMark);
    const rate = Number(lmRate);
    if (
      nextLogoMark.trim() !== "" &&
      lmRate.trim() !== "" &&
      !Number.isNaN(qty) &&
      !Number.isNaN(rate)
    ) {
      setLogoMarkAmount((qty * rate).toFixed(2));
    }
  };

  const handleLmRateChange = (nextRate: string) => {
    setLmRate(nextRate);
    setCustomInWords(null);
    const qty = Number(logoMark);
    const rate = Number(nextRate);
    if (
      logoMark.trim() !== "" &&
      nextRate.trim() !== "" &&
      !Number.isNaN(qty) &&
      !Number.isNaN(rate)
    ) {
      setLogoMarkAmount((qty * rate).toFixed(2));
    }
  };

  const handlePhotosChange = (nextPhotos: string) => {
    setPhotos(nextPhotos);
    setCustomInWords(null);
    const qty = Number(nextPhotos);
    const rate = Number(photoRate);
    if (
      nextPhotos.trim() !== "" &&
      photoRate.trim() !== "" &&
      !Number.isNaN(qty) &&
      !Number.isNaN(rate)
    ) {
      setPhotosAmount((qty * rate).toFixed(2));
    }
  };

  const handlePhotoRateChange = (nextRate: string) => {
    setPhotoRate(nextRate);
    setCustomInWords(null);
    const qty = Number(photos);
    const rate = Number(nextRate);
    if (
      photos.trim() !== "" &&
      nextRate.trim() !== "" &&
      !Number.isNaN(qty) &&
      !Number.isNaN(rate)
    ) {
      setPhotosAmount((qty * rate).toFixed(2));
    }
  };

  const totals = useMemo(() => {
    const lmAmt = roundTwo(Number(logoMarkAmount || 0));
    const phAmt = roundTwo(Number(photosAmount || 0));
    const grossAmount = roundTwo(
      (Number.isNaN(lmAmt) ? 0 : lmAmt) + (Number.isNaN(phAmt) ? 0 : phAmt)
    );

    const cgstPct = Number(cgstPercent || 0);
    const sgstPct = Number(sgstPercent || 0);
    const igstPct = Number(igstPercent || 0);

    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;

    if (gstEnabled) {
      if (isLocal) {
        cgstAmount = roundTwo((grossAmount * cgstPct) / 100);
        sgstAmount = roundTwo((grossAmount * sgstPct) / 100);
      } else {
        igstAmount = roundTwo((grossAmount * igstPct) / 100);
      }
    }

    const finalAmount = roundTwo(
      grossAmount + cgstAmount + sgstAmount + igstAmount
    );

    return {
      grossAmount,
      cgstPct,
      sgstPct,
      igstPct,
      cgstAmount,
      sgstAmount,
      igstAmount,
      finalAmount,
      autoInWords: amountToIndianWords(finalAmount),
    };
  }, [
    cgstPercent,
    gstEnabled,
    igstPercent,
    isLocal,
    logoMarkAmount,
    photosAmount,
    sgstPercent,
  ]);

  const effectiveInWords = customInWords ?? totals.autoInWords;
  const dateTimePreview = splitDateTimeDisplay(dateTime);

  const resetForm = (nextSeq: number) => {
    setBillSequence(nextSeq);
    setBillNo(formatBillNo(nextSeq));
    setBillDate(getTodayIso());
    setDateTime(getNowDateTimeIso());

    setSelectedCity("");
    setSelectedPartyId("");
    setPartyName("");
    setAddress("");
    setBisLicense("");
    setMobileNo("");
    setGstin("");
    setStateName("");
    setPartyCode("");
    setIsLocal(true);

    setTotalWeight("");
    setLogoMark("");
    setLmRate("");
    setLogoMarkNote("");
    setLogoMarkAmount("");
    setPhotos("");
    setPhotoRate("");
    setPhotosAmount("");

    applySettingsToForm(settings);
    setGstEnabled(true);
    setNarration("");
    setCustomInWords(null);
    setPrintPdf(false);
  };

  const handleSaveBill = async (shouldPrint: boolean) => {
    if (isSubmittingRef.current) return;
    if (!billNo.trim()) {
      toast.error("Bill No. is required.");
      firstFieldRef.current?.focus();
      return;
    }
    if (!billDate) {
      toast.error("Please select a Bill Date.");
      return;
    }
    if (!partyName.trim()) {
      toast.error("Please select a Party Name.");
      return;
    }
    if (totals.grossAmount <= 0) {
      toast.error("Please enter Logo Mark or Photos amount before saving.");
      return;
    }

    const printable: PrintableTestCertificateBill = {
      billNo: billNo.trim(),
      billDate,
      dateTime,
      partyName: partyName.trim(),
      partyCode: partyCode.trim(),
      city: selectedCity.trim(),
      state: stateName.trim(),
      address: address.trim(),
      bisLicense: bisLicense.trim(),
      mobileNo: mobileNo.trim(),
      gstin: gstin.trim().toUpperCase(),
      isLocal,
      totalWeight: Number(totalWeight || 0),
      logoMark: logoMark.trim(),
      lmRate: Number(lmRate || 0),
      logoMarkNote: logoMarkNote.trim(),
      logoMarkAmount: roundTwo(Number(logoMarkAmount || 0)),
      photos: Number(photos || 0),
      photoRate: Number(photoRate || 0),
      photosAmount: roundTwo(Number(photosAmount || 0)),
      bankCompanyName: bankCompanyName.trim(),
      bankPlace: bankPlace.trim(),
      bankName: bankName.trim(),
      bankBranch: bankBranch.trim(),
      bankAccount: bankAccount.trim(),
      ifscCode: ifscCode.trim().toUpperCase(),
      upiNo: upiNo.trim(),
      grossAmount: totals.grossAmount,
      gstEnabled,
      cgstPercent: totals.cgstPct,
      sgstPercent: totals.sgstPct,
      igstPercent: totals.igstPct,
      cgstAmount: totals.cgstAmount,
      sgstAmount: totals.sgstAmount,
      igstAmount: totals.igstAmount,
      finalAmount: totals.finalAmount,
      inWords: effectiveInWords,
      narration: narration.trim(),
      printPdf,
    };

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      await serverAddDoc(
        collection(db, "testCertificateBills"),
        {
          ...printable,
          billSequence,
          partyId: selectedPartyId,
          businessInfo: settings.info,
          businessGstNumber: settings.gst.gstNumber,
          createdAt: Timestamp.now(),
        },
        "testCertificateBills:create"
      );

      const nextSeq = billSequence + 1;
      resetForm(nextSeq);
      toast.success(`Test Certificate Bill ${printable.billNo} saved.`);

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
        err instanceof Error
          ? err.message
          : "Failed to save Test Certificate Bill."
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

    event.preventDefault();
    focusNextFormControl(target);
  };

  const [isRefreshing, setIsRefreshing] = useState(false);

  const handleRefreshBill = async () => {
    setIsRefreshing(true);
    try {
      const [latestBillSnap, bizSettings] = await Promise.all([
        serverGetDocs(
          query(
            collection(db, "testCertificateBills"),
            orderBy("createdAt", "desc"),
            limit(1)
          ),
          "testCertificateBills:refreshSeq"
        ),
        fetchBusinessSettings(),
      ]);

      setSettings(bizSettings);
      applySettingsToForm(bizSettings);

      const latestSeqRaw = latestBillSnap.docs[0]?.data()?.billSequence;
      let nextSeq = 1;
      if (!latestBillSnap.empty) {
        if (typeof latestSeqRaw === "number" && Number.isFinite(latestSeqRaw)) {
          nextSeq = latestSeqRaw + 1;
        } else {
          const countSnap = await serverGetCount(
            collection(db, "testCertificateBills"),
            "testCertificateBills:countRefresh"
          );
          nextSeq = countSnap.data().count + 1;
        }
      }

      resetForm(nextSeq);
      toast.info(`Entry refreshed — Bill No: ${formatBillNo(nextSeq)}`);
      requestAnimationFrame(() => firstFieldRef.current?.focus());
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to refresh entry."
      );
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSaveBill(false);
        }}
        onKeyDown={handleFormKeyDown}
        className="flex flex-1 flex-col bg-[#f1f2f4] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:hidden"
      >
        {/* Top ERP Window Title Bar */}
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
              TEST CERTIFICATE BILL
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={isRefreshing || isSaving}
              onClick={() => void handleRefreshBill()}
              className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#f5d0a9] bg-white px-2.5 text-[11.5px] font-medium text-[#1e293b] shadow-2xs transition-colors hover:bg-[#fff7ed] disabled:opacity-60"
            >
              {isRefreshing ? "Loading..." : "Entry"}
            </button>
            <Link
              href="/views/test-certificate-bill-reg"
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

        {/* Centered Single-Viewport ERP Panel */}
        <div className="flex flex-1 items-start justify-center overflow-y-auto p-2 sm:p-3 lg:items-center lg:overflow-hidden">
          <div className="flex w-full max-w-[980px] flex-col overflow-hidden rounded border border-[#94a3b8] bg-white shadow-sm">
            {/* Top Gray Bill No & Date Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#94a3b8] bg-[#c7c9ce]/75 px-3 py-1.5">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="tc-bill-no"
                  className="text-[12px] font-medium text-[#171717]"
                >
                  Bill No.
                </label>
                <input
                  ref={firstFieldRef}
                  id="tc-bill-no"
                  type="text"
                  value={billNo}
                  onChange={(e) => setBillNo(e.target.value)}
                  placeholder="TC-0001"
                  disabled={isSaving}
                  className="h-7 w-40 rounded-sm border border-[#94a3b8] bg-white px-2.5 text-center text-[13px] font-medium text-[#171717] focus:border-[#18a957] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2">
                <label
                  htmlFor="tc-date"
                  className="text-[12px] font-medium text-[#171717]"
                >
                  Date :
                </label>
                <div className="w-40">
                  <CustomDatePicker
                    id="tc-date"
                    ariaLabel="Bill Date"
                    value={billDate}
                    onChange={setBillDate}
                    placeholder="Select date"
                    compact
                    disabled={isSaving}
                  />
                </div>
              </div>
            </div>

            {/* 2. Customer Details Strip (Plum Labels + Local + Date/Time readout) */}
            <div className="border-b border-[#cbd5e1] bg-[#f4f4f6] px-3 py-2">
              <div className="grid grid-cols-1 gap-2 lg:grid-cols-12">
                {/* Left Party Fields */}
                <div className="grid grid-cols-1 gap-x-2.5 gap-y-1 sm:grid-cols-12 lg:col-span-9">
                  {/* City + New */}
                  <div className="flex items-center gap-2 sm:col-span-12">
                    <label
                      htmlFor="tc-city"
                      className="w-24 shrink-0 text-[11px] font-medium uppercase text-[#7c2378]"
                    >
                      CITY
                    </label>
                    <div className="min-w-0 flex-1 max-w-[400px]">
                      <SearchableSelect
                        id="tc-city"
                        ariaLabel="City"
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

                  {/* Party Name */}
                  <div className="flex items-center gap-2 sm:col-span-12">
                    <label
                      htmlFor="tc-party"
                      className="w-24 shrink-0 text-[11px] font-medium uppercase text-[#7c2378]"
                    >
                      PARTY NAME <span className="text-[#dc2626]">*</span>
                    </label>
                    <div className="min-w-0 flex-1 max-w-[465px]">
                      <SearchableSelect
                        id="tc-party"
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

                  {/* Address */}
                  <div className="flex items-center gap-2 sm:col-span-12">
                    <label
                      htmlFor="tc-address"
                      className="w-24 shrink-0 text-[11px] font-medium uppercase text-[#7c2378]"
                    >
                      ADDRESS
                    </label>
                    <input
                      id="tc-address"
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Address"
                      disabled={isSaving}
                      className="h-6.5 min-w-0 flex-1 max-w-[465px] rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* BIS Licensee */}
                  <div className="flex items-center gap-2 sm:col-span-12">
                    <label
                      htmlFor="tc-bis"
                      className="w-24 shrink-0 text-[11px] font-medium uppercase text-[#7c2378]"
                    >
                      BIS LICENSEE
                    </label>
                    <input
                      id="tc-bis"
                      type="text"
                      value={bisLicense}
                      onChange={(e) => setBisLicense(e.target.value)}
                      placeholder="BIS License No."
                      disabled={isSaving}
                      className="h-6.5 min-w-0 flex-1 max-w-[465px] rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* Mobile No + GSTIN */}
                  <div className="flex items-center gap-2 sm:col-span-6">
                    <label
                      htmlFor="tc-mobile"
                      className="w-24 shrink-0 text-[11px] font-medium uppercase text-[#7c2378]"
                    >
                      MOBILE NO
                    </label>
                    <input
                      id="tc-mobile"
                      type="text"
                      value={mobileNo}
                      onChange={(e) => setMobileNo(e.target.value)}
                      placeholder="Mobile"
                      disabled={isSaving}
                      className="h-6.5 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex items-center gap-2 sm:col-span-6">
                    <label
                      htmlFor="tc-gstin"
                      className="w-12 shrink-0 text-[11px] font-medium uppercase text-[#7c2378]"
                    >
                      GSTIN
                    </label>
                    <input
                      id="tc-gstin"
                      type="text"
                      value={gstin}
                      onChange={(e) => setGstin(e.target.value)}
                      placeholder="GSTIN"
                      maxLength={15}
                      disabled={isSaving}
                      className="h-6.5 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] uppercase text-[#171717] placeholder:normal-case focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* State + Code + LOCAL toggle */}
                  <div className="flex items-center gap-2 sm:col-span-6">
                    <label
                      htmlFor="tc-state"
                      className="w-24 shrink-0 text-[11px] font-medium uppercase text-[#7c2378]"
                    >
                      STATE
                    </label>
                    <input
                      id="tc-state"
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
                      htmlFor="tc-code"
                      className="w-12 shrink-0 text-[11px] font-medium uppercase text-[#7c2378]"
                    >
                      CODE
                    </label>
                    <input
                      id="tc-code"
                      type="text"
                      value={partyCode}
                      onChange={(e) => setPartyCode(e.target.value)}
                      placeholder="Code"
                      disabled={isSaving}
                      className="h-6.5 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                    <label className="flex h-6.5 shrink-0 cursor-pointer items-center gap-1 rounded border border-[#d4d4d8] bg-white px-2 text-[11px] font-medium uppercase text-[#171717]">
                      <input
                        id="tc-local"
                        type="checkbox"
                        checked={isLocal}
                        onChange={(e) => setIsLocal(e.target.checked)}
                        disabled={isSaving}
                        className="h-3.5 w-3.5 accent-[#18a957]"
                      />
                      <span>{isLocal ? "LOCAL" : "OUT STN"}</span>
                    </label>
                  </div>
                </div>

                {/* Right Date & Time Info Block (crimson text matching screenshot) */}
                <div className="flex flex-col justify-between gap-1.5 border-t border-[#e2e8f0] pt-1.5 lg:col-span-3 lg:border-l lg:border-t-0 lg:pl-3 lg:pt-0">
                  <div className="space-y-1 text-[11.5px]">
                    <div className="flex items-center justify-between text-[#991b1b]">
                      <span className="font-medium">Date :</span>
                      <span className="font-medium">{dateTimePreview.date}</span>
                    </div>
                    <div className="flex items-center justify-between text-[#991b1b]">
                      <span className="font-medium">Time :</span>
                      <span className="font-medium">{dateTimePreview.time}</span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-0.5">
                    <label
                      htmlFor="tc-datetime"
                      className="text-[10.5px] font-medium text-[#64748b]"
                    >
                      Adjust Date &amp; Time
                    </label>
                    <CustomDatePicker
                      id="tc-datetime"
                      ariaLabel="Date and Time"
                      value={dateTime}
                      onChange={setDateTime}
                      placeholder="Date & time"
                      showTime
                      compact
                      disabled={isSaving}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 3. Assaying / Service Details (Navy Labels matching screenshot) */}
            <div className="border-b border-[#e2e8f0] bg-white px-3 py-2">
              <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-12">
                {/* Row 1: Total Weight | Logo Mark | LM Rate */}
                <div className="flex items-center gap-2 sm:col-span-4">
                  <label
                    htmlFor="tc-weight"
                    className="w-28 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                  >
                    Total Weight
                  </label>
                  <NumberInput
                    id="tc-weight"
                    maxDecimals={3}
                    value={totalWeight}
                    onValueChange={setTotalWeight}
                    placeholder="Weight"
                    disabled={isSaving}
                    className="h-7 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-right text-[12px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-2 sm:col-span-4">
                  <label
                    htmlFor="tc-logo-mark"
                    className="w-24 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                  >
                    Logo Mark
                  </label>
                  <input
                    id="tc-logo-mark"
                    type="text"
                    value={logoMark}
                    onChange={(e) => handleLogoMarkChange(e.target.value)}
                    placeholder="Qty / mark"
                    disabled={isSaving}
                    className="h-7 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-2 sm:col-span-4">
                  <label
                    htmlFor="tc-lm-rate"
                    className="w-20 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                  >
                    LM Rate
                  </label>
                  <NumberInput
                    id="tc-lm-rate"
                    maxDecimals={2}
                    value={lmRate}
                    onValueChange={handleLmRateChange}
                    placeholder="Rate"
                    disabled={isSaving}
                    className="h-7 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-right text-[12px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                {/* Row 2: Logo Mark Note (wide) | Amount (Logo Mark) */}
                <div className="flex items-center gap-2 sm:col-span-8">
                  <label
                    htmlFor="tc-lm-note"
                    className="w-28 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                  >
                    Logo Mark Note
                  </label>
                  <input
                    id="tc-lm-note"
                    type="text"
                    value={logoMarkNote}
                    onChange={(e) => setLogoMarkNote(e.target.value)}
                    placeholder="Logo mark note"
                    disabled={isSaving}
                    className="h-7 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-2 sm:col-span-4">
                  <label
                    htmlFor="tc-lm-amount"
                    className="w-20 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                  >
                    Amount
                  </label>
                  <NumberInput
                    id="tc-lm-amount"
                    maxDecimals={2}
                    value={logoMarkAmount}
                    onValueChange={(val) => {
                      setLogoMarkAmount(val);
                      setCustomInWords(null);
                    }}
                    placeholder="0.00"
                    disabled={isSaving}
                    className="h-7 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-[#e5e7eb] px-2 text-right text-[12px] font-medium text-[#171717] placeholder:font-normal placeholder:text-[#6b7280] focus:border-[#18a957] focus:bg-white focus:outline-none"
                  />
                </div>

                {/* Row 3: Photos | Photo Rate | Amount (Photos) */}
                <div className="flex items-center gap-2 sm:col-span-4">
                  <label
                    htmlFor="tc-photos"
                    className="w-28 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                  >
                    Photos
                  </label>
                  <NumberInput
                    id="tc-photos"
                    allowDecimal={false}
                    value={photos}
                    onValueChange={handlePhotosChange}
                    placeholder="Count"
                    disabled={isSaving}
                    className="h-7 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-right text-[12px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-2 sm:col-span-4">
                  <label
                    htmlFor="tc-photo-rate"
                    className="w-24 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                  >
                    Photo Rate
                  </label>
                  <NumberInput
                    id="tc-photo-rate"
                    maxDecimals={2}
                    value={photoRate}
                    onValueChange={handlePhotoRateChange}
                    placeholder="Rate"
                    disabled={isSaving}
                    className="h-7 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-right text-[12px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-2 sm:col-span-4">
                  <label
                    htmlFor="tc-photos-amount"
                    className="w-20 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                  >
                    Amount
                  </label>
                  <NumberInput
                    id="tc-photos-amount"
                    maxDecimals={2}
                    value={photosAmount}
                    onValueChange={(val) => {
                      setPhotosAmount(val);
                      setCustomInWords(null);
                    }}
                    placeholder="0.00"
                    disabled={isSaving}
                    className="h-7 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-[#e5e7eb] px-2 text-right text-[12px] font-medium text-[#171717] placeholder:font-normal placeholder:text-[#6b7280] focus:border-[#18a957] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* 4. Bank Details | 5. Payment & GST Totals */}
            <div className="bg-white px-3 py-2">
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
                {/* Left: Bank Details Framed Box */}
                <div className="rounded border border-[#cbd5e1] bg-[#fafafa] px-2.5 py-1.5 lg:col-span-6">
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
                      <label
                        htmlFor="tc-bank-co"
                        className="w-24 shrink-0 text-[#475569]"
                      >
                        Company Name
                      </label>
                      <input
                        id="tc-bank-co"
                        type="text"
                        value={bankCompanyName}
                        onChange={(e) => setBankCompanyName(e.target.value)}
                        disabled={isSaving}
                        className="h-6 min-w-0 flex-1 rounded-sm border border-[#cbd5e1] bg-white px-2 text-[11.5px] font-medium text-[#171717] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="tc-bank-place"
                        className="w-24 shrink-0 text-[#475569]"
                      >
                        Place
                      </label>
                      <input
                        id="tc-bank-place"
                        type="text"
                        value={bankPlace}
                        onChange={(e) => setBankPlace(e.target.value)}
                        disabled={isSaving}
                        className="h-6 min-w-0 flex-1 rounded-sm border border-[#cbd5e1] bg-white px-2 text-[11.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="tc-bank-name"
                        className="w-24 shrink-0 text-[#475569]"
                      >
                        Bank Name
                      </label>
                      <input
                        id="tc-bank-name"
                        type="text"
                        value={bankName}
                        onChange={(e) => setBankName(e.target.value)}
                        disabled={isSaving}
                        className="h-6 min-w-0 flex-1 rounded-sm border border-[#cbd5e1] bg-white px-2 text-[11.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="tc-bank-branch"
                        className="w-24 shrink-0 text-[#475569]"
                      >
                        Branch
                      </label>
                      <input
                        id="tc-bank-branch"
                        type="text"
                        value={bankBranch}
                        onChange={(e) => setBankBranch(e.target.value)}
                        disabled={isSaving}
                        className="h-6 min-w-0 flex-1 rounded-sm border border-[#cbd5e1] bg-white px-2 text-[11.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="tc-bank-ac"
                        className="w-24 shrink-0 text-[#475569]"
                      >
                        Bank A/C
                      </label>
                      <input
                        id="tc-bank-ac"
                        type="text"
                        value={bankAccount}
                        onChange={(e) => setBankAccount(e.target.value)}
                        disabled={isSaving}
                        className="h-6 min-w-0 flex-1 rounded-sm border border-[#cbd5e1] bg-white px-2 text-[11.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="tc-bank-ifsc"
                        className="w-24 shrink-0 text-[#475569]"
                      >
                        IFSC Code
                      </label>
                      <input
                        id="tc-bank-ifsc"
                        type="text"
                        value={ifscCode}
                        onChange={(e) => setIfscCode(e.target.value)}
                        maxLength={15}
                        disabled={isSaving}
                        className="h-6 min-w-0 flex-1 rounded-sm border border-[#cbd5e1] bg-white px-2 text-[11.5px] uppercase text-[#171717] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Right: UPI No + Gross Amount + GST / CGST / SGST / IGST + Final Amount */}
                <div className="flex flex-col justify-between gap-1.5 lg:col-span-6">
                  {/* UPI No */}
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="tc-upi"
                      className="w-28 shrink-0 text-[12px] font-medium text-[#171717]"
                    >
                      UpiNo
                    </label>
                    <input
                      id="tc-upi"
                      type="text"
                      value={upiNo}
                      onChange={(e) => setUpiNo(e.target.value)}
                      placeholder="UPI ID / number"
                      disabled={isSaving}
                      className="h-6.5 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* Gross Amount */}
                  <div className="flex items-center gap-2">
                    <span className="w-28 shrink-0 text-[12px] font-medium text-[#1e3a8a]">
                      Gross Amount :
                    </span>
                    <div className="flex h-6.5 flex-1 items-center justify-end rounded-sm border border-[#b8bec8] bg-[#e5e7eb] px-2 text-[12.5px] font-medium tabular-nums text-[#171717]">
                      {totals.grossAmount.toFixed(2)}
                    </div>
                  </div>

                  {/* GST Checkbox + CGST % */}
                  <div className="flex items-center gap-2">
                    <div className="flex w-28 shrink-0 items-center justify-between gap-1">
                      <label className="flex cursor-pointer items-center gap-1 text-[11.5px] font-medium text-[#171717]">
                        <input
                          id="tc-gst-enabled"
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
                      <span className="text-[11.5px] font-medium text-[#171717]">
                        CGST
                      </span>
                    </div>
                    <div className="flex w-14 shrink-0 items-center gap-0.5">
                      <NumberInput
                        id="tc-cgst-pct"
                        maxDecimals={2}
                        value={cgstPercent}
                        onValueChange={(val) => {
                          setCgstPercent(val);
                          setCustomInWords(null);
                        }}
                        placeholder="9"
                        disabled={isSaving || !gstEnabled}
                        className="h-6 w-full rounded-sm border border-[#b8bec8] bg-white px-1 text-right text-[11.5px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:bg-[#f4f4f5]"
                      />
                      <span className="text-[11px] text-[#52525b]">%</span>
                    </div>
                    <div className="flex h-6.5 flex-1 items-center justify-end rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] tabular-nums text-[#171717]">
                      {totals.cgstAmount.toFixed(2)}
                    </div>
                  </div>

                  {/* SGST % */}
                  <div className="flex items-center gap-2">
                    <span className="w-28 shrink-0 text-right text-[11.5px] font-medium text-[#171717]">
                      SGST
                    </span>
                    <div className="flex w-14 shrink-0 items-center gap-0.5">
                      <NumberInput
                        id="tc-sgst-pct"
                        maxDecimals={2}
                        value={sgstPercent}
                        onValueChange={(val) => {
                          setSgstPercent(val);
                          setCustomInWords(null);
                        }}
                        placeholder="9"
                        disabled={isSaving || !gstEnabled}
                        className="h-6 w-full rounded-sm border border-[#b8bec8] bg-white px-1 text-right text-[11.5px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:bg-[#f4f4f5]"
                      />
                      <span className="text-[11px] text-[#52525b]">%</span>
                    </div>
                    <div className="flex h-6.5 flex-1 items-center justify-end rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] tabular-nums text-[#171717]">
                      {totals.sgstAmount.toFixed(2)}
                    </div>
                  </div>

                  {/* IGST % */}
                  <div className="flex items-center gap-2">
                    <span className="w-28 shrink-0 text-right text-[11.5px] font-medium text-[#171717]">
                      IGST
                    </span>
                    <div className="flex w-14 shrink-0 items-center gap-0.5">
                      <NumberInput
                        id="tc-igst-pct"
                        maxDecimals={2}
                        value={igstPercent}
                        onValueChange={(val) => {
                          setIgstPercent(val);
                          setCustomInWords(null);
                        }}
                        placeholder="18"
                        disabled={isSaving || !gstEnabled}
                        className="h-6 w-full rounded-sm border border-[#b8bec8] bg-white px-1 text-right text-[11.5px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:bg-[#f4f4f5]"
                      />
                      <span className="text-[11px] text-[#52525b]">%</span>
                    </div>
                    <div className="flex h-6.5 flex-1 items-center justify-end rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] tabular-nums text-[#171717]">
                      {totals.igstAmount.toFixed(2)}
                    </div>
                  </div>

                  {/* Final Amount */}
                  <div className="flex items-center gap-2">
                    <span className="w-28 shrink-0 text-[12.5px] font-medium text-[#1e3a8a]">
                      Final Amount :
                    </span>
                    <div className="flex h-7 flex-1 items-center justify-end rounded-sm border border-[#86efac] bg-[#edf9ee] px-2 text-[14px] font-medium tabular-nums text-[#047857]">
                      {totals.finalAmount.toFixed(2)}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* 6. Narration, In Words & PDF Row */}
            <div className="space-y-1.5 border-t border-[#e2e8f0] bg-white px-3 py-2">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="tc-narration"
                  className="w-20 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                >
                  Narration
                </label>
                <input
                  id="tc-narration"
                  type="text"
                  value={narration}
                  onChange={(e) => setNarration(e.target.value)}
                  placeholder="Remarks / narration..."
                  disabled={isSaving}
                  className="h-6.5 min-w-0 flex-1 rounded-sm border border-[#b8bec8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-[220px] flex-1 items-center gap-2">
                  <label
                    htmlFor="tc-inwords"
                    className="w-20 shrink-0 text-[11.5px] font-medium text-[#1e3a8a]"
                  >
                    In Words :
                  </label>
                  <input
                    id="tc-inwords"
                    type="text"
                    value={effectiveInWords}
                    onChange={(e) => setCustomInWords(e.target.value)}
                    disabled={isSaving}
                    className="h-6.5 min-w-0 flex-1 rounded-sm border border-[#cbd5e1] bg-white px-2 text-[11.5px] text-[#1e3a8a] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <label className="flex cursor-pointer items-center gap-1.5 text-[12.5px] font-medium text-[#b91c1c]">
                  <input
                    id="tc-pdf"
                    type="checkbox"
                    checked={printPdf}
                    onChange={(e) => setPrintPdf(e.target.checked)}
                    disabled={isSaving}
                    className="h-3.5 w-3.5 accent-[#b91c1c]"
                  />
                  <span>PDF</span>
                </label>
              </div>
            </div>

            {/* Bottom Sky-Blue Action Footer (Save / Save Print / Cancel) */}
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#6ba1c7] bg-gradient-to-b from-[#9bd0ef] to-[#7cbbe3] px-3 py-2">
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex h-8 cursor-pointer items-center justify-center rounded border border-[#64748b] bg-[#f8fafc] px-5 text-[12.5px] font-medium text-[#171717] shadow-2xs transition-colors hover:bg-white disabled:opacity-60"
              >
                {isSaving ? "Saving..." : "Save"}
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleSaveBill(true)}
                className="inline-flex h-8 cursor-pointer items-center justify-center rounded border border-[#14904a] bg-[#18a957] px-5 text-[12.5px] font-medium text-white shadow-2xs transition-colors hover:bg-[#14904a] disabled:opacity-60"
              >
                {isSaving ? "Saving..." : "Save & Print"}
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => {
                  resetForm(billSequence);
                  toast.info("Form cleared.");
                  firstFieldRef.current?.focus();
                }}
                className="inline-flex h-8 cursor-pointer items-center justify-center rounded border border-[#64748b] bg-[#e9eaed] px-4 text-[12.5px] font-normal text-[#171717] transition-colors hover:bg-white disabled:opacity-60"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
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

      <TestCertificateBillPrintModal
        bill={printInvoice}
        businessInfo={settings.info}
        gstInfo={settings.gst}
        onClose={() => {
          setPrintInvoice(null);
          requestAnimationFrame(() => firstFieldRef.current?.focus());
        }}
      />
    </>
  );
}
