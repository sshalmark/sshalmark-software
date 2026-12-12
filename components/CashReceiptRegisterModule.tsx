"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  collection,
  doc,
  orderBy,
  query,
  Timestamp,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverGetDocs, serverUpdateDoc } from "@/lib/firestoreServer";
import { PrintIcon, SubMenuIcon } from "@/components/Icons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

type DeliveryFilter = "All" | "Delivered" | "Not Delivered";
type PaymentFilter = "All" | "Cash" | "Credit";

interface CashReceiptBillRow {
  id: string;
  billNo: string;
  billDate: string;
  customerName: string;
  cell: string;
  seal: string;
  paymentType: "Cash" | "Credit" | "Delivery";
  delivered: boolean;
  noOfItems: number;
  totalWeight: number;
  finalAmount: number;
  paidCash: number;
  upiAmount: number;
  createdAtMs: number;
}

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

function mapDocToCashReceiptBillRow(
  docSnap: QueryDocumentSnapshot<DocumentData>
): CashReceiptBillRow {
  const d = docSnap.data();
  const paymentRaw = d.paymentType;
  const paymentType: "Cash" | "Credit" | "Delivery" =
    paymentRaw === "Credit" || paymentRaw === "Delivery" ? paymentRaw : "Cash";
  const delivered =
    typeof d.delivered === "boolean"
      ? d.delivered
      : paymentRaw === "Delivery";

  return {
    id: docSnap.id,
    billNo: String(d.billNo ?? "").trim(),
    billDate: String(d.billDate ?? "").trim(),
    customerName: String(
      d.customerName ?? d.luggageName ?? d.ledgerName ?? d.partyName ?? ""
    ).trim(),
    cell: String(d.cell ?? "").trim(),
    seal: String(d.seal ?? "").trim(),
    paymentType,
    delivered,
    noOfItems: Math.round(Number(d.noOfItems ?? 0)),
    totalWeight: roundTwo(Number(d.totalWeight ?? 0)),
    finalAmount: roundTwo(Number(d.finalAmount ?? 0)),
    paidCash: roundTwo(Number(d.cashAmount ?? d.paidCash ?? 0)),
    upiAmount: roundTwo(Number(d.upiAmount ?? 0)),
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

async function fetchCashBillsInRange(
  fromDate: string,
  toDate: string
): Promise<CashReceiptBillRow[]> {
  const colRef = collection(db, "cashBills");
  const q =
    fromDate && toDate
      ? query(
          colRef,
          where("billDate", ">=", fromDate),
          where("billDate", "<=", toDate),
          orderBy("billDate", "desc")
        )
      : fromDate
        ? query(
            colRef,
            where("billDate", ">=", fromDate),
            orderBy("billDate", "desc")
          )
        : toDate
          ? query(
              colRef,
              where("billDate", "<=", toDate),
              orderBy("billDate", "desc")
            )
          : query(colRef, orderBy("billDate", "desc"));

  const snap = await serverGetDocs(q, "cashBills:cashReceiptReg");
  return snap.docs
    .map(mapDocToCashReceiptBillRow)
    .sort((a, b) => {
      if (a.billDate !== b.billDate) {
        return b.billDate.localeCompare(a.billDate);
      }
      return b.createdAtMs - a.createdAtMs;
    });
}

export function CashReceiptRegisterModule() {
  const toast = useToast();

  // Filter selections
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [deliveryFilter, setDeliveryFilter] = useState<DeliveryFilter>("All");
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>("All");

  // Reference & data
  const [customerNames, setCustomerNames] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<CashReceiptBillRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetchingRange, setIsFetchingRange] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Initial load: customers + today's cash bills
  useEffect(() => {
    const today = getTodayIso();
    let active = true;

    Promise.all([
      serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:cashReceiptReg"
      ),
      fetchCashBillsInRange(today, today),
    ])
      .then(([custSnap, billRows]) => {
        if (!active) return;
        setFromDate(today);
        setToDate(today);
        const names = custSnap.docs
          .map((d) => String(d.data().name ?? "").trim())
          .filter(Boolean);
        setCustomerNames(names);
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
            : "Failed to load Cash Receipt Register."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const loadRange = async (nextFrom: string, nextTo: string) => {
    if (nextFrom && nextTo && nextFrom > nextTo) {
      toast.error("From Date cannot be later than To Date.");
      return;
    }

    setIsFetchingRange(true);
    try {
      const rows = await fetchCashBillsInRange(nextFrom, nextTo);
      setRawRows(rows);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to fetch cash bills for selected dates."
      );
    } finally {
      setIsFetchingRange(false);
    }
  };

  const handleFromDateChange = (nextFrom: string) => {
    setFromDate(nextFrom);
    if (nextFrom && toDate && nextFrom > toDate) {
      toast.error("From Date cannot be later than To Date.");
      return;
    }
    void loadRange(nextFrom, toDate);
  };

  const handleToDateChange = (nextTo: string) => {
    setToDate(nextTo);
    if (fromDate && nextTo && fromDate > nextTo) {
      toast.error("To Date cannot be earlier than From Date.");
      return;
    }
    void loadRange(fromDate, nextTo);
  };

  const handleShow = () => {
    void loadRange(fromDate, toDate);
  };

  const handleResetFilters = () => {
    const today = getTodayIso();
    setFromDate(today);
    setToDate(today);
    setCustomerFilter("");
    setDeliveryFilter("All");
    setPaymentFilter("All");
    void loadRange(today, today);
    toast.info("Filters reset to today.");
  };

  const handleToggleDelivered = async (row: CashReceiptBillRow) => {
    const nextDelivered = !row.delivered;
    setTogglingId(row.id);
    try {
      await serverUpdateDoc(
        doc(db, "cashBills", row.id),
        { delivered: nextDelivered },
        "cashBills:toggleDelivered"
      );
      setRawRows((prev) =>
        prev.map((r) =>
          r.id === row.id ? { ...r, delivered: nextDelivered } : r
        )
      );
      toast.success(
        `Bill #${row.billNo} marked as ${
          nextDelivered ? "Delivered" : "Not Delivered"
        }.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to update delivery status."
      );
    } finally {
      setTogglingId(null);
    }
  };

  const luggageOptions = useMemo<SelectOption[]>(() => {
    const uniqueMap = new Map<string, string>();
    for (const row of rawRows) {
      const name = row.customerName.trim();
      if (name && !uniqueMap.has(name.toLowerCase())) {
        uniqueMap.set(name.toLowerCase(), name);
      }
    }
    for (const name of customerNames) {
      const trimmed = name.trim();
      if (trimmed && !uniqueMap.has(trimmed.toLowerCase())) {
        uniqueMap.set(trimmed.toLowerCase(), trimmed);
      }
    }

    return Array.from(uniqueMap.values())
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({
        value: name,
        label: name,
      }));
  }, [customerNames, rawRows]);

  const displayedRows = useMemo(() => {
    const targetName = customerFilter.trim().toLowerCase();
    return rawRows.filter((row) => {
      if (targetName && row.customerName.trim().toLowerCase() !== targetName) {
        return false;
      }
      if (deliveryFilter === "Delivered" && !row.delivered) return false;
      if (deliveryFilter === "Not Delivered" && row.delivered) return false;
      if (paymentFilter !== "All" && row.paymentType !== paymentFilter) {
        return false;
      }
      return true;
    });
  }, [customerFilter, deliveryFilter, paymentFilter, rawRows]);

  const totals = useMemo(() => {
    let finalAmount = 0;
    let paidCash = 0;
    let upiAmount = 0;
    let deliveredCount = 0;
    let pendingDeliveryCount = 0;
    let cashCount = 0;
    let creditCount = 0;

    for (const row of displayedRows) {
      finalAmount += row.finalAmount;
      paidCash += row.paidCash;
      upiAmount += row.upiAmount;
      if (row.delivered) deliveredCount += 1;
      else pendingDeliveryCount += 1;
      if (row.paymentType === "Credit") creditCount += 1;
      else cashCount += 1;
    }

    return {
      finalAmount: roundTwo(finalAmount),
      paidCash: roundTwo(paidCash),
      upiAmount: roundTwo(upiAmount),
      deliveredCount,
      pendingDeliveryCount,
      cashCount,
      creditCount,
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
          <span className="text-[#6b7280]">CRM</span>
          <span className="text-[#d4d4d8]">/</span>
          <span className="truncate font-medium text-[#171717]">
            Cash Receipt Reg.
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden rounded-md border border-[#bbf7d0] bg-[#ecfdf5] px-2.5 py-1 text-[11px] font-medium text-[#047857] sm:inline-flex">
            Delivered: {totals.deliveredCount} · Pending:{" "}
            {totals.pendingDeliveryCount}
          </span>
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
            href="/transactions/cash-bill"
            className="inline-flex h-7 items-center rounded-md bg-[#18a957] px-3 text-[11.5px] font-medium text-white transition-colors hover:bg-[#14904a]"
          >
            + New Cash Bill
          </Link>
        </div>
      </div>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 sm:p-5 print:p-0">
        {/* Print-only Header */}
        <div className="hidden border-b border-[#171717] pb-2 print:block">
          <div className="flex items-center justify-between">
            <h1 className="text-[16px] font-medium text-[#171717]">
              SS Halmark — Cash Receipt &amp; Delivery Register
            </h1>
            <span className="text-[11.5px] text-[#52525b]">
              {formatDateReadable(fromDate)} to {formatDateReadable(toDate)}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[#52525b]">
            Customer: {customerFilter || "All"} · Type: {paymentFilter} ·
            Delivery: {deliveryFilter}
          </div>
        </div>

        {/* Filters */}
        <section className="rounded-lg border border-[#e6e8eb] bg-white p-4 print:hidden">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                <SubMenuIcon name="clipboardList" className="h-3.5 w-3.5" />
              </span>
              <h1 className="text-[13.5px] font-medium text-[#171717]">
                Cash Receipt &amp; Delivery Register
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[#6b7280]">
              <span>
                Cash ({totals.cashCount}) · Credit ({totals.creditCount})
              </span>
              <span>
                Net:{" "}
                <span className="font-medium text-[#171717]">
                  ₹ {totals.finalAmount.toFixed(2)}
                </span>
              </span>
              <span>
                Cash:{" "}
                <span className="font-medium text-[#9d174d]">
                  ₹ {totals.paidCash.toFixed(2)}
                </span>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-12">
            <div className="flex flex-col gap-1 lg:col-span-2">
              <label
                htmlFor="crr-from-date"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                From Date
              </label>
              <CustomDatePicker
                id="crr-from-date"
                ariaLabel="From Date"
                value={fromDate}
                onChange={handleFromDateChange}
                placeholder="From date"
              />
            </div>

            <div className="flex flex-col gap-1 lg:col-span-2">
              <label
                htmlFor="crr-to-date"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                To Date
              </label>
              <CustomDatePicker
                id="crr-to-date"
                ariaLabel="To Date"
                value={toDate}
                onChange={handleToDateChange}
                placeholder="To date"
              />
            </div>

            <div className="flex flex-col gap-1 lg:col-span-3">
              <label
                htmlFor="crr-luggage-name"
                className="text-[11.5px] font-medium text-[#52525b]"
              >
                Customer / Luggage Name
              </label>
              <SearchableSelect
                id="crr-luggage-name"
                ariaLabel="Customer / Luggage Name"
                value={customerFilter}
                onChange={setCustomerFilter}
                options={luggageOptions}
                placeholder="All Customers"
                searchPlaceholder="Search customer name..."
                emptyMessage="No matching customers"
                allowClear
                advanceOnEnterSelect={false}
              />
            </div>

            <div className="flex flex-col gap-1 lg:col-span-3">
              <span className="text-[11.5px] font-medium text-[#52525b]">
                Payment &amp; Delivery Filter
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex rounded-md border border-[#e4e4e7] bg-[#fafafa] p-0.5 text-[11px]">
                  {(["All", "Cash", "Credit"] as const).map((pt) => (
                    <button
                      key={pt}
                      type="button"
                      onClick={() => setPaymentFilter(pt)}
                      className={`cursor-pointer rounded px-2 py-1 font-medium transition-colors ${
                        paymentFilter === pt
                          ? "bg-white text-[#171717] shadow-xs"
                          : "text-[#6b7280] hover:text-[#171717]"
                      }`}
                    >
                      {pt}
                    </button>
                  ))}
                </div>

                <div className="inline-flex rounded-md border border-[#e4e4e7] bg-[#fafafa] p-0.5 text-[11px]">
                  {(["All", "Delivered", "Not Delivered"] as const).map((df) => (
                    <button
                      key={df}
                      type="button"
                      onClick={() => setDeliveryFilter(df)}
                      className={`cursor-pointer rounded px-2 py-1 font-medium transition-colors ${
                        deliveryFilter === df
                          ? "bg-white text-[#171717] shadow-xs"
                          : "text-[#6b7280] hover:text-[#171717]"
                      }`}
                    >
                      {df}
                    </button>
                  ))}
                </div>
              </div>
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
                Reset
              </button>
            </div>
          </div>
        </section>

        {/* Data table */}
        <section className="flex flex-1 flex-col overflow-hidden rounded-lg border border-[#e6e8eb] bg-white print:rounded-none print:border-[#d4d4d8]">
          <div className="flex-1 overflow-x-auto">
            <table className="w-full min-w-[920px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                  <th className="w-12 px-3.5 py-2 text-[11.5px] font-medium text-[#8b8d94]">
                    S.No
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Bill No
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Date
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Customer / Luggage Name
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Type
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-[12px] font-medium text-[#27272a]">
                    Delivery
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3 py-2 text-right text-[12px] font-medium text-[#27272a]">
                    Wt / Pcs
                  </th>
                  <th className="border-l border-[#e0e7ff] bg-[#eef2ff]/70 px-3 py-2 text-right text-[12px] font-medium text-[#3730a3]">
                    Net Amt
                  </th>
                  <th className="border-l border-[#fce7f3] bg-[#fdf2f8]/80 px-3.5 py-2 text-right text-[12px] font-medium text-[#9d174d]">
                    Paid Cash
                  </th>
                  <th className="border-l border-[#cffafe] bg-[#ecfeff]/80 px-3.5 py-2 text-right text-[12px] font-medium text-[#155e75]">
                    UPI
                  </th>
                </tr>
              </thead>

              <tbody>
                {loadingState ? (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr
                      key={`crr-skel-${idx}`}
                      className="border-b border-[#f0f1f3] last:border-b-0"
                    >
                      <td className="px-3.5 py-2.5 text-[12px] text-[#a1a1aa]">
                        {idx + 1}
                      </td>
                      {Array.from({ length: 9 }).map((__, colIdx) => (
                        <td
                          key={`crr-skel-${idx}-${colIdx}`}
                          className="border-l border-[#f4f4f6] px-3 py-2.5"
                        >
                          <div className="h-3.5 w-20 rounded bg-[#f4f4f5]" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : displayedRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={10}
                      className="px-4 py-12 text-center text-[12.5px] font-normal text-[#8b8d94]"
                    >
                      No cash bills found for the selected date range
                      {customerFilter ? ` and "${customerFilter}"` : ""}.
                    </td>
                  </tr>
                ) : (
                  displayedRows.map((row, idx) => (
                    <tr
                      key={row.id}
                      className="border-b border-[#f0f1f3] transition-colors last:border-b-0 hover:bg-[#fafafa]"
                    >
                      <td className="px-3.5 py-2.5 text-[12px] text-[#8b8d94]">
                        {idx + 1}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12.5px] font-medium text-[#171717]">
                        {row.billNo || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[12px] text-[#3f3f46]">
                        {formatDateReadable(row.billDate)}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5">
                        <div className="text-[12.5px] font-medium text-[#171717]">
                          {row.customerName || "—"}
                        </div>
                        {(row.cell || row.seal) && (
                          <div className="text-[10.5px] text-[#71717a]">
                            {[row.cell, row.seal ? `SEAL: ${row.seal}` : ""]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        )}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[11.5px]">
                        <span
                          className={`inline-flex rounded border px-2 py-0.5 font-medium ${
                            row.paymentType === "Credit"
                              ? "border-[#fde68a] bg-[#fffbeb] text-[#b45309]"
                              : "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                          }`}
                        >
                          {row.paymentType}
                        </span>
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-[11.5px]">
                        <button
                          type="button"
                          disabled={togglingId === row.id}
                          onClick={() => void handleToggleDelivered(row)}
                          title="Click to toggle Delivered / Not Delivered"
                          className={`inline-flex cursor-pointer items-center rounded border px-2 py-0.5 font-medium transition-colors disabled:opacity-60 ${
                            row.delivered
                              ? "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857] hover:bg-[#d1fae5]"
                              : "border-[#e4e4e7] bg-[#fafafa] text-[#52525b] hover:bg-[#f4f4f5]"
                          }`}
                        >
                          {row.delivered ? "Delivered" : "Not Delivered"}
                        </button>
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3 py-2.5 text-right text-[11.5px] tabular-nums text-[#3f3f46]">
                        <div>{row.totalWeight.toFixed(3)} g</div>
                        <div className="text-[10.5px] text-[#71717a]">
                          {row.noOfItems} pcs
                        </div>
                      </td>
                      <td className="border-l border-[#e0e7ff] bg-[#eef2ff]/40 px-3 py-2.5 text-right text-[12.5px] font-medium tabular-nums text-[#3730a3]">
                        ₹ {row.finalAmount.toFixed(2)}
                      </td>
                      <td className="border-l border-[#fce7f3] bg-[#fdf2f8]/45 px-3.5 py-2.5 text-right text-[12.5px] font-medium tabular-nums text-[#9d174d]">
                        {row.paidCash > 0 ? `₹ ${row.paidCash.toFixed(2)}` : "0.00"}
                      </td>
                      <td className="border-l border-[#cffafe] bg-[#ecfeff]/45 px-3.5 py-2.5 text-right text-[12.5px] font-medium tabular-nums text-[#155e75]">
                        {row.upiAmount > 0 ? `₹ ${row.upiAmount.toFixed(2)}` : "0.00"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>

              <tfoot>
                <tr className="border-t border-[#e6e8eb] bg-[#fafafa] font-medium">
                  <td colSpan={6} className="px-3.5 py-2.5 print:hidden">
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-3 text-[12px] font-normal text-[#3f3f46] hover:bg-[#f4f4f5]"
                    >
                      Reset
                    </button>
                  </td>
                  <td
                    colSpan={6}
                    className="hidden px-3.5 py-2.5 print:table-cell"
                  />
                  <td className="px-3 py-2.5 text-right text-[12px] font-medium uppercase tracking-[0.04em] text-[#52525b]">
                    TOTAL :
                  </td>
                  <td className="border-l border-[#e0e7ff] bg-[#eef2ff]/80 px-3 py-2.5 text-right text-[12.5px] font-medium tabular-nums text-[#3730a3]">
                    ₹ {totals.finalAmount.toFixed(2)}
                  </td>
                  <td className="border-l border-[#fce7f3] bg-[#fdf2f8]/80 px-3.5 py-2.5 text-right text-[12.5px] font-medium tabular-nums text-[#9d174d]">
                    ₹ {totals.paidCash.toFixed(2)}
                  </td>
                  <td className="border-l border-[#cffafe] bg-[#ecfeff]/80 px-3.5 py-2.5 text-right text-[12.5px] font-medium tabular-nums text-[#155e75]">
                    ₹ {totals.upiAmount.toFixed(2)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
