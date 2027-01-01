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
import { getPageMetaByPath } from "@/lib/navigation";
import { useAuth } from "@/components/AuthProvider";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { useToast } from "@/components/ToastProvider";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

const PAGE_SIZE = 24;
const FIRESTORE_BATCH_SIZE = 400;

const PRODUCT_EXCEL_HEADERS = ["Product", "HSN code"] as const;

const SAMPLE_PRODUCT_EXCEL_ROW: Record<
  (typeof PRODUCT_EXCEL_HEADERS)[number],
  string
> = {
  Product: "Gold Ring 22K",
  "HSN code": "998346",
};

function normalizeExcelHeaderKey(rawHeader: string): string {
  return rawHeader.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function stringifyExcelCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    return Number.isInteger(value) ? value.toFixed(0) : String(value);
  }
  return String(value).trim();
}

async function downloadProductsWorkbook(
  rows: Array<Record<(typeof PRODUCT_EXCEL_HEADERS)[number], string>>,
  filename: string
): Promise<void> {
  const XLSX = await import("xlsx");
  const worksheet = XLSX.utils.json_to_sheet(rows, {
    header: [...PRODUCT_EXCEL_HEADERS],
  });
  worksheet["!cols"] = [{ wch: 32 }, { wch: 16 }];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Products");
  XLSX.writeFile(workbook, filename);
}

export interface MasterFieldConfig {
  key: string;
  label: string;
  placeholder: string;
  typeTag: string;
  defaultValue?: string;
  required?: boolean;
  maxLength?: number;
}

interface MasterRecord {
  id: string;
  values: Record<string, string>;
  createdAtMs: number;
  snapshot?: QueryDocumentSnapshot<DocumentData>;
}

interface MasterCrudModuleProps {
  pagePath: string;
  collectionName: string;
  entitySingular: string;
  entityPlural: string;
  fields: MasterFieldConfig[];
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
  return Date.now();
}

async function fetchFirestorePage(
  collectionName: string,
  fields: MasterFieldConfig[],
  cursor: QueryDocumentSnapshot<DocumentData> | Timestamp | null,
  includeCount: boolean
): Promise<{ records: MasterRecord[]; count: number | null }> {
  const colRef = collection(db, collectionName);
  const pageQuery = cursor
    ? query(
        colRef,
        orderBy("createdAt", "desc"),
        startAfter(cursor),
        limit(PAGE_SIZE)
      )
    : query(colRef, orderBy("createdAt", "desc"), limit(PAGE_SIZE));

  const [snapshot, countSnap] = await Promise.all([
    serverGetDocs(pageQuery, `${collectionName}:page`),
    includeCount
      ? serverGetCount(colRef, `${collectionName}:count`)
      : Promise.resolve(null),
  ]);

  const records: MasterRecord[] = snapshot.docs.map((docSnap) => {
    const data = docSnap.data();
    const values: Record<string, string> = {};
    for (const field of fields) {
      const rawVal = data[field.key];
      values[field.key] =
        typeof rawVal === "string" ? rawVal : String(rawVal ?? "");
    }
    return {
      id: docSnap.id,
      values,
      createdAtMs: extractCreatedAtMs(data.createdAt),
      snapshot: docSnap,
    };
  });

  return {
    records,
    count: countSnap ? countSnap.data().count : null,
  };
}

