import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { getErrorMessage, type AuthStatus } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useHorologiaTheme } from "../lib/theme";
import { ExpressiveLoader } from "../ui/ExpressiveLoader";
import { NativeButton } from "../ui/NativeButton";

export function SignInScreen() {
  const palette = useHorologiaTheme();
  const { serverUrl, probeServer, signInWithOidc } = useAuth();
  const [urlInput, setUrlInput] = useState(serverUrl);
  const [editingServer, setEditingServer] = useState(false);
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
  const oidcReadyText = oidcLabel.toLowerCase().includes("sso")
    ? `${oidcLabel} ready`
    : `${oidcLabel} sign-in ready`;
  const hostDisplay = urlInput.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const showUrlEditor = editingServer || (!probing && status === null);
  const closeServerEditor = () => {
    setEditingServer(false);
    Keyboard.dismiss();
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.canvas }]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={styles.center}
      >
        <View style={styles.content}>
          <View style={styles.hero}>
            <View
              style={[styles.mark, { backgroundColor: palette.accentSoft }]}
            >
              <Ionicons name="time-outline" size={32} color={palette.accent} />
            </View>
            <Text style={[styles.wordmark, { color: palette.ink }]}>
              Horologia
            </Text>
            <Text style={[styles.subtitle, { color: palette.inkMuted }]}>
              Calm household rhythm for recurring chores and home routines.
            </Text>
          </View>

          <View style={styles.controls}>
            {showUrlEditor ? (
              <View style={styles.field}>
                <View style={styles.fieldHeader}>
                  <Text style={[styles.label, { color: palette.inkMuted }]}>
                    Server address
                  </Text>
                  {editingServer && status && (
                    <Pressable
                      accessibilityRole="button"
                      hitSlop={8}
                      onPress={closeServerEditor}
                    >
                      <Text
                        style={[styles.changeText, { color: palette.accent }]}
                      >
                        Done
                      </Text>
                    </Pressable>
                  )}
                </View>
                <TextInput
                  value={urlInput}
                  onChangeText={setUrlInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  returnKeyType="done"
                  onSubmitEditing={closeServerEditor}
                  placeholder="https://horologia.home.sargunv.dev"
                  placeholderTextColor={palette.inkFaint}
                  style={[
                    styles.input,
                    {
                      backgroundColor: palette.surface,
                      borderColor: palette.borderStrong,
                      color: palette.ink,
                    },
                  ]}
                />
              </View>
            ) : (
              <Pressable
                onPress={() => setEditingServer(true)}
                style={[styles.serverPill, { backgroundColor: palette.rail }]}
              >
                <Ionicons
                  name="checkmark-circle"
                  size={16}
                  color={palette.sage}
                />
                <Text
                  numberOfLines={1}
                  style={[styles.serverText, { color: palette.ink }]}
                >
                  {hostDisplay}
                </Text>
                <Text style={[styles.changeText, { color: palette.accent }]}>
                  Change
                </Text>
              </Pressable>
            )}

            {error && (
              <View
                style={[
                  styles.errorBox,
                  { backgroundColor: palette.terracottaSoft },
                ]}
              >
                <Text style={[styles.errorText, { color: palette.terracotta }]}>
                  {error}
                </Text>
              </View>
            )}

            <NativeButton
              label={signingIn ? "Signing in…" : `Sign in with ${oidcLabel}`}
              variant="filled"
              size="large"
              systemImage="person.badge.key.fill"
              disabled={signingIn || !urlInput.trim()}
              onPress={() => void handleOidc()}
            />

            <View style={styles.statusRow}>
              {probing ? (
                <ExpressiveLoader size="small" />
              ) : status ? (
                <Text style={[styles.statusText, { color: palette.sage }]}>
                  {status.oidcEnabled
                    ? `Connected — ${oidcReadyText}`
                    : "Server reachable"}
                </Text>
              ) : (
                <Text style={[styles.statusText, { color: palette.inkFaint }]}>
                  Sign in directly through your household identity provider.
                </Text>
              )}
            </View>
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
    paddingHorizontal: 28,
  },
  content: {
    gap: 32,
  },
  hero: {
    alignItems: "center",
    gap: 10,
  },
  mark: {
    width: 68,
    height: 68,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  wordmark: {
    fontSize: 34,
    fontWeight: "600",
    fontFamily: Platform.select({ ios: "Georgia", default: "serif" }),
    letterSpacing: -0.6,
  },
  subtitle: {
    fontSize: 15,
    lineHeight: 22,
    textAlign: "center",
    maxWidth: 300,
  },
  controls: {
    gap: 14,
  },
  field: {
    gap: 6,
  },
  fieldHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  label: {
    fontSize: 13,
    fontWeight: "500",
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
  },
  serverPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  serverText: {
    flex: 1,
    fontSize: 14,
    fontWeight: "500",
  },
  changeText: {
    fontSize: 14,
    fontWeight: "600",
  },
  errorBox: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  errorText: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  statusRow: {
    minHeight: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  statusText: {
    fontSize: 13,
    textAlign: "center",
  },
});
