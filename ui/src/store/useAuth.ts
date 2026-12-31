import { create } from "zustand";
import type { User, UserPreferences, MfaChallenge } from "../types";
import {
  getAuthStatus,
  authLogin,
  authMfaVerify,
  authSetup,
  authRefresh,
  authLogout,
  getMe,
  updateMyPreferences,
  changeMyPassword,
  setAccessToken,
  setOnUnauthorized,
} from "../api";
import { forgetLastPictures } from "../lib/camera-last-picture";
import { forgetCameraPictures } from "../lib/camera-pictures";
import { rememberStartupAnimation } from "../lib/startup-animation";

interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  setupRequired: boolean | null; // null = loading
  loading: boolean;
  accessToken: string | null;
  /** Spec 151 — set by login() instead of authenticating when the account has
   *  MFA enabled and no valid trusted-device token was presented. */
  mfaChallenge: MfaChallenge | null;

  // Actions
  checkStatus: () => Promise<void>;
  login: (username: string, password: string) => Promise<void>;
  /** Second factor for the pending mfaChallenge. Throws on an invalid code. */
  verifyMfa: (
    code: string,
    options?: { isBackupCode?: boolean; trustDevice?: boolean },
  ) => Promise<void>;
  /** Abandon the pending MFA challenge and return to the username/password form. */
  cancelMfaChallenge: () => void;
  setup: (data: {
    username: string;
    password: string;
    displayName: string;
    language?: "fr" | "en";
  }) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<boolean>;
  updatePreferences: (prefs: UserPreferences) => Promise<void>;
  fetchMe: () => Promise<void>;
  /**
   * Issue #1305 — change the password and adopt the fresh session the server
   * returns: every previous session of the account, this one's included, is
   * refused from now on.
   */
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
}

const STORAGE_KEY_ACCESS = "sowel_access_token";
const STORAGE_KEY_REFRESH = "sowel_refresh_token";
const TRUSTED_DEVICE_PREFIX = "sowel_trusted_device_";

function saveTokens(accessToken: string, refreshToken: string): void {
  localStorage.setItem(STORAGE_KEY_ACCESS, accessToken);
  localStorage.setItem(STORAGE_KEY_REFRESH, refreshToken);
  setAccessToken(accessToken);
  useAuth.setState({ accessToken });
}

function clearTokens(): void {
  localStorage.removeItem(STORAGE_KEY_ACCESS);
  localStorage.removeItem(STORAGE_KEY_REFRESH);
  forgetLastPictures();
  forgetCameraPictures();
  setAccessToken(null);
  useAuth.setState({ accessToken: null });
}

function getStoredRefreshToken(): string | null {
  return localStorage.getItem(STORAGE_KEY_REFRESH);
}

// Spec 151 — keyed by username, not global: a shared browser/tablet may see
// logins from multiple household accounts, each with its own device trust.
// Trimmed because the server ignores spaces around the username (#1580).
function getStoredTrustedDeviceToken(username: string): string | null {
  return localStorage.getItem(TRUSTED_DEVICE_PREFIX + username.trim());
}

function saveTrustedDeviceToken(username: string, token: string): void {
  localStorage.setItem(TRUSTED_DEVICE_PREFIX + username.trim(), token);
}

