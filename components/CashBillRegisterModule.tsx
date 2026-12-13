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
import { PrintIcon } from "@/components/Icons";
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
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:h-auto print:overflow-visible print:bg-white">
      {/* Top ERP Window Title Bar with From / To & With Cancelled Bills */}
      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 py-1 text-white print:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[13px] font-medium tracking-[0.02em]">
            *** Cash Bill Register ***
          </span>
        </div>

        {/* Center From / To Pickers */}
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <div className="flex items-center gap-1.5">
            <label htmlFor="cbr-from" className="font-normal text-white/95">
              From :
            </label>
            <div className="w-36 text-[#171717]">
              <CustomDatePicker
                id="cbr-from"
                ariaLabel="From Date"
                value={fromDate}
                onChange={handleFromDateChange}
                placeholder="From date"
                compact
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="cbr-to" className="font-normal text-white/95">
              To :
            </label>
            <div className="w-36 text-[#171717]">
              <CustomDatePicker
                id="cbr-to"
                ariaLabel="To Date"
                value={toDate}
                onChange={handleToDateChange}
                placeholder="To date"
                compact
              />
            </div>
          </div>
        </div>

        {/* Right With Cancelled Bills + Show / Print / Exit */}
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[11px] font-normal text-white">
            <input
              type="checkbox"
              checked={withCancelledBills}
              onChange={(e) => setWithCancelledBills(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[#18a957]"
            />
            <span>With Cancelled Bills</span>
          </label>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleShow}
              disabled={loadingState}
              className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#f5d0a9] bg-white px-3 text-[11.5px] font-medium text-[#1e293b] shadow-2xs transition-colors hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isFetchingRange ? "Loading..." : "Show"}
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
      </div>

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

      {/* Single-Row Compact Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-[#94a3b8] bg-[#f4f4f6] px-4 py-1.5 text-[12px] print:hidden">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex min-w-[240px] items-center gap-2 sm:w-72">
            <label
              htmlFor="cbr-customer"
              className="shrink-0 font-medium text-[#1e3a8a]"
            >
              Customer
            </label>
            <div className="min-w-0 flex-1">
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
                compact
                advanceOnEnterSelect={false}
              />
            </div>
          </div>

          <div className="flex min-w-[160px] items-center gap-2 sm:w-48">
            <label
              htmlFor="cbr-bill-type"
              className="shrink-0 font-medium text-[#1e3a8a]"
            >
              Bill Type
            </label>
            <div className="min-w-0 flex-1">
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
                compact
                advanceOnEnterSelect={false}
              />
            </div>
          </div>
        </div>

        <div className="flex min-w-[180px] items-center gap-2 sm:w-56">
          <label
            htmlFor="cbr-operator"
            className="shrink-0 font-medium text-[#1e3a8a]"
          >
            Operator
          </label>
          <div className="min-w-0 flex-1">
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
              compact
              advanceOnEnterSelect={false}
            />
          </div>
        </div>
      </div>

      {/* Main Gray Data Grid */}
      <div className="min-h-0 flex-1 overflow-auto border-b border-[#64748b] bg-[#9ca3af] print:overflow-visible print:border-[#d4d4d8] print:bg-white">
        <table className="w-full min-w-[1040px] border-collapse bg-white text-left">
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
              <th className="w-12 border-r border-[#94a3b8] px-2 py-1.5 text-[11px] font-medium">
                SNo
              </th>
              <th className="w-24 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                Bill No
              </th>
              <th className="w-26 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                Bill Date
              </th>
              <th className="min-w-[200px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                Name of the Licensee
              </th>
              <th className="w-32 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                Mobile No
              </th>
              <th className="w-24 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                Gross Amt
              </th>
              <th className="w-22 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                Discount
              </th>
              <th className="w-26 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                Amount
              </th>
              <th className="w-24 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                Status
              </th>
              <th className="w-24 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                User
              </th>
              <th className="w-36 px-2.5 py-1.5 text-[11.5px] font-medium">
                Cancel Reason
              </th>
            </tr>
          </thead>

          <tbody>
            {loadingState ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <tr
                  key={`cbr-skel-${idx}`}
                  className="border-b border-[#cbd5e1] bg-white"
                >
                  <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-1.5 text-[11.5px] text-[#334155]">
                    {idx + 1}
                  </td>
                  {Array.from({ length: 10 }).map((__, colIdx) => (
                    <td
                      key={`cbr-skel-${idx}-${colIdx}`}
                      className="border-r border-[#cbd5e1] px-2.5 py-1.5 last:border-r-0"
                    >
                      <div className="h-3.5 w-16 rounded bg-[#e2e8f0]" />
                    </td>
                  ))}
                </tr>
              ))
            ) : displayedRows.length === 0 ? (
              <tr className="border-b border-[#64748b] bg-white">
                <td
                  colSpan={11}
                  className="px-4 py-8 text-center text-[12px] text-[#64748b]"
                >
                  No cash bill entries found for the selected filters.
                </td>
              </tr>
            ) : (
              displayedRows.map((row, idx) => (
                <tr
                  key={row.id}
                  className={`border-b border-[#cbd5e1] transition-colors ${
                    row.cancelled
                      ? "bg-[#fef2f2]/65 hover:bg-[#fee2e2]/65"
                      : "bg-white hover:bg-[#fefce8]"
                  }`}
                >
                  <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/30 px-2 py-1 text-[11.5px] text-[#334155]">
                    {idx + 1}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-[11.5px] font-medium text-[#171717]">
                    {row.billNo || "—"}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-[11.5px] text-[#334155]">
                    {formatDateReadable(row.billDate)}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-[12px] font-medium text-[#171717]">
                    {row.licenseeName || "—"}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-[11.5px] tabular-nums text-[#334155]">
                    {row.mobileNo || "—"}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-right text-[11.5px] tabular-nums text-[#171717]">
                    {row.grossAmt.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/55 px-2.5 py-1 text-right text-[11.5px] tabular-nums text-[#155e75]">
                    {row.discount > 0 ? row.discount.toFixed(2) : "0.00"}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#ecfdf5]/65 px-2.5 py-1 text-right text-[12px] font-medium tabular-nums text-[#047857]">
                    {row.amount.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-[11px]">
                    <span
                      className={`inline-flex rounded border px-1.5 py-0.5 font-medium ${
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
                  <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-[11.5px] text-[#475569]">
                    {row.user}
                  </td>
                  <td className="px-2.5 py-1 text-[11.5px] text-[#475569]">
                    {row.cancelReason || "—"}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Bottom Footer: Cancel + Gross Amt / Dis Amt / Final Amt */}
      <div className="flex shrink-0 flex-wrap items-end justify-between gap-3 bg-[#f4f4f6] px-6 py-2 print:border-t print:border-[#d4d4d8] print:bg-white">
        <div className="flex items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={handleResetFilters}
            className="inline-flex h-7 min-w-[90px] cursor-pointer items-center justify-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0]"
          >
            Cancel
          </button>
          <Link
            href="/transactions/cash-bill"
            className="inline-flex h-7 items-center rounded-sm border border-[#18a957]/40 bg-[#ecfdf5] px-3 text-[11.5px] font-medium text-[#047857] hover:bg-[#d1fae5]"
          >
            + New Cash Bill
          </Link>
        </div>

        <div className="ml-auto flex items-end gap-1.5">
          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Gross Amt
            </span>
            <div className="flex h-7 w-28 items-center justify-end rounded-xs border border-[#64748b] bg-white px-2 text-[12px] font-medium tabular-nums text-[#171717]">
              {totals.grossAmt.toFixed(2)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Dis Amt
            </span>
            <div className="flex h-7 w-28 items-center justify-end rounded-xs border border-[#64748b] bg-white px-2 text-[12px] font-medium tabular-nums text-[#155e75]">
              {totals.discount.toFixed(2)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Final Amt
            </span>
            <div className="flex h-7 w-28 items-center justify-end rounded-xs border border-[#64748b] bg-white px-2 text-[12px] font-medium tabular-nums text-[#047857]">
              {totals.finalAmt.toFixed(2)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
