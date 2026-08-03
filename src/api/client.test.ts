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
  it("returns the page out of the response body", async () => {
    const page = { id: "a".repeat(24), imageUrl: "/api/asset/x" };
    vi.stubGlobal("fetch", mockFetch(200, { page }));
    await expect(createPage({ query: "rome" })).resolves.toEqual(page);
  });

  it("turns a server error into an ApiError with status and message", async () => {
    vi.stubGlobal("fetch", mockFetch(410, { error: "left the memory" }));
    const err = await createPage({ query: "rome" }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(410);
    expect(err.message).toBe("left the memory");
  });

  it("survives a non-JSON body and does not mistake it for success", async () => {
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
    const err = await createPage({ query: "rome" }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(502);
  });
});

describe("fetchTour", () => {
  it("returns the job", async () => {
    const job = { tourId: "b".repeat(24), status: "running", clips: [] };
    vi.stubGlobal("fetch", mockFetch(200, job));
    await expect(fetchTour("b".repeat(24))).resolves.toEqual(job);
  });
});
