import { defineConfig } from "vite";
import { resolve } from "node:path";
import { copyFileSync, mkdirSync } from "node:fs";

export default defineConfig({
  publicDir: false,
  plugins: [
    {
      name: "copy-content-css",
      closeBundle() {
        mkdirSync(resolve(__dirname, "dist/content"), { recursive: true });
        copyFileSync(
          resolve(__dirname, "src/content/styles.css"),
          resolve(__dirname, "dist/content/styles.css"),
        );
      },
    },
  ],
  build: {
    outDir: "dist",
    emptyOutDir: false,
    sourcemap: false,
    lib: {
      entry: resolve(__dirname, "src/content/index.ts"),
      name: "LinkedInCleanFeedContent",
      formats: ["iife"],
      fileName: () => "content/index.js",
    },
    rollupOptions: {
      output: {
        extend: true,
      },
    },
  },
});
