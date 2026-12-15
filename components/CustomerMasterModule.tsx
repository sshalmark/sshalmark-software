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
import { useAuth } from "@/components/AuthProvider";
import { CloseIcon } from "@/components/Icons";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

const PAGE_SIZE = 24;

const CATEGORY_OPTIONS = [
  "Customer",
  "Dealer",
  "Retailer",
  "Job Work",
  "Cash Customer",
];
const STATION_TYPE_OPTIONS: StationType[] = ["Out Station", "Local"];
const ID_PROOF_OPTIONS = [
  "Aadhaar Card",
  "PAN Card",
  "Passport",
  "Driving License",
  "Voter ID",
  "Other",
];

type StationType = "Local" | "Out Station";

interface CityDropdownItem {
  cityName: string;
  stateName: string;
}

interface StateDropdownItem {
  stateName: string;
  stateCode: string;
}

interface CustomerFormState {
  category: string;
  bisLicensee: string;
  city: string;
  name: string;
  mobileNo: string;
  phoneNo: string;
  address: string;
  state: string;
  gstin: string;
  mobileNo2: string;
  idProofType: string;
  idProofNumber: string;
  hasExpDate: boolean;
  expDate: string;
  stationType: StationType;
}

interface CustomerRecord extends CustomerFormState {
  id: string;
  createdAtMs: number;
  snapshot?: QueryDocumentSnapshot<DocumentData>;
}

const INITIAL_FORM_STATE: CustomerFormState = {
  category: "Customer",
  bisLicensee: "",
  city: "",
  name: "",
  mobileNo: "",
  phoneNo: "",
  address: "",
  state: "",
  gstin: "",
  mobileNo2: "",
  idProofType: "Aadhaar Card",
  idProofNumber: "",
  hasExpDate: false,
  expDate: "",
  stationType: "Local",
};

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

function mapDocToCustomer(
  docSnap: QueryDocumentSnapshot<DocumentData>
): CustomerRecord {
  const data = docSnap.data();
  const stationRaw = data.stationType;
  const stationType: StationType =
    stationRaw === "Out Station" ? "Out Station" : "Local";

  return {
    id: docSnap.id,
    category: typeof data.category === "string" ? data.category : "Customer",
    bisLicensee: typeof data.bisLicensee === "string" ? data.bisLicensee : "",
    city: typeof data.city === "string" ? data.city : "",
    name: typeof data.name === "string" ? data.name : "",
    mobileNo: typeof data.mobileNo === "string" ? data.mobileNo : "",
    phoneNo: typeof data.phoneNo === "string" ? data.phoneNo : "",
    address: typeof data.address === "string" ? data.address : "",
    state: typeof data.state === "string" ? data.state : "",
    gstin: typeof data.gstin === "string" ? data.gstin : "",
    mobileNo2: typeof data.mobileNo2 === "string" ? data.mobileNo2 : "",
    idProofType:
      typeof data.idProofType === "string" ? data.idProofType : "Aadhaar Card",
    idProofNumber:
      typeof data.idProofNumber === "string" ? data.idProofNumber : "",
    hasExpDate: Boolean(data.hasExpDate),
    expDate: typeof data.expDate === "string" ? data.expDate : "",
    stationType,
    createdAtMs: extractCreatedAtMs(data.createdAt),
    snapshot: docSnap,
  };
}

async function fetchCustomersPage(
  cursor: QueryDocumentSnapshot<DocumentData> | Timestamp | null,
  includeCount: boolean
): Promise<{ records: CustomerRecord[]; count: number | null }> {
  const colRef = collection(db, "customers");
  const pageQuery = cursor
    ? query(
        colRef,
        orderBy("createdAt", "desc"),
        startAfter(cursor),
        limit(PAGE_SIZE)
      )
    : query(colRef, orderBy("createdAt", "desc"), limit(PAGE_SIZE));

  const [snapshot, countSnap] = await Promise.all([
    serverGetDocs(pageQuery, "customers:page"),
    includeCount ? serverGetCount(colRef, "customers:count") : Promise.resolve(null),
  ]);

  return {
    records: snapshot.docs.map(mapDocToCustomer),
    count: countSnap ? countSnap.data().count : null,
  };
}

