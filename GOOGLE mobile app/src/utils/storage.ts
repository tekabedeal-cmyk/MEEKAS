import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

const TOKEN_KEY = "meekas_google_admin_token";
const THEME_KEY = "meekas_google_admin_theme";

const memoryFallback = new Map<string, string>();

type PreviewWindow = Window & { __MEEKAS_PREVIEW_TOKEN__?: string };

async function getItem(key: string): Promise<string | null> {
  if (Platform.OS === "web") {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        const stored = window.localStorage.getItem(key);
        if (stored) return stored;
      }
    } catch {
      // Fallback when storage is restricted inside embedded iframes
    }
    const mem = memoryFallback.get(key);
    if (mem) return mem;
    if (key === TOKEN_KEY && typeof window !== "undefined") {
      const injected = (window as PreviewWindow).__MEEKAS_PREVIEW_TOKEN__;
      if (injected) return injected;
    }
    return null;
  }
  return SecureStore.getItemAsync(key);
}

async function setItem(key: string, value: string): Promise<void> {
  if (Platform.OS === "web") {
    memoryFallback.set(key, value);
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(key, value);
      }
    } catch {
      // Fallback when storage is restricted inside embedded iframes
    }
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

async function deleteItem(key: string): Promise<void> {
  if (Platform.OS === "web") {
    memoryFallback.delete(key);
    if (key === TOKEN_KEY && typeof window !== "undefined") {
      delete (window as PreviewWindow).__MEEKAS_PREVIEW_TOKEN__;
    }
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Fallback when storage is restricted inside embedded iframes
    }
    return;
  }
  await SecureStore.deleteItemAsync(key);
}

export const storage = {
  getToken: () => getItem(TOKEN_KEY),
  setToken: (token: string) => setItem(TOKEN_KEY, token),
  clearToken: () => deleteItem(TOKEN_KEY),
  getTheme: () => getItem(THEME_KEY),
  setTheme: (theme: "light" | "dark") => setItem(THEME_KEY, theme),
};
