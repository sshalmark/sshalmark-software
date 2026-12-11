"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  Timestamp,
  updateDoc,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { getPageMetaByPath } from "@/lib/navigation";
import { SubMenuIcon } from "@/components/Icons";
import {
  ConfirmDeleteModal,
  DeleteActionButton,
  EditActionButton,
} from "@/components/ActionButtons";
import { useToast } from "@/components/ToastProvider";

const PAGE_SIZE = 24;

export interface MasterFieldConfig {
  key: string;
  label: string;
  placeholder: string;
  typeTag: string;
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

function formatCreatedAt(ms: number): string {
  if (!ms) return "Just now";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ms));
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
    getDocs(pageQuery),
    includeCount ? getCountFromServer(colRef) : Promise.resolve(null),
  ]);

  const records: MasterRecord[] = snapshot.docs.map((docSnap) => {
    const data = docSnap.data();
    const values: Record<string, string> = {};
    for (const field of fields) {
      const rawVal = data[field.key];
      values[field.key] = typeof rawVal === "string" ? rawVal : String(rawVal ?? "");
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

  const [formValues, setFormValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, ""]))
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

  // Cursor stack: index 0 is null (first page), index k is the last snapshot or Timestamp of page k-1
  const cursorsRef = useRef<
    Array<QueryDocumentSnapshot<DocumentData> | Timestamp | null>
  >([null]);
  const pageOneCacheRef = useRef<MasterRecord[]>([]);
  const firstInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    cursorsRef.current = [null];

    fetchFirestorePage(collectionName, fields, null, true)
      .then(({ records, count }) => {
        if (!active) return;
        setItems(records);
        setPageIndex(0);
        pageOneCacheRef.current = records;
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
    setFormValues(Object.fromEntries(fields.map((f) => [f.key, ""])));
    setEditingId(null);
  };

  const handleStartEdit = (record: MasterRecord) => {
    setEditingId(record.id);
    setFormValues(
      Object.fromEntries(fields.map((f) => [f.key, record.values[f.key] ?? ""]))
    );
    toast.info(`Editing ${record.values[fields[0]?.key ?? ""] || entitySingular}.`);
    firstInputRef.current?.focus();
  };

  const handleCancelEdit = () => {
    resetForm();
    toast.info("Edit cancelled.");
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const trimmedValues: Record<string, string> = {};
    for (const field of fields) {
      const value = (formValues[field.key] ?? "").trim();
      if (field.required !== false && !value) {
        toast.error(`${field.label} is required.`);
        return;
      }
      trimmedValues[field.key] = value;
    }

    setIsSaving(true);
    try {
      if (editingId) {
        await updateDoc(doc(db, collectionName, editingId), trimmedValues);

        const updateList = (list: MasterRecord[]) =>
          list.map((row) =>
            row.id === editingId ? { ...row, values: trimmedValues } : row
          );

        setItems((prev) => updateList(prev));
        pageOneCacheRef.current = updateList(pageOneCacheRef.current);
        resetForm();
        toast.success(`${entitySingular} updated successfully.`);
        firstInputRef.current?.focus();
      } else {
        const colRef = collection(db, collectionName);
        const now = Timestamp.now();
        const docRef = await addDoc(colRef, {
          ...trimmedValues,
          createdAt: now,
        });

        const newRecord: MasterRecord = {
          id: docRef.id,
          values: trimmedValues,
          createdAtMs: now.toMillis(),
        };

        // Add directly to the list without re-fetching all documents
        const updatedPageOne = [newRecord, ...pageOneCacheRef.current].slice(
          0,
          PAGE_SIZE
        );
        pageOneCacheRef.current = updatedPageOne;
        cursorsRef.current = [null];
        setPageIndex(0);
        setItems(updatedPageOne);
        setTotalCount((prev) => (prev ?? 0) + 1);

        resetForm();
        toast.success(`${entitySingular} saved successfully.`);
        firstInputRef.current?.focus();
      }
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : `Unable to save ${entitySingular.toLowerCase()}.`;
      toast.error(message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setFetchError(null);

    try {
      await deleteDoc(doc(db, collectionName, deleteTarget.id));

      const deletedId = deleteTarget.id;
      const nextTotal = Math.max(0, (totalCount ?? items.length) - 1);
      const remainingOnPage = items.filter((row) => row.id !== deletedId);

      pageOneCacheRef.current = pageOneCacheRef.current.filter(
        (row) => row.id !== deletedId
      );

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
      if (targetPage === 0) {
        pageOneCacheRef.current = records;
      }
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

  return (
    <div className="flex flex-1 flex-col bg-[#fafafa]">
      {/* Secondary Toolbar */}
      <div className="flex h-11 w-full items-center justify-between border-b border-[#e6e8eb] bg-white px-4">
        <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
          <Link
            href="/"
            className="text-[#6b7280] transition-colors hover:text-[#171717]"
          >
            Overview
          </Link>
          <span className="text-[#d4d4d8]">/</span>
          <span className="text-[#6b7280]">
            {meta?.category.label ?? "Masters"}
          </span>
          <span className="text-[#d4d4d8]">/</span>
          <span className="truncate font-medium text-[#171717]">
            {meta?.item.label ?? `${entitySingular} Master`}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b]">
            <span className="text-[#8b8d94]">Total {entityPlural}:</span>
            <span className="font-medium text-[#171717]">
              {totalCount === null ? "..." : totalCount}
            </span>
          </span>
          <span className="hidden items-center gap-1.5 rounded-md border border-[#bbf7d0] bg-[#ecfdf5] px-2.5 py-1 text-[11.5px] font-medium text-[#047857] sm:inline-flex">
            <span className="h-1.5 w-1.5 rounded-full bg-[#18a957]" />
            Latest {PAGE_SIZE} / page
          </span>
        </div>
      </div>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 sm:p-5">
        {/* Entry Form Card */}
        <section className="rounded-lg border border-[#e6e8eb] bg-white">
          <div className="flex flex-col gap-2 border-b border-[#f0f1f3] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-md border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                <SubMenuIcon
                  name={meta?.item.icon ?? "package"}
                  className="h-3.5 w-3.5"
                />
              </span>
              <div>
                <h1 className="text-[14px] font-medium text-[#171717]">
                  {meta?.item.label ?? `${entitySingular} Master`}
                </h1>
                <p className="text-[11.5px] font-normal text-[#6b7280]">
                  {editingId
                    ? `Editing selected ${entitySingular.toLowerCase()}. Click Update to apply changes.`
                    : `Add a new ${entitySingular.toLowerCase()} record below. Saved items are added directly to the list.`}
                </p>
              </div>
            </div>
          </div>

          <form
            onSubmit={handleSave}
            className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-end"
          >
            <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2 lg:max-w-2xl">
              {fields.map((field, idx) => (
                <div key={field.key} className="flex flex-col gap-1">
                  <label
                    htmlFor={`field-${field.key}`}
                    className="text-[11.5px] font-medium text-[#52525b]"
                  >
                    {field.label}
                  </label>
                  <input
                    ref={idx === 0 ? firstInputRef : undefined}
                    id={`field-${field.key}`}
                    name={field.key}
                    type="text"
                    value={formValues[field.key] ?? ""}
                    onChange={(e) => handleInputChange(field.key, e.target.value)}
                    placeholder={field.placeholder}
                    maxLength={field.maxLength}
                    disabled={isSaving}
                    className="h-8 w-full rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-normal text-[#171717] placeholder:text-[#9ca3af] transition-colors focus:border-[#18a957] focus:outline-none disabled:bg-[#fafafa]"
                  />
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex h-8 cursor-pointer items-center justify-center rounded-md bg-[#18a957] px-4 text-[12.5px] font-medium text-white transition-colors hover:bg-[#14904a] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSaving
                  ? editingId
                    ? "Updating..."
                    : "Saving..."
                  : editingId
                    ? "Update"
                    : "Save"}
              </button>
              {editingId && (
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  disabled={isSaving}
                  className="inline-flex h-8 cursor-pointer items-center justify-center rounded-md border border-[#d4d4d8] bg-white px-3 text-[12.5px] font-normal text-[#3f3f46] transition-colors hover:bg-[#f4f4f5]"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>
        </section>

        {/* Data Table Card */}
        <section className="overflow-hidden rounded-lg border border-[#e6e8eb] bg-white">
          <div className="flex items-center justify-between border-b border-[#e6e8eb] bg-white px-4 py-2.5">
            <div className="flex items-center gap-2 text-[12.5px]">
              <span className="font-medium text-[#171717]">
                {entityPlural} List
              </span>
              <span className="rounded border border-[#e4e4e7] bg-[#fafafa] px-2 py-0.5 text-[11px] font-normal text-[#52525b]">
                {totalCount === null ? "Counting..." : `${totalCount} total`}
              </span>
            </div>

            <span className="text-[11.5px] font-normal text-[#8b8d94]">
              Limit {PAGE_SIZE} per page
            </span>
          </div>

          {fetchError && (
            <div className="border-b border-red-200 bg-red-50 px-4 py-2.5 text-[12.5px] text-red-700">
              {fetchError}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[#e6e8eb] bg-[#fafafa]">
                  <th className="w-12 px-4 py-2 text-[11.5px] font-medium text-[#8b8d94]">
                    #
                  </th>
                  {fields.map((field) => (
                    <th
                      key={field.key}
                      className="border-l border-[#f0f1f3] px-3.5 py-2 text-[12px] font-medium text-[#27272a]"
                    >
                      <span className="flex items-center gap-1.5">
                        <span>{field.label}</span>
                        <span className="text-[11px] font-normal text-[#9ca3af]">
                          {field.typeTag}
                        </span>
                      </span>
                    </th>
                  ))}
                  <th className="border-l border-[#f0f1f3] px-3.5 py-2 text-[12px] font-medium text-[#27272a]">
                    <span className="flex items-center gap-1.5">
                      <span>Created</span>
                      <span className="text-[11px] font-normal text-[#9ca3af]">
                        timestamp
                      </span>
                    </span>
                  </th>
                  <th className="w-24 border-l border-[#f0f1f3] px-3.5 py-2 text-right text-[12px] font-medium text-[#27272a]">
                    Action
                  </th>
                </tr>
              </thead>

              <tbody>
                {isLoading ? (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr
                      key={`skeleton-${idx}`}
                      className="border-b border-[#f0f1f3] last:border-b-0"
                    >
                      <td className="px-4 py-2.5 text-[12px] text-[#a1a1aa]">
                        {startSerial + idx + 1}
                      </td>
                      {fields.map((field) => (
                        <td
                          key={`skeleton-${idx}-${field.key}`}
                          className="border-l border-[#f4f4f6] px-3.5 py-2.5"
                        >
                          <div className="h-3.5 w-32 rounded bg-[#f4f4f5]" />
                        </td>
                      ))}
                      <td className="border-l border-[#f4f4f6] px-3.5 py-2.5">
                        <div className="h-3.5 w-28 rounded bg-[#f4f4f5]" />
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3.5 py-2.5">
                        <div className="ml-auto h-6 w-16 rounded bg-[#f4f4f5]" />
                      </td>
                    </tr>
                  ))
                ) : items.length === 0 ? (
                  <tr>
                    <td
                      colSpan={fields.length + 3}
                      className="px-4 py-10 text-center text-[12.5px] font-normal text-[#8b8d94]"
                    >
                      No {entityPlural.toLowerCase()} saved yet. Use the form above to add the first {entitySingular.toLowerCase()}.
                    </td>
                  </tr>
                ) : (
                  items.map((record, idx) => (
                    <tr
                      key={record.id}
                      className={`border-b border-[#f0f1f3] transition-colors last:border-b-0 ${
                        editingId === record.id
                          ? "bg-[#eff6ff]/60"
                          : "hover:bg-[#fafafa]"
                      }`}
                    >
                      <td className="px-4 py-2.5 text-[12px] font-normal text-[#8b8d94]">
                        {startSerial + idx + 1}
                      </td>
                      {fields.map((field, fieldIdx) => (
                        <td
                          key={`${record.id}-${field.key}`}
                          className={`border-l border-[#f4f4f6] px-3.5 py-2.5 text-[12.5px] ${
                            fieldIdx === 0
                              ? "font-medium text-[#171717]"
                              : "font-normal text-[#3f3f46]"
                          }`}
                        >
                          {record.values[field.key] || "—"}
                        </td>
                      ))}
                      <td className="border-l border-[#f4f4f6] px-3.5 py-2.5 text-[12px] font-normal text-[#6b7280]">
                        {formatCreatedAt(record.createdAtMs)}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3.5 py-2">
                        <div className="flex items-center justify-end gap-1.5">
                          <EditActionButton
                            onClick={() => handleStartEdit(record)}
                            label={`Edit ${record.values[fields[0]?.key ?? ""] || entitySingular}`}
                          />
                          <DeleteActionButton
                            onClick={() => setDeleteTarget(record)}
                            label={`Delete ${record.values[fields[0]?.key ?? ""] || entitySingular}`}
                          />
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="flex flex-col gap-2 border-t border-[#e6e8eb] bg-[#fafafa] px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-[12px] font-normal text-[#6b7280]">
              {totalCount === null ? (
                <span>Loading count...</span>
              ) : totalItems === 0 ? (
                <span>Showing 0 of 0 {entityPlural.toLowerCase()}</span>
              ) : (
                <span>
                  Showing{" "}
                  <span className="font-medium text-[#171717]">
                    {rangeStart}–{rangeEnd}
                  </span>{" "}
                  of{" "}
                  <span className="font-medium text-[#171717]">
                    {totalItems}
                  </span>{" "}
                  {entityPlural.toLowerCase()}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <span className="mr-1 text-[12px] font-normal text-[#6b7280]">
                Page{" "}
                <span className="font-medium text-[#171717]">
                  {pageIndex + 1}
                </span>{" "}
                of{" "}
                <span className="font-medium text-[#171717]">
                  {totalPages}
                </span>
              </span>
              <button
                type="button"
                onClick={handlePrevPage}
                disabled={!hasPrevPage}
                className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] font-normal text-[#27272a] transition-colors hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Previous
              </button>
              <button
                type="button"
                onClick={handleNextPage}
                disabled={!hasNextPage}
                className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12px] font-normal text-[#27272a] transition-colors hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Next
              </button>
            </div>
          </div>
        </section>
      </main>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title={`Delete ${entitySingular}`}
        description={`Are you sure you want to delete "${
          deleteTarget?.values[fields[0]?.key ?? ""] ?? entitySingular
        }"? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
