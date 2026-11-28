import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const backend = process.env.PASSMINT_BACKEND ?? "http://localhost:8080";

export default defineConfig({
  root: new URL(".", import.meta.url).pathname,
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  server: {
    proxy: Object.fromEntries(
      ["/api", "/auth", "/oauth", "/u", "/d", "/mcp", "/.well-known"].map((p) => [p, backend]),
    ),
  },
});
