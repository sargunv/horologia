import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

interface StewardContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  openWithPrompt: (draftPrompt?: string) => void;
  pendingPrompt: string | null;
  clearPendingPrompt: () => void;
}

const StewardContext = createContext<StewardContextValue | null>(null);

export function StewardProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);

  const toggle = useCallback(() => {
    setOpen((prev) => !prev);
  }, []);

  const openWithPrompt = useCallback((draftPrompt?: string) => {
    if (draftPrompt !== undefined) {
      setPendingPrompt(draftPrompt);
    }
    setOpen(true);
  }, []);

  const clearPendingPrompt = useCallback(() => {
    setPendingPrompt(null);
  }, []);

  const value = useMemo<StewardContextValue>(
    () => ({
      open,
      setOpen,
      toggle,
      openWithPrompt,
      pendingPrompt,
      clearPendingPrompt,
    }),
    [open, toggle, openWithPrompt, pendingPrompt, clearPendingPrompt],
  );

  return (
    <StewardContext.Provider value={value}>{children}</StewardContext.Provider>
  );
}

export function useSteward(): StewardContextValue {
  const ctx = useContext(StewardContext);
  if (!ctx) {
    throw new Error("useSteward must be used inside StewardProvider");
  }
  return ctx;
}