async function fetchDropdownOptions(): Promise<{
  cities: CityDropdownItem[];
  states: StateDropdownItem[];
}> {
  const [citiesSnap, statesSnap] = await Promise.all([
    serverGetDocs(
      query(collection(db, "cities"), orderBy("cityName", "asc")),
      "cities:dropdown"
    ),
    serverGetDocs(
      query(collection(db, "states"), orderBy("stateName", "asc")),
      "states:dropdown"
    ),
  ]);

  const citiesMap = new Map<string, CityDropdownItem>();
  for (const d of citiesSnap.docs) {
    const data = d.data();
    const cityName = String(data.cityName ?? "").trim();
    const stateName = String(data.stateName ?? "").trim();
    if (cityName && !citiesMap.has(cityName.toLowerCase())) {
      citiesMap.set(cityName.toLowerCase(), { cityName, stateName });
    }
  }

  const statesMap = new Map<string, StateDropdownItem>();
  for (const d of statesSnap.docs) {
    const data = d.data();
    const stateName = String(data.stateName ?? "").trim();
    const stateCode = String(data.stateCode ?? "").trim();
    if (stateName && !statesMap.has(stateName.toLowerCase())) {
      statesMap.set(stateName.toLowerCase(), { stateName, stateCode });
    }
  }

  return {
    cities: Array.from(citiesMap.values()),
    states: Array.from(statesMap.values()),
  };
}

