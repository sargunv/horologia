import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useHorologiaTheme } from "../lib/theme";

interface ToastState {
  title: string;
  tone: "default" | "error";
  onUndo?: () => void;
}

interface UndoToastContextValue {
  showToast: (toast: {
    title: string;
    tone?: "default" | "error";
    onUndo?: () => void;
  }) => void;
}

const UndoToastContext = createContext<UndoToastContextValue | null>(null);

export function UndoToastProvider({ children }: { children: ReactNode }) {
  const palette = useHorologiaTheme();
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<ToastState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismiss = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback(
    ({
      title,
      tone = "default",
      onUndo,
    }: {
      title: string;
      tone?: "default" | "error";
      onUndo?: () => void;
    }) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      setToast({ title, tone, onUndo });
      timerRef.current = setTimeout(() => {
        setToast(null);
        timerRef.current = null;
      }, 5500);
    },
    [],
  );

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <UndoToastContext.Provider value={value}>
      {children}
      {toast && (
        <View
          pointerEvents="box-none"
          style={[
            styles.container,
            { bottom: Math.max(insets.bottom, 16) + 64 },
          ]}
        >
          <View
            style={[
              styles.card,
              {
                backgroundColor:
                  toast.tone === "error"
                    ? palette.terracottaSoft
                    : palette.surface,
                borderColor:
                  toast.tone === "error"
                    ? palette.terracotta
                    : palette.borderStrong,
              },
            ]}
          >
            <Text
              numberOfLines={2}
              style={[
                styles.title,
                {
                  color:
                    toast.tone === "error" ? palette.terracotta : palette.ink,
                },
              ]}
            >
              {toast.title}
            </Text>
            {toast.onUndo && (
              <Pressable
                onPress={() => {
                  const fn = toast.onUndo;
                  dismiss();
                  fn?.();
                }}
                style={[
                  styles.undoBtn,
                  { backgroundColor: palette.accentSoft },
                ]}
              >
                <Text style={[styles.undoText, { color: palette.accent }]}>
                  Undo
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      )}
    </UndoToastContext.Provider>
  );
}

export function useUndoToast(): UndoToastContextValue {
  const ctx = useContext(UndoToastContext);
  if (!ctx) {
    throw new Error("useUndoToast must be used inside UndoToastProvider");
  }
  return ctx;
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    left: 16,
    right: 16,
    zIndex: 100,
  },
  card: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 11,
    paddingHorizontal: 14,
    shadowColor: "#000",
    shadowOpacity: 0.14,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  title: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: "500",
  },
  undoBtn: {
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  undoText: {
    fontSize: 13,
    fontWeight: "600",
  },
});
