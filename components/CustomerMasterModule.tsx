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
  createWriteBatch,
  serverAddDoc,
  serverDeleteDoc,
  serverGetCount,
  serverGetDocs,
  serverUpdateDoc,
} from "@/lib/firestoreServer";
import { focusNextFormControl } from "@/lib/keyboardNav";
import { useAuth } from "@/components/AuthProvider";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

const PAGE_SIZE = 24;
const FIRESTORE_BATCH_SIZE = 400;

const CUSTOMER_EXCEL_HEADERS = [
  "GSTIN",
  "City",
  "Name",
  "BIS License",
  "Address",
  "State",
  "District",
  "Mobile",
  "Mobile 2",
  "Expiry Date",
  "Email",
  "Fax",
  "Website",
  "DOB",
  "Anniversary",
] as const;

const CUSTOMER_EXCEL_COL_WIDTHS = [
  { wch: 18 }, // GSTIN
  { wch: 16 }, // City
  { wch: 28 }, // Name
  { wch: 18 }, // BIS License
  { wch: 34 }, // Address
  { wch: 16 }, // State
  { wch: 16 }, // District
  { wch: 14 }, // Mobile
  { wch: 14 }, // Mobile 2
  { wch: 13 }, // Expiry Date
  { wch: 24 }, // Email
  { wch: 14 }, // Fax
  { wch: 22 }, // Website
  { wch: 12 }, // DOB
  { wch: 12 }, // Anniversary
];

async function downloadCustomersWorkbook(
  rows: Array<Record<(typeof CUSTOMER_EXCEL_HEADERS)[number], string>>,
  filename: string
): Promise<void> {
  const XLSX = await import("xlsx");
  const worksheet = XLSX.utils.json_to_sheet(rows, {
    header: [...CUSTOMER_EXCEL_HEADERS],
  });
  worksheet["!cols"] = CUSTOMER_EXCEL_COL_WIDTHS;
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Customers");
  XLSX.writeFile(workbook, filename);
}

const SAMPLE_CUSTOMER_EXCEL_ROW: Record<
  (typeof CUSTOMER_EXCEL_HEADERS)[number],
  string
> = {
  GSTIN: "37ABCDE1234F1Z5",
  City: "Nellore",
  Name: "Sri Sai Jewellers (Sample)",
  "BIS License": "HM/C-8123456",
  Address: "12/45 Main Bazar Road, Chinna Bazar",
  State: "Andhra Pradesh",
  District: "Nellore",
  Mobile: "9876543210",
  "Mobile 2": "9123456789",
  "Expiry Date": "2028-12-31",
  Email: "sample@jewellers.com",
  Fax: "0861-234567",
  Website: "https://srisaijewellers.example.com",
  DOB: "1990-05-15",
  Anniversary: "2018-11-20",
};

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
  district: string;
  state: string;
  gstin: string;
  mobileNo2: string;
  email: string;
  fax: string;
  website: string;
  dob: string;
  anniversary: string;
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
  district: "",
  state: "",
  gstin: "",
  mobileNo2: "",
  email: "",
  fax: "",
  website: "",
  dob: "",
  anniversary: "",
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
  const expDate = typeof data.expDate === "string" ? data.expDate : "";

  return {
    id: docSnap.id,
    category: typeof data.category === "string" ? data.category : "Customer",
    bisLicensee: typeof data.bisLicensee === "string" ? data.bisLicensee : "",
    city: typeof data.city === "string" ? data.city : "",
    name: typeof data.name === "string" ? data.name : "",
    mobileNo: typeof data.mobileNo === "string" ? data.mobileNo : "",
    phoneNo: typeof data.phoneNo === "string" ? data.phoneNo : "",
    address: typeof data.address === "string" ? data.address : "",
    district: typeof data.district === "string" ? data.district : "",
    state: typeof data.state === "string" ? data.state : "",
    gstin: typeof data.gstin === "string" ? data.gstin : "",
    mobileNo2: typeof data.mobileNo2 === "string" ? data.mobileNo2 : "",
    email: typeof data.email === "string" ? data.email : "",
    fax: typeof data.fax === "string" ? data.fax : "",
    website: typeof data.website === "string" ? data.website : "",
    dob: typeof data.dob === "string" ? data.dob : "",
    anniversary: typeof data.anniversary === "string" ? data.anniversary : "",
    idProofType:
      typeof data.idProofType === "string" ? data.idProofType : "Aadhaar Card",
    idProofNumber:
      typeof data.idProofNumber === "string" ? data.idProofNumber : "",
    hasExpDate: Boolean(data.hasExpDate || expDate),
    expDate,
    stationType,
    createdAtMs: extractCreatedAtMs(data.createdAt),
    snapshot: docSnap,
  };
}

function normalizeExcelHeaderKey(rawHeader: string): string {
  return rawHeader.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function stringifyExcelCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    return Number.isInteger(value) ? value.toFixed(0) : String(value);
  }
  return String(value).trim();
}

const MONTH_ABBR_MAP: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

function normalizeExcelDateCell(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const raw = stringifyExcelCell(value);
  if (!raw) return "";

  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

  const dmyMatch = raw.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, "0");
    const month = dmyMatch[2].padStart(2, "0");
    const year =
      dmyMatch[3].length === 2 ? `20${dmyMatch[3]}` : dmyMatch[3].padStart(4, "0");
    return `${year}-${month}-${day}`;
  }

  const dMonYMatch = raw.match(/^(\d{1,2})[/\-\s]([A-Za-z]{3,9})[/\-\s](\d{2,4})$/);
  if (dMonYMatch) {
    const month = MONTH_ABBR_MAP[dMonYMatch[2].slice(0, 3).toLowerCase()];
    if (month) {
      const day = dMonYMatch[1].padStart(2, "0");
      const year =
        dMonYMatch[3].length === 2
          ? `20${dMonYMatch[3]}`
          : dMonYMatch[3].padStart(4, "0");
      return `${year}-${month}-${day}`;
    }
  }

  return raw;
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
  const [listFilter, setListFilter] = useState("");
  const [isImportingExcel, setIsImportingExcel] = useState(false);
  const [isExportingExcel, setIsExportingExcel] = useState(false);

  const cursorsRef = useRef<
    Array<QueryDocumentSnapshot<DocumentData> | Timestamp | null>
  >([null]);
  const isSubmittingRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const firstFieldRef = useRef<HTMLButtonElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const importFileInputRef = useRef<HTMLInputElement>(null);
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
      district: record.district,
      state: record.state,
      gstin: record.gstin,
      mobileNo2: record.mobileNo2,
      email: record.email,
      fax: record.fax,
      website: record.website,
      dob: record.dob,
      anniversary: record.anniversary,
      idProofType: record.idProofType || "Aadhaar Card",
      idProofNumber: record.idProofNumber,
      hasExpDate: record.hasExpDate,
      expDate: record.expDate,
      stationType: record.stationType,
    });
    toast.info(`Editing "${record.name}".`);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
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
      district: form.district.trim(),
      state: form.state.trim(),
      gstin: form.gstin.trim().toUpperCase(),
      mobileNo2: form.mobileNo2.trim(),
      email: form.email.trim(),
      fax: form.fax.trim(),
      website: form.website.trim(),
      dob: form.dob.trim(),
      anniversary: form.anniversary.trim(),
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

  const handleDownloadSampleExcel = async () => {
    if (!isSuperAdmin) {
      toast.error("Only Super Admin can download sample Excel.");
      return;
    }
    try {
      await downloadCustomersWorkbook(
        [SAMPLE_CUSTOMER_EXCEL_ROW],
        "customers-sample.xlsx"
      );
      toast.success("Downloaded sample Excel file with 1 dummy customer record.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to generate sample Excel."
      );
    }
  };

  const handleExportExcel = async () => {
    if (!isSuperAdmin) {
      toast.error("Only Super Admin can export customers.");
      return;
    }
    if (isExportingExcel || isImportingExcel) return;

    setIsExportingExcel(true);
    try {
      const snap = await serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:exportExcel"
      );

      const exportRows = snap.docs.map((d) => {
        const c = mapDocToCustomer(d);
        return {
          GSTIN: c.gstin,
          City: c.city,
          Name: c.name,
          "BIS License": c.bisLicensee,
          Address: c.address,
          State: c.state,
          District: c.district,
          Mobile: c.mobileNo,
          "Mobile 2": c.mobileNo2,
          "Expiry Date": c.expDate,
          Email: c.email,
          Fax: c.fax,
          Website: c.website,
          DOB: c.dob,
          Anniversary: c.anniversary,
        };
      });

      const today = new Date();
      const stamp = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(
        2,
        "0"
      )}-${String(today.getDate()).padStart(2, "0")}`;
      await downloadCustomersWorkbook(exportRows, `customers-${stamp}.xlsx`);

      toast.success(`Exported ${exportRows.length} customers to Excel.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to export customers to Excel."
      );
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handleImportExcelFile = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (!isSuperAdmin) {
      toast.error("Only Super Admin can import customers.");
      return;
    }
    if (isImportingExcel || isExportingExcel) return;

    setIsImportingExcel(true);
    try {
      const [buffer, XLSX, existingSnap] = await Promise.all([
        file.arrayBuffer(),
        import("xlsx"),
        serverGetDocs(collection(db, "customers"), "customers:importExisting"),
      ]);

      const workbook = XLSX.read(buffer, { type: "array", cellDates: true });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        toast.error("Selected Excel file does not contain any sheets.");
        return;
      }

      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
        workbook.Sheets[firstSheetName],
        { defval: "", raw: true }
      );

      if (rawRows.length === 0) {
        toast.info("The Excel sheet has no customer rows to import.");
        return;
      }

      const existingByName = new Map<string, string>();
      for (const docSnap of existingSnap.docs) {
        const existingName = String(docSnap.data().name ?? "")
          .trim()
          .toLowerCase();
        if (existingName && !existingByName.has(existingName)) {
          existingByName.set(existingName, docSnap.id);
        }
      }

      const readRowField = (
        normalizedRow: Map<string, unknown>,
        aliases: string[]
      ): unknown => {
        for (const alias of aliases) {
          if (normalizedRow.has(alias)) {
            const val = normalizedRow.get(alias);
            if (val !== undefined && val !== null && String(val).trim() !== "") {
              return val;
            }
          }
        }
        return "";
      };

      type CreateOp = {
        kind: "create";
        payload: CustomerFormState & { createdAt: Timestamp };
      };
      type UpdateOp = {
        kind: "update";
        id: string;
        payload: Partial<CustomerFormState>;
      };
      type ImportOp = CreateOp | UpdateOp;

      const ops: ImportOp[] = [];
      const pendingCreateByName = new Map<string, CreateOp>();
      const queuedUpdateById = new Map<string, UpdateOp>();
      let skippedCount = 0;
      let createdCount = 0;
      let updatedCount = 0;
      const baseMs = Date.now();
      let offsetMs = 0;

      for (const rawRow of rawRows) {
        const normalizedRow = new Map<string, unknown>();
        for (const [colKey, colVal] of Object.entries(rawRow)) {
          const normKey = normalizeExcelHeaderKey(colKey);
          if (normKey) normalizedRow.set(normKey, colVal);
        }

        const name = stringifyExcelCell(
          readRowField(normalizedRow, ["name", "customername", "partyname"])
        );
        if (!name) {
          skippedCount += 1;
          continue;
        }

        const gstin = stringifyExcelCell(
          readRowField(normalizedRow, ["gstin", "gstno", "gstnumber"])
        ).toUpperCase();
        const city = stringifyExcelCell(
          readRowField(normalizedRow, ["city", "place", "town"])
        );
        const bisLicensee = stringifyExcelCell(
          readRowField(normalizedRow, [
            "bislicense",
            "bislicensee",
            "bislis",
            "bislicence",
            "bisno",
          ])
        );
        const address = stringifyExcelCell(
          readRowField(normalizedRow, ["address", "addr"])
        );
        const state = stringifyExcelCell(
          readRowField(normalizedRow, ["state", "statename"])
        );
        const district = stringifyExcelCell(
          readRowField(normalizedRow, ["district", "dist"])
        );
        const mobileNo = stringifyExcelCell(
          readRowField(normalizedRow, ["mobile", "mobileno", "mob", "mobno"])
        );
        const mobileNo2 = stringifyExcelCell(
          readRowField(normalizedRow, [
            "mobile2",
            "mobileno2",
            "mob2",
            "altmobile",
          ])
        );
        const expDate = normalizeExcelDateCell(
          readRowField(normalizedRow, ["expirydate", "expdate", "ed"])
        );
        const email = stringifyExcelCell(
          readRowField(normalizedRow, ["email", "emailid", "mail"])
        );
        const fax = stringifyExcelCell(readRowField(normalizedRow, ["fax"]));
        const website = stringifyExcelCell(
          readRowField(normalizedRow, ["website", "webs", "web", "url"])
        );
        const dob = normalizeExcelDateCell(
          readRowField(normalizedRow, ["dob", "dateofbirth"])
        );
        const anniversary = normalizeExcelDateCell(
          readRowField(normalizedRow, ["anniversary", "anniversarydate"])
        );

        const rowFields: Partial<CustomerFormState> = {
          gstin,
          city,
          name,
          bisLicensee,
          address,
          state,
          district,
          mobileNo,
          mobileNo2,
          expDate,
          hasExpDate: Boolean(expDate),
          email,
          fax,
          website,
          dob,
          anniversary,
        };

        const nameKey = name.toLowerCase();
        const existingId = existingByName.get(nameKey);

        if (existingId) {
          const existingOp = queuedUpdateById.get(existingId);
          if (existingOp) {
            existingOp.payload = { ...existingOp.payload, ...rowFields };
          } else {
            updatedCount += 1;
            const op: UpdateOp = {
              kind: "update",
              id: existingId,
              payload: rowFields,
            };
            queuedUpdateById.set(existingId, op);
            ops.push(op);
          }
        } else {
          const pendingCreate = pendingCreateByName.get(nameKey);
          if (pendingCreate) {
            pendingCreate.payload = { ...pendingCreate.payload, ...rowFields };
          } else {
            createdCount += 1;
            const createPayload: CustomerFormState & { createdAt: Timestamp } = {
              category: "Customer",
              bisLicensee,
              city,
              name,
              mobileNo,
              phoneNo: "",
              address,
              district,
              state,
              gstin,
              mobileNo2,
              email,
              fax,
              website,
              dob,
              anniversary,
              idProofType: "Aadhaar Card",
              idProofNumber: "",
              hasExpDate: Boolean(expDate),
              expDate,
              stationType: "Local",
              createdAt: Timestamp.fromMillis(baseMs + offsetMs++),
            };
            const op: CreateOp = { kind: "create", payload: createPayload };
            pendingCreateByName.set(nameKey, op);
            ops.push(op);
          }
        }
      }

      if (ops.length === 0) {
        toast.info("No valid customer rows (with Name) found in Excel file.");
        return;
      }

      const colRef = collection(db, "customers");
      for (let i = 0; i < ops.length; i += FIRESTORE_BATCH_SIZE) {
        const batch = createWriteBatch();
        const chunk = ops.slice(i, i + FIRESTORE_BATCH_SIZE);
        for (const op of chunk) {
          if (op.kind === "create") {
            batch.set(doc(colRef), op.payload);
          } else {
            batch.update(doc(colRef, op.id), op.payload);
          }
        }
        await batch.commit();
      }

      cursorsRef.current = [null];
      const fresh = await fetchCustomersPage(null, true);
      setItems(fresh.records);
      setPageIndex(0);
      if (fresh.count !== null) {
        setTotalCount(fresh.count);
      }

      const skipNote = skippedCount > 0 ? ` (${skippedCount} skipped)` : "";
      toast.success(
        `Excel import complete: ${createdCount} added, ${updatedCount} updated${skipNote}.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to import Excel file."
      );
    } finally {
      setIsImportingExcel(false);
    }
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

  const filteredListItems = useMemo(() => {
    const term = listFilter.trim().toLowerCase();
    if (!term) return items;
    return items.filter(
      (row) =>
        row.name.toLowerCase().includes(term) ||
        row.city.toLowerCase().includes(term) ||
        row.district.toLowerCase().includes(term) ||
        row.state.toLowerCase().includes(term) ||
        row.mobileNo.toLowerCase().includes(term) ||
        row.mobileNo2.toLowerCase().includes(term) ||
        row.bisLicensee.toLowerCase().includes(term) ||
        row.gstin.toLowerCase().includes(term) ||
        row.email.toLowerCase().includes(term)
    );
  }, [items, listFilter]);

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
    <div className="flex min-h-[calc(100vh-48px)] flex-1 flex-col bg-[#f4f4f6]">
      {/* Top Copper Title Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            CUSTOMER MASTER
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            Total Customers: {totalCount === null ? "..." : totalCount}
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
              !editingId
                ? "border-[#7dd3fc] bg-white text-[#1e293b] shadow-2xs"
                : "border-white/30 bg-white/15 text-white hover:bg-white/25"
            }`}
          >
            Add
          </button>
          {isSuperAdmin ? (
            <>
              <input
                ref={importFileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={(e) => void handleImportExcelFile(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={isImportingExcel || isExportingExcel}
                onClick={() => void handleDownloadSampleExcel()}
                className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#fde68a]/80 bg-[#fffbeb] px-2.5 text-[11.5px] font-medium text-[#b45309] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                Sample Excel
              </button>
              <button
                type="button"
                disabled={isImportingExcel || isExportingExcel}
                onClick={() => importFileInputRef.current?.click()}
                className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#bbf7d0]/60 bg-[#ecfdf5]/95 px-2.5 text-[11.5px] font-medium text-[#047857] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isImportingExcel ? "Importing..." : "Import Excel"}
              </button>
              <button
                type="button"
                disabled={isExportingExcel || isImportingExcel}
                onClick={() => void handleExportExcel()}
                className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/40 bg-white/95 px-2.5 text-[11.5px] font-medium text-[#1e3a8a] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isExportingExcel ? "Exporting..." : "Export Excel"}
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

      {/* Page Content: Customer Form on Top + Full 24-Row Customer List Below (no inner vertical scroll) */}
      <div className="flex-1 p-3 sm:p-4">
        <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-4">
          <form
            ref={formRef}
            onSubmit={handleSave}
            onKeyDown={handleFormKeyDown}
            className="mx-auto w-full max-w-[780px] border border-[#71717a] bg-[#fbf7b5] shadow-xs"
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

            {/* Extra Directory Fields (District, Email, Fax, Website, DOB, Anniversary) */}
            <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 border-t border-[#e5de93] pt-2 sm:grid-cols-2">
              <div className="grid grid-cols-[100px_1fr] items-center gap-2">
                <label
                  htmlFor="cust-district"
                  className="pl-2 text-[11.5px] font-normal text-[#18181b]"
                >
                  District
                </label>
                <input
                  id="cust-district"
                  type="text"
                  maxLength={80}
                  value={form.district}
                  onChange={(e) => updateField("district", e.target.value)}
                  disabled={isSaving}
                  className="h-6.5 w-full border border-[#a1a1aa] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                />
              </div>

              <div className="grid grid-cols-[100px_1fr] items-center gap-2">
                <label
                  htmlFor="cust-email"
                  className="pl-2 text-[11.5px] font-normal text-[#18181b]"
                >
                  Email
                </label>
                <input
                  id="cust-email"
                  type="email"
                  maxLength={120}
                  value={form.email}
                  onChange={(e) => updateField("email", e.target.value)}
                  disabled={isSaving}
                  className="h-6.5 w-full border border-[#a1a1aa] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                />
              </div>

              <div className="grid grid-cols-[100px_1fr] items-center gap-2">
                <label
                  htmlFor="cust-fax"
                  className="pl-2 text-[11.5px] font-normal text-[#18181b]"
                >
                  Fax
                </label>
                <input
                  id="cust-fax"
                  type="text"
                  maxLength={30}
                  value={form.fax}
                  onChange={(e) => updateField("fax", e.target.value)}
                  disabled={isSaving}
                  className="h-6.5 w-full border border-[#a1a1aa] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                />
              </div>

              <div className="grid grid-cols-[100px_1fr] items-center gap-2">
                <label
                  htmlFor="cust-website"
                  className="pl-2 text-[11.5px] font-normal text-[#18181b]"
                >
                  Website
                </label>
                <input
                  id="cust-website"
                  type="text"
                  maxLength={120}
                  value={form.website}
                  onChange={(e) => updateField("website", e.target.value)}
                  disabled={isSaving}
                  className="h-6.5 w-full border border-[#a1a1aa] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                />
              </div>

              <div className="grid grid-cols-[100px_1fr] items-center gap-2">
                <label
                  htmlFor="cust-dob"
                  className="pl-2 text-[11.5px] font-normal text-[#18181b]"
                >
                  DOB
                </label>
                <CustomDatePicker
                  id="cust-dob"
                  ariaLabel="Date of Birth"
                  value={form.dob}
                  onChange={(val) => updateField("dob", val)}
                  disabled={isSaving}
                  placeholder="DOB"
                  compact
                />
              </div>

              <div className="grid grid-cols-[100px_1fr] items-center gap-2">
                <label
                  htmlFor="cust-anniversary"
                  className="pl-2 text-[11.5px] font-normal text-[#18181b]"
                >
                  Anniversary
                </label>
                <CustomDatePicker
                  id="cust-anniversary"
                  ariaLabel="Anniversary Date"
                  value={form.anniversary}
                  onChange={(val) => updateField("anniversary", val)}
                  disabled={isSaving}
                  placeholder="Anniversary"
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

          {/* Bottom Paginated Customers List (limit 24 + Firestore count, ERP register UI) */}
          <section className="flex flex-col border border-[#64748b] bg-white shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#64748b] bg-[#f4f4f6] px-3.5 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[12.5px] font-medium text-[#0f172a]">
                  Customers List
                </h2>
                <span className="rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 py-0.5 text-[10.5px] font-medium text-[#047857]">
                  Total: {totalCount === null ? "..." : totalCount}
                </span>
                <span className="rounded border border-[#cbd5e1] bg-white px-2 py-0.5 text-[10.5px] text-[#475569]">
                  {PAGE_SIZE}/page
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={listFilter}
                  onChange={(e) => setListFilter(e.target.value)}
                  placeholder="Filter current page (Name, City, State, GSTIN, Mobile...)"
                  className="h-7 w-full rounded-xs border border-[#94a3b8] bg-white px-2.5 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] sm:w-72"
                />
                <span className="text-[11px] font-medium text-[#334155]">
                  Showing {rangeStart}-{rangeEnd} of {totalItems}
                </span>
              </div>
            </div>

            {fetchError ? (
              <div className="mx-3.5 mt-2 rounded border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[11.5px] text-[#b91c1c]">
                {fetchError}
              </div>
            ) : null}

            <div className="overflow-x-auto bg-white">
              <table className="w-full min-w-[1420px] border-collapse bg-white text-left">
                <thead>
                  <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[11.5px] font-medium text-[#0f172a]">
                    <th className="w-12 border-r border-[#94a3b8] px-2 py-1.5 text-center">
                      SNo
                    </th>
                    <th className="border-r border-[#94a3b8] px-2.5 py-1.5">
                      GSTIN
                    </th>
                    <th className="border-r border-[#94a3b8] px-2.5 py-1.5">
                      City
                    </th>
                    <th className="min-w-[180px] border-r border-[#94a3b8] px-2.5 py-1.5">
                      Name
                    </th>
                    <th className="border-r border-[#94a3b8] px-2.5 py-1.5">
                      BIS License
                    </th>
                    <th className="min-w-[180px] border-r border-[#94a3b8] px-2.5 py-1.5">
                      Address
                    </th>
                    <th className="border-r border-[#94a3b8] px-2.5 py-1.5">
                      State
                    </th>
                    <th className="border-r border-[#94a3b8] px-2.5 py-1.5">
                      District
                    </th>
                    <th className="border-r border-[#94a3b8] px-2.5 py-1.5">
                      Mobile
                    </th>
                    <th className="border-r border-[#94a3b8] px-2.5 py-1.5">
                      Mobile 2
                    </th>
                    <th className="border-r border-[#94a3b8] px-2.5 py-1.5">
                      Expiry Date
                    </th>
                    <th className="border-r border-[#94a3b8] px-2.5 py-1.5">
                      Email
                    </th>
                    <th className="border-r border-[#94a3b8] px-2.5 py-1.5">
                      Fax
                    </th>
                    <th className="border-r border-[#94a3b8] px-2.5 py-1.5">
                      Website
                    </th>
                    <th className="border-r border-[#94a3b8] px-2.5 py-1.5">
                      DOB
                    </th>
                    <th
                      className={`px-2.5 py-1.5 ${
                        isSuperAdmin ? "border-r border-[#94a3b8]" : ""
                      }`}
                    >
                      Anniversary
                    </th>
                    {isSuperAdmin && (
                      <th className="sticky right-0 z-10 w-24 border-l border-[#94a3b8] bg-[#8ed3f4] px-2 py-1.5 text-center shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.16)]">
                        Action
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="text-[11.5px] text-[#171717]">
                  {isLoading ? (
                    Array.from({ length: 6 }).map((_, idx) => (
                      <tr
                        key={`cm-skel-${idx}`}
                        className="border-b border-[#cbd5e1] bg-white"
                      >
                        <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-1.5 text-center text-[#334155]">
                          {idx + 1}
                        </td>
                        {Array.from({ length: 15 }).map((__, colIdx) => (
                          <td
                            key={`cm-skel-${idx}-${colIdx}`}
                            className="border-r border-[#cbd5e1] px-2.5 py-1.5 last:border-r-0"
                          >
                            <div className="h-3.5 w-16 rounded bg-[#e2e8f0]" />
                          </td>
                        ))}
                        {isSuperAdmin && (
                          <td className="sticky right-0 z-10 border-l border-[#cbd5e1] bg-white px-2 py-1.5">
                            <div className="mx-auto h-3.5 w-12 rounded bg-[#e2e8f0]" />
                          </td>
                        )}
                      </tr>
                    ))
                  ) : filteredListItems.length === 0 ? (
                    <tr className="border-b border-[#cbd5e1] bg-white">
                      <td
                        colSpan={isSuperAdmin ? 17 : 16}
                        className="py-10 text-center text-[12px] text-[#64748b]"
                      >
                        No customers found.
                      </td>
                    </tr>
                  ) : (
                    filteredListItems.map((row, idx) => (
                      <tr
                        key={row.id}
                        className={`group border-b border-[#cbd5e1] transition-colors ${
                          editingId === row.id
                            ? "bg-[#e0f2fe]"
                            : "bg-white hover:bg-[#fefce8]"
                        }`}
                      >
                        <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/30 px-2 py-1.5 text-center font-medium text-[#334155]">
                          {startSerial + idx + 1}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 uppercase tabular-nums">
                          {row.gstin || "—"}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                          {row.city || "—"}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 font-medium text-[#171717]">
                          {row.name}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                          {row.bisLicensee || "—"}
                        </td>
                        <td className="max-w-[220px] truncate border-r border-[#cbd5e1] px-2.5 py-1.5">
                          {row.address || "—"}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                          {row.state || "—"}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                          {row.district || "—"}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 tabular-nums">
                          {row.mobileNo || "—"}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 tabular-nums">
                          {row.mobileNo2 || "—"}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 tabular-nums">
                          {row.expDate || "—"}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                          {row.email || "—"}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 tabular-nums">
                          {row.fax || "—"}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                          {row.website || "—"}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 tabular-nums">
                          {row.dob || "—"}
                        </td>
                        <td
                          className={`border-[#cbd5e1] px-2.5 py-1.5 tabular-nums ${
                            isSuperAdmin ? "border-r" : ""
                          }`}
                        >
                          {row.anniversary || "—"}
                        </td>
                        {isSuperAdmin && (
                          <td
                            className={`sticky right-0 z-10 border-l border-[#cbd5e1] px-2 py-1 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.12)] ${
                              editingId === row.id
                                ? "bg-[#e0f2fe]"
                                : "bg-white group-hover:bg-[#fefce8]"
                            }`}
                          >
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
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex shrink-0 items-center justify-between border-t border-[#64748b] bg-[#f4f4f6] px-3.5 py-2 text-[11.5px]">
              <span className="font-medium text-[#334155]">
                Page {pageIndex + 1} of {totalPages} · {totalItems} total customers
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePrevPage}
                  disabled={!hasPrevPage}
                  className="inline-flex h-7 cursor-pointer items-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-3 font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Previous
                </button>
                <button
                  type="button"
                  onClick={handleNextPage}
                  disabled={!hasNextPage}
                  className="inline-flex h-7 cursor-pointer items-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-3 font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Next
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>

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
