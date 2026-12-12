"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { collection, orderBy, query, Timestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverAddDoc, serverGetDocs } from "@/lib/firestoreServer";
import { focusNextFormControl } from "@/lib/keyboardNav";
import { CloseIcon } from "@/components/Icons";
import { SearchableSelect } from "@/components/SearchableSelect";
import { useToast } from "@/components/ToastProvider";

export interface CustomerPartyOption {
  id: string;
  name: string;
  city: string;
  state: string;
  address: string;
  bisLicensee: string;
  mobileNo: string;
  mobileNo2: string;
  gstin: string;
  stationType: "Local" | "Out Station";
}

interface QuickNewPartyModalProps {
  open: boolean;
  cityOptions?: string[];
  stateOptions?: string[];
  onClose: () => void;
  onCreated: (party: CustomerPartyOption) => void;
}

export function QuickNewPartyModal({
  open,
  cityOptions: propCityOptions = [],
  stateOptions: propStateOptions = [],
  onClose,
  onCreated,
}: QuickNewPartyModalProps) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [bisLicensee, setBisLicensee] = useState("");
  const [mobileNo, setMobileNo] = useState("");
  const [gstin, setGstin] = useState("");
  const [address, setAddress] = useState("");
  const [stationType, setStationType] = useState<"Local" | "Out Station">(
    "Local"
  );
  const [fetchedCities, setFetchedCities] = useState<string[]>([]);
  const [fetchedStates, setFetchedStates] = useState<string[]>([]);

  const [isSaving, setIsSaving] = useState(false);

  const nameRef = useRef<HTMLInputElement>(null);
  const isSubmittingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = setTimeout(() => {
      nameRef.current?.focus();
    }, 20);

    if (propCityOptions.length === 0 || propStateOptions.length === 0) {
      Promise.all([
        propCityOptions.length === 0
          ? serverGetDocs(
              query(collection(db, "cities"), orderBy("cityName", "asc")),
              "cities:quickParty"
            )
          : Promise.resolve(null),
        propStateOptions.length === 0
          ? serverGetDocs(
              query(collection(db, "states"), orderBy("stateName", "asc")),
              "states:quickParty"
            )
          : Promise.resolve(null),
      ])
        .then(([citiesSnap, statesSnap]) => {
          if (!active) return;
          if (citiesSnap) {
            setFetchedCities(
              Array.from(
                new Set(
                  citiesSnap.docs
                    .map((d) => String(d.data().cityName ?? "").trim())
                    .filter(Boolean)
                )
              )
            );
          }
          if (statesSnap) {
            setFetchedStates(
              Array.from(
                new Set(
                  statesSnap.docs
                    .map((d) => String(d.data().stateName ?? "").trim())
                    .filter(Boolean)
                )
              )
            );
          }
        })
        .catch(() => {
          // Ignore lazy option errors; user can retry or navigate masters.
        });
    }

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, propCityOptions.length, propStateOptions.length]);

  const cityOptions = useMemo(
    () => (propCityOptions.length > 0 ? propCityOptions : fetchedCities),
    [propCityOptions, fetchedCities]
  );

  const stateOptions = useMemo(
    () => (propStateOptions.length > 0 ? propStateOptions : fetchedStates),
    [propStateOptions, fetchedStates]
  );

  if (!open) return null;

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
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

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingRef.current) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      toast.error("Party Name is required.");
      nameRef.current?.focus();
      return;
    }

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      const payload = {
        category: "Customer",
        name: trimmedName,
        city: city.trim(),
        state: state.trim(),
        bisLicensee: bisLicensee.trim(),
        mobileNo: mobileNo.trim(),
        mobileNo2: "",
        phoneNo: "",
        gstin: gstin.trim().toUpperCase(),
        address: address.trim(),
        idProofType: "Aadhaar Card",
        idProofNumber: "",
        hasExpDate: false,
        expDate: "",
        stationType,
        createdAt: Timestamp.now(),
      };

      const docRef = await serverAddDoc(
        collection(db, "customers"),
        payload,
        "customers:quickCreate"
      );

      onCreated({
        id: docRef.id,
        name: payload.name,
        city: payload.city,
        state: payload.state,
        address: payload.address,
        bisLicensee: payload.bisLicensee,
        mobileNo: payload.mobileNo,
        mobileNo2: "",
        gstin: payload.gstin,
        stationType: payload.stationType,
      });

      setName("");
      setCity("");
      setState("");
      setBisLicensee("");
      setMobileNo("");
      setGstin("");
      setAddress("");
      setStationType("Local");
      toast.success(`Party "${payload.name}" added.`);
      onClose();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save new party."
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 px-4 backdrop-blur-[1px] print:hidden"
      onClick={isSaving ? undefined : onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-party-title"
        className="w-full max-w-lg overflow-hidden rounded-lg border border-[#e4e4e7] bg-white shadow-[0_20px_48px_-12px_rgba(0,0,0,0.16)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#e6e8eb] px-4 py-3">
          <h2
            id="quick-party-title"
            className="text-[14px] font-medium text-[#171717]"
          >
            Add New Party
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Close"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[#8b8d94] hover:bg-[#f4f4f5] hover:text-[#171717]"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} onKeyDown={handleKeyDown} className="p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1 sm:col-span-2">
              <label
                htmlFor="qp-name"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                Party Name <span className="text-[#dc2626]">*</span>
              </label>
              <input
                ref={nameRef}
                id="qp-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Customer / Jeweller name"
                disabled={isSaving}
                className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11.5px] font-medium text-[#52525b]">
                City
              </label>
              <SearchableSelect
                ariaLabel="City"
                value={city}
                onChange={setCity}
                options={cityOptions}
                placeholder="Select City"
                searchPlaceholder="Search city..."
                allowClear
                disabled={isSaving}
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11.5px] font-medium text-[#52525b]">
                State
              </label>
              <SearchableSelect
                ariaLabel="State"
                value={state}
                onChange={setState}
                options={stateOptions}
                placeholder="Select State"
                searchPlaceholder="Search state..."
                allowClear
                disabled={isSaving}
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="qp-bis"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                BIS Licensee
              </label>
              <input
                id="qp-bis"
                type="text"
                value={bisLicensee}
                onChange={(e) => setBisLicensee(e.target.value)}
                placeholder="HM/C-..."
                disabled={isSaving}
                className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="qp-mobile"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                Mobile No
              </label>
              <input
                id="qp-mobile"
                type="text"
                value={mobileNo}
                onChange={(e) => setMobileNo(e.target.value)}
                placeholder="Mobile number"
                disabled={isSaving}
                className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="qp-gstin"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                GSTIN
              </label>
              <input
                id="qp-gstin"
                type="text"
                value={gstin}
                onChange={(e) => setGstin(e.target.value)}
                placeholder="GSTIN"
                maxLength={15}
                disabled={isSaving}
                className="h-8 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] uppercase text-[#171717] focus:border-[#18a957] focus:outline-none"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11.5px] font-medium text-[#52525b]">
                Station Type
              </label>
              <SearchableSelect
                ariaLabel="Station Type"
                value={stationType}
                onChange={(val) =>
                  setStationType(val === "Out Station" ? "Out Station" : "Local")
                }
                options={["Local", "Out Station"]}
                searchPlaceholder="Station type..."
                disabled={isSaving}
              />
            </div>

            <div className="flex flex-col gap-1 sm:col-span-2">
              <label
                htmlFor="qp-address"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                Address
              </label>
              <textarea
                id="qp-address"
                rows={2}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Address"
                disabled={isSaving}
                className="w-full resize-y rounded-md border border-[#d4d4d8] bg-white px-2.5 py-1.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-4 flex justify-end gap-2 border-t border-[#f0f1f3] pt-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="inline-flex h-8 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-3 text-[12px] text-[#27272a] hover:bg-[#f4f4f5]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex h-8 cursor-pointer items-center rounded-md bg-[#18a957] px-4 text-[12px] font-medium text-white hover:bg-[#14904a] disabled:opacity-60"
            >
              {isSaving ? "Saving..." : "Save Party"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
