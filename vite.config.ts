import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

/**
 * Two apps from one repo. Pick one with --mode:
 *   vite --mode vh360          vite build --mode vh360   → dist/vh360
 *   vite --mode nb360          vite build --mode nb360   → dist/nb360
 *   vite build --mode demo     → dist/demo: NB 360 with made-up data, its Worker running in the page, for a
 *                                Claude artifact (hosted nowhere)
 */
export default defineConfig(({ mode }) => {
  const app = mode === "nb360" ? "nb360" : "vh360";
  if (mode === "demo")
    return {
      plugins: [react()],
      root: resolve(__dirname, "apps/nb360"),
      envDir: __dirname,
      base: "./",
      resolve: {
        alias: [
          { find: "nb360-worker", replacement: resolve(__dirname, "worker/index.ts") },
          // The Worker's embedded pages aren't needed: the demo page is the page.
          { find: /^\.\/assets\.gen$/, replacement: resolve(__dirname, "demo/assets.stub.ts") },
        ],
      },
      build: {
        outDir: resolve(__dirname, "dist/demo"),
        emptyOutDir: true,
        sourcemap: false,
        target: "es2022",
        rollupOptions: { input: { index: resolve(__dirname, "apps/nb360/demo.html") } },
      },
    };
  return {
    plugins: [react()],
    root: resolve(__dirname, "apps", app),
    envDir: __dirname,
    server: { port: app === "nb360" ? 5174 : 5173 },
    // No source maps in deployed builds, so the original source is not shipped.
    build: {
      outDir: resolve(__dirname, "dist", app),
      emptyOutDir: true,
      sourcemap: false,
      // NB 360 also ships the DSA desk (/h/<code>, /dsa: no sign-in) and VH360's desk for VHs (/vh360).
      ...(app === "nb360" && {
        rollupOptions: {
          input: {
            main: resolve(__dirname, "apps/nb360/index.html"),
            dsa: resolve(__dirname, "apps/nb360/dsa.html"),
            vh: resolve(__dirname, "apps/nb360/vh.html"),
          },
        },
      }),
    },
  };
});