export function CustomerMasterModule() {
  const toast = useToast();
  const { isSuperAdmin } = useAuth();

  const [form, setForm] = useState<CustomerFormState>(INITIAL_FORM_STATE);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CustomerRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [cityItems, setCityItems] = useState<CityDropdownItem[]>([]);
  const [stateItems, setStateItems] = useState<StateDropdownItem[]>([]);

  const [items, setItems] = useState<CustomerRecord[]>([]);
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
  const formRef = useRef<HTMLFormElement>(null);
  const firstFieldRef = useRef<HTMLButtonElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const pendingFocusFirstRef = useRef(false);

  useEffect(() => {
    firstFieldRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!isSaving && pendingFocusFirstRef.current) {
      pendingFocusFirstRef.current = false;
      firstFieldRef.current?.focus();
    }
  }, [isSaving]);

  useEffect(() => {
    let active = true;
    cursorsRef.current = [null];

    Promise.all([fetchCustomersPage(null, true), fetchDropdownOptions()])
      .then(([customerRes, dropdownRes]) => {
        if (!active) return;
        setItems(customerRes.records);
        setPageIndex(0);
        if (customerRes.count !== null) {
          setTotalCount(customerRes.count);
        }
        setCityItems(dropdownRes.cities);
        setStateItems(dropdownRes.states);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        const message =
          err instanceof Error
            ? err.message
            : "Failed to fetch customers from Firestore.";
        setFetchError(message);
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const updateField = <K extends keyof CustomerFormState>(
    key: K,
    value: CustomerFormState[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const resetForm = () => {
    setForm(INITIAL_FORM_STATE);
    setEditingId(null);
  };

  const handleAddMode = () => {
    resetForm();
    setLookupOpen(false);
    firstFieldRef.current?.focus();
  };

  const handleCitySelect = (cityName: string) => {
    const matchedCity = cityItems.find(
      (c) => c.cityName.toLowerCase() === cityName.toLowerCase()
    );
    setForm((prev) => ({
      ...prev,
      city: cityName,
      state:
        !prev.state && matchedCity?.stateName
          ? matchedCity.stateName
          : prev.state,
    }));
  };

  const handleStartEdit = (record: CustomerRecord) => {
    if (!isSuperAdmin) {
      toast.error("Only Super Admin can edit customers.");
      return;
    }
    setEditingId(record.id);
    setForm({
      category: record.category || "Customer",
      bisLicensee: record.bisLicensee,
      city: record.city,
      name: record.name,
      mobileNo: record.mobileNo,
      phoneNo: record.phoneNo,
      address: record.address,
      state: record.state,
      gstin: record.gstin,
      mobileNo2: record.mobileNo2,
      idProofType: record.idProofType || "Aadhaar Card",
      idProofNumber: record.idProofNumber,
      hasExpDate: record.hasExpDate,
      expDate: record.expDate,
      stationType: record.stationType,
    });
    setLookupOpen(false);
    toast.info(`Editing "${record.name}".`);
    window.setTimeout(() => firstFieldRef.current?.focus(), 0);
  };

  const handleCancelEdit = () => {
    resetForm();
    toast.info(editingId ? "Edit cancelled." : "Form cleared.");
    firstFieldRef.current?.focus();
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

    if (target.tagName === "TEXTAREA" && event.shiftKey) {
      return;
    }

    event.preventDefault();
    focusNextFormControl(target);
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingRef.current) return;

    if (editingId && !isSuperAdmin) {
      toast.error("Only Super Admin can edit customers.");
      return;
    }
    const trimmedName = form.name.trim();
    if (!trimmedName) {
      toast.error("Name is required.");
      nameInputRef.current?.focus();
      return;
    }

    if (form.hasExpDate && !form.expDate) {
      toast.error("Please select an Exp Date or uncheck Exp Date.");
      return;
    }

    const payload: CustomerFormState = {
      category: form.category.trim() || "Customer",
      bisLicensee: form.bisLicensee.trim(),
      city: form.city.trim(),
      name: trimmedName,
      mobileNo: form.mobileNo.trim(),
      phoneNo: form.phoneNo.trim(),
      address: form.address.trim(),
      state: form.state.trim(),
      gstin: form.gstin.trim().toUpperCase(),
      mobileNo2: form.mobileNo2.trim(),
      idProofType: form.idProofType.trim() || "Aadhaar Card",
      idProofNumber: form.idProofNumber.trim(),
      hasExpDate: form.hasExpDate,
      expDate: form.hasExpDate ? form.expDate : "",
      stationType: form.stationType,
    };

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      if (editingId) {
        await serverUpdateDoc(
          doc(db, "customers", editingId),
          { ...payload },
          "customers:update"
        );

        setItems((prev) =>
          prev.map((row) =>
            row.id === editingId ? { ...row, ...payload } : row
          )
        );
        resetForm();
        toast.success("Customer updated successfully.");
        pendingFocusFirstRef.current = true;
      } else {
        const now = Timestamp.now();
        const docRef = await serverAddDoc(
          collection(db, "customers"),
          {
            ...payload,
            createdAt: now,
          },
          "customers:create"
        );

        const newRecord: CustomerRecord = {
          id: docRef.id,
          ...payload,
          createdAtMs: now.toMillis(),
        };

        setTotalCount((prev) => (prev ?? 0) + 1);
        if (pageIndex === 0) {
          setItems((prev) => [newRecord, ...prev].slice(0, PAGE_SIZE));
        } else {
          cursorsRef.current = [null];
          void navigateToPage(0, null);
        }

        resetForm();
        toast.success("Customer saved successfully.");
        pendingFocusFirstRef.current = true;
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unable to save customer.";
      toast.error(message);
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
      const { records } = await fetchCustomersPage(cursor, false);
      setItems(records);
      setPageIndex(targetPage);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Failed to fetch customers from Firestore.";
      setFetchError(message);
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
        doc(db, "customers", deleteTarget.id),
        "customers:delete"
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

      toast.success("Customer deleted.");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unable to delete customer.";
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

  const cityDropdownOptions = useMemo<SelectOption[]>(() => {
    const base = cityItems.map((c) => ({ value: c.cityName, label: c.cityName }));
    if (
      form.city &&
      !cityItems.some((c) => c.cityName.toLowerCase() === form.city.toLowerCase())
    ) {
      return [{ value: form.city, label: form.city }, ...base];
    }
    return base;
  }, [cityItems, form.city]);

  const stateDropdownOptions = useMemo<SelectOption[]>(() => {
    const base = stateItems.map((s) => ({
      value: s.stateName,
      label: s.stateName,
    }));
    if (
      form.state &&
      !stateItems.some((s) => s.stateName.toLowerCase() === form.state.toLowerCase())
    ) {
      return [{ value: form.state, label: form.state }, ...base];
    }
    return base;
  }, [stateItems, form.state]);

  const selectedStateCode = useMemo(() => {
    if (!form.state) return "";
    const matched = stateItems.find(
      (s) => s.stateName.toLowerCase() === form.state.toLowerCase()
    );
    return matched?.stateCode ?? "";
  }, [form.state, stateItems]);

  const categoryDropdownOptions = useMemo<SelectOption[]>(() => {
    const list = CATEGORY_OPTIONS.includes(form.category)
      ? CATEGORY_OPTIONS
      : [form.category, ...CATEGORY_OPTIONS].filter(Boolean);
    return list.map((c) => ({
      value: c,
      label: c.toUpperCase(),
    }));
  }, [form.category]);

  const filteredModalItems = useMemo(() => {
    const term = lookupFilter.trim().toLowerCase();
    if (!term) return items;
    return items.filter(
      (row) =>
        row.name.toLowerCase().includes(term) ||
        row.city.toLowerCase().includes(term) ||
        row.mobileNo.toLowerCase().includes(term) ||
        row.bisLicensee.toLowerCase().includes(term) ||
        row.gstin.toLowerCase().includes(term)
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
            CUSTOMER MASTER
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            Total: {totalCount === null ? "..." : totalCount}
          </span>
          {editingId ? (
            <span className="rounded border border-[#fef08a]/60 bg-[#fef08a]/20 px-2 py-0.5 text-[10.5px] font-medium text-[#fef9c3]">
              Editing Record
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
          ref={formRef}
          onSubmit={handleSave}
          onKeyDown={handleFormKeyDown}
          className="w-full max-w-[590px] border border-[#71717a] bg-[#fbf7b5] shadow-xs"
        >
          {/* Gray Top Strip - Category */}
          <div className="grid grid-cols-[120px_1fr] items-center gap-2 border-b border-[#9ca3af] bg-[#d4d4d8] px-4 py-1.5 sm:grid-cols-[132px_1fr]">
            <label
              htmlFor="cust-category"
              className="pl-4 text-[11.5px] font-normal text-[#18181b]"
            >
              Category
            </label>
            <div className="w-full max-w-[260px]">
              <SearchableSelect
                id="cust-category"
                ariaLabel="Category"
                value={form.category}
                onChange={(val) => updateField("category", val)}
                options={categoryDropdownOptions}
                triggerRef={firstFieldRef}
                disabled={isSaving}
                advanceOnEnterSelect
                compact
              />
            </div>
          </div>

          {/* Pale Yellow Form Body */}
          <div className="space-y-1.5 px-4 py-2.5">
            {/* BIS Licensee */}
            <div className="grid grid-cols-[120px_1fr] items-center gap-2 sm:grid-cols-[132px_1fr]">
              <label
                htmlFor="cust-bisLicensee"
                className="flex items-center gap-1.5 text-[11.5px] font-normal text-[#18181b]"
              >
                <span className="text-[10px] leading-none text-[#15803d]">▶</span>
                <span>BIS Licensee</span>
              </label>
              <input
                id="cust-bisLicensee"
                type="text"
                maxLength={80}
                value={form.bisLicensee}
                onChange={(e) => updateField("bisLicensee", e.target.value)}
                disabled={isSaving}
                className="h-6.5 w-full max-w-[260px] border border-[#a1a1aa] bg-[#e0fbfc] px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
              />
            </div>

            {/* City */}
            <div className="grid grid-cols-[120px_1fr] items-center gap-2 sm:grid-cols-[132px_1fr]">
              <label
                htmlFor="cust-city"
                className="flex items-center gap-1.5 text-[11.5px] font-normal text-[#18181b]"
              >
                <span className="text-[10px] leading-none text-[#15803d]">▶</span>
                <span>City</span>
              </label>
              <div className="w-full max-w-[260px]">
                <SearchableSelect
                  id="cust-city"
                  ariaLabel="City"
                  value={form.city}
                  onChange={handleCitySelect}
                  options={cityDropdownOptions}
                  placeholder="Select city"
                  searchPlaceholder="Search city..."
                  emptyMessage="No cities in City Master."
                  disabled={isSaving}
                  advanceOnEnterSelect
                  compact
                  triggerClassName="!bg-[#e0fbfc] !border-[#a1a1aa]"
                />
              </div>
            </div>

            {/* Name */}
            <div className="grid grid-cols-[120px_1fr] items-center gap-2 sm:grid-cols-[132px_1fr]">
              <label
                htmlFor="cust-name"
                className="flex items-center gap-1.5 text-[11.5px] font-normal text-[#18181b]"
              >
                <span className="text-[10px] leading-none text-[#15803d]">▶</span>
                <span>Name</span>
              </label>
              <input
                ref={nameInputRef}
                id="cust-name"
                type="text"
                maxLength={140}
                value={form.name}
                onChange={(e) => updateField("name", e.target.value)}
                disabled={isSaving}
                className="h-6.5 w-full max-w-[350px] border border-[#a1a1aa] bg-[#e0fbfc] px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
              />
            </div>

            {/* Mobile No */}
            <div className="grid grid-cols-[120px_1fr] items-center gap-2 sm:grid-cols-[132px_1fr]">
              <label
                htmlFor="cust-mobileNo"
                className="pl-4 text-[11.5px] font-normal text-[#18181b]"
              >
                Mobile No
              </label>
              <input
                id="cust-mobileNo"
                type="text"
                maxLength={20}
                value={form.mobileNo}
                onChange={(e) => updateField("mobileNo", e.target.value)}
                disabled={isSaving}
                className="h-6.5 w-full max-w-[260px] border border-[#a1a1aa] bg-[#e0fbfc] px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
              />
            </div>

            {/* Phone No. */}
            <div className="grid grid-cols-[120px_1fr] items-center gap-2 sm:grid-cols-[132px_1fr]">
              <label
                htmlFor="cust-phoneNo"
                className="pl-4 text-[11.5px] font-normal text-[#18181b]"
              >
                Phone No.
              </label>
              <input
                id="cust-phoneNo"
                type="text"
                maxLength={20}
                value={form.phoneNo}
                onChange={(e) => updateField("phoneNo", e.target.value)}
                disabled={isSaving}
                className="h-6.5 w-full max-w-[260px] border border-[#a1a1aa] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
              />
            </div>

            {/* Address */}
            <div className="grid grid-cols-[120px_1fr] items-start gap-2 sm:grid-cols-[132px_1fr]">
              <label
                htmlFor="cust-address"
                className="pt-1 pl-4 text-[11.5px] font-normal text-[#18181b]"
              >
                Address
              </label>
              <textarea
                id="cust-address"
                rows={3}
                maxLength={350}
                value={form.address}
                onChange={(e) => updateField("address", e.target.value)}
                disabled={isSaving}
                className="w-full max-w-[345px] resize-none border border-[#a1a1aa] bg-white px-2 py-1 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
              />
            </div>

            {/* State + State Code */}
            <div className="grid grid-cols-[120px_1fr] items-center gap-2 sm:grid-cols-[132px_1fr]">
              <label
                htmlFor="cust-state"
                className="pl-4 text-[11.5px] font-normal text-[#18181b]"
              >
                State
              </label>
              <div className="flex w-full max-w-[345px] items-center gap-1.5">
                <div className="min-w-0 flex-1">
                  <SearchableSelect
                    id="cust-state"
                    ariaLabel="State"
                    value={form.state}
                    onChange={(val) => updateField("state", val)}
                    options={stateDropdownOptions}
                    placeholder="Select state"
                    searchPlaceholder="Search state..."
                    emptyMessage="No states in State Master."
                    disabled={isSaving}
                    advanceOnEnterSelect
                    compact
                    triggerClassName="!bg-[#e0fbfc] !border-[#a1a1aa]"
                  />
                </div>
                <input
                  type="text"
                  readOnly
                  tabIndex={-1}
                  aria-label="State Code"
                  value={selectedStateCode}
                  placeholder="Code"
                  className="h-7 w-[92px] shrink-0 border border-[#a1a1aa] bg-white px-2 text-center text-[11.5px] text-[#171717] outline-none"
                />
              </div>
            </div>

            {/* GSTIN */}
            <div className="grid grid-cols-[120px_1fr] items-center gap-2 sm:grid-cols-[132px_1fr]">
              <label
                htmlFor="cust-gstin"
                className="pl-4 text-[11.5px] font-normal text-[#18181b]"
              >
                GSTIN
              </label>
              <input
                id="cust-gstin"
                type="text"
                maxLength={20}
                value={form.gstin}
                onChange={(e) =>
                  updateField("gstin", e.target.value.toUpperCase())
                }
                disabled={isSaving}
                className="h-6.5 w-full max-w-[260px] border border-[#a1a1aa] bg-white px-2 text-[11.5px] text-[#171717] uppercase outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
              />
            </div>

            {/* Mobile No 2 */}
            <div className="grid grid-cols-[120px_1fr] items-center gap-2 sm:grid-cols-[132px_1fr]">
              <label
                htmlFor="cust-mobileNo2"
                className="pl-4 text-[11.5px] font-normal text-[#18181b]"
              >
                Mobile No 2
              </label>
              <input
                id="cust-mobileNo2"
                type="text"
                maxLength={20}
                value={form.mobileNo2}
                onChange={(e) => updateField("mobileNo2", e.target.value)}
                disabled={isSaving}
                className="h-6.5 w-full max-w-[260px] border border-[#a1a1aa] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
              />
            </div>

            {/* ID Proof + ID Number */}
            <div className="grid grid-cols-[120px_1fr] items-center gap-2 sm:grid-cols-[132px_1fr]">
              <label
                htmlFor="cust-idProofType"
                className="pl-4 text-[11.5px] font-normal text-[#18181b]"
              >
                ID Proof
              </label>
              <div className="flex w-full max-w-[345px] items-center gap-1.5">
                <div className="w-[175px] shrink-0">
                  <SearchableSelect
                    id="cust-idProofType"
                    ariaLabel="ID Proof Type"
                    value={form.idProofType}
                    onChange={(val) => updateField("idProofType", val)}
                    options={ID_PROOF_OPTIONS.map((opt) => ({
                      value: opt,
                      label: opt,
                    }))}
                    disabled={isSaving}
                    advanceOnEnterSelect
                    compact
                    triggerClassName="!bg-[#e0fbfc] !border-[#a1a1aa]"
                  />
                </div>
                <input
                  id="cust-idProofNumber"
                  type="text"
                  maxLength={50}
                  value={form.idProofNumber}
                  onChange={(e) =>
                    updateField("idProofNumber", e.target.value)
                  }
                  disabled={isSaving}
                  aria-label="ID Proof Number"
                  className="h-7 min-w-0 flex-1 border border-[#a1a1aa] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                />
              </div>
            </div>

            {/* Exp Date */}
            <div className="grid grid-cols-[120px_1fr] items-center gap-2 pt-0.5 sm:grid-cols-[132px_1fr]">
              <label
                htmlFor="cust-hasExpDate"
                className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] font-normal text-[#18181b]"
              >
                <input
                  id="cust-hasExpDate"
                  type="checkbox"
                  checked={form.hasExpDate}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setForm((prev) => ({
                      ...prev,
                      hasExpDate: checked,
                      expDate: checked ? prev.expDate : "",
                    }));
                  }}
                  disabled={isSaving}
                  className="h-3.5 w-3.5 rounded border-[#a1a1aa] text-[#0284c7] focus:ring-[#0284c7]/25"
                />
                <span>Exp Date</span>
              </label>
              <div className="w-[155px]">
                <CustomDatePicker
                  id="cust-expDate"
                  ariaLabel="Expiry Date"
                  value={form.expDate}
                  onChange={(val) => updateField("expDate", val)}
                  disabled={isSaving || !form.hasExpDate}
                  compact
                />
              </div>
            </div>

            {/* Bottom Station Type Box + Blue Action Strip */}
            <div className="flex flex-col items-stretch justify-between gap-3 pt-2 sm:flex-row sm:items-end">
              <div
                role="radiogroup"
                aria-label="Station Type"
                className="flex items-center gap-5 border border-[#d4cf8f] bg-[#fefcd2] px-4 py-1.5"
              >
                {STATION_TYPE_OPTIONS.map((option) => (
                  <label
                    key={option}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] font-normal text-[#dc2626]"
                  >
                    <input
                      type="radio"
                      name="stationType"
                      value={option}
                      checked={form.stationType === option}
                      onChange={() => updateField("stationType", option)}
                      disabled={isSaving}
                      className="h-3.5 w-3.5 accent-[#1e293b]"
                    />
                    <span>{option}</span>
                  </label>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2 border border-[#7dd3fc] bg-[#8fd3f4] px-2.5 py-2">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex h-8 min-w-[96px] cursor-pointer items-center justify-center border border-[#71717a] bg-[#e4e4e7] px-4 text-[12px] font-medium text-[#18181b] shadow-2xs transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSaving
                    ? "Saving..."
                    : editingId
                    ? "Update"
                    : "Save"}
                </button>
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  disabled={isSaving}
                  className="inline-flex h-8 min-w-[96px] cursor-pointer items-center justify-center border border-[#71717a] bg-[#e4e4e7] px-4 text-[12px] font-medium text-[#18181b] shadow-2xs transition-colors hover:bg-white disabled:opacity-60"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>

      {/* Modify / Delete Paginated Lookup Modal (limit 24 + count) */}
      {lookupOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Customer Directory"
        >
          <div className="flex max-h-[85vh] w-full max-w-[980px] flex-col border border-[#52525b] bg-white shadow-xl">
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3.5 text-white">
              <div className="flex items-center gap-2.5">
                <span className="text-[12.5px] font-medium uppercase">
                  Customers List — Modify / Delete
                </span>
                <span className="rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px]">
                  Total: {totalCount === null ? "..." : totalCount} · Latest{" "}
                  {PAGE_SIZE}/page
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLookupOpen(false)}
                aria-label="Close customer list"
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
                placeholder="Filter current page by Name, City, Mobile, BIS Licensee, GSTIN..."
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
                      Name
                    </th>
                    <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                      Category
                    </th>
                    <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                      City
                    </th>
                    <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                      State
                    </th>
                    <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                      Mobile No
                    </th>
                    <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                      BIS Licensee
                    </th>
                    <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                      Station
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
                        colSpan={9}
                        className="py-10 text-center text-[#6b7280]"
                      >
                        Loading customers...
                      </td>
                    </tr>
                  ) : filteredModalItems.length === 0 ? (
                    <tr>
                      <td
                        colSpan={9}
                        className="py-10 text-center text-[#6b7280]"
                      >
                        No customers found.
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
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1 font-medium">
                          {row.name}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1 text-[#52525b]">
                          {row.category || "Customer"}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1">
                          {row.city || "—"}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1">
                          {row.state || "—"}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1 tabular-nums">
                          {row.mobileNo || "—"}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1">
                          {row.bisLicensee || "—"}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1">
                          {row.stationType}
                        </td>
                        <td className="px-2 py-1">
                          <div className="flex items-center justify-center gap-1.5">
                            <EditActionButton
                              label={`Edit ${row.name}`}
                              onClick={() => handleStartEdit(row)}
                            />
                            <DeleteActionButton
                              label={`Delete ${row.name}`}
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
        title="Delete Customer"
        description={`Are you sure you want to delete "${deleteTarget?.name ?? ""}"? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => {
          if (!isDeleting) setDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
