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
  orderBy,
  query,
  Timestamp,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  FIRESTORE_BATCH_SIZE,
  downloadExcelWorkbook,
  normalizeExcelDateCell,
  normalizeExcelHeaderKey,
  parseExcelNumber,
  parseTrailingNumber,
  readExcelCell,
  stringifyExcelCell,
} from "@/lib/excelUtils";
import {
  createWriteBatch,
  serverDeleteDoc,
  serverGetDocs,
  serverUpdateDoc,
} from "@/lib/firestoreServer";
import { focusNextFormControl } from "@/lib/keyboardNav";
import { useAuth } from "@/components/AuthProvider";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { CloseIcon, PrintIcon } from "@/components/Icons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { NumberInput } from "@/components/NumberInput";
import { useToast } from "@/components/ToastProvider";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

interface JournalRegisterRow {
  id: string;
  entryNo: string;
  entryDate: string;
  groupName: string;
  ledgerName: string;
  ppJama: number;
  ppKarchu: number;
  cashJama: number;
  cashKharchu: number;
  description: string;
  paidType: "Cash" | "PhonePe";
  createdAtMs: number;
}

const DEFAULT_GROUPS = [
  "All Ledgers",
  "Expenses",
  "Customer",
  "Dealer",
  "Retailer",
  "Job Work",
];

const DEFAULT_EXPENSE_LEDGERS = [
  "Office Expenses",
  "Staff Salary",
  "Shop Rent",
  "Electricity Bill",
  "Lab Chemicals & Consumables",
  "Laser Machine Maintenance",
  "Tea & Refreshments",
  "Courier & Postage",
  "Printing & Stationery",
  "Travel & Conveyance",
  "Misc Expenses",
];

const EXPENSE_EXCEL_HEADERS = [
  "Exp ID",
  "Date",
  "Ledger Name",
  "PP Jama",
  "PP Karchu",
  "Cash Jama",
  "Cash Karchu",
  "Description",
  "Paid Type",
] as const;

const EXPENSE_EXCEL_COL_WIDTHS = [
  { wch: 10 }, // Exp ID
  { wch: 14 }, // Date
  { wch: 26 }, // Ledger Name
  { wch: 13 }, // PP Jama
  { wch: 13 }, // PP Karchu
  { wch: 13 }, // Cash Jama
  { wch: 13 }, // Cash Karchu
  { wch: 28 }, // Description
  { wch: 13 }, // Paid Type
];

const SAMPLE_EXPENSE_EXCEL_ROW: Record<
  (typeof EXPENSE_EXCEL_HEADERS)[number],
  string | number
> = {
  "Exp ID": "1",
  Date: "01-Apr-2026",
  "Ledger Name": "LJ CREDIT",
  "PP Jama": 180,
  "PP Karchu": 0,
  "Cash Jama": "",
  "Cash Karchu": "",
  Description: "",
  "Paid Type": "PHONEPE",
};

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

