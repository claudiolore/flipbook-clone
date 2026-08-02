import "@testing-library/jest-dom/vitest";
import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

// senza `test.globals` in vitest.config.ts, `afterEach` non è globale: il
// cleanup automatico di RTL non si attiva da solo e il DOM di un test
// resterebbe montato per il successivo. Lo agganciamo qui una volta sola.
afterEach(cleanup);

// @testing-library/dom capisce che i timer sono finti solo controllando un
// oggetto globale `jest`: senza questo aggancio, `waitFor` non si accorge di
// vi.useFakeTimers() e resta ad aspettare un setInterval reale che non scatterà
// mai, bloccando il test per sempre invece di fallire con un timeout leggibile.
if (typeof (globalThis as { jest?: unknown }).jest === "undefined") {
  (globalThis as { jest?: unknown }).jest = {
    advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms),
  };
}
