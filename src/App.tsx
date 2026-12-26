import { useEffect, useMemo, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, onAppEvent } from "./lib/api";
import { ActiveAccountContext, SyncDialogContext } from "./lib/app-context";
import type { SyncChannel } from "./lib/app-context";
import { demoEventNames } from "./lib/demo";
import { BrandMark, Shell } from "./components/Shell";
import { ToastProvider, Button } from "./components/ui";
import { SyncDialog } from "./components/SyncDialog";
import { AnalysisPage } from "./pages/AnalysisPage";
import { CodexPage } from "./pages/CodexPage";
import { SettingsPage } from "./pages/SettingsPage";

const ACTIVE_KEY = "wuwa.activeAccountId";

function BootScreen({ error, onRetry }: { error?: string; onRetry?: () => void }) {
  return (
    <div className="boot-screen">
      <div className={`boot-emblem ${error ? "is-error" : ""}`} aria-hidden="true">
        {!error && <span className="boot-orbit" />}
        <BrandMark />
      </div>
      {error ? (
        <div className="boot-error">
          <h1>无法加载本地数据</h1>
          <p>{error}</p>
          <Button variant="primary" onClick={onRetry}>重试</Button>
        </div>
      ) : (
        <div className="boot-loading">
          <p className="boot-app-name">鸣潮抽卡助手</p>
          <p className="boot-status" role="status">正在读取本地档案…</p>
          <span className="boot-progress" aria-hidden="true"><i /></span>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const queryClient = useQueryClient();
  const bootstrapQuery = useQuery({
    queryKey: ["bootstrap"],
    queryFn: api.getBootstrap,
    staleTime: 4_000,
    retry: 1,
  });
  const bootstrap = bootstrapQuery.data;

  const [storedId, setStoredId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(ACTIVE_KEY);
    } catch {
      return null;
    }
  });
  const accounts = bootstrap?.accounts ?? [];
  const accountId = accounts.find((a) => a.id === storedId)?.id ?? accounts[0]?.id ?? null;
  const setAccountId = (id: string) => {
    setStoredId(id);
    try {
      window.localStorage.setItem(ACTIVE_KEY, id);
    } catch {
      // ignore storage failure
    }
  };

  const [syncOpen, setSyncOpen] = useState(false);
  const [syncChannel, setSyncChannel] = useState<SyncChannel>("local");
  const openSync = (channel: SyncChannel = "local") => {
    setSyncChannel(channel);
    setSyncOpen(true);
  };

  useEffect(() => {
    document.documentElement.style.colorScheme = "light";
  }, []);

  useEffect(() => {
    let disposed = false;
    const unsubs: Array<() => void> = [];
    const refreshAll = () => {
      void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
      void queryClient.invalidateQueries({ queryKey: ["syncState"] });
    };
    const refreshRecords = () => {
      refreshAll();
      void queryClient.invalidateQueries({ queryKey: ["gachaSummary"] });
      void queryClient.invalidateQueries({ queryKey: ["codex"] });
    };
    const refreshAssets = () => {
      refreshAll();
      void queryClient.invalidateQueries({ queryKey: ["asset"] });
    };
    const handlers: Record<string, () => void> = {
      "sync://started": refreshAll,
      "sync://finished": refreshRecords,
      "gacha://link-captured": refreshAll,
      "gacha://link-discarded": refreshAll,
      "accounts://updated": refreshRecords,
      "records://updated": refreshRecords,
      "catalog://updated": refreshRecords,
      "catalog://update-failed": refreshAll,
      "asset://status": refreshAssets,
      "cloud://opened": refreshAll,
      "cloud://closed": refreshAll,
      "cloud://host": refreshAll,
      "cloud://blocked": refreshAll,
      "cloud://manual-needed": refreshAll,
      "cloud://captured": refreshRecords,
      "settings://updated": refreshAll,
      "log://status": refreshAll,
    };
    const names = new Set([...Object.keys(handlers), ...demoEventNames()]);
    void Promise.all(
      Array.from(names).map((name) => onAppEvent(name, () => handlers[name]?.())),
    ).then((list) => {
      if (disposed) list.forEach((unsub) => unsub());
      else unsubs.push(...list);
    });
    return () => {
      disposed = true;
      unsubs.forEach((unsub) => unsub());
    };
  }, [queryClient]);

  const ctx = useMemo(
    () => ({
      bootstrap: bootstrap!,
      accounts,
      accountId,
      account: accounts.find((a) => a.id === accountId) ?? null,
      setAccountId,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bootstrap, accountId],
  );

  if (bootstrapQuery.isPending) {
    return <BootScreen />;
  }
  if (bootstrapQuery.isError || !bootstrap) {
    return (
      <BootScreen
        error={bootstrapQuery.error instanceof Error ? bootstrapQuery.error.message : "请重试或查看应用日志"}
        onRetry={() => void bootstrapQuery.refetch()}
      />
    );
  }

  return (
    <ToastProvider>
      <ActiveAccountContext.Provider value={ctx}>
        <SyncDialogContext.Provider value={{ openSync }}>
          <Routes>
            <Route element={<Shell />}>
              <Route path="/" element={<AnalysisPage />} />
              <Route path="/codex" element={<CodexPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
          <SyncDialog
            open={syncOpen}
            initialChannel={syncChannel}
            onClose={() => setSyncOpen(false)}
          />
        </SyncDialogContext.Provider>
      </ActiveAccountContext.Provider>
    </ToastProvider>
  );
}
