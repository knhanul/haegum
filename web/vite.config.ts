import { cpSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";

// 스캔 교재의 JPEG2000·JBIG2 그림과 한글 글꼴을 푸는 PDF.js 부속 파일도 같은 서버에서 준다
function pdfjsAssets(): Plugin {
  const from = fileURLToPath(new URL("./node_modules/pdfjs-dist/", import.meta.url));
  return {
    name: "pdfjs-assets",
    apply: "build",
    writeBundle({ dir }) {
      for (const d of ["wasm", "cmaps", "standard_fonts", "iccs"]) cpSync(`${from}${d}`, `${dir}/pdfjs/${d}`, { recursive: true });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pdfjsAssets()],
  build: { target: ["es2022", "safari16.4"], assetsInlineLimit: 0, chunkSizeWarningLimit: 700 },
  server: { proxy: { "/api": "http://127.0.0.1:3180", "/auth": "http://127.0.0.1:3180", "/login": "http://127.0.0.1:3180" } },
});
