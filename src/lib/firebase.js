import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

/*
 * The Firebase web config is a public identifier, not a secret — it ships in
 * every browser bundle by design. What protects the data is firestore.rules
 * plus the custom claims minted by api/session.js. Never put anything
 * genuinely secret in here.
 */
const firebaseConfig = {
  apiKey: process.env.REACT_APP_FIREBASE_API_KEY || "AIzaSyCWQ_BA24ALVPbRaqSZ1X-Ig7zqzQtf7Zk",
  authDomain: process.env.REACT_APP_FIREBASE_AUTH_DOMAIN || "indexed-lms.firebaseapp.com",
  projectId: process.env.REACT_APP_FIREBASE_PROJECT_ID || "indexed-lms",
  storageBucket: process.env.REACT_APP_FIREBASE_STORAGE_BUCKET || "indexed-lms.firebasestorage.app",
  messagingSenderId: process.env.REACT_APP_FIREBASE_SENDER_ID || "726933562822",
  appId: process.env.REACT_APP_FIREBASE_APP_ID || "1:726933562822:web:0207aeb57ad7852ad6bec7",
};

export const firebaseApp = initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);

/** Workspace domain shown on the sign-in screen and passed to Google as a hint. */
export const WORKSPACE_DOMAIN = process.env.REACT_APP_WORKSPACE_DOMAIN || "joinindexed.com";

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ hd: WORKSPACE_DOMAIN, prompt: "select_account" });
