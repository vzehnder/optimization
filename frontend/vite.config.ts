import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const backend = env.BESS_API_ORIGIN || "http://127.0.0.1:8000";
  return {
    base: "/react/",
    plugins: [react()],
    server: {
      proxy: {
        "/api": backend,
        "/docs/agents": backend,
        "/llms.txt": backend,
        "/llms-full.txt": backend,
      },
    },
    test: {
      environment: "jsdom",
      include: ["src/**/*.test.{ts,tsx}"],
      setupFiles: "./src/test/setup.ts",
    },
  };
});
