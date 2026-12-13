import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth, inMemoryPersistence, setPersistence } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

export async function getFirebaseServices() {
  const config = {
    apiKey: process.env.BUN_PUBLIC_FIREBASE_API_KEY,
    authDomain: process.env.BUN_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.BUN_PUBLIC_FIREBASE_PROJECT_ID,
    appId: process.env.BUN_PUBLIC_FIREBASE_APP_ID,
  };
  const missingConfig = Object.entries(config)
    .filter(([, value]) => !value)
    .map(([key]) => key);
  if (missingConfig.length > 0) {
    throw new Error(`Missing Firebase configuration: ${missingConfig.join(", ")}`);
  }

  const app = getApps().length > 0 ? getApp() : initializeApp(config);
  const auth = getAuth(app);
  await setPersistence(auth, inMemoryPersistence);
  return { auth, db: getFirestore(app) };
}

export type FirebaseServices = Awaited<ReturnType<typeof getFirebaseServices>>;
