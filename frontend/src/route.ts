import { useEffect, useMemo, useState } from "react";

export type Route =
  | { screen: "board"; blockId: number | null }
  | { screen: "tasks" }
  | { screen: "task"; taskId: number }
  | { screen: "report" };

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, "");
  const task = path.match(/^\/tasks\/(\d+)$/);
  if (task) {
    return { screen: "task", taskId: Number(task[1]) };
  }
  if (path === "/tasks") {
    return { screen: "tasks" };
  }
  if (path === "/report") {
    return { screen: "report" };
  }
  const block = path.match(/^\/blocks\/(\d+)$/);
  return { screen: "board", blockId: block ? Number(block[1]) : null };
}

export function useRoute(): Route {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return useMemo(() => parseRoute(hash), [hash]);
}
