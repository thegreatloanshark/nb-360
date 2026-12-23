import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

/**
 * Two apps from one repo. Pick one with --mode:
 *   vite --mode vh360          vite build --mode vh360   → dist/vh360
 *   vite --mode nb360          vite build --mode nb360   → dist/nb360
 */
export default defineConfig(({ mode }) => {
  const app = mode === "nb360" ? "nb360" : "vh360";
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
      // NB 360 also ships the public DSA ticket page (/dsa), a separate small page with no sign-in.
      ...(app === "nb360" && {
        rollupOptions: { input: { main: resolve(__dirname, "apps/nb360/index.html"), dsa: resolve(__dirname, "apps/nb360/dsa.html") } },
      }),
    },
  };
});
