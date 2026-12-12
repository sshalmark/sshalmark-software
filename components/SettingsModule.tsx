"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import Image from "next/image";
import Link from "next/link";
import { doc, Timestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverSetDoc } from "@/lib/firestoreServer";
import { focusNextFormControl } from "@/lib/keyboardNav";
import {
  DEFAULT_BANK_SETTINGS,
  DEFAULT_GST_SETTINGS,
  DEFAULT_INFO_SETTINGS,
  fetchBusinessSettings,
  type BankDetailsSettings,
  type BusinessInfoSettings,
  type GstSettings,
} from "@/lib/settings";
import {
  checkAllFirestoreIndexes,
  type IndexProbeResult,
} from "@/lib/firestoreIndexesCheck";
import { ArrowRightIcon, SubMenuIcon } from "@/components/Icons";
import { NumberInput } from "@/components/NumberInput";
import { useToast } from "@/components/ToastProvider";

type SettingsTabId = "info" | "gst" | "bank" | "indexes";

const TABS: Array<{ id: SettingsTabId; label: string; description: string }> = [
  {
    id: "info",
    label: "Info",
    description: "Business profile and address shown on printed invoices",
  },
  {
    id: "gst",
    label: "GST",
    description: "Business GSTIN and CGST / SGST / IGST percentages used in Hallmarking Bill",
  },
  {
    id: "bank",
    label: "Bank Details",
    description: "Bank account & UPI details displayed in Hallmarking Bill and A4 print",
  },
  {
    id: "indexes",
    label: "Firebase Indexes",
    description: "Check composite indexes and open direct 1-click Firebase Console creation links",
  },
];

