import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { importApi } from "./server/sessionApi";
export default defineConfig({ plugins: [react(), importApi()], server: { host: "127.0.0.1", port: 5174, fs: {
  deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.gb/**", "**/registration/**", "**/Mesh/**", "**/Bradipho/**", "**/server-dist/**"],
} } });
