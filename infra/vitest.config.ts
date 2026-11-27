import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        include: ["test/**/*.test.ts"],
        // Synth bundles the Lambda with esbuild; give it time on cold CI runners.
        testTimeout: 120_000,
    },
});
