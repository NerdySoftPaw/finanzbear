import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
// @ts-expect-error type error without @types/node package
import process from "node:process";
import pkg from "./package.json";

// Local finanzbear server for `npm run dev` (start it with DEV_LOGIN=true).
const server = process.env.FINANZBEAR_SERVER ?? "http://127.0.0.1:8080";

export default defineConfig(() => ({
  // App version, e.g. for cache-busting video URLs (Cloudflare caches them for a day).
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      // Registered in main.tsx.
      injectRegister: null,
      includeAssets: ["favicon.png", "apple-touch-icon.png", "push-sw.js"],
      manifest: {
        name: "finanzbear",
        short_name: "finanzbear",
        description: "Haushaltsfinanzen gemeinsam planen",
        lang: "de",
        start_url: "/",
        display: "standalone",
        background_color: "#0F1215",
        theme_color: "#0F1215",
        // Long-press on the app icon (Android) / shortcut target.
        shortcuts: [{ name: "Ausgabe erfassen", short_name: "Ausgabe", url: "/?add", icons: [{ src: "/icon-192.png", sizes: "192x192" }] }],
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // App shell incl. the WASM core is cached, so the app starts offline.
        globPatterns: ["**/*.{js,css,html,svg,png,webp,wasm}"],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        navigateFallback: "/index.html",
        // Only the app's own start page comes from the cache. Everything else must
        // reach the network – in particular Cloudflare Access callbacks
        // (/cdn-cgi/access/authorized) and the login endpoints (/auth/*).
        navigateFallbackAllowlist: [/^\/(\?.*)?$/],
        // Push and notification-click handlers.
        importScripts: ["/push-sw.js"],
      },
    }),
  ],

  // Dev server (npm run dev): API calls go to the local finanzbear server.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/apps/**", "**/packages/core/test/**"] },
    proxy: {
      "/api": { target: server, ws: true },
      "/auth": server,
      "/healthz": server,
      "/tiles": server,
    },
  },
  test: { environment: "node" },
}));
