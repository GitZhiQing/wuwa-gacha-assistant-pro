import { createContext, useContext } from "react";
import type { Account, Bootstrap } from "./types";

export type SyncChannel = "local" | "cloud" | "link" | "file";

export interface ActiveAccountContextValue {
  bootstrap: Bootstrap;
  accounts: Account[];
  accountId: string | null;
  account: Account | null;
  setAccountId: (id: string) => void;
}

export const ActiveAccountContext = createContext<ActiveAccountContextValue | null>(null);

export function useActiveAccount(): ActiveAccountContextValue {
  const ctx = useContext(ActiveAccountContext);
  if (!ctx) throw new Error("ActiveAccountContext is missing");
  return ctx;
}

export const SyncDialogContext = createContext<{ openSync: (channel?: SyncChannel) => void }>({
  openSync: () => undefined,
});

export function useSyncDialog() {
  return useContext(SyncDialogContext);
}