export function SettingsModule() {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<SettingsTabId>("info");

  const [info, setInfo] = useState<BusinessInfoSettings>(DEFAULT_INFO_SETTINGS);
  const [gstNumber, setGstNumber] = useState(DEFAULT_GST_SETTINGS.gstNumber);
  const [cgstPercent, setCgstPercent] = useState("");
  const [sgstPercent, setSgstPercent] = useState("");
  const [igstPercent, setIgstPercent] = useState("");
  const [bank, setBank] = useState<BankDetailsSettings>(DEFAULT_BANK_SETTINGS);

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreviewUrl, setLogoPreviewUrl] = useState("");
  const [indexResults, setIndexResults] = useState<IndexProbeResult[]>([]);
  const [isCheckingIndexes, setIsCheckingIndexes] = useState(false);
  const [hasCheckedIndexes, setHasCheckedIndexes] = useState(false);

  const firstInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const isSubmittingRef = useRef(false);

  useEffect(() => {
    return () => {
      if (logoPreviewUrl) {
        URL.revokeObjectURL(logoPreviewUrl);
      }
    };
  }, [logoPreviewUrl]);

  useEffect(() => {
    let active = true;
    fetchBusinessSettings()
      .then((settings) => {
        if (!active) return;
        setInfo(settings.info);
        setGstNumber(settings.gst.gstNumber);
        if (settings.hasSavedGst) {
          setCgstPercent(String(settings.gst.cgstPercent));
          setSgstPercent(String(settings.gst.sgstPercent));
          setIgstPercent(String(settings.gst.igstPercent));
        }
        setBank(settings.bank);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        toast.error(
          err instanceof Error ? err.message : "Failed to load settings."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const runIndexCheck = async () => {
    setIsCheckingIndexes(true);
    try {
      const results = await checkAllFirestoreIndexes();
      setIndexResults(results);
      setHasCheckedIndexes(true);
      const missingCount = results.filter((r) => r.status === "missing").length;
      if (missingCount === 0 && results.every((r) => r.status === "ready")) {
        toast.success("All 15 Firebase composite indexes are enabled.");
      } else if (missingCount > 0) {
        toast.error(
          `${missingCount} Firebase index${missingCount === 1 ? " is" : "es are"} missing. Use the Create Index links below.`
        );
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to check Firebase indexes."
      );
    } finally {
      setIsCheckingIndexes(false);
    }
  };

  const handleTabChange = (tabId: SettingsTabId) => {
    setActiveTab(tabId);
    if (tabId === "indexes") {
      if (!hasCheckedIndexes && !isCheckingIndexes) {
        void runIndexCheck();
      }
      return;
    }
    requestAnimationFrame(() => firstInputRef.current?.focus());
  };

  const handleFormKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Enter") return;
    const target = event.target as HTMLElement | null;
    if (!target || target.tagName === "BUTTON") return;
    if (target.tagName === "TEXTAREA" && event.shiftKey) return;
    event.preventDefault();
    focusNextFormControl(target);
  };

  const handleLogoFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please select a valid image file for the logo.");
      event.target.value = "";
      return;
    }
    if (logoPreviewUrl) {
      URL.revokeObjectURL(logoPreviewUrl);
    }
    setLogoFile(file);
    setLogoPreviewUrl(URL.createObjectURL(file));
  };

  const handleClearLogo = () => {
    if (logoPreviewUrl) {
      URL.revokeObjectURL(logoPreviewUrl);
    }
    setLogoFile(null);
    setLogoPreviewUrl("");
    setInfo((p) => ({ ...p, logoUrl: "" }));
    if (logoInputRef.current) {
      logoInputRef.current.value = "";
    }
  };

  const handleSaveInfo = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      let resolvedLogoUrl = info.logoUrl.trim();

      if (logoFile) {
        const uploadData = new FormData();
        uploadData.append("file", logoFile);

        const uploadRes = await fetch("/api/imagekit-upload", {
          method: "POST",
          cache: "no-store",
          body: uploadData,
        });
        const uploadJson = (await uploadRes.json()) as {
          url?: string;
          error?: string;
        };

        if (!uploadRes.ok || !uploadJson.url) {
          throw new Error(
            uploadJson.error || "Failed to upload logo to ImageKit."
          );
        }

        resolvedLogoUrl = uploadJson.url;
      }

      const payload: BusinessInfoSettings = {
        companyName: info.companyName.trim() || "SS Halmark",
        tagline: info.tagline.trim(),
        address: info.address.trim(),
        place: info.place.trim(),
        state: info.state.trim(),
        stateCode: info.stateCode.trim(),
        phone: info.phone.trim(),
        email: info.email.trim(),
        bisRecognitionNo: info.bisRecognitionNo.trim(),
        logoUrl: resolvedLogoUrl,
      };

      await serverSetDoc(
        doc(db, "settings", "info"),
        { ...payload, updatedAt: Timestamp.now() },
        { merge: true },
        "settings/info"
      );
      setInfo(payload);
      if (logoPreviewUrl) {
        URL.revokeObjectURL(logoPreviewUrl);
      }
      setLogoFile(null);
      setLogoPreviewUrl("");
      if (logoInputRef.current) {
        logoInputRef.current.value = "";
      }
      toast.success(
        logoFile
          ? "Logo uploaded to ImageKit and business info saved."
          : "Business info saved."
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save business info."
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleSaveGst = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingRef.current) return;

    if (cgstPercent === "" || sgstPercent === "" || igstPercent === "") {
      toast.error("Please enter CGST, SGST, and IGST percentages.");
      return;
    }

    const cgst = Number(cgstPercent);
    const sgst = Number(sgstPercent);
    const igst = Number(igstPercent);

    if (
      Number.isNaN(cgst) ||
      Number.isNaN(sgst) ||
      Number.isNaN(igst) ||
      cgst < 0 ||
      sgst < 0 ||
      igst < 0
    ) {
      toast.error("CGST, SGST, and IGST percentages must be valid numbers.");
      return;
    }

    const payload: GstSettings = {
      gstNumber: gstNumber.trim().toUpperCase(),
      cgstPercent: cgst,
      sgstPercent: sgst,
      igstPercent: igst,
    };

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      await serverSetDoc(
        doc(db, "settings", "gst"),
        { ...payload, updatedAt: Timestamp.now() },
        { merge: true },
        "settings/gst"
      );
      setGstNumber(payload.gstNumber);
      toast.success("GST settings saved.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save GST settings."
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleSaveBank = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingRef.current) return;

    const payload: BankDetailsSettings = {
      companyName: bank.companyName.trim(),
      place: bank.place.trim(),
      bankName: bank.bankName.trim(),
      branch: bank.branch.trim(),
      bankAccount: bank.bankAccount.trim(),
      ifscCode: bank.ifscCode.trim().toUpperCase(),
      upiNo: bank.upiNo.trim(),
    };

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      await serverSetDoc(
        doc(db, "settings", "bank"),
        { ...payload, updatedAt: Timestamp.now() },
        { merge: true },
        "settings/bank"
      );
      setBank(payload);
      toast.success("Bank details saved.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save bank details."
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  };

  const currentTabMeta = TABS.find((t) => t.id === activeTab) ?? TABS[0];

  return (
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
          <span className="text-[#6b7280]">Utilities</span>
          <span className="text-[#d4d4d8]">/</span>
          <span className="truncate font-medium text-[#171717]">Settings</span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Link
            href="/transactions/hallmarking-bill"
            className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] font-normal text-[#3f3f46] transition-colors hover:border-[#d4d4d8] hover:bg-white hover:text-[#171717]"
          >
            Open Hallmarking Bill
          </Link>
        </div>
      </div>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[1040px] flex-1 flex-col gap-4 p-4 sm:p-5">
        <section className="overflow-hidden rounded-lg border border-[#e6e8eb] bg-white">
          {/* Header */}
          <div className="flex flex-col gap-2 border-b border-[#e6e8eb] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-md border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                <SubMenuIcon name="settings" className="h-4 w-4" />
              </span>
              <div>
                <h1 className="text-[15px] font-medium text-[#171717]">
                  Business &amp; Billing Settings
                </h1>
                <p className="text-[12px] font-normal text-[#6b7280]">
                  {currentTabMeta.description}
                </p>
              </div>
            </div>
          </div>

          {/* Tab Navigation Bar */}
          <div
            role="tablist"
            aria-label="Settings sections"
            className="flex items-center gap-1 border-b border-[#e6e8eb] bg-[#fafafa] px-4 pt-2"
          >
            {TABS.map((tab) => {
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  type="button"
                  aria-selected={isSelected}
                  onClick={() => handleTabChange(tab.id)}
                  className={`relative cursor-pointer rounded-t-md px-4 py-2 text-[12.5px] transition-colors ${
                    isSelected
                      ? "border border-b-0 border-[#e6e8eb] bg-white font-medium text-[#171717]"
                      : "font-normal text-[#6b7280] hover:text-[#171717]"
                  }`}
                >
                  {tab.label}
                  {isSelected && (
                    <span
                      className="absolute inset-x-0 -bottom-px h-px bg-white"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Tab Panels */}
          <div className="p-5">
            {isLoading ? (
              <div className="space-y-3 py-4">
                <div className="h-8 w-1/2 rounded bg-[#f4f4f5]" />
                <div className="h-8 w-2/3 rounded bg-[#f4f4f5]" />
                <div className="h-8 w-1/3 rounded bg-[#f4f4f5]" />
              </div>
            ) : activeTab === "info" ? (
              <form
                onSubmit={handleSaveInfo}
                onKeyDown={handleFormKeyDown}
                className="space-y-4"
              >
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="info-company"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Business / Company Name
                    </label>
                    <input
                      ref={firstInputRef}
                      id="info-company"
                      type="text"
                      value={info.companyName}
                      onChange={(e) =>
                        setInfo((p) => ({ ...p, companyName: e.target.value }))
                      }
                      placeholder="SS Halmark"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="info-tagline"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Tagline / Description
                    </label>
                    <input
                      id="info-tagline"
                      type="text"
                      value={info.tagline}
                      onChange={(e) =>
                        setInfo((p) => ({ ...p, tagline: e.target.value }))
                      }
                      placeholder="BIS Recognised Assaying & Hallmarking Centre"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="info-phone"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Phone / Mobile No
                    </label>
                    <input
                      id="info-phone"
                      type="text"
                      value={info.phone}
                      onChange={(e) =>
                        setInfo((p) => ({ ...p, phone: e.target.value }))
                      }
                      placeholder="e.g. +91 98765 43210"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="info-email"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Email
                    </label>
                    <input
                      id="info-email"
                      type="email"
                      value={info.email}
                      onChange={(e) =>
                        setInfo((p) => ({ ...p, email: e.target.value }))
                      }
                      placeholder="e.g. info@sshalmark.com"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="info-place"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Place / City
                    </label>
                    <input
                      id="info-place"
                      type="text"
                      value={info.place}
                      onChange={(e) =>
                        setInfo((p) => ({ ...p, place: e.target.value }))
                      }
                      placeholder="City / Place"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="info-state"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      State
                    </label>
                    <input
                      id="info-state"
                      type="text"
                      value={info.state}
                      onChange={(e) =>
                        setInfo((p) => ({ ...p, state: e.target.value }))
                      }
                      placeholder="State"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="info-state-code"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      State Code
                    </label>
                    <input
                      id="info-state-code"
                      type="text"
                      value={info.stateCode}
                      onChange={(e) =>
                        setInfo((p) => ({ ...p, stateCode: e.target.value }))
                      }
                      placeholder="e.g. 37"
                      maxLength={10}
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="info-bis"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      BIS Recognition No.
                    </label>
                    <input
                      id="info-bis"
                      type="text"
                      value={info.bisRecognitionNo}
                      onChange={(e) =>
                        setInfo((p) => ({
                          ...p,
                          bisRecognitionNo: e.target.value,
                        }))
                      }
                      placeholder="e.g. SRO/RAHC/R-5229452"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* Business Logo (ImageKit Upload) */}
                  <div className="flex flex-col gap-1.5 sm:col-span-2">
                    <span className="text-[11.5px] font-medium text-[#52525b]">
                      Business Logo (Uploaded to ImageKit on Save)
                    </span>
                    <div className="flex flex-wrap items-center gap-4 rounded-md border border-[#e4e4e7] bg-[#fafafa] p-3">
                      <div className="flex h-16 w-24 shrink-0 items-center justify-center overflow-hidden rounded border border-[#e4e4e7] bg-white p-1">
                        {logoPreviewUrl || info.logoUrl ? (
                          <Image
                            src={logoPreviewUrl || info.logoUrl}
                            alt="Business logo preview"
                            width={88}
                            height={56}
                            unoptimized
                            className="max-h-14 w-auto object-contain"
                          />
                        ) : (
                          <span className="text-[11px] text-[#9ca3af]">
                            No logo
                          </span>
                        )}
                      </div>

                      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <label
                            htmlFor="info-logo-file"
                            className="inline-flex h-8 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-3 text-[12px] font-medium text-[#27272a] transition-colors hover:bg-[#f4f4f5]"
                          >
                            Choose Logo
                          </label>
                          <input
                            ref={logoInputRef}
                            id="info-logo-file"
                            type="file"
                            accept="image/*"
                            onChange={handleLogoFileChange}
                            disabled={isSaving}
                            className="sr-only"
                          />
                          {(logoPreviewUrl || info.logoUrl) && (
                            <button
                              type="button"
                              onClick={handleClearLogo}
                              disabled={isSaving}
                              className="inline-flex h-8 cursor-pointer items-center rounded-md border border-[#fecaca] bg-[#fef2f2] px-3 text-[12px] font-normal text-[#b91c1c] transition-colors hover:bg-[#fee2e2]"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                        <p className="truncate text-[11px] text-[#6b7280]">
                          {logoFile
                            ? `Selected: ${logoFile.name} (will upload to ImageKit when you click Save Info)`
                            : info.logoUrl
                              ? `Saved URL: ${info.logoUrl}`
                              : "Select PNG/JPG/WebP logo to appear at top-left of A5 Hallmarking invoices."}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <label
                      htmlFor="info-address"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Business Address
                    </label>
                    <textarea
                      id="info-address"
                      rows={2}
                      value={info.address}
                      onChange={(e) =>
                        setInfo((p) => ({ ...p, address: e.target.value }))
                      }
                      placeholder="Full business address displayed on invoices"
                      disabled={isSaving}
                      className="w-full resize-y rounded-md border border-[#d4d4d8] bg-white px-2.5 py-1.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex justify-end border-t border-[#f0f1f3] pt-3">
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="inline-flex h-8 cursor-pointer items-center rounded-md bg-[#18a957] px-5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:opacity-60"
                  >
                    {isSaving ? "Saving..." : "Save Info"}
                  </button>
                </div>
              </form>
            ) : activeTab === "gst" ? (
              <form
                onSubmit={handleSaveGst}
                onKeyDown={handleFormKeyDown}
                className="space-y-4"
              >
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="flex flex-col gap-1 sm:col-span-2 lg:col-span-1">
                    <label
                      htmlFor="gst-number"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      GST Number (GSTIN)
                    </label>
                    <input
                      ref={firstInputRef}
                      id="gst-number"
                      type="text"
                      value={gstNumber}
                      onChange={(e) => setGstNumber(e.target.value)}
                      placeholder="e.g. 37AAAAA0000A1Z5"
                      maxLength={15}
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] uppercase text-[#171717] placeholder:normal-case focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="gst-cgst"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      CGST Percentage (%)
                    </label>
                    <NumberInput
                      id="gst-cgst"
                      maxDecimals={2}
                      value={cgstPercent}
                      onValueChange={setCgstPercent}
                      placeholder="Enter CGST %"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="gst-sgst"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      SGST Percentage (%)
                    </label>
                    <NumberInput
                      id="gst-sgst"
                      maxDecimals={2}
                      value={sgstPercent}
                      onValueChange={setSgstPercent}
                      placeholder="Enter SGST %"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="gst-igst"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      IGST Percentage (%)
                    </label>
                    <NumberInput
                      id="gst-igst"
                      maxDecimals={2}
                      value={igstPercent}
                      onValueChange={setIgstPercent}
                      placeholder="Enter IGST %"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex justify-end border-t border-[#f0f1f3] pt-3">
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="inline-flex h-8 cursor-pointer items-center rounded-md bg-[#18a957] px-5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:opacity-60"
                  >
                    {isSaving ? "Saving..." : "Save GST"}
                  </button>
                </div>
              </form>
            ) : activeTab === "bank" ? (
              <form
                onSubmit={handleSaveBank}
                onKeyDown={handleFormKeyDown}
                className="space-y-4"
              >
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="bank-company"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Company Name
                    </label>
                    <input
                      ref={firstInputRef}
                      id="bank-company"
                      type="text"
                      value={bank.companyName}
                      onChange={(e) =>
                        setBank((p) => ({ ...p, companyName: e.target.value }))
                      }
                      placeholder="SS Halmark"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="bank-place"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Place
                    </label>
                    <input
                      id="bank-place"
                      type="text"
                      value={bank.place}
                      onChange={(e) =>
                        setBank((p) => ({ ...p, place: e.target.value }))
                      }
                      placeholder="Place / City"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="bank-name"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Bank Name
                    </label>
                    <input
                      id="bank-name"
                      type="text"
                      value={bank.bankName}
                      onChange={(e) =>
                        setBank((p) => ({ ...p, bankName: e.target.value }))
                      }
                      placeholder="e.g. State Bank of India"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="bank-branch"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Branch
                    </label>
                    <input
                      id="bank-branch"
                      type="text"
                      value={bank.branch}
                      onChange={(e) =>
                        setBank((p) => ({ ...p, branch: e.target.value }))
                      }
                      placeholder="Branch name"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="bank-account"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      Bank A/C
                    </label>
                    <input
                      id="bank-account"
                      type="text"
                      value={bank.bankAccount}
                      onChange={(e) =>
                        setBank((p) => ({ ...p, bankAccount: e.target.value }))
                      }
                      placeholder="Account number"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="bank-ifsc"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      IFSC Code
                    </label>
                    <input
                      id="bank-ifsc"
                      type="text"
                      value={bank.ifscCode}
                      onChange={(e) =>
                        setBank((p) => ({ ...p, ifscCode: e.target.value }))
                      }
                      placeholder="e.g. SBIN0001234"
                      maxLength={15}
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] uppercase text-[#171717] placeholder:normal-case focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="bank-upi"
                      className="text-[11.5px] font-medium text-[#52525b]"
                    >
                      UPI No
                    </label>
                    <input
                      id="bank-upi"
                      type="text"
                      value={bank.upiNo}
                      onChange={(e) =>
                        setBank((p) => ({ ...p, upiNo: e.target.value }))
                      }
                      placeholder="e.g. sshalmark@sbi or mobile"
                      disabled={isSaving}
                      className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex justify-end border-t border-[#f0f1f3] pt-3">
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="inline-flex h-8 cursor-pointer items-center rounded-md bg-[#18a957] px-5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:opacity-60"
                  >
                    {isSaving ? "Saving..." : "Save Bank Details"}
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-[12px]">
                    <span className="rounded border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[#52525b]">
                      Total:{" "}
                      <span className="font-medium text-[#171717]">
                        {indexResults.length || 15}
                      </span>
                    </span>
                    {hasCheckedIndexes && (
                      <>
                        <span className="rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2.5 py-1 font-medium text-[#047857]">
                          Enabled:{" "}
                          {indexResults.filter((r) => r.status === "ready").length}
                        </span>
                        <span className="rounded border border-[#fecaca] bg-[#fef2f2] px-2.5 py-1 font-medium text-[#b91c1c]">
                          Missing:{" "}
                          {
                            indexResults.filter((r) => r.status === "missing")
                              .length
                          }
                        </span>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => void runIndexCheck()}
                    disabled={isCheckingIndexes}
                    className="inline-flex h-8 cursor-pointer items-center rounded-md bg-[#18a957] px-4 text-[12px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:opacity-60"
                  >
                    {isCheckingIndexes
                      ? "Checking Indexes..."
                      : "Re-check All 15 Indexes"}
                  </button>
                </div>

                <div className="overflow-hidden rounded-lg border border-[#e6e8eb]">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] border-collapse text-left">
                      <thead>
                        <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                          <th className="w-10 px-3 py-2 text-[11px] font-medium text-[#8b8d94]">
                            #
                          </th>
                          <th className="border-l border-[#f0f1f3] px-3 py-2 text-[11.5px] font-medium text-[#27272a]">
                            Collection
                          </th>
                          <th className="border-l border-[#f0f1f3] px-3 py-2 text-[11.5px] font-medium text-[#27272a]">
                            Fields
                          </th>
                          <th className="border-l border-[#f0f1f3] px-3 py-2 text-[11.5px] font-medium text-[#27272a]">
                            Used For
                          </th>
                          <th className="w-28 border-l border-[#f0f1f3] px-3 py-2 text-[11.5px] font-medium text-[#27272a]">
                            Status
                          </th>
                          <th className="w-44 border-l border-[#f0f1f3] px-3 py-2 text-right text-[11.5px] font-medium text-[#27272a]">
                            Firebase Action
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {isCheckingIndexes && indexResults.length === 0 ? (
                          Array.from({ length: 5 }).map((_, idx) => (
                            <tr
                              key={`idx-skel-${idx}`}
                              className="border-b border-[#f0f1f3] last:border-b-0"
                            >
                              <td className="px-3 py-2.5 text-[11.5px] text-[#a1a1aa]">
                                {idx + 1}
                              </td>
                              {Array.from({ length: 5 }).map((__, colIdx) => (
                                <td
                                  key={`idx-skel-${idx}-${colIdx}`}
                                  className="border-l border-[#f4f4f6] px-3 py-2.5"
                                >
                                  <div className="h-3.5 w-24 rounded bg-[#f4f4f5]" />
                                </td>
                              ))}
                            </tr>
                          ))
                        ) : (
                          indexResults.map((row, idx) => (
                            <tr
                              key={row.id}
                              className="border-b border-[#f0f1f3] last:border-b-0 hover:bg-[#fafafa]"
                            >
                              <td className="px-3 py-2.5 text-[11.5px] text-[#8b8d94]">
                                {idx + 1}
                              </td>
                              <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] font-medium text-[#171717]">
                                {row.collectionName}
                              </td>
                              <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[11.5px] text-[#3f3f46]">
                                {row.fieldsSummary}
                              </td>
                              <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[11.5px] text-[#52525b]">
                                {row.usedFor}
                              </td>
                              <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[11px]">
                                {row.status === "ready" ? (
                                  <span className="inline-flex rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 py-0.5 font-medium text-[#047857]">
                                    Enabled
                                  </span>
                                ) : row.status === "missing" ? (
                                  <span className="inline-flex rounded border border-[#fecaca] bg-[#fef2f2] px-2 py-0.5 font-medium text-[#b91c1c]">
                                    Missing
                                  </span>
                                ) : (
                                  <span className="inline-flex rounded border border-[#fde68a] bg-[#fffbeb] px-2 py-0.5 font-medium text-[#92400e]">
                                    Error
                                  </span>
                                )}
                              </td>
                              <td className="border-l border-[#f4f4f6] px-3 py-2 text-right">
                                {row.createUrl ? (
                                  <a
                                    href={row.createUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 rounded border border-[#fecaca] bg-[#fef2f2] px-2.5 py-1 text-[11.5px] font-medium text-[#b91c1c] transition-colors hover:bg-[#fee2e2]"
                                  >
                                    <span>Create Index</span>
                                    <ArrowRightIcon className="h-3 w-3" />
                                  </a>
                                ) : row.status === "ready" ? (
                                  <span className="text-[11.5px] text-[#6b7280]">
                                    Ready
                                  </span>
                                ) : (
                                  <span
                                    title={row.errorMessage}
                                    className="block max-w-[160px] truncate text-[11px] text-[#92400e]"
                                  >
                                    {row.errorMessage || "Check permissions"}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
