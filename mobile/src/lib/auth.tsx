import type { HorologiaClient } from "@horologia/api-client";
import * as Crypto from "expo-crypto";
import * as Device from "expo-device";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Platform } from "react-native";

import {
  createMobileApiClient,
  getErrorMessage,
  normalizeServerUrl,
  unwrapData,
  type AuthStatus,
  type User,
} from "./api";

WebBrowser.maybeCompleteAuthSession();

const DEFAULT_SERVER_URL = "https://horologia.home.sargunv.dev";
const SERVER_URL_KEY = "horologia.serverUrl";
const TOKEN_KEY = "horologia.bearerToken";
const MOBILE_REDIRECT_URI = "horologia://auth/callback";

function bytesToBase64Url(bytes: Uint8Array): string {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    out += alphabet[b0 >> 2];
    out += alphabet[((b0 & 0x03) << 4) | (b1 >> 4)];
    if (i + 1 < bytes.length) {
      out += alphabet[((b1 & 0x0f) << 2) | (b2 >> 6)];
    }
    if (i + 2 < bytes.length) {
      out += alphabet[b2 & 0x3f];
    }
  }
  return out;
}

function hexToBase64Url(hex: string): string {
  const clean = hex.trim();
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytesToBase64Url(bytes);
}

async function generatePkcePair(): Promise<{
  verifier: string;
  challenge: string;
}> {
  const randomBytes = Crypto.getRandomBytes(32);
  const verifier = bytesToBase64Url(randomBytes);
  const digestHex = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    verifier,
    { encoding: Crypto.CryptoEncoding.HEX },
  );
  const challenge = hexToBase64Url(digestHex);
  return { verifier, challenge };
}

function extractQueryParam(url: string, name: string): string | null {
  const qIndex = url.indexOf("?");
  if (qIndex === -1) return null;
  const query = url.slice(qIndex + 1).split("#")[0] ?? "";
  for (const part of query.split("&")) {
    const [k, v = ""] = part.split("=");
    if (k === name) {
      return decodeURIComponent(v.replace(/\+/g, " "));
    }
  }
  return null;
}

function deviceLabel(): string {
  const name = Device.deviceName?.trim() || Device.modelName?.trim();
  if (name) return `Mobile · ${name}`;
  return Platform.OS === "ios" ? "Mobile · iPhone" : "Mobile · Android";
}

interface AuthContextValue {
  hydrating: boolean;
  serverUrl: string;
  token: string | null;
  user: User | null;
  client: HorologiaClient;
  probeServer: (rawUrl: string) => Promise<AuthStatus>;
  signInWithOidc: (rawUrl: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [hydrating, setHydrating] = useState(true);
  const [serverUrl, setServerUrl] = useState(DEFAULT_SERVER_URL);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const storedUrl =
          (await SecureStore.getItemAsync(SERVER_URL_KEY)) ??
          DEFAULT_SERVER_URL;
        const storedToken = await SecureStore.getItemAsync(TOKEN_KEY);
        if (!alive) return;
        setServerUrl(storedUrl);
        if (storedToken) {
          const testClient = createMobileApiClient(storedUrl, storedToken);
          try {
            const st = unwrapData(await testClient.GET("/auth/status"));
            if (!alive) return;
            if (st.authenticated && st.user) {
              setToken(storedToken);
              setUser(st.user);
            } else {
              await SecureStore.deleteItemAsync(TOKEN_KEY);
            }
          } catch {
            // Keep token if offline so user can retry on reconnect? Better: require status or stay cached.
            if (!alive) return;
            setToken(storedToken);
          }
        }
      } finally {
        if (alive) setHydrating(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const client = useMemo(
    () => createMobileApiClient(serverUrl, token),
    [serverUrl, token],
  );

  const probeServer = useCallback(
    async (rawUrl: string): Promise<AuthStatus> => {
      const normalized = normalizeServerUrl(rawUrl);
      if (!normalized) {
        throw new Error("Enter your Horologia server URL.");
      }
      const probeClient = createMobileApiClient(normalized, null);
      return unwrapData(await probeClient.GET("/auth/status"));
    },
    [],
  );

  const signInWithOidc = useCallback(async (rawUrl: string): Promise<void> => {
    const normalized = normalizeServerUrl(rawUrl);
    if (!normalized) {
      throw new Error("Enter your Horologia server URL.");
    }

    const { verifier, challenge } = await generatePkcePair();
    const loginUrl =
      `${normalized}/api/v1/auth/oidc/login` +
      `?redirect_uri=${encodeURIComponent(MOBILE_REDIRECT_URI)}` +
      `&code_challenge=${encodeURIComponent(challenge)}`;

    const result = await WebBrowser.openAuthSessionAsync(
      loginUrl,
      MOBILE_REDIRECT_URI,
    );

    if (result.type === "cancel" || result.type === "dismiss") {
      throw new Error("Sign-in was cancelled.");
    }
    if (result.type !== "success") {
      throw new Error("Sign-in did not complete.");
    }

    const errorParam = extractQueryParam(result.url, "error");
    if (errorParam) {
      throw new Error(`Sign-in failed: ${errorParam}`);
    }

    const code = extractQueryParam(result.url, "code");
    if (!code) {
      throw new Error("Server did not return an authorization code.");
    }

    const exchangeClient = createMobileApiClient(normalized, null);
    const exchanged = unwrapData(
      await exchangeClient.POST("/auth/oidc/mobile/exchange", {
        body: {
          code,
          codeVerifier: verifier,
          deviceName: deviceLabel(),
        },
      }),
    );

    await SecureStore.setItemAsync(SERVER_URL_KEY, normalized);
    await SecureStore.setItemAsync(TOKEN_KEY, exchanged.token);
    setServerUrl(normalized);
    setToken(exchanged.token);
    setUser(exchanged.user);
  }, []);

  const signOut = useCallback(async (): Promise<void> => {
    try {
      if (token) {
        await client.POST("/auth/logout");
      }
    } catch (err) {
      // Clear local credentials even if server is unreachable.
      void getErrorMessage(err);
    } finally {
      await SecureStore.deleteItemAsync(TOKEN_KEY);
      setToken(null);
      setUser(null);
    }
  }, [client, token]);

  const value = useMemo<AuthContextValue>(
    () => ({
      hydrating,
      serverUrl,
      token,
      user,
      client,
      probeServer,
      signInWithOidc,
      signOut,
    }),
    [
      hydrating,
      serverUrl,
      token,
      user,
      client,
      probeServer,
      signInWithOidc,
      signOut,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
