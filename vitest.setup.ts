import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

// senza `test.globals` in vitest.config.ts, `afterEach` non è globale: il
// cleanup automatico di RTL non si attiva da solo e il DOM di un test
// resterebbe montato per il successivo. Lo agganciamo qui una volta sola.
afterEach(cleanup);
