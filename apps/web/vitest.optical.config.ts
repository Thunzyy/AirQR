import { defineConfig } from "vitest/config";
import web from "./vitest.config";

// Only include DOM-free suites that do not change shared globals or mock modules.
// The normal test run still executes every file in an isolated browser environment.
export default defineConfig({
  resolve: web.resolve,
  test: {
    environment: "node",
    maxWorkers: 1,
    isolate: false,
    include: [
      "test-runners/bandColors.test.ts",
      "test-runners/colorFusion.test.ts",
      "test-runners/gifAssemblyPipeline.test.ts",
      "test-runners/gifDecoderWorkerMessages.test.ts",
      "test-runners/gridComparison.test.ts",
      "test-runners/layerMeasurements.test.ts",
      "test-runners/moduleColors.test.ts",
      "test-runners/paletteMeasurement.test.ts",
      "test-runners/scanRegion.test.ts",
      "test-runners/scanWorkerMessages.test.ts",
    ],
  },
});
