import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        environment: "node",
        globalSetup: ["test/globalSetup.ts"],
        hookTimeout: 120_000,
        include: ["test/**/*.test.ts"],
        testTimeout: 60_000,
    },
});
