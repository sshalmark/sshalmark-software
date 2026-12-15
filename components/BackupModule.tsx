"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  collection,
  doc,
  limit,
  orderBy,
  query,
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
} from "@/lib/firestoreServer";
import { useAuth } from "@/components/AuthProvider";
import { DeleteActionButton } from "@/components/ActionButtons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { useToast } from "@/components/ToastProvider";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

interface BackupCollectionConfig {
  id: string;
  label: string;
  group: "Masters" | "Transactions" | "CRM" | "Utilities";
}

const BACKUP_COLLECTIONS: BackupCollectionConfig[] = [
  { id: "customers", label: "Customers", group: "Masters" },
  { id: "products", label: "Products", group: "Masters" },
  { id: "cities", label: "Cities", group: "Masters" },
  { id: "states", label: "States", group: "Masters" },
  { id: "banks", label: "Banks", group: "Masters" },
  { id: "customerOpenings", label: "Customer Openings", group: "Masters" },
  { id: "hallmarkingBills", label: "Hallmarking Bills", group: "Transactions" },
  {
    id: "testCertificateBills",
    label: "Test Certificate Bills",
    group: "Transactions",
  },
  { id: "cashBills", label: "Cash Bills", group: "Transactions" },
  { id: "huidTokens", label: "HUID Tokens", group: "Transactions" },
  { id: "expenses", label: "Expenses", group: "Transactions" },
  { id: "receipts", label: "Receipts", group: "CRM" },
  { id: "cashReceipts", label: "Cash Receipts", group: "CRM" },
  { id: "bankEntries", label: "Bank Entries", group: "Transactions" },
  { id: "userAccounts", label: "User Accounts", group: "Utilities" },
  { id: "settings", label: "Settings", group: "Utilities" },
];

const LOG_PAGE_SIZE = 24;

interface BackupLogRecord {
  id: string;
  snapshotId: string;
  collectionsCount: number;
  collectionNames: string[];
  totalDocs: number;
  sizeBytes: number;
  status: string;
  createdAtMs: number;
}

