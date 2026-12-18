import { defineConfig } from "vite";
export default defineConfig({ publicDir: false, build: { ssr: "server/start.ts", outDir: "server-dist", sourcemap: false,
  rollupOptions: { output: { entryFileNames: "production.js", inlineDynamicImports: true } } } });
