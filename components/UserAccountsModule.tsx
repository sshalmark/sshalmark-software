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
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { useToast } from "@/components/ToastProvider";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

const PAGE_SIZE = 24;

const ROLE_OPTIONS: SelectOption[] = [
  { value: "Admin", label: "Admin" },
  { value: "Manager", label: "Manager" },
  { value: "Operator", label: "Operator" },
  { value: "Accountant", label: "Accountant" },
  { value: "Billing Staff", label: "Billing Staff" },
];

const STATUS_OPTIONS: SelectOption[] = [
  { value: "Active", label: "Active" },
  { value: "Inactive", label: "Inactive" },
];

const PERMISSION_MODULES = [
  { key: "masters", label: "Masters" },
  { key: "transactions", label: "Transactions" },
  { key: "crm", label: "CRM" },
  { key: "views", label: "Views" },
  { key: "utilities", label: "Utilities" },
] as const;

type PermissionKey = (typeof PERMISSION_MODULES)[number]["key"];

interface UserAccountForm {
  username: string;
  fullName: string;
  role: string;
  mobileNo: string;
  passcode: string;
  status: string;
  permissions: Record<PermissionKey, boolean>;
}

interface UserAccountRecord extends UserAccountForm {
  id: string;
  createdAtMs: number;
  snapshot?: QueryDocumentSnapshot<DocumentData>;
}

const DEFAULT_PERMISSIONS: Record<PermissionKey, boolean> = {
  masters: true,
  transactions: true,
  crm: true,
  views: true,
  utilities: false,
};

const INITIAL_FORM: UserAccountForm = {
  username: "",
  fullName: "",
  role: "Operator",
  mobileNo: "",
  passcode: "",
  status: "Active",
  permissions: { ...DEFAULT_PERMISSIONS },
};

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

function mapDocToUserAccount(
  docSnap: QueryDocumentSnapshot<DocumentData>
): UserAccountRecord {
  const d = docSnap.data();
  const rawPerms = (d.permissions ?? {}) as Record<string, unknown>;

  return {
    id: docSnap.id,
    username: String(d.username ?? d.name ?? "").trim(),
    fullName: String(d.fullName ?? d.displayName ?? "").trim(),
    role: String(d.role ?? "Operator").trim() || "Operator",
    mobileNo: String(d.mobileNo ?? "").trim(),
    passcode: String(d.passcode ?? "").trim(),
    status: d.status === "Inactive" ? "Inactive" : "Active",
    permissions: {
      masters: rawPerms.masters !== false,
      transactions: rawPerms.transactions !== false,
      crm: rawPerms.crm !== false,
      views: rawPerms.views !== false,
      utilities: Boolean(rawPerms.utilities),
    },
    createdAtMs: extractCreatedAtMs(d.createdAt),
    snapshot: docSnap,
  };
}

async function fetchUserAccountsPage(
  cursor: QueryDocumentSnapshot<DocumentData> | Timestamp | null,
  includeCount: boolean
): Promise<{ records: UserAccountRecord[]; count: number | null }> {
  const colRef = collection(db, "userAccounts");
  const pageQuery = cursor
    ? query(
        colRef,
        orderBy("createdAt", "desc"),
        startAfter(cursor),
        limit(PAGE_SIZE)
      )
    : query(colRef, orderBy("createdAt", "desc"), limit(PAGE_SIZE));

  const [snapshot, countSnap] = await Promise.all([
    serverGetDocs(pageQuery, "userAccounts:page"),
    includeCount ? serverGetCount(colRef, "userAccounts:count") : Promise.resolve(null),
  ]);

  return {
    records: snapshot.docs.map(mapDocToUserAccount),
    count: countSnap ? countSnap.data().count : null,
  };
}

