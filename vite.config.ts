import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// base "./"：GitHub Pages 子路徑 / 任意靜態主機點開就能玩。
export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
});
