"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  RecaptchaVerifier,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  type ConfirmationResult,
  type User,
} from "firebase/auth";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { isAuthPersistenceClosingError } from "@/lib/auth-errors";
import { auth, db } from "@/lib/firebase";
import { isFirebaseConfigured, publicEnv } from "@/lib/env";
import { seedOwnerListings } from "@/lib/listings-store";
import { isOwnerUid } from "@/lib/owner";
import { toE164Phone } from "@/lib/phone";
import type { UserRole } from "@/data/types";

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export type SessionUser = {
  uid: string;
  name: string;
  email: string | null;
  phone: string;
  instagram: string;
  photoUrl: string;
  bannerUrl: string;
  role: UserRole;
};

export type ProfileUpdates = {
  name: string;
  phone: string;
  email: string;
  instagram: string;
};

export type ProfileMediaKind = "photo" | "banner";

export type AuthFlowResult = {
  needsName: boolean;
  needsEmailVerification: boolean;
};

type AuthContextValue = {
  user: SessionUser | null;
  loading: boolean;
  firebaseReady: boolean;
  /** Phone user signed in but has no name/shop name yet. */
  needsName: boolean;
  /** Email/password account that has not confirmed the email yet. */
  needsEmailVerification: boolean;
  signInEmail: (email: string, password: string) => Promise<AuthFlowResult>;
  signUpEmail: (
    name: string,
    email: string,
    password: string,
  ) => Promise<AuthFlowResult>;
  signInGoogle: () => Promise<AuthFlowResult>;
  startPhoneSignIn: (phone: string) => Promise<string>;
  confirmPhoneCode: (code: string) => Promise<AuthFlowResult>;
  completeProfileName: (name: string) => Promise<void>;
  updateAccountProfile: (updates: ProfileUpdates) => Promise<void>;
  updateProfileMedia: (kind: ProfileMediaKind, url: string | null) => Promise<void>;
  resendEmailVerification: () => Promise<void>;
  refreshEmailVerification: () => Promise<boolean>;
  clearPhoneSignIn: () => void;
  signOut: () => Promise<void>;
};

const PHONE_RECAPTCHA_ID = "phone-recaptcha";

let phoneConfirmation: ConfirmationResult | null = null;
let phoneRecaptcha: RecaptchaVerifier | null = null;

function clearPhoneRecaptcha() {
  if (phoneRecaptcha) {
    phoneRecaptcha.clear();
    phoneRecaptcha = null;
  }
}

const AuthContext = createContext<AuthContextValue | null>(null);

