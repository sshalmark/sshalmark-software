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
  serverAddDoc,
  serverDeleteDoc,
  serverGetCount,
  serverGetDocs,
  serverUpdateDoc,
} from "@/lib/firestoreServer";
import { focusNextFormControl } from "@/lib/keyboardNav";
import { getPageMetaByPath } from "@/lib/navigation";
import { useAuth } from "@/components/AuthProvider";
import { CloseIcon } from "@/components/Icons";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { useToast } from "@/components/ToastProvider";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

const PAGE_SIZE = 24;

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

  const [lookupOpen, setLookupOpen] = useState(false);
  const [lookupFilter, setLookupFilter] = useState("");

  const cursorsRef = useRef<
    Array<QueryDocumentSnapshot<DocumentData> | Timestamp | null>
  >([null]);
  const isSubmittingRef = useRef(false);
  const firstInputRef = useRef<HTMLInputElement>(null);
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
    setLookupOpen(false);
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
    setLookupOpen(false);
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

  const filteredModalItems = useMemo(() => {
    const term = lookupFilter.trim().toLowerCase();
    if (!term) return items;
    return items.filter((row) =>
      fields.some((f) => (row.values[f.key] ?? "").toLowerCase().includes(term))
    );
  }, [fields, items, lookupFilter]);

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
            Total: {totalCount === null ? "..." : totalCount}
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
              !editingId && !lookupOpen
                ? "border-[#7dd3fc] bg-white text-[#1e293b] shadow-2xs"
                : "border-white/30 bg-white/15 text-white hover:bg-white/25"
            }`}
          >
            Add
          </button>
          {isSuperAdmin ? (
            <>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setLookupOpen(true)}
                className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25"
              >
                Modify
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => {
                  if (editingId) {
                    const current = items.find((r) => r.id === editingId);
                    if (current) {
                      setDeleteTarget(current);
                      return;
                    }
                  }
                  setLookupOpen(true);
                }}
                className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25"
              >
                Delete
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

      {/* Centered Single-Viewport Card */}
      <div className="flex flex-1 items-center justify-center overflow-y-auto p-4 lg:overflow-hidden">
        <form
          onSubmit={handleSave}
          onKeyDown={handleFormKeyDown}
          className="w-full max-w-[440px] border border-[#71717a] bg-white shadow-xs"
        >
          <div className="space-y-4 px-6 py-7">
            {fields.map((field, idx) => (
              <div
                key={field.key}
                className="grid grid-cols-[105px_1fr] items-center gap-3"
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
                  value={formValues[field.key] ?? ""}
                  onChange={(e) => handleInputChange(field.key, e.target.value)}
                  disabled={isSaving}
                  className="h-7 w-full border border-[#71717a] bg-white px-2.5 text-[12px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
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

      {/* Modify / Delete Paginated Modal (limit 24 + count) */}
      {lookupOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`${entityPlural} Directory`}
        >
          <div className="flex max-h-[85vh] w-full max-w-[780px] flex-col border border-[#52525b] bg-white shadow-xl">
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3.5 text-white">
              <div className="flex items-center gap-2.5">
                <span className="text-[12.5px] font-medium uppercase">
                  {entityPlural} List — Modify / Delete
                </span>
                <span className="rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px]">
                  Total: {totalCount === null ? "..." : totalCount} · Latest{" "}
                  {PAGE_SIZE}/page
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLookupOpen(false)}
                aria-label={`Close ${entityPlural.toLowerCase()} list`}
                className="inline-flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded border border-white/30 bg-white/15 text-white hover:bg-white/25"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e4e4e7] bg-[#fafafa] px-3.5 py-2">
              <input
                type="text"
                value={lookupFilter}
                onChange={(e) => setLookupFilter(e.target.value)}
                placeholder={`Filter current page of ${entityPlural.toLowerCase()}...`}
                className="h-7 w-full max-w-[300px] rounded border border-[#d4d4d8] bg-white px-2.5 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7]"
              />
              <span className="text-[11px] text-[#52525b]">
                Showing {rangeStart}-{rangeEnd} of {totalItems}
              </span>
            </div>

            {fetchError ? (
              <div className="mx-3.5 mt-2 rounded border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[11.5px] text-[#b91c1c]">
                {fetchError}
              </div>
            ) : null}

            <div className="flex-1 overflow-auto bg-[#e5e7eb]">
              <table className="w-full min-w-[480px] border-collapse bg-white text-left">
                <thead className="sticky top-0 z-10 bg-[#89c9e8] text-[11px] font-medium text-[#0f172a]">
                  <tr>
                    <th className="w-12 border-r border-b border-[#64748b] px-2 py-1.5 text-center">
                      SNo
                    </th>
                    {fields.map((field) => (
                      <th
                        key={field.key}
                        className="border-r border-b border-[#64748b] px-2.5 py-1.5"
                      >
                        {field.label}
                      </th>
                    ))}
                    <th className="w-24 border-b border-[#64748b] px-2 py-1.5 text-center">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="text-[11.5px] text-[#18181b]">
                  {isLoading ? (
                    <tr>
                      <td
                        colSpan={fields.length + 2}
                        className="py-10 text-center text-[#6b7280]"
                      >
                        Loading {entityPlural.toLowerCase()}...
                      </td>
                    </tr>
                  ) : filteredModalItems.length === 0 ? (
                    <tr>
                      <td
                        colSpan={fields.length + 2}
                        className="py-10 text-center text-[#6b7280]"
                      >
                        No {entityPlural.toLowerCase()} found.
                      </td>
                    </tr>
                  ) : (
                    filteredModalItems.map((row, idx) => (
                      <tr
                        key={row.id}
                        className="border-b border-[#e4e4e7] hover:bg-[#fefce8]"
                      >
                        <td className="border-r border-[#e4e4e7] px-2 py-1 text-center text-[#52525b]">
                          {startSerial + idx + 1}
                        </td>
                        {fields.map((field, fIdx) => (
                          <td
                            key={field.key}
                            className={`border-r border-[#e4e4e7] px-2.5 py-1 ${
                              fIdx === 0 ? "font-medium" : "tabular-nums"
                            }`}
                          >
                            {row.values[field.key] || "—"}
                          </td>
                        ))}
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
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex shrink-0 items-center justify-between border-t border-[#d4d4d8] bg-[#fafafa] px-3.5 py-2 text-[11.5px]">
              <span className="text-[#52525b]">
                Page {pageIndex + 1} of {totalPages}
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
      ) : null}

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
