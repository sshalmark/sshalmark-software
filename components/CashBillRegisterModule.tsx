"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  collection,
  orderBy,
  query,
  Timestamp,
  where,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverGetDocs } from "@/lib/firestoreServer";
import { PrintIcon, SubMenuIcon } from "@/components/Icons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

interface CustomerOption {
  id: string;
  name: string;
  city: string;
}

interface CashBillRegRow {
  id: string;
  billNo: string;
  billDate: string;
  customerId: string;
  licenseeName: string;
  mobileNo: string;
  billType: string;
  grossAmt: number;
  discount: number;
  amount: number;
  status: string;
  user: string;
  cancelled: boolean;
  cancelReason: string;
  createdAtMs: number;
}

const BILL_TYPE_OPTIONS: SelectOption[] = [
  { value: "Cash", label: "Cash" },
  { value: "Credit", label: "Credit" },
  { value: "Delivery", label: "Delivery" },
];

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

function formatDateReadable(isoDate: string): string {
  if (!isoDate) return "—";
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(parts[0], parts[1] - 1, parts[2]));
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

function mapDocToRegRow(
  docSnap: QueryDocumentSnapshot<DocumentData>
): CashBillRegRow {
  const d = docSnap.data();
  const cancelled = Boolean(d.cancelled);
  const billType = String(d.paymentType ?? "Cash").trim() || "Cash";

  return {
    id: docSnap.id,
    billNo: String(d.billNo ?? "").trim(),
    billDate: String(d.billDate ?? "").trim(),
    customerId: String(d.customerId ?? "").trim(),
    licenseeName: String(d.customerName ?? "").trim(),
    mobileNo: String(d.cell ?? d.mobileNo ?? "").trim(),
    billType,
    grossAmt: roundTwo(Number(d.grossAmount ?? 0)),
    discount: roundTwo(Number(d.discount ?? 0)),
    amount: roundTwo(Number(d.finalAmount ?? d.grossAmount ?? 0)),
    status: cancelled ? "Cancelled" : billType,
    user:
      String(d.operatorName ?? d.user ?? d.createdBy ?? "Admin").trim() ||
      "Admin",
    cancelled,
    cancelReason: String(d.cancelReason ?? "").trim(),
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

async function fetchCashBillsInRange(
  fromDate: string,
  toDate: string,
  customerId = "",
  billType = ""
): Promise<CashBillRegRow[]> {
  const colRef = collection(db, "cashBills");
  const constraints: QueryConstraint[] = [];
  if (customerId) constraints.push(where("customerId", "==", customerId));
  if (billType) constraints.push(where("paymentType", "==", billType));
  if (fromDate) constraints.push(where("billDate", ">=", fromDate));
  if (toDate) constraints.push(where("billDate", "<=", toDate));
  constraints.push(orderBy("billDate", "desc"));

  const snap = await serverGetDocs(
    query(colRef, ...constraints),
    "cashBills:register"
  );
  return snap.docs.map(mapDocToRegRow).sort((a, b) => {
    if (a.billDate !== b.billDate) {
      return b.billDate.localeCompare(a.billDate);
    }
    return b.createdAtMs - a.createdAtMs;
  });
}

export function CashBillRegisterModule() {
  const toast = useToast();

  // Filters
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [withCancelledBills, setWithCancelledBills] = useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [selectedBillType, setSelectedBillType] = useState("");
  const [selectedOperator, setSelectedOperator] = useState("");

  // Reference & data
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [accountOperators, setAccountOperators] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<CashBillRegRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetchingRange, setIsFetchingRange] = useState(false);

  // Initial load: customers + userAccounts + today's cash bills
  useEffect(() => {
    const today = getTodayIso();
    let active = true;

    Promise.all([
      serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:cashBillReg"
      ),
      serverGetDocs(collection(db, "userAccounts"), "userAccounts:cashBillReg"),
      fetchCashBillsInRange(today, today),
    ])
      .then(([custSnap, userSnap, billRows]) => {
        if (!active) return;
        setFromDate(today);
        setToDate(today);
        setCustomers(
          custSnap.docs.map((d) => ({
            id: d.id,
            name: String(d.data().name ?? "").trim(),
            city: String(d.data().city ?? "").trim(),
          }))
        );
        setAccountOperators(
          userSnap.docs
            .map((d) =>
              String(d.data().username ?? d.data().name ?? "").trim()
            )
            .filter(Boolean)
        );
        setRawRows(billRows);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setFromDate(today);
        setToDate(today);
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Cash Bill Register."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const loadRange = async (
    nextFrom: string,
    nextTo: string,
    nextCustomerId = selectedCustomerId,
    nextBillType = selectedBillType
  ) => {
    if (nextFrom && nextTo && nextFrom > nextTo) {
      toast.error("From date cannot be later than To date.");
      return;
    }

    setIsFetchingRange(true);
    try {
      const rows = await fetchCashBillsInRange(
        nextFrom,
        nextTo,
        nextCustomerId,
        nextBillType
      );
      setRawRows(rows);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to fetch Cash Bills for selected dates."
      );
    } finally {
      setIsFetchingRange(false);
    }
  };

  const handleFromDateChange = (nextFrom: string) => {
    setFromDate(nextFrom);
    if (nextFrom && toDate && nextFrom > toDate) {
      toast.error("From date cannot be later than To date.");
      return;
    }
    void loadRange(nextFrom, toDate);
  };

  const handleToDateChange = (nextTo: string) => {
    setToDate(nextTo);
    if (fromDate && nextTo && fromDate > nextTo) {
      toast.error("To date cannot be earlier than From date.");
      return;
    }
    void loadRange(fromDate, nextTo);
  };

  const handleCustomerFilterChange = (nextCustomerId: string) => {
    setSelectedCustomerId(nextCustomerId);
    void loadRange(fromDate, toDate, nextCustomerId, selectedBillType);
  };

  const handleBillTypeFilterChange = (nextType: string) => {
    setSelectedBillType(nextType);
    void loadRange(fromDate, toDate, selectedCustomerId, nextType);
  };

  const handleShow = () => {
    void loadRange(fromDate, toDate, selectedCustomerId, selectedBillType);
  };

  const handleResetFilters = () => {
    const today = getTodayIso();
    setFromDate(today);
    setToDate(today);
    setWithCancelledBills(false);
    setSelectedCustomerId("");
    setSelectedBillType("");
    setSelectedOperator("");
    void loadRange(today, today, "", "");
    toast.info("Filters reset to today.");
  };

  const customerOptions = useMemo<SelectOption[]>(() => {
    return customers.map((c) => ({
      value: c.id,
      label: c.city ? `${c.name} (${c.city})` : c.name,
    }));
  }, [customers]);

  const operatorOptions = useMemo<SelectOption[]>(() => {
    const unique = new Map<string, string>();
    unique.set("admin", "Admin");

    for (const op of accountOperators) {
      if (op && !unique.has(op.toLowerCase())) {
        unique.set(op.toLowerCase(), op);
      }
    }
    for (const row of rawRows) {
      if (row.user && !unique.has(row.user.toLowerCase())) {
        unique.set(row.user.toLowerCase(), row.user);
      }
    }

    return Array.from(unique.values())
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({
        value: name,
        label: name,
      }));
  }, [accountOperators, rawRows]);

  const displayedRows = useMemo(() => {
    return rawRows.filter((row) => {
      if (!withCancelledBills && row.cancelled) {
        return false;
      }
      if (selectedCustomerId) {
        const selectedCust = customers.find((c) => c.id === selectedCustomerId);
        const matchesId = row.customerId === selectedCustomerId;
        const matchesName =
          selectedCust &&
          row.licenseeName.toLowerCase() === selectedCust.name.toLowerCase();
        if (!matchesId && !matchesName) {
          return false;
        }
      }
      if (
        selectedBillType &&
        row.billType.toLowerCase() !== selectedBillType.toLowerCase()
      ) {
        return false;
      }
      if (
        selectedOperator &&
        row.user.toLowerCase() !== selectedOperator.toLowerCase()
      ) {
        return false;
      }
      return true;
    });
  }, [
    customers,
    rawRows,
    selectedBillType,
    selectedCustomerId,
    selectedOperator,
    withCancelledBills,
  ]);

  const totals = useMemo(() => {
    let grossAmt = 0;
    let discount = 0;
    let finalAmt = 0;

    for (const row of displayedRows) {
      if (row.cancelled) continue;
      grossAmt += row.grossAmt;
      discount += row.discount;
      finalAmt += row.amount;
    }

    return {
      grossAmt: roundTwo(grossAmt),
      discount: roundTwo(discount),
      finalAmt: roundTwo(finalAmt),
    };
  }, [displayedRows]);

  const loadingState = isLoading || isFetchingRange;

  return (
    <div className="flex flex-1 flex-col bg-[#fafafa] print:bg-white">
      {/* Secondary Toolbar */}
      <div className="flex h-11 w-full items-center justify-between border-b border-[#e6e8eb] bg-white px-4 print:hidden">
        <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
          <Link
            href="/"
            className="text-[#6b7280] transition-colors hover:text-[#171717]"
          >
            Overview
          </Link>
          <span className="text-[#d4d4d8]">/</span>
          <span className="text-[#6b7280]">Views</span>
          <span className="text-[#d4d4d8]">/</span>
          <span className="truncate font-medium text-[#171717]">
            Cash Bill Register
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b]">
            Bills:{" "}
            <span className="font-medium text-[#171717]">
              {displayedRows.length}
            </span>
          </span>
          <button
            type="button"
            onClick={handleShow}
            disabled={loadingState}
            className="inline-flex h-7 cursor-pointer items-center rounded-md bg-[#18a957] px-3 text-[11.5px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loadingState ? "Loading..." : "Show"}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[11.5px] font-medium text-[#27272a] hover:bg-[#f4f4f5]"
          >
            <PrintIcon className="h-3.5 w-3.5 text-[#52525b]" />
            <span>Print</span>
          </button>
          <Link
            href="/"
            className="inline-flex h-7 items-center rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[11.5px] font-medium text-[#52525b] hover:bg-[#f4f4f5]"
          >
            Exit
          </Link>
          <Link
            href="/transactions/cash-bill"
            className="inline-flex h-7 items-center rounded-md border border-[#bbf7d0] bg-[#ecfdf5] px-2.5 text-[11.5px] font-medium text-[#047857] transition-colors hover:bg-[#d1fae5]"
          >
            + New Cash Bill
          </Link>
        </div>
      </div>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-4 p-4 sm:p-5 print:p-0">
        {/* Print-only Header */}
        <div className="hidden border-b border-[#171717] pb-2 print:block">
          <div className="flex items-center justify-between">
            <h1 className="text-[16px] font-medium text-[#171717]">
              SS Halmark — Cash Bill Register
            </h1>
            <span className="text-[11.5px] text-[#52525b]">
              {formatDateReadable(fromDate)} to {formatDateReadable(toDate)}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[#52525b]">
            Customer:{" "}
            {selectedCustomerId
              ? customers.find((c) => c.id === selectedCustomerId)?.name ??
                "Selected"
              : "All"}{" "}
            · Bill Type: {selectedBillType || "All"} · Operator:{" "}
            {selectedOperator || "All"}
          </div>
        </div>

        {/* Two-Row Filter Card matching screenshot */}
        <section className="rounded-lg border border-[#e6e8eb] bg-white p-4 print:hidden">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                <SubMenuIcon name="banknote" className="h-3.5 w-3.5" />
              </span>
              <h1 className="text-[13.5px] font-medium text-[#171717]">
                Cash Bill Register
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] font-medium text-[#27272a]">
                <input
                  type="checkbox"
                  checked={withCancelledBills}
                  onChange={(e) => setWithCancelledBills(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-[#d4d4d8] accent-[#18a957]"
                />
                <span>With Cancelled Bills</span>
              </label>

              <span className="text-[11.5px] text-[#6b7280]">
                Final Amt:{" "}
                <span className="font-medium text-[#047857]">
                  ₹ {totals.finalAmt.toFixed(2)}
                </span>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-12">
            <div className="flex flex-col gap-1 lg:col-span-2">
              <label
                htmlFor="cbr-from"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                From :
              </label>
              <CustomDatePicker
                id="cbr-from"
                ariaLabel="From Date"
                value={fromDate}
                onChange={handleFromDateChange}
                placeholder="From date"
              />
            </div>

            <div className="flex flex-col gap-1 lg:col-span-2">
              <label
                htmlFor="cbr-to"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                To :
              </label>
              <CustomDatePicker
                id="cbr-to"
                ariaLabel="To Date"
                value={toDate}
                onChange={handleToDateChange}
                placeholder="To date"
              />
            </div>

            <div className="flex flex-col gap-1 lg:col-span-4">
              <label
                htmlFor="cbr-customer"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                Customer
              </label>
              <SearchableSelect
                id="cbr-customer"
                ariaLabel="Customer"
                value={selectedCustomerId}
                onChange={handleCustomerFilterChange}
                options={customerOptions}
                placeholder="All Customers"
                searchPlaceholder="Search customer..."
                emptyMessage="No matching customers"
                allowClear
                advanceOnEnterSelect={false}
              />
            </div>

            <div className="flex flex-col gap-1 lg:col-span-2">
              <label
                htmlFor="cbr-bill-type"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                Bill Type
              </label>
              <SearchableSelect
                id="cbr-bill-type"
                ariaLabel="Bill Type"
                value={selectedBillType}
                onChange={handleBillTypeFilterChange}
                options={BILL_TYPE_OPTIONS}
                placeholder="All Types"
                searchPlaceholder="Search type..."
                emptyMessage="No matching type"
                allowClear
                advanceOnEnterSelect={false}
              />
            </div>

            <div className="flex flex-col gap-1 lg:col-span-2">
              <label
                htmlFor="cbr-operator"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                Operator
              </label>
              <SearchableSelect
                id="cbr-operator"
                ariaLabel="Operator"
                value={selectedOperator}
                onChange={setSelectedOperator}
                options={operatorOptions}
                placeholder="All Operators"
                searchPlaceholder="Search operator..."
                emptyMessage="No matching operators"
                allowClear
                advanceOnEnterSelect={false}
              />
            </div>
          </div>
        </section>

        {/* Register Data Table matching screenshot columns */}
        <section className="flex flex-1 flex-col overflow-hidden rounded-lg border border-[#e6e8eb] bg-white print:rounded-none print:border-[#d4d4d8]">
          <div className="flex-1 overflow-x-auto">
            <table className="w-full min-w-[1040px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                  <th className="w-12 px-3 py-2 text-[11px] font-medium text-[#8b8d94]">
                    SNo.
                  </th>
                  <th className="w-24 border-l border-[#f0f1f3] px-3 py-2 text-[11.5px] font-medium text-[#27272a]">
                    Bill No
                  </th>
                  <th className="w-28 border-l border-[#f0f1f3] px-3 py-2 text-[11.5px] font-medium text-[#27272a]">
                    Bill Date
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[11.5px] font-medium text-[#27272a]">
                    Name of the Licensee
                  </th>
                  <th className="w-32 border-l border-[#f0f1f3] px-3 py-2 text-[11.5px] font-medium text-[#27272a]">
                    Mobile No
                  </th>
                  <th className="w-28 border-l border-[#f0f1f3] px-3 py-2 text-right text-[11.5px] font-medium text-[#27272a]">
                    Gross Amt
                  </th>
                  <th className="w-24 border-l border-[#cffafe] bg-[#ecfeff]/60 px-3 py-2 text-right text-[11.5px] font-medium text-[#155e75]">
                    Discount
                  </th>
                  <th className="w-28 border-l border-[#d1fae5] bg-[#ecfdf5]/75 px-3 py-2 text-right text-[11.5px] font-medium text-[#047857]">
                    Amount
                  </th>
                  <th className="w-26 border-l border-[#f0f1f3] px-3 py-2 text-[11.5px] font-medium text-[#27272a]">
                    Status
                  </th>
                  <th className="w-24 border-l border-[#f0f1f3] px-3 py-2 text-[11.5px] font-medium text-[#27272a]">
                    User
                  </th>
                  <th className="w-40 border-l border-[#f0f1f3] px-3 py-2 text-[11.5px] font-medium text-[#27272a]">
                    Cancel Reason
                  </th>
                </tr>
              </thead>

              <tbody>
                {loadingState ? (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr
                      key={`cbr-skel-${idx}`}
                      className="border-b border-[#f0f1f3] last:border-b-0"
                    >
                      <td className="px-3 py-2.5 text-[11.5px] text-[#a1a1aa]">
                        {idx + 1}
                      </td>
                      {Array.from({ length: 10 }).map((__, colIdx) => (
                        <td
                          key={`cbr-skel-${idx}-${colIdx}`}
                          className="border-l border-[#f4f4f6] px-3 py-2.5"
                        >
                          <div className="h-3.5 w-16 rounded bg-[#f4f4f5]" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : displayedRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={11}
                      className="px-4 py-12 text-center text-[12.5px] font-normal text-[#8b8d94]"
                    >
                      No cash bill entries found for the selected filters.
                    </td>
                  </tr>
                ) : (
                  displayedRows.map((row, idx) => (
                    <tr
                      key={row.id}
                      className={`border-b border-[#f0f1f3] transition-colors last:border-b-0 hover:bg-[#fafafa] ${
                        row.cancelled ? "bg-[#fef2f2]/40" : ""
                      }`}
                    >
                      <td className="px-3 py-2.5 text-[11.5px] text-[#8b8d94]">
                        {idx + 1}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] font-medium text-[#171717]">
                        {row.billNo || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[11.5px] text-[#3f3f46]">
                        {formatDateReadable(row.billDate)}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] font-medium text-[#171717]">
                        {row.licenseeName || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[11.5px] text-[#52525b]">
                        {row.mobileNo || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-right text-[12px] text-[#27272a]">
                        {row.grossAmt.toFixed(2)}
                      </td>
                      <td className="border-l border-[#cffafe] bg-[#ecfeff]/35 px-3 py-2.5 text-right text-[12px] font-medium text-[#155e75]">
                        {row.discount > 0 ? row.discount.toFixed(2) : "0.00"}
                      </td>
                      <td className="border-l border-[#d1fae5] bg-[#ecfdf5]/35 px-3 py-2.5 text-right text-[12px] font-medium text-[#047857]">
                        {row.amount.toFixed(2)}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[11px]">
                        <span
                          className={`inline-flex rounded border px-2 py-0.5 font-medium ${
                            row.cancelled
                              ? "border-[#fecaca] bg-[#fef2f2] text-[#b91c1c]"
                              : row.billType === "Credit"
                                ? "border-[#fde68a] bg-[#fffbeb] text-[#92400e]"
                                : row.billType === "Delivery"
                                  ? "border-[#c7d2fe] bg-[#eef2ff] text-[#3730a3]"
                                  : "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                          }`}
                        >
                          {row.status}
                        </span>
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[11.5px] text-[#52525b]">
                        {row.user}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[11.5px] text-[#52525b]">
                        {row.cancelReason || "—"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Bottom Summary Bar matching screenshot */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e6e8eb] bg-[#fafafa] px-4 py-3">
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex h-8 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-4 text-[12px] font-normal text-[#3f3f46] hover:bg-[#f4f4f5] print:hidden"
            >
              Cancel
            </button>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="flex flex-col gap-0.5">
                <span className="text-[10.5px] font-medium text-[#6b7280]">
                  Gross Amt
                </span>
                <div className="min-w-28 rounded border border-[#e4e4e7] bg-white px-3 py-1 text-right text-[12px] font-medium text-[#171717]">
                  ₹ {totals.grossAmt.toFixed(2)}
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <span className="text-[10.5px] font-medium text-[#155e75]">
                  Dis Amt
                </span>
                <div className="min-w-28 rounded border border-[#a5f3fc] bg-[#ecfeff] px-3 py-1 text-right text-[12px] font-medium text-[#155e75]">
                  ₹ {totals.discount.toFixed(2)}
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <span className="text-[10.5px] font-medium text-[#047857]">
                  Final Amt
                </span>
                <div className="min-w-28 rounded border border-[#a7f3d0] bg-[#ecfdf5] px-3 py-1 text-right text-[12px] font-medium text-[#047857]">
                  ₹ {totals.finalAmt.toFixed(2)}
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
