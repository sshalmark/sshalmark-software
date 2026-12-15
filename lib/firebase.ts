import {
  deleteApp,
  getApp,
  getApps,
  initializeApp,
  type FirebaseOptions,
} from "firebase/app";
import {
  createUserWithEmailAndPassword,
  getAuth,
  signOut,
} from "firebase/auth";
import { getFirestore } from "firebase/firestore";

const firebaseConfig: FirebaseOptions = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
};

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const db = getFirestore(app);
export const auth = getAuth(app);

/**
 * Creates a Firebase Auth email/password user in an isolated temporary app instance
 * so the currently signed-in Super Admin or Admin session is never replaced.
 */
export async function createSecondaryAuthUser(
  email: string,
  password: string
): Promise<{ uid: string }> {
  const tempName = `user-create-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  const tempApp = initializeApp(firebaseConfig, tempName);
  const tempAuth = getAuth(tempApp);
  try {
    const credential = await createUserWithEmailAndPassword(
      tempAuth,
      email.trim(),
      password
    );
    return { uid: credential.user.uid };
  } finally {
    try {
      await signOut(tempAuth);
    } catch {
      // Ignore cleanup signout error
    }
    try {
      await deleteApp(tempApp);
    } catch {
      // Ignore cleanup deleteApp error
    }
  }
}
