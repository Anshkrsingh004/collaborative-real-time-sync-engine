import { defineConfig } from "vite";

export default defineConfig({
  server: {
    port: 5173,
    // Allow the app to reach the sync server during development.
    proxy: {},
  },
  // Resolve the workspace OT packages from their built output.
  optimizeDeps: {
    include: ["@collab/ot-core", "@collab/protocol"],
  },
});
