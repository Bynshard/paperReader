import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react(), {
    name: "moonlight-content-security-policy",
    apply: "build",
    transformIndexHtml: () => [{
      tag: "meta",
      attrs: {
        "http-equiv": "Content-Security-Policy",
        content: "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' moonlight-ocr:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' moonlight-pdf: moonlight-ocr:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'",
      },
      injectTo: "head-prepend",
    }],
  }],
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: { port: 5199, strictPort: true },
});
