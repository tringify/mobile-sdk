import type { SessionStorage } from "@tringify/mobile-sdk";

/** The part of AsyncStorage the SDK uses. */
export interface AsyncStorageLike {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/**
 * Keeps the session token in AsyncStorage. Pass the module itself, so apps
 * that keep the token elsewhere need not install it:
 *
 *   import AsyncStorage from "@react-native-async-storage/async-storage";
 *   const storage = asyncStorageAdapter(AsyncStorage);
 */
export function asyncStorageAdapter(asyncStorage: AsyncStorageLike): SessionStorage {
  return {
    getItem: (key) => asyncStorage.getItem(key),
    setItem: (key, value) => asyncStorage.setItem(key, value),
    removeItem: (key) => asyncStorage.removeItem(key),
  };
}
