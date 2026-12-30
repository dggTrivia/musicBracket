import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { localParty } from "./server/party-local.mjs";
export default defineConfig({
  plugins: [react(), localParty()],
  server: {
    host: "127.0.0.1",
    port: 19473,
    strictPort: true,
    watch: { ignored: ["**/.runtime/**", "**/tmp/**"] },
  },
  preview: { host: "127.0.0.1", port: 19473, strictPort: true },
});
