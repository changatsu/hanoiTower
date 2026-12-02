import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base: "./" で相対パス出力にし、GitHub Pages のサブパス（/hanoiTower/）でも動くようにする
// ページ：ハノイの塔（/）、ねこだな（/neko/）、アニメのきろく（/anime/、ゲームとは独立した視聴記録サイト）
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        neko: resolve(import.meta.dirname, "neko/index.html"),
        anime: resolve(import.meta.dirname, "anime/index.html"),
      },
    },
  },
});