export const useAuth = create<AuthState>((set, get) => {
  // Restore access token from localStorage on init
  const storedToken = localStorage.getItem(STORAGE_KEY_ACCESS);
  if (storedToken) {
    setAccessToken(storedToken);
  }

  // Register 401 handler — returns true if refresh succeeded (request will be retried)
  setOnUnauthorized(async () => {
    const success = await get().refreshSession();
    if (!success) {
      get().logout();
    }
    return success;
  });

  // Spec 151 — the username behind the current mfaChallenge, so verifyMfa()
  // knows which per-username localStorage key to write a trusted-device
  // token into. Not part of AuthState: it's an implementation detail of the
  // login/verifyMfa handoff, not something a component should read.
  let pendingUsername: string | null = null;

  return {
    user: null,
    isAuthenticated: false,
    setupRequired: null,
    loading: true,
    accessToken: storedToken,
    mfaChallenge: null,

    checkStatus: async () => {
      set({ loading: true });
      // Spec 276: a browser with a session restores it in one call. A refresh
      // that fails for any reason goes through the longer way below, where a
      // server that does not answer keeps the tokens.
      const stored = getStoredRefreshToken();
      if (stored) {
        try {
          const tokens = await authRefresh(stored);
          saveTokens(tokens.accessToken, tokens.refreshToken);
          set({ user: tokens.user, isAuthenticated: true, setupRequired: false, loading: false });
          return;
        } catch {
          // read the status first
        }
      }
      try {
        const { setupRequired } = await getAuthStatus();
        if (setupRequired) {
          set({ setupRequired: true, loading: false, isAuthenticated: false });
          return;
        }

        set({ setupRequired: false });

        // Try to restore session from stored tokens
        const refreshToken = getStoredRefreshToken();
        if (refreshToken) {
          const success = await get().refreshSession();
          if (success) return;
        }

        set({ loading: false, isAuthenticated: false });
      } catch {
        set({ loading: false, setupRequired: null });
      }
    },

    login: async (username, password) => {
      const trustedDeviceToken = getStoredTrustedDeviceToken(username) ?? undefined;
      const result = await authLogin(username, password, trustedDeviceToken);

      if ("mfaRequired" in result) {
        pendingUsername = username;
        set({ mfaChallenge: result });
        return;
      }

      set({ mfaChallenge: null });
      saveTokens(result.accessToken, result.refreshToken);
      set({ user: result.user, isAuthenticated: true, loading: false });
    },

    verifyMfa: async (code, options) => {
      const { mfaChallenge } = get();
      if (!mfaChallenge) throw new Error("No pending MFA challenge");

      const result = await authMfaVerify(mfaChallenge.mfaToken, code, options);
      if (result.trustedDeviceToken && pendingUsername) {
        saveTrustedDeviceToken(pendingUsername, result.trustedDeviceToken);
      }
      pendingUsername = null;

      saveTokens(result.accessToken, result.refreshToken);
      set({ user: result.user, isAuthenticated: true, loading: false, mfaChallenge: null });
    },

    cancelMfaChallenge: () => {
      pendingUsername = null;
      set({ mfaChallenge: null });
    },

    changePassword: async (currentPassword, newPassword) => {
      const tokens = await changeMyPassword(currentPassword, newPassword);
      saveTokens(tokens.accessToken, tokens.refreshToken);
      // A request still in flight with the old token may have bounced to the
      // login screen in the meantime; the fresh session is valid, so stay in.
      set({ user: tokens.user, isAuthenticated: true });
    },

    setup: async (data) => {
      const tokens = await authSetup(data);
      saveTokens(tokens.accessToken, tokens.refreshToken);
      set({ user: tokens.user, isAuthenticated: true, setupRequired: false, loading: false });
    },

    logout: async () => {
      const refreshToken = getStoredRefreshToken();
      if (refreshToken) {
        try {
          await authLogout(refreshToken);
        } catch {
          // Ignore logout errors
        }
      }
      clearTokens();
      set({ user: null, isAuthenticated: false });
    },

    refreshSession: async () => {
      const refreshToken = getStoredRefreshToken();
      if (!refreshToken) return false;

      try {
        const tokens = await authRefresh(refreshToken);
        saveTokens(tokens.accessToken, tokens.refreshToken);
        set({ user: tokens.user, isAuthenticated: true, loading: false });
        return true;
      } catch {
        // Issue #1305 — the refresh token we sent may have been replaced while
        // the call was out (a password change reissued the session, another tab
        // rotated it). Only a failure of the token still stored ends the
        // session; otherwise the newer one is live, and the caller can retry.
        if (getStoredRefreshToken() !== refreshToken) return true;
        clearTokens();
        set({ user: null, isAuthenticated: false, loading: false });
        return false;
      }
    },

    updatePreferences: async (prefs) => {
      const updatedUser = await updateMyPreferences(prefs);
      set({ user: updatedUser });
    },

    fetchMe: async () => {
      try {
        const user = await getMe();
        set({ user });
      } catch {
        // Ignore
      }
    },
  };
});

// Spec 276: whatever brings the account's preferences (session restored, login,
// the switch itself) updates this device's copy. Signing out keeps it.
useAuth.subscribe((state, previous) => {
  if (state.user && state.user !== previous.user) rememberStartupAnimation(state.user.preferences);
});
