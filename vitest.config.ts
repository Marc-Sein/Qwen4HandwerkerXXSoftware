import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Erlaubt TS-Quellen, die intern ".js"-Importe verwenden (NodeNext-Build),
    // im Testlauf auf ".ts" aufzulösen.
    extensionAlias: { ".js": [".ts", ".js"] },
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
