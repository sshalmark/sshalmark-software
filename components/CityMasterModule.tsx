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
import { useAuth } from "@/components/AuthProvider";
import { CloseIcon } from "@/components/Icons";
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
  const { isSuperAdmin } = useAuth();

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

  const [lookupOpen, setLookupOpen] = useState(false);
  const [lookupFilter, setLookupFilter] = useState("");

  const cursorsRef = useRef<
    Array<QueryDocumentSnapshot<DocumentData> | Timestamp | null>
  >([null]);
  const isSubmittingRef = useRef(false);
  const firstFieldRef = useRef<HTMLButtonElement>(null);
  const cityInputRef = useRef<HTMLInputElement>(null);
  const pendingFocusFirstRef = useRef(false);

  useEffect(() => {
    firstFieldRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!isSaving && pendingFocusFirstRef.current) {
      pendingFocusFirstRef.current = false;
      firstFieldRef.current?.focus();
    }
  }, [isSaving]);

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

  const stateOptions = useMemo<SelectOption[]>(() => {
    const base = states.map((s) => ({
      value: s.stateName,
      label: s.stateCode ? `${s.stateName} (${s.stateCode})` : s.stateName,
    }));
    if (
      stateName &&
      !states.some((s) => s.stateName.toLowerCase() === stateName.toLowerCase())
    ) {
      return [{ value: stateName, label: stateName }, ...base];
    }
    return base;
  }, [states, stateName]);

  const resetForm = () => {
    setStateName("");
    setCityName("");
    setEditingId(null);
  };

  const handleAddMode = () => {
    resetForm();
    setLookupOpen(false);
    firstFieldRef.current?.focus();
  };

  const handleStartEdit = (record: CityRecord) => {
    if (!isSuperAdmin) {
      toast.error("Only Super Admin can edit cities.");
      return;
    }
    setEditingId(record.id);
    setStateName(record.stateName);
    setCityName(record.cityName);
    setLookupOpen(false);
    toast.info(`Editing ${record.cityName || "City"}.`);
    window.setTimeout(() => firstFieldRef.current?.focus(), 0);
  };

  const handleCancelEdit = () => {
    resetForm();
    toast.info(editingId ? "Edit cancelled." : "Form cleared.");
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

    if (editingId && !isSuperAdmin) {
      toast.error("Only Super Admin can edit cities.");
      return;
    }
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
        pendingFocusFirstRef.current = true;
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
        pendingFocusFirstRef.current = true;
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
    if (!deleteTarget || !isSuperAdmin) {
      setDeleteTarget(null);
      return;
    }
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

  const filteredModalItems = useMemo(() => {
    const term = lookupFilter.trim().toLowerCase();
    if (!term) return items;
    return items.filter(
      (row) =>
        row.cityName.toLowerCase().includes(term) ||
        row.stateName.toLowerCase().includes(term) ||
        row.stateCode.toLowerCase().includes(term)
    );
  }, [items, lookupFilter]);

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
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden">
      {/* Top Copper Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            CITY MASTER
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            Total: {totalCount === null ? "..." : totalCount}
          </span>
          {editingId ? (
            <span className="rounded border border-[#fef08a]/60 bg-[#fef08a]/20 px-2 py-0.5 text-[10.5px] font-medium text-[#fef9c3]">
              Editing City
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
          <div className="space-y-3 px-6 py-6">
            <div className="grid grid-cols-[95px_1fr] items-center gap-3">
              <label
                htmlFor="field-cityState"
                className="text-[12px] font-normal text-[#18181b]"
              >
                State
              </label>
              <SearchableSelect
                id="field-cityState"
                ariaLabel="State"
                value={stateName}
                onChange={setStateName}
                options={stateOptions}
                placeholder="Select state..."
                searchPlaceholder="Search state..."
                emptyMessage="No states found in State Master."
                triggerRef={firstFieldRef}
                disabled={isSaving}
                advanceOnEnterSelect
                compact
              />
            </div>

            <div className="grid grid-cols-[95px_1fr] items-center gap-3">
              <label
                htmlFor="field-cityName"
                className="text-[12px] font-normal text-[#18181b]"
              >
                City Name
              </label>
              <input
                ref={cityInputRef}
                id="field-cityName"
                type="text"
                maxLength={120}
                value={cityName}
                onChange={(e) => setCityName(e.target.value)}
                disabled={isSaving}
                className="h-7 w-full border border-[#71717a] bg-white px-2.5 text-[12px] text-[#171717] outline-none focus:border-[#0284c7] focus:ring-1 focus:ring-[#0284c7]/25 disabled:bg-[#f4f4f5]"
              />
            </div>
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
          aria-label="Cities Directory"
        >
          <div className="flex max-h-[85vh] w-full max-w-[780px] flex-col border border-[#52525b] bg-white shadow-xl">
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3.5 text-white">
              <div className="flex items-center gap-2.5">
                <span className="text-[12.5px] font-medium uppercase">
                  Cities List — Modify / Delete
                </span>
                <span className="rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px]">
                  Total: {totalCount === null ? "..." : totalCount} · Latest{" "}
                  {PAGE_SIZE}/page
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLookupOpen(false)}
                aria-label="Close cities list"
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
                placeholder="Filter current page by City or State..."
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
              <table className="w-full min-w-[540px] border-collapse bg-white text-left">
                <thead className="sticky top-0 z-10 bg-[#89c9e8] text-[11px] font-medium text-[#0f172a]">
                  <tr>
                    <th className="w-12 border-r border-b border-[#64748b] px-2 py-1.5 text-center">
                      SNo
                    </th>
                    <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                      City Name
                    </th>
                    <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                      State
                    </th>
                    <th className="w-24 border-r border-b border-[#64748b] px-2.5 py-1.5 text-center">
                      Code
                    </th>
                    <th className="w-24 border-b border-[#64748b] px-2 py-1.5 text-center">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="text-[11.5px] text-[#18181b]">
                  {isLoading ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="py-10 text-center text-[#6b7280]"
                      >
                        Loading cities...
                      </td>
                    </tr>
                  ) : filteredModalItems.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="py-10 text-center text-[#6b7280]"
                      >
                        No cities found.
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
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1 font-medium">
                          {row.cityName}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1">
                          {row.stateName || "—"}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1 text-center tabular-nums">
                          {row.stateCode || "—"}
                        </td>
                        <td className="px-2 py-1">
                          <div className="flex items-center justify-center gap-1.5">
                            <EditActionButton
                              label={`Edit ${row.cityName}`}
                              onClick={() => handleStartEdit(row)}
                            />
                            <DeleteActionButton
                              label={`Delete ${row.cityName}`}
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
        title="Delete City"
        description={`Are you sure you want to delete "${deleteTarget?.cityName ?? ""}"? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => {
          if (!isDeleting) setDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
