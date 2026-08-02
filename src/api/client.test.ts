import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, createPage, fetchTour } from "./client";

function mockFetch(status: number, body: unknown, ok = status < 400) {
  return vi.fn().mockResolvedValue({
    ok,
    status,
    json: async () => body,
  } as Response);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createPage", () => {
  it("restituisce la pagina dal corpo della risposta", async () => {
    const page = { id: "a".repeat(24), imageUrl: "/api/asset/x" };
    vi.stubGlobal("fetch", mockFetch(200, { page }));
    await expect(createPage({ query: "roma" })).resolves.toEqual(page);
  });

  it("trasforma un errore del server in ApiError con status e messaggio", async () => {
    vi.stubGlobal("fetch", mockFetch(410, { error: "uscita dalla memoria" }));
    const err = await createPage({ query: "roma" }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(410);
    expect(err.message).toBe("uscita dalla memoria");
  });

  it("sopravvive a un corpo non-JSON e non lo scambia per successo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      } as unknown as Response),
    );
    const err = await createPage({ query: "roma" }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(502);
  });
});

describe("fetchTour", () => {
  it("restituisce il job", async () => {
    const job = { tourId: "b".repeat(24), status: "running", clips: [] };
    vi.stubGlobal("fetch", mockFetch(200, job));
    await expect(fetchTour("b".repeat(24))).resolves.toEqual(job);
  });
});
