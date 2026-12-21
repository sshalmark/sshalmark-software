"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  collection,
  doc,
  orderBy,
  query,
  Timestamp,
  where,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverDeleteDoc, serverGetDoc, serverGetDocs } from "@/lib/firestoreServer";
import { fetchBusinessSettings, type AllBusinessSettings } from "@/lib/settings";
import { useAuth } from "@/components/AuthProvider";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import {
  InvoiceA5Sheet,
  type HallmarkingBillItem,
  type PrintableHallmarkingBill,
} from "@/components/HallmarkingBillPrintModal";
import { PrintIcon } from "@/components/Icons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { useToast } from "@/components/ToastProvider";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

interface CustomerOption {
  id: string;
  name: string;
  city: string;
}

interface BillRawItem {
  recWeight?: unknown;
  recPieces?: unknown;
  rejectedPcs?: unknown;
}

interface HallmarkingBillRegRow {
  id: string;
  billNo: string;
  billDate: string;
  partyId: string;
  licenseeName: string;
  gstin: string;
  recWt: number;
  recPcs: number;
  rejPcs: number;
  grossAmt: number;
  cgstAmt: number;
  sgstAmt: number;
  igstAmt: number;
  amount: number;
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
): HallmarkingBillRegRow {
  const d = docSnap.data();
  const items = Array.isArray(d.items) ? (d.items as BillRawItem[]) : [];

  const itemRecWt = items.reduce(
    (sum, item) => sum + Number(item.recWeight ?? 0),
    0
  );
  const itemRecPcs = items.reduce(
    (sum, item) => sum + Number(item.recPieces ?? 0),
    0
  );
  const itemRejPcs = items.reduce(
    (sum, item) => sum + Number(item.rejectedPcs ?? 0),
    0
  );

  return {
    id: docSnap.id,
    billNo: String(d.billNo ?? "").trim(),
    billDate: String(d.billDate ?? "").trim(),
    partyId: String(d.partyId ?? "").trim(),
    licenseeName: String(d.partyName ?? "").trim(),
    gstin: String(d.gstin ?? "").trim().toUpperCase(),
    recWt: roundThree(Number(d.totalRecWeight ?? itemRecWt ?? 0)),
    recPcs: Number(d.totalRecPieces ?? itemRecPcs ?? 0),
    rejPcs: Number(d.totalRejectedPcs ?? itemRejPcs ?? 0),
    grossAmt: roundTwo(Number(d.amountBeforeTax ?? 0)),
    cgstAmt: roundTwo(Number(d.cgstAmount ?? 0)),
    sgstAmt: roundTwo(Number(d.sgstAmount ?? 0)),
    igstAmt: roundTwo(Number(d.igstAmount ?? 0)),
    amount: roundTwo(Number(d.netAmount ?? d.amountBeforeTax ?? 0)),
    user: String(d.operatorName ?? d.user ?? d.createdBy ?? "Admin").trim() || "Admin",
    cancelled: Boolean(d.cancelled),
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

function mapBillDocToPrintable(
  data: DocumentData,
  settings: AllBusinessSettings
): PrintableHallmarkingBill {
  const rawItems = Array.isArray(data.items) ? data.items : [];
  const items: HallmarkingBillItem[] = rawItems.map((raw, idx) => {
    const item = raw as Record<string, unknown>;
    return {
      id: String(item.id ?? `item-${idx}`),
      productId: String(item.productId ?? ""),
      productName: String(item.productName ?? ""),
      requestNo: String(item.requestNo ?? ""),
      recWeight: Number(item.recWeight ?? 0),
      recPieces: Number(item.recPieces ?? 0),
      rejectedPcs: Number(item.rejectedPcs ?? 0),
      rate: Number(item.rate ?? 0),
      amount: roundTwo(Number(item.amount ?? 0)),
      hsnCode: String(item.hsnCode ?? ""),
      c2: Boolean(item.c2),
    };
  });

  const itemRecWt = items.reduce((s, r) => s + r.recWeight, 0);
  const itemRecPcs = items.reduce((s, r) => s + r.recPieces, 0);
  const itemRejPcs = items.reduce((s, r) => s + r.rejectedPcs, 0);
  const amountBeforeTax = roundTwo(
    Number(
      data.amountBeforeTax ?? items.reduce((s, r) => s + r.amount, 0)
    )
  );
  const cgstAmount = roundTwo(Number(data.cgstAmount ?? 0));
  const sgstAmount = roundTwo(Number(data.sgstAmount ?? 0));
  const igstAmount = roundTwo(Number(data.igstAmount ?? 0));
  const netAmount = roundTwo(
    Number(
      data.netAmount ?? amountBeforeTax + cgstAmount + sgstAmount + igstAmount
    )
  );

  return {
    billNo: String(data.billNo ?? "").trim(),
    billDate: String(data.billDate ?? "").trim(),
    partyName: String(data.partyName ?? "").trim(),
    partyCode: String(data.partyCode ?? "").trim(),
    city: String(data.city ?? "").trim(),
    state: String(data.state ?? "").trim(),
    partyStateCode: String(data.partyStateCode ?? "").trim(),
    businessStateCode:
      String(data.businessStateCode ?? "").trim() || settings.info.stateCode,
    address: String(data.address ?? "").trim(),
    bisLicensee: String(data.bisLicensee ?? "").trim(),
    mobileNo: String(data.mobileNo ?? "").trim(),
    gstin: String(data.gstin ?? "").trim().toUpperCase(),
    stationType: data.stationType === "Out Station" ? "Out Station" : "Local",
    items,
    totalRecWeight: roundThree(Number(data.totalRecWeight ?? itemRecWt)),
    totalRecPieces: Number(data.totalRecPieces ?? itemRecPcs),
    totalRejectedPcs: Number(data.totalRejectedPcs ?? itemRejPcs),
    gstEnabled: Boolean(data.gstEnabled),
    cgstPercent: Number(data.cgstPercent ?? settings.gst.cgstPercent),
    sgstPercent: Number(data.sgstPercent ?? settings.gst.sgstPercent),
    igstPercent: Number(data.igstPercent ?? settings.gst.igstPercent),
    amountBeforeTax,
    cgstAmount,
    sgstAmount,
    igstAmount,
    netAmount,
    inWords:
      String(data.inWords ?? "").trim() ||
      `Rupees ${Math.round(netAmount)} Only`,
    narration: String(data.narration ?? "").trim(),
    printOption:
      data.printOption === "without_ref_pcs"
        ? "without_ref_pcs"
        : "with_ref_pcs",
    printPdf: Boolean(data.printPdf),
  };
}

function preloadLogoImage(url: string): Promise<void> {
  if (!url || typeof window === "undefined") return Promise.resolve();
  return new Promise((resolve) => {
    const img = new window.Image();
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = window.setTimeout(done, 1500);
    img.onload = () => {
      window.clearTimeout(timer);
      done();
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      done();
    };
    img.src = url;
    if (img.complete) {
      window.clearTimeout(timer);
      done();
    }
  });
}

async function fetchBillsInRange(
  fromDate: string,
  toDate: string,
  partyId = ""
): Promise<HallmarkingBillRegRow[]> {
  const colRef = collection(db, "hallmarkingBills");
  const constraints: QueryConstraint[] = [];
  if (partyId) constraints.push(where("partyId", "==", partyId));
  if (fromDate) constraints.push(where("billDate", ">=", fromDate));
  if (toDate) constraints.push(where("billDate", "<=", toDate));
  constraints.push(orderBy("billDate", "desc"));

  const snap = await serverGetDocs(
    query(colRef, ...constraints),
    "hallmarkingBills:register"
  );
  return snap.docs.map(mapDocToRegRow).sort((a, b) => {
    if (a.billDate !== b.billDate) {
      return b.billDate.localeCompare(a.billDate);
    }
    return b.createdAtMs - a.createdAtMs;
  });
}

export function HallmarkingBillRegisterModule() {
  const router = useRouter();
  const toast = useToast();
  const { isSuperAdmin } = useAuth();

  // Filters
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [selectedOperator, setSelectedOperator] = useState("");
  const [withCancelledBills, setWithCancelledBills] = useState(false);

  // Reference & data
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [accountOperators, setAccountOperators] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<HallmarkingBillRegRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetchingRange, setIsFetchingRange] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<HallmarkingBillRegRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Direct A5 print state (no preview modal)
  const [printCustomerCopy, setPrintCustomerCopy] = useState(true);
  const [printCompanyCopy, setPrintCompanyCopy] = useState(true);
  const [printingRowId, setPrintingRowId] = useState<string | null>(null);
  const [activePrintBill, setActivePrintBill] =
    useState<PrintableHallmarkingBill | null>(null);
  const [printSettings, setPrintSettings] =
    useState<AllBusinessSettings | null>(null);

  // Initial load: customers + userAccounts + today's hallmarking bills
  useEffect(() => {
    const today = getTodayIso();
    let active = true;

    Promise.all([
      serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:hallmarkReg"
      ),
      serverGetDocs(collection(db, "userAccounts"), "userAccounts:hallmarkReg"),
      fetchBillsInRange(today, today),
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
            : "Failed to load Hallmarking Bill Register."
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
      const rows = await fetchBillsInRange(nextFrom, nextTo, nextPartyId);
      setRawRows(rows);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to fetch Hallmarking Bills for selected dates."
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
    setWithCancelledBills(false);
    void loadRange(today, today, "");
    toast.info("Filters reset to today.");
  };

  const handleEditBill = (row: HallmarkingBillRegRow) => {
    if (!isSuperAdmin) {
      toast.error("Only Super Admin can edit Hallmarking Bills.");
      return;
    }
    router.push(`/transactions/hallmarking-bill?editId=${encodeURIComponent(row.id)}`);
  };

  const handleDirectPrintBill = async (row: HallmarkingBillRegRow) => {
    if (!printCustomerCopy && !printCompanyCopy) {
      toast.error("Please select Customer and/or Company copy to print.");
      return;
    }
    if (printingRowId) return;

    setPrintingRowId(row.id);
    try {
      const [billSnap, freshSettings] = await Promise.all([
        serverGetDoc(
          doc(db, "hallmarkingBills", row.id),
          "hallmarkingBills:directPrint"
        ),
        fetchBusinessSettings(),
      ]);

      if (!billSnap.exists()) {
        toast.error("Hallmarking bill record no longer exists.");
        return;
      }

      const printable = mapBillDocToPrintable(billSnap.data(), freshSettings);
      await preloadLogoImage(freshSettings.info.logoUrl.trim());

      setPrintSettings(freshSettings);
      setActivePrintBill(printable);

      window.addEventListener(
        "afterprint",
        () => {
          setActivePrintBill(null);
        },
        { once: true }
      );

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          window.print();
        });
      });
    } catch (error) {
      console.error("Failed to print hallmarking bill:", error);
      setActivePrintBill(null);
      toast.error("Failed to prepare Hallmarking Bill for A5 print.");
    } finally {
      setPrintingRowId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    if (!isSuperAdmin) {
      toast.error("Only Super Admin can delete Hallmarking Bills.");
      setDeleteTarget(null);
      return;
    }
    setIsDeleting(true);
    try {
      await serverDeleteDoc(
        doc(db, "hallmarkingBills", deleteTarget.id),
        "hallmarkingBills:deleteRegister"
      );
      setRawRows((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      toast.success(
        `Hallmarking Bill ${deleteTarget.billNo || deleteTarget.licenseeName} deleted.`
      );
      setDeleteTarget(null);
    } catch (error) {
      console.error("Failed to delete hallmarking bill:", error);
      toast.error("Failed to delete hallmarking bill.");
    } finally {
      setIsDeleting(false);
    }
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
        const matchesId = row.partyId === selectedCustomerId;
        const matchesName =
          selectedCust &&
          row.licenseeName.toLowerCase() === selectedCust.name.toLowerCase();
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
  }, [customers, rawRows, selectedCustomerId, selectedOperator, withCancelledBills]);

  const totals = useMemo(() => {
    let recWt = 0;
    let recPcs = 0;
    let rejPcs = 0;
    let grossAmt = 0;
    let cgstAmt = 0;
    let sgstAmt = 0;
    let igstAmt = 0;
    let totalAmount = 0;

    for (const row of displayedRows) {
      if (row.cancelled) continue;
      recWt += row.recWt;
      recPcs += row.recPcs;
      rejPcs += row.rejPcs;
      grossAmt += row.grossAmt;
      cgstAmt += row.cgstAmt;
      sgstAmt += row.sgstAmt;
      igstAmt += row.igstAmt;
      totalAmount += row.amount;
    }

    return {
      recWt: roundThree(recWt),
      recPcs,
      rejPcs,
      grossAmt: roundTwo(grossAmt),
      cgstAmt: roundTwo(cgstAmt),
      sgstAmt: roundTwo(sgstAmt),
      igstAmt: roundTwo(igstAmt),
      totalAmount: roundTwo(totalAmount),
    };
  }, [displayedRows]);

  const loadingState = isLoading || isFetchingRange;

  return (
    <>
      <div
        className={`flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:h-auto print:overflow-visible print:bg-white ${
          activePrintBill ? "print:hidden" : ""
        }`}
      >
        {/* Top ERP Window Title Bar */}
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white print:hidden">
          <div className="flex min-w-0 items-center gap-3">
            <span className="text-[13px] font-medium tracking-[0.02em]">
              Tax Invoice Register
            </span>
            <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
              Bills: {displayedRows.length}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[11px] text-white">
              <span className="hidden text-white/85 md:inline">Bill Copy:</span>
              <label className="inline-flex cursor-pointer items-center gap-1">
                <input
                  type="checkbox"
                  checked={printCustomerCopy}
                  onChange={(e) => setPrintCustomerCopy(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[#18a957]"
                />
                <span>Customer</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1">
                <input
                  type="checkbox"
                  checked={printCompanyCopy}
                  onChange={(e) => setPrintCompanyCopy(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[#18a957]"
                />
                <span>Company</span>
              </label>
            </div>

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
            SS Halmark — Tax Invoice Register (Hallmarking Bills)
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
          {withCancelledBills ? " · Including Cancelled Bills" : ""}
        </div>
      </div>

      {/* Single-Row Compact Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-1.5 border-b border-[#94a3b8] bg-[#f4f4f6] px-3 py-1.5 text-[12px] print:hidden">
        <div className="flex items-center gap-1.5">
          <label htmlFor="hbr-from" className="font-medium text-[#1e3a8a]">
            From :
          </label>
          <div className="w-36">
            <CustomDatePicker
              id="hbr-from"
              ariaLabel="From Date"
              value={fromDate}
              onChange={handleFromDateChange}
              placeholder="From date"
              compact
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <label htmlFor="hbr-to" className="font-medium text-[#1e3a8a]">
            To :
          </label>
          <div className="w-36">
            <CustomDatePicker
              id="hbr-to"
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
            htmlFor="hbr-customer"
            className="shrink-0 font-medium text-[#1e3a8a]"
          >
            Customer
          </label>
          <div className="min-w-0 flex-1">
            <SearchableSelect
              id="hbr-customer"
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
            htmlFor="hbr-operator"
            className="shrink-0 font-medium text-[#1e3a8a]"
          >
            Operator
          </label>
          <div className="min-w-0 flex-1">
            <SearchableSelect
              id="hbr-operator"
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
        <table className="w-full min-w-[1180px] border-collapse bg-white text-left">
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
              <th className="w-22 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Rec Wt
              </th>
              <th className="w-20 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Rec Pcs
              </th>
              <th className="w-20 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Rej Pcs
              </th>
              <th className="w-24 border-r border-[#94a3b8] px-2 py-1.5 text-right text-[11.5px] font-medium">
                Gross Amt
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
              <th className="w-22 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                User
              </th>
              <th className="w-22 border-r border-[#94a3b8] px-2 py-1.5 text-center text-[11.5px] font-medium">
                Cancelled
              </th>
              <th
                className={`sticky right-0 z-20 border-l border-[#94a3b8] bg-[#8ed3f4] px-2 py-1.5 text-center text-[11.5px] font-medium shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.16)] print:hidden ${
                  isSuperAdmin ? "w-28" : "w-16"
                }`}
              >
                Action
              </th>
            </tr>
          </thead>

          <tbody>
            {loadingState ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <tr
                  key={`hbr-skel-${idx}`}
                  className="border-b border-[#cbd5e1] bg-white"
                >
                  <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-1.5 text-[11.5px] text-[#334155]">
                    {idx + 1}
                  </td>
                  {Array.from({ length: 14 }).map((__, colIdx) => (
                    <td
                      key={`hbr-skel-${idx}-${colIdx}`}
                      className="border-r border-[#cbd5e1] px-2 py-1.5 last:border-r-0"
                    >
                      <div className="h-3.5 w-14 rounded bg-[#e2e8f0]" />
                    </td>
                  ))}
                  <td className="sticky right-0 z-10 border-l border-[#cbd5e1] bg-white px-2 py-1.5 print:hidden">
                    <div className="mx-auto h-3.5 w-12 rounded bg-[#e2e8f0]" />
                  </td>
                </tr>
              ))
            ) : displayedRows.length === 0 ? (
              <tr className="border-b border-[#64748b] bg-white">
                <td
                  colSpan={16}
                  className="px-4 py-8 text-center text-[12px] text-[#64748b]"
                >
                  No hallmarking bill entries found for the selected filters.
                </td>
              </tr>
            ) : (
              displayedRows.map((row, idx) => (
                <tr
                  key={row.id}
                  className={`group border-b border-[#cbd5e1] transition-colors ${
                    row.cancelled
                      ? "bg-[#fef2f2]/65 hover:bg-[#fee2e2]/65"
                      : "bg-white hover:bg-[#fefce8]"
                  }`}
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
                    {row.licenseeName || "—"}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11px] text-[#475569]">
                    {row.gstin || "—"}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-right text-[11.5px] tabular-nums text-[#171717]">
                    {row.recWt.toFixed(3)}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-right text-[11.5px] tabular-nums text-[#171717]">
                    {row.recPcs}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/40 px-2 py-1 text-right text-[11.5px] font-medium tabular-nums text-[#9d174d]">
                    {row.rejPcs}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-right text-[11.5px] tabular-nums text-[#171717]">
                    {row.grossAmt.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/35 px-2 py-1 text-right text-[11.5px] tabular-nums text-[#3730a3]">
                    {row.cgstAmt.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/35 px-2 py-1 text-right text-[11.5px] tabular-nums text-[#3730a3]">
                    {row.sgstAmt.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/35 px-2 py-1 text-right text-[11.5px] tabular-nums text-[#3730a3]">
                    {row.igstAmt.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#cdfaf8]/60 px-2 py-1 text-right text-[12px] font-medium tabular-nums text-[#047857]">
                    {row.amount.toFixed(2)}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] text-[#475569]">
                    {row.user}
                  </td>
                  <td className="border-r border-[#cbd5e1] px-2 py-1 text-center text-[11px]">
                    <span
                      className={`inline-flex rounded border px-1.5 py-0.5 font-medium ${
                        row.cancelled
                          ? "border-[#fecaca] bg-[#fef2f2] text-[#b91c1c]"
                          : "border-[#cbd5e1] bg-[#f8fafc] text-[#475569]"
                      }`}
                    >
                      {row.cancelled ? "Yes" : "No"}
                    </span>
                  </td>
                  <td
                    className={`sticky right-0 z-10 border-l border-[#cbd5e1] px-2 py-1 text-center shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.12)] print:hidden ${
                      row.cancelled
                        ? "bg-[#fef2f2] group-hover:bg-[#fee2e2]"
                        : "bg-white group-hover:bg-[#fefce8]"
                    }`}
                  >
                    <div className="flex items-center justify-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleDirectPrintBill(row)}
                        disabled={printingRowId === row.id}
                        title={`Print bill ${row.billNo || row.licenseeName} (A5)`}
                        aria-label={`Print bill ${row.billNo || row.licenseeName} (A5)`}
                        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[#bbf7d0] bg-[#ecfdf5] text-[#047857] transition-colors hover:border-[#86efac] hover:bg-[#d1fae5] disabled:cursor-wait disabled:opacity-50"
                      >
                        <PrintIcon className="h-3.5 w-3.5" />
                      </button>
                      {isSuperAdmin && (
                        <>
                          <EditActionButton
                            onClick={() => handleEditBill(row)}
                            label={`Edit bill ${row.billNo || row.licenseeName}`}
                          />
                          <DeleteActionButton
                            onClick={() => setDeleteTarget(row)}
                            label={`Delete bill ${row.billNo || row.licenseeName}`}
                          />
                        </>
                      )}
                    </div>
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
            href="/transactions/hallmarking-bill"
            className="inline-flex h-7 items-center rounded-sm border border-[#18a957]/40 bg-[#ecfdf5] px-3 text-[11.5px] font-medium text-[#047857] hover:bg-[#d1fae5]"
          >
            + New Tax Invoice
          </Link>
        </div>

        <div className="ml-auto grid grid-cols-4 gap-1.5 sm:grid-cols-8">
          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Rec Wt
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#171717]">
              {totals.recWt.toFixed(3)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Rec Pcs
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#171717]">
              {totals.recPcs}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Rej Pcs
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#9d174d]">
              {totals.rejPcs}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Gross Amt
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#171717]">
              {totals.grossAmt.toFixed(2)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Cgst Amt
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#3730a3]">
              {totals.cgstAmt.toFixed(2)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Sgst Amt
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#3730a3]">
              {totals.sgstAmt.toFixed(2)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Igst Amt
            </span>
            <div className="flex h-6.5 w-24 items-center justify-end rounded-xs border border-[#64748b] bg-white px-1.5 text-[11.5px] font-medium tabular-nums text-[#3730a3]">
              {totals.igstAmt.toFixed(2)}
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] font-medium text-[#b91c1c]">
              Total Amount
            </span>
            <div className="flex h-6.5 w-26 items-center justify-end rounded-xs border border-[#64748b] bg-[#ecfeff] px-1.5 text-[12px] font-medium tabular-nums text-[#047857]">
              {totals.totalAmount.toFixed(2)}
            </div>
          </div>
        </div>
      </div>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete Hallmarking Bill"
        description={`Are you sure you want to delete Hallmarking Bill "${
          deleteTarget?.billNo || deleteTarget?.licenseeName || ""
        }"? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
      </div>

      {/* Print-only Direct A5 Bill Container (No Modal) */}
      {activePrintBill && printSettings ? (
        <div className="hidden print:block print:bg-white">
          <style>{`
            @media print {
              @page {
                size: A5 landscape;
                margin: 6mm;
              }
            }
          `}</style>
          {printCustomerCopy && (
            <InvoiceA5Sheet
              bill={activePrintBill}
              settings={printSettings}
              copyLabel="ORIGINAL"
            />
          )}
          {printCustomerCopy && printCompanyCopy && (
            <div className="hidden print:block print:break-before-page" />
          )}
          {printCompanyCopy && (
            <InvoiceA5Sheet
              bill={activePrintBill}
              settings={printSettings}
              copyLabel="DUPLICATE"
            />
          )}
        </div>
      ) : null}
    </>
  );
}
