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
            Test Certificate Bill Reg.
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
            onClick={() => window.print()}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[11.5px] font-medium text-[#27272a] hover:bg-[#f4f4f5]"
          >
            <PrintIcon className="h-3.5 w-3.5 text-[#52525b]" />
            <span>Print</span>
          </button>
          <Link
            href="/transactions/test-certificate-bill"
            className="inline-flex h-7 items-center rounded-md bg-[#18a957] px-3 text-[11.5px] font-medium text-white transition-colors hover:bg-[#14904a]"
          >
            + New Test Cert. Bill
          </Link>
        </div>
      </div>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-4 p-4 sm:p-5 print:p-0">
        {/* Print-only Header */}
        <div className="hidden border-b border-[#171717] pb-2 print:block">
          <div className="flex items-center justify-between">
            <h1 className="text-[16px] font-medium text-[#171717]">
              SS Halmark — Test Certificate Bill Register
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

        {/* Filter Bar */}
        <section className="rounded-lg border border-[#e6e8eb] bg-white p-4 print:hidden">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                <SubMenuIcon name="award" className="h-3.5 w-3.5" />
              </span>
              <h1 className="text-[13.5px] font-medium text-[#171717]">
                Test Certificate Bill Register
              </h1>
            </div>

            <span className="text-[11.5px] text-[#6b7280]">
              Final Total:{" "}
              <span className="font-medium text-[#047857]">
                ₹ {totals.finalAmount.toFixed(2)}
              </span>
            </span>
          </div>

          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-12">
            <div className="flex flex-col gap-1 lg:col-span-2">
              <label
                htmlFor="tcbr-from"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                From :
              </label>
              <CustomDatePicker
                id="tcbr-from"
                ariaLabel="From Date"
                value={fromDate}
                onChange={handleFromDateChange}
                placeholder="From date"
              />
            </div>

            <div className="flex flex-col gap-1 lg:col-span-2">
              <label
                htmlFor="tcbr-to"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                To :
              </label>
              <CustomDatePicker
                id="tcbr-to"
                ariaLabel="To Date"
                value={toDate}
                onChange={handleToDateChange}
                placeholder="To date"
              />
            </div>

            <div className="flex flex-col gap-1 lg:col-span-4">
              <label
                htmlFor="tcbr-customer"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                Customer
              </label>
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
                advanceOnEnterSelect={false}
              />
            </div>

            <div className="flex flex-col gap-1 lg:col-span-2">
              <label
                htmlFor="tcbr-operator"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                Operator
              </label>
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
                advanceOnEnterSelect={false}
              />
            </div>

            <div className="flex items-center gap-2 lg:col-span-2 lg:justify-end">
              <button
                type="button"
                onClick={handleShow}
                disabled={loadingState}
                className="inline-flex h-8.5 w-full cursor-pointer items-center justify-center rounded-md bg-[#18a957] px-4 text-[12px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:cursor-not-allowed disabled:opacity-60 lg:w-auto"
              >
                {loadingState ? "Loading..." : "Show"}
              </button>
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex h-8.5 cursor-pointer items-center justify-center rounded-md border border-[#d4d4d8] bg-white px-3 text-[12px] font-normal text-[#3f3f46] hover:bg-[#f4f4f5]"
              >
                Cancel
              </button>
            </div>
          </div>
        </section>

        {/* Register Data Table */}
        <section className="flex flex-1 flex-col overflow-hidden rounded-lg border border-[#e6e8eb] bg-white print:rounded-none print:border-[#d4d4d8]">
          <div className="flex-1 overflow-x-auto">
            <table className="w-full min-w-[1220px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                  <th className="w-12 px-2.5 py-2 text-[11px] font-medium text-[#8b8d94]">
                    SNo
                  </th>
                  <th className="w-24 border-l border-[#f0f1f3] px-2.5 py-2 text-[11.5px] font-medium text-[#27272a]">
                    Bill No
                  </th>
                  <th className="w-26 border-l border-[#f0f1f3] px-2.5 py-2 text-[11.5px] font-medium text-[#27272a]">
                    Bill Date
                  </th>
                  <th className="border-l border-[#f0f1f3] px-2.5 py-2 text-[11.5px] font-medium text-[#27272a]">
                    Party Name
                  </th>
                  <th className="w-36 border-l border-[#f0f1f3] px-2.5 py-2 text-[11.5px] font-medium text-[#27272a]">
                    GSTIN
                  </th>
                  <th className="w-24 border-l border-[#f0f1f3] px-2.5 py-2 text-right text-[11.5px] font-medium text-[#27272a]">
                    Total Weight
                  </th>
                  <th className="w-28 border-l border-[#f0f1f3] px-2.5 py-2 text-[11.5px] font-medium text-[#27272a]">
                    Logo Mark
                  </th>
                  <th className="w-22 border-l border-[#f0f1f3] px-2.5 py-2 text-right text-[11.5px] font-medium text-[#27272a]">
                    LM Amt
                  </th>
                  <th className="w-18 border-l border-[#f0f1f3] px-2.5 py-2 text-right text-[11.5px] font-medium text-[#27272a]">
                    Photos
                  </th>
                  <th className="w-22 border-l border-[#f0f1f3] px-2.5 py-2 text-right text-[11.5px] font-medium text-[#27272a]">
                    Photo Amt
                  </th>
                  <th className="w-24 border-l border-[#f0f1f3] px-2.5 py-2 text-right text-[11.5px] font-medium text-[#27272a]">
                    Gross Amt
                  </th>
                  <th className="w-22 border-l border-[#e0e7ff] bg-[#eef2ff]/60 px-2.5 py-2 text-right text-[11.5px] font-medium text-[#3730a3]">
                    CGST Amt
                  </th>
                  <th className="w-22 border-l border-[#e0e7ff] bg-[#eef2ff]/60 px-2.5 py-2 text-right text-[11.5px] font-medium text-[#3730a3]">
                    SGST Amt
                  </th>
                  <th className="w-22 border-l border-[#e0e7ff] bg-[#eef2ff]/60 px-2.5 py-2 text-right text-[11.5px] font-medium text-[#3730a3]">
                    IGST Amt
                  </th>
                  <th className="w-28 border-l border-[#d1fae5] bg-[#ecfdf5]/75 px-2.5 py-2 text-right text-[11.5px] font-medium text-[#047857]">
                    Final Amount
                  </th>
                  <th className="w-22 border-l border-[#f0f1f3] px-2.5 py-2 text-[11.5px] font-medium text-[#27272a]">
                    User
                  </th>
                </tr>
              </thead>

              <tbody>
                {loadingState ? (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr
                      key={`tcbr-skel-${idx}`}
                      className="border-b border-[#f0f1f3] last:border-b-0"
                    >
                      <td className="px-2.5 py-2 text-[11.5px] text-[#a1a1aa]">
                        {idx + 1}
                      </td>
                      {Array.from({ length: 15 }).map((__, colIdx) => (
                        <td
                          key={`tcbr-skel-${idx}-${colIdx}`}
                          className="border-l border-[#f4f4f6] px-2.5 py-2"
                        >
                          <div className="h-3.5 w-14 rounded bg-[#f4f4f5]" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : displayedRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={16}
                      className="px-4 py-12 text-center text-[12.5px] font-normal text-[#8b8d94]"
                    >
                      No test certificate bill entries found for the selected
                      filters.
                    </td>
                  </tr>
                ) : (
                  displayedRows.map((row, idx) => (
                    <tr
                      key={row.id}
                      className="border-b border-[#f0f1f3] transition-colors last:border-b-0 hover:bg-[#fafafa]"
                    >
                      <td className="px-2.5 py-2 text-[11.5px] text-[#8b8d94]">
                        {idx + 1}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-[12px] font-medium text-[#171717]">
                        {row.billNo || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-[11.5px] text-[#3f3f46]">
                        {formatDateReadable(row.billDate)}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-[12px] font-medium text-[#171717]">
                        <div>{row.partyName || "—"}</div>
                        {row.bisLicense ? (
                          <div className="text-[10.5px] font-normal text-[#6b7280]">
                            BIS: {row.bisLicense}
                          </div>
                        ) : null}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-[11.5px] text-[#52525b]">
                        {row.gstin || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-right text-[12px] text-[#27272a]">
                        {row.totalWeight.toFixed(3)}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-[11.5px] text-[#3f3f46]">
                        {row.logoMark || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-right text-[12px] text-[#27272a]">
                        {row.logoMarkAmount.toFixed(2)}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-right text-[12px] text-[#27272a]">
                        {row.photos}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-right text-[12px] text-[#27272a]">
                        {row.photosAmount.toFixed(2)}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-right text-[12px] text-[#27272a]">
                        {row.grossAmount.toFixed(2)}
                      </td>
                      <td className="border-l border-[#e0e7ff] bg-[#eef2ff]/35 px-2.5 py-2 text-right text-[12px] text-[#3730a3]">
                        {row.cgstAmount.toFixed(2)}
                      </td>
                      <td className="border-l border-[#e0e7ff] bg-[#eef2ff]/35 px-2.5 py-2 text-right text-[12px] text-[#3730a3]">
                        {row.sgstAmount.toFixed(2)}
                      </td>
                      <td className="border-l border-[#e0e7ff] bg-[#eef2ff]/35 px-2.5 py-2 text-right text-[12px] text-[#3730a3]">
                        {row.igstAmount.toFixed(2)}
                      </td>
                      <td className="border-l border-[#d1fae5] bg-[#ecfdf5]/35 px-2.5 py-2 text-right text-[12px] font-medium text-[#047857]">
                        {row.finalAmount.toFixed(2)}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-2.5 py-2 text-[11.5px] text-[#52525b]">
                        {row.user}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Bottom Summary Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e6e8eb] bg-[#fafafa] px-4 py-3">
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex h-8 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-4 text-[12px] font-normal text-[#3f3f46] hover:bg-[#f4f4f5] print:hidden"
            >
              Cancel
            </button>

            <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
              <div className="flex flex-col gap-0.5">
                <span className="text-[10.5px] font-medium text-[#6b7280]">
                  Total Weight
                </span>
                <div className="rounded border border-[#e4e4e7] bg-white px-2.5 py-1 text-right text-[12px] font-medium text-[#171717]">
                  {totals.totalWeight.toFixed(3)}
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <span className="text-[10.5px] font-medium text-[#6b7280]">
                  LM Amt
                </span>
                <div className="rounded border border-[#e4e4e7] bg-white px-2.5 py-1 text-right text-[12px] font-medium text-[#171717]">
                  ₹ {totals.logoMarkAmount.toFixed(2)}
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <span className="text-[10.5px] font-medium text-[#6b7280]">
                  Photos ({totals.photos})
                </span>
                <div className="rounded border border-[#e4e4e7] bg-white px-2.5 py-1 text-right text-[12px] font-medium text-[#171717]">
                  ₹ {totals.photosAmount.toFixed(2)}
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <span className="text-[10.5px] font-medium text-[#6b7280]">
                  Gross Amt
                </span>
                <div className="rounded border border-[#e4e4e7] bg-white px-2.5 py-1 text-right text-[12px] font-medium text-[#171717]">
                  ₹ {totals.grossAmount.toFixed(2)}
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <span className="text-[10.5px] font-medium text-[#3730a3]">
                  CGST Amt
                </span>
                <div className="rounded border border-[#c7d2fe] bg-[#eef2ff] px-2.5 py-1 text-right text-[12px] font-medium text-[#3730a3]">
                  ₹ {totals.cgstAmount.toFixed(2)}
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <span className="text-[10.5px] font-medium text-[#3730a3]">
                  SGST Amt
                </span>
                <div className="rounded border border-[#c7d2fe] bg-[#eef2ff] px-2.5 py-1 text-right text-[12px] font-medium text-[#3730a3]">
                  ₹ {totals.sgstAmount.toFixed(2)}
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <span className="text-[10.5px] font-medium text-[#3730a3]">
                  IGST Amt
                </span>
                <div className="rounded border border-[#c7d2fe] bg-[#eef2ff] px-2.5 py-1 text-right text-[12px] font-medium text-[#3730a3]">
                  ₹ {totals.igstAmount.toFixed(2)}
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <span className="text-[10.5px] font-medium text-[#047857]">
                  Final Amount
                </span>
                <div className="rounded border border-[#a7f3d0] bg-[#ecfdf5] px-2.5 py-1 text-right text-[12px] font-medium text-[#047857]">
                  ₹ {totals.finalAmount.toFixed(2)}
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
