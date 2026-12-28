import React, { createContext, useContext, useEffect, useState } from "react";
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  GoogleAuthProvider,
  FacebookAuthProvider,
  TwitterAuthProvider,
  OAuthProvider,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  EmailAuthProvider,
  linkWithCredential,
  updatePassword,
  updateProfile,
  signOut
} from "firebase/auth";
import type { AuthProvider as FirebaseAuthProvider, User } from "firebase/auth";
import { auth, isDemoMode, setDemoCurrentUser } from "../config/firebase";
import { clearUserDataCache } from "../utils/notesCache";

export const SOCIAL_AUTH_CONFIG = {
  google: true,
  facebook: true,
  linkedin: import.meta.env.VITE_ENABLE_LINKEDIN_AUTH === "true",
};

interface AuthContextType {
  user: User | null;
  loading: boolean;
  loginWithGoogle: () => Promise<void>;
  loginWithFacebook: () => Promise<void>;
  loginWithLinkedIn: () => Promise<void>;
  loginWithTwitter: () => Promise<void>;
  loginWithEmail: (email: string, pass: string) => Promise<void>;
  signUpWithEmail: (email: string, pass: string, name?: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  linkOrUpdatePassword: (newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function isStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

async function signInWithProviderSmart(provider: FirebaseAuthProvider): Promise<void> {
  if (isStandalonePwa()) {
    // W trybie PWA (zwłaszcza iOS standalone) okna popup są blokowane lub nie zwracają tokenu
    await signInWithRedirect(auth, provider);
    return;
  }
  try {
    await signInWithPopup(auth, provider);
  } catch (err: any) {
    if (
      err?.code === "auth/popup-blocked" ||
      err?.code === "auth/operation-not-supported-in-this-environment"
    ) {
      await signInWithRedirect(auth, provider);
      return;
    }
    throw err;
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    if (isDemoMode) {
      const mockUserSession = localStorage.getItem("mock_user_session");
      if (mockUserSession) {
        try {
          const parsed = JSON.parse(mockUserSession);
          parsed.getIdToken = async () => "mock-jwt-token-123";
          setUser(parsed);
          setDemoCurrentUser(parsed);
        } catch (e) {
          localStorage.removeItem("mock_user_session");
        }
      }
      setLoading(false);
      return;
    }

    getRedirectResult(auth).catch((err) => {
      console.error("Błąd powrotu z logowania redirect:", err);
    });

    const unsubscribe = onAuthStateChanged(
      auth,
      (currentUser) => {
        setUser(currentUser);
        setLoading(false);
      },
      (err) => {
        console.error("Błąd inicjalizacji Firebase Auth:", err);
        setLoading(false);
      }
    );
    return unsubscribe;
  }, []);

  const handleDemoLogin = (providerName: string, emailStr?: string, nameStr?: string) => {
    const mockUser = {
      uid: `mock-user-${Date.now()}`,
      email: emailStr || `demo-${providerName.toLowerCase()}@keepgoals.com`,
      displayName: nameStr || `Użytkownik (${providerName})`,
      getIdToken: async () => "mock-jwt-token-123",
    } as unknown as User;
    localStorage.setItem("mock_user_session", JSON.stringify(mockUser));
    setUser(mockUser);
    setDemoCurrentUser(mockUser);
  };

  const loginWithGoogle = async () => {
    if (isDemoMode) return handleDemoLogin("Google");
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await signInWithProviderSmart(provider);
  };

  const loginWithFacebook = async () => {
    if (isDemoMode) return handleDemoLogin("Facebook");
    const provider = new FacebookAuthProvider();
    provider.addScope("email");
    provider.addScope("public_profile");
    await signInWithProviderSmart(provider);
  };

  const loginWithLinkedIn = async () => {
    if (isDemoMode) return handleDemoLogin("LinkedIn");
    const provider = new OAuthProvider("oidc.linkedin");
    provider.addScope("openid");
    provider.addScope("profile");
    provider.addScope("email");
    await signInWithProviderSmart(provider);
  };

  const loginWithTwitter = async () => {
    if (isDemoMode) return handleDemoLogin("Twitter");
    const provider = new TwitterAuthProvider();
    await signInWithProviderSmart(provider);
  };

  const loginWithEmail = async (email: string, pass: string) => {
    if (isDemoMode) return handleDemoLogin("Email", email);
    await signInWithEmailAndPassword(auth, email, pass);
  };

  const signUpWithEmail = async (email: string, pass: string, name?: string) => {
    if (isDemoMode) return handleDemoLogin("Email", email, name);
    const userCred = await createUserWithEmailAndPassword(auth, email, pass);
    if (name && userCred.user) {
      await updateProfile(userCred.user, { displayName: name });
    }
    if (userCred.user && !userCred.user.emailVerified) {
      sendEmailVerification(userCred.user).catch((err) => {
        console.warn("Nie udało się wysłać e-maila weryfikacyjnego:", err);
      });
    }
  };

  const resetPassword = async (email: string) => {
    if (isDemoMode) return;
    auth.languageCode = "pl";
    await sendPasswordResetEmail(auth, email.trim());
  };

  const linkOrUpdatePassword = async (newPassword: string) => {
    if (isDemoMode) return;
    const current = auth.currentUser;
    if (!current || !current.email) {
      throw new Error("Brak aktywnej sesji użytkownika z adresem e-mail.");
    }
    const hasPasswordProvider = (current.providerData || []).some(
      (p: { providerId?: string } | null) => p?.providerId === "password"
    );
    if (hasPasswordProvider) {
      await updatePassword(current, newPassword);
    } else {
      const cred = EmailAuthProvider.credential(current.email, newPassword);
      await linkWithCredential(current, cred);
    }
    setUser(auth.currentUser);
  };

  const logout = async () => {
    clearUserDataCache(user?.uid);
    if (isDemoMode) {
      localStorage.removeItem("mock_user_session");
      setUser(null);
      setDemoCurrentUser(null);
      return;
    }
    await signOut(auth);
  };

  return (
    <AuthContext.Provider value={{ user, loading, loginWithGoogle, loginWithFacebook, loginWithLinkedIn, loginWithTwitter, loginWithEmail, signUpWithEmail, resetPassword, linkOrUpdatePassword, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
