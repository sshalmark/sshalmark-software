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
  Timestamp,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  serverAddDoc,
  serverDeleteDoc,
  serverGetDocs,
  serverUpdateDoc,
} from "@/lib/firestoreServer";
import { focusNextFormControl } from "@/lib/keyboardNav";
import {
  DEFAULT_INFO_SETTINGS,
  fetchBusinessSettings,
  type BusinessInfoSettings,
} from "@/lib/settings";
import {
  buildHuidTokenEscPosPayload,
  openBrowserHuidThermalPrint,
} from "@/lib/thermalPrinter";
import { useAuth } from "@/components/AuthProvider";
import { PrintIcon } from "@/components/Icons";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { NumberInput } from "@/components/NumberInput";
import { usePrinter } from "@/components/PrinterProvider";
import { useToast } from "@/components/ToastProvider";
import type { CustomerPartyOption } from "@/components/QuickNewPartyModal";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

const QuickNewPartyModal = dynamic(
  () =>
    import("@/components/QuickNewPartyModal").then(
      (m) => m.QuickNewPartyModal
    ),
  { ssr: false }
);

interface HuidTokenRecord {
  id: string;
  billSequence: number;
  billNo: string;
  tokenDate: string;
  customerId: string;
  customerName: string;
  licenceNo: string;
  noOfItems: number;
  totalWeight: number;
  boxNo: string;
  delivery: boolean;
  createdAtMs: number;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatTimeNow(): string {
  const now = new Date();
  let h = now.getHours();
  const m = String(now.getMinutes()).padStart(2, "0");
  const s = String(now.getSeconds()).padStart(2, "0");
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12;
  if (h === 0) h = 12;
  return `${String(h).padStart(2, "0")}:${m}:${s} ${ampm}`;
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

function formatYearSerialBillNo(year: string, seq: number): string {
  const safeYear = /^\d{4}$/.test(year) ? year : String(new Date().getFullYear());
  return `${safeYear}${Math.max(1, seq)}`;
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

function mapDocToToken(
  docSnap: QueryDocumentSnapshot<DocumentData>
): HuidTokenRecord {
  const d = docSnap.data();
  return {
    id: docSnap.id,
    billSequence: typeof d.billSequence === "number" ? d.billSequence : 0,
    billNo: String(d.billNo ?? ""),
    tokenDate: String(d.tokenDate ?? ""),
    customerId: String(d.customerId ?? ""),
    customerName: String(d.customerName ?? ""),
    licenceNo: String(d.licenceNo ?? ""),
    noOfItems: Number(d.noOfItems ?? 0),
    totalWeight: Number(d.totalWeight ?? 0),
    boxNo: String(d.boxNo ?? ""),
    delivery: Boolean(d.delivery),
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

export function HuidTokenModule() {
  const toast = useToast();
  const { isSuperAdmin } = useAuth();
  const {
    connectedPrinter,
    rememberedPrinter,
    printEscPos,
    openPrinterModal,
  } = usePrinter();

  // Reference data
  const [customers, setCustomers] = useState<CustomerPartyOption[]>([]);
  const [businessInfo, setBusinessInfo] = useState<BusinessInfoSettings>(
    DEFAULT_INFO_SETTINGS
  );
  const [todayIso, setTodayIso] = useState("");
  const [liveTime, setLiveTime] = useState("");

  // Right-side register filter state
  const [searchFromDate, setSearchFromDate] = useState("");
  const [searchToDate, setSearchToDate] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "PENDING" | "DELIVERY">(
    "ALL"
  );
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [isSearchingList, setIsSearchingList] = useState(false);

  // 1. Bill Details
  const [billSequence, setBillSequence] = useState(1);
  const [billNo, setBillNo] = useState("");
  const [tokenDate, setTokenDate] = useState("");

  // 2. Customer Details
  const [customerId, setCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [licenceNo, setLicenceNo] = useState("");

  // 3. Item Details
  const [noOfItems, setNoOfItems] = useState("");
  const [totalWeight, setTotalWeight] = useState("");
  const [boxNo, setBoxNo] = useState("");

  // 4. Delivery Option
  const [delivery, setDelivery] = useState(false);

  // Today's list
  const [todayTokens, setTodayTokens] = useState<HuidTokenRecord[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isRestrictedCardEdit, setIsRestrictedCardEdit] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<HuidTokenRecord | null>(
    null
  );
  const [isDeleting, setIsDeleting] = useState(false);

  // UI state
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [newPartyOpen, setNewPartyOpen] = useState(false);

  const firstFieldRef = useRef<HTMLInputElement>(null);
  const deliveryCheckboxRef = useRef<HTMLInputElement>(null);
  const pendingFocusFirstRef = useRef(false);
  const isSubmittingRef = useRef(false);

  useEffect(() => {
    firstFieldRef.current?.focus();
    const today = getTodayIso();
    let active = true;

    const timer = setInterval(() => {
      if (active) setLiveTime(formatTimeNow());
    }, 1000);

    Promise.all([
      serverGetDocs(
        query(collection(db, "customers"), orderBy("name", "asc")),
        "customers:list"
      ),
      serverGetDocs(
        query(
          collection(db, "huidTokens"),
          orderBy("createdAt", "desc"),
          limit(1)
        ),
        "huidTokens:latestSeq"
      ),
      serverGetDocs(
        query(collection(db, "huidTokens"), where("tokenDate", "==", today)),
        "huidTokens:today"
      ),
      fetchBusinessSettings().catch(() => null),
    ])
      .then(async ([customersSnap, latestTokenSnap, todaySnap, settings]) => {
        if (!active) return;

        if (settings?.info) {
          setBusinessInfo(settings.info);
        }

        const currentYear = today.slice(0, 4);
        setTodayIso(today);
        setLiveTime(formatTimeNow());
        setSearchFromDate((prev) => prev || today);
        setSearchToDate((prev) => prev || today);
        setTokenDate((prev) => prev || today);
        setCustomers(
          customersSnap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              name: String(data.name ?? "").trim(),
              city: String(data.city ?? "").trim(),
              state: String(data.state ?? "").trim(),
              address: String(data.address ?? "").trim(),
              bisLicensee: String(data.bisLicensee ?? "").trim(),
              mobileNo: String(data.mobileNo ?? "").trim(),
              mobileNo2: String(data.mobileNo2 ?? "").trim(),
              gstin: String(data.gstin ?? "").trim(),
              stationType:
                data.stationType === "Out Station" ? "Out Station" : "Local",
            };
          })
        );

        let nextSeq = 1;
        if (!latestTokenSnap.empty) {
          const latestData = latestTokenSnap.docs[0].data();
          const latestBillNo = String(latestData.billNo ?? "");
          const latestYear = String(
            latestData.tokenYear ??
              String(latestData.tokenDate ?? "").slice(0, 4)
          );
          const hasYearFormat =
            latestData.tokenYear === currentYear ||
            (latestBillNo.startsWith(currentYear) && latestBillNo.length > 4);

          if (latestYear === currentYear && hasYearFormat) {
            if (
              typeof latestData.billSequence === "number" &&
              Number.isFinite(latestData.billSequence)
            ) {
              nextSeq = latestData.billSequence + 1;
            } else {
              const suffixNum = Number(latestBillNo.slice(4));
              nextSeq =
                Number.isFinite(suffixNum) && suffixNum > 0
                  ? suffixNum + 1
                  : 1;
            }
          }
        }
        if (!active) return;
        setBillSequence(nextSeq);
        setBillNo(formatYearSerialBillNo(currentYear, nextSeq));

        const todays = todaySnap.docs
          .map(mapDocToToken)
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setTodayTokens(todays);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setTodayIso(today);
        setLiveTime(formatTimeNow());
        setSearchFromDate((prev) => prev || today);
        setSearchToDate((prev) => prev || today);
        setTokenDate((prev) => prev || today);
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load HUID Token data."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [toast]);

  useEffect(() => {
    if (!isSaving && pendingFocusFirstRef.current) {
      pendingFocusFirstRef.current = false;
      firstFieldRef.current?.focus();
    }
  }, [isSaving]);

  const customerOptions = useMemo<SelectOption[]>(
    () =>
      customers.map((c) => ({
        value: c.id,
        label: c.city ? `${c.name} (${c.city})` : c.name,
      })),
    [customers]
  );

  const handleCustomerSelect = (selectedId: string) => {
    if (!selectedId) {
      setCustomerId("");
      setCustomerName("");
      setLicenceNo("");
      return;
    }
    const found = customers.find((c) => c.id === selectedId);
    if (found) {
      setCustomerId(found.id);
      setCustomerName(found.name);
      setLicenceNo(found.bisLicensee);
    }
  };

  const resetForm = (nextSeq: number) => {
    const activeDate = todayIso || getTodayIso();
    const year = activeDate.slice(0, 4);
    setEditingId(null);
    setIsRestrictedCardEdit(false);
    setBillSequence(nextSeq);
    setBillNo(formatYearSerialBillNo(year, nextSeq));
    setTokenDate(activeDate);
    setCustomerId("");
    setCustomerName("");
    setLicenceNo("");
    setNoOfItems("");
    setTotalWeight("");
    setBoxNo("");
    setDelivery(false);
  };

  const initiateThermalPrint = async (token: HuidTokenRecord) => {
    if (connectedPrinter || rememberedPrinter) {
      const payload = await buildHuidTokenEscPosPayload(token, businessInfo, 2);
      const printed = await printEscPos(payload);
      if (printed) {
        const label =
          connectedPrinter?.name ?? rememberedPrinter?.name ?? "Thermal Printer";
        toast.success(
          `Printed HUID Token #${token.billNo} (2 copies) on ${label}.`
        );
        return;
      }
    }
    openBrowserHuidThermalPrint(token, businessInfo, 2);
  };

  const populateFormFromToken = (row: HuidTokenRecord) => {
    setEditingId(row.id);
    setSelectedRowId(row.id);
    setBillNo(row.billNo);
    setTokenDate(row.tokenDate);
    setCustomerId(row.customerId);
    setCustomerName(row.customerName);
    setLicenceNo(row.licenceNo);
    setNoOfItems(row.noOfItems ? String(row.noOfItems) : "");
    setTotalWeight(row.totalWeight ? String(row.totalWeight) : "");
    setBoxNo(row.boxNo);
    setDelivery(row.delivery);
  };

  const handleOpenTokenFromList = (row: HuidTokenRecord) => {
    populateFormFromToken(row);
    setIsRestrictedCardEdit(true);
    toast.info(
      `Opened Token #${row.billNo}. Only Delivery checkbox can be edited.`
    );
    requestAnimationFrame(() => deliveryCheckboxRef.current?.focus());
  };

  const handleStartEdit = (row: HuidTokenRecord) => {
    if (!isSuperAdmin) {
      toast.error("Only Super Admin can edit HUID Tokens.");
      return;
    }
    populateFormFromToken(row);
    setIsRestrictedCardEdit(false);
    toast.info(`Editing Token #${row.billNo}.`);
    firstFieldRef.current?.focus();
  };

  const handleCancelEdit = () => {
    resetForm(billSequence);
    setSelectedRowId(null);
    toast.info("Edit cancelled.");
    firstFieldRef.current?.focus();
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmittingRef.current) return;

    if (editingId && !isRestrictedCardEdit && !isSuperAdmin) {
      toast.error("Only Super Admin can edit all HUID Token fields.");
      return;
    }
    if (!billNo.trim()) {
      toast.error("Bill No. is required.");
      firstFieldRef.current?.focus();
      return;
    }
    if (!tokenDate) {
      toast.error("Please select a Date.");
      return;
    }
    if (!customerName.trim()) {
      toast.error("Please select a Customer Name.");
      return;
    }

    const tokenYear = tokenDate.slice(0, 4) || (todayIso || getTodayIso()).slice(0, 4);
    let activeSeq = billSequence;
    if (editingId) {
      activeSeq =
        todayTokens.find((t) => t.id === editingId)?.billSequence ??
        billSequence;
    } else if (billNo.trim().startsWith(tokenYear) && billNo.trim().length > 4) {
      const parsedSuffix = Number(billNo.trim().slice(4));
      if (Number.isFinite(parsedSuffix) && parsedSuffix > 0) {
        activeSeq = parsedSuffix;
      }
    }

    const payloadBase = {
      tokenYear,
      billSequence: activeSeq,
      billNo: billNo.trim(),
      tokenDate,
      customerId,
      customerName: customerName.trim(),
      licenceNo: licenceNo.trim(),
      noOfItems: Number(noOfItems || 0),
      totalWeight: Number(totalWeight || 0),
      boxNo: boxNo.trim(),
      delivery,
    };

    isSubmittingRef.current = true;
    setIsSaving(true);
    try {
      const currentToday = todayIso || getTodayIso();

      if (editingId) {
        const existing = todayTokens.find((t) => t.id === editingId);

        if (isRestrictedCardEdit && existing) {
          await serverUpdateDoc(
            doc(db, "huidTokens", editingId),
            { delivery },
            "huidTokens:updateDelivery"
          );

          const updatedRecord: HuidTokenRecord = {
            ...existing,
            delivery,
          };

          if (
            updatedRecord.tokenDate === currentToday ||
            (updatedRecord.tokenDate >= searchFromDate &&
              updatedRecord.tokenDate <= searchToDate)
          ) {
            setTodayTokens((prev) =>
              prev.map((t) => (t.id === editingId ? updatedRecord : t))
            );
          } else {
            setTodayTokens((prev) => prev.filter((t) => t.id !== editingId));
          }

          resetForm(billSequence);
          setSelectedRowId(null);
          toast.success(
            `HUID Token #${updatedRecord.billNo} delivery status updated.`
          );
          pendingFocusFirstRef.current = true;
        } else {
          await serverUpdateDoc(
            doc(db, "huidTokens", editingId),
            payloadBase,
            "huidTokens:update"
          );

          const updatedRecord: HuidTokenRecord = {
            id: editingId,
            ...payloadBase,
            createdAtMs: existing?.createdAtMs ?? Date.now(),
          };

          if (
            payloadBase.tokenDate === currentToday ||
            (payloadBase.tokenDate >= searchFromDate &&
              payloadBase.tokenDate <= searchToDate)
          ) {
            setTodayTokens((prev) =>
              prev.map((t) => (t.id === editingId ? updatedRecord : t))
            );
          } else {
            setTodayTokens((prev) => prev.filter((t) => t.id !== editingId));
          }

          resetForm(billSequence);
          setSelectedRowId(null);
          toast.success(`HUID Token #${updatedRecord.billNo} updated.`);
          pendingFocusFirstRef.current = true;
        }
      } else {
        const now = Timestamp.now();
        const docRef = await serverAddDoc(
          collection(db, "huidTokens"),
          {
            ...payloadBase,
            createdAt: now,
          },
          "huidTokens:create"
        );

        const newRecord: HuidTokenRecord = {
          id: docRef.id,
          ...payloadBase,
          createdAtMs: now.toMillis(),
        };

        const matchesRange =
          (!searchFromDate || payloadBase.tokenDate >= searchFromDate) &&
          (!searchToDate || payloadBase.tokenDate <= searchToDate);
        if (payloadBase.tokenDate === currentToday || matchesRange) {
          setTodayTokens((prev) => [newRecord, ...prev]);
        }

        const nextSeq = Math.max(billSequence, activeSeq) + 1;
        resetForm(nextSeq);
        toast.success(
          connectedPrinter
            ? `HUID Token #${newRecord.billNo} generated. Printing 2 copies...`
            : `HUID Token #${newRecord.billNo} generated. Opening thermal print (2 copies)...`
        );
        void initiateThermalPrint(newRecord);
        pendingFocusFirstRef.current = true;
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save HUID Token."
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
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
        doc(db, "huidTokens", deleteTarget.id),
        "huidTokens:delete"
      );
      const deletedId = deleteTarget.id;

      setTodayTokens((prev) => prev.filter((t) => t.id !== deletedId));
      if (editingId === deletedId) {
        resetForm(billSequence);
      }
      setDeleteTarget(null);
      toast.success(`HUID Token #${deleteTarget.billNo} deleted.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to delete HUID Token."
      );
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleFormKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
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

    event.preventDefault();
    focusNextFormControl(target);
  };

  const handleSearchTokens = async () => {
    if (searchFromDate && searchToDate && searchFromDate > searchToDate) {
      toast.error("From date cannot be later than To date.");
      return;
    }
    setIsSearchingList(true);
    try {
      const colRef = collection(db, "huidTokens");
      const q =
        searchFromDate && searchToDate
          ? query(
              colRef,
              where("tokenDate", ">=", searchFromDate),
              where("tokenDate", "<=", searchToDate),
              orderBy("tokenDate", "desc")
            )
          : searchFromDate
            ? query(
                colRef,
                where("tokenDate", ">=", searchFromDate),
                orderBy("tokenDate", "desc")
              )
            : searchToDate
              ? query(
                  colRef,
                  where("tokenDate", "<=", searchToDate),
                  orderBy("tokenDate", "desc")
                )
              : query(colRef, orderBy("tokenDate", "desc"), limit(50));

      const snap = await serverGetDocs(q, "huidTokens:searchRange");
      const list = snap.docs
        .map(mapDocToToken)
        .sort((a, b) => {
          if (a.tokenDate !== b.tokenDate) {
            return b.tokenDate.localeCompare(a.tokenDate);
          }
          return b.createdAtMs - a.createdAtMs;
        });
      setTodayTokens(list);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to search HUID tokens."
      );
    } finally {
      setIsSearchingList(false);
    }
  };

  const displayedTokens = useMemo(() => {
    if (statusFilter === "PENDING") {
      return todayTokens.filter((t) => !t.delivery);
    }
    if (statusFilter === "DELIVERY") {
      return todayTokens.filter((t) => t.delivery);
    }
    return todayTokens;
  }, [statusFilter, todayTokens]);

  const listSummary = useMemo(() => {
    let itemsSum = 0;
    let weightSum = 0;
    for (const row of displayedTokens) {
      itemsSum += row.noOfItems;
      weightSum += row.totalWeight;
    }
    return { itemsSum, weightSum };
  }, [displayedTokens]);

  const handleSaveAndExplicitPrint = async () => {
    if (isSubmittingRef.current) return;
    if (!billNo.trim() || !tokenDate || !customerName.trim()) {
      const fakeEvent = { preventDefault: () => {} } as FormEvent<HTMLFormElement>;
      await handleSave(fakeEvent);
      return;
    }
    const tokenYear =
      tokenDate.slice(0, 4) || (todayIso || getTodayIso()).slice(0, 4);
    let activeSeq = billSequence;
    if (editingId) {
      activeSeq =
        todayTokens.find((t) => t.id === editingId)?.billSequence ??
        billSequence;
    } else if (
      billNo.trim().startsWith(tokenYear) &&
      billNo.trim().length > 4
    ) {
      const parsedSuffix = Number(billNo.trim().slice(4));
      if (Number.isFinite(parsedSuffix) && parsedSuffix > 0) {
        activeSeq = parsedSuffix;
      }
    }

    const fakeEvent = { preventDefault: () => {} } as FormEvent<HTMLFormElement>;
    const previewRecord: HuidTokenRecord = {
      id: editingId ?? "temp",
      billSequence: activeSeq,
      billNo: billNo.trim(),
      tokenDate,
      customerId,
      customerName: customerName.trim(),
      licenceNo: licenceNo.trim(),
      noOfItems: Number(noOfItems || 0),
      totalWeight: Number(totalWeight || 0),
      boxNo: boxNo.trim(),
      delivery,
      createdAtMs: Date.now(),
    };
    const wasEditing = Boolean(editingId);
    await handleSave(fakeEvent);
    if (wasEditing) {
      void initiateThermalPrint(previewRecord);
    }
  };

  return (
    <>
      <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden">
        {/* Top ERP Window Title Bar */}
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
              HUID TOKEN SLIP
            </span>
            <button
              type="button"
              onClick={openPrinterModal}
              className={`hidden cursor-pointer items-center gap-1.5 rounded border px-2 py-0.5 text-[10.5px] font-medium transition-colors sm:inline-flex ${
                connectedPrinter
                  ? "border-[#bbf7d0] bg-[#ecfdf5] text-[#047857]"
                  : "border-white/30 bg-black/15 text-white hover:bg-black/25"
              }`}
            >
              <PrintIcon className="h-3 w-3" />
              <span>
                {connectedPrinter
                  ? `Thermal: ${connectedPrinter.name}`
                  : rememberedPrinter
                    ? `Saved: ${rememberedPrinter.name}`
                    : "Connect Printer"}
              </span>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => {
                resetForm(billSequence);
                setSelectedRowId(null);
                toast.info(
                  `New HUID Token #${formatYearSerialBillNo(
                    (todayIso || getTodayIso()).slice(0, 4),
                    billSequence
                  )}`
                );
                firstFieldRef.current?.focus();
              }}
              className={`inline-flex h-6.5 cursor-pointer items-center rounded border px-3 text-[11.5px] font-medium transition-colors ${
                !editingId
                  ? "border-[#f5d0a9] bg-white text-[#1e293b] shadow-2xs"
                  : "border-white/30 bg-white/15 text-white hover:bg-white/25"
              }`}
            >
              Entry
            </button>
            {isSuperAdmin ? (
              <>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => {
                    const target =
                      todayTokens.find((t) => t.id === selectedRowId) ??
                      displayedTokens[0];
                    if (!target) {
                      toast.info("No token available in the list to modify.");
                      return;
                    }
                    handleStartEdit(target);
                  }}
                  className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25"
                >
                  Modify
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => {
                    const target = todayTokens.find(
                      (t) => t.id === (editingId ?? selectedRowId)
                    );
                    if (!target) {
                      toast.info("Select a token row on the right to delete.");
                      return;
                    }
                    setDeleteTarget(target);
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

        {/* Split-Screen Single-Viewport Workspace */}
        <div className="grid flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-12 lg:overflow-hidden">
          {/* Left Panel: Live Date/Time + Token Slip Form */}
          <div className="flex flex-col border-b border-[#cbd5e1] bg-[#f4f4f6] p-3 lg:col-span-7 lg:overflow-hidden lg:border-b-0 lg:border-r">
            <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-12">
              {/* Far-left Crimson Date & Time readout */}
              <div className="space-y-0.5 pt-1 text-[11.5px] text-[#991b1b] sm:col-span-3">
                <div className="flex items-center justify-between gap-2 sm:justify-start">
                  <span className="w-10 font-medium">Date</span>
                  <span>:</span>
                  <span className="font-medium">
                    {formatDateReadable(tokenDate || todayIso)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 sm:justify-start">
                  <span className="w-10 font-medium">Time</span>
                  <span>:</span>
                  <span className="font-medium">{liveTime || "—"}</span>
                </div>

                {editingId && (
                  <div className="space-y-1 pt-2">
                    <span className="inline-flex rounded border border-[#bfdbfe] bg-[#eff6ff] px-2 py-0.5 text-[11px] font-medium text-[#1d4ed8]">
                      {isRestrictedCardEdit
                        ? `Card Edit: #${billNo}`
                        : `Editing #${billNo}`}
                    </span>
                    {isRestrictedCardEdit && (
                      <p className="text-[10.5px] leading-snug text-[#52525b]">
                        Only the 1 Delivery checkbox below is editable.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Token Slip Form Box */}
              <form
                onSubmit={handleSave}
                onKeyDown={handleFormKeyDown}
                className="flex flex-col justify-between overflow-hidden rounded border border-[#64748b] bg-white shadow-sm sm:col-span-9"
              >
                <div>
                  {/* Gray Header Strip: Bill No. & Date */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#94a3b8] bg-[#c7c9ce]/75 px-3 py-1.5">
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="ht-bill-no"
                        className="text-[12px] font-medium text-[#171717]"
                      >
                        Bill No.
                      </label>
                      <NumberInput
                        ref={firstFieldRef}
                        id="ht-bill-no"
                        allowDecimal={false}
                        value={billNo}
                        onValueChange={setBillNo}
                        placeholder="YYYY1"
                        disabled={isSaving || isRestrictedCardEdit}
                        className="h-7 w-28 rounded-sm border border-[#94a3b8] bg-white px-2 text-center text-[13px] font-medium text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="ht-date"
                        className="text-[12px] font-medium text-[#171717]"
                      >
                        Date :
                      </label>
                      <div className="w-36">
                        <CustomDatePicker
                          id="ht-date"
                          ariaLabel="Token Date"
                          value={tokenDate}
                          onChange={setTokenDate}
                          placeholder="Select date"
                          compact
                          disabled={isSaving || isRestrictedCardEdit}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Body Fields (Navy Labels) */}
                  <div className="space-y-3 px-6 py-4">
                    <div className="flex items-center gap-3">
                      <label
                        htmlFor="ht-customer"
                        className="w-28 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                      >
                        Customer Name <span className="text-[#dc2626]">*</span>
                      </label>
                      <div className="min-w-0 flex-1">
                        <SearchableSelect
                          id="ht-customer"
                          ariaLabel="Customer Name"
                          value={customerId}
                          onChange={handleCustomerSelect}
                          options={customerOptions}
                          placeholder={
                            isLoading ? "Loading customers..." : "Select Customer"
                          }
                          searchPlaceholder="Search customer..."
                          emptyMessage="No customers found"
                          allowClear
                          compact
                          disabled={isSaving || isRestrictedCardEdit}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setNewPartyOpen(true)}
                        disabled={isSaving || isRestrictedCardEdit}
                        className="inline-flex h-7 shrink-0 cursor-pointer items-center rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 text-[11px] font-medium text-[#047857] hover:bg-[#d1fae5] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        + New
                      </button>
                    </div>

                    <div className="flex items-center gap-3">
                      <label
                        htmlFor="ht-licence"
                        className="w-28 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                      >
                        Licence No
                      </label>
                      <input
                        id="ht-licence"
                        type="text"
                        value={licenceNo}
                        onChange={(e) => setLicenceNo(e.target.value)}
                        placeholder="BIS Licence No."
                        disabled={isSaving || isRestrictedCardEdit}
                        className="h-7 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-[#e5e7eb] px-2.5 text-[12.5px] font-medium text-[#171717] focus:border-[#18a957] focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                      />
                    </div>

                    <div className="flex items-center gap-3">
                      <label
                        htmlFor="ht-items"
                        className="w-28 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                      >
                        No of Items
                      </label>
                      <NumberInput
                        id="ht-items"
                        allowDecimal={false}
                        value={noOfItems}
                        onValueChange={setNoOfItems}
                        placeholder="Items"
                        disabled={isSaving || isRestrictedCardEdit}
                        className="h-7 w-40 rounded-sm border border-[#94a3b8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                      />
                    </div>

                    <div className="flex items-center gap-3">
                      <label
                        htmlFor="ht-weight"
                        className="w-28 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                      >
                        Total Weight
                      </label>
                      <NumberInput
                        id="ht-weight"
                        maxDecimals={3}
                        value={totalWeight}
                        onValueChange={setTotalWeight}
                        placeholder="Weight (g)"
                        disabled={isSaving || isRestrictedCardEdit}
                        className="h-7 w-40 rounded-sm border border-[#94a3b8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                      />
                    </div>

                    <div className="flex items-center gap-3">
                      <label
                        htmlFor="ht-box"
                        className="w-28 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                      >
                        Box No
                      </label>
                      <input
                        id="ht-box"
                        type="text"
                        value={boxNo}
                        onChange={(e) => setBoxNo(e.target.value)}
                        placeholder="Box no"
                        disabled={isSaving || isRestrictedCardEdit}
                        className="h-7 w-40 rounded-sm border border-[#94a3b8] bg-white px-2.5 text-[12.5px] text-[#171717] focus:border-[#18a957] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#f4f4f5] disabled:text-[#52525b]"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  {/* Soft Pink/Peach Delivery Strip */}
                  <div className="flex items-center justify-center border-y border-[#e7c7c7] bg-[#fceeee] py-2">
                    <label className="flex cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[#991b1b]">
                      <input
                        ref={deliveryCheckboxRef}
                        id="ht-delivery"
                        type="checkbox"
                        checked={delivery}
                        onChange={(e) => setDelivery(e.target.checked)}
                        disabled={isSaving}
                        className="h-3.5 w-3.5 accent-[#991b1b]"
                      />
                      <span>1 Delivery</span>
                    </label>
                  </div>

                  {/* Gray Bottom Action Bar: Save / Save Print / Cancel */}
                  <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#94a3b8] bg-[#c7c9ce]/75 px-3 py-2">
                    <button
                      type="submit"
                      disabled={isSaving}
                      className="inline-flex h-8 cursor-pointer items-center justify-center rounded border border-[#14904a] bg-[#18a957] px-5 text-[12.5px] font-medium text-white shadow-2xs transition-colors hover:bg-[#14904a] disabled:opacity-60"
                    >
                      {isSaving
                        ? "Saving..."
                        : editingId
                          ? "Update"
                          : "Save"}
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void handleSaveAndExplicitPrint()}
                      className="inline-flex h-8 cursor-pointer items-center justify-center rounded border border-[#64748b] bg-[#f8fafc] px-4 text-[12.5px] font-medium text-[#171717] shadow-2xs transition-colors hover:bg-white disabled:opacity-60"
                    >
                      Save Print
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={handleCancelEdit}
                      className="inline-flex h-8 cursor-pointer items-center justify-center rounded border border-[#64748b] bg-[#e9eaed] px-4 text-[12.5px] font-normal text-[#171717] transition-colors hover:bg-white disabled:opacity-60"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>

          {/* Right Panel: Filter Strip + HUID Token Register Grid + Bottom Totals */}
          <div className="flex min-h-[280px] flex-col bg-white lg:col-span-5 lg:overflow-hidden">
            {/* Date Range + Status + Search Toolbar */}
            <div className="flex flex-wrap items-center gap-1.5 border-b border-[#cbd5e1] bg-[#f8f9fa] px-2.5 py-1.5">
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-medium text-[#171717]">
                  Date :
                </span>
                <div className="w-[122px]">
                  <CustomDatePicker
                    id="ht-search-from"
                    ariaLabel="Search From Date"
                    value={searchFromDate}
                    onChange={setSearchFromDate}
                    placeholder="From"
                    compact
                  />
                </div>
              </div>

              <div className="flex items-center gap-1">
                <span className="text-[11px] font-medium text-[#171717]">
                  To :
                </span>
                <div className="w-[122px]">
                  <CustomDatePicker
                    id="ht-search-to"
                    ariaLabel="Search To Date"
                    value={searchToDate}
                    onChange={setSearchToDate}
                    placeholder="To"
                    compact
                  />
                </div>
              </div>

              <div className="flex items-center gap-1">
                <span className="text-[11px] font-medium text-[#171717]">
                  Status
                </span>
                <div className="w-28">
                  <SearchableSelect
                    id="ht-status-filter"
                    ariaLabel="Status Filter"
                    value={statusFilter}
                    onChange={(v) =>
                      setStatusFilter(
                        v === "PENDING" || v === "DELIVERY" ? v : "ALL"
                      )
                    }
                    options={[
                      { value: "ALL", label: "ALL" },
                      { value: "PENDING", label: "PENDING" },
                      { value: "DELIVERY", label: "DELIVERY" },
                    ]}
                    compact
                    advanceOnEnterSelect={false}
                  />
                </div>
              </div>

              <button
                type="button"
                disabled={isSearchingList}
                onClick={() => void handleSearchTokens()}
                className="inline-flex h-7 cursor-pointer items-center justify-center rounded border border-[#94a3b8] bg-[#e9eaed] px-3 text-[11.5px] font-medium text-[#171717] transition-colors hover:bg-white disabled:opacity-60"
              >
                {isSearchingList ? "..." : "Search"}
              </button>
            </div>

            {/* Sky-Blue Table Header + Slate-Gray Canvas */}
            <div className="flex-1 overflow-auto bg-[#949aa4]/45">
              <table className="w-full min-w-[540px] border-collapse text-left">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-[#6ba1c7] bg-gradient-to-b from-[#9bd0ef] to-[#7cbbe3] text-[11.5px] font-medium text-[#142d4c]">
                    <th className="w-10 border-r border-[#6ba1c7]/70 px-2 py-1.5">
                      SNo
                    </th>
                    <th className="border-r border-[#6ba1c7]/70 px-2 py-1.5">
                      Entry
                    </th>
                    <th className="border-r border-[#6ba1c7]/70 px-2 py-1.5">
                      Date
                    </th>
                    <th className="border-r border-[#6ba1c7]/70 px-2 py-1.5">
                      CustName
                    </th>
                    <th className="border-r border-[#6ba1c7]/70 px-2 py-1.5">
                      BoxNo
                    </th>
                    <th className="border-r border-[#6ba1c7]/70 px-2 py-1.5 text-right">
                      T.Pcs
                    </th>
                    <th className="border-r border-[#6ba1c7]/70 px-2 py-1.5 text-right">
                      T.Weight
                    </th>
                    <th className="w-20 px-2 py-1.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading || isSearchingList ? (
                    Array.from({ length: 4 }).map((_, idx) => (
                      <tr
                        key={`ht-skel-${idx}`}
                        className="border-b border-[#cbd5e1] bg-white"
                      >
                        <td className="border-r border-[#cbd5e1] bg-[#d8eefb]/60 px-2 py-1.5 text-[11px] text-[#64748b]">
                          {idx + 1}
                        </td>
                        {Array.from({ length: 7 }).map((__, colIdx) => (
                          <td
                            key={`ht-skel-${idx}-${colIdx}`}
                            className="border-r border-[#cbd5e1] px-2 py-1.5"
                          >
                            <div className="h-3 w-12 rounded bg-[#e2e8f0]" />
                          </td>
                        ))}
                      </tr>
                    ))
                  ) : displayedTokens.length === 0 ? (
                    <tr className="bg-white/90">
                      <td
                        colSpan={8}
                        className="border-b border-[#cbd5e1] px-3 py-5 text-center text-[12px] text-[#64748b]"
                      >
                        No tokens match this filter.
                      </td>
                    </tr>
                  ) : (
                    displayedTokens.map((row, idx) => (
                      <tr
                        key={row.id}
                        onClick={() => handleOpenTokenFromList(row)}
                        className={`cursor-pointer border-b border-[#cbd5e1] transition-colors ${
                          editingId === row.id || selectedRowId === row.id
                            ? "bg-[#eff6ff]"
                            : "bg-white hover:bg-[#f8fafc]"
                        }`}
                      >
                        <td className="border-r border-[#cbd5e1] bg-[#d8eefb]/65 px-2 py-1 text-[11px] font-medium text-[#334155]">
                          {idx + 1}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] font-medium text-[#171717]">
                          {row.billNo}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11px] text-[#334155]">
                          {formatDateReadable(row.tokenDate)}
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11.5px] font-medium text-[#171717]">
                          <div className="max-w-[140px] truncate">
                            {row.customerName}
                          </div>
                        </td>
                        <td className="border-r border-[#cbd5e1] px-2 py-1 text-[11px] text-[#334155]">
                          {row.boxNo || "—"}
                        </td>
                        <td className="border-r border-[#cbd5e1] bg-[#fecaca]/45 px-2 py-1 text-right text-[11.5px] font-medium tabular-nums text-[#171717]">
                          {row.noOfItems}
                        </td>
                        <td className="border-r border-[#cbd5e1] bg-[#fef9c3]/65 px-2 py-1 text-right text-[11.5px] font-medium tabular-nums text-[#171717]">
                          {row.totalWeight.toFixed(3)}
                        </td>
                        <td
                          className="px-1.5 py-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => void initiateThermalPrint(row)}
                              title={`Print 2 copies of Token #${row.billNo}`}
                              aria-label={`Print Token #${row.billNo}`}
                              className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-[#bbf7d0] bg-[#ecfdf5] text-[#047857] hover:bg-[#d1fae5]"
                            >
                              <PrintIcon className="h-3 w-3" />
                            </button>
                            <EditActionButton
                              onClick={() => handleStartEdit(row)}
                              label={`Edit Token #${row.billNo}`}
                            />
                            <DeleteActionButton
                              onClick={() => setDeleteTarget(row)}
                              label={`Delete Token #${row.billNo}`}
                            />
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Bottom Totals Footer: Logo Rate / Total Pcs / Total Weight */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#cbd5e1] bg-[#f8f9fa] px-3 py-2">
              <div className="text-[11.5px] font-medium text-[#1e3a8a]">
                Logo Rate ·{" "}
                <span className="font-normal text-[#52525b]">
                  {displayedTokens.length}{" "}
                  {displayedTokens.length === 1 ? "token" : "tokens"}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex flex-col items-center">
                  <span className="text-[10.5px] font-medium text-[#1e3a8a]">
                    Total Pcs
                  </span>
                  <div className="flex h-7 w-20 items-center justify-center rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] font-medium tabular-nums text-[#171717]">
                    {listSummary.itemsSum}
                  </div>
                </div>
                <div className="flex flex-col items-center">
                  <span className="text-[10.5px] font-medium text-[#1e3a8a]">
                    Total Weight
                  </span>
                  <div className="flex h-7 w-24 items-center justify-center rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] font-medium tabular-nums text-[#171717]">
                    {listSummary.weightSum.toFixed(3)}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <QuickNewPartyModal
        open={newPartyOpen}
        onClose={() => setNewPartyOpen(false)}
        onCreated={(newParty) => {
          setCustomers((prev) =>
            [...prev, newParty].sort((a, b) => a.name.localeCompare(b.name))
          );
          setCustomerId(newParty.id);
          setCustomerName(newParty.name);
          setLicenceNo(newParty.bisLicensee);
        }}
      />

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete HUID Token"
        description={`Are you sure you want to delete HUID Token "#${
          deleteTarget?.billNo ?? ""
        }"? This action cannot be undone.`}
        isDeleting={isDeleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </>
  );
}
