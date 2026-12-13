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

interface TestCertBillRegRow {
  id: string;
  billNo: string;
  billDate: string;
  partyId: string;
  partyName: string;
  bisLicense: string;
  gstin: string;
  totalWeight: number;
  logoMark: string;
  logoMarkAmount: number;
  photos: number;
  photosAmount: number;
  grossAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  finalAmount: number;
  user: string;
  cancelled: boolean;
  createdAtMs: number;
}

function roundTwo(n: number): number {
  return Math.round(n * 100) / 100;
}

function roundThree(n: number): number {
  return Math.round(n * 1000) / 1000;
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
): TestCertBillRegRow {
  const d = docSnap.data();

  return {
    id: docSnap.id,
    billNo: String(d.billNo ?? "").trim(),
    billDate: String(d.billDate ?? "").trim(),
    partyId: String(d.partyId ?? "").trim(),
    partyName: String(d.partyName ?? "").trim(),
    bisLicense: String(d.bisLicense ?? "").trim(),
    gstin: String(d.gstin ?? "").trim().toUpperCase(),
    totalWeight: roundThree(Number(d.totalWeight ?? 0)),
    logoMark: String(d.logoMark ?? "").trim(),
    logoMarkAmount: roundTwo(Number(d.logoMarkAmount ?? 0)),
    photos: Number(d.photos ?? 0),
    photosAmount: roundTwo(Number(d.photosAmount ?? 0)),
    grossAmount: roundTwo(Number(d.grossAmount ?? 0)),
    cgstAmount: roundTwo(Number(d.cgstAmount ?? 0)),
    sgstAmount: roundTwo(Number(d.sgstAmount ?? 0)),
    igstAmount: roundTwo(Number(d.igstAmount ?? 0)),
    finalAmount: roundTwo(Number(d.finalAmount ?? d.grossAmount ?? 0)),
    user:
      String(d.operatorName ?? d.user ?? d.createdBy ?? "Admin").trim() ||
      "Admin",
    cancelled: Boolean(d.cancelled),
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

async function fetchTestCertBillsInRange(
  fromDate: string,
  toDate: string,
  partyId = ""
): Promise<TestCertBillRegRow[]> {
  const colRef = collection(db, "testCertificateBills");
  const constraints: QueryConstraint[] = [];
  if (partyId) constraints.push(where("partyId", "==", partyId));
  if (fromDate) constraints.push(where("billDate", ">=", fromDate));
  if (toDate) constraints.push(where("billDate", "<=", toDate));
  constraints.push(orderBy("billDate", "desc"));

  const snap = await serverGetDocs(
    query(colRef, ...constraints),
    "testCertificateBills:register"
  );
  return snap.docs.map(mapDocToRegRow).sort((a, b) => {
    if (a.billDate !== b.billDate) {
      return b.billDate.localeCompare(a.billDate);
    }
    return b.createdAtMs - a.createdAtMs;
  });
}

export function TestCertificateBillRegisterModule() {
  const toast = useToast();

  // Filters
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [selectedOperator, setSelectedOperator] = useState("");

  // Reference & data
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [accountOperators, setAccountOperators] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<TestCertBillRegRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetchingRange, setIsFetchingRange] = useState(false);

  // Initial load: customers + userAccounts + today's test certificate bills
  useEffect(() => {
    const today = getTodayIso();
    let active = true;

    Promise.all([
      serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:tcReg"
      ),
      serverGetDocs(collection(db, "userAccounts"), "userAccounts:tcReg"),
      fetchTestCertBillsInRange(today, today),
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
            : "Failed to load Test Certificate Bill Register."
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
    nextPartyId = selectedCustomerId
  ) => {
    if (nextFrom && nextTo && nextFrom > nextTo) {
      toast.error("From date cannot be later than To date.");
      return;
    }

    setIsFetchingRange(true);
    try {
      const rows = await fetchTestCertBillsInRange(nextFrom, nextTo, nextPartyId);
      setRawRows(rows);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to fetch Test Certificate Bills for selected dates."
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
    void loadRange(fromDate, toDate, nextCustomerId);
  };

  const handleShow = () => {
    void loadRange(fromDate, toDate, selectedCustomerId);
  };

  const handleResetFilters = () => {
    const today = getTodayIso();
    setFromDate(today);
    setToDate(today);
    setSelectedCustomerId("");
    setSelectedOperator("");
    void loadRange(today, today, "");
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
      if (selectedCustomerId) {
        const selectedCust = customers.find((c) => c.id === selectedCustomerId);
        const matchesId = row.partyId === selectedCustomerId;
        const matchesName =
          selectedCust &&
          row.partyName.toLowerCase() === selectedCust.name.toLowerCase();
        if (!matchesId && !matchesName) {
          return false;
        }
      }
      if (
        selectedOperator &&
        row.user.toLowerCase() !== selectedOperator.toLowerCase()
      ) {
        return false;
      }
      return true;
    });
  }, [customers, rawRows, selectedCustomerId, selectedOperator]);

  const totals = useMemo(() => {
    let totalWeight = 0;
    let logoMarkAmount = 0;
    let photos = 0;
    let photosAmount = 0;
    let grossAmount = 0;
    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;
    let finalAmount = 0;

    for (const row of displayedRows) {
      if (row.cancelled) continue;
      totalWeight += row.totalWeight;
      logoMarkAmount += row.logoMarkAmount;
      photos += row.photos;
      photosAmount += row.photosAmount;
      grossAmount += row.grossAmount;
      cgstAmount += row.cgstAmount;
      sgstAmount += row.sgstAmount;
      igstAmount += row.igstAmount;
      finalAmount += row.finalAmount;
    }

    return {
      totalWeight: roundThree(totalWeight),
      logoMarkAmount: roundTwo(logoMarkAmount),
      photos,
      photosAmount: roundTwo(photosAmount),
      grossAmount: roundTwo(grossAmount),
      cgstAmount: roundTwo(cgstAmount),
      sgstAmount: roundTwo(sgstAmount),
      igstAmount: roundTwo(igstAmount),
      finalAmount: roundTwo(finalAmount),
    };
  }, [displayedRows]);

  const loadingState = isLoading || isFetchingRange;

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:h-auto print:overflow-visible print:bg-white">
      {/* Top ERP Window Title Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white print:hidden">
        <div className="flex min-w-0 items-center gap-3">
          <span className="text-[13px] font-medium tracking-[0.02em]">
            Test Certificate Register
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            Bills: {displayedRows.length}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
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

      {/* Print-only Header */}
      <div className="hidden border-b border-[#171717] pb-2 print:block">
        <div className="flex items-center justify-between">
          <h1 className="text-[16px] font-medium text-[#171717]">
            SS Halmark — Test Certificate Register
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
          · Operator: {selectedOperator || "All"}
        </div>
      </div>

      {/* Single-Row Compact Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-1.5 border-b border-[#94a3b8] bg-[#f4f4f6] px-3 py-1.5 text-[12px] print:hidden">
        <div className="flex items-center gap-1.5">
          <label htmlFor="tcbr-from" className="font-medium text-[#1e3a8a]">
            From :
          </label>
          <div className="w-36">
            <CustomDatePicker
              id="tcbr-from"
              ariaLabel="From Date"
              value={fromDate}
              onChange={handleFromDateChange}
              placeholder="From date"
              compact
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <label htmlFor="tcbr-to" className="font-medium text-[#1e3a8a]">
            To :
          </label>
          <div className="w-36">
            <CustomDatePicker
              id="tcbr-to"
              ariaLabel="To Date"
              value={toDate}
              onChange={handleToDateChange}
              placeholder="To date"
              compact
            />
          </div>
        </div>

        <div className="flex min-w-[230px] items-center gap-1.5 sm:w-72">
          <label
            htmlFor="tcbr-customer"
            className="shrink-0 font-medium text-[#1e3a8a]"
          >
            Customer
          </label>
          <div className="min-w-0 flex-1">
            <SearchableSelect
              id="tcbr-customer"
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

        <div className="flex min-w-[180px] items-center gap-1.5 sm:w-52">
          <label
            htmlFor="tcbr-operator"
            className="shrink-0 font-medium text-[#1e3a8a]"
          >
            Operator
          </label>
          <div className="min-w-0 flex-1">
            <SearchableSelect
              id="tcbr-operator"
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
        <table className="w-full min-w-[1080px] border-collapse bg-white text-left">
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
              <th className="w-12 border-r border-[#94a3b8] px-2 py-1.5 text-[11px] font-medium">
                SNo
              </th>
              <th className="w-22 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                Bill No
              </th>
              <th className="w-26 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                Bill Date
              </th>
              <th className="min-w-[200px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                Name of the Licensee
              </th>
              <th className="w-36 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                Gstin
              </th>
              <th className="w-24 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Rec Wt
              </th>
              <th className="w-22 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Rec Pcs
              </th>
              <th className="w-24 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Gross
              </th>
              <th className="w-22 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Cgst Amt
              </th>
              <th className="w-22 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Sgst Amt
              </th>
              <th className="w-22 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Igst Amt
              </th>
              <th className="w-26 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Amount
              </th>
              <th className="w-24 px-2 py-1.5 text-[11.5px] font-medium">
                User
              </th>
            </tr>
          </thead>

          <tbody>
            {loadingState ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <tr
                  key={`tcbr-skel-${idx}`}
                  className="border-b border-[#cbd5e1] bg-white"
                >
                  <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-1.5 text-[11.5px] text-[#334155]">
                    {idx + 1}
                  </td>
                  {Array.from({ length: 12 }).map((__, colIdx) => (
                    <td
                      key={`tcbr-skel-${idx}-${colIdx}`}
                      className="border-r border-[#cbd5e1] px-2 py-1.5 last:border-r-0"
                    >
                      <div className="h-3.5 w-14 rounded bg-[#e2e8f0]" />
                    </td>
                  ))}
                </tr>
              ))
            ) : displayedRows.length === 0 ? (
              <tr className="border-b border-[#64748b] bg-white">
                <td
                  colSpan={13}
                  className="px-4 py-8 text-center text-[12px] text-[#64748b]"
                >
                  No test certificate bill entries found for the selected
                  filters.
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
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] font-medium text-[#171717]">
                    {row.billNo || "—"}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] text-[#334155]">
                    {formatDateReadable(row.billDate)}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2.5 py-1 text-[12px] font-medium text-[#171717]">
                    <div>{row.partyName || "—"}</div>
                    {row.bisLicense && (
                      <div className="text-[10.5px] font-normal text-[#64748b]">
                        BIS: {row.bisLicense}
                      </div>
                    )}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11px] text-[#475569]">
                    {row.gstin || "—"}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-right text-[11.5px] tabular-nums text-[#171717]">
                    {row.totalWeight.toFixed(3)}
                  </td>
                  <td
                    title={
                      row.logoMark
                        ? `Logo Mark: ${row.logoMark} (₹${row.logoMarkAmount.toFixed(2)}) | Photo Amt: ₹${row.photosAmount.toFixed(2)}`
                        : undefined
                    }
                    className="border-r border-[#cbd5e1] px-2 py-1 text-right text-[11.5px] tabular-nums text-[#171717]"
                  >
                    {row.photos}
                    {row.logoMark ? ` · ${row.logoMark}` : ""}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-right text-[11.5px] tabular-nums text-[#171717]">
                    {row.grossAmount.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/35 px-2 py-1 text-right text-[11.5px] tabular-nums text-[#3730a3]">
                    {row.cgstAmount.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/35 px-2 py-1 text-right text-[11.5px] tabular-nums text-[#3730a3]">
                    {row.sgstAmount.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/35 px-2 py-1 text-right text-[11.5px] tabular-nums text-[#3730a3]">
                    {row.igstAmount.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/60 px-2 py-1 text-right text-[12px] font-medium tabular-nums text-[#047857]">
                    {row.finalAmount.toFixed(2)}
                  </td>
                  <td className="px-2 py-1 text-[11.5px] text-[#475569]">
                    {row.user}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Bottom Summary Footer matching screenshot */}
      <div className="flex shrink-0 flex-wrap items-end justify-between gap-3 bg-[#f4f4f6] px-4 py-2 print:border-t print:border-[#d4d4d8] print:bg-white">
        <div className="flex items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={handleResetFilters}
            className="inline-flex h-7 min-w-[90px] cursor-pointer items-center justify-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0]"
          >
            Cancel
          </button>
          <Link
            href="/transactions/test-certificate-bill"
            className="inline-flex h-7 items-center rounded-sm border border-[#18a957]/40 bg-[#ecfdf5] px-3 text-[11.5px] font-medium text-[#047857] hover:bg-[#d1fae5]"
          >
            + New Test Cert. Bill
          </Link>
        </div>

        <div className="ml-auto grid grid-cols-3 gap-1.5 sm:grid-cols-7">
          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Rec Wt
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#171717]">
              {totals.totalWeight.toFixed(3)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Rec Pcs
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#171717]">
              {totals.photos}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Gross Amt
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#171717]">
              {totals.grossAmount.toFixed(2)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Cgst Amt
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#3730a3]">
              {totals.cgstAmount.toFixed(2)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Sgst Amt
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#3730a3]">
              {totals.sgstAmount.toFixed(2)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Igst Amt
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#3730a3]">
              {totals.igstAmount.toFixed(2)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Total Amount
            </span>
            <div className="flex h-6.5 w-26 items-center justify-end rounded-xs border border-[#64748b] bg-[#ecfeff] px-1.5 text-[12px] font-medium tabular-nums text-[#047857]">
              {totals.finalAmount.toFixed(2)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
