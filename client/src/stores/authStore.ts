import { create } from "zustand";
import { authService } from "../services/auth/authService";
import { socket } from "../socket";
import { isTokenExpired, sanitizeToken, purgeSessionTokens, decodeToken } from "../lib/token";

export interface AuthUser {
  email: string;
  username: string;
}

interface AuthState {
  token: string | null;
  userEmail: string;
  username: string;
  isLoading: boolean;
  login: (token: string, email: string, username: string) => void;
  logout: () => void;
  getToken: () => string | null;
}

// Monotonic generation counter prevents a stale in-flight initAuth() from
// overwriting or logging out a newer login() session.
let authGeneration = 0;

const initialStoredToken =
  typeof localStorage !== "undefined" ? sanitizeToken(localStorage.getItem("nexus_token")) : null;
const initialDecodedToken = initialStoredToken ? decodeToken(initialStoredToken) : null;

export const useAuthStore = create<AuthState>((set, get) => ({
  token: initialStoredToken,
  userEmail: initialDecodedToken?.email || "",
  username: initialDecodedToken?.username || "",
  isLoading: true,

  login: (token: string, email: string, username: string) => {
    const cleanToken = sanitizeToken(token);
    if (!cleanToken) {
      console.error("Attempted to login with invalid or expired token.");
      return;
    }
    authGeneration += 1;
    try {
      localStorage.setItem("nexus_token", cleanToken);
    } catch (err) {
      console.error("Failed to store token in localStorage:", err);
    }
    set({ token: cleanToken, userEmail: email, username, isLoading: false });
  },

  logout: () => {
    authGeneration += 1;
    purgeSessionTokens();
    // Immediately disconnect background WebSocket to prevent cross-account event leaks
    try {
      socket.disconnect();
    } catch (err) {
      console.error("Failed to disconnect socket on logout:", err);
    }
    set({ token: null, userEmail: "", username: "", isLoading: false });
  },

  getToken: () => {
    const current = get().token;
    if (isTokenExpired(current)) {
      get().logout();
      return null;
    }
    return current;
  },
}));

export const initAuth = async () => {
  const myGen = ++authGeneration;
  const rawToken = typeof localStorage !== "undefined" ? localStorage.getItem("nexus_token") : null;
  if (!rawToken || isTokenExpired(rawToken)) {
    if (myGen === authGeneration) {
      useAuthStore.getState().logout();
    }
    return;
  }

  const token = sanitizeToken(rawToken);
  if (!token) {
    if (myGen === authGeneration) {
      useAuthStore.getState().logout();
    }
    return;
  }

  try {
    const data = await authService.getMe();
    if (myGen !== authGeneration) return;
    useAuthStore.getState().login(token, data.user.email, data.user.display_name);
  } catch (error) {
    if (myGen !== authGeneration) return;
    console.error("Failed to authenticate session:", error);
    useAuthStore.getState().logout();
  } finally {
    if (myGen === authGeneration) {
      useAuthStore.setState({ isLoading: false });
    }
  }
};

// Start initialization immediately
initAuth();

// Cross-tab authentication synchronization
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === "nexus_token") {
      if (!e.newValue || isTokenExpired(e.newValue)) {
        useAuthStore.getState().logout();
      } else if (e.newValue !== useAuthStore.getState().token) {
        initAuth();
      }
    }
  });
}
