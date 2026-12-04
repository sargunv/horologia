import { Button as NativeButton, Host } from "@expo/ui";
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { getErrorMessage, type AuthStatus } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useHorologiaTheme } from "../lib/theme";

export function SignInScreen() {
  const palette = useHorologiaTheme();
  const { serverUrl, probeServer, signInWithOidc } = useAuth();
  const [urlInput, setUrlInput] = useState(serverUrl);
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [probing, setProbing] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setProbing(true);
    setError(null);
    void probeServer(urlInput)
      .then((res) => {
        if (alive) setStatus(res);
      })
      .catch(() => {
        if (alive) setStatus(null);
      })
      .finally(() => {
        if (alive) setProbing(false);
      });
    return () => {
      alive = false;
    };
  }, [probeServer, urlInput]);

  const handleOidc = async () => {
    setSigningIn(true);
    setError(null);
    try {
      await signInWithOidc(urlInput);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSigningIn(false);
    }
  };

  const oidcLabel = status?.oidcLabel || "Authelia";

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.canvas }]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={styles.center}
      >
        <View
          style={[
            styles.card,
            {
              backgroundColor: palette.surface,
              borderColor: palette.border,
            },
          ]}
        >
          <View style={[styles.mark, { backgroundColor: palette.accentSoft }]}>
            <Ionicons name="time-outline" size={28} color={palette.accent} />
          </View>
          <Text style={[styles.heading, { color: palette.ink }]}>
            Horologia
          </Text>
          <Text style={[styles.subtitle, { color: palette.inkMuted }]}>
            Calm household rhythm for recurring chores and home routines.
          </Text>

          <View style={styles.field}>
            <Text style={[styles.label, { color: palette.inkMuted }]}>
              Server URL
            </Text>
            <TextInput
              value={urlInput}
              onChangeText={setUrlInput}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder="https://horologia.home.sargunv.dev"
              placeholderTextColor={palette.inkFaint}
              style={[
                styles.input,
                {
                  backgroundColor: palette.canvas,
                  borderColor: palette.borderStrong,
                  color: palette.ink,
                },
              ]}
            />
          </View>

          {error && (
            <View
              style={[
                styles.errorBox,
                {
                  backgroundColor: palette.terracottaSoft,
                  borderColor: palette.terracotta,
                },
              ]}
            >
              <Text style={[styles.errorText, { color: palette.terracotta }]}>
                {error}
              </Text>
            </View>
          )}

          <Host
            matchContents
            colorScheme={palette.scheme}
            seedColor={palette.accent}
            style={styles.buttonHost}
          >
            <NativeButton
              label={signingIn ? "Signing in…" : `Sign in with ${oidcLabel}`}
              variant="filled"
              disabled={signingIn || !urlInput.trim()}
              onPress={() => void handleOidc()}
            />
          </Host>

          <View style={styles.footerRow}>
            {probing ? (
              <ActivityIndicator size="small" color={palette.inkFaint} />
            ) : status ? (
              <Text style={[styles.statusText, { color: palette.sage }]}>
                Connected ·{" "}
                {status.oidcEnabled
                  ? `${oidcLabel} SSO ready`
                  : "Server reachable"}
              </Text>
            ) : (
              <Text style={[styles.statusText, { color: palette.inkFaint }]}>
                No API key needed — signs in directly via OIDC.
              </Text>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  center: {
    flex: 1,
    justifyContent: "center",
    padding: 20,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 24,
    gap: 14,
  },
  mark: {
    width: 52,
    height: 52,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  heading: {
    fontSize: 26,
    fontWeight: "600",
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 14.5,
    lineHeight: 20,
  },
  field: {
    gap: 6,
    marginTop: 4,
  },
  label: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14.5,
  },
  errorBox: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  errorText: {
    fontSize: 13,
  },
  buttonHost: {
    marginTop: 4,
    width: "100%",
  },
  footerRow: {
    minHeight: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  statusText: {
    fontSize: 12.5,
    textAlign: "center",
  },
});
