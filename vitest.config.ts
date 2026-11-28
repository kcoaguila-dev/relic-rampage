import { defineConfig } from "vitest/config";

// Test files run sequentially: the soak and perf tests assert wall-clock budgets
// (< 3000ms soak, < 5ms/tick perf) that measure the sim, not host CPU contention.
// On throttled/shared-CPU machines, parallel file workers oversubscribe the CPU
// and make those budgets flaky, so file parallelism is disabled for this suite.
export default defineConfig({
  test: { fileParallelism: false },
});
