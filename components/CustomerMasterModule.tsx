"use client";

import {
  useEffect,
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
import { SubMenuIcon } from "@/components/Icons";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { SearchableSelect } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

const PAGE_SIZE = 24;

const CATEGORY_OPTIONS = ["Customer", "Dealer", "Retailer", "Job Work"];
const STATION_TYPE_OPTIONS: StationType[] = ["Local", "Out Station"];
const ID_PROOF_OPTIONS = [
  "Aadhaar Card",
  "PAN Card",
  "Passport",
  "Driving License",
  "Voter ID",
  "Other",
];

type StationType = "Local" | "Out Station";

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
  cities: string[];
  states: string[];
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

  const cities = Array.from(
    new Set(
      citiesSnap.docs
        .map((d) => String(d.data().cityName ?? "").trim())
        .filter(Boolean)
    )
  );

  const states = Array.from(
    new Set(
      statesSnap.docs
        .map((d) => String(d.data().stateName ?? "").trim())
        .filter(Boolean)
    )
  );

  return { cities, states };
}

export function CustomerMasterModule() {
  const toast = useToast();

  const [form, setForm] = useState<CustomerFormState>(INITIAL_FORM_STATE);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CustomerRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [cityOptions, setCityOptions] = useState<string[]>([]);
  const [stateOptions, setStateOptions] = useState<string[]>([]);

  const [items, setItems] = useState<CustomerRecord[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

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
        setCityOptions(dropdownRes.cities);
        setStateOptions(dropdownRes.states);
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

  const handleStartEdit = (record: CustomerRecord) => {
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
    toast.info(`Editing "${record.name}".`);
    firstFieldRef.current?.focus();
  };

  const handleCancelEdit = () => {
    resetForm();
    toast.info("Edit cancelled.");
    firstFieldRef.current?.focus();
  };

  const handleFormKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Enter") return;

    const target = event.target as HTMLElement | null;
    if (!target) return;

    // Popover panels and dropdown/calendar triggers handle their own Enter key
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
    if (!deleteTarget) return;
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

  // Ensure edited customer's existing city/state stays selectable even if not in options list
  const mergedCityOptions =
    form.city && !cityOptions.includes(form.city)
      ? [form.city, ...cityOptions]
      : cityOptions;
  const mergedStateOptions =
    form.state && !stateOptions.includes(form.state)
      ? [form.state, ...stateOptions]
      : stateOptions;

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
          <span className="text-[#6b7280]">Masters</span>
          <span className="text-[#d4d4d8]">/</span>
          <span className="truncate font-medium text-[#171717]">
            Customer Master
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b]">
            <span className="text-[#8b8d94]">Total Customers:</span>
            <span className="font-medium text-[#171717]">
              {totalCount === null ? "..." : totalCount}
            </span>
          </span>
          <span className="hidden items-center gap-1.5 rounded-md border border-[#bbf7d0] bg-[#ecfdf5] px-2.5 py-1 text-[11.5px] font-medium text-[#047857] sm:inline-flex">
            <span className="h-1.5 w-1.5 rounded-full bg-[#18a957]" />
            Latest {PAGE_SIZE} / page
          </span>
        </div>
      </div>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 sm:p-5">
        {/* Add / Edit Customer Form Card */}
        <section className="rounded-lg border border-[#e6e8eb] bg-white">
          <div className="flex flex-col gap-2 border-b border-[#f0f1f3] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-md border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                <SubMenuIcon name="users" className="h-3.5 w-3.5" />
              </span>
              <div>
                <h1 className="text-[14px] font-medium text-[#171717]">
                  {editingId ? "Edit Customer" : "Customer Master"}
                </h1>
                <p className="text-[11.5px] font-normal text-[#6b7280]">
                  {editingId
                    ? "Update customer details below and click Update to save changes."
                    : "Add a customer profile below. Saved records are added directly to the list."}
                </p>
              </div>
            </div>
          </div>

          <form
            ref={formRef}
            onSubmit={handleSave}
            onKeyDown={handleFormKeyDown}
            className="space-y-4 px-4 py-4"
          >
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
              {/* 1. Category Dropdown */}
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cust-category"
                  className="text-[11.5px] font-medium text-[#52525b]"
                >
                  Category
                </label>
                <SearchableSelect
                  id="cust-category"
                  ariaLabel="Category"
                  triggerRef={firstFieldRef}
                  value={form.category}
                  onChange={(val) => updateField("category", val)}
                  options={CATEGORY_OPTIONS}
                  placeholder="Select Category"
                  searchPlaceholder="Search category..."
                  disabled={isSaving}
                />
              </div>

              {/* 2. BIS Licensee Text input */}
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cust-bis"
                  className="text-[11.5px] font-medium text-[#52525b]"
                >
                  BIS Licensee
                </label>
                <input
                  id="cust-bis"
                  type="text"
                  value={form.bisLicensee}
                  onChange={(e) => updateField("bisLicensee", e.target.value)}
                  placeholder="e.g. HM/C-1234567"
                  disabled={isSaving}
                  className="h-8 w-full rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-normal text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none disabled:bg-[#fafafa]"
                />
              </div>

              {/* 4. Name Text input */}
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cust-name"
                  className="text-[11.5px] font-medium text-[#52525b]"
                >
                  Name <span className="text-[#dc2626]">*</span>
                </label>
                <input
                  ref={nameInputRef}
                  id="cust-name"
                  type="text"
                  value={form.name}
                  onChange={(e) => updateField("name", e.target.value)}
                  placeholder="Customer / Jeweller name"
                  disabled={isSaving}
                  className="h-8 w-full rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-normal text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none disabled:bg-[#fafafa]"
                />
              </div>

              {/* 9. GSTIN Text input */}
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cust-gstin"
                  className="text-[11.5px] font-medium text-[#52525b]"
                >
                  GSTIN
                </label>
                <input
                  id="cust-gstin"
                  type="text"
                  value={form.gstin}
                  onChange={(e) => updateField("gstin", e.target.value)}
                  placeholder="e.g. 37AAAAA0000A1Z5"
                  maxLength={15}
                  disabled={isSaving}
                  className="h-8 w-full rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-normal uppercase text-[#171717] placeholder:normal-case placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none disabled:bg-[#fafafa]"
                />
              </div>

              {/* 5. Mobile No Text input */}
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cust-mobile1"
                  className="text-[11.5px] font-medium text-[#52525b]"
                >
                  Mobile No
                </label>
                <input
                  id="cust-mobile1"
                  type="text"
                  value={form.mobileNo}
                  onChange={(e) => updateField("mobileNo", e.target.value)}
                  placeholder="Primary mobile number"
                  maxLength={20}
                  disabled={isSaving}
                  className="h-8 w-full rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-normal text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none disabled:bg-[#fafafa]"
                />
              </div>

              {/* 10. Mobile No 2 Text input */}
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cust-mobile2"
                  className="text-[11.5px] font-medium text-[#52525b]"
                >
                  Mobile No 2
                </label>
                <input
                  id="cust-mobile2"
                  type="text"
                  value={form.mobileNo2}
                  onChange={(e) => updateField("mobileNo2", e.target.value)}
                  placeholder="Alternate mobile number"
                  maxLength={20}
                  disabled={isSaving}
                  className="h-8 w-full rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-normal text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none disabled:bg-[#fafafa]"
                />
              </div>

              {/* 6. Phone No. Text input */}
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cust-phone"
                  className="text-[11.5px] font-medium text-[#52525b]"
                >
                  Phone No.
                </label>
                <input
                  id="cust-phone"
                  type="text"
                  value={form.phoneNo}
                  onChange={(e) => updateField("phoneNo", e.target.value)}
                  placeholder="Landline / office phone"
                  maxLength={20}
                  disabled={isSaving}
                  className="h-8 w-full rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-normal text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none disabled:bg-[#fafafa]"
                />
              </div>

              {/* 3. City Dropdown */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="cust-city"
                    className="text-[11.5px] font-medium text-[#52525b]"
                  >
                    City
                  </label>
                  {mergedCityOptions.length === 0 && !isLoading && (
                    <Link
                      href="/masters/city-master"
                      className="text-[10.5px] text-[#047857] hover:underline"
                    >
                      + Add city
                    </Link>
                  )}
                </div>
                <SearchableSelect
                  id="cust-city"
                  ariaLabel="City"
                  value={form.city}
                  onChange={(val) => updateField("city", val)}
                  options={mergedCityOptions}
                  placeholder="Select City"
                  searchPlaceholder="Search city..."
                  emptyMessage="No cities found"
                  allowClear
                  disabled={isSaving}
                />
              </div>

              {/* 8. State Dropdown */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="cust-state"
                    className="text-[11.5px] font-medium text-[#52525b]"
                  >
                    State
                  </label>
                  {mergedStateOptions.length === 0 && !isLoading && (
                    <Link
                      href="/masters/state-master"
                      className="text-[10.5px] text-[#047857] hover:underline"
                    >
                      + Add state
                    </Link>
                  )}
                </div>
                <SearchableSelect
                  id="cust-state"
                  ariaLabel="State"
                  value={form.state}
                  onChange={(val) => updateField("state", val)}
                  options={mergedStateOptions}
                  placeholder="Select State"
                  searchPlaceholder="Search state..."
                  emptyMessage="No states found"
                  allowClear
                  disabled={isSaving}
                />
              </div>

              {/* 11. ID Proof Dropdown + input field */}
              <div className="flex flex-col gap-1 sm:col-span-2">
                <label
                  htmlFor="cust-id-proof-num"
                  className="text-[11.5px] font-medium text-[#52525b]"
                >
                  ID Proof
                </label>
                <div className="flex gap-2">
                  <SearchableSelect
                    ariaLabel="ID Proof type"
                    value={form.idProofType}
                    onChange={(val) => updateField("idProofType", val)}
                    options={ID_PROOF_OPTIONS}
                    placeholder="ID Proof"
                    searchPlaceholder="Search ID proof..."
                    disabled={isSaving}
                    className="w-40 shrink-0"
                  />
                  <input
                    id="cust-id-proof-num"
                    type="text"
                    value={form.idProofNumber}
                    onChange={(e) =>
                      updateField("idProofNumber", e.target.value)
                    }
                    placeholder="Enter ID proof number"
                    disabled={isSaving}
                    className="h-8 min-w-0 flex-1 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-normal text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none disabled:bg-[#fafafa]"
                  />
                </div>
              </div>

              {/* 12. Exp Date Checkbox + date */}
              <div className="flex flex-col gap-1">
                <label className="flex cursor-pointer items-center gap-2 text-[11.5px] font-medium text-[#52525b]">
                  <input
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
                    className="h-3.5 w-3.5 rounded border-[#d4d4d8] accent-[#18a957]"
                  />
                  <span>Exp Date</span>
                </label>
                <CustomDatePicker
                  ariaLabel="Expiry Date"
                  value={form.expDate}
                  onChange={(val) => updateField("expDate", val)}
                  placeholder="Select Exp Date"
                  disabled={isSaving || !form.hasExpDate}
                />
              </div>

              {/* 7. Address Multiline text */}
              <div className="flex flex-col gap-1 sm:col-span-2 lg:col-span-3">
                <label
                  htmlFor="cust-address"
                  className="text-[11.5px] font-medium text-[#52525b]"
                >
                  Address
                </label>
                <textarea
                  id="cust-address"
                  rows={2}
                  value={form.address}
                  onChange={(e) => updateField("address", e.target.value)}
                  placeholder="Street, building, landmark, PIN code..."
                  disabled={isSaving}
                  className="w-full resize-y rounded-md border border-[#d4d4d8] bg-white px-2.5 py-1.5 text-[12.5px] font-normal text-[#171717] placeholder:text-[#9ca3af] focus:border-[#18a957] focus:outline-none disabled:bg-[#fafafa]"
                />
              </div>

              {/* 13. Station Type (Local / Out Station) Searchable Dropdown */}
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cust-station-type"
                  className="text-[11.5px] font-medium text-[#52525b]"
                >
                  Station Type
                </label>
                <SearchableSelect
                  id="cust-station-type"
                  ariaLabel="Station Type"
                  value={form.stationType}
                  onChange={(val) =>
                    updateField(
                      "stationType",
                      val === "Out Station" ? "Out Station" : "Local"
                    )
                  }
                  options={STATION_TYPE_OPTIONS}
                  placeholder="Select Station Type"
                  searchPlaceholder="Search station type..."
                  disabled={isSaving}
                />
              </div>
            </div>

            <div className="flex flex-col gap-2 border-t border-[#f0f1f3] pt-3 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-[11px] font-normal text-[#8b8d94]">
                Enter: Next field (opens dropdown/calendar to select, then moves next) · Final Enter: Save
              </span>
              <div className="flex items-center justify-end gap-2">
                {editingId && (
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    disabled={isSaving}
                    className="inline-flex h-8 cursor-pointer items-center justify-center rounded-md border border-[#d4d4d8] bg-white px-3 text-[12.5px] font-normal text-[#3f3f46] transition-colors hover:bg-[#f4f4f5]"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex h-8 cursor-pointer items-center justify-center rounded-md bg-[#18a957] px-5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSaving
                    ? editingId
                      ? "Updating..."
                      : "Saving..."
                    : editingId
                      ? "Update Customer"
                      : "Save Customer"}
                </button>
              </div>
            </div>
          </form>
        </section>

        {/* Customers Data Table Card */}
        <section className="overflow-hidden rounded-lg border border-[#e6e8eb] bg-white">
          <div className="flex items-center justify-between border-b border-[#e6e8eb] bg-white px-4 py-2.5">
            <div className="flex items-center gap-2 text-[12.5px]">
              <span className="font-medium text-[#171717]">Customers List</span>
              <span className="rounded border border-[#e4e4e7] bg-[#fafafa] px-2 py-0.5 text-[11px] font-normal text-[#52525b]">
                {totalCount === null ? "Counting..." : `${totalCount} total`}
              </span>
            </div>

            <span className="text-[11.5px] font-normal text-[#8b8d94]">
              Limit {PAGE_SIZE} per page
            </span>
          </div>

          {fetchError && (
            <div className="border-b border-red-200 bg-red-50 px-4 py-2.5 text-[12.5px] text-red-700">
              {fetchError}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                  <th className="w-12 px-4 py-2 text-[11.5px] font-medium text-[#8b8d94]">
                    #
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Name
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Category
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    BIS Licensee
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Mobile No
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Phone / Mob 2
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    City / State
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    GSTIN
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    ID Proof
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Exp Date
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Station
                  </th>
                  <th className="w-24 border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                    Action
                  </th>
                </tr>
              </thead>

              <tbody>
                {isLoading ? (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr
                      key={`cust-skel-${idx}`}
                      className="border-b border-[#f0f1f3] last:border-b-0"
                    >
                      <td className="px-4 py-2.5 text-[12px] text-[#a1a1aa]">
                        {startSerial + idx + 1}
                      </td>
                      {Array.from({ length: 11 }).map((__, colIdx) => (
                        <td
                          key={`cust-skel-${idx}-${colIdx}`}
                          className="border-l border-[#f4f4f6] px-3 py-2.5"
                        >
                          <div className="h-3.5 w-20 rounded bg-[#f4f4f5]" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : items.length === 0 ? (
                  <tr>
                    <td
                      colSpan={12}
                      className="px-4 py-10 text-center text-[12.5px] font-normal text-[#8b8d94]"
                    >
                      No customers saved yet. Use the form above to add your first customer.
                    </td>
                  </tr>
                ) : (
                  items.map((customer, idx) => (
                    <tr
                      key={customer.id}
                      className={`border-b border-[#f0f1f3] transition-colors last:border-b-0 ${
                        editingId === customer.id
                          ? "bg-[#eff6ff]/60"
                          : "hover:bg-[#fafafa]"
                      }`}
                    >
                      <td className="px-4 py-2.5 text-[12px] font-normal text-[#8b8d94]">
                        {startSerial + idx + 1}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12.5px]">
                        <div className="font-medium text-[#171717]">
                          {customer.name}
                        </div>
                        {customer.address && (
                          <div className="max-w-[200px] truncate text-[11px] font-normal text-[#8b8d94]">
                            {customer.address}
                          </div>
                        )}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                        {customer.category || "Customer"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                        {customer.bisLicensee || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                        {customer.mobileNo || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#52525b]">
                        <div>{customer.phoneNo || "—"}</div>
                        {customer.mobileNo2 && (
                          <div className="text-[11px] text-[#8b8d94]">
                            {customer.mobileNo2}
                          </div>
                        )}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                        <div>{customer.city || "—"}</div>
                        {customer.state && (
                          <div className="text-[11px] text-[#8b8d94]">
                            {customer.state}
                          </div>
                        )}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                        {customer.gstin || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                        {customer.idProofNumber ? (
                          <div>
                            <div className="text-[11px] text-[#8b8d94]">
                              {customer.idProofType}
                            </div>
                            <div>{customer.idProofNumber}</div>
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#52525b]">
                        {customer.hasExpDate && customer.expDate
                          ? customer.expDate
                          : "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[11.5px]">
                        <span
                          className={`inline-flex rounded border px-2 py-0.5 ${
                            customer.stationType === "Out Station"
                              ? "border-[#fde68a] bg-[#fffbeb] text-[#b45309]"
                              : "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                          }`}
                        >
                          {customer.stationType}
                        </span>
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2">
                        <div className="flex items-center justify-end gap-1.5">
                          <EditActionButton
                            onClick={() => handleStartEdit(customer)}
                            label={`Edit ${customer.name}`}
                          />
                          <DeleteActionButton
                            onClick={() => setDeleteTarget(customer)}
                            label={`Delete ${customer.name}`}
                          />
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="flex flex-col gap-2 border-t border-[#e6e8eb] bg-[#fafafa] px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-[12px] font-normal text-[#6b7280]">
              {totalCount === null ? (
                <span>Loading count...</span>
              ) : totalItems === 0 ? (
                <span>Showing 0 of 0 customers</span>
              ) : (
                <span>
                  Showing{" "}
                  <span className="font-medium text-[#171717]">
                    {rangeStart}–{rangeEnd}
                  </span>{" "}
                  of{" "}
                  <span className="font-medium text-[#171717]">
                    {totalItems}
                  </span>{" "}
                  customers
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <span className="mr-1 text-[12px] font-normal text-[#6b7280]">
                Page{" "}
                <span className="font-medium text-[#171717]">
                  {pageIndex + 1}
                </span>{" "}
                of{" "}
                <span className="font-medium text-[#171717]">
                  {totalPages}
                </span>
              </span>
              <button
                type="button"
                onClick={handlePrevPage}
                disabled={!hasPrevPage}
                className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] font-normal text-[#27272a] transition-colors hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Previous
              </button>
              <button
                type="button"
                onClick={handleNextPage}
                disabled={!hasNextPage}
                className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] font-normal text-[#27272a] transition-colors hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Next
              </button>
            </div>
          </div>
        </section>
      </main>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete Customer"
        description={`Are you sure you want to delete "${deleteTarget?.name ?? "this customer"}"? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
