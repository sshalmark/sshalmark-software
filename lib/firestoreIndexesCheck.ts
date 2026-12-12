import {
  collection,
  limit,
  orderBy,
  query,
  where,
  type Query,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { serverGetDocs } from "@/lib/firestoreServer";

export interface IndexProbeSpec {
  id: string;
  collectionName: string;
  fieldsSummary: string;
  usedFor: string;
  buildQuery: () => Query;
}

export interface IndexProbeResult {
  id: string;
  collectionName: string;
  fieldsSummary: string;
  usedFor: string;
  status: "ready" | "missing" | "error";
  createUrl?: string;
  errorMessage?: string;
}

const INDEX_PROBES: IndexProbeSpec[] = [
  {
    id: "hb-party-asc",
    collectionName: "hallmarkingBills",
    fieldsSummary: "partyId ASC, billDate ASC",
    usedFor: "Customer Ledger (date cutoff)",
    buildQuery: () =>
      query(
        collection(db, "hallmarkingBills"),
        where("partyId", "==", "__probe__"),
        where("billDate", "<=", "2099-12-31"),
        orderBy("billDate", "asc"),
        limit(1)
      ),
  },
  {
    id: "hb-party-desc",
    collectionName: "hallmarkingBills",
    fieldsSummary: "partyId ASC, billDate DESC",
    usedFor: "Hallmarking Bill Reg. (Customer + Date)",
    buildQuery: () =>
      query(
        collection(db, "hallmarkingBills"),
        where("partyId", "==", "__probe__"),
        where("billDate", ">=", "2000-01-01"),
        orderBy("billDate", "desc"),
        limit(1)
      ),
  },
  {
    id: "tc-party-asc",
    collectionName: "testCertificateBills",
    fieldsSummary: "partyId ASC, billDate ASC",
    usedFor: "Customer Ledger (date cutoff)",
    buildQuery: () =>
      query(
        collection(db, "testCertificateBills"),
        where("partyId", "==", "__probe__"),
        where("billDate", "<=", "2099-12-31"),
        orderBy("billDate", "asc"),
        limit(1)
      ),
  },
  {
    id: "tc-party-desc",
    collectionName: "testCertificateBills",
    fieldsSummary: "partyId ASC, billDate DESC",
    usedFor: "Test Certificate Bill Reg. (Customer + Date)",
    buildQuery: () =>
      query(
        collection(db, "testCertificateBills"),
        where("partyId", "==", "__probe__"),
        where("billDate", ">=", "2000-01-01"),
        orderBy("billDate", "desc"),
        limit(1)
      ),
  },
  {
    id: "cb-cust-asc",
    collectionName: "cashBills",
    fieldsSummary: "customerId ASC, billDate ASC",
    usedFor: "Customer & Cash Customer Ledger",
    buildQuery: () =>
      query(
        collection(db, "cashBills"),
        where("customerId", "==", "__probe__"),
        where("billDate", "<=", "2099-12-31"),
        orderBy("billDate", "asc"),
        limit(1)
      ),
  },
  {
    id: "cb-cust-desc",
    collectionName: "cashBills",
    fieldsSummary: "customerId ASC, billDate DESC",
    usedFor: "Cash Bill Register (Customer + Date)",
    buildQuery: () =>
      query(
        collection(db, "cashBills"),
        where("customerId", "==", "__probe__"),
        where("billDate", ">=", "2000-01-01"),
        orderBy("billDate", "desc"),
        limit(1)
      ),
  },
  {
    id: "cb-type-desc",
    collectionName: "cashBills",
    fieldsSummary: "paymentType ASC, billDate DESC",
    usedFor: "Cash Bill Register (Bill Type + Date)",
    buildQuery: () =>
      query(
        collection(db, "cashBills"),
        where("paymentType", "==", "Cash"),
        where("billDate", ">=", "2000-01-01"),
        orderBy("billDate", "desc"),
        limit(1)
      ),
  },
  {
    id: "cb-cust-type-desc",
    collectionName: "cashBills",
    fieldsSummary: "customerId ASC, paymentType ASC, billDate DESC",
    usedFor: "Cash Bill Register (Customer + Bill Type + Date)",
    buildQuery: () =>
      query(
        collection(db, "cashBills"),
        where("customerId", "==", "__probe__"),
        where("paymentType", "==", "Cash"),
        where("billDate", ">=", "2000-01-01"),
        orderBy("billDate", "desc"),
        limit(1)
      ),
  },
  {
    id: "rc-ledger-asc",
    collectionName: "receipts",
    fieldsSummary: "ledgerId ASC, entryDate ASC",
    usedFor: "Customer Ledger (date cutoff)",
    buildQuery: () =>
      query(
        collection(db, "receipts"),
        where("ledgerId", "==", "__probe__"),
        where("entryDate", "<=", "2099-12-31"),
        orderBy("entryDate", "asc"),
        limit(1)
      ),
  },
  {
    id: "rc-ledger-desc",
    collectionName: "receipts",
    fieldsSummary: "ledgerId ASC, entryDate DESC",
    usedFor: "Receipt Register (Ledger + Date)",
    buildQuery: () =>
      query(
        collection(db, "receipts"),
        where("ledgerId", "==", "__probe__"),
        where("entryDate", ">=", "2000-01-01"),
        orderBy("entryDate", "desc"),
        limit(1)
      ),
  },
  {
    id: "rc-group-desc",
    collectionName: "receipts",
    fieldsSummary: "groupName ASC, entryDate DESC",
    usedFor: "Receipt Register (Group + Date)",
    buildQuery: () =>
      query(
        collection(db, "receipts"),
        where("groupName", "==", "Customer"),
        where("entryDate", ">=", "2000-01-01"),
        orderBy("entryDate", "desc"),
        limit(1)
      ),
  },
  {
    id: "rc-group-ledger-desc",
    collectionName: "receipts",
    fieldsSummary: "groupName ASC, ledgerId ASC, entryDate DESC",
    usedFor: "Receipt Register (Group + Ledger + Date)",
    buildQuery: () =>
      query(
        collection(db, "receipts"),
        where("groupName", "==", "Customer"),
        where("ledgerId", "==", "__probe__"),
        where("entryDate", ">=", "2000-01-01"),
        orderBy("entryDate", "desc"),
        limit(1)
      ),
  },
  {
    id: "cr-cust-asc",
    collectionName: "cashReceipts",
    fieldsSummary: "customerId ASC, entryDate ASC",
    usedFor: "Cash Customer Ledger (date cutoff)",
    buildQuery: () =>
      query(
        collection(db, "cashReceipts"),
        where("customerId", "==", "__probe__"),
        where("entryDate", "<=", "2099-12-31"),
        orderBy("entryDate", "asc"),
        limit(1)
      ),
  },
  {
    id: "cr-cust-desc",
    collectionName: "cashReceipts",
    fieldsSummary: "customerId ASC, entryDate DESC",
    usedFor: "Cash Receipt Queries (Customer + Date)",
    buildQuery: () =>
      query(
        collection(db, "cashReceipts"),
        where("customerId", "==", "__probe__"),
        where("entryDate", ">=", "2000-01-01"),
        orderBy("entryDate", "desc"),
        limit(1)
      ),
  },
  {
    id: "cust-cat-name",
    collectionName: "customers",
    fieldsSummary: "category ASC, name ASC",
    usedFor: "Customer Category Sorted Lookup",
    buildQuery: () =>
      query(
        collection(db, "customers"),
        where("category", "==", "Customer"),
        orderBy("name", "asc"),
        limit(1)
      ),
  },
];

export async function checkAllFirestoreIndexes(): Promise<IndexProbeResult[]> {
  return Promise.all(
    INDEX_PROBES.map(async (spec): Promise<IndexProbeResult> => {
      try {
        await serverGetDocs(spec.buildQuery(), `indexProbe:${spec.id}`);
        return {
          id: spec.id,
          collectionName: spec.collectionName,
          fieldsSummary: spec.fieldsSummary,
          usedFor: spec.usedFor,
          status: "ready",
        };
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Unknown Firestore error.";
        const urlMatch = message.match(/https:\/\/[^\s)"']+/);
        const createUrl = urlMatch?.[0];
        const isMissing =
          Boolean(createUrl) ||
          message.toLowerCase().includes("requires an index");

        return {
          id: spec.id,
          collectionName: spec.collectionName,
          fieldsSummary: spec.fieldsSummary,
          usedFor: spec.usedFor,
          status: isMissing ? "missing" : "error",
          createUrl,
          errorMessage: message,
        };
      }
    })
  );
}
