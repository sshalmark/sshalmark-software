"use client";

import {
  useEffect,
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
import { SubMenuIcon } from "@/components/Icons";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { useToast } from "@/components/ToastProvider";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

const PAGE_SIZE = 24;
const FIRESTORE_BATCH_SIZE = 450;

interface StateRecord {
  id: string;
  stateName: string;
  stateCode: string;
  createdAtMs: number;
  snapshot?: QueryDocumentSnapshot<DocumentData>;
}

interface IndiaGeoStatePayload {
  stateName: string;
  stateCode: string;
  cities: string[];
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

async function fetchStatesPage(
  cursor: QueryDocumentSnapshot<DocumentData> | Timestamp | null,
  includeCount: boolean
): Promise<{ records: StateRecord[]; count: number | null }> {
  const colRef = collection(db, "states");
  const pageQuery = cursor
    ? query(
        colRef,
        orderBy("createdAt", "desc"),
        startAfter(cursor),
        limit(PAGE_SIZE)
      )
    : query(colRef, orderBy("createdAt", "desc"), limit(PAGE_SIZE));

  const [snapshot, countSnap] = await Promise.all([
    serverGetDocs(pageQuery, "states:page"),
    includeCount ? serverGetCount(colRef, "states:count") : Promise.resolve(null),
  ]);

  const records: StateRecord[] = snapshot.docs.map((docSnap) => {
    const data = docSnap.data();
    return {
      id: docSnap.id,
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

export function StateMasterModule() {
  const toast = useToast();

  const [stateName, setStateName] = useState("");
  const [stateCode, setStateCode] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StateRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState("");

  const [items, setItems] = useState<StateRecord[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const cursorsRef = useRef<
    Array<QueryDocumentSnapshot<DocumentData> | Timestamp | null>
  >([null]);
  const isSubmittingRef = useRef(false);
  const firstInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    cursorsRef.current = [null];

    fetchStatesPage(null, true)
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
        setFetchError(
          err instanceof Error
            ? err.message
            : "Failed to fetch states from Firestore."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const resetForm = () => {
    setStateName("");
    setStateCode("");
    setEditingId(null);
  };

  const handleStartEdit = (record: StateRecord) => {
    setEditingId(record.id);
    setStateName(record.stateName);
    setStateCode(record.stateCode);
    toast.info(`Editing ${record.stateName || "State"}.`);
    firstInputRef.current?.focus();
  };

  const handleCancelEdit = () => {
    resetForm();
    toast.info("Edit cancelled.");
  };

  const handleFormKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Enter") return;
    const target = event.target as HTMLElement | null;
    if (!target || target.tagName === "BUTTON") return;
    if (target.id === "field-stateCode") return; // Final field submits form
    event.preventDefault();
    focusNextFormControl(target);
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingRef.current) return;

    const cleanName = stateName.trim();
    const cleanCode = stateCode.trim();
    if (!cleanName) {
      toast.error("State Name is required.");
      firstInputRef.current?.focus();
      return;
    }
    if (!cleanCode) {
      toast.error("State Code is required.");
      return;
    }

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      if (editingId) {
        await serverUpdateDoc(
          doc(db, "states", editingId),
          { stateName: cleanName, stateCode: cleanCode },
          "states:update"
        );
        setItems((prev) =>
          prev.map((row) =>
            row.id === editingId
              ? { ...row, stateName: cleanName, stateCode: cleanCode }
              : row
          )
        );
        resetForm();
        toast.success("State updated successfully.");
        firstInputRef.current?.focus();
      } else {
        const now = Timestamp.now();
        const docRef = await serverAddDoc(
          collection(db, "states"),
          { stateName: cleanName, stateCode: cleanCode, createdAt: now },
          "states:create"
        );

        const newRecord: StateRecord = {
          id: docRef.id,
          stateName: cleanName,
          stateCode: cleanCode,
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
        toast.success("State saved successfully.");
        firstInputRef.current?.focus();
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to save state."
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleBulkImportIndia = async () => {
    if (isImporting || isSaving) return;
    setIsImporting(true);
    setImportProgress("Fetching India states & cities from free API...");

    try {
      const res = await fetch("/api/india-geo", { cache: "no-store" });
      const data = (await res.json()) as {
        states?: IndiaGeoStatePayload[];
        error?: string;
      };

      if (!res.ok || !Array.isArray(data.states)) {
        throw new Error(
          data.error || "Failed to fetch India states and cities."
        );
      }

      setImportProgress("Checking existing records in Firestore...");
      const [existingStatesSnap, existingCitiesSnap] = await Promise.all([
        serverGetDocs(collection(db, "states"), "states:existingCheck"),
        serverGetDocs(collection(db, "cities"), "cities:existingCheck"),
      ]);

      const existingStateKeys = new Set<string>();
      for (const docSnap of existingStatesSnap.docs) {
        const s = String(docSnap.data().stateName ?? "")
          .trim()
          .toLowerCase();
        if (s) existingStateKeys.add(s);
      }

      const existingCityKeys = new Set<string>();
      for (const docSnap of existingCitiesSnap.docs) {
        const d = docSnap.data();
        const c = String(d.cityName ?? "").trim().toLowerCase();
        const s = String(d.stateName ?? "").trim().toLowerCase();
        if (c) {
          existingCityKeys.add(`${c}::${s}`);
        }
      }

      type PendingWrite =
        | {
            col: "states";
            payload: {
              stateName: string;
              stateCode: string;
              createdAt: Timestamp;
            };
          }
        | {
            col: "cities";
            payload: {
              cityName: string;
              stateName: string;
              stateCode: string;
              createdAt: Timestamp;
            };
          };

      const writes: PendingWrite[] = [];
      let newStatesCount = 0;
      let newCitiesCount = 0;
      const baseTimeMs = Date.now();
      let offsetMs = 0;

      for (const item of data.states) {
        const sName = item.stateName.trim();
        const sCode = item.stateCode.trim();
        if (!sName) continue;

        const stateKey = sName.toLowerCase();
        if (!existingStateKeys.has(stateKey)) {
          existingStateKeys.add(stateKey);
          writes.push({
            col: "states",
            payload: {
              stateName: sName,
              stateCode: sCode,
              createdAt: Timestamp.fromMillis(baseTimeMs + offsetMs++),
            },
          });
          newStatesCount++;
        }

        for (const rawCity of item.cities) {
          const cName = rawCity.trim();
          if (!cName) continue;
          const cityKey = `${cName.toLowerCase()}::${stateKey}`;
          const cityNoStateKey = `${cName.toLowerCase()}::`;
          if (
            !existingCityKeys.has(cityKey) &&
            !existingCityKeys.has(cityNoStateKey)
          ) {
            existingCityKeys.add(cityKey);
            writes.push({
              col: "cities",
              payload: {
                cityName: cName,
                stateName: sName,
                stateCode: sCode,
                createdAt: Timestamp.fromMillis(baseTimeMs + offsetMs++),
              },
            });
            newCitiesCount++;
          }
        }
      }

      if (writes.length === 0) {
        toast.info("All India states and cities are already imported.");
        return;
      }

      const totalBatches = Math.ceil(writes.length / FIRESTORE_BATCH_SIZE);
      for (let b = 0; b < totalBatches; b++) {
        setImportProgress(
          `Uploading batch ${b + 1} of ${totalBatches} (${writes.length} records)...`
        );
        const batch = createWriteBatch();
        const chunk = writes.slice(
          b * FIRESTORE_BATCH_SIZE,
          (b + 1) * FIRESTORE_BATCH_SIZE
        );

        for (const entry of chunk) {
          const ref = doc(collection(db, entry.col));
          batch.set(ref, entry.payload);
        }

        await batch.commit();
      }

      // Refresh State Master page 1 & count fresh from server
      cursorsRef.current = [null];
      const { records, count } = await fetchStatesPage(null, true);
      setItems(records);
      setPageIndex(0);
      if (count !== null) {
        setTotalCount(count);
      }

      toast.success(
        `Bulk import complete: added ${newStatesCount} states and ${newCitiesCount} cities.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to bulk import India states and cities."
      );
    } finally {
      setIsImporting(false);
      setImportProgress("");
    }
  };

  const navigateToPage = async (
    targetPage: number,
    cursor: QueryDocumentSnapshot<DocumentData> | Timestamp | null
  ) => {
    setIsLoading(true);
    setFetchError(null);
    try {
      const { records } = await fetchStatesPage(cursor, false);
      setItems(records);
      setPageIndex(targetPage);
    } catch (err) {
      setFetchError(
        err instanceof Error
          ? err.message
          : "Failed to fetch states from Firestore."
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
        doc(db, "states", deleteTarget.id),
        "states:delete"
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

      toast.success("State deleted.");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unable to delete state.";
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
            State Master
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Link
            href="/masters/city-master"
            className="hidden rounded-md border border-[#e4e4e7] bg-white px-2.5 py-1 text-[11.5px] font-normal text-[#3f3f46] transition-colors hover:border-[#d4d4d8] hover:text-[#171717] sm:inline-flex"
          >
            Open City Master
          </Link>
          <button
            type="button"
            onClick={() => void handleBulkImportIndia()}
            disabled={isImporting || isSaving}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-[#bfdbfe] bg-[#eff6ff] px-2.5 text-[11.5px] font-medium text-[#1d4ed8] transition-colors hover:bg-[#dbeafe] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span>
              {isImporting
                ? importProgress || "Importing..."
                : "Import India States & Cities"}
            </span>
          </button>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11.5px] text-[#52525b]">
            <span className="text-[#8b8d94]">Total States:</span>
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
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f0f1f3] px-4 py-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-md border border-[#d1fae5] bg-[#ecfdf5] text-[#18a957]">
                <SubMenuIcon name="globe" className="h-3.5 w-3.5" />
              </span>
              <div>
                <h1 className="text-[14px] font-medium text-[#171717]">
                  {editingId ? "Edit State" : "Add State"}
                </h1>
                <p className="text-[12px] font-normal text-[#6b7280]">
                  Add states manually with State Code or bulk-import all Indian states &amp; cities.
                </p>
              </div>
            </div>

            {isImporting && (
              <span className="rounded border border-[#bfdbfe] bg-[#eff6ff] px-2.5 py-1 text-[11.5px] font-medium text-[#1d4ed8]">
                {importProgress}
              </span>
            )}
          </div>

          <form
            onSubmit={handleSave}
            onKeyDown={handleFormKeyDown}
            className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end"
          >
            <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="field-stateName"
                  className="text-[11.5px] font-medium text-[#52525b]"
                >
                  State Name
                </label>
                <input
                  ref={firstInputRef}
                  id="field-stateName"
                  type="text"
                  value={stateName}
                  onChange={(e) => setStateName(e.target.value)}
                  placeholder="e.g. Andhra Pradesh"
                  maxLength={100}
                  disabled={isSaving || isImporting}
                  className="h-8 w-full rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-normal text-[#171717] placeholder:text-[#9ca3af] transition-colors focus:border-[#18a957] focus:outline-none disabled:bg-[#fafafa]"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="field-stateCode"
                  className="text-[11.5px] font-medium text-[#52525b]"
                >
                  State Code
                </label>
                <input
                  id="field-stateCode"
                  type="text"
                  value={stateCode}
                  onChange={(e) => setStateCode(e.target.value)}
                  placeholder="e.g. 37"
                  maxLength={10}
                  disabled={isSaving || isImporting}
                  className="h-8 w-full rounded-md border border-[#d4d4d8] bg-white px-2.5 text-[12.5px] font-normal text-[#171717] placeholder:text-[#9ca3af] transition-colors focus:border-[#18a957] focus:outline-none disabled:bg-[#fafafa]"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={isSaving || isImporting}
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
                  disabled={isSaving || isImporting}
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
              <span className="font-medium text-[#171717]">States List</span>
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
                    State Name
                  </th>
                  <th className="w-36 border-l border-[#f0f1f3] px-3.5 py-2 text-[12px] font-medium text-[#27272a]">
                    State Code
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
                      key={`st-skel-${idx}`}
                      className="border-b border-[#f0f1f3] last:border-b-0"
                    >
                      <td className="px-4 py-2.5 text-[12px] text-[#a1a1aa]">
                        {startSerial + idx + 1}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3.5 py-2.5">
                        <div className="h-3.5 w-36 rounded bg-[#f4f4f5]" />
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3.5 py-2.5">
                        <div className="h-3.5 w-14 rounded bg-[#f4f4f5]" />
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
                      No states saved yet. Add a state above or click &ldquo;Import India States &amp; Cities&rdquo; in the toolbar.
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
                        {record.stateName || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3.5 py-2.5 text-[12.5px] font-normal text-[#3f3f46]">
                        {record.stateCode || "—"}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3.5 py-2.5 text-[12px] font-normal text-[#6b7280]">
                        {formatCreatedAt(record.createdAtMs)}
                      </td>
                      <td className="border-l border-[#f4f4f6] px-3.5 py-2">
                        <div className="flex items-center justify-end gap-1.5">
                          <EditActionButton
                            onClick={() => handleStartEdit(record)}
                            label={`Edit ${record.stateName || "State"}`}
                          />
                          <DeleteActionButton
                            onClick={() => setDeleteTarget(record)}
                            label={`Delete ${record.stateName || "State"}`}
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
                <span>Showing 0 of 0 states</span>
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
                  states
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
        title="Delete State"
        description={`Are you sure you want to delete "${
          deleteTarget?.stateName ?? "State"
        }"? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