export function UserAccountsModule() {
  const toast = useToast();

  const [form, setForm] = useState<UserAccountForm>(INITIAL_FORM);
  const [showPasscode, setShowPasscode] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserAccountRecord | null>(
    null
  );
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [items, setItems] = useState<UserAccountRecord[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [searchFilter, setSearchFilter] = useState("");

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

    fetchUserAccountsPage(null, true)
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
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to fetch user accounts."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const updateField = <K extends keyof UserAccountForm>(
    key: K,
    value: UserAccountForm[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const togglePermission = (key: PermissionKey) => {
    setForm((prev) => ({
      ...prev,
      permissions: {
        ...prev.permissions,
        [key]: !prev.permissions[key],
      },
    }));
  };

  const resetForm = () => {
    setForm({
      ...INITIAL_FORM,
      permissions: { ...DEFAULT_PERMISSIONS },
    });
    setEditingId(null);
    setShowPasscode(false);
  };

  const handleAddMode = () => {
    resetForm();
    firstInputRef.current?.focus();
  };

  const handleStartEdit = (record: UserAccountRecord) => {
    setEditingId(record.id);
    setForm({
      username: record.username,
      fullName: record.fullName,
      role: record.role,
      mobileNo: record.mobileNo,
      passcode: record.passcode,
      status: record.status,
      permissions: { ...record.permissions },
    });
    toast.info(`Editing user "${record.username}".`);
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
    if (
      !target ||
      target.closest('[data-popover-panel="true"]') ||
      target.hasAttribute("data-enter-control") ||
      target.tagName === "BUTTON"
    ) {
      return;
    }

    event.preventDefault();
    focusNextFormControl(target);
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingRef.current) return;

    const cleanUsername = form.username.trim();
    const cleanFullName = form.fullName.trim();
    if (!cleanUsername) {
      toast.error("Username is required.");
      firstInputRef.current?.focus();
      return;
    }

    const duplicate = items.find(
      (u) =>
        u.id !== editingId &&
        u.username.toLowerCase() === cleanUsername.toLowerCase()
    );
    if (duplicate) {
      toast.error(`Username "${cleanUsername}" already exists.`);
      firstInputRef.current?.focus();
      return;
    }

    const payload: UserAccountForm = {
      username: cleanUsername,
      fullName: cleanFullName || cleanUsername,
      role: form.role.trim() || "Operator",
      mobileNo: form.mobileNo.trim(),
      passcode: form.passcode.trim(),
      status: form.status === "Inactive" ? "Inactive" : "Active",
      permissions: { ...form.permissions },
    };

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      if (editingId) {
        await serverUpdateDoc(
          doc(db, "userAccounts", editingId),
          {
            ...payload,
            name: payload.username,
            updatedAt: Timestamp.now(),
          },
          "userAccounts:update"
        );

        setItems((prev) =>
          prev.map((row) =>
            row.id === editingId ? { ...row, ...payload } : row
          )
        );
        resetForm();
        toast.success("User account updated successfully.");
        pendingFocusFirstRef.current = true;
      } else {
        const now = Timestamp.now();
        const docRef = await serverAddDoc(
          collection(db, "userAccounts"),
          {
            ...payload,
            name: payload.username,
            createdAt: now,
          },
          "userAccounts:create"
        );

        const newRecord: UserAccountRecord = {
          id: docRef.id,
          ...payload,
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
        toast.success("User account created successfully.");
        pendingFocusFirstRef.current = true;
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to save user account."
      );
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
    try {
      const { records } = await fetchUserAccountsPage(cursor, false);
      setItems(records);
      setPageIndex(targetPage);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to load user accounts."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await serverDeleteDoc(
        doc(db, "userAccounts", deleteTarget.id),
        "userAccounts:delete"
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

      toast.success("User account deleted.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to delete user account."
      );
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

  const filteredItems = useMemo(() => {
    const term = searchFilter.trim().toLowerCase();
    if (!term) return items;
    return items.filter(
      (row) =>
        row.username.toLowerCase().includes(term) ||
        row.fullName.toLowerCase().includes(term) ||
        row.role.toLowerCase().includes(term) ||
        row.mobileNo.toLowerCase().includes(term)
    );
  }, [items, searchFilter]);

  const totalItems = totalCount ?? items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const hasNextPage =
    !isLoading &&
    items.length === PAGE_SIZE &&
    (pageIndex + 1) * PAGE_SIZE < totalItems;
  const hasPrevPage = !isLoading && pageIndex > 0;
  const startSerial = pageIndex * PAGE_SIZE;

  return (
    <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden">
      {/* Top Copper Title Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
            USER ACCOUNTS
          </span>
          <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
            Total Operators: {totalCount === null ? "..." : totalCount}
          </span>
          {editingId ? (
            <span className="rounded border border-[#fef08a]/60 bg-[#fef08a]/20 px-2 py-0.5 text-[10.5px] font-medium text-[#fef9c3]">
              Editing Account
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
          <button
            type="button"
            disabled={isSaving || !editingId}
            onClick={() => {
              const target = items.find((r) => r.id === editingId);
              if (target) setDeleteTarget(target);
            }}
            className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25 disabled:cursor-not-allowed disabled:opacity-45"
          >
            Delete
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
        {/* Left: Add / Edit User Card */}
        <form
          onSubmit={handleSave}
          onKeyDown={handleFormKeyDown}
          className="flex w-full shrink-0 flex-col justify-between border border-[#71717a] bg-white shadow-xs lg:w-[390px]"
        >
          <div className="space-y-2.5 overflow-y-auto p-3.5">
            <div className="border-b border-[#e4e4e7] pb-2">
              <h1 className="text-[12.5px] font-medium text-[#18181b]">
                {editingId ? "Modify Operator Account" : "New Operator Account"}
              </h1>
              <p className="text-[11px] text-[#52525b]">
                Synced automatically to bill registers and operator filters
              </p>
            </div>

            <div className="grid grid-cols-[100px_1fr] items-center gap-2">
              <label
                htmlFor="ua-username"
                className="text-[11.5px] font-normal text-[#18181b]"
              >
                Username *
              </label>
              <input
                ref={firstInputRef}
                id="ua-username"
                type="text"
                maxLength={60}
                value={form.username}
                onChange={(e) => updateField("username", e.target.value)}
                disabled={isSaving}
                placeholder="e.g. admin"
                className="h-7 w-full border border-[#71717a] bg-[#e0fbfc] px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7]"
              />
            </div>

            <div className="grid grid-cols-[100px_1fr] items-center gap-2">
              <label
                htmlFor="ua-fullName"
                className="text-[11.5px] font-normal text-[#18181b]"
              >
                Full Name
              </label>
              <input
                id="ua-fullName"
                type="text"
                maxLength={100}
                value={form.fullName}
                onChange={(e) => updateField("fullName", e.target.value)}
                disabled={isSaving}
                className="h-7 w-full border border-[#71717a] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7]"
              />
            </div>

            <div className="grid grid-cols-[100px_1fr] items-center gap-2">
              <label
                htmlFor="ua-role"
                className="text-[11.5px] font-normal text-[#18181b]"
              >
                Role
              </label>
              <SearchableSelect
                id="ua-role"
                ariaLabel="Role"
                value={form.role}
                onChange={(val) => updateField("role", val)}
                options={ROLE_OPTIONS}
                disabled={isSaving}
                advanceOnEnterSelect
                compact
              />
            </div>

            <div className="grid grid-cols-[100px_1fr] items-center gap-2">
              <label
                htmlFor="ua-mobileNo"
                className="text-[11.5px] font-normal text-[#18181b]"
              >
                Mobile No
              </label>
              <input
                id="ua-mobileNo"
                type="text"
                maxLength={20}
                value={form.mobileNo}
                onChange={(e) => updateField("mobileNo", e.target.value)}
                disabled={isSaving}
                className="h-7 w-full border border-[#71717a] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7]"
              />
            </div>

            <div className="grid grid-cols-[100px_1fr] items-center gap-2">
              <label
                htmlFor="ua-passcode"
                className="text-[11.5px] font-normal text-[#18181b]"
              >
                PIN / Passcode
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="ua-passcode"
                  type={showPasscode ? "text" : "password"}
                  maxLength={32}
                  value={form.passcode}
                  onChange={(e) => updateField("passcode", e.target.value)}
                  disabled={isSaving}
                  className="h-7 min-w-0 flex-1 border border-[#71717a] bg-white px-2 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7]"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((prev) => !prev)}
                  className="h-7 shrink-0 cursor-pointer border border-[#a1a1aa] bg-[#f4f4f5] px-2 text-[10.5px] text-[#3f3f46] hover:bg-white"
                >
                  {showPasscode ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-[100px_1fr] items-center gap-2">
              <label
                htmlFor="ua-status"
                className="text-[11.5px] font-normal text-[#18181b]"
              >
                Status
              </label>
              <SearchableSelect
                id="ua-status"
                ariaLabel="Account Status"
                value={form.status}
                onChange={(val) => updateField("status", val)}
                options={STATUS_OPTIONS}
                disabled={isSaving}
                advanceOnEnterSelect
                compact
              />
            </div>

            {/* Module Access Permissions */}
            <div className="border border-[#d4d4d8] bg-[#fafafa] p-2.5">
              <div className="mb-1.5 text-[11px] font-medium text-[#18181b]">
                Module Access Permissions
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {PERMISSION_MODULES.map((mod) => (
                  <label
                    key={mod.key}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#27272a]"
                  >
                    <input
                      type="checkbox"
                      checked={form.permissions[mod.key]}
                      onChange={() => togglePermission(mod.key)}
                      disabled={isSaving}
                      className="h-3.5 w-3.5 rounded border-[#71717a] text-[#0284c7]"
                    />
                    <span>{mod.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          {/* Sky-Blue Footer */}
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[#71717a] bg-[#8fd3f4] px-3.5 py-2">
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex h-8 min-w-[92px] cursor-pointer items-center justify-center border border-[#71717a] bg-[#e4e4e7] px-4 text-[12px] font-medium text-[#18181b] shadow-2xs transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSaving ? "Saving..." : editingId ? "Update" : "Save"}
            </button>
            <button
              type="button"
              onClick={handleCancelEdit}
              disabled={isSaving}
              className="inline-flex h-8 min-w-[92px] cursor-pointer items-center justify-center border border-[#71717a] bg-[#e4e4e7] px-4 text-[12px] font-medium text-[#18181b] shadow-2xs transition-colors hover:bg-white disabled:opacity-60"
            >
              Cancel
            </button>
          </div>
        </form>

        {/* Right: Accounts Table */}
        <div className="flex min-h-[300px] flex-1 flex-col overflow-hidden border border-[#71717a] bg-white shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#a1a1aa] bg-[#fafafa] px-3 py-2">
            <input
              type="text"
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              placeholder="Search username, full name, role, or mobile..."
              className="h-7 w-full max-w-[300px] border border-[#a1a1aa] bg-white px-2.5 text-[11.5px] text-[#171717] outline-none focus:border-[#0284c7]"
            />
            <span className="text-[11px] text-[#52525b]">
              Page {pageIndex + 1} of {totalPages} · {items.length} shown
            </span>
          </div>

          <div className="flex-1 overflow-auto bg-[#9e9e9e]">
            <table className="w-full min-w-[660px] border-collapse bg-white text-left">
              <thead className="sticky top-0 z-10 bg-[#89c9e8] text-[11px] font-medium text-[#0f172a]">
                <tr>
                  <th className="w-11 border-r border-b border-[#64748b] px-2 py-1.5 text-center">
                    SNo
                  </th>
                  <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                    Username
                  </th>
                  <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                    Full Name
                  </th>
                  <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                    Role
                  </th>
                  <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                    Mobile
                  </th>
                  <th className="border-r border-b border-[#64748b] px-2.5 py-1.5">
                    Modules
                  </th>
                  <th className="w-20 border-r border-b border-[#64748b] px-2 py-1.5 text-center">
                    Status
                  </th>
                  <th className="w-22 border-b border-[#64748b] px-2 py-1.5 text-center">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="text-[11.5px] text-[#18181b]">
                {isLoading ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="py-10 text-center text-[#6b7280]"
                    >
                      Loading user accounts...
                    </td>
                  </tr>
                ) : filteredItems.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="py-10 text-center text-[#6b7280]"
                    >
                      No operator accounts found. Create one on the left.
                    </td>
                  </tr>
                ) : (
                  filteredItems.map((row, idx) => {
                    const enabledModules = PERMISSION_MODULES.filter(
                      (m) => row.permissions[m.key]
                    )
                      .map((m) => m.label)
                      .join(", ");

                    return (
                      <tr
                        key={row.id}
                        className={`border-b border-[#e4e4e7] hover:bg-[#fefce8] ${
                          editingId === row.id ? "bg-[#e0f2fe]" : ""
                        }`}
                      >
                        <td className="border-r border-[#e4e4e7] px-2 py-1 text-center text-[#52525b]">
                          {startSerial + idx + 1}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1 font-medium">
                          {row.username}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1">
                          {row.fullName || "—"}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1 text-[#52525b]">
                          {row.role}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2.5 py-1 tabular-nums">
                          {row.mobileNo || "—"}
                        </td>
                        <td className="max-w-[180px] truncate border-r border-[#e4e4e7] px-2.5 py-1 text-[11px] text-[#52525b]">
                          {enabledModules || "None"}
                        </td>
                        <td className="border-r border-[#e4e4e7] px-2 py-1 text-center">
                          <span
                            className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              row.status === "Active"
                                ? "bg-[#dcfce7] text-[#15803d]"
                                : "bg-[#fee2e2] text-[#b91c1c]"
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="px-2 py-1">
                          <div className="flex items-center justify-center gap-1.5">
                            <EditActionButton
                              label={`Edit ${row.username}`}
                              onClick={() => handleStartEdit(row)}
                            />
                            <DeleteActionButton
                              label={`Delete ${row.username}`}
                              onClick={() => setDeleteTarget(row)}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="flex shrink-0 items-center justify-between border-t border-[#d4d4d8] bg-[#fafafa] px-3 py-1.5 text-[11px]">
            <span className="text-[#52525b]">
              Latest {PAGE_SIZE} accounts / page
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrevPage}
                disabled={!hasPrevPage}
                className="inline-flex h-6.5 cursor-pointer items-center border border-[#a1a1aa] bg-white px-2.5 text-[#18181b] hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Previous
              </button>
              <button
                type="button"
                onClick={handleNextPage}
                disabled={!hasNextPage}
                className="inline-flex h-6.5 cursor-pointer items-center border border-[#a1a1aa] bg-white px-2.5 text-[#18181b] hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      </div>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete User Account"
        description={`Are you sure you want to delete operator "${deleteTarget?.username ?? ""}"?`}
        isDeleting={isDeleting}
        onCancel={() => {
          if (!isDeleting) setDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
