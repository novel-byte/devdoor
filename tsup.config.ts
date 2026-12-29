import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/authjs.ts", "src/custom.ts", "src/cli.ts"],
  format: ["esm"],
  clean: true,
  target: "node20",
});
