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
import { SubMenuIcon } from "@/components/Icons";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { useToast } from "@/components/ToastProvider";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

const PAGE_SIZE = 24;

interface StateOption {
  stateName: string;
  stateCode: string;
}

interface CityRecord {
  id: string;
  cityName: string;
  stateName: string;
  stateCode: string;
  createdAtMs: number;
  snapshot?: QueryDocumentSnapshot<DocumentData>;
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

async function fetchCitiesPage(
  cursor: QueryDocumentSnapshot<DocumentData> | Timestamp | null,
  includeCount: boolean
): Promise<{ records: CityRecord[]; count: number | null }> {
  const colRef = collection(db, "cities");
  const pageQuery = cursor
    ? query(
        colRef,
        orderBy("createdAt", "desc"),
        startAfter(cursor),
        limit(PAGE_SIZE)
      )
    : query(colRef, orderBy("createdAt", "desc"), limit(PAGE_SIZE));

  const [snapshot, countSnap] = await Promise.all([
    serverGetDocs(pageQuery, "cities:page"),
    includeCount ? serverGetCount(colRef, "cities:count") : Promise.resolve(null),
  ]);

  const records: CityRecord[] = snapshot.docs.map((docSnap) => {
    const data = docSnap.data();
    return {
      id: docSnap.id,
      cityName: String(data.cityName ?? "").trim(),
      stateName: String(data.stateName ?? "").trim(),
      stateCode: String(data.stateCode ?? "").trim(),
      createdAtMs: extractCreatedAtMs(data.createdAt),
      snapshot: docSnap,
    };
  });

  return {
    records,
    count: countSnap ? countSnap.data().count : null,
  };
}

export function CityMasterModule() {
  const toast = useToast();

  const [stateName, setStateName] = useState("");
  const [cityName, setCityName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CityRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [states, setStates] = useState<StateOption[]>([]);
  const [items, setItems] = useState<CityRecord[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const cursorsRef = useRef<
    Array<QueryDocumentSnapshot<DocumentData> | Timestamp | null>
  >([null]);
  const isSubmittingRef = useRef(false);
  const firstFieldRef = useRef<HTMLButtonElement>(null);
  const cityInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    cursorsRef.current = [null];

    Promise.all([
      fetchCitiesPage(null, true),
      serverGetDocs(
        query(collection(db, "states"), orderBy("stateName", "asc")),
        "states:cityDropdown"
      ),
    ])
      .then(([citiesRes, statesSnap]) => {
        if (!active) return;
        setItems(citiesRes.records);
        setPageIndex(0);
        if (citiesRes.count !== null) {
          setTotalCount(citiesRes.count);
        }

        const uniqueStates = new Map<string, StateOption>();
        for (const docSnap of statesSnap.docs) {
          const d = docSnap.data();
          const name = String(d.stateName ?? "").trim();
          const code = String(d.stateCode ?? "").trim();
          if (name && !uniqueStates.has(name.toLowerCase())) {
            uniqueStates.set(name.toLowerCase(), {
              stateName: name,
              stateCode: code,
            });
          }
        }
        setStates(Array.from(uniqueStates.values()));
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setFetchError(
          err instanceof Error
            ? err.message
            : "Failed to fetch cities from Firestore."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const stateOptions = useMemo<SelectOption[]>(
    () =>
      states.map((s) => ({
        value: s.stateName,
        label: s.stateCode ? `${s.stateName} (${s.stateCode})` : s.stateName,
      })),
    [states]
  );

  const resetForm = () => {
    setStateName("");
    setCityName("");
    setEditingId(null);
  };

  const handleStartEdit = (record: CityRecord) => {
    setEditingId(record.id);
    setStateName(record.stateName);
    setCityName(record.cityName);
    toast.info(`Editing ${record.cityName || "City"}.`);
    firstFieldRef.current?.focus();
  };

  const handleCancelEdit = () => {
    resetForm();
    toast.info("Edit cancelled.");
    firstFieldRef.current?.focus();
  };

  const handleFormKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Enter") return;
    const target = event.target as HTMLElement | null;
    if (
      !target ||
      target.closest('[data-popover-panel="true"]') ||
      target.hasAttribute("data-enter-control") ||
      target.tagName === "BUTTON"
    ) {
      return;
    }
    if (target.id === "field-cityName") return;
    event.preventDefault();
    focusNextFormControl(target);
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingRef.current) return;

    const cleanState = stateName.trim();
    const cleanCity = cityName.trim();

    if (!cleanState) {
      toast.error("Please select a State.");
      firstFieldRef.current?.focus();
      return;
    }
    if (!cleanCity) {
      toast.error("City Name is required.");
      cityInputRef.current?.focus();
      return;
    }

    const matchedState = states.find(
      (s) => s.stateName.toLowerCase() === cleanState.toLowerCase()
    );
    const resolvedStateCode = matchedState?.stateCode ?? "";

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      if (editingId) {
        await serverUpdateDoc(
          doc(db, "cities", editingId),
          {
            cityName: cleanCity,
            stateName: cleanState,
            stateCode: resolvedStateCode,
          },
          "cities:update"
        );
        setItems((prev) =>
          prev.map((row) =>
            row.id === editingId
              ? {
                  ...row,
                  cityName: cleanCity,
                  stateName: cleanState,
                  stateCode: resolvedStateCode,
                }
              : row
          )
        );
        resetForm();
        toast.success("City updated successfully.");
        firstFieldRef.current?.focus();
      } else {
        const now = Timestamp.now();
        const docRef = await serverAddDoc(
          collection(db, "cities"),
          {
            cityName: cleanCity,
            stateName: cleanState,
            stateCode: resolvedStateCode,
            createdAt: now,
          },
          "cities:create"
        );

        const newRecord: CityRecord = {
          id: docRef.id,
          cityName: cleanCity,
          stateName: cleanState,
          stateCode: resolvedStateCode,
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
        toast.success("City saved successfully.");
        firstFieldRef.current?.focus();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to save city.");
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
      const { records } = await fetchCitiesPage(cursor, false);
      setItems(records);
      setPageIndex(targetPage);
    } catch (err) {
      setFetchError(
        err instanceof Error
          ? err.message
          : "Failed to fetch cities from Firestore."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setFetchError(null);

    try {
      await serverDeleteDoc(
        doc(db, "cities", deleteTarget.id),
        "cities:delete"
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

      toast.success("City deleted.");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unable to delete city.";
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
          <span className="text-[#6b7280]">Masters</span>
          <span className="text-[#d4d4d8]">/</span>
          <span className="truncate font-medium text-[#171717]">
            City Master
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Link
            href="/masters/state-master"
            className="hidden rounded-md border border-[#e4e4e7] bg-white px-2.5 py-1 text-[11.5px] font-normal text-[#3f3f46] transition-colors hover:border-[#d4d4d8] hover:text-[#171717] sm:inline-flex"
          >
            State Master (Bulk Import)
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b]">
            <span className="text-[#8b8d94]">Total Cities:</span>
            <span className="font-medium text-[#171717]">
              {totalCount === null ? "..." : totalCount}
            </span>
          </span>
        </div>
      </div>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 sm:p-5">
        {/* Form Card */}
        <section className="rounded-lg border border-[#e6e8eb] bg-white">
          <div className="flex items-center justify-between border-b border-[#f0f1f3] px-4 py-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-md border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                <SubMenuIcon name="mapPin" className="h-3.5 w-3.5" />
              </span>
              <div>
                <h1 className="text-[14px] font-medium text-[#171717]">
                  {editingId ? "Edit City" : "Add City"}
                </h1>
                <p className="text-[12px] font-normal text-[#6b7280]">
                  Assign each city to a state from State Master.
                </p>
              </div>
            </div>
          </div>

          <form
            onSubmit={handleSave}
            onKeyDown={handleFormKeyDown}
            className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end"
          >
            <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="field-cityState"
                  className="text-[11.5px] font-medium text-[#52525b]"
                >
                  State
                </label>
                <SearchableSelect
                  id="field-cityState"
                  ariaLabel="State"
                  triggerRef={firstFieldRef}
                  value={stateName}
                  onChange={setStateName}
                  options={stateOptions}
                  placeholder="Select State"
                  searchPlaceholder="Search state..."
                  emptyMessage="No states found — add or bulk import in State Master"
                  allowClear
                  disabled={isSaving}
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="field-cityName"
                  className="text-[11.5px] font-medium text-[#52525b]"
                >
                  City Name
                </label>
                <input
                  ref={cityInputRef}
                  id="field-cityName"
                  type="text"
                  value={cityName}
                  onChange={(e) => setCityName(e.target.value)}
                  placeholder="e.g. Vijayawada"
                  maxLength={100}
                  disabled={isSaving}
                  className="h-8 w-full rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-normal text-[#171717] placeholder:text-[#9ca3af] transition-colors focus:border-[#18a957] focus:outline-none disabled:bg-[#fafafa]"
                />
              </div>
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
              <span className="font-medium text-[#171717]">Cities List</span>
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
                  <th className="border-l border-[#f0f1f3] px-3.5 py-2 text-[12px] font-medium text-[#27272a]">
                    City Name
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3.5 py-2 text-[12px] font-medium text-[#27272a]">
                    State
                  </th>
                  <th className="border-l border-[#f0f1f3] px-3.5 py-2 text-[12px] font-medium text-[#27272a]">
                    Created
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
                      key={`city-skel-${idx}`}
                      className="border-b border-[#f0f1f3] last:border-b-0"
                    >
                      <td className="px-4 py-2.5 text-[12px] text-[#a1a1aa]">
                        {startSerial + idx + 1}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3.5 py-2.5">
                        <div className="h-3.5 w-32 rounded bg-[#f4f4f5]" />
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3.5 py-2.5">
                        <div className="h-3.5 w-28 rounded bg-[#f4f4f5]" />
                      </td>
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
                      colSpan={5}
                      className="px-4 py-10 text-center text-[12.5px] font-normal text-[#8b8d94]"
                    >
                      No cities saved yet. Add a city above or use bulk import in State Master.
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
                      <td className="border-l border-[#f4f4f6] px-3.5 py-2.5 text-[12.5px] font-medium text-[#171717]">
                        {record.cityName || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3.5 py-2.5 text-[12.5px] font-normal text-[#3f3f46]">
                        {record.stateName ? (
                          <span>
                            {record.stateName}
                            {record.stateCode ? ` (${record.stateCode})` : ""}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3.5 py-2.5 text-[12px] font-normal text-[#6b7280]">
                        {formatCreatedAt(record.createdAtMs)}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3.5 py-2">
                        <div className="flex items-center justify-end gap-1.5">
                          <EditActionButton
                            onClick={() => handleStartEdit(record)}
                            label={`Edit ${record.cityName || "City"}`}
                          />
                          <DeleteActionButton
                            onClick={() => setDeleteTarget(record)}
                            label={`Delete ${record.cityName || "City"}`}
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
                <span>Showing 0 of 0 cities</span>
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
                  cities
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
        title="Delete City"
        description={`Are you sure you want to delete "${
          deleteTarget?.cityName ?? "City"
        }"? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
