"use client";

import {
  useCallback,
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
  serverGetCount,
  serverGetDocs,
  serverUpdateDoc,
} from "@/lib/firestoreServer";
import { fetchBusinessSettings } from "@/lib/settings";
import { focusNextFormControl } from "@/lib/keyboardNav";
import { useAuth } from "@/components/AuthProvider";
import { CloseIcon } from "@/components/Icons";
import { DeleteActionButton, EditActionButton } from "@/components/ActionButtons";
import { SearchableSelect, type SelectOption } from "@/components/SearchableSelect";
import { CustomDatePicker } from "@/components/CustomDatePicker";
import { NumberInput } from "@/components/NumberInput";
import { useToast } from "@/components/ToastProvider";

const ConfirmDeleteModal = dynamic(
  () => import("@/components/ActionButtons").then((m) => m.ConfirmDeleteModal),
  { ssr: false }
);

type BankEntryTab = "deposits" | "withdrawals" | "charges";
type PaymentMode = "Cash" | "RTGS";
type ChargeType = "Deposit" | "Withdraw";

interface BankAccountOption {
  id: string;
  accountNo: string;
  accountName: string;
  bankName: string;
  branch: string;
  ifscCode: string;
  openingBalance: number;
}

interface BankEntryRecord {
  id: string;
  tab: BankEntryTab;
  entrySequence: number;
  entryNo: string;
  entryDate: string;
  accountId: string;
  accountNo: string;
  accountName: string;
  bankName: string;
  mode: PaymentMode;
  chargeType: ChargeType;
  amount: number;
  credit: number;
  debit: number;
  chequeNo: string;
  chequeDate: string;
  drawnBankName: string;
  particulars: string;
  txnType: string;
  currentBalanceBefore: number;
  totalBalanceAfter: number;
  createdAtMs: number;
}

const TAB_CONFIG: Record<
  BankEntryTab,
  {
    label: string;
    barBg: string;
    border: string;
    accentSquare: string;
  }