export function MasterCrudModule({
  pagePath,
  collectionName,
  entitySingular,
  entityPlural,
  fields,
}: MasterCrudModuleProps) {
  const meta = getPageMetaByPath(pagePath);
  const toast = useToast();
  const { isSuperAdmin } = useAuth();

  const [formValues, setFormValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, f.defaultValue ?? ""]))
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MasterRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [items, setItems] = useState<MasterRecord[]>([]);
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
  const firstInputRef = useRef<HTMLInputElement>(null);
  const importFileInputRef = useRef<HTMLInputElement>(null);
  const pendingFocusFirstRef = useRef(false);

  useEffect(() => {
    firstInputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!isSaving && pendingFocusFirstRef.current) {
      pendingFocusFirstRef.current = false;
      firstInputRef.current?.focus();
    }
  }, [isSaving]);

  useEffect(() => {
    let active = true;
    cursorsRef.current = [null];

    fetchFirestorePage(collectionName, fields, null, true)
      .then(({ records, count }) => {
        if (!active) return;
        setItems(records);
        setPageIndex(0);
        if (count !== null) {
          setTotalCount(count);
        }
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        const message =
          err instanceof Error
            ? err.message
            : `Failed to fetch ${entityPlural.toLowerCase()} from Firestore.`;
        setFetchError(message);
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [collectionName, entityPlural, fields]);

  const handleInputChange = (key: string, value: string) => {
    setFormValues((prev) => ({ ...prev, [key]: value }));
  };

  const resetForm = () => {
    setFormValues(
      Object.fromEntries(fields.map((f) => [f.key, f.defaultValue ?? ""]))
    );
    setEditingId(null);
  };

  const handleAddMode = () => {
    resetForm();
    firstInputRef.current?.focus();
  };

  const handleStartEdit = (record: MasterRecord) => {
    if (!isSuperAdmin) {
      toast.error(`Only Super Admin can edit ${entityPlural.toLowerCase()}.`);
      return;
    }
    setEditingId(record.id);
    setFormValues(
      Object.fromEntries(
        fields.map((f) => [f.key, record.values[f.key] ?? f.defaultValue ?? ""])
      )
    );
    toast.info(
      `Editing ${record.values[fields[0]?.key ?? ""] || entitySingular}.`
    );
    window.setTimeout(() => firstInputRef.current?.focus(), 0);
  };

  const handleCancelEdit = () => {
    resetForm();
    toast.info(editingId ? "Edit cancelled." : "Form cleared.");
    firstInputRef.current?.focus();
  };

  const handleFormKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Enter") return;
    const target = event.target as HTMLElement | null;
    if (!target || target.tagName === "BUTTON") return;
    const lastKey = fields[fields.length - 1]?.key;
    if (lastKey && target.id === `field-${lastKey}`) return; // Final field submits form
    event.preventDefault();
    focusNextFormControl(target);
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingRef.current) return;

    if (editingId && !isSuperAdmin) {
      toast.error(`Only Super Admin can edit ${entityPlural.toLowerCase()}.`);
      return;
    }
    const trimmedValues: Record<string, string> = {};
    for (const field of fields) {
      const value = (formValues[field.key] ?? "").trim();
      if (field.required !== false && !value) {
        toast.error(`${field.label} is required.`);
        return;
      }
      trimmedValues[field.key] = value;
    }

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      if (editingId) {
        await serverUpdateDoc(
          doc(db, collectionName, editingId),
          trimmedValues,
          `${collectionName}:update`
        );

        setItems((prev) =>
          prev.map((row) =>
            row.id === editingId ? { ...row, values: trimmedValues } : row
          )
        );
        resetForm();
        toast.success(`${entitySingular} updated successfully.`);
        pendingFocusFirstRef.current = true;
      } else {
        const colRef = collection(db, collectionName);
        const now = Timestamp.now();
        const docRef = await serverAddDoc(
          colRef,
          {
            ...trimmedValues,
            createdAt: now,
          },
          `${collectionName}:create`
        );

        const newRecord: MasterRecord = {
          id: docRef.id,
          values: trimmedValues,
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
        toast.success(`${entitySingular} saved successfully.`);
        pendingFocusFirstRef.current = true;
      }
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : `Unable to save ${entitySingular.toLowerCase()}.`;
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
      const { records } = await fetchFirestorePage(
        collectionName,
        fields,
        cursor,
        false
      );
      setItems(records);
      setPageIndex(targetPage);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : `Failed to fetch ${entityPlural.toLowerCase()} from Firestore.`;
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
        doc(db, collectionName, deleteTarget.id),
        `${collectionName}:delete`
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

      toast.success(`${entitySingular} deleted.`);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : `Unable to delete ${entitySingular.toLowerCase()}.`;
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
      await downloadProductsWorkbook(
        [SAMPLE_PRODUCT_EXCEL_ROW],
        "products-sample.xlsx"
      );
      toast.success("Downloaded sample Excel file with 1 dummy product record.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to generate sample Excel."
      );
    }
  };

  const handleExportExcel = async () => {
    if (!isSuperAdmin) {
      toast.error(`Only Super Admin can export ${entityPlural.toLowerCase()}.`);
      return;
    }
    if (isExportingExcel || isImportingExcel) return;

    setIsExportingExcel(true);
    try {
      const snap = await serverGetDocs(
        query(collection(db, collectionName), orderBy("productName", "asc")),
        `${collectionName}:exportExcel`
      );

      const exportRows = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          Product: String(d.productName ?? "").trim(),
          "HSN code": String(d.hsnCode ?? "998346").trim() || "998346",
        };
      });

      const today = new Date();
      const stamp = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(
        2,
        "0"
      )}-${String(today.getDate()).padStart(2, "0")}`;
      await downloadProductsWorkbook(exportRows, `products-${stamp}.xlsx`);

      toast.success(`Exported ${exportRows.length} products to Excel.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to export products to Excel."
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
      toast.error(`Only Super Admin can import ${entityPlural.toLowerCase()}.`);
      return;
    }
    if (isImportingExcel || isExportingExcel) return;

    setIsImportingExcel(true);
    try {
      const [buffer, XLSX, existingSnap] = await Promise.all([
        file.arrayBuffer(),
        import("xlsx"),
        serverGetDocs(
          collection(db, collectionName),
          `${collectionName}:importExisting`
        ),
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
        toast.info("The Excel sheet has no product rows to import.");
        return;
      }

      const existingByName = new Map<string, string>();
      for (const docSnap of existingSnap.docs) {
        const existingName = String(docSnap.data().productName ?? "")
          .trim()
          .toLowerCase();
        if (existingName && !existingByName.has(existingName)) {
          existingByName.set(existingName, docSnap.id);
        }
      }

      const readRowField = (
        normalizedRow: Map<string, unknown>,
        aliases: string[]
      ): string => {
        for (const alias of aliases) {
          if (normalizedRow.has(alias)) {
            const val = stringifyExcelCell(normalizedRow.get(alias));
            if (val) return val;
          }
        }
        return "";
      };

      type CreateOp = {
        kind: "create";
        payload: { productName: string; hsnCode: string; createdAt: Timestamp };
      };
      type UpdateOp = {
        kind: "update";
        id: string;
        payload: { productName: string; hsnCode: string };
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

        const productName = readRowField(normalizedRow, [
          "product",
          "productname",
          "name",
          "item",
          "itemname",
        ]);
        if (!productName) {
          skippedCount += 1;
          continue;
        }

        const hsnCode =
          readRowField(normalizedRow, ["hsncode", "hsn", "hsnno"]) || "998346";

        const nameKey = productName.toLowerCase();
        const existingId = existingByName.get(nameKey);

        if (existingId) {
          const queuedOp = queuedUpdateById.get(existingId);
          if (queuedOp) {
            queuedOp.payload = { productName, hsnCode };
          } else {
            updatedCount += 1;
            const op: UpdateOp = {
              kind: "update",
              id: existingId,
              payload: { productName, hsnCode },
            };
            queuedUpdateById.set(existingId, op);
            ops.push(op);
          }
        } else {
          const pendingCreate = pendingCreateByName.get(nameKey);
          if (pendingCreate) {
            pendingCreate.payload.productName = productName;
            pendingCreate.payload.hsnCode = hsnCode;
          } else {
            createdCount += 1;
            const op: CreateOp = {
              kind: "create",
              payload: {
                productName,
                hsnCode,
                createdAt: Timestamp.fromMillis(baseMs + offsetMs++),
              },
            };
            pendingCreateByName.set(nameKey, op);
            ops.push(op);
          }
        }
      }

      if (ops.length === 0) {
        toast.info("No valid product rows (with Product) found in Excel file.");
        return;
      }

      const colRef = collection(db, collectionName);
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
      const fresh = await fetchFirestorePage(collectionName, fields, null, true);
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

  const filteredItems = useMemo(() => {
    const term = listFilter.trim().toLowerCase();
    if (!term) return items;
    return items.filter((row) =>
      fields.some((f) => (row.values[f.key] ?? "").toLowerCase().includes(term))
    );
  }, [fields, items, listFilter]);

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

  const titleBarLabel = (meta?.item.label || `${entitySingular} Master`).toUpperCase();

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden">
      {/* Top Copper Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            {titleBarLabel}
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            Total {entityPlural}: {totalCount === null ? "..." : totalCount}
          </span>
          {editingId ? (
            <span className="rounded border border-[#fef08a]/60 bg-[#fef08a]/20 px-2 py-0.5 text-[10.5px] font-medium text-[#fef9c3]">
              Editing {entitySingular}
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

      {/* Single-Viewport Two-Column Workspace: Left Form + Right Paginated List */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3.5 lg:overflow-hidden">
        <div className="mx-auto flex h-full w-full max-w-6xl flex-col gap-4 lg:grid lg:grid-cols-[400px_minmax(0,1fr)]">
          {/* Left: Add / Edit Form */}
          <div className="flex shrink-0 flex-col justify-start">
            <form
              onSubmit={handleSave}
              onKeyDown={handleFormKeyDown}
              className="w-full border border-[#71717a] bg-white shadow-xs"
            >
              <div className="border-b border-[#d4d4d8] bg-[#fafafa] px-4 py-2 text-[12px] font-medium text-[#18181b]">
                {editingId ? `Modify ${entitySingular}` : `Add New ${entitySingular}`}
              </div>

              <div className="space-y-4 px-5 py-6">
                {fields.map((field, idx) => (
                  <div
                    key={field.key}
                    className="grid grid-cols-[100px_1fr] items-center gap-3"
                  >
                    <label
                      htmlFor={`field-${field.key}`}
                      className="text-[12px] font-normal text-[#18181b]"
                    >
                      {field.label}
                    </label>
                    <input
                      ref={idx === 0 ? firstInputRef : undefined}
                      id={`field-${field.key}`}
                      type="text"
                      maxLength={field.maxLength ?? 120}
                      placeholder={field.placeholder}
                      value={formValues[field.key] ?? ""}
                      onChange={(e) => handleInputChange(field.key, e.target.value)}
                      disabled={isSaving}
                      className="h-7.5 w-full border border-[#71717a] bg-white px-2.5 text-[12px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
                    />
                  </div>
                ))}
              </div>

              {/* Sky-Blue Footer Bar */}
              <div className="flex items-center justify-end gap-2 border-t border-[#71717a] bg-[#8fd3f4] px-4 py-2.5">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex h-8 min-w-[96px] cursor-pointer items-center justify-center border border-[#71717a] bg-[#e4e4e7] px-4 text-[12px] font-medium text-[#18181b] shadow-2xs transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSaving ? "Saving..." : editingId ? "Update" : "Save"}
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
            </form>
          </div>

          {/* Right: Live Paginated Directory (limit 24 + Firestore Count) */}
          <div className="flex min-h-[340px] min-w-0 flex-1 flex-col border border-[#71717a] bg-white shadow-xs lg:min-h-0">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#d4d4d8] bg-[#fafafa] px-3.5 py-2">
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-medium text-[#18181b]">
                  {entityPlural} List
                </span>
                <span className="rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 py-0.5 text-[10.5px] font-medium text-[#047857]">
                  Total: {totalCount === null ? "..." : totalCount}
                </span>
                <span className="rounded border border-[#e4e4e7] bg-white px-2 py-0.5 text-[10.5px] text-[#52525b]">
                  {PAGE_SIZE}/page
                </span>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={listFilter}
                  onChange={(e) => setListFilter(e.target.value)}
                  placeholder={`Filter current page of ${entityPlural.toLowerCase()}...`}
                  className="h-7 w-48 rounded border border-[#d4d4d8] bg-white px-2.5 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7] sm:w-56"
                />
                <span className="hidden text-[11px] text-[#52525b] sm:inline">
                  {rangeStart}-{rangeEnd} of {totalItems}
                </span>
              </div>
            </div>

            {fetchError ? (
              <div className="mx-3.5 mt-2 rounded border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[11.5px] text-[#b91c1c]">
                {fetchError}
              </div>
            ) : null}

            <div className="min-h-0 flex-1 overflow-auto bg-[#e5e7eb]">
              <table className="w-full min-w-[420px] border-collapse bg-white text-left">
                <thead className="sticky top-0 z-10 bg-[#89c9e8] text-[11.5px] font-medium text-[#0f172a]">
                  <tr>
                    <th className="w-12 border-r border-b border-[#64748b] px-2 py-1.5 text-center">
                      SNo
                    </th>
                    {fields.map((field, fIdx) => (
                      <th
                        key={field.key}
                        className={`border-b border-[#64748b] px-2.5 py-1.5 ${
                          isSuperAdmin || fIdx < fields.length - 1
                            ? "border-r"
                            : ""
                        }`}
                      >
                        {field.label}
                      </th>
                    ))}
                    {isSuperAdmin && (
                      <th className="w-24 border-b border-[#64748b] px-2 py-1.5 text-center">
                        Action
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="text-[12px] text-[#18181b]">
                  {isLoading ? (
                    <tr>
                      <td
                        colSpan={isSuperAdmin ? fields.length + 2 : fields.length + 1}
                        className="py-10 text-center text-[#6b7280]"
                      >
                        Loading {entityPlural.toLowerCase()}...
                      </td>
                    </tr>
                  ) : filteredItems.length === 0 ? (
                    <tr>
                      <td
                        colSpan={isSuperAdmin ? fields.length + 2 : fields.length + 1}
                        className="py-10 text-center text-[#6b7280]"
                      >
                        No {entityPlural.toLowerCase()} found.
                      </td>
                    </tr>
                  ) : (
                    filteredItems.map((row, idx) => (
                      <tr
                        key={row.id}
                        className={`border-b border-[#e4e4e7] transition-colors ${
                          editingId === row.id
                            ? "bg-[#e0f2fe]"
                            : "bg-white hover:bg-[#fefce8]"
                        }`}
                      >
                        <td className="border-r border-[#e4e4e7] px-2 py-1.5 text-center text-[11.5px] text-[#52525b]">
                          {startSerial + idx + 1}
                        </td>
                        {fields.map((field, fIdx) => (
                          <td
                            key={field.key}
                            className={`border-[#e4e4e7] px-2.5 py-1.5 ${
                              isSuperAdmin || fIdx < fields.length - 1
                                ? "border-r"
                                : ""
                            } ${fIdx === 0 ? "font-medium" : "tabular-nums"}`}
                          >
                            {row.values[field.key] || "—"}
                          </td>
                        ))}
                        {isSuperAdmin && (
                          <td className="px-2 py-1">
                            <div className="flex items-center justify-center gap-1.5">
                              <EditActionButton
                                label={`Edit ${row.values[fields[0]?.key ?? ""] || entitySingular}`}
                                onClick={() => handleStartEdit(row)}
                              />
                              <DeleteActionButton
                                label={`Delete ${row.values[fields[0]?.key ?? ""] || entitySingular}`}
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

            <div className="flex shrink-0 items-center justify-between border-t border-[#d4d4d8] bg-[#fafafa] px-3.5 py-2 text-[11.5px]">
              <span className="text-[#52525b]">
                Page {pageIndex + 1} of {totalPages} · {totalItems} total
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePrevPage}
                  disabled={!hasPrevPage}
                  className="inline-flex h-7 cursor-pointer items-center rounded border border-[#d4d4d8] bg-white px-3 text-[#18181b] hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Previous
                </button>
                <button
                  type="button"
                  onClick={handleNextPage}
                  disabled={!hasNextPage}
                  className="inline-flex h-7 cursor-pointer items-center rounded border border-[#d4d4d8] bg-white px-3 text-[#18181b] hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title={`Delete ${entitySingular}`}
        description={`Are you sure you want to delete "${deleteTarget?.values[fields[0]?.key ?? ""] ?? ""}"? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => {
          if (!isDeleting) setDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