function mapDocToJournalRow(
  docSnap: QueryDocumentSnapshot<DocumentData>,
  customerGroupMap: Map<string, string>
): JournalRegisterRow {
  const d = docSnap.data();
  const modeRaw = String(d.paymentMode ?? "Cash").trim().toLowerCase();
  const isPhonePe = modeRaw === "phonepe" || modeRaw === "upi";
  const paidType: "Cash" | "PhonePe" = isPhonePe ? "PhonePe" : "Cash";

  const debitRaw = roundTwo(
    typeof d.debitAmount === "number"
      ? d.debitAmount
      : Number(d.debitAmount ?? (d.entryType === "credit" ? 0 : d.amount ?? 0))
  );
  const creditRaw = roundTwo(
    typeof d.creditAmount === "number"
      ? d.creditAmount
      : Number(d.creditAmount ?? (d.entryType === "credit" ? d.amount ?? 0 : 0))
  );

  const ledgerName = String(
    d.ledgerName ?? d.expenseName ?? d.particulars ?? ""
  ).trim();
  const resolvedGroup =
    customerGroupMap.get(ledgerName.toLowerCase()) || "Expenses";

  return {
    id: docSnap.id,
    entryNo: String(d.voucherNo ?? d.entryNo ?? "").trim(),
    entryDate: String(d.expenseDate ?? d.entryDate ?? "").trim(),
    groupName: resolvedGroup,
    ledgerName,
    ppJama: isPhonePe ? creditRaw : 0,
    ppKarchu: isPhonePe ? debitRaw : 0,
    cashJama: isPhonePe ? 0 : creditRaw,
    cashKharchu: isPhonePe ? 0 : debitRaw,
    description: String(d.narration ?? d.description ?? "").trim(),
    paidType,
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

async function fetchExpensesInRange(
  fromDate: string,
  toDate: string,
  customerGroupMap: Map<string, string>
): Promise<JournalRegisterRow[]> {
  const colRef = collection(db, "expenses");
  const q =
    fromDate && toDate
      ? query(
          colRef,
          where("expenseDate", ">=", fromDate),
          where("expenseDate", "<=", toDate),
          orderBy("expenseDate", "desc")
        )
      : fromDate
        ? query(
            colRef,
            where("expenseDate", ">=", fromDate),
            orderBy("expenseDate", "desc")
          )
        : toDate
          ? query(
              colRef,
              where("expenseDate", "<=", toDate),
              orderBy("expenseDate", "desc")
            )
          : query(colRef, orderBy("expenseDate", "desc"));

  const snap = await serverGetDocs(q, "expenses:register");
  return snap.docs
    .map((docSnap) => mapDocToJournalRow(docSnap, customerGroupMap))
    .sort((a, b) => {
      if (a.entryDate !== b.entryDate) {
        return b.entryDate.localeCompare(a.entryDate);
      }
      return b.createdAtMs - a.createdAtMs;
    });
}

export function ExpensesRegisterModule() {
  const toast = useToast();
  const { isSuperAdmin } = useAuth();

  // Filter selections
  const [groupName, setGroupName] = useState("All Ledgers");
  const [ledgerFilter, setLedgerFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [estimatePrintMode, setEstimatePrintMode] = useState(false);

  // Reference & data
  const [customerGroupMap, setCustomerGroupMap] = useState<Map<string, string>>(
    () => new Map()
  );
  const [allLedgerNames, setAllLedgerNames] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<JournalRegisterRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetchingRange, setIsFetchingRange] = useState(false);

  // Super Admin Edit / Delete state
  const [editingRow, setEditingRow] = useState<JournalRegisterRow | null>(null);
  const [editVoucherNo, setEditVoucherNo] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editLedgerName, setEditLedgerName] = useState("");
  const [editPaidType, setEditPaidType] = useState<"Cash" | "PhonePe">("Cash");
  const [editDebitAmount, setEditDebitAmount] = useState("");
  const [editCreditAmount, setEditCreditAmount] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [isUpdating, setIsUpdating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<JournalRegisterRow | null>(
    null
  );
  const [isDeleting, setIsDeleting] = useState(false);
  const isSubmittingEditRef = useRef(false);

  // Excel import / date-range export state
  const importFileInputRef = useRef<HTMLInputElement>(null);
  const [isImportingExcel, setIsImportingExcel] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportFromDate, setExportFromDate] = useState("");
  const [exportToDate, setExportToDate] = useState("");
  const [isExportingExcel, setIsExportingExcel] = useState(false);

  // Initial load: customers + today's expenses
  useEffect(() => {
    const today = getTodayIso();
    let active = true;

    serverGetDocs(
      query(collection(db, "customers"), orderBy("name", "asc")),
      "customers:expensesReg"
    )
      .then(async (custSnap) => {
        if (!active) return;

        const grpMap = new Map<string, string>();
        const custNames: string[] = [];
        for (const d of custSnap.docs) {
          const data = d.data();
          const cName = String(data.name ?? "").trim();
          const cat = String(data.category ?? "Customer").trim() || "Customer";
          if (cName) {
            grpMap.set(cName.toLowerCase(), cat);
            custNames.push(cName);
          }
        }

        const rows = await fetchExpensesInRange(today, today, grpMap);
        if (!active) return;

        setFromDate(today);
        setToDate(today);
        setCustomerGroupMap(grpMap);
        setAllLedgerNames(custNames);
        setRawRows(rows);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setFromDate(today);
        setToDate(today);
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Journal Entry Register."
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
      const rows = await fetchExpensesInRange(
        nextFrom,
        nextTo,
        customerGroupMap
      );
      setRawRows(rows);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to fetch journal entries for selected dates."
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

  const handleResetFilters = () => {
    const today = getTodayIso();
    setGroupName("All Ledgers");
    setLedgerFilter("");
    setFromDate(today);
    setToDate(today);
    setEstimatePrintMode(false);
    void loadRange(today, today);
    toast.info("Filters reset to today.");
  };

  const handlePrint = (compactMode: boolean) => {
    setEstimatePrintMode(compactMode);
    setTimeout(() => {
      window.print();
    }, 30);
  };

  const handleDownloadSampleExcel = async () => {
    try {
      await downloadExcelWorkbook({
        rows: [SAMPLE_EXPENSE_EXCEL_ROW],
        headers: EXPENSE_EXCEL_HEADERS,
        colWidths: EXPENSE_EXCEL_COL_WIDTHS,
        sheetName: "Expenses",
        filename: "expenses-register-sample.xlsx",
      });
      toast.success(
        "Downloaded sample Excel file with 1 dummy expense record."
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to generate sample Excel."
      );
    }
  };

  const handleOpenExportModal = () => {
    const today = getTodayIso();
    setExportFromDate(fromDate || today);
    setExportToDate(toDate || today);
    setExportModalOpen(true);
  };

  const handleConfirmExportExcel = async () => {
    if (!exportFromDate || !exportToDate) {
      toast.error("Please select both From Date and To Date.");
      return;
    }
    if (exportFromDate > exportToDate) {
      toast.error("From Date cannot be later than To Date.");
      return;
    }
    if (isExportingExcel || isImportingExcel) return;

    setIsExportingExcel(true);
    try {
      const rows = await fetchExpensesInRange(
        exportFromDate,
        exportToDate,
        customerGroupMap
      );

      const targetLedger = ledgerFilter.trim().toLowerCase();
      const filtered = rows.filter((row) => {
        if (
          groupName &&
          groupName !== "All Ledgers" &&
          row.groupName.toLowerCase() !== groupName.toLowerCase()
        ) {
          return false;
        }
        if (targetLedger && row.ledgerName.toLowerCase() !== targetLedger) {
          return false;
        }
        return true;
      });

      if (filtered.length === 0) {
        toast.info(
          `No journal entries found between ${formatDateReadable(
            exportFromDate
          )} and ${formatDateReadable(exportToDate)}.`
        );
        return;
      }

      const exportRows = filtered.map((r) => ({
        "Exp ID": r.entryNo,
        Date: formatDateReadable(r.entryDate),
        "Ledger Name": r.ledgerName,
        "PP Jama": r.paidType === "PhonePe" ? roundTwo(r.ppJama) : "",
        "PP Karchu": r.paidType === "PhonePe" ? roundTwo(r.ppKarchu) : "",
        "Cash Jama": r.paidType === "Cash" ? roundTwo(r.cashJama) : "",
        "Cash Karchu": r.paidType === "Cash" ? roundTwo(r.cashKharchu) : "",
        Description: r.description,
        "Paid Type": r.paidType === "PhonePe" ? "PHONEPE" : "CASH",
      }));

      await downloadExcelWorkbook({
        rows: exportRows,
        headers: EXPENSE_EXCEL_HEADERS,
        colWidths: EXPENSE_EXCEL_COL_WIDTHS,
        sheetName: "Expenses",
        filename: `expenses-register-${exportFromDate}-to-${exportToDate}.xlsx`,
      });

      setExportModalOpen(false);
      toast.success(
        `Exported ${exportRows.length} journal entries (${exportFromDate} to ${exportToDate}).`
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to export journal entries to Excel."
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
    if (isImportingExcel || isExportingExcel) return;

    setIsImportingExcel(true);
    try {
      const [buffer, XLSX, existingExpSnap] = await Promise.all([
        file.arrayBuffer(),
        import("xlsx"),
        serverGetDocs(
          collection(db, "expenses"),
          "expenses:excelImportExisting"
        ),
      ]);

      const workbook = XLSX.read(buffer, { type: "array", cellDates: true });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        toast.error("Selected Excel file does not contain any sheets.");
        return;
      }

      const importedRawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
        workbook.Sheets[firstSheetName],
        { defval: "", raw: true }
      );

      if (importedRawRows.length === 0) {
        toast.info("The Excel sheet has no expense rows to import.");
        return;
      }

      const existingByKey = new Map<string, string>();
      let maxSeq = 0;
      for (const d of existingExpSnap.docs) {
        const data = d.data();
        const vNo = String(data.voucherNo ?? data.entryNo ?? "").trim();
        const vDate = String(data.expenseDate ?? data.entryDate ?? "").trim();
        const vSeq =
          typeof data.voucherSequence === "number" &&
          Number.isFinite(data.voucherSequence)
            ? data.voucherSequence
            : parseTrailingNumber(vNo);
        if (vSeq > maxSeq) maxSeq = vSeq;
        if (vNo) {
          existingByKey.set(`${vNo.toLowerCase()}::${vDate}`, d.id);
        }
      }

      type ImportOp =
        | { kind: "create"; payload: Record<string, unknown> }
        | { kind: "update"; id: string; payload: Record<string, unknown> };

      const ops: ImportOp[] = [];
      const pendingCreateByKey = new Map<
        string,
        { payload: Record<string, unknown> }
      >();
      const queuedUpdateById = new Map<
        string,
        { payload: Record<string, unknown> }
      >();

      let skippedCount = 0;
      let createdCount = 0;
      let updatedCount = 0;

      const baseMs = Date.now();
      let offsetMs = 0;
      const fallbackDate = getTodayIso();

      for (const rawRow of importedRawRows) {
        const normalizedRow = new Map<string, unknown>();
        for (const [colKey, colVal] of Object.entries(rawRow)) {
          const normKey = normalizeExcelHeaderKey(colKey);
          if (normKey) normalizedRow.set(normKey, colVal);
        }

        const expIdRaw = stringifyExcelCell(
          readExcelCell(normalizedRow, [
            "expid",
            "entryno",
            "voucherno",
            "id",
            "sno",
          ])
        );
        const ledgerName = stringifyExcelCell(
          readExcelCell(normalizedRow, [
            "ledgername",
            "expensename",
            "particulars",
            "ledger",
            "name",
          ])
        );

        const ppJama = roundTwo(
          Math.max(
            0,
            parseExcelNumber(
              readExcelCell(normalizedRow, ["ppjama", "upijama", "phonepejama"])
            )
          )
        );
        const ppKarchu = roundTwo(
          Math.max(
            0,
            parseExcelNumber(
              readExcelCell(normalizedRow, [
                "ppkarchu",
                "ppkharchu",
                "upikarchu",
                "upikharchu",
                "phonepekarchu",
              ])
            )
          )
        );
        const cashJama = roundTwo(
          Math.max(
            0,
            parseExcelNumber(readExcelCell(normalizedRow, ["cashjama"]))
          )
        );
        const cashKarchu = roundTwo(
          Math.max(
            0,
            parseExcelNumber(
              readExcelCell(normalizedRow, ["cashkarchu", "cashkharchu"])
            )
          )
        );

        if (
          !ledgerName &&
          ppJama === 0 &&
          ppKarchu === 0 &&
          cashJama === 0 &&
          cashKarchu === 0
        ) {
          skippedCount += 1;
          continue;
        }

        const expenseDate =
          normalizeExcelDateCell(
            readExcelCell(normalizedRow, ["date", "expensedate", "entrydate"])
          ) || fallbackDate;

        const paidTypeRaw = stringifyExcelCell(
          readExcelCell(normalizedRow, ["paidtype", "paymentmode", "mode"])
        ).toLowerCase();

        const isPhonePeMode = paidTypeRaw
          ? paidTypeRaw.includes("phonepe") ||
            paidTypeRaw.includes("upi") ||
            paidTypeRaw === "pp" ||
            paidTypeRaw.includes("gpay")
          : ppJama > 0 || ppKarchu > 0;

        const paymentMode: "Cash" | "PhonePe" = isPhonePeMode
          ? "PhonePe"
          : "Cash";

        const creditAmount = isPhonePeMode
          ? ppJama > 0
            ? ppJama
            : cashJama
          : cashJama > 0
            ? cashJama
            : ppJama;
        const debitAmount = isPhonePeMode
          ? ppKarchu > 0
            ? ppKarchu
            : cashKarchu
          : cashKarchu > 0
            ? cashKarchu
            : ppKarchu;

        const description = stringifyExcelCell(
          readExcelCell(normalizedRow, ["description", "narration", "remarks"])
        );

        const parsedSeq = parseTrailingNumber(expIdRaw);
        const nextSeq = parsedSeq > 0 ? parsedSeq : maxSeq + 1;
        if (nextSeq > maxSeq) maxSeq = nextSeq;
        const voucherNo = expIdRaw || String(nextSeq);
        const effectiveLedger = ledgerName || "Misc Expenses";
        const amountVal = debitAmount > 0 ? debitAmount : creditAmount;
        const entryType = debitAmount >= creditAmount && debitAmount > 0 ? "debit" : "credit";

        const basePayload: Record<string, unknown> = {
          voucherSequence: nextSeq,
          voucherNo,
          entryNo: voucherNo,
          expenseDate,
          entryDate: expenseDate,
          ledgerName: effectiveLedger,
          expenseName: effectiveLedger,
          particulars: effectiveLedger,
          paymentMode,
          debitAmount,
          creditAmount,
          amount: amountVal,
          entryType,
          narration: description,
          description,
          updatedAt: Timestamp.now(),
        };

        const dedupeKey = `${voucherNo.toLowerCase()}::${expenseDate}`;
        const existingId = expIdRaw ? existingByKey.get(dedupeKey) : undefined;

        if (existingId) {
          const queued = queuedUpdateById.get(existingId);
          if (queued) {
            queued.payload = { ...queued.payload, ...basePayload };
          } else {
            updatedCount += 1;
            const op: ImportOp = {
              kind: "update",
              id: existingId,
              payload: basePayload,
            };
            queuedUpdateById.set(existingId, op);
            ops.push(op);
          }
        } else {
          const pendingCreate = expIdRaw
            ? pendingCreateByKey.get(dedupeKey)
            : undefined;
          if (pendingCreate) {
            pendingCreate.payload = { ...pendingCreate.payload, ...basePayload };
          } else {
            createdCount += 1;
            const op: ImportOp = {
              kind: "create",
              payload: {
                ...basePayload,
                createdAt: Timestamp.fromMillis(baseMs + offsetMs++),
              },
            };
            if (expIdRaw) {
              pendingCreateByKey.set(dedupeKey, op);
            }
            ops.push(op);
          }
        }
      }

      if (ops.length === 0) {
        toast.info("No valid expense rows found in the selected Excel file.");
        return;
      }

      const colRef = collection(db, "expenses");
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

      await loadRange(fromDate, toDate);

      const skipNote = skippedCount > 0 ? ` (${skippedCount} skipped)` : "";
      toast.success(
        `Excel import complete: ${createdCount} added, ${updatedCount} updated${skipNote}.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to import Expenses from Excel."
      );
    } finally {
      setIsImportingExcel(false);
    }
  };

  useEffect(() => {
    if (!editingRow || isUpdating) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setEditingRow(null);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [editingRow, isUpdating]);

  const handleOpenEdit = (row: JournalRegisterRow) => {
    if (!isSuperAdmin) {
      toast.error("Only Super Admin can edit Expenses Register entries.");
      return;
    }
    const debitVal = row.paidType === "PhonePe" ? row.ppKarchu : row.cashKharchu;
    const creditVal = row.paidType === "PhonePe" ? row.ppJama : row.cashJama;

    setEditingRow(row);
    setEditVoucherNo(row.entryNo);
    setEditDate(row.entryDate);
    setEditLedgerName(row.ledgerName);
    setEditPaidType(row.paidType);
    setEditDebitAmount(debitVal > 0 ? String(debitVal) : "");
    setEditCreditAmount(creditVal > 0 ? String(creditVal) : "");
    setEditDescription(row.description);
  };

  const handleEditFormKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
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
    if (target.tagName === "TEXTAREA" && event.shiftKey) return;
    event.preventDefault();
    focusNextFormControl(target);
  };

  const handleSaveEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingEditRef.current || !editingRow) return;
    if (!isSuperAdmin) {
      toast.error("Only Super Admin can update Expenses Register entries.");
      return;
    }
    if (!editVoucherNo.trim()) {
      toast.error("Entry No. is required.");
      return;
    }
    if (!editDate) {
      toast.error("Please select a Date.");
      return;
    }
    if (!editLedgerName.trim()) {
      toast.error("Please select a Ledger Name.");
      return;
    }

    const debitNum = roundTwo(Number(editDebitAmount || 0));
    const creditNum = roundTwo(Number(editCreditAmount || 0));

    if (
      Number.isNaN(debitNum) ||
      Number.isNaN(creditNum) ||
      debitNum < 0 ||
      creditNum < 0 ||
      (debitNum <= 0 && creditNum <= 0)
    ) {
      toast.error(
        "Please enter an amount in Debit (Kharchu) or Credit (Jama)."
      );
      return;
    }
    if (debitNum > 0 && creditNum > 0) {
      toast.error(
        "Enter either Debit (Kharchu) or Credit (Jama) per voucher, not both."
      );
      return;
    }

    const cleanLedger = editLedgerName.trim();
    const cleanVoucherNo = editVoucherNo.trim();
    const cleanDesc = editDescription.trim();
    const amountVal = debitNum > 0 ? debitNum : creditNum;
    const entryType = debitNum > 0 ? "debit" : "credit";
    const isPhonePe = editPaidType === "PhonePe";

    const updatePayload = {
      voucherNo: cleanVoucherNo,
      entryNo: cleanVoucherNo,
      expenseDate: editDate,
      entryDate: editDate,
      ledgerName: cleanLedger,
      expenseName: cleanLedger,
      particulars: cleanLedger,
      paymentMode: editPaidType,
      debitAmount: debitNum,
      creditAmount: creditNum,
      amount: amountVal,
      entryType,
      narration: cleanDesc,
      description: cleanDesc,
    };

    isSubmittingEditRef.current = true;
    setIsUpdating(true);
    try {
      await serverUpdateDoc(
        doc(db, "expenses", editingRow.id),
        updatePayload,
        "expenses:updateRegister"
      );

      const resolvedGroup =
        customerGroupMap.get(cleanLedger.toLowerCase()) || "Expenses";
      const updatedRow: JournalRegisterRow = {
        ...editingRow,
        entryNo: cleanVoucherNo,
        entryDate: editDate,
        groupName: resolvedGroup,
        ledgerName: cleanLedger,
        ppJama: isPhonePe ? creditNum : 0,
        ppKarchu: isPhonePe ? debitNum : 0,
        cashJama: isPhonePe ? 0 : creditNum,
        cashKharchu: isPhonePe ? 0 : debitNum,
        description: cleanDesc,
        paidType: editPaidType,
      };

      const inSelectedRange =
        (!fromDate || updatedRow.entryDate >= fromDate) &&
        (!toDate || updatedRow.entryDate <= toDate);

      setRawRows((prev) => {
        const nextList = inSelectedRange
          ? prev.map((r) => (r.id === updatedRow.id ? updatedRow : r))
          : prev.filter((r) => r.id !== updatedRow.id);
        return [...nextList].sort((a, b) => {
          if (a.entryDate !== b.entryDate) {
            return b.entryDate.localeCompare(a.entryDate);
          }
          return b.createdAtMs - a.createdAtMs;
        });
      });

      setEditingRow(null);
      toast.success(`Voucher #${updatedRow.entryNo} updated.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to update journal entry."
      );
    } finally {
      isSubmittingEditRef.current = false;
      setIsUpdating(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !isSuperAdmin) {
      setDeleteTarget(null);
      return;
    }

    setIsDeleting(true);
    try {
      await serverDeleteDoc(
        doc(db, "expenses", deleteTarget.id),
        "expenses:deleteRegister"
      );
      const deletedId = deleteTarget.id;
      const label = deleteTarget.entryNo || deleteTarget.ledgerName;
      setRawRows((prev) => prev.filter((r) => r.id !== deletedId));
      if (editingRow?.id === deletedId) {
        setEditingRow(null);
      }
      setDeleteTarget(null);
      toast.success(`Voucher #${label} deleted.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to delete journal entry."
      );
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const editLedgerOptions = useMemo<SelectOption[]>(() => {
    const merged = new Set<string>(DEFAULT_EXPENSE_LEDGERS);
    for (const name of allLedgerNames) {
      if (name) merged.add(name);
    }
    for (const r of rawRows) {
      if (r.ledgerName) merged.add(r.ledgerName);
    }
    if (editLedgerName.trim()) {
      merged.add(editLedgerName.trim());
    }
    return Array.from(merged)
      .sort((a, b) => a.localeCompare(b))
      .map((n) => ({ value: n, label: n }));
  }, [allLedgerNames, editLedgerName, rawRows]);

  const groupOptions = useMemo<SelectOption[]>(() => {
    const set = new Set<string>(DEFAULT_GROUPS);
    for (const grp of customerGroupMap.values()) {
      if (grp) set.add(grp);
    }
    for (const r of rawRows) {
      if (r.groupName) set.add(r.groupName);
    }
    return Array.from(set).map((g) => ({ value: g, label: g }));
  }, [customerGroupMap, rawRows]);

  const ledgerOptions = useMemo<SelectOption[]>(() => {
    const unique = new Map<string, string>();
    for (const r of rawRows) {
      if (
        groupName &&
        groupName !== "All Ledgers" &&
        r.groupName.toLowerCase() !== groupName.toLowerCase()
      ) {
        continue;
      }
      if (r.ledgerName && !unique.has(r.ledgerName.toLowerCase())) {
        unique.set(r.ledgerName.toLowerCase(), r.ledgerName);
      }
    }
    for (const name of allLedgerNames) {
      const grp = customerGroupMap.get(name.toLowerCase()) ?? "Customer";
      if (
        groupName &&
        groupName !== "All Ledgers" &&
        grp.toLowerCase() !== groupName.toLowerCase()
      ) {
        continue;
      }
      if (name && !unique.has(name.toLowerCase())) {
        unique.set(name.toLowerCase(), name);
      }
    }
    return Array.from(unique.values())
      .sort((a, b) => a.localeCompare(b))
      .map((n) => ({ value: n, label: n }));
  }, [allLedgerNames, customerGroupMap, groupName, rawRows]);

  const displayedRows = useMemo(() => {
    const targetLedger = ledgerFilter.trim().toLowerCase();
    return rawRows.filter((row) => {
      if (
        groupName &&
        groupName !== "All Ledgers" &&
        row.groupName.toLowerCase() !== groupName.toLowerCase()
      ) {
        return false;
      }
      if (targetLedger && row.ledgerName.toLowerCase() !== targetLedger) {
        return false;
      }
      return true;
    });
  }, [groupName, ledgerFilter, rawRows]);

  const totals = useMemo(() => {
    let ppJama = 0;
    let ppKarchu = 0;
    let cashJama = 0;
    let cashKharchu = 0;

    for (const r of displayedRows) {
      ppJama += r.ppJama;
      ppKarchu += r.ppKarchu;
      cashJama += r.cashJama;
      cashKharchu += r.cashKharchu;
    }

    return {
      ppJama: roundTwo(ppJama),
      ppKarchu: roundTwo(ppKarchu),
      cashJama: roundTwo(cashJama),
      cashKharchu: roundTwo(cashKharchu),
    };
  }, [displayedRows]);

  const loadingState = isLoading || isFetchingRange;

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden print:h-auto print:overflow-visible print:bg-white">
      {/* Top ERP Window Title Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white print:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            JOURNAL ENTRY REGISTER
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            Vouchers: {displayedRows.length}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <input
            ref={importFileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(e) => void handleImportExcelFile(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => void handleDownloadSampleExcel()}
            disabled={isImportingExcel || isExportingExcel}
            className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#fde68a]/80 bg-[#fffbeb] px-2.5 text-[11px] font-medium text-[#b45309] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            Sample Excel
          </button>
          <button
            type="button"
            onClick={() => importFileInputRef.current?.click()}
            disabled={isImportingExcel || isExportingExcel}
            className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#bbf7d0]/70 bg-[#ecfdf5] px-2.5 text-[11px] font-medium text-[#047857] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isImportingExcel ? "Importing..." : "Import Excel"}
          </button>
          <button
            type="button"
            onClick={handleOpenExportModal}
            disabled={isExportingExcel || isImportingExcel}
            className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/40 bg-white/95 px-2.5 text-[11px] font-medium text-[#1e3a8a] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isExportingExcel ? "Exporting..." : "Export Excel"}
          </button>
          <button
            type="button"
            onClick={() => void loadRange(fromDate, toDate)}
            disabled={loadingState}
            className="inline-flex h-6.5 cursor-pointer items-center rounded border border-[#f5d0a9] bg-white px-3 text-[11.5px] font-medium text-[#1e293b] shadow-2xs transition-colors hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isFetchingRange ? "Loading..." : "Show"}
          </button>
          <button
            type="button"
            onClick={() => handlePrint(false)}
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
            SS Halmark —{" "}
            {estimatePrintMode
              ? "Journal Entry Estimate Summary"
              : "Journal Entry Register"}
          </h1>
          <span className="text-[11.5px] text-[#52525b]">
            {formatDateReadable(fromDate)} to {formatDateReadable(toDate)}
          </span>
        </div>
        <div className="mt-1 text-[11px] text-[#52525b]">
          Group: {groupName} · Ledger: {ledgerFilter || "All"}
        </div>
      </div>

      {/* Single-Row Filter Strip */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-[#cbd5e1] bg-[#f4f4f6] px-4 py-1.5 text-[12px] print:hidden">
        <div className="flex items-center gap-2">
          <label
            htmlFor="jer-group"
            className="shrink-0 font-medium text-[#171717]"
          >
            Group Name
          </label>
          <div className="w-40">
            <SearchableSelect
              id="jer-group"
              ariaLabel="Group Name"
              value={groupName}
              onChange={(val) => {
                setGroupName(val || "All Ledgers");
                setLedgerFilter("");
              }}
              options={groupOptions}
              placeholder="All Ledgers"
              searchPlaceholder="Search group..."
              compact
              advanceOnEnterSelect={false}
            />
          </div>
        </div>

        <div className="flex min-w-[220px] flex-1 items-center gap-2 sm:max-w-xs">
          <label
            htmlFor="jer-ledger"
            className="shrink-0 font-medium text-[#171717]"
          >
            Ledger Name
          </label>
          <div className="min-w-0 flex-1">
            <SearchableSelect
              id="jer-ledger"
              ariaLabel="Ledger Name"
              value={ledgerFilter}
              onChange={setLedgerFilter}
              options={ledgerOptions}
              placeholder="All Ledgers"
              searchPlaceholder="Search ledger name..."
              emptyMessage="No matching ledgers"
              allowClear
              compact
              advanceOnEnterSelect={false}
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <label
            htmlFor="jer-from"
            className="shrink-0 font-medium text-[#171717]"
          >
            From :
          </label>
          <div className="w-36">
            <CustomDatePicker
              id="jer-from"
              ariaLabel="From Date"
              value={fromDate}
              onChange={handleFromDateChange}
              placeholder="From date"
              compact
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <label
            htmlFor="jer-to"
            className="shrink-0 font-medium text-[#171717]"
          >
            To :
          </label>
          <div className="w-36">
            <CustomDatePicker
              id="jer-to"
              ariaLabel="To Date"
              value={toDate}
              onChange={handleToDateChange}
              placeholder="To date"
              compact
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => handlePrint(true)}
          className="ml-auto inline-flex h-7 cursor-pointer items-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-3.5 text-[11.5px] font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0]"
        >
          Est Print
        </button>
      </div>

      {/* Main ERP Gray Grid Container */}
      <div className="mx-2 mt-1.5 flex min-h-0 flex-1 flex-col overflow-hidden border border-[#64748b] bg-[#9ca3af] print:mx-0 print:mt-2 print:overflow-visible print:border-[#d4d4d8] print:bg-white">
        <div className="min-h-0 flex-1 overflow-auto print:overflow-visible">
          <table className="w-full min-w-[980px] border-collapse bg-white text-left">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-[#64748b] bg-[#8ed3f4] text-[#0f172a]">
                <th className="w-12 border-r border-[#94a3b8] px-2 py-1.5 text-[11.5px] font-medium">
                  Sno
                </th>
                <th className="w-22 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                  Entry No
                </th>
                <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                  Date
                </th>
                <th className="min-w-[200px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium">
                  Ledger Name
                </th>
                <th className="w-26 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                  PP Jama
                </th>
                <th className="w-26 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                  PP Karchu
                </th>
                <th className="w-26 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                  Cash Jama
                </th>
                <th className="w-28 border-r border-[#94a3b8] px-2.5 py-1.5 text-right text-[11.5px] font-medium">
                  Cash Kharchu
                </th>
                <th
                  className={`min-w-[180px] border-r border-[#94a3b8] px-2.5 py-1.5 text-[11.5px] font-medium ${
                    estimatePrintMode ? "print:hidden" : ""
                  }`}
                >
                  Description
                </th>
                <th
                  className={`w-24 px-2.5 py-1.5 text-[11.5px] font-medium ${
                    isSuperAdmin ? "border-r border-[#94a3b8]" : ""
                  }`}
                >
                  Paid Type
                </th>
                {isSuperAdmin && (
                  <th className="w-20 px-2.5 py-1.5 text-right text-[11.5px] font-medium print:hidden">
                    Action
                  </th>
                )}
              </tr>
            </thead>

            <tbody>
              {loadingState ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr
                    key={`jer-skel-${idx}`}
                    className="border-b border-[#cbd5e1] bg-white"
                  >
                    <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-1.5 text-[11.5px] text-[#334155]">
                      {idx + 1}
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                      <div className="h-3.5 w-12 rounded bg-[#e2e8f0]" />
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                      <div className="h-3.5 w-20 rounded bg-[#e2e8f0]" />
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5">
                      <div className="h-3.5 w-32 rounded bg-[#e2e8f0]" />
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/60 px-2.5 py-1.5" />
                    <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/60 px-2.5 py-1.5" />
                    <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/60 px-2.5 py-1.5" />
                    <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/60 px-2.5 py-1.5" />
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5" />
                    <td
                      className={`px-2.5 py-1.5 ${
                        isSuperAdmin ? "border-r border-[#cbd5e1]" : ""
                      }`}
                    />
                    {isSuperAdmin && (
                      <td className="px-2.5 py-1.5 print:hidden" />
                    )}
                  </tr>
                ))
              ) : displayedRows.length === 0 ? (
                <tr className="border-b border-[#64748b] bg-white">
                  <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/40 px-2 py-2" />
                  <td
                    colSpan={3}
                    className="border-r border-[#cbd5e1] px-3 py-2 text-[12px] text-[#64748b]"
                  >
                    No journal entries found for the selected criteria.
                  </td>
                  <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/60 px-2.5 py-2" />
                  <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/60 px-2.5 py-2" />
                  <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/60 px-2.5 py-2" />
                  <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/60 px-2.5 py-2" />
                  <td
                    className={`border-r border-[#cbd5e1] px-2.5 py-2 ${
                      estimatePrintMode ? "print:hidden" : ""
                    }`}
                  />
                  <td
                    className={`px-2.5 py-2 ${
                      isSuperAdmin ? "border-r border-[#cbd5e1]" : ""
                    }`}
                  />
                  {isSuperAdmin && <td className="px-2.5 py-2 print:hidden" />}
                </tr>
              ) : (
                displayedRows.map((row, idx) => (
                  <tr
                    key={row.id}
                    className="border-b border-[#cbd5e1] bg-white transition-colors hover:bg-[#fefce8]"
                  >
                    <td className="border-r border-[#cbd5e1] bg-[#8ed3f4]/30 px-2 py-1.5 text-[11.5px] text-[#334155]">
                      {idx + 1}
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] font-medium text-[#171717]">
                      {row.entryNo || "—"}
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[11.5px] text-[#334155]">
                      {formatDateReadable(row.entryDate)}
                    </td>
                    <td className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-[12px] font-medium text-[#171717]">
                      {row.ledgerName || "—"}
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/70 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#1e1b4b]">
                      {row.ppJama > 0 ? row.ppJama.toFixed(2) : ""}
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#c7c7f5]/70 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#1e1b4b]">
                      {row.ppKarchu > 0 ? row.ppKarchu.toFixed(2) : ""}
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/70 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#881337]">
                      {row.cashJama > 0 ? row.cashJama.toFixed(2) : ""}
                    </td>
                    <td className="border-r border-[#cbd5e1] bg-[#f5c7cb]/70 px-2.5 py-1.5 text-right text-[12px] font-medium tabular-nums text-[#881337]">
                      {row.cashKharchu > 0 ? row.cashKharchu.toFixed(2) : ""}
                    </td>
                    <td
                      className={`border-r border-[#cbd5e1] px-2.5 py-1.5 text-[11.5px] text-[#475569] ${
                        estimatePrintMode ? "print:hidden" : ""
                      }`}
                    >
                      {row.description || "—"}
                    </td>
                    <td
                      className={`px-2.5 py-1.5 text-[11.5px] font-medium text-[#1e3a8a] ${
                        isSuperAdmin ? "border-r border-[#cbd5e1]" : ""
                      }`}
                    >
                      {row.paidType}
                    </td>
                    {isSuperAdmin && (
                      <td className="px-2 py-1 print:hidden">
                        <div className="flex items-center justify-end gap-1">
                          <EditActionButton
                            onClick={() => handleOpenEdit(row)}
                            label={`Edit voucher ${row.entryNo || row.ledgerName}`}
                          />
                          <DeleteActionButton
                            onClick={() => setDeleteTarget(row)}
                            label={`Delete voucher ${row.entryNo || row.ledgerName}`}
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
      </div>

      {/* Bottom Footer: Cancel + TOTAL */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 bg-[#f4f4f6] px-6 py-2 print:border-t print:border-[#d4d4d8] print:bg-white">
        <div className="flex items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={handleResetFilters}
            className="inline-flex h-7 min-w-[90px] cursor-pointer items-center justify-center rounded-sm border border-[#94a3b8] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] hover:from-white hover:to-[#e2e8f0]"
          >
            Cancel
          </button>
          <Link
            href="/transactions/expenses"
            className="inline-flex h-7 items-center rounded-sm border border-[#18a957]/40 bg-[#ecfdf5] px-3 text-[11.5px] font-medium text-[#047857] hover:bg-[#d1fae5]"
          >
            + New Voucher
          </Link>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[12px] font-medium uppercase tracking-[0.03em] text-[#b91c1c]">
            &#10132; TOTAL :
          </span>
          <div
            title="PP Jama Total"
            className="flex h-7 w-26 items-center justify-end rounded-xs border border-[#64748b] bg-[#c7c7f5] px-2 text-[12px] font-medium tabular-nums text-[#1e1b4b]"
          >
            {displayedRows.length > 0 || totals.ppJama > 0
              ? totals.ppJama.toFixed(2)
              : ""}
          </div>
          <div
            title="PP Karchu Total"
            className="flex h-7 w-26 items-center justify-end rounded-xs border border-[#64748b] bg-[#c7c7f5] px-2 text-[12px] font-medium tabular-nums text-[#1e1b4b]"
          >
            {displayedRows.length > 0 || totals.ppKarchu > 0
              ? totals.ppKarchu.toFixed(2)
              : ""}
          </div>
          <div
            title="Cash Jama Total"
            className="flex h-7 w-26 items-center justify-end rounded-xs border border-[#64748b] bg-[#f5c7cb] px-2 text-[12px] font-medium tabular-nums text-[#881337]"
          >
            {displayedRows.length > 0 || totals.cashJama > 0
              ? totals.cashJama.toFixed(2)
              : ""}
          </div>
          <div
            title="Cash Kharchu Total"
            className="flex h-7 w-26 items-center justify-end rounded-xs border border-[#64748b] bg-[#f5c7cb] px-2 text-[12px] font-medium tabular-nums text-[#881337]"
          >
            {displayedRows.length > 0 || totals.cashKharchu > 0
              ? totals.cashKharchu.toFixed(2)
              : ""}
          </div>
        </div>
      </div>

      {/* Super Admin Edit Voucher Modal */}
      {isSuperAdmin && editingRow && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Edit Voucher ${editingRow.entryNo}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4 py-6 backdrop-blur-[1px] print:hidden"
          onClick={isUpdating ? undefined : () => setEditingRow(null)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded border border-[#64748b] bg-white shadow-[0_20px_50px_-12px_rgba(0,0,0,0.22)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex h-9 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
              <span className="text-[12.5px] font-medium tracking-[0.03em] uppercase">
                Edit Journal Entry — #{editingRow.entryNo || "Voucher"}
              </span>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                disabled={isUpdating}
                aria-label="Close edit modal"
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-white/30 bg-white/15 text-white hover:bg-white/25 disabled:opacity-50"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            <form
              onSubmit={handleSaveEdit}
              onKeyDown={handleEditFormKeyDown}
              className="space-y-3 p-4 text-[12px]"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="jer-edit-no"
                    className="font-medium text-[#1e3a8a]"
                  >
                    Entry No. <span className="text-[#dc2626]">*</span>
                  </label>
                  <input
                    id="jer-edit-no"
                    type="text"
                    value={editVoucherNo}
                    onChange={(e) => setEditVoucherNo(e.target.value)}
                    disabled={isUpdating}
                    className="h-7.5 rounded-sm border border-[#94a3b8] bg-white px-2.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="jer-edit-date"
                    className="font-medium text-[#1e3a8a]"
                  >
                    Date <span className="text-[#dc2626]">*</span>
                  </label>
                  <CustomDatePicker
                    id="jer-edit-date"
                    ariaLabel="Voucher Date"
                    value={editDate}
                    onChange={setEditDate}
                    placeholder="Select date"
                    compact
                    disabled={isUpdating}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="jer-edit-ledger"
                  className="font-medium text-[#1e3a8a]"
                >
                  Ledger Name <span className="text-[#dc2626]">*</span>
                </label>
                <SearchableSelect
                  id="jer-edit-ledger"
                  ariaLabel="Ledger Name"
                  value={editLedgerName}
                  onChange={setEditLedgerName}
                  options={editLedgerOptions}
                  placeholder="Select Ledger Name"
                  searchPlaceholder="Search ledger..."
                  emptyMessage="No matching ledger"
                  compact
                  disabled={isUpdating}
                />
              </div>

              <div className="flex flex-col gap-1">
                <span className="font-medium text-[#1e3a8a]">Paid Type</span>
                <div className="flex items-center gap-6 rounded-sm border border-[#e7c7c7] bg-[#fceeee] px-3 py-1.5 font-medium text-[#991b1b]">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="radio"
                      name="jerEditPaidType"
                      value="Cash"
                      checked={editPaidType === "Cash"}
                      onChange={() => setEditPaidType("Cash")}
                      disabled={isUpdating}
                      className="h-3.5 w-3.5 accent-[#991b1b]"
                    />
                    <span>Cash</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="radio"
                      name="jerEditPaidType"
                      value="PhonePe"
                      checked={editPaidType === "PhonePe"}
                      onChange={() => setEditPaidType("PhonePe")}
                      disabled={isUpdating}
                      className="h-3.5 w-3.5 accent-[#991b1b]"
                    />
                    <span>PhonePe / UPI</span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="jer-edit-debit"
                    className="font-medium text-[#881337]"
                  >
                    {editPaidType === "PhonePe"
                      ? "PP Karchu (Debit)"
                      : "Cash Kharchu (Debit)"}
                  </label>
                  <NumberInput
                    id="jer-edit-debit"
                    maxDecimals={2}
                    value={editDebitAmount}
                    onValueChange={(val) => {
                      setEditDebitAmount(val);
                      if (val && Number(val) > 0) setEditCreditAmount("");
                    }}
                    placeholder="0.00"
                    disabled={isUpdating}
                    className="h-7.5 rounded-sm border border-[#94a3b8] bg-[#f5c7cb]/35 px-2.5 text-right text-[12px] font-medium text-[#171717] focus:border-[#18a957] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="jer-edit-credit"
                    className="font-medium text-[#1e1b4b]"
                  >
                    {editPaidType === "PhonePe"
                      ? "PP Jama (Credit)"
                      : "Cash Jama (Credit)"}
                  </label>
                  <NumberInput
                    id="jer-edit-credit"
                    maxDecimals={2}
                    value={editCreditAmount}
                    onValueChange={(val) => {
                      setEditCreditAmount(val);
                      if (val && Number(val) > 0) setEditDebitAmount("");
                    }}
                    placeholder="0.00"
                    disabled={isUpdating}
                    className="h-7.5 rounded-sm border border-[#94a3b8] bg-[#c7c7f5]/35 px-2.5 text-right text-[12px] font-medium text-[#171717] focus:border-[#18a957] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="jer-edit-desc"
                  className="font-medium text-[#1e3a8a]"
                >
                  Description
                </label>
                <input
                  id="jer-edit-desc"
                  type="text"
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  placeholder="Remarks / description"
                  disabled={isUpdating}
                  className="h-7.5 rounded-sm border border-[#94a3b8] bg-white px-2.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                />
              </div>

              <div className="-mx-4 -mb-4 flex items-center justify-end gap-2 border-t border-[#94a3b8] bg-[#c7c9ce]/75 px-4 py-2">
                <button
                  type="submit"
                  disabled={isUpdating}
                  className="inline-flex h-7.5 cursor-pointer items-center justify-center rounded border border-[#14904a] bg-[#18a957] px-4 text-[12px] font-medium text-white shadow-2xs hover:bg-[#14904a] disabled:opacity-60"
                >
                  {isUpdating ? "Updating..." : "Update Voucher"}
                </button>
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => setEditingRow(null)}
                  className="inline-flex h-7.5 cursor-pointer items-center justify-center rounded border border-[#64748b] bg-[#e9eaed] px-3.5 text-[12px] font-normal text-[#171717] hover:bg-white disabled:opacity-60"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Export Excel Date Range Modal */}
      {exportModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 print:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Export Expenses Register to Excel"
          onClick={() => {
            if (!isExportingExcel) setExportModalOpen(false);
          }}
        >
          <div
            className="w-full max-w-sm overflow-visible rounded border border-[#52525b] bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex h-9 items-center justify-between rounded-t border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3.5 text-white">
              <span className="text-[12.5px] font-medium uppercase">
                Export Expenses (Excel)
              </span>
              <button
                type="button"
                disabled={isExportingExcel}
                onClick={() => setExportModalOpen(false)}
                aria-label="Close export modal"
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-white/30 bg-white/15 text-white hover:bg-white/25"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-3 p-4 text-[12px]">
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="jer-export-from"
                    className="font-medium text-[#1e3a8a]"
                  >
                    From Date
                  </label>
                  <CustomDatePicker
                    id="jer-export-from"
                    ariaLabel="Export From Date"
                    value={exportFromDate}
                    onChange={setExportFromDate}
                    compact
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="jer-export-to"
                    className="font-medium text-[#1e3a8a]"
                  >
                    To Date
                  </label>
                  <CustomDatePicker
                    id="jer-export-to"
                    ariaLabel="Export To Date"
                    value={exportToDate}
                    onChange={setExportToDate}
                    compact
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 rounded-b border-t border-[#d4d4d8] bg-[#f4f4f6] px-4 py-2.5">
              <button
                type="button"
                disabled={isExportingExcel}
                onClick={() => setExportModalOpen(false)}
                className="inline-flex h-7.5 cursor-pointer items-center rounded border border-[#94a3b8] bg-white px-3 text-[11.5px] font-medium text-[#171717] hover:bg-[#f8fafc] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isExportingExcel}
                onClick={() => void handleConfirmExportExcel()}
                className="inline-flex h-7.5 cursor-pointer items-center rounded border border-[#14904a] bg-[#18a957] px-3.5 text-[11.5px] font-medium text-white hover:bg-[#14904a] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isExportingExcel ? "Exporting..." : "Download Excel"}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete Journal Entry"
        description={`Are you sure you want to delete voucher "#${
          deleteTarget?.entryNo || deleteTarget?.ledgerName || ""
        }"? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