function serializeValue(val: unknown): unknown {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (Array.isArray(val)) {
    return val.map(serializeValue);
  }
  if (val && typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = serializeValue(v);
    }
    return out;
  }
  return val;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTimestampReadable(ms: number): string {
  if (!ms) return "—";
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

function mapLogDoc(docSnap: QueryDocumentSnapshot<DocumentData>): BackupLogRecord {
  const d = docSnap.data();
  const names = Array.isArray(d.collectionNames)
    ? d.collectionNames.map((n) => String(n))
    : [];
  return {
    id: docSnap.id,
    snapshotId: String(d.snapshotId ?? docSnap.id),
    collectionsCount: Number(d.collectionsCount ?? names.length),
    collectionNames: names,
    totalDocs: Number(d.totalDocs ?? 0),
    sizeBytes: Number(d.sizeBytes ?? 0),
    status: String(d.status ?? "Completed"),
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

function escapeCsvCell(val: unknown): string {
  const str =
    val === null || val === undefined
      ? ""
      : typeof val === "object"
      ? JSON.stringify(val)
      : String(val);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

function triggerFileDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function BackupModule() {
  const toast = useToast();
  const { isSuperAdmin } = useAuth();

  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    BACKUP_COLLECTIONS.map((c) => c.id)
  );
  const [counts, setCounts] = useState<Record<string, number | null>>({});
  const [logs, setLogs] = useState<BackupLogRecord[]>([]);
  const [totalLogsCount, setTotalLogsCount] = useState<number | null>(null);

  const [csvCollectionId, setCsvCollectionId] = useState("customers");
  const [isLoadingCounts, setIsLoadingCounts] = useState(true);
  const [isExportingJson, setIsExportingJson] = useState(false);
  const [isExportingCsv, setIsExportingCsv] = useState(false);
  const [exportProgress, setExportProgress] = useState("");

  const [deleteTarget, setDeleteTarget] = useState<BackupLogRecord | null>(
    null
  );
  const [isDeleting, setIsDeleting] = useState(false);

  const isBusyRef = useRef(false);

  const refreshServerData = useCallback(async () => {
    setIsLoadingCounts(true);
    try {
      const [countEntries, logsSnap, logsCountSnap] = await Promise.all([
        Promise.all(
          BACKUP_COLLECTIONS.map(async (col) => {
            try {
              const res = await serverGetCount(
                collection(db, col.id),
                `${col.id}:backupCount`
              );
              return [col.id, res.data().count] as const;
            } catch {
              return [col.id, null] as const;
            }
          })
        ),
        serverGetDocs(
          query(
            collection(db, "backupLogs"),
            orderBy("createdAt", "desc"),
            limit(LOG_PAGE_SIZE)
          ),
          "backupLogs:recent"
        ),
        serverGetCount(collection(db, "backupLogs"), "backupLogs:count"),
      ]);

      setCounts(Object.fromEntries(countEntries));
      setLogs(logsSnap.docs.map(mapLogDoc));
      setTotalLogsCount(logsCountSnap.data().count);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to load database counts."
      );
    } finally {
      setIsLoadingCounts(false);
    }
  }, [toast]);

  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => {
        if (!active) return;
        return refreshServerData();
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [refreshServerData]);

  const toggleCollection = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectAll = () => {
    setSelectedIds(BACKUP_COLLECTIONS.map((c) => c.id));
  };

  const handleClearAll = () => {
    setSelectedIds([]);
  };

  const handleExportJsonBackup = async () => {
    if (isBusyRef.current || isExportingJson || isExportingCsv) return;
    if (selectedIds.length === 0) {
      toast.error("Please select at least one collection to back up.");
      return;
    }

    isBusyRef.current = true;
    setIsExportingJson(true);
    setExportProgress(
      `Fetching ${selectedIds.length} collections fresh from Firestore...`
    );

    try {
      const now = new Date();
      const yyyy = now.getFullYear();
      const mm = String(now.getMonth() + 1).padStart(2, "0");
      const dd = String(now.getDate()).padStart(2, "0");
      const hh = String(now.getHours()).padStart(2, "0");
      const min = String(now.getMinutes()).padStart(2, "0");
      const snapshotId = `SNAP-${yyyy}${mm}${dd}-${hh}${min}`;

      const collectionData: Record<string, Array<Record<string, unknown>>> = {};
      let totalDocs = 0;

      const results = await Promise.all(
        selectedIds.map(async (colId) => {
          const snap = await serverGetDocs(
            collection(db, colId),
            `${colId}:backupExport`
          );
          const rows = snap.docs.map((d) => ({
            id: d.id,
            ...(serializeValue(d.data()) as Record<string, unknown>),
          }));
          return { colId, rows };
        })
      );

      for (const res of results) {
        collectionData[res.colId] = res.rows;
        totalDocs += res.rows.length;
      }

      const payloadObj = {
        app: "SS Halmark Software",
        snapshotId,
        exportedAt: now.toISOString(),
        collectionsCount: selectedIds.length,
        totalDocs,
        collections: collectionData,
      };

      const jsonText = JSON.stringify(payloadObj, null, 2);
      const sizeBytes = new Blob([jsonText]).size;

      triggerFileDownload(
        `ss-halmark-backup-${yyyy}${mm}${dd}-${hh}${min}.json`,
        jsonText,
        "application/json;charset=utf-8"
      );

      setExportProgress("Recording snapshot log...");
      const ts = Timestamp.now();
      const logPayload = {
        snapshotId,
        collectionsCount: selectedIds.length,
        collectionNames: selectedIds,
        totalDocs,
        sizeBytes,
        status: "Completed",
        createdAt: ts,
      };

      const docRef = await serverAddDoc(
        collection(db, "backupLogs"),
        logPayload,
        "backupLogs:create"
      );

      const newLog: BackupLogRecord = {
        id: docRef.id,
        snapshotId,
        collectionsCount: selectedIds.length,
        collectionNames: [...selectedIds],
        totalDocs,
        sizeBytes,
        status: "Completed",
        createdAtMs: ts.toMillis(),
      };

      setLogs((prev) => [newLog, ...prev].slice(0, LOG_PAGE_SIZE));
      setTotalLogsCount((prev) => (prev ?? 0) + 1);
      toast.success(
        `Backup downloaded (${totalDocs} records, ${formatBytes(sizeBytes)}).`
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to export JSON backup."
      );
    } finally {
      isBusyRef.current = false;
      setIsExportingJson(false);
      setExportProgress("");
    }
  };

  const handleExportSingleCsv = async () => {
    if (isBusyRef.current || isExportingJson || isExportingCsv) return;
    if (!csvCollectionId) {
      toast.error("Please select a collection to export CSV.");
      return;
    }

    isBusyRef.current = true;
    setIsExportingCsv(true);
    setExportProgress(`Exporting ${csvCollectionId} to CSV...`);
    try {
      const snap = await serverGetDocs(
        collection(db, csvCollectionId),
        `${csvCollectionId}:csvExport`
      );
      if (snap.empty) {
        toast.info(`No records found in "${csvCollectionId}".`);
        return;
      }

      const serializedRows: Array<Record<string, unknown>> = snap.docs.map(
        (d) => ({
          id: d.id,
          ...(serializeValue(d.data()) as Record<string, unknown>),
        })
      );

      const keySet = new Set<string>(["id"]);
      for (const row of serializedRows) {
        for (const k of Object.keys(row)) {
          keySet.add(k);
        }
      }
      const headers = Array.from(keySet);
      const csvLines = [
        headers.map(escapeCsvCell).join(","),
        ...serializedRows.map((row) =>
          headers.map((h) => escapeCsvCell(row[h])).join(",")
        ),
      ];

      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(
        2,
        "0"
      )}${String(now.getDate()).padStart(2, "0")}`;

      triggerFileDownload(
        `${csvCollectionId}-${stamp}.csv`,
        csvLines.join("\r\n"),
        "text/csv;charset=utf-8"
      );

      toast.success(
        `Exported ${serializedRows.length} records from ${csvCollectionId}.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to export collection CSV."
      );
    } finally {
      isBusyRef.current = false;
      setIsExportingCsv(false);
      setExportProgress("");
    }
  };

  const handleConfirmDeleteLog = async () => {
    if (!deleteTarget || !isSuperAdmin) {
      setDeleteTarget(null);
      return;
    }
    setIsDeleting(true);
    try {
      await serverDeleteDoc(
        doc(db, "backupLogs", deleteTarget.id),
        "backupLogs:delete"
      );
      setLogs((prev) => prev.filter((l) => l.id !== deleteTarget.id));
      setTotalLogsCount((prev) => Math.max(0, (prev ?? 1) - 1));
      setDeleteTarget(null);
      toast.success("Backup log entry deleted.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to delete backup log."
      );
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const totalServerDocs = useMemo(() => {
    let sum = 0;
    for (const c of BACKUP_COLLECTIONS) {
      sum += counts[c.id] ?? 0;
    }
    return sum;
  }, [counts]);

  const selectedServerDocs = useMemo(() => {
    let sum = 0;
    for (const id of selectedIds) {
      sum += counts[id] ?? 0;
    }
    return sum;
  }, [counts, selectedIds]);

  const csvCollectionOptions = useMemo<SelectOption[]>(
    () =>
      BACKUP_COLLECTIONS.map((c) => ({
        value: c.id,
        label: `${c.label} (${c.id})`,
      })),
    []
  );

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden">
      {/* Top Copper Title Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            DATABASE BACKUP
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            Server Records: {isLoadingCounts ? "..." : totalServerDocs}
          </span>
          {exportProgress ? (
            <span className="rounded border border-[#fef08a]/60 bg-[#fef08a]/20 px-2 py-0.5 text-[10.5px] font-medium text-[#fef9c3]">
              {exportProgress}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={isLoadingCounts || isExportingJson || isExportingCsv}
            onClick={() => void refreshServerData()}
            className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoadingCounts ? "Refreshing..." : "Refresh Stats"}
          </button>
          <Link
            href="/"
            className="inline-flex h-6.5 items-center rounded border border-white/35 bg-[#f4f4f5] px-3 text-[11.5px] font-medium text-[#27272a] transition-colors hover:bg-white"
          >
            Exit
          </Link>
        </div>
      </div>

      {/* Single-Viewport Two-Pane Workspace */}
      <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3 lg:flex-row lg:overflow-hidden">
        {/* Left Pane: Collection Checklist + JSON/CSV Export Controls */}
        <div className="flex w-full shrink-0 flex-col overflow-hidden border border-[#71717a] bg-white shadow-xs lg:w-[420px]">
          <div className="flex items-center justify-between border-b border-[#a1a1aa] bg-[#d4d4d8] px-3 py-2">
            <div>
              <h1 className="text-[12px] font-medium text-[#18181b]">
                Select Collections to Export
              </h1>
              <p className="text-[10.5px] text-[#3f3f46]">
                {selectedIds.length} of {BACKUP_COLLECTIONS.length} selected (
                {selectedServerDocs} records)
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleSelectAll}
                className="h-6 cursor-pointer border border-[#71717a] bg-white px-2 text-[10.5px] text-[#18181b] hover:bg-[#fefce8]"
              >
                All
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                className="h-6 cursor-pointer border border-[#71717a] bg-white px-2 text-[10.5px] text-[#18181b] hover:bg-[#fefce8]"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto bg-white">
            <table className="w-full border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-[#89c9e8] text-[11px] font-medium text-[#0f172a]">
                <tr>
                  <th className="w-9 border-r border-b border-[#64748b] px-2 py-1 text-center">
                    Pick
                  </th>
                  <th className="border-r border-b border-[#64748b] px-2.5 py-1">
                    Collection
                  </th>
                  <th className="w-24 border-r border-b border-[#64748b] px-2 py-1">
                    Module
                  </th>
                  <th className="w-20 border-b border-[#64748b] px-2.5 py-1 text-right">
                    Docs
                  </th>
                </tr>
              </thead>
              <tbody className="text-[11.5px] text-[#18181b]">
                {BACKUP_COLLECTIONS.map((col) => {
                  const checked = selectedIds.includes(col.id);
                  const countVal = counts[col.id];
                  return (
                    <tr
                      key={col.id}
                      onClick={() => toggleCollection(col.id)}
                      className="cursor-pointer border-b border-[#e4e4e7] hover:bg-[#fefce8]"
                    >
                      <td
                        className="border-r border-[#e4e4e7] px-2 py-1 text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCollection(col.id)}
                          aria-label={`Select ${col.label}`}
                          className="h-3.5 w-3.5 rounded border-[#71717a] text-[#0284c7]"
                        />
                      </td>
                      <td className="border-r border-[#e4e4e7] px-2.5 py-1 font-medium">
                        {col.label}
                      </td>
                      <td className="border-r border-[#e4e4e7] px-2 py-1 text-[10.5px] text-[#52525b]">
                        {col.group}
                      </td>
                      <td className="border-[#e4e4e7] px-2.5 py-1 text-right tabular-nums">
                        {isLoadingCounts
                          ? "..."
                          : countVal === null || countVal === undefined
                          ? "—"
                          : countVal}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Single-Collection CSV Export */}
          <div className="border-t border-[#a1a1aa] bg-[#fafafa] px-3 py-2.5">
            <div className="mb-1.5 text-[11px] font-medium text-[#18181b]">
              Single Collection CSV Export
            </div>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <SearchableSelect
                  id="backup-csvCollection"
                  ariaLabel="Collection for CSV"
                  value={csvCollectionId}
                  onChange={setCsvCollectionId}
                  options={csvCollectionOptions}
                  disabled={isExportingCsv || isExportingJson}
                  compact
                />
              </div>
              <button
                type="button"
                disabled={isExportingCsv || isExportingJson}
                onClick={() => void handleExportSingleCsv()}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center border border-[#71717a] bg-white px-3 text-[11.5px] font-medium text-[#18181b] hover:bg-[#fefce8] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isExportingCsv ? "Exporting..." : "Export CSV"}
              </button>
            </div>
          </div>

          {/* Sky-Blue JSON Backup Footer */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#71717a] bg-[#8fd3f4] px-3 py-2">
            <span className="text-[11px] font-medium text-[#0f172a]">
              Fresh Server Snapshot (.json)
            </span>
            <button
              type="button"
              disabled={isExportingJson || isExportingCsv}
              onClick={() => void handleExportJsonBackup()}
              className="inline-flex h-8 cursor-pointer items-center justify-center border border-[#71717a] bg-[#e4e4e7] px-4 text-[12px] font-medium text-[#18181b] shadow-2xs transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isExportingJson ? "Creating Backup..." : "Download Backup"}
            </button>
          </div>
        </div>

        {/* Right Pane: Backup Snapshot History */}
        <div className="flex min-h-[300px] flex-1 flex-col overflow-hidden border border-[#71717a] bg-white shadow-xs">
          <div className="flex items-center justify-between border-b border-[#a1a1aa] bg-[#fafafa] px-3 py-2">
            <div>
              <h2 className="text-[12.5px] font-medium text-[#18181b]">
                Backup Snapshot Log
              </h2>
              <p className="text-[11px] text-[#52525b]">
                Latest {LOG_PAGE_SIZE} JSON exports recorded on server
              </p>
            </div>
            <span className="border border-[#d4d4d8] bg-white px-2.5 py-0.5 text-[11px] text-[#3f3f46]">
              Total Logs: {totalLogsCount === null ? "..." : totalLogsCount}
            </span>
          </div>

          <div className="flex-1 overflow-auto bg-[#9e9e9e]">
            <table className="w-full min-w-[620px] border-collapse bg-white text-left">
              <thead className="sticky top-0 z-10 bg-[#89c9e8] text-[11px] font-medium text-[#0f172a]">
                <tr>
                  <th className="w-11 border-r border-b border-[#64748b] px-2 py-1.5 text-center">
                    SNo
                  </th>
                  <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                    Snapshot ID
                  </th>
                  <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                    Date &amp; Time
                  </th>
                  <th className="w-24 border-r border-b border-[#64748b] px-2.5 py-1.5 text-center">
                    Collections
                  </th>
                  <th className="w-24 border-r border-b border-[#64748b] px-2.5 py-1.5 text-right">
                    Records
                  </th>
                  <th className="w-24 border-r border-b border-[#64748b] px-2.5 py-1.5 text-right">
                    Size
                  </th>
                  <th className="w-24 border-r border-b border-[#64748b] px-2 py-1.5 text-center">
                    Status
                  </th>
                  {isSuperAdmin ? (
                    <th className="w-16 border-b border-[#64748b] px-2 py-1.5 text-center">
                      Del
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="text-[11.5px] text-[#18181b]">
                {isLoadingCounts && logs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isSuperAdmin ? 8 : 7}
                      className="py-10 text-center text-[#6b7280]"
                    >
                      Loading backup history...
                    </td>
                  </tr>
                ) : logs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isSuperAdmin ? 8 : 7}
                      className="py-10 text-center text-[#6b7280]"
                    >
                      No backup snapshots recorded yet. Click &quot;Download
                      Backup&quot; to create your first snapshot.
                    </td>
                  </tr>
                ) : (
                  logs.map((row, idx) => (
                    <tr
                      key={row.id}
                      className="border-b border-[#e4e4e7] hover:bg-[#fefce8]"
                    >
                      <td className="border-r border-[#e4e4e7] px-2 py-1 text-center text-[#52525b]">
                        {idx + 1}
                      </td>
                      <td className="border-r border-[#e4e4e7] px-2.5 py-1 font-medium tabular-nums">
                        {row.snapshotId}
                      </td>
                      <td className="border-r border-[#e4e4e7] px-2.5 py-1 tabular-nums">
                        {formatTimestampReadable(row.createdAtMs)}
                      </td>
                      <td
                        title={row.collectionNames.join(", ")}
                        className="border-r border-[#e4e4e7] px-2.5 py-1 text-center tabular-nums"
                      >
                        {row.collectionsCount}
                      </td>
                      <td className="border-r border-[#e4e4e7] px-2.5 py-1 text-right tabular-nums">
                        {row.totalDocs}
                      </td>
                      <td className="border-r border-[#e4e4e7] px-2.5 py-1 text-right tabular-nums">
                        {formatBytes(row.sizeBytes)}
                      </td>
                      <td className="border-r border-[#e4e4e7] px-2 py-1 text-center">
                        <span className="inline-block rounded bg-[#dcfce7] px-1.5 py-0.5 text-[10px] font-medium text-[#15803d]">
                          {row.status}
                        </span>
                      </td>
                      {isSuperAdmin ? (
                        <td className="px-2 py-1 text-center">
                          <DeleteActionButton
                            label={`Delete ${row.snapshotId}`}
                            onClick={() => setDeleteTarget(row)}
                          />
                        </td>
                      ) : null}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex shrink-0 items-center justify-between border-t border-[#d4d4d8] bg-[#fafafa] px-3 py-1.5 text-[11px] text-[#52525b]">
            <span>Zero-cache server reads (`serverGetDocs` / `serverGetCount`)</span>
            <span>Format: UTF-8 JSON / CSV</span>
          </div>
        </div>
      </div>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete Backup Log"
        description={`Are you sure you want to remove snapshot log "${deleteTarget?.snapshotId ?? ""}"? This does not affect your downloaded file or live business data.`}
        isDeleting={isDeleting}
        onCancel={() => {
          if (!isDeleting) setDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDeleteLog()}
      />
    </div>
  );
}
