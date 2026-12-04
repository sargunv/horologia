import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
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

  // Material 3 Snackbar uses inverseSurface/inverseOnSurface; iOS uses a floating capsule.
  const isAndroid = Platform.OS === "android";
  const isError = toast?.tone === "error";
  const bg = isError
    ? palette.terracottaSoft
    : isAndroid
      ? palette.scheme === "dark"
        ? "#ebe5da"
        : "#2b2723"
      : palette.surface;
  const fg = isError
    ? palette.terracotta
    : isAndroid
      ? palette.scheme === "dark"
        ? "#171513"
        : "#faf8f4"
      : palette.ink;
  const undoColor = isAndroid
    ? palette.scheme === "dark"
      ? "#2d5a47"
      : "#95d3b4"
    : palette.accent;

  const bottomOffset = Math.max(insets.bottom, 12) + (isAndroid ? 84 : 68);

  return (
    <UndoToastContext.Provider value={value}>
      {children}
      {toast && (
        <View
          pointerEvents="box-none"
          style={[styles.container, { bottom: bottomOffset }]}
        >
          <View
            style={[
              styles.card,
              isAndroid ? styles.snackbar : styles.capsule,
              {
                backgroundColor: bg,
                borderColor:
                  !isAndroid && !isError ? palette.border : "transparent",
                borderWidth:
                  !isAndroid && !isError ? StyleSheet.hairlineWidth : 0,
              },
            ]}
          >
            <Text numberOfLines={2} style={[styles.title, { color: fg }]}>
              {toast.title}
            </Text>
            {toast.onUndo && (
              <Pressable
                onPress={() => {
                  const fn = toast.onUndo;
                  dismiss();
                  fn?.();
                }}
                hitSlop={8}
                style={styles.undoBtn}
              >
                <Text style={[styles.undoText, { color: undoColor }]}>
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
    paddingVertical: 12,
    paddingHorizontal: 16,
    shadowColor: "#000",
    shadowOpacity: 0.16,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  capsule: {
    borderRadius: 999,
  },
  snackbar: {
    borderRadius: 12,
  },
  title: {
    flex: 1,
    fontSize: 14,
    fontWeight: "500",
  },
  undoBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  undoText: {
    fontSize: 14,
    fontWeight: "600",
  },
});
