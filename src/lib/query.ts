import { useQueryClient } from "@tanstack/react-query";

export function useInvalidateAll() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
    void queryClient.invalidateQueries({ queryKey: ["gachaSummary"] });
    void queryClient.invalidateQueries({ queryKey: ["codex"] });
    void queryClient.invalidateQueries({ queryKey: ["syncState"] });
    void queryClient.invalidateQueries({ queryKey: ["asset"] });
  };
}
