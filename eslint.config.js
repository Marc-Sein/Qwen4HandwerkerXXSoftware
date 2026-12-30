/**
 * ESLint-Flat-Config: faengt echte Fehler (toter Code, Hook-Fehler), keine
 * Stil-Kleinigkeiten. Build-Ordner ausgeschlossen. Node-Skripte (.mjs) kennen
 * console/process; React-Hooks: rules-of-hooks = Fehler, exhaustive-deps = Rat.
 */
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

export default tseslint.config(
  { ignores: ["dist", "public", "node_modules", "coverage", "frontend/dist", "eslint.config.js"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Node-Skripte kennen console/process/module/etc.
    files: ["**/*.mjs", "scripts/**/*.js", "migration/**/*.js"],
    languageOptions: { globals: globals.node },
  },
  {
    // React-Frontend: Hooks-Regeln. exhaustive-deps ist ratgebend -> Warnung.
    files: ["frontend/src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  {
    rules: {
      // Handler-Signaturen (Fastify) bringen oft ungenutzte Argumente mit;
      // nur echte tote Variablen melden.
      "@typescript-eslint/no-unused-vars": ["error", { args: "none", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/no-empty-object-type": "off",
    },
  },
);