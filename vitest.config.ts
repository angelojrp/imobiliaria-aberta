import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.{ts,tsx}"],
    globalSetup: ["test/global-setup.ts"],
    env: { NODE_ENV: "test" },
    // Os testes compartilham o banco de testes (instalação, usuários, sessões): um arquivo por vez.
    fileParallelism: false,
  },
});
