import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:8000",
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    coverage: {
      provider: "v8",
      include: [
        "src/checks.ts",
        "src/problems.ts",
        "src/route.ts",
        "src/tasks.ts",
        "src/components/BlockTasks.tsx",
        "src/components/TaskCard.tsx",
        "src/components/TaskList.tsx",
        "src/components/TaskReport.tsx",
        "src/components/TaskRoute.tsx",
        "src/components/Auth.tsx",
        "src/components/Members.tsx",
        "src/components/BlockNode.tsx",
        "src/components/CheckForm.tsx",
        "src/components/Checks.tsx",
        "src/components/Inspector.tsx",
        "src/components/Scopes.tsx",
        "src/components/StatusBadge.tsx",
        "src/components/TopBar.tsx",
        "src/graph.ts",
      ],
      thresholds: { lines: 90, branches: 90 },
    },
  },
});
