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
import { SubMenuIcon } from "@/components/Icons";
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
              Test Certificate Bill
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b]">
              Bill No:{" "}
              <span className="font-medium text-[#171717]">{billNo}</span>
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
            {/* Row 1: 1. Bill Details & 2. Customer Details */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
              {/* 1. Bill Details */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white">
                <div className="flex items-center gap-2 border-b border-[#f0f1f3] px-4 py-2.5">
                  <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                    <SubMenuIcon name="award" className="h-3.5 w-3.5" />
                  </span>
                  <h1 className="text-[13.5px] font-medium text-[#171717]">
                    1. Bill Details
                  </h1>
                </div>

                <div className="space-y-3 p-4">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-bill-no"
                      className="text-[11.5px] font-medium text-[#52525b]"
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
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-medium text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-date"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Date
                    </label>
                    <CustomDatePicker
                      id="tc-date"
                      ariaLabel="Bill Date"
                      value={billDate}
                      onChange={setBillDate}
                      placeholder="Select date"
                      disabled={isSaving}
                    />
                  </div>
                </div>
              </section>

              {/* 2. Customer Details */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white lg:col-span-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f0f1f3] px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                      <SubMenuIcon name="users" className="h-3.5 w-3.5" />
                    </span>
                    <h2 className="text-[13.5px] font-medium text-[#171717]">
                      2. Customer Details
                    </h2>
                  </div>

                  <label className="flex cursor-pointer items-center gap-2 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] font-medium text-[#27272a]">
                    <input
                      id="tc-local"
                      type="checkbox"
                      checked={isLocal}
                      onChange={(e) => setIsLocal(e.target.checked)}
                      disabled={isSaving}
                      className="h-3.5 w-3.5 accent-[#18a957]"
                    />
                    <span>Local ({isLocal ? "Local" : "Out Station"})</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
                  {/* City Dropdown */}
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-city"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      City
                    </label>
                    <SearchableSelect
                      id="tc-city"
                      ariaLabel="City"
                      value={selectedCity}
                      onChange={setSelectedCity}
                      options={cities}
                      placeholder={isLoading ? "Loading..." : "Select City"}
                      searchPlaceholder="Search city..."
                      allowClear
                      disabled={isSaving}
                    />
                  </div>

                  {/* Party Name Dropdown + New */}
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="tc-party"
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
                      disabled={isSaving}
                    />
                  </div>

                  {/* Code */}
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-code"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Code
                    </label>
                    <input
                      id="tc-code"
                      type="text"
                      value={partyCode}
                      onChange={(e) => setPartyCode(e.target.value)}
                      placeholder="Customer code"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* Address */}
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <label
                      htmlFor="tc-address"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Address
                    </label>
                    <input
                      id="tc-address"
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Address"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* BIS License */}
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-bis"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      BIS License
                    </label>
                    <input
                      id="tc-bis"
                      type="text"
                      value={bisLicense}
                      onChange={(e) => setBisLicense(e.target.value)}
                      placeholder="BIS License No."
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* Mobile No. */}
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-mobile"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Mobile No.
                    </label>
                    <input
                      id="tc-mobile"
                      type="text"
                      value={mobileNo}
                      onChange={(e) => setMobileNo(e.target.value)}
                      placeholder="Mobile number"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* GSTIN */}
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-gstin"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      GSTIN
                    </label>
                    <input
                      id="tc-gstin"
                      type="text"
                      value={gstin}
                      onChange={(e) => setGstin(e.target.value)}
                      placeholder="Party GSTIN"
                      maxLength={15}
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] uppercase text-[#171717] placeholder:normal-case focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* State */}
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-state"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      State
                    </label>
                    <input
                      id="tc-state"
                      type="text"
                      value={stateName}
                      onChange={(e) => setStateName(e.target.value)}
                      placeholder="State"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>
                </div>
              </section>
            </div>

            {/* 3. Assaying / Service Details */}
            <section className="rounded-lg border border-[#e6e8eb] bg-white">
              <div className="flex items-center gap-2 border-b border-[#f0f1f3] px-4 py-2.5">
                <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                  <SubMenuIcon name="package" className="h-3.5 w-3.5" />
                </span>
                <h2 className="text-[13.5px] font-medium text-[#171717]">
                  3. Assaying / Service Details
                </h2>
              </div>

              <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="tc-weight"
                    className="text-[11.5px] font-medium text-[#52525b]"
                  >
                    Total Weight (g)
                  </label>
                  <NumberInput
                    id="tc-weight"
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
                    htmlFor="tc-logo-mark"
                    className="text-[11.5px] font-medium text-[#52525b]"
                  >
                    Logo Mark
                  </label>
                  <input
                    id="tc-logo-mark"
                    type="text"
                    value={logoMark}
                    onChange={(e) => handleLogoMarkChange(e.target.value)}
                    placeholder="Logo mark / qty"
                    disabled={isSaving}
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="tc-lm-rate"
                    className="text-[11.5px] font-medium text-[#52525b]"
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
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="tc-lm-amount"
                    className="text-[11.5px] font-medium text-[#52525b]"
                  >
                    Amount (Logo Mark)
                  </label>
                  <NumberInput
                    id="tc-lm-amount"
                    maxDecimals={2}
                    value={logoMarkAmount}
                    onValueChange={(val) => {
                      setLogoMarkAmount(val);
                      setCustomInWords(null);
                    }}
                    placeholder="Logo mark amount"
                    disabled={isSaving}
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-medium text-[#171717] placeholder:font-normal placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="tc-lm-note"
                    className="text-[11.5px] font-medium text-[#52525b]"
                  >
                    Logo Mark Note
                  </label>
                  <input
                    id="tc-lm-note"
                    type="text"
                    value={logoMarkNote}
                    onChange={(e) => setLogoMarkNote(e.target.value)}
                    placeholder="Note"
                    disabled={isSaving}
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="tc-photos"
                    className="text-[11.5px] font-medium text-[#52525b]"
                  >
                    Photos
                  </label>
                  <NumberInput
                    id="tc-photos"
                    allowDecimal={false}
                    value={photos}
                    onValueChange={handlePhotosChange}
                    placeholder="Photo count"
                    disabled={isSaving}
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="tc-photo-rate"
                    className="text-[11.5px] font-medium text-[#52525b]"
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
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="tc-photos-amount"
                    className="text-[11.5px] font-medium text-[#52525b]"
                  >
                    Amount (Photos)
                  </label>
                  <NumberInput
                    id="tc-photos-amount"
                    maxDecimals={2}
                    value={photosAmount}
                    onValueChange={(val) => {
                      setPhotosAmount(val);
                      setCustomInWords(null);
                    }}
                    placeholder="Photos amount"
                    disabled={isSaving}
                    className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-medium text-[#171717] placeholder:font-normal placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                  />
                </div>
              </div>
            </section>

            {/* Bottom Grid: 4. Bank Details | 6. Additional + 7. Date & Time | 5. Payment / GST */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* 4. Bank Details */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white">
                <div className="flex items-center justify-between border-b border-[#f0f1f3] px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                      <SubMenuIcon name="landmark" className="h-3.5 w-3.5" />
                    </span>
                    <h2 className="text-[13.5px] font-medium text-[#171717]">
                      4. Bank Details
                    </h2>
                  </div>
                  <Link
                    href="/utilities/settings"
                    className="text-[11px] font-medium text-[#047857] hover:underline"
                  >
                    Edit in Settings
                  </Link>
                </div>

                <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-bank-co"
                      className="text-[11px] font-medium text-[#52525b]"
                    >
                      Company Name
                    </label>
                    <input
                      id="tc-bank-co"
                      type="text"
                      value={bankCompanyName}
                      onChange={(e) => setBankCompanyName(e.target.value)}
                      placeholder="Company name"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-bank-place"
                      className="text-[11px] font-medium text-[#52525b]"
                    >
                      Place
                    </label>
                    <input
                      id="tc-bank-place"
                      type="text"
                      value={bankPlace}
                      onChange={(e) => setBankPlace(e.target.value)}
                      placeholder="Place"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-bank-name"
                      className="text-[11px] font-medium text-[#52525b]"
                    >
                      Bank Name
                    </label>
                    <input
                      id="tc-bank-name"
                      type="text"
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                      placeholder="Bank name"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-bank-branch"
                      className="text-[11px] font-medium text-[#52525b]"
                    >
                      Branch
                    </label>
                    <input
                      id="tc-bank-branch"
                      type="text"
                      value={bankBranch}
                      onChange={(e) => setBankBranch(e.target.value)}
                      placeholder="Branch"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-bank-ac"
                      className="text-[11px] font-medium text-[#52525b]"
                    >
                      Bank A/C
                    </label>
                    <input
                      id="tc-bank-ac"
                      type="text"
                      value={bankAccount}
                      onChange={(e) => setBankAccount(e.target.value)}
                      placeholder="Account number"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-bank-ifsc"
                      className="text-[11px] font-medium text-[#52525b]"
                    >
                      IFSC Code
                    </label>
                    <input
                      id="tc-bank-ifsc"
                      type="text"
                      value={ifscCode}
                      onChange={(e) => setIfscCode(e.target.value)}
                      placeholder="IFSC code"
                      maxLength={15}
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] uppercase text-[#171717] placeholder:normal-case focus:border-[#18a957] focus:outline-none"
                    />
                  </div>
                </div>
              </section>

              {/* 6. Additional Details + 7. Date and Time Information */}
              <section className="rounded-lg border border-[#e6e8eb] bg-white">
                <div className="border-b border-[#f0f1f3] px-4 py-2.5">
                  <h2 className="text-[13.5px] font-medium text-[#171717]">
                    6. Additional &amp; 7. Date and Time
                  </h2>
                </div>

                <div className="space-y-3 p-4">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-narration"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Narration
                    </label>
                    <textarea
                      id="tc-narration"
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
                      htmlFor="tc-inwords"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      In Words
                    </label>
                    <input
                      id="tc-inwords"
                      type="text"
                      value={effectiveInWords}
                      onChange={(e) => setCustomInWords(e.target.value)}
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* 7. Date and Time Information */}
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="tc-datetime"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Date &amp; Time
                    </label>
                    <CustomDatePicker
                      id="tc-datetime"
                      ariaLabel="Date and Time"
                      value={dateTime}
                      onChange={setDateTime}
                      placeholder="Select date & time"
                      showTime
                      disabled={isSaving}
                    />
                    <div className="mt-1 grid grid-cols-2 gap-2 rounded border border-[#f0f1f3] bg-[#fafafa] px-2.5 py-1.5 text-[11px] text-[#52525b]">
                      <div>
                        <span className="text-[#8b8d94]">Date: </span>
                        <span className="font-medium text-[#171717]">
                          {dateTimePreview.date}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#8b8d94]">Time: </span>
                        <span className="font-medium text-[#171717]">
                          {dateTimePreview.time}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-0.5">
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-3 py-1.5 text-[12px] text-[#27272a]">
                      <input
                        id="tc-pdf"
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
              </section>

              {/* 5. Payment / GST Details + Save & Save & Print */}
              <section className="flex flex-col justify-between rounded-lg border border-[#e6e8eb] bg-white">
                <div>
                  <div className="flex items-center justify-between border-b border-[#f0f1f3] px-4 py-2.5">
                    <h2 className="text-[13.5px] font-medium text-[#171717]">
                      5. Payment / GST Details
                    </h2>
                    <label className="flex cursor-pointer items-center gap-1.5 text-[12px] font-medium text-[#171717]">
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
                  </div>

                  <div className="space-y-2.5 p-4 text-[12px]">
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="tc-upi"
                        className="text-[11px] font-medium text-[#52525b]"
                      >
                        UPI No.
                      </label>
                      <input
                        id="tc-upi"
                        type="text"
                        value={upiNo}
                        onChange={(e) => setUpiNo(e.target.value)}
                        placeholder="UPI ID / number"
                        disabled={isSaving}
                        className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>

                    <div className="flex items-center justify-between border-t border-[#f0f1f3] pt-2">
                      <span className="text-[#52525b]">Gross Amount</span>
                      <span className="font-medium text-[#171717]">
                        ₹ {totals.grossAmount.toFixed(2)}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div className="flex flex-col gap-1">
                        <label
                          htmlFor="tc-cgst-pct"
                          className="text-[11px] font-medium text-[#52525b]"
                        >
                          CGST %
                        </label>
                        <NumberInput
                          id="tc-cgst-pct"
                          maxDecimals={2}
                          value={cgstPercent}
                          onValueChange={(val) => {
                            setCgstPercent(val);
                            setCustomInWords(null);
                          }}
                          placeholder="CGST %"
                          disabled={isSaving || !gstEnabled}
                          className="h-7 rounded-md border border-[#d4d4d8] bg-white px-2 text-[12px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none disabled:bg-[#f4f4f5]"
                        />
                        <span className="text-[10.5px] text-[#6b7280]">
                          ₹ {totals.cgstAmount.toFixed(2)}
                        </span>
                      </div>

                      <div className="flex flex-col gap-1">
                        <label
                          htmlFor="tc-sgst-pct"
                          className="text-[11px] font-medium text-[#52525b]"
                        >
                          SGST %
                        </label>
                        <NumberInput
                          id="tc-sgst-pct"
                          maxDecimals={2}
                          value={sgstPercent}
                          onValueChange={(val) => {
                            setSgstPercent(val);
                            setCustomInWords(null);
                          }}
                          placeholder="SGST %"
                          disabled={isSaving || !gstEnabled}
                          className="h-7 rounded-md border border-[#d4d4d8] bg-white px-2 text-[12px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none disabled:bg-[#f4f4f5]"
                        />
                        <span className="text-[10.5px] text-[#6b7280]">
                          ₹ {totals.sgstAmount.toFixed(2)}
                        </span>
                      </div>

                      <div className="flex flex-col gap-1">
                        <label
                          htmlFor="tc-igst-pct"
                          className="text-[11px] font-medium text-[#52525b]"
                        >
                          IGST %
                        </label>
                        <NumberInput
                          id="tc-igst-pct"
                          maxDecimals={2}
                          value={igstPercent}
                          onValueChange={(val) => {
                            setIgstPercent(val);
                            setCustomInWords(null);
                          }}
                          placeholder="IGST %"
                          disabled={isSaving || !gstEnabled}
                          className="h-7 rounded-md border border-[#d4d4d8] bg-white px-2 text-[12px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none disabled:bg-[#f4f4f5]"
                        />
                        <span className="text-[10.5px] text-[#6b7280]">
                          ₹ {totals.igstAmount.toFixed(2)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between border-t border-[#e6e8eb] pt-2.5 text-[14px] font-medium text-[#171717]">
                      <span>Final Amount</span>
                      <span className="text-[#047857]">
                        ₹ {totals.finalAmount.toFixed(2)}
                      </span>
                    </div>
                  </div>
                </div>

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
