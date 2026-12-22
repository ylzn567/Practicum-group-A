import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const src = (path: string) => fileURLToPath(new URL("./src/" + path, import.meta.url));

export default defineConfig({
  plugins: [react()],
  // הכינויים של הקוד של קבוצה ב׳ (src/group-b), כמו ב-paths של tsconfig.json
  resolve: {
    alias: {
      "@group-b": src("group-b"),
      "@ds": src("design-system"),
      "@process": src("group-b/shared-rules/process.ts"),
      "@scoring": src("group-b/shared-rules/scoring.ts"),
      "@resume-policy": src("group-b/shared-rules/resume-file.ts"),
      "@validation": src("group-b/shared-rules/field-rules.ts"),
    },
  },
  server: {
    port: 5173,
    // כל קריאה ל-/api עוברת לשרת ה-Express — כך אין בעיות CORS בפיתוח
    proxy: {
      "/api": {
        target: "http://localhost:5000",
        changeOrigin: true,
      },
    },
  },
});
