import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(__dirname, "src/web") } },
  build: { outDir: "dist/client", emptyOutDir: true },
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8788",
      "/uploads": "http://127.0.0.1:8788",
    },
  },
});