> = {
  deposits: {
    label: "1.Deposits",
    barBg: "bg-[#d6bed6]",
    border: "border-[#94a3b8]",
    accentSquare: "border-[#c2410c] bg-[#ffedd5]",
  },
  withdrawals: {
    label: "2.With Drawals",
    barBg: "bg-[#b7dce6]",
    border: "border-[#94a3b8]",
    accentSquare: "border-[#be185d] bg-[#fce7f3]",
  },
  charges: {
    label: "3.Charges",
    barBg: "bg-[#f1edd8]",
    border: "border-[#94a3b8]",
    accentSquare: "border-[#dc2626] bg-[#fee2e2]",
  },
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

function mapDocToBankEntry(
  docSnap: QueryDocumentSnapshot<DocumentData>
): BankEntryRecord {
  const d = docSnap.data();
  const tabRaw = String(d.tab ?? d.entryCategory ?? "").toLowerCase();
  const txnTypeRaw = String(d.txnType ?? d.entryType ?? d.type ?? "").toLowerCase();

  let tab: BankEntryTab = "deposits";
  if (tabRaw === "withdrawals" || txnTypeRaw.includes("withdraw")) {
    tab = tabRaw === "charges" || txnTypeRaw.includes("charge") ? "charges" : "withdrawals";
  } else if (tabRaw === "charges" || txnTypeRaw.includes("charge")) {
    tab = "charges";
  }

  const mode: PaymentMode = d.mode === "RTGS" || d.paymentMode === "RTGS" ? "RTGS" : "Cash";
  const chargeType: ChargeType =
    d.chargeType === "Withdraw" || (tab === "charges" && Number(d.debit ?? 0) > 0)
      ? "Withdraw"
      : "Deposit";

  const credit = roundTwo(Number(d.credit ?? 0));
  const debit = roundTwo(Number(d.debit ?? 0));
  const amount = roundTwo(Number(d.amount ?? (credit || debit || 0)));

  return {
    id: docSnap.id,
    tab,
    entrySequence: typeof d.entrySequence === "number" ? d.entrySequence : 0,
    entryNo: String(d.entryNo ?? "").trim(),
    entryDate: String(d.entryDate ?? d.date ?? "").trim(),
    accountId: String(d.accountId ?? d.accountNo ?? "").trim(),
    accountNo: String(d.accountNo ?? "").trim(),
    accountName: String(d.accountName ?? "").trim(),
    bankName: String(d.bankName ?? "").trim(),
    mode,
    chargeType,
    amount,
    credit,
    debit,
    chequeNo: String(d.chequeNo ?? d.referenceNo ?? "").trim(),
    chequeDate: String(d.chequeDate ?? "").trim(),
    drawnBankName: String(d.drawnBankName ?? "").trim(),
    particulars: String(d.particulars ?? d.narration ?? d.description ?? "").trim(),
    txnType: String(d.txnType ?? "").trim(),
    currentBalanceBefore: roundTwo(Number(d.currentBalanceBefore ?? 0)),
    totalBalanceAfter: roundTwo(Number(d.totalBalanceAfter ?? 0)),
    createdAtMs: extractCreatedAtMs(d.createdAt),
  };
}

async function fetchAccountCurrentBalance(
  accountNo: string,
  openingBalance: number,
  excludeEntryId: string | null
): Promise<number> {
  if (!accountNo) return 0;

  const snap = await serverGetDocs(
    query(collection(db, "bankEntries"), where("accountNo", "==", accountNo)),
    "bankEntries:accountBal"
  );

  let net = openingBalance;
  for (const docSnap of snap.docs) {
    if (excludeEntryId && docSnap.id === excludeEntryId) continue;
    const d = docSnap.data();
    const credit = Number(d.credit ?? 0);
    const debit = Number(d.debit ?? 0);
    net += roundTwo(credit - debit);
  }
  return roundTwo(net);
}

export function BankEntryModule() {
  const toast = useToast();
  const { isSuperAdmin } = useAuth();

  // Active tab & time state
  const [activeTab, setActiveTab] = useState<BankEntryTab>("deposits");
  const [todayIso, setTodayIso] = useState("");
  const [liveTime, setLiveTime] = useState("");

  // Bank accounts directory (merged from banks collection + settings/bank)
  const [bankAccounts, setBankAccounts] = useState<BankAccountOption[]>([]);

  // Common entry header + account fields
  const [entrySequence, setEntrySequence] = useState(1);
  const [entryNo, setEntryNo] = useState("1");
  const [entryDate, setEntryDate] = useState("");
  const [accountNo, setAccountNo] = useState("");
  const [accountName, setAccountName] = useState("");
  const [bankName, setBankName] = useState("");
  const [currentBalance, setCurrentBalance] = useState<number>(0);
  const [hasLoadedBalance, setHasLoadedBalance] = useState(false);
  const [isLoadingBalance, setIsLoadingBalance] = useState(false);

  // Tab-specific transaction fields
  const [mode, setMode] = useState<PaymentMode>("Cash");
  const [chargeType, setChargeType] = useState<ChargeType>("Deposit");
  const [amount, setAmount] = useState("");
  const [chequeNo, setChequeNo] = useState("");
  const [chequeDate, setChequeDate] = useState("");
  const [drawnBankName, setDrawnBankName] = useState("");
  const [particulars, setParticulars] = useState("");

  // Recent history, modify, delete, quick add bank modal
  const [recentEntries, setRecentEntries] = useState<BankEntryRecord[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BankEntryRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [addBankOpen, setAddBankOpen] = useState(false);
  const [newBankAccountNo, setNewBankAccountNo] = useState("");
  const [newBankAccountName, setNewBankAccountName] = useState("");
  const [newBankName, setNewBankName] = useState("");
  const [newBankBranch, setNewBankBranch] = useState("");
  const [newBankIfsc, setNewBankIfsc] = useState("");
  const [newBankOpening, setNewBankOpening] = useState("");
  const [isSavingBank, setIsSavingBank] = useState(false);

  // Loading & submission state
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const firstFieldRef = useRef<HTMLButtonElement>(null);
  const pendingFocusFirstRef = useRef(false);
  const isSubmittingRef = useRef(false);

  // Live clock
  useEffect(() => {
    const initialTick = window.setTimeout(() => {
      setLiveTime(formatTimeNow());
    }, 0);
    const timer = window.setInterval(() => {
      setLiveTime(formatTimeNow());
    }, 1000);
    return () => {
      window.clearTimeout(initialTick);
      window.clearInterval(timer);
    };
  }, []);

  // Load initial banks directory, settings bank account, and recent entries
  useEffect(() => {
    const today = getTodayIso();
    let active = true;

    Promise.all([
      serverGetDocs(
        query(collection(db, "banks"), orderBy("bankName", "asc")),
        "banks:bankEntry"
      ),
      fetchBusinessSettings(),
      serverGetDocs(
        query(
          collection(db, "bankEntries"),
          orderBy("createdAt", "desc"),
          limit(60)
        ),
        "bankEntries:recent"
      ),
    ])
      .then(async ([banksSnap, bizSettings, recentSnap]) => {
        if (!active) return;

        setTodayIso(today);
        setEntryDate((prev) => prev || today);
        setChequeDate((prev) => prev || today);

        const accountsMap = new Map<string, BankAccountOption>();

        for (const docSnap of banksSnap.docs) {
          const d = docSnap.data();
          const accNo = String(d.accountNo ?? d.bankAccount ?? "").trim();
          if (!accNo) continue;
          accountsMap.set(accNo, {
            id: docSnap.id,
            accountNo: accNo,
            accountName: String(
              d.accountName ?? d.companyName ?? bizSettings.info.companyName ?? ""
            ).trim(),
            bankName: String(d.bankName ?? "").trim(),
            branch: String(d.branch ?? "").trim(),
            ifscCode: String(d.ifscCode ?? "").trim(),
            openingBalance: roundTwo(Number(d.openingBalance ?? 0)),
          });
        }

        const settingsBankNo = bizSettings.bank.bankAccount.trim();
        if (settingsBankNo && !accountsMap.has(settingsBankNo)) {
          accountsMap.set(settingsBankNo, {
            id: `settings-${settingsBankNo}`,
            accountNo: settingsBankNo,
            accountName:
              bizSettings.bank.companyName || bizSettings.info.companyName,
            bankName: bizSettings.bank.bankName,
            branch: bizSettings.bank.branch,
            ifscCode: bizSettings.bank.ifscCode,
            openingBalance: 0,
          });
        }

        const mergedAccounts = Array.from(accountsMap.values());
        setBankAccounts(mergedAccounts);

        const list = recentSnap.docs
          .map(mapDocToBankEntry)
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setRecentEntries(list);

        let nextSeq = 1;
        if (!recentSnap.empty) {
          const maxSeq = list.reduce(
            (max, r) => (r.entrySequence > max ? r.entrySequence : max),
            0
          );
          if (maxSeq > 0) {
            nextSeq = maxSeq + 1;
          } else {
            const countSnap = await serverGetCount(
              collection(db, "bankEntries"),
              "bankEntries:countFallback"
            );
            nextSeq = countSnap.data().count + 1;
          }
        }

        if (!active) return;
        setEntrySequence(nextSeq);
        setEntryNo(String(nextSeq));
        setIsLoading(false);
        firstFieldRef.current?.focus();
      })
      .catch((err: unknown) => {
        if (!active) return;
        setTodayIso(today);
        setEntryDate((prev) => prev || today);
        setChequeDate((prev) => prev || today);
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to load Bank Entries module."
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  // Fetch live current balance whenever selected Account No. or editingId changes
  useEffect(() => {
    let active = true;
    if (!accountNo) {
      return () => {
        active = false;
      };
    }

    const matched = bankAccounts.find((b) => b.accountNo === accountNo);
    const opening = matched?.openingBalance ?? 0;

    const loadBal = async () => {
      await Promise.resolve();
      if (!active) return;
      setIsLoadingBalance(true);
      try {
        const bal = await fetchAccountCurrentBalance(
          accountNo,
          opening,
          editingId
        );
        if (!active) return;
        setCurrentBalance(bal);
        setHasLoadedBalance(true);
      } catch {
        if (!active) return;
        setCurrentBalance(opening);
        setHasLoadedBalance(true);
      } finally {
        if (active) setIsLoadingBalance(false);
      }
    };

    void loadBal();

    return () => {
      active = false;
    };
  }, [accountNo, bankAccounts, editingId]);

  useEffect(() => {
    if (!isSaving && pendingFocusFirstRef.current) {
      pendingFocusFirstRef.current = false;
      firstFieldRef.current?.focus();
    }
  }, [isSaving]);

  const accountOptions = useMemo<SelectOption[]>(
    () =>
      bankAccounts.map((b) => ({
        value: b.accountNo,
        label: b.bankName
          ? `${b.accountNo} (${b.bankName})`
          : b.accountNo,
      })),
    [bankAccounts]
  );

  const totalBalance = useMemo(() => {
    const amt = Number(amount || 0);
    const validAmt = Number.isNaN(amt) ? 0 : amt;
    if (activeTab === "deposits") {
      return roundTwo(currentBalance + validAmt);
    }
    if (activeTab === "withdrawals") {
      return roundTwo(currentBalance - validAmt);
    }
    return chargeType === "Deposit"
      ? roundTwo(currentBalance + validAmt)
      : roundTwo(currentBalance - validAmt);
  }, [activeTab, amount, chargeType, currentBalance]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return recentEntries;
    return recentEntries.filter(
      (item) =>
        item.entryNo.toLowerCase().includes(q) ||
        item.accountNo.toLowerCase().includes(q) ||
        item.bankName.toLowerCase().includes(q) ||
        item.txnType.toLowerCase().includes(q) ||
        item.particulars.toLowerCase().includes(q)
    );
  }, [historySearch, recentEntries]);

  const resetForm = useCallback(
    (nextSeq: number, targetTab?: BankEntryTab) => {
      const today = todayIso || getTodayIso();
      if (targetTab) setActiveTab(targetTab);
      setEditingId(null);
      setEntrySequence(nextSeq);
      setEntryNo(String(nextSeq));
      setEntryDate(today);
      setAccountNo("");
      setAccountName("");
      setBankName("");
      setCurrentBalance(0);
      setHasLoadedBalance(false);
      setMode("Cash");
      setChargeType("Deposit");
      setAmount("");
      setChequeNo("");
      setChequeDate(today);
      setDrawnBankName("");
      setParticulars("");
      pendingFocusFirstRef.current = true;
      setTimeout(() => firstFieldRef.current?.focus(), 0);
    },
    [todayIso]
  );

  const handleEntryReset = () => {
    const maxSeq = recentEntries.reduce(
      (max, r) => (r.entrySequence > max ? r.entrySequence : max),
      0
    );
    resetForm(Math.max(entrySequence, maxSeq + 1));
  };

  const handleTabSwitch = (nextTab: BankEntryTab) => {
    setActiveTab(nextTab);
    if (!editingId) {
      setMode("Cash");
      setChargeType("Deposit");
      setAmount("");
      setChequeNo("");
      setChequeDate(todayIso || getTodayIso());
      setDrawnBankName("");
      setParticulars("");
    }
    setTimeout(() => firstFieldRef.current?.focus(), 0);
  };

  const handleAccountSelect = (selectedAccNo: string) => {
    if (!selectedAccNo) {
      setAccountNo("");
      setAccountName("");
      setBankName("");
      setCurrentBalance(0);
      setHasLoadedBalance(false);
      return;
    }
    const found = bankAccounts.find((b) => b.accountNo === selectedAccNo);
    setAccountNo(selectedAccNo);
    if (found) {
      setAccountName(found.accountName);
      setBankName(found.bankName);
    }
  };

  const handleLoadForEdit = (record: BankEntryRecord) => {
    setActiveTab(record.tab);
    setEditingId(record.id);
    setEntrySequence(record.entrySequence || 1);
    setEntryNo(record.entryNo);
    setEntryDate(record.entryDate || todayIso || getTodayIso());
    setAccountNo(record.accountNo);
    setAccountName(record.accountName);
    setBankName(record.bankName);
    setMode(record.mode);
    setChargeType(record.chargeType);
    setAmount(record.amount > 0 ? String(record.amount) : "");
    setChequeNo(record.chequeNo);
    setChequeDate(record.chequeDate || todayIso || getTodayIso());
    setDrawnBankName(record.drawnBankName);
    setParticulars(record.particulars);
    setHistoryOpen(false);
    setTimeout(() => firstFieldRef.current?.focus(), 0);
  };

  const handleSave = async (event?: FormEvent) => {
    event?.preventDefault();
    if (isSubmittingRef.current) return;

    if (!entryDate.trim()) {
      toast.error("Please select an Entry Date.");
      return;
    }
    if (!accountNo.trim()) {
      toast.error("Please select an Account No.");
      firstFieldRef.current?.focus();
      return;
    }

    const amtNum = roundTwo(Number(amount || 0));
    if (Number.isNaN(amtNum) || amtNum <= 0) {
      toast.error("Please enter an Amount greater than 0.");
      return;
    }

    isSubmittingRef.current = true;
    setIsSaving(true);

    try {
      const matched = bankAccounts.find((b) => b.accountNo === accountNo);
      const freshBefore = await fetchAccountCurrentBalance(
        accountNo,
        matched?.openingBalance ?? 0,
        editingId
      );

      let credit = 0;
      let debit = 0;
      let txnType = "";

      if (activeTab === "deposits") {
        credit = amtNum;
        txnType = mode === "Cash" ? "Cash Deposit" : "Deposit (RTGS)";
      } else if (activeTab === "withdrawals") {
        debit = amtNum;
        txnType = mode === "Cash" ? "Cash Withdrawal" : "Withdrawal (RTGS)";
      } else {
        if (chargeType === "Deposit") {
          credit = amtNum;
          txnType = "Charges Deposit";
        } else {
          debit = amtNum;
          txnType = "Charges Withdraw";
        }
      }

      const freshAfter = roundTwo(freshBefore + credit - debit);
      const cleanParticulars = particulars.trim();
      const cleanChequeNo =
        activeTab === "charges" ? "" : chequeNo.trim();
      const cleanChequeDate =
        activeTab === "charges" ? "" : chequeDate.trim();
      const cleanDrawnBank =
        activeTab === "deposits" ? drawnBankName.trim() : "";
      const nowMs = Date.now();

      if (editingId) {
        const updatePayload = {
          tab: activeTab,
          entryDate,
          date: entryDate,
          accountId: matched?.id ?? accountNo,
          accountNo,
          accountName: accountName.trim(),
          bankName: bankName.trim(),
          mode,
          paymentMode: mode,
          chargeType,
          amount: amtNum,
          credit,
          debit,
          chequeNo: cleanChequeNo,
          chequeDate: cleanChequeDate,
          drawnBankName: cleanDrawnBank,
          particulars: cleanParticulars,
          narration: cleanParticulars,
          txnType,
          currentBalanceBefore: freshBefore,
          totalBalanceAfter: freshAfter,
          updatedAt: Timestamp.now(),
        };

        await serverUpdateDoc(
          doc(db, "bankEntries", editingId),
          updatePayload,
          "bankEntries:update"
        );

        const updatedRecord: BankEntryRecord = {
          id: editingId,
          tab: activeTab,
          entrySequence,
          entryNo,
          entryDate,
          accountId: matched?.id ?? accountNo,
          accountNo,
          accountName: accountName.trim(),
          bankName: bankName.trim(),
          mode,
          chargeType,
          amount: amtNum,
          credit,
          debit,
          chequeNo: cleanChequeNo,
          chequeDate: cleanChequeDate,
          drawnBankName: cleanDrawnBank,
          particulars: cleanParticulars,
          txnType,
          currentBalanceBefore: freshBefore,
          totalBalanceAfter: freshAfter,
          createdAtMs:
            recentEntries.find((r) => r.id === editingId)?.createdAtMs ?? nowMs,
        };

        const updatedList = recentEntries.map((r) =>
          r.id === editingId ? updatedRecord : r
        );
        setRecentEntries(updatedList);
        toast.success(`Bank Entry #${entryNo} (${txnType}) updated.`);

        const maxSeq = updatedList.reduce(
          (max, r) => (r.entrySequence > max ? r.entrySequence : max),
          0
        );
        resetForm(Math.max(entrySequence, maxSeq + 1));
      } else {
        let seqToUse = entrySequence;
        try {
          const latestSnap = await serverGetDocs(
            query(
              collection(db, "bankEntries"),
              orderBy("createdAt", "desc"),
              limit(1)
            ),
            "bankEntries:nextSeqCheck"
          );
          const latestSeq = latestSnap.docs[0]?.data()?.entrySequence;
          if (typeof latestSeq === "number" && latestSeq >= seqToUse) {
            seqToUse = latestSeq + 1;
          }
        } catch {
          // Keep current sequence fallback
        }

        const entryNoToSave = String(seqToUse);
        const nowTs = Timestamp.now();

        const createPayload = {
          tab: activeTab,
          entrySequence: seqToUse,
          entryNo: entryNoToSave,
          entryDate,
          date: entryDate,
          accountId: matched?.id ?? accountNo,
          accountNo,
          accountName: accountName.trim(),
          bankName: bankName.trim(),
          mode,
          paymentMode: mode,
          chargeType,
          amount: amtNum,
          credit,
          debit,
          chequeNo: cleanChequeNo,
          chequeDate: cleanChequeDate,
          drawnBankName: cleanDrawnBank,
          particulars: cleanParticulars,
          narration: cleanParticulars,
          txnType,
          currentBalanceBefore: freshBefore,
          totalBalanceAfter: freshAfter,
          createdAt: nowTs,
          updatedAt: nowTs,
        };

        const docRef = await serverAddDoc(
          collection(db, "bankEntries"),
          createPayload,
          "bankEntries:create"
        );

        const createdRecord: BankEntryRecord = {
          id: docRef.id,
          tab: activeTab,
          entrySequence: seqToUse,
          entryNo: entryNoToSave,
          entryDate,
          accountId: matched?.id ?? accountNo,
          accountNo,
          accountName: accountName.trim(),
          bankName: bankName.trim(),
          mode,
          chargeType,
          amount: amtNum,
          credit,
          debit,
          chequeNo: cleanChequeNo,
          chequeDate: cleanChequeDate,
          drawnBankName: cleanDrawnBank,
          particulars: cleanParticulars,
          txnType,
          currentBalanceBefore: freshBefore,
          totalBalanceAfter: freshAfter,
          createdAtMs: nowMs,
        };

        setRecentEntries((prev) => [createdRecord, ...prev]);
        toast.success(`Bank Entry #${entryNoToSave} (${txnType}) saved.`);
        resetForm(seqToUse + 1);
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save Bank Entry."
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
        doc(db, "bankEntries", deleteTarget.id),
        "bankEntries:delete"
      );
      const deletedId = deleteTarget.id;
      const remaining = recentEntries.filter((r) => r.id !== deletedId);
      setRecentEntries(remaining);

      if (editingId === deletedId) {
        const maxSeq = remaining.reduce(
          (max, r) => (r.entrySequence > max ? r.entrySequence : max),
          0
        );
        resetForm(Math.max(1, maxSeq + 1));
      }

      toast.success(`Bank Entry #${deleteTarget.entryNo} deleted.`);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to delete Bank Entry."
      );
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSaveNewBank = async (event: FormEvent) => {
    event.preventDefault();
    const accNo = newBankAccountNo.trim();
    const accName = newBankAccountName.trim();
    const bName = newBankName.trim();

    if (!accNo || !bName) {
      toast.error("Please enter both Account No. and Bank Name.");
      return;
    }

    if (bankAccounts.some((b) => b.accountNo.toLowerCase() === accNo.toLowerCase())) {
      toast.error("Account No. already exists.");
      return;
    }

    setIsSavingBank(true);
    try {
      const openingBal = roundTwo(Number(newBankOpening || 0));
      const validOpening = Number.isNaN(openingBal) ? 0 : openingBal;
      const nowTs = Timestamp.now();

      const docRef = await serverAddDoc(
        collection(db, "banks"),
        {
          accountNo: accNo,
          accountName: accName,
          bankName: bName,
          branch: newBankBranch.trim(),
          ifscCode: newBankIfsc.trim().toUpperCase(),
          openingBalance: validOpening,
          createdAt: nowTs,
          updatedAt: nowTs,
        },
        "banks:quickCreate"
      );

      const newAcc: BankAccountOption = {
        id: docRef.id,
        accountNo: accNo,
        accountName: accName,
        bankName: bName,
        branch: newBankBranch.trim(),
        ifscCode: newBankIfsc.trim().toUpperCase(),
        openingBalance: validOpening,
      };

      setBankAccounts((prev) => [...prev, newAcc]);
      setAccountNo(accNo);
      setAccountName(accName);
      setBankName(bName);
      setNewBankAccountNo("");
      setNewBankAccountName("");
      setNewBankName("");
      setNewBankBranch("");
      setNewBankIfsc("");
      setNewBankOpening("");
      setAddBankOpen(false);
      toast.success(`Bank Account ${accNo} added.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to add Bank Account."
      );
    } finally {
      setIsSavingBank(false);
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

    if (target.tagName === "TEXTAREA" && event.shiftKey) return;

    event.preventDefault();
    focusNextFormControl(target);
  };

  const theme = TAB_CONFIG[activeTab];

  return (
    <>
      <div className="flex flex-1 flex-col bg-[#f4f4f6] lg:h-[calc(100vh-48px)] lg:overflow-hidden">
        {/* Top ERP Window Title Bar */}
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3 text-white">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="text-[13px] font-medium tracking-[0.03em] uppercase">
              BANK ENTRIES
            </span>
            <span className="hidden rounded border border-white/25 bg-black/15 px-2 py-0.5 text-[10.5px] font-normal text-white/95 sm:inline-block">
              Deposits, Withdrawals &amp; Bank Charges
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={isSaving}
              onClick={handleEntryReset}
              className={`inline-flex h-6.5 cursor-pointer items-center rounded border px-3 text-[11.5px] font-medium transition-colors ${
                !editingId && !historyOpen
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
                  onClick={() => setHistoryOpen(true)}
                  className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25"
                >
                  Modify ({recentEntries.length})
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => {
                    if (editingId) {
                      const found = recentEntries.find((r) => r.id === editingId);
                      if (found) setDeleteTarget(found);
                    } else {
                      setHistoryOpen(true);
                    }
                  }}
                  className="inline-flex h-6.5 cursor-pointer items-center rounded border border-white/30 bg-white/15 px-3 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25"
                >
                  Delete
                </button>
              </>
            ) : null}
            <Link
              href="/views/bank-entry-reg"
              className="hidden h-6.5 items-center rounded border border-white/30 bg-white/15 px-2.5 text-[11.5px] font-normal text-white transition-colors hover:bg-white/25 sm:inline-flex"
            >
              Register
            </Link>
            <Link
              href="/"
              className="inline-flex h-6.5 items-center rounded border border-white/35 bg-[#f4f4f5] px-3 text-[11.5px] font-medium text-[#27272a] transition-colors hover:bg-white"
            >
              Exit
            </Link>
          </div>
        </div>

        {/* Classic ERP Top File-Folder Tabs Strip */}
        <div className="flex shrink-0 items-end border-b border-[#94a3b8] bg-[#e5e7eb] px-1 pt-1">
          {(["deposits", "withdrawals", "charges"] as const).map((tabKey) => {
            const isActive = activeTab === tabKey;
            return (
              <button
                key={tabKey}
                type="button"
                disabled={isSaving}
                onClick={() => handleTabSwitch(tabKey)}
                className={`relative -mb-px cursor-pointer rounded-t border px-4 py-1.5 text-[12px] transition-colors ${
                  isActive
                    ? "z-10 border-[#94a3b8] border-b-white bg-white font-medium text-[#171717]"
                    : "border-transparent bg-transparent font-normal text-[#475569] hover:bg-white/50 hover:text-[#171717]"
                }`}
              >
                {TAB_CONFIG[tabKey].label}
              </button>
            );
          })}
        </div>

        {/* Single-Viewport Workspace */}
        <div className="relative flex flex-1 flex-col justify-between overflow-y-auto p-3 sm:p-4 lg:overflow-hidden">
          {/* Top Status Row */}
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-center gap-4 text-[11.5px] text-[#991b1b]">
              <span>
                Date : <span className="font-medium">{formatDateReadable(entryDate || todayIso)}</span>
              </span>
              <span>
                Time : <span className="font-medium">{liveTime || "—"}</span>
              </span>
            </div>

            {editingId && (
              <span className="rounded border border-[#bfdbfe] bg-[#eff6ff] px-2.5 py-0.5 text-[11.5px] font-medium text-[#1d4ed8]">
                Editing Entry #{entryNo}
              </span>
            )}
          </div>

          {/* Centered Tab Card */}
          <div className="my-auto flex items-center justify-center py-2">
            <form
              onSubmit={handleSave}
              onKeyDown={handleFormKeyDown}
              className="w-full max-w-[660px] overflow-hidden rounded border border-[#64748b] bg-[#f4f4f6] shadow-sm"
            >
              {/* Card Header Strip (Per-Tab Tinted Bar) */}
              <div
                className={`flex flex-wrap items-center justify-between gap-4 border-b border-[#64748b] px-5 py-2 ${theme.barBg}`}
              >
                <div className="flex items-center gap-3">
                  <label
                    htmlFor="be-no"
                    className="text-[12px] font-medium text-[#171717]"
                  >
                    No. :
                  </label>
                  <input
                    id="be-no"
                    type="text"
                    readOnly
                    tabIndex={-1}
                    value={entryNo}
                    className="h-7 w-24 rounded-sm border border-[#94a3b8] bg-white px-2 text-center text-[13px] font-medium text-[#b91c1c] focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-3">
                  <label
                    htmlFor="be-date"
                    className="text-[12px] font-medium text-[#171717]"
                  >
                    Date :
                  </label>
                  <div className="w-36">
                    <CustomDatePicker
                      id="be-date"
                      ariaLabel="Bank Entry Date"
                      value={entryDate}
                      onChange={setEntryDate}
                      placeholder="Select date"
                      compact
                      disabled={isSaving}
                    />
                  </div>
                </div>
              </div>

              {/* Section 1: Account Details (Common across all 3 tabs) */}
              <div className="space-y-2 border-b border-[#94a3b8] bg-[#f4f4f6] px-6 py-3">
                {/* Account No. */}
                <div className="flex items-center gap-3">
                  <label
                    htmlFor="be-acc-no"
                    className="w-32 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                  >
                    Account No. <span className="text-[#dc2626]">*</span>
                  </label>
                  <div className="min-w-0 flex-1">
                    <SearchableSelect
                      id="be-acc-no"
                      ariaLabel="Account No."
                      triggerRef={firstFieldRef}
                      value={accountNo}
                      onChange={handleAccountSelect}
                      options={accountOptions}
                      placeholder={
                        isLoading
                          ? "Loading accounts..."
                          : "Select Bank Account No."
                      }
                      searchPlaceholder="Search account number or bank..."
                      emptyMessage="No bank accounts found"
                      allowClear
                      compact
                      disabled={isSaving}
                    />
                  </div>
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => setAddBankOpen(true)}
                    title="Add Bank Account"
                    className="inline-flex h-7 shrink-0 cursor-pointer items-center rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 text-[11px] font-medium text-[#047857] hover:bg-[#d1fae5]"
                  >
                    + Bank
                  </button>
                </div>

                {/* Account Name */}
                <div className="flex items-center gap-3">
                  <label
                    htmlFor="be-acc-name"
                    className="w-32 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                  >
                    Account Name
                  </label>
                  <input
                    id="be-acc-name"
                    type="text"
                    value={accountName}
                    onChange={(e) => setAccountName(e.target.value)}
                    disabled={isSaving}
                    className="h-7 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                {/* Bank Name */}
                <div className="flex items-center gap-3">
                  <label
                    htmlFor="be-bank-name"
                    className="w-32 shrink-0 text-[12px] font-medium text-[#1e3a8a]"
                  >
                    Bank Name
                  </label>
                  <input
                    id="be-bank-name"
                    type="text"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    disabled={isSaving}
                    className="h-7 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                {/* Current Balance */}
                <div className="flex items-center gap-3">
                  <span className="w-32 shrink-0 text-[12px] font-medium text-[#b91c1c]">
                    Current Balance
                  </span>
                  <div className="flex h-7 w-40 items-center justify-end rounded-sm border border-[#94a3b8] bg-white px-2 text-[12.5px] font-medium text-[#171717]">
                    {isLoadingBalance
                      ? "..."
                      : hasLoadedBalance
                        ? currentBalance.toFixed(2)
                        : ""}
                  </div>
                </div>
              </div>

              {/* Section 2: Tab-Specific Transaction Controls */}
              {activeTab === "deposits" && (
                <div className="flex flex-col gap-4 border-b border-[#94a3b8] bg-[#f4f4f6] px-6 py-3 sm:flex-row sm:items-stretch">
                  {/* Left Box: Mode Of Deposit */}
                  <div className="flex w-full shrink-0 flex-col rounded-sm border border-[#d4d4d8] bg-white px-4 py-2.5 sm:w-40">
                    <span className="mb-2 text-[11.5px] font-medium text-[#be185d]">
                      Mode Of Deposit
                    </span>
                    <div className="space-y-2 text-[12.5px] font-medium text-[#15803d]">
                      {(["Cash", "RTGS"] as const).map((opt) => (
                        <label
                          key={opt}
                          className="flex cursor-pointer items-center gap-2"
                        >
                          <input
                            type="radio"
                            name="depositMode"
                            value={opt}
                            checked={mode === opt}
                            onChange={() => setMode(opt)}
                            disabled={isSaving}
                            className="h-3.5 w-3.5 accent-[#15803d]"
                          />
                          <span>{opt}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Right Fields */}
                  <div className="flex-1 space-y-2">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-[2px] border ${theme.accentSquare}`}
                      />
                      <label
                        htmlFor="be-dep-amount"
                        className="w-32 shrink-0 text-[12px] font-medium text-[#171717]"
                      >
                        Amount <span className="text-[#dc2626]">*</span>
                      </label>
                      <NumberInput
                        id="be-dep-amount"
                        maxDecimals={2}
                        value={amount}
                        onValueChange={setAmount}
                        placeholder=""
                        disabled={isSaving}
                        className="h-7 w-32 rounded-sm border border-[#94a3b8] bg-white px-2 text-right text-[12.5px] font-medium text-[#171717] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>

                    <div className="flex items-center gap-2.5">
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-[2px] border ${theme.accentSquare}`}
                      />
                      <label
                        htmlFor="be-dep-cheque-no"
                        className="w-32 shrink-0 text-[12px] font-medium text-[#171717]"
                      >
                        Cheque \ DD No.
                      </label>
                      <input
                        id="be-dep-cheque-no"
                        type="text"
                        value={chequeNo}
                        onChange={(e) => setChequeNo(e.target.value)}
                        disabled={isSaving}
                        className="h-7 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>

                    <div className="flex items-center gap-2.5">
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-[2px] border ${theme.accentSquare}`}
                      />
                      <label
                        htmlFor="be-dep-cheque-date"
                        className="w-32 shrink-0 text-[12px] font-medium text-[#171717]"
                      >
                        Cheque Date
                      </label>
                      <div className="w-36">
                        <CustomDatePicker
                          id="be-dep-cheque-date"
                          ariaLabel="Cheque Date"
                          value={chequeDate}
                          onChange={setChequeDate}
                          placeholder="Select date"
                          compact
                          disabled={isSaving}
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-[2px] border ${theme.accentSquare}`}
                      />
                      <label
                        htmlFor="be-dep-drawn-bank"
                        className="w-32 shrink-0 text-[12px] font-medium text-[#171717]"
                      >
                        Bank Name
                      </label>
                      <input
                        id="be-dep-drawn-bank"
                        type="text"
                        value={drawnBankName}
                        onChange={(e) => setDrawnBankName(e.target.value)}
                        placeholder="Cheque / Source Bank"
                        disabled={isSaving}
                        className="h-7 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "withdrawals" && (
                <div className="space-y-2 border-b border-[#94a3b8] bg-[#f4f4f6] px-6 py-3">
                  {/* Mode of Draw */}
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-[2px] border ${theme.accentSquare}`}
                    />
                    <span className="w-28 shrink-0 text-[12px] font-medium text-[#171717]">
                      Mode of Draw
                    </span>
                    <div className="flex items-center gap-4 rounded-sm border border-[#d4d4d8] bg-white px-3 py-1 text-[12px] font-medium text-[#2563eb]">
                      {(["Cash", "RTGS"] as const).map((opt) => (
                        <label
                          key={opt}
                          className="flex cursor-pointer items-center gap-1.5"
                        >
                          <input
                            type="radio"
                            name="drawMode"
                            value={opt}
                            checked={mode === opt}
                            onChange={() => setMode(opt)}
                            disabled={isSaving}
                            className="h-3.5 w-3.5 accent-[#2563eb]"
                          />
                          <span>{opt}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Amount */}
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-[2px] border ${theme.accentSquare}`}
                    />
                    <label
                      htmlFor="be-wdr-amount"
                      className="w-28 shrink-0 text-[12px] font-medium text-[#171717]"
                    >
                      Amount <span className="text-[#dc2626]">*</span>
                    </label>
                    <NumberInput
                      id="be-wdr-amount"
                      maxDecimals={2}
                      value={amount}
                      onValueChange={setAmount}
                      placeholder=""
                      disabled={isSaving}
                      className="h-7 w-32 rounded-sm border border-[#94a3b8] bg-white px-2 text-right text-[12.5px] font-medium text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* Cheque No. */}
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-[2px] border ${theme.accentSquare}`}
                    />
                    <label
                      htmlFor="be-wdr-cheque-no"
                      className="w-28 shrink-0 text-[12px] font-medium text-[#171717]"
                    >
                      Cheque No.
                    </label>
                    <input
                      id="be-wdr-cheque-no"
                      type="text"
                      value={chequeNo}
                      onChange={(e) => setChequeNo(e.target.value)}
                      disabled={isSaving}
                      className="h-7 w-52 rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>

                  {/* Cheque Date */}
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-[2px] border ${theme.accentSquare}`}
                    />
                    <label
                      htmlFor="be-wdr-cheque-date"
                      className="w-28 shrink-0 text-[12px] font-medium text-[#171717]"
                    >
                      Cheque Date
                    </label>
                    <div className="w-36">
                      <CustomDatePicker
                        id="be-wdr-cheque-date"
                        ariaLabel="Withdrawal Cheque Date"
                        value={chequeDate}
                        onChange={setChequeDate}
                        placeholder="Select date"
                        compact
                        disabled={isSaving}
                      />
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "charges" && (
                <div className="flex flex-col gap-5 border-b border-[#94a3b8] bg-[#f4f4f6] px-6 py-4 sm:flex-row sm:items-center">
                  {/* Left Box: Type Of Charge */}
                  <div className="flex w-full shrink-0 flex-col rounded-sm border border-[#d4d4d8] bg-white px-4 py-2.5 sm:w-40">
                    <span className="mb-2 text-[11.5px] font-medium text-[#7e22ce]">
                      Type Of Charge
                    </span>
                    <div className="space-y-2 text-[12.5px] font-medium text-[#0284c7]">
                      {(
                        [
                          { val: "Deposit", label: "Deposit" },
                          { val: "Withdraw", label: "With Draw" },
                        ] as const
                      ).map((opt) => (
                        <label
                          key={opt.val}
                          className="flex cursor-pointer items-center gap-2"
                        >
                          <input
                            type="radio"
                            name="chargeType"
                            value={opt.val}
                            checked={chargeType === opt.val}
                            onChange={() => setChargeType(opt.val)}
                            disabled={isSaving}
                            className="h-3.5 w-3.5 accent-[#0284c7]"
                          />
                          <span>{opt.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Right Amount */}
                  <div className="flex flex-1 items-center gap-3">
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-[2px] border ${theme.accentSquare}`}
                    />
                    <label
                      htmlFor="be-chg-amount"
                      className="w-20 shrink-0 text-[12px] font-medium text-[#171717]"
                    >
                      Amount <span className="text-[#dc2626]">*</span>
                    </label>
                    <NumberInput
                      id="be-chg-amount"
                      maxDecimals={2}
                      value={amount}
                      onValueChange={setAmount}
                      placeholder=""
                      disabled={isSaving}
                      className="h-7 w-40 rounded-sm border border-[#94a3b8] bg-white px-2 text-right text-[12.5px] font-medium text-[#171717] focus:border-[#18a957] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* Section 3: Narration / Particulars & Total Balance */}
              <div className="space-y-2 border-b border-[#64748b] bg-[#f4f4f6] px-6 py-3">
                <div className="flex items-center gap-3">
                  <label
                    htmlFor="be-particulars"
                    className="w-32 shrink-0 text-[12px] font-medium text-[#171717]"
                  >
                    {activeTab === "charges" ? "Particulars" : "Narration"}
                  </label>
                  <input
                    id="be-particulars"
                    type="text"
                    value={particulars}
                    onChange={(e) => setParticulars(e.target.value)}
                    placeholder={
                      activeTab === "charges"
                        ? "e.g. SMS / NEFT / Bank Service Charges"
                        : "Enter remarks..."
                    }
                    disabled={isSaving}
                    className="h-7 min-w-0 flex-1 rounded-sm border border-[#94a3b8] bg-white px-2 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-3">
                  <span className="w-32 shrink-0 text-[12px] font-medium text-[#171717]">
                    Total Balance
                  </span>
                  <div className="flex h-7 items-center border-l-2 border-[#64748b] pl-2.5 text-[13px] font-medium text-[#171717]">
                    {hasLoadedBalance || amount.trim()
                      ? totalBalance.toFixed(2)
                      : ""}
                  </div>
                </div>
              </div>

              {/* Card Bottom Footer Strip (Per-Tab Tinted Bar) */}
              <div
                className={`flex items-center justify-end gap-2 px-5 py-2 ${theme.barBg}`}
              >
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex h-7 min-w-[82px] cursor-pointer items-center justify-center rounded-sm border border-[#71717a] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] shadow-2xs transition-colors hover:from-white hover:to-[#e2e8f0] disabled:cursor-not-allowed disabled:opacity-60"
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
                  onClick={() => resetForm(entrySequence)}
                  className="inline-flex h-7 min-w-[82px] cursor-pointer items-center justify-center rounded-sm border border-[#71717a] bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] px-4 text-[12px] font-medium text-[#171717] shadow-2xs transition-colors hover:from-white hover:to-[#e2e8f0] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>

          {/* Subtle Bottom Legend */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748b]">
            <span>
              Cash Deposits &amp; Cash Withdrawals sync automatically with Cash
              Book &amp; Bank Entry Register.
            </span>
            <span>Recent Entries Loaded: {recentEntries.length}</span>
          </div>
        </div>
      </div>

      {/* Recent Bank Entries Lookup Modal */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3"
          role="dialog"
          aria-modal="true"
          aria-labelledby="be-history-title"
        >
          <div className="flex max-h-[82vh] w-full max-w-4xl flex-col overflow-hidden rounded border border-[#64748b] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3.5 py-2 text-white">
              <h2 id="be-history-title" className="text-[13px] font-medium">
                Saved Bank Entries (Latest 60)
              </h2>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-white/30 bg-white/15 text-white hover:bg-white/25"
                aria-label="Close"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="border-b border-[#e2e8f0] bg-[#f8fafc] px-3.5 py-2">
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search by Entry No., Account No., Bank, Type, or Narration..."
                className="h-8 w-full rounded border border-[#cbd5e1] bg-white px-2.5 text-[12px] text-[#171717] focus:border-[#18a957] focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-auto">
              {filteredHistory.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] text-[#64748b]">
                  No Bank Entries found.
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-[12px]">
                  <thead className="sticky top-0 bg-[#bae6fd] text-[#0f172a]">
                    <tr className="border-b border-[#94a3b8]">
                      <th className="px-2.5 py-1.5 font-medium">No</th>
                      <th className="px-2.5 py-1.5 font-medium">Date</th>
                      <th className="px-2.5 py-1.5 font-medium">Type</th>
                      <th className="px-2.5 py-1.5 font-medium">Account No</th>
                      <th className="px-2.5 py-1.5 font-medium">Bank</th>
                      <th className="px-2.5 py-1.5 text-right font-medium">
                        Amount
                      </th>
                      <th className="px-2.5 py-1.5 font-medium">Narration</th>
                      <th className="px-2.5 py-1.5 text-center font-medium">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredHistory.map((item) => (
                      <tr
                        key={item.id}
                        className="border-b border-[#e2e8f0] hover:bg-[#fefce8]"
                      >
                        <td className="px-2.5 py-1.5 font-medium text-[#b91c1c]">
                          {item.entryNo}
                        </td>
                        <td className="px-2.5 py-1.5 text-[#334155]">
                          {formatDateReadable(item.entryDate)}
                        </td>
                        <td className="px-2.5 py-1.5 font-medium text-[#1e3a8a]">
                          {item.txnType}
                        </td>
                        <td className="px-2.5 py-1.5 text-[#334155]">
                          {item.accountNo}
                        </td>
                        <td className="px-2.5 py-1.5 text-[#334155]">
                          {item.bankName || "—"}
                        </td>
                        <td
                          className={`px-2.5 py-1.5 text-right font-medium ${
                            item.credit > 0 ? "text-[#047857]" : "text-[#dc2626]"
                          }`}
                        >
                          {item.amount.toFixed(2)}
                        </td>
                        <td className="max-w-[160px] truncate px-2.5 py-1.5 text-[#475569]">
                          {item.particulars || "—"}
                        </td>
                        <td className="px-2.5 py-1.5">
                          <div className="flex items-center justify-center gap-1.5">
                            <EditActionButton
                              label="Edit Bank Entry"
                              onClick={() => handleLoadForEdit(item)}
                            />
                            <DeleteActionButton
                              label="Delete Bank Entry"
                              onClick={() => {
                                setHistoryOpen(false);
                                setDeleteTarget(item);
                              }}
                            />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Quick Add Bank Account Modal */}
      {addBankOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-bank-title"
        >
          <div className="w-full max-w-md overflow-hidden rounded border border-[#64748b] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#9a4612] bg-gradient-to-r from-[#9f3307] via-[#c76414] to-[#dd8c26] px-3.5 py-2 text-white">
              <h2 id="add-bank-title" className="text-[13px] font-medium">
                Add Bank Account
              </h2>
              <button
                type="button"
                onClick={() => setAddBankOpen(false)}
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-white/30 bg-white/15 text-white hover:bg-white/25"
                aria-label="Close"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            <form onSubmit={handleSaveNewBank} className="space-y-3 p-4 text-[12px]">
              <div>
                <label className="mb-1 block font-medium text-[#171717]">
                  Account No. <span className="text-[#dc2626]">*</span>
                </label>
                <input
                  type="text"
                  value={newBankAccountNo}
                  onChange={(e) => setNewBankAccountNo(e.target.value)}
                  disabled={isSavingBank}
                  className="h-8 w-full rounded border border-[#94a3b8] px-2.5 focus:border-[#18a957] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-[#171717]">
                  Account Name
                </label>
                <input
                  type="text"
                  value={newBankAccountName}
                  onChange={(e) => setNewBankAccountName(e.target.value)}
                  disabled={isSavingBank}
                  className="h-8 w-full rounded border border-[#94a3b8] px-2.5 focus:border-[#18a957] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-[#171717]">
                  Bank Name <span className="text-[#dc2626]">*</span>
                </label>
                <input
                  type="text"
                  value={newBankName}
                  onChange={(e) => setNewBankName(e.target.value)}
                  disabled={isSavingBank}
                  className="h-8 w-full rounded border border-[#94a3b8] px-2.5 focus:border-[#18a957] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block font-medium text-[#171717]">
                    Branch
                  </label>
                  <input
                    type="text"
                    value={newBankBranch}
                    onChange={(e) => setNewBankBranch(e.target.value)}
                    disabled={isSavingBank}
                    className="h-8 w-full rounded border border-[#94a3b8] px-2.5 focus:border-[#18a957] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#171717]">
                    IFSC Code
                  </label>
                  <input
                    type="text"
                    value={newBankIfsc}
                    onChange={(e) => setNewBankIfsc(e.target.value)}
                    disabled={isSavingBank}
                    className="h-8 w-full rounded border border-[#94a3b8] px-2.5 uppercase focus:border-[#18a957] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-[#171717]">
                  Opening Balance
                </label>
                <NumberInput
                  maxDecimals={2}
                  value={newBankOpening}
                  onValueChange={setNewBankOpening}
                  placeholder=""
                  disabled={isSavingBank}
                  className="h-8 w-full rounded border border-[#94a3b8] px-2.5 text-right focus:border-[#18a957] focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddBankOpen(false)}
                  className="h-8 cursor-pointer rounded border border-[#cbd5e1] bg-[#f8fafc] px-3.5 font-medium text-[#334155] hover:bg-[#f1f5f9]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingBank}
                  className="h-8 cursor-pointer rounded bg-[#18a957] px-4 font-medium text-white hover:bg-[#148e49] disabled:opacity-60"
                >
                  {isSavingBank ? "Saving..." : "Save Bank"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Delete Bank Entry"
        description={
          deleteTarget
            ? `Delete Bank Entry #${deleteTarget.entryNo} (${deleteTarget.txnType} · ₹${deleteTarget.amount.toFixed(2)})?`
            : ""
        }
        isDeleting={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </>
  );
}
