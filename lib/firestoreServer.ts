import {
  addDoc,
  deleteDoc,
  getCountFromServer,
  getDocFromServer,
  getDocsFromServer,
  runTransaction,
  setDoc,
  updateDoc,
  writeBatch,
  type CollectionReference,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Query,
  type QuerySnapshot,
  type SetOptions,
  type Transaction,
  type UpdateData,
  type WithFieldValue,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { measureAsync } from "@/lib/perf";

/**
 * Server-only Firestore collection/query read.
 * Explicitly bypasses local/persistent SDK caches so every read returns fresh server data.
 */
export function serverGetDocs<T = DocumentData>(
  q: Query<T>,
  label = "query"
): Promise<QuerySnapshot<T>> {
  return measureAsync(
    "firestore.readDocs",
    label,
    "server",
    () => getDocsFromServer(q),
    (snap) => snap.size
  );
}

/**
 * Server-only Firestore document read.
 * Explicitly bypasses local/persistent SDK caches so every read returns fresh server data.
 */
export function serverGetDoc<T = DocumentData>(
  ref: DocumentReference<T>,
  label = ref.path
): Promise<DocumentSnapshot<T>> {
  return measureAsync(
    "firestore.readDoc",
    label,
    "server",
    () => getDocFromServer(ref),
    (snap) => (snap.exists() ? 1 : 0)
  );
}

/**
 * Server-side aggregation count without downloading matching documents.
 */
export function serverGetCount<T = DocumentData>(
  q: Query<T>,
  label = "count"
) {
  return measureAsync("firestore.count", label, "server", () =>
    getCountFromServer(q)
  );
}

export function serverAddDoc<T = DocumentData>(
  ref: CollectionReference<T>,
  data: WithFieldValue<T>,
  label = ref.path
): Promise<DocumentReference<T>> {
  return measureAsync("firestore.addDoc", label, "server", () =>
    addDoc(ref, data)
  );
}

export function serverSetDoc<T = DocumentData>(
  ref: DocumentReference<T>,
  data: WithFieldValue<T>,
  options?: SetOptions,
  label = ref.path
): Promise<void> {
  return measureAsync("firestore.setDoc", label, "server", () =>
    options ? setDoc(ref, data, options) : setDoc(ref, data)
  );
}

export function serverUpdateDoc<T extends DocumentData = DocumentData>(
  ref: DocumentReference<T>,
  data: UpdateData<T>,
  label = ref.path
): Promise<void> {
  return measureAsync("firestore.updateDoc", label, "server", () =>
    updateDoc(ref, data)
  );
}

export function serverDeleteDoc<T = DocumentData>(
  ref: DocumentReference<T>,
  label = ref.path
): Promise<void> {
  return measureAsync("firestore.deleteDoc", label, "server", () =>
    deleteDoc(ref)
  );
}

export function createWriteBatch() {
  return writeBatch(db);
}

export function serverRunTransaction<T>(
  updateFn: (transaction: Transaction) => Promise<T>,
  label = "transaction"
): Promise<T> {
  return measureAsync("firestore.transaction", label, "server", () =>
    runTransaction(db, updateFn)
  );
}
