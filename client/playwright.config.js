import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  timeout: 60000,
  expect: {
    timeout: 10000
  },
  use: {
    headless: true
  },
  reporter: "list"
});
