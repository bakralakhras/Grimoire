// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*"],
    rules: {
      // Cached data and native audio lifecycles intentionally reset local state
      // when their external resource or account changes.
      "react-hooks/set-state-in-effect": "off",
    },
  }
]);
