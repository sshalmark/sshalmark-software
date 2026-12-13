"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  collection,
  orderBy,
  query,
  Timestamp,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverGetDocs } from "@/lib/firestoreServer";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { PrintIcon } from "@/components/Icons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

interface CustomerInfoRow {
  id: string;
  category: string;
  gstin: string;
  city: string;
  name: string;
  bisLicensee: string;
  address: string;
  state: string;
  district: string;
  mobileNo: string;
  mobileNo2: string;
  phoneNo: string;
  hasExpDate: boolean;
  expDate: string;
  createdDateIso: string;
  createdAtMs: number;
}

const DEFAULT_CATEGORIES = ["Customer", "Dealer", "Retailer", "Job Work"];

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function toIsoDate(ms: number): string {
  const dt = new Date(ms);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatDateReadable(isoDate: string): string {
  if (!isoDate) return "—";
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
    .format(new Date(parts[0], parts[1] - 1, parts[2]))
    .replaceAll(" ", "-");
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
  return 0;
}

function mapDocToCustomerInfo(
  docSnap: QueryDocumentSnapshot<DocumentData>
): CustomerInfoRow {
  const d = docSnap.data();
  const createdMs = extractCreatedAtMs(d.createdAt);
  const city = String(d.city ?? "").trim();
  const district = String(d.district ?? d.city ?? "").trim();

  return {
    id: docSnap.id,
    category: String(d.category ?? "Customer").trim() || "Customer",
    gstin: String(d.gstin ?? "").trim().toUpperCase(),
    city,
    name: String(d.name ?? "").trim(),
    bisLicensee: String(d.bisLicensee ?? "").trim(),
    address: String(d.address ?? "").trim(),
    state: String(d.state ?? "").trim(),
    district,
    mobileNo: String(d.mobileNo ?? "").trim(),
    mobileNo2: String(d.mobileNo2 ?? "").trim(),
    phoneNo: String(d.phoneNo ?? "").trim(),
    hasExpDate: Boolean(d.hasExpDate),
    expDate: String(d.expDate ?? "").trim(),
    createdDateIso: createdMs > 0 ? toIsoDate(createdMs) : "",
    createdAtMs: createdMs,
  };
}

async function fetchCustomersInfoDirectory(): Promise<{
  customers: CustomerInfoRow[];
  masterCities: string[];
  masterStates: string[];
}> {
  const [custSnap, citySnap, stateSnap] = await Promise.all([
    serverGetDocs(
      query(collection(db, "customers"), orderBy("name", "asc")),
      "customers:infoRegister"
    ),
    serverGetDocs(
      query(collection(db, "cities"), orderBy("name", "asc")),
      "cities:infoRegister"
    ),
    serverGetDocs(
      query(collection(db, "states"), orderBy("name", "asc")),
      "states:infoRegister"
    ),
  ]);

  return {
    customers: custSnap.docs.map(mapDocToCustomerInfo),
    masterCities: citySnap.docs
      .map((d) => String(d.data().name ?? "").trim())
      .filter(Boolean),
    masterStates: stateSnap.docs
      .map((d) => String(d.data().name ?? "").trim())
      .filter(Boolean),
  };
}

export function CustomersInfoModule() {
  const toast = useToast();

  // Filter controls
  const [enableCreatedFilter, setEnableCreatedFilter] = useState(false);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const [categoryFilter, setCategoryFilter] = useState("");
  const [cityFilter, setCityFilter] = useState("");
  const [districtFilter, setDistrictFilter] = useState("");
  const [stateFilter, setStateFilter] = useState("");

  const [phoneQuery, setPhoneQuery] = useState("");
  const [nameQuery, setNameQuery] = useState("");
  const debouncedPhoneQuery = useDebouncedValue(phoneQuery, 150);
  const debouncedNameQuery = useDebouncedValue(nameQuery, 150);

  const [enableBisExpFilter, setEnableBisExpFilter] = useState(false);
  const [bisExpFrom, setBisExpFrom] = useState("");
  const [bisExpTo, setBisExpTo] = useState("");

  // Directory data
  const [rows, setRows] = useState<CustomerInfoRow[]>([]);
  const [masterCities, setMasterCities] = useState<string[]>([]);
  const [masterStates, setMasterStates] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Initial server load (zero caching)
  useEffect(() => {
    const today = getTodayIso();
    let active = true;

    fetchCustomersInfoDirectory()
      .then((res) => {
        if (!active) return;
        setFromDate(today);
        setToDate(today);
        setBisExpFrom(today);
        setBisExpTo(today);
        setRows(res.customers);
        setMasterCities(res.masterCities);
        setMasterStates(res.masterStates);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setFromDate(today);
        setToDate(today);
        setBisExpFrom(today);
        setBisExpTo(today);
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Customer Info Register."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const handleShow = async () => {
    if (enableCreatedFilter && fromDate && toDate && fromDate > toDate) {
      toast.error("From Date cannot be later than To Date.");
      return;
    }
    if (
      enableBisExpFilter &&
      bisExpFrom &&
      bisExpTo &&
      bisExpFrom > bisExpTo
    ) {
      toast.error("BIS Exp From Date cannot be later than To Date.");
      return;
    }

    setIsRefreshing(true);
    try {
      const res = await fetchCustomersInfoDirectory();
      setRows(res.customers);
      setMasterCities(res.masterCities);
      setMasterStates(res.masterStates);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to refresh Customer Info Register."
      );
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleResetFilters = () => {
    const today = getTodayIso();
    setEnableCreatedFilter(false);
    setFromDate(today);
    setToDate(today);
    setCategoryFilter("");
    setCityFilter("");
    setDistrictFilter("");
    setStateFilter("");
    setPhoneQuery("");
    setNameQuery("");
    setEnableBisExpFilter(false);
    setBisExpFrom(today);
    setBisExpTo(today);
    toast.info("Filters reset.");
  };

  const categoryOptions = useMemo<SelectOption[]>(() => {
    const set = new Set<string>(DEFAULT_CATEGORIES);
    for (const r of rows) {
      if (r.category) set.add(r.category);
    }
    return Array.from(set)
      .sort((a, b) => a.localeCompare(b))
      .map((c) => ({ value: c, label: c }));
  }, [rows]);

  const cityOptions = useMemo<SelectOption[]>(() => {
    const map = new Map<string, string>();
    for (const c of masterCities) {
      if (c && !map.has(c.toLowerCase())) map.set(c.toLowerCase(), c);
    }
    for (const r of rows) {
      if (r.city && !map.has(r.city.toLowerCase())) {
        map.set(r.city.toLowerCase(), r.city);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => a.localeCompare(b))
      .map((c) => ({ value: c, label: c }));
  }, [masterCities, rows]);

  const districtOptions = useMemo<SelectOption[]>(() => {
    const map = new Map<string, string>();
    for (const r of rows) {
      if (r.district && !map.has(r.district.toLowerCase())) {
        map.set(r.district.toLowerCase(), r.district);
      }
    }
    for (const c of masterCities) {
      if (c && !map.has(c.toLowerCase())) map.set(c.toLowerCase(), c);
    }
    return Array.from(map.values())
      .sort((a, b) => a.localeCompare(b))
      .map((d) => ({ value: d, label: d }));
  }, [masterCities, rows]);

  const stateOptions = useMemo<SelectOption[]>(() => {
    const map = new Map<string, string>();
    for (const s of masterStates) {
      if (s && !map.has(s.toLowerCase())) map.set(s.toLowerCase(), s);
    }
    for (const r of rows) {
      if (r.state && !map.has(r.state.toLowerCase())) {
        map.set(r.state.toLowerCase(), r.state);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => a.localeCompare(b))
      .map((s) => ({ value: s, label: s }));
  }, [masterStates, rows]);

  const displayedRows = useMemo(() => {
    const pQuery = debouncedPhoneQuery.trim().toLowerCase();
    const nQuery = debouncedNameQuery.trim().toLowerCase();

    return rows.filter((row) => {
      if (
        enableCreatedFilter &&
        ((fromDate && (!row.createdDateIso || row.createdDateIso < fromDate)) ||
          (toDate && (!row.createdDateIso || row.createdDateIso > toDate)))
      ) {
        return false;
      }

      if (
        categoryFilter &&
        row.category.toLowerCase() !== categoryFilter.toLowerCase()
      ) {
        return false;
      }

      if (cityFilter && row.city.toLowerCase() !== cityFilter.toLowerCase()) {
        return false;
      }

      if (
        districtFilter &&
        row.district.toLowerCase() !== districtFilter.toLowerCase()
      ) {
        return false;
      }

      if (
        stateFilter &&
        row.state.toLowerCase() !== stateFilter.toLowerCase()
      ) {
        return false;
      }

      if (pQuery) {
        const matchPhone =
          row.mobileNo.toLowerCase().includes(pQuery) ||
          row.mobileNo2.toLowerCase().includes(pQuery) ||
          row.phoneNo.toLowerCase().includes(pQuery);
        if (!matchPhone) return false;
      }

      if (nQuery) {
        const matchName =
          row.name.toLowerCase().includes(nQuery) ||
          row.bisLicensee.toLowerCase().includes(nQuery) ||
          row.gstin.toLowerCase().includes(nQuery);
        if (!matchName) return false;
      }

      if (enableBisExpFilter) {
        if (!row.expDate) return false;
        if (bisExpFrom && row.expDate < bisExpFrom) return false;
        if (bisExpTo && row.expDate > bisExpTo) return false;
      }

      return true;
    });
  }, [
    bisExpFrom,
    bisExpTo,
    categoryFilter,
    cityFilter,
    debouncedNameQuery,
    debouncedPhoneQuery,
    districtFilter,
    enableBisExpFilter,
    enableCreatedFilter,
    fromDate,
    rows,
    stateFilter,
    toDate,
  ]);

  const loadingState = isLoading || isRefreshing;

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:h-auto print:overflow-visible print:bg-white">
      {/* Top ERP Window Title Bar */}
      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 py-1 text-white print:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            CUSTOMER INFO REGISTER
          </span>
        </div>

        {/* Center Created Date Range Check + From / To Pickers */}
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-white/95">
            <input
              type="checkbox"
              checked={enableCreatedFilter}
              onChange={(e) => setEnableCreatedFilter(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[#18a957]"
            />
            <span>From</span>
          </label>
          <div className="w-36 text-[#171717]">
            <CustomDatePicker
              id="cir-from"
              ariaLabel="Created From Date"
              value={fromDate}
              onChange={setFromDate}
              placeholder="From date"
              compact
              disabled={!enableCreatedFilter}
            />
          </div>

          <span className="text-white/95">To</span>
          <div className="w-36 text-[#171717]">
            <CustomDatePicker
              id="cir-to"
              ariaLabel="Created To Date"
              value={toDate}
              onChange={setToDate}
              placeholder="To date"
              compact
              disabled={!enableCreatedFilter}
            />
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleShow()}
            disabled={loadingState}
            className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#f5d0a9] bg-white px-3 text-[11.5px] font-medium text-[#1e293b] shadow-2xs transition-colors hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isRefreshing ? "Loading..." : "Show"}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25"
          >
            <PrintIcon className="h-3 w-3" />
            <span>Print</span>
          </button>
          <Link
            href="/"
            className="inline-flex h-6.5 items-center rounded border border-white/35 bg-[#f4f4f5] px-3 text-[11.5px] font-medium text-[#27272a] transition-colors hover:bg-white"
          >
            Exit
          </Link>
        </div>
      </div>

      {/* Print-only Header */}
      <div className="hidden border-b border-[#171717] pb-2 print:block">
        <div className="flex items-center justify-between">
          <h1 className="text-[16px] font-medium text-[#171717]">
            SS Halmark — Customer Info Register
          </h1>
          <span className="text-[11.5px] text-[#52525b]">
            Total Members: {displayedRows.length}
          </span>
        </div>
        <div className="mt-1 text-[11px] text-[#52525b]">
          Category: {categoryFilter || "All"} · City: {cityFilter || "All"} ·
          State: {stateFilter || "All"}
        </div>
      </div>

      {/* 2-Row Filter Strip matching screenshot */}
      <div className="shrink-0 space-y-1.5 border-b border-[#94a3b8] bg-[#f4f4f6] px-3 py-2 text-[12px] print:hidden">
        {/* Row 1: Category, City, District, State */}
        <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex items-center gap-2">
            <label
              htmlFor="cir-category"
              className="w-20 shrink-0 font-medium text-[#1e3a8a]"
            >
              Category
            </label>
            <div className="min-w-0 flex-1">
              <SearchableSelect
                id="cir-category"
                ariaLabel="Category"
                value={categoryFilter}
                onChange={setCategoryFilter}
                options={categoryOptions}
                placeholder="All Categories"
                searchPlaceholder="Search category..."
                allowClear
                compact
                advanceOnEnterSelect={false}
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="cir-city"
              className="w-16 shrink-0 font-medium text-[#1e3a8a]"
            >
              City
            </label>
            <div className="min-w-0 flex-1">
              <SearchableSelect
                id="cir-city"
                ariaLabel="City"
                value={cityFilter}
                onChange={setCityFilter}
                options={cityOptions}
                placeholder="All Cities"
                searchPlaceholder="Search city..."
                allowClear
                compact
                advanceOnEnterSelect={false}
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="cir-district"
              className="w-16 shrink-0 font-medium text-[#1e3a8a]"
            >
              District
            </label>
            <div className="min-w-0 flex-1">
              <SearchableSelect
                id="cir-district"
                ariaLabel="District"
                value={districtFilter}
                onChange={setDistrictFilter}
                options={districtOptions}
                placeholder="All Districts"
                searchPlaceholder="Search district..."
                allowClear
                compact
                advanceOnEnterSelect={false}
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="cir-state"
              className="w-14 shrink-0 font-medium text-[#1e3a8a]"
            >
              State
            </label>
            <div className="min-w-0 flex-1">
              <SearchableSelect
                id="cir-state"
                ariaLabel="State"
                value={stateFilter}
                onChange={setStateFilter}
                options={stateOptions}
                placeholder="All States"
                searchPlaceholder="Search state..."
                allowClear
                compact
                advanceOnEnterSelect={false}
              />
            </div>
          </div>
        </div>

        {/* Row 2: Phone No., Search by Name, BIS EXP From / To */}
        <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex items-center gap-2">
            <label
              htmlFor="cir-phone"
              className="w-20 shrink-0 font-medium text-[#1e3a8a]"
            >
              Phone No.
            </label>
            <input
              id="cir-phone"
              type="text"
              value={phoneQuery}
              onChange={(e) => setPhoneQuery(e.target.value)}
              placeholder="Search mobile / phone..."
              className="h-7 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="cir-name"
              className="w-28 shrink-0 font-medium text-[#1e3a8a]"
            >
              Search by Name
            </label>
            <input
              id="cir-name"
              type="text"
              value={nameQuery}
              onChange={(e) => setNameQuery(e.target.value)}
              placeholder="Name, BIS, GSTIN..."
              className="h-7 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-[#171717]">
              <input
                type="checkbox"
                checked={enableBisExpFilter}
                onChange={(e) => setEnableBisExpFilter(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[#18a957]"
              />
              <span>BIS EXP</span>
            </label>
            <div className="w-36">
              <CustomDatePicker
                id="cir-bis-from"
                ariaLabel="BIS Expiry From"
                value={bisExpFrom}
                onChange={setBisExpFrom}
                placeholder="From date"
                compact
                disabled={!enableBisExpFilter}
              />
            </div>
            <div className="w-36">
              <CustomDatePicker
                id="cir-bis-to"
                ariaLabel="BIS Expiry To"
                value={bisExpTo}
                onChange={setBisExpTo}
                placeholder="To date"
                compact
                disabled={!enableBisExpFilter}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Full-Viewport Gray Data Grid */}
      <div className="min-h-0 flex-1 overflow-auto border-b border-[#64748b] bg-[#9ca3af] print:overflow-visible print:border-[#d4d4d8] print:bg-white">
        <table className="w-full min-w-[1120px] border-collapse bg-white text-left">
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
              <th className="w-12 border-r border-[#94a3b8] px-2 py-1.5 text-[11px] font-medium">
                SNo
              </th>
              <th className="w-36 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                GSTin
              </th>
              <th className="w-28 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                City
              </th>
              <th className="min-w-[200px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                Name
              </th>
              <th className="w-32 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                BIS Licensee
              </th>
              <th className="min-w-[220px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                Address
              </th>
              <th className="w-32 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                State
              </th>
              <th className="w-28 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                District
              </th>
              <th className="w-36 px-2 py-1.5 text-[11.5px] font-medium">
                Mobile.No
              </th>
            </tr>
          </thead>

          <tbody>
            {loadingState ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <tr
                  key={`cir-skel-${idx}`}
                  className="border-b border-[#cbd5e1] bg-white"
                >
                  <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-1.5 text-[11.5px] text-[#334155]">
                    {idx + 1}
                  </td>
                  {Array.from({ length: 8 }).map((__, colIdx) => (
                    <td
                      key={`cir-skel-${idx}-${colIdx}`}
                      className="border-r border-[#cbd5e1] px-2 py-1.5 last:border-r-0"
                    >
                      <div className="h-3.5 w-20 rounded bg-[#e2e8f0]" />
                    </td>
                  ))}
                </tr>
              ))
            ) : displayedRows.length === 0 ? (
              <tr className="border-b border-[#64748b] bg-white">
                <td
                  colSpan={9}
                  className="px-4 py-8 text-center text-[12px] text-[#64748b]"
                >
                  No customers found matching the selected filters.
                </td>
              </tr>
            ) : (
              displayedRows.map((row, idx) => (
                <tr
                  key={row.id}
                  className="border-b border-[#cbd5e1] bg-white transition-colors hover:bg-[#fefce8]"
                >
                  <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/30 px-2 py-1 text-[11.5px] text-[#334155]">
                    {idx + 1}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11px] tabular-nums text-[#334155]">
                    {row.gstin || "—"}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] text-[#334155]">
                    {row.city || "—"}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2.5 py-1">
                    <div className="text-[12px] font-medium text-[#171717]">
                      {row.name || "—"}
                    </div>
                    <div className="text-[10.5px] text-[#64748b]">
                      {row.category}
                      {row.expDate ? ` · BIS Exp: ${formatDateReadable(row.expDate)}` : ""}
                    </div>
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] text-[#171717]">
                    {row.bisLicensee || "—"}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-[11.5px] text-[#475569]">
                    {row.address || "—"}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] text-[#334155]">
                    {row.state || "—"}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] text-[#334155]">
                    {row.district || "—"}
                  </td>
                  <td className="px-2 py-1 text-[11.5px] tabular-nums text-[#171717]">
                    <div>{row.mobileNo || row.phoneNo || "—"}</div>
                    {row.mobileNo2 && (
                      <div className="text-[10.5px] text-[#64748b]">
                        Alt: {row.mobileNo2}
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Bottom Footer: Cancel + Total Members */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 bg-[#f4f4f6] px-4 py-2 print:border-t print:border-[#d4d4d8] print:bg-white">
        <div className="flex items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={handleResetFilters}
            className="inline-flex h-7 min-w-[90px] cursor-pointer items-center justify-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0]"
          >
            Cancel
          </button>
          <Link
            href="/masters/customer-master"
            className="inline-flex h-7 items-center rounded-sm border border-[#18a957]/40 bg-[#ecfdf5] px-3 text-[11.5px] font-medium text-[#047857] hover:bg-[#d1fae5]"
          >
            + Customer Master
          </Link>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <span className="text-[12px] font-medium text-[#b91c1c]">
            &#9658; Total Members
          </span>
          <div className="flex h-7 w-28 items-center justify-end rounded-xs border border-[#64748b] bg-white px-2 text-[12.5px] font-medium tabular-nums text-[#171717]">
            {displayedRows.length}
          </div>
        </div>
      </div>
    </div>
  );
}
