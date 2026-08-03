import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

// without `test.globals` in vitest.config.ts, `afterEach` is not global: RTL's
// automatic cleanup does not kick in by itself and one test's DOM would stay
// mounted for the next one. We hook it here once and for all.
afterEach(cleanup);
