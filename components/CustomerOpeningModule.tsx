"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import Link from "next/link";
import {
  collection,
  doc,
  orderBy,
  query,
  Timestamp,
  where,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { createWriteBatch, serverGetDocs } from "@/lib/firestoreServer";
import { useAuth } from "@/components/AuthProvider";
import { DeleteActionButton } from "@/components/ActionButtons";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { NumberInput } from "@/components/NumberInput";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { useToast } from "@/components/ToastProvider";

type OpeningBillType = "CASH BILL" | "HALLMARKING BILL" | "TEST CERTIFICATE";

const OPENING_TYPE_OPTIONS: SelectOption[] = [
  { value: "CASH BILL", label: "CASH BILL" },
  { value: "HALLMARKING BILL", label: "HALLMARKING BILL" },
  { value: "TEST CERTIFICATE", label: "TEST CERTIFICATE" },
];

interface CustomerItem {
  id: string;
  name: string;
  city: string;
}

interface OpeningGridRow {
  localKey: string;
  docId?: string;
  city: string;
  customerId: string;
  customerName: string;
  amount: number;
  isDirty?: boolean;
  isNew?: boolean;
}

function roundTwo(n: number): number {
  return Math.round(n * 100) / 100;
}

function getFyStartIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const fyYear = m >= 4 ? y : y - 1;
  return `${fyYear}-04-01`;
}

async function fetchCustomersAndCities(): Promise<{
  customers: CustomerItem[];
  cities: string[];
}> {
  const [custSnap, citySnap] = await Promise.all([
    serverGetDocs(
      query(collection(db, "customers"), orderBy("name", "asc")),
      "customers:openings"
    ),
    serverGetDocs(
      query(collection(db, "cities"), orderBy("cityName", "asc")),
      "cities:openings"
    ),
  ]);

  const customers: CustomerItem[] = custSnap.docs
    .map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: String(data.name ?? "").trim(),
        city: String(data.city ?? "").trim(),
      };
    })
    .filter((c) => Boolean(c.name));

  const citySet = new Set<string>();
  for (const d of citySnap.docs) {
    const cname = String(d.data().cityName ?? "").trim();
    if (cname) citySet.add(cname);
  }
  for (const c of customers) {
    if (c.city) citySet.add(c.city);
  }

  return {
    customers,
    cities: Array.from(citySet).sort((a, b) => a.localeCompare(b)),
  };
}

async function fetchOpeningsForTypeAndDate(
  billType: OpeningBillType,
  openingDate: string
): Promise<OpeningGridRow[]> {
  const snap = await serverGetDocs(
    query(
      collection(db, "customerOpenings"),
      where("billType", "==", billType)
    ),
    "customerOpenings:byType"
  );

  const list: OpeningGridRow[] = [];
  for (const docSnap of snap.docs) {
    const d = docSnap.data();
    const docDate = String(d.openingDate ?? "").trim();
    if (openingDate && docDate && docDate !== openingDate) continue;

    list.push({
      localKey: docSnap.id,
      docId: docSnap.id,
      city: String(d.city ?? "").trim(),
      customerId: String(d.customerId ?? "").trim(),
      customerName: String(d.customerName ?? "").trim(),
      amount: roundTwo(Number(d.amount ?? 0)),
      isDirty: false,
      isNew: false,
    });
  }

  list.sort((a, b) => a.customerName.localeCompare(b.customerName));
  return list;
}