function normalizeInstagram(input: string) {
  let handle = input.trim();
  if (!handle) return "";
  handle = handle.replace(/^https?:\/\/(www\.)?instagram\.com\//i, "");
  handle = handle.replace(/\/.*$/, "");
  handle = handle.replace(/^@/, "");
  handle = handle.replace(/[^a-zA-Z0-9._]/g, "");
  return handle.slice(0, 30);
}

function roleFor(uid: string, current?: string): UserRole {
  if (isOwnerUid(uid)) return "admin";
  if (current === "admin" || current === "seller" || current === "buyer") {
    return current;
  }
  return "seller";
}

function profileNeedsName(firebaseUser: User, existingName?: string | null) {
  if (!firebaseUser.phoneNumber) return false;
  const name = String(existingName || firebaseUser.displayName || "").trim();
  return !name || name === "Seller";
}

/** Password accounts must verify email; Google/phone are already verified. */
function profileNeedsEmailVerification(firebaseUser: User) {
  const hasPassword = firebaseUser.providerData.some(
    (provider) => provider.providerId === "password",
  );
  return hasPassword && !firebaseUser.emailVerified;
}

function appOrigin() {
  return publicEnv.appUrl.replace(/\/$/, "") || "https://vendorsgram.com";
}

/** After Firebase applies the oob code, send people here (branded host). */
function verificationContinueUrl() {
  return `${appOrigin()}/?verified=1`;
}

async function sendVerificationFor(firebaseUser: User) {
  // Pair with Firebase Console → Authentication → Templates → Action URL =
  //   https://<host>/auth/action
  // so the email opens our Vendors Gram page instead of firebaseapp.com.
  await sendEmailVerification(firebaseUser, {
    url: verificationContinueUrl(),
    handleCodeInApp: false,
  });
}

function sessionFromAuth(firebaseUser: User): {
  profile: SessionUser;
  needsName: boolean;
  needsEmailVerification: boolean;
} {
  const authPhone = firebaseUser.phoneNumber || "";
  const name = String(firebaseUser.displayName || "").trim();
  const needsName = Boolean(authPhone) && (!name || name === "Seller");
  return {
    profile: {
      uid: firebaseUser.uid,
      name: needsName ? "" : name || "Seller",
      email: firebaseUser.email,
      phone: authPhone,
      instagram: "",
      photoUrl: "",
      bannerUrl: "",
      role: roleFor(firebaseUser.uid),
    },
    needsName,
    needsEmailVerification: profileNeedsEmailVerification(firebaseUser),
  };
}

async function ensureProfile(firebaseUser: User): Promise<{
  profile: SessionUser;
  needsName: boolean;
  needsEmailVerification: boolean;
}> {
  const needsEmailVerification = profileNeedsEmailVerification(firebaseUser);
  if (!db) {
    const fallback = sessionFromAuth(firebaseUser);
    return { ...fallback, needsEmailVerification };
  }

  try {
    const authPhone = firebaseUser.phoneNumber || "";
    const ref = doc(db, "users", firebaseUser.uid);
    const snap = await getDoc(ref);
    const existing = snap.exists() ? snap.data() : null;
    const role = roleFor(firebaseUser.uid, existing?.role);
    const needsName = profileNeedsName(firebaseUser, existing?.name);
    // Prefer Auth displayName over a raced placeholder write ("Seller") during signup.
    const existingName = String(existing?.name || "").trim();
    const authName = String(firebaseUser.displayName || "").trim();
    const name = needsName
      ? ""
      : (existingName && existingName !== "Seller" ? existingName : "") ||
        authName ||
        existingName ||
        "Seller";

    const profile: SessionUser = {
      uid: firebaseUser.uid,
      name,
      email: (existing?.email as string | null | undefined) ?? firebaseUser.email,
      phone: String(existing?.phone || authPhone || ""),
      instagram: normalizeInstagram(String(existing?.instagram || "")),
      photoUrl: String(existing?.photoUrl || "").trim(),
      bannerUrl: String(existing?.bannerUrl || "").trim(),
      role,
    };

    await setDoc(
      ref,
      {
        ...(needsName ? {} : { name: profile.name }),
        email: profile.email,
        phone: profile.phone,
        instagram: profile.instagram || null,
        role: profile.role,
        emailVerified: firebaseUser.emailVerified,
        updatedAt: serverTimestamp(),
        ...(snap.exists() ? {} : { createdAt: serverTimestamp() }),
      },
      { merge: true },
    );

    // Don't seed marketplace data until email (if required) and name are done.
    if (!needsName && !needsEmailVerification && isOwnerUid(profile.uid)) {
      await seedOwnerListings(profile).catch((error) => {
        console.error("Could not seed listings", error);
      });
    }

    return { profile, needsName, needsEmailVerification };
  } catch (error) {
    // Auth succeeded; don't leave the app signed-out if profile sync fails.
    console.error("Could not sync user profile", error);
    return sessionFromAuth(firebaseUser);
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsName, setNeedsName] = useState(false);
  const [needsEmailVerification, setNeedsEmailVerification] = useState(false);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setUser(null);
      setNeedsName(false);
      setNeedsEmailVerification(false);
      setLoading(false);
      return;
    }

    return onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        setUser(null);
        setNeedsName(false);
        setNeedsEmailVerification(false);
        setLoading(false);
        return;
      }
      // Keep guards (AccountShell) waiting while the Firestore profile loads.
      setLoading(true);
      try {
        const result = await ensureProfile(firebaseUser);
        setUser(result.profile);
        setNeedsName(result.needsName);
        setNeedsEmailVerification(result.needsEmailVerification);
      } finally {
        setLoading(false);
      }
    });
  }, []);

  const applySession = useCallback(async (firebaseUser: User) => {
    setLoading(true);
    try {
      const result = await ensureProfile(firebaseUser);
      setUser(result.profile);
      setNeedsName(result.needsName);
      setNeedsEmailVerification(result.needsEmailVerification);
      return result;
    } finally {
      setLoading(false);
    }
  }, []);

  const signInEmail = useCallback(
    async (email: string, password: string) => {
      if (!auth) throw new Error("Firebase is not configured yet.");
      const cred = await signInWithEmailAndPassword(auth, email, password);
      const result = await applySession(cred.user);
      return {
        needsName: result.needsName,
        needsEmailVerification: result.needsEmailVerification,
      };
    },
    [applySession],
  );

  const signUpEmail = useCallback(
    async (name: string, email: string, password: string) => {
      if (!auth) throw new Error("Firebase is not configured yet.");
      const trimmed = name.trim();
      if (trimmed.length < 2) throw new Error("Enter your name or shop name.");

      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(cred.user, { displayName: trimmed });

      // Write the chosen name immediately so onAuthStateChanged can't leave "Seller".
      if (db) {
        await setDoc(
          doc(db, "users", cred.user.uid),
          {
            name: trimmed,
            email: cred.user.email,
            phone: cred.user.phoneNumber || "",
            role: roleFor(cred.user.uid),
            emailVerified: false,
            updatedAt: serverTimestamp(),
            createdAt: serverTimestamp(),
          },
          { merge: true },
        );
      }

      try {
        await sendVerificationFor(cred.user);
      } catch (error) {
        console.error("Could not send verification email", error);
        // Account exists; still block until verified — user can resend.
      }

      const result = await applySession(cred.user);
      return {
        needsName: result.needsName,
        needsEmailVerification: result.needsEmailVerification,
      };
    },
    [applySession],
  );

  const signInGoogle = useCallback(async () => {
    if (!auth) throw new Error("Firebase is not configured yet.");
    const provider = new GoogleAuthProvider();
    let cred;
    try {
      cred = await signInWithPopup(auth, provider);
    } catch (error) {
      // Auth IndexedDB can race when the Google popup hides this tab; one retry usually works.
      if (!isAuthPersistenceClosingError(error)) throw error;
      await sleep(400);
      cred = await signInWithPopup(auth, provider);
    }
    const result = await applySession(cred.user);
    return {
      needsName: result.needsName,
      needsEmailVerification: result.needsEmailVerification,
    };
  }, [applySession]);

  const clearPhoneSignIn = useCallback(() => {
    phoneConfirmation = null;
    clearPhoneRecaptcha();
  }, []);

  const startPhoneSignIn = useCallback(async (phone: string) => {
    if (!auth) throw new Error("Firebase is not configured yet.");
    if (typeof window === "undefined") {
      throw new Error("Phone sign-in only works in the browser.");
    }

    const e164 = toE164Phone(phone);
    clearPhoneRecaptcha();
    phoneConfirmation = null;

    phoneRecaptcha = new RecaptchaVerifier(auth, PHONE_RECAPTCHA_ID, {
      size: "invisible",
    });

    try {
      phoneConfirmation = await signInWithPhoneNumber(auth, e164, phoneRecaptcha);
      return e164;
    } catch (error) {
      clearPhoneRecaptcha();
      phoneConfirmation = null;
      throw error;
    }
  }, []);

  const confirmPhoneCode = useCallback(async (code: string) => {
    if (!phoneConfirmation) {
      throw new Error("Request a verification code first.");
    }
    const trimmed = code.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      throw new Error("Enter the 6-digit code from SMS.");
    }
    const cred = await phoneConfirmation.confirm(trimmed);
    phoneConfirmation = null;
    clearPhoneRecaptcha();

    const result = await applySession(cred.user);
    return {
      needsName: result.needsName,
      needsEmailVerification: result.needsEmailVerification,
    };
  }, [applySession]);

  const completeProfileName = useCallback(async (rawName: string) => {
    if (!auth?.currentUser) throw new Error("Sign in again to finish your profile.");
    const name = rawName.trim();
    if (name.length < 2) throw new Error("Enter your name or shop name.");

    await updateProfile(auth.currentUser, { displayName: name });

    if (db) {
      await setDoc(
        doc(db, "users", auth.currentUser.uid),
        {
          name,
          phone: auth.currentUser.phoneNumber || "",
          email: auth.currentUser.email,
          emailVerified: auth.currentUser.emailVerified,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    }

    setUser((current) =>
      current
        ? { ...current, name, phone: auth!.currentUser!.phoneNumber || current.phone }
        : {
            uid: auth!.currentUser!.uid,
            name,
            email: auth!.currentUser!.email,
            phone: auth!.currentUser!.phoneNumber || "",
            instagram: "",
            photoUrl: "",
            bannerUrl: "",
            role: roleFor(auth!.currentUser!.uid),
          },
    );
    setNeedsName(false);

    const stillNeedsEmail = profileNeedsEmailVerification(auth.currentUser);
    setNeedsEmailVerification(stillNeedsEmail);

    if (!stillNeedsEmail && isOwnerUid(auth.currentUser.uid)) {
      const profile: SessionUser = {
        uid: auth.currentUser.uid,
        name,
        email: auth.currentUser.email,
        phone: auth.currentUser.phoneNumber || "",
        instagram: "",
        photoUrl: "",
        bannerUrl: "",
        role: roleFor(auth.currentUser.uid),
      };
      await seedOwnerListings(profile).catch((error) => {
        console.error("Could not seed listings", error);
      });
    }
  }, []);

  const resendEmailVerification = useCallback(async () => {
    if (!auth?.currentUser) throw new Error("Sign in again to resend the email.");
    if (!profileNeedsEmailVerification(auth.currentUser)) {
      setNeedsEmailVerification(false);
      return;
    }
    await sendVerificationFor(auth.currentUser);
  }, []);

  const refreshEmailVerification = useCallback(async () => {
    if (!auth?.currentUser) throw new Error("Sign in again to check verification.");
    await auth.currentUser.reload();
    const result = await applySession(auth.currentUser);
    return !result.needsEmailVerification;
  }, [applySession]);

  const updateAccountProfile = useCallback(async (updates: ProfileUpdates) => {
    if (!auth?.currentUser || !db) {
      throw new Error("Sign in again to update your profile.");
    }

    const name = updates.name.trim();
    if (name.length < 2) throw new Error("Enter your name or shop name.");

    let phone = updates.phone.trim();
    if (phone) {
      phone = toE164Phone(phone);
    }

    const email = updates.email.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error("That email does not look right.");
    }

    const instagram = normalizeInstagram(updates.instagram);

    await updateProfile(auth.currentUser, { displayName: name });

    await setDoc(
      doc(db, "users", auth.currentUser.uid),
      {
        name,
        phone,
        email: email || null,
        instagram: instagram || null,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );

    setUser((current) =>
      current
        ? {
            ...current,
            name,
            phone,
            email: email || null,
            instagram,
          }
        : null,
    );
    setNeedsName(false);
  }, []);

  const updateProfileMedia = useCallback(
    async (kind: ProfileMediaKind, url: string | null) => {
      if (!auth?.currentUser || !db) {
        throw new Error("Sign in again to update your photos.");
      }
      const field = kind === "photo" ? "photoUrl" : "bannerUrl";
      const next = (url || "").trim() || null;
      await setDoc(
        doc(db, "users", auth.currentUser.uid),
        {
          [field]: next,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      setUser((current) =>
        current
          ? {
              ...current,
              [field]: next || "",
            }
          : null,
      );
    },
    [],
  );

  const signOut = useCallback(async () => {
    clearPhoneSignIn();
    if (auth) await firebaseSignOut(auth);
    setUser(null);
    setNeedsName(false);
    setNeedsEmailVerification(false);
  }, [clearPhoneSignIn]);

  const value = useMemo(
    () => ({
      user,
      loading,
      firebaseReady: isFirebaseConfigured,
      needsName,
      needsEmailVerification,
      signInEmail,
      signUpEmail,
      signInGoogle,
      startPhoneSignIn,
      confirmPhoneCode,
      completeProfileName,
      updateAccountProfile,
      updateProfileMedia,
      resendEmailVerification,
      refreshEmailVerification,
      clearPhoneSignIn,
      signOut,
    }),
    [
      user,
      loading,
      needsName,
      needsEmailVerification,
      signInEmail,
      signUpEmail,
      signInGoogle,
      startPhoneSignIn,
      confirmPhoneCode,
      completeProfileName,
      updateAccountProfile,
      updateProfileMedia,
      resendEmailVerification,
      refreshEmailVerification,
      clearPhoneSignIn,
      signOut,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
