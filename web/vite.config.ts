import { cpSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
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

// 피아노 음원(CC BY 3.0, docs/licenses.md). 이름의 # 은 주소에서 불편해 s 로 바꾼다
function pianoSamples(): Plugin {
  const from = fileURLToPath(new URL("./node_modules/@audio-samples/piano-mp3-velocity8/audio/", import.meta.url));
  return {
    name: "piano-samples",
    apply: "build",
    writeBundle({ dir }) {
      mkdirSync(`${dir}/audio/piano`, { recursive: true });
      for (const f of readdirSync(from).filter((x) => x.endsWith(".mp3"))) cpSync(from + f, `${dir}/audio/piano/${f.replace("v8", "").replace("#", "s")}`);
    },
  };
}

// 이 기기에 저장한 악보를 열 때 필요한 앱 파일의 목록. PDF 부속과 글꼴 조각은 빼서 작게 둔다
function offlineList(): Plugin {
  return {
    name: "offline-list",
    apply: "build",
    writeBundle({ dir }, bundle) {
      const files = Object.keys(bundle).filter((f) => f.startsWith("assets/") && !/pdf|\.(woff2?|map)$/i.test(f)).map((f) => `/${f}`);
      const font = Object.keys(bundle).filter((f) => /leipzig.*woff2$/.test(f)).map((f) => `/${f}`);
      const piano = readdirSync(`${dir}/audio/piano`).map((f) => `/audio/piano/${f}`), work = readdirSync(`${dir}/worklets`).map((f) => `/worklets/${f}`);
      writeFileSync(`${dir}/offline.json`, JSON.stringify([...files, ...font, ...piano, ...work, "/favicon.svg"]));
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pdfjsAssets(), pianoSamples(), offlineList()],
  build: { target: ["es2022", "safari16.4"], assetsInlineLimit: 0, chunkSizeWarningLimit: 700 },
  server: { proxy: { "/api": "http://127.0.0.1:3180", "/auth": "http://127.0.0.1:3180", "/login": "http://127.0.0.1:3180" } },
});