export function CustomerOpeningModule() {
  const toast = useToast();
  const { isSuperAdmin } = useAuth();

  const [billType, setBillType] = useState<OpeningBillType>("CASH BILL");
  const [openingDate, setOpeningDate] = useState("");

  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [cities, setCities] = useState<string[]>([]);

  const [selectedCity, setSelectedCity] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [amountInput, setAmountInput] = useState("");

  const [rows, setRows] = useState<OpeningGridRow[]>([]);
  const [deletedDocIds, setDeletedDocIds] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const cityRef = useRef<HTMLButtonElement>(null);
  const customerRef = useRef<HTMLButtonElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const isSubmittingRef = useRef(false);

  // Avoid calling new Date() during initial render for cacheComponents compatibility
  useEffect(() => {
    let active = true;
    const fyStart = getFyStartIso();

    Promise.all([
      fetchCustomersAndCities(),
      fetchOpeningsForTypeAndDate("CASH BILL", fyStart),
    ])
      .then(([masterRes, openingsRes]) => {
        if (!active) return;
        setOpeningDate(fyStart);
        setCustomers(masterRes.customers);
        setCities(masterRes.cities);
        setRows(openingsRes);
        setDeletedDocIds([]);
        setIsLoading(false);
        cityRef.current?.focus();
      })
      .catch((err: unknown) => {
        if (!active) return;
        setOpeningDate(fyStart);
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load customer openings."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const loadOpenings = useCallback(
    async (nextType: OpeningBillType, nextDate: string) => {
      if (!nextDate) return;
      setIsLoading(true);
      try {
        const fetched = await fetchOpeningsForTypeAndDate(nextType, nextDate);
        setRows(fetched);
        setDeletedDocIds([]);
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to fetch customer openings."
        );
      } finally {
        setIsLoading(false);
      }
    },
    [toast]
  );

  const handleTypeChange = (nextType: string) => {
    const validType = nextType as OpeningBillType;
    setBillType(validType);
    void loadOpenings(validType, openingDate);
  };

  const handleDateChange = (nextDate: string) => {
    setOpeningDate(nextDate);
    void loadOpenings(billType, nextDate);
  };

  const cityOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: "All Cities" },
      ...cities.map((c) => ({ value: c, label: c })),
    ],
    [cities]
  );

  const filteredCustomers = useMemo(() => {
    if (!selectedCity) return customers;
    return customers.filter(
      (c) => c.city.toLowerCase() === selectedCity.toLowerCase()
    );
  }, [customers, selectedCity]);

  const customerOptions = useMemo<SelectOption[]>(
    () =>
      filteredCustomers.map((c) => ({
        value: c.id,
        label: c.city ? `${c.name} (${c.city})` : c.name,
      })),
    [filteredCustomers]
  );

  const handleCitySelect = (nextCity: string) => {
    setSelectedCity(nextCity);
    if (nextCity && selectedCustomerId) {
      const cust = customers.find((c) => c.id === selectedCustomerId);
      if (cust && cust.city.toLowerCase() !== nextCity.toLowerCase()) {
        setSelectedCustomerId("");
      }
    }
  };

  const handleCustomerSelect = (custId: string) => {
    setSelectedCustomerId(custId);
    const cust = customers.find((c) => c.id === custId);
    if (cust && !selectedCity && cust.city) {
      setSelectedCity(cust.city);
    }

    const existing = rows.find((r) => r.customerId === custId);
    if (existing) {
      setAmountInput(String(existing.amount));
    }
  };

  const handleAddRowToGrid = () => {
    if (!selectedCustomerId) {
      toast.error("Please select a Customer Name.");
      customerRef.current?.focus();
      return false;
    }

    const parsedAmount = roundTwo(Number(amountInput));
    if (amountInput.trim() === "" || Number.isNaN(parsedAmount)) {
      toast.error("Please enter a valid Amount.");
      amountRef.current?.focus();
      return false;
    }

    const customer = customers.find((c) => c.id === selectedCustomerId);
    if (!customer) {
      toast.error("Selected customer not found.");
      return false;
    }

    const resolvedCity = customer.city || selectedCity;

    setRows((prev) => {
      const existingIdx = prev.findIndex(
        (r) => r.customerId === customer.id
      );
      if (existingIdx >= 0) {
        return prev.map((r, i) =>
          i === existingIdx
            ? {
                ...r,
                city: resolvedCity,
                customerName: customer.name,
                amount: parsedAmount,
                isDirty: true,
              }
            : r
        );
      }

      return [
        ...prev,
        {
          localKey: `new-${customer.id}-${Date.now()}`,
          city: resolvedCity,
          customerId: customer.id,
          customerName: customer.name,
          amount: parsedAmount,
          isDirty: true,
          isNew: true,
        },
      ];
    });

    setSelectedCustomerId("");
    setAmountInput("");
    customerRef.current?.focus();
    return true;
  };

  const handleAmountKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    handleAddRowToGrid();
  };

  const handleRowClick = (row: OpeningGridRow) => {
    setSelectedCity(row.city);
    setSelectedCustomerId(row.customerId);
    setAmountInput(String(row.amount));
    amountRef.current?.focus();
  };

  const handleRemoveRow = (row: OpeningGridRow) => {
    if (row.docId && !isSuperAdmin) {
      toast.error("Only Super Admin can delete saved opening entries.");
      return;
    }
    setRows((prev) => prev.filter((r) => r.localKey !== row.localKey));
    if (row.docId) {
      setDeletedDocIds((prev) =>
        prev.includes(row.docId!) ? prev : [...prev, row.docId!]
      );
    }
  };

  const handleEntryReset = () => {
    setSelectedCity("");
    setSelectedCustomerId("");
    setAmountInput("");
    cityRef.current?.focus();
  };

  const handleCancel = () => {
    handleEntryReset();
    void loadOpenings(billType, openingDate);
    toast.info("Changes discarded.");
  };

  const handleSaveAll = async () => {
    if (isSubmittingRef.current || isSaving) return;

    // Include an uncommitted top-bar entry seamlessly if filled out
    let workingRows = [...rows];
    if (selectedCustomerId && amountInput.trim() !== "") {
      const parsed = roundTwo(Number(amountInput));
      const cust = customers.find((c) => c.id === selectedCustomerId);
      if (cust && !Number.isNaN(parsed)) {
        const idx = workingRows.findIndex((r) => r.customerId === cust.id);
        const resolvedCity = cust.city || selectedCity;
        if (idx >= 0) {
          workingRows = workingRows.map((r, i) =>
            i === idx
              ? {
                  ...r,
                  city: resolvedCity,
                  customerName: cust.name,
                  amount: parsed,
                  isDirty: true,
                }
              : r
          );
        } else {
          workingRows.push({
            localKey: `new-${cust.id}-${Date.now()}`,
            city: resolvedCity,
            customerId: cust.id,
            customerName: cust.name,
            amount: parsed,
            isDirty: true,
            isNew: true,
          });
        }
      }
    }

    const pendingWrites = workingRows.filter((r) => r.isNew || r.isDirty);
    if (pendingWrites.length === 0 && deletedDocIds.length === 0) {
      toast.info("No changes to save.");
      return;
    }

    if (!openingDate) {
      toast.error("Please select a Date.");
      return;
    }

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      const batch = createWriteBatch();
      const now = Timestamp.now();

      for (const delId of deletedDocIds) {
        batch.delete(doc(db, "customerOpenings", delId));
      }

      for (const row of pendingWrites) {
        const payload = {
          billType,
          openingDate,
          city: row.city,
          customerId: row.customerId,
          customerName: row.customerName,
          amount: row.amount,
          updatedAt: now,
        };

        if (row.docId && !row.isNew) {
          batch.update(doc(db, "customerOpenings", row.docId), payload);
        } else {
          const newRef = doc(collection(db, "customerOpenings"));
          batch.set(newRef, {
            ...payload,
            createdAt: now,
          });
        }
      }

      await batch.commit();

      const freshRows = await fetchOpeningsForTypeAndDate(billType, openingDate);
      setRows(freshRows);
      setDeletedDocIds([]);
      setSelectedCustomerId("");
      setAmountInput("");
      toast.success("Customer openings saved successfully.");
      customerRef.current?.focus();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Unable to save customer openings."
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  };

  const totalAmount = useMemo(
    () => roundTwo(rows.reduce((sum, r) => sum + r.amount, 0)),
    [rows]
  );

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden">
      {/* Top Copper Title Bar with TYPE, Date, Entry, Exit */}
      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 py-1 text-white">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            CUSTOMER OPENINGS
          </span>

          <div className="flex items-center gap-1.5">
            <span className="text-[11.5px] font-normal text-[#fef08a]">
              TYPE
            </span>
            <div className="w-[155px]">
              <SearchableSelect
                id="openings-billType"
                ariaLabel="Opening Bill Type"
                value={billType}
                onChange={handleTypeChange}
                options={OPENING_TYPE_OPTIONS}
                disabled={isSaving}
                compact
                triggerClassName="!h-6.5 !bg-white !text-[#18181b] !border-white/60"
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[11.5px] font-normal text-[#fef08a]">
              Date :
            </span>
            <div className="w-[140px]">
              <CustomDatePicker
                id="openings-date"
                ariaLabel="Opening Date"
                value={openingDate}
                onChange={handleDateChange}
                disabled={isSaving}
                compact
              />
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleEntryReset}
            disabled={isSaving}
            className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#f5d0a9] bg-white px-3 text-[11.5px] font-medium text-[#1e293b] shadow-2xs transition-colors hover:bg-[#fefce8]"
          >
            Entry
          </button>
          <Link
            href="/"
            className="inline-flex h-6.5 items-center rounded border border-white/35 bg-[#f4f4f5] px-3 text-[11.5px] font-medium text-[#27272a] transition-colors hover:bg-white"
          >
            Exit
          </Link>
        </div>
      </div>

      {/* Main Centered ERP Panel */}
      <div className="flex flex-1 flex-col overflow-hidden px-3 py-2 sm:px-6">
        <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col overflow-hidden border border-[#52525b] bg-white shadow-xs">
          {/* Top Entry Row */}
          <div className="grid grid-cols-1 gap-2 border-b border-[#71717a] bg-white px-2.5 py-2 sm:grid-cols-12">
            <div className="sm:col-span-3">
              <label
                htmlFor="openings-city"
                className="mb-0.5 block text-[11px] font-normal text-[#1d4ed8]"
              >
                City
              </label>
              <SearchableSelect
                id="openings-city"
                ariaLabel="Filter City"
                value={selectedCity}
                onChange={handleCitySelect}
                options={cityOptions}
                placeholder="All Cities"
                searchPlaceholder="Search city..."
                triggerRef={cityRef}
                disabled={isSaving}
                advanceOnEnterSelect
                compact
              />
            </div>

            <div className="sm:col-span-6">
              <label
                htmlFor="openings-customer"
                className="mb-0.5 block text-[11px] font-normal text-[#1d4ed8]"
              >
                Customer Name
              </label>
              <SearchableSelect
                id="openings-customer"
                ariaLabel="Customer Name"
                value={selectedCustomerId}
                onChange={handleCustomerSelect}
                options={customerOptions}
                placeholder="Select customer..."
                searchPlaceholder="Search customer..."
                emptyMessage="No matching customers."
                triggerRef={customerRef}
                disabled={isSaving}
                advanceOnEnterSelect
                compact
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="openings-amount"
                className="mb-0.5 block text-[11px] font-normal text-[#1d4ed8]"
              >
                Amount
              </label>
              <NumberInput
                ref={amountRef}
                id="openings-amount"
                value={amountInput}
                onValueChange={setAmountInput}
                onKeyDown={handleAmountKeyDown}
                maxDecimals={2}
                disabled={isSaving}
                placeholder="Press Enter to add"
                className="h-7 w-full border border-[#71717a] bg-white px-2 text-right text-[11.5px] text-[#171717] tabular-nums outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
              />
            </div>
          </div>

          {/* Scrollable Data Grid */}
          <div className="flex-1 overflow-auto bg-[#9e9e9e]">
            <table className="w-full min-w-[540px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-[#89c9e8] text-[11.5px] font-medium text-[#0f172a]">
                <tr>
                  <th className="w-12 border-r border-b border-[#64748b] px-2 py-1 text-center">
                    SNo
                  </th>
                  <th className="w-[175px] border-r border-b border-[#64748b] px-2.5 py-1">
                    City
                  </th>
                  <th className="border-r border-b border-[#64748b] px-2.5 py-1">
                    Customer Name
                  </th>
                  <th className="w-[140px] border-r border-b border-[#64748b] px-2.5 py-1 text-right">
                    Amount
                  </th>
                  {isSuperAdmin ? (
                    <th className="w-16 border-b border-[#64748b] px-2 py-1 text-center">
                      Del
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="text-[11.5px] text-[#18181b]">
                {isLoading ? (
                  <tr>
                    <td
                      colSpan={isSuperAdmin ? 5 : 4}
                      className="bg-white py-6 text-center text-[#52525b]"
                    >
                      Loading opening balances...
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td className="border-r border-b border-[#a1a1aa] bg-[#89c9e8] px-2 py-1 text-center">
                      1
                    </td>
                    <td className="border-r border-b border-[#a1a1aa] bg-white px-2.5 py-1 text-[#9ca3af]">
                      Select city &amp; customer above
                    </td>
                    <td className="border-r border-b border-[#a1a1aa] bg-white px-2.5 py-1 text-[#9ca3af]">
                      Enter amount and press Enter to add
                    </td>
                    <td className="border-r border-b border-[#a1a1aa] bg-[#fefce8] px-2.5 py-1 text-right tabular-nums text-[#9ca3af]">
                      0.00
                    </td>
                    {isSuperAdmin ? (
                      <td className="border-b border-[#a1a1aa] bg-white px-2 py-1" />
                    ) : null}
                  </tr>
                ) : (
                  rows.map((row, idx) => (
                    <tr
                      key={row.localKey}
                      onClick={() => handleRowClick(row)}
                      className="cursor-pointer transition-colors hover:brightness-95"
                    >
                      <td className="border-r border-b border-[#a1a1aa] bg-[#89c9e8] px-2 py-1 text-center text-[#0f172a]">
                        {idx + 1}
                      </td>
                      <td className="border-r border-b border-[#a1a1aa] bg-white px-2.5 py-1">
                        {row.city || "—"}
                      </td>
                      <td className="border-r border-b border-[#a1a1aa] bg-white px-2.5 py-1 font-medium">
                        {row.customerName}
                        {row.isNew || row.isDirty ? (
                          <span className="ml-1.5 rounded bg-[#dbeafe] px-1.5 py-0.5 text-[9.5px] font-medium text-[#1d4ed8]">
                            Unsaved
                          </span>
                        ) : null}
                      </td>
                      <td className="border-r border-b border-[#a1a1aa] bg-[#fefce8] px-2.5 py-1 text-right tabular-nums">
                        {row.amount.toFixed(2)}
                      </td>
                      {isSuperAdmin ? (
                        <td
                          className="border-b border-[#a1a1aa] bg-white px-2 py-1 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <DeleteActionButton
                            label={`Remove ${row.customerName}`}
                            onClick={() => handleRemoveRow(row)}
                          />
                        </td>
                      ) : null}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Bottom Footer Bar */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[#71717a] bg-[#f4f4f5] px-3 py-2">
            <div className="flex flex-wrap items-center gap-4 text-[11.5px] text-[#18181b]">
              <span>
                Entries:{" "}
                <span className="font-medium tabular-nums">{rows.length}</span>
              </span>
              <span>
                Total Amount:{" "}
                <span className="font-medium text-[#b91c1c] tabular-nums">
                  {totalAmount.toFixed(2)}
                </span>
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSaveAll()}
                disabled={isSaving}
                className="inline-flex h-8 min-w-[96px] cursor-pointer items-center justify-center border border-[#71717a] bg-[#e4e4e7] px-4 text-[12px] font-medium text-[#18181b] shadow-2xs transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSaving ? "Saving..." : "Save"}
              </button>
              <button
                type="button"
                onClick={handleCancel}
                disabled={isSaving}
                className="inline-flex h-8 min-w-[96px] cursor-pointer items-center justify-center border border-[#71717a] bg-[#e4e4e7] px-4 text-[12px] font-medium text-[#18181b] shadow-2xs transition-colors hover:bg-white disabled:opacity-60"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
