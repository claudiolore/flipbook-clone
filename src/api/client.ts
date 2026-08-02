import type { Page, Point, TourJob, VideoConfig } from "../types";

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export type CreatePageBody =
  | { query?: string; photo?: { dataBase64: string; mimeType: string }; photoAsIs?: boolean }
  | { parentId: string; parentClick: Point };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError("Il server non risponde.", 0);
  }

  // res.ok si controlla PRIMA di leggere il corpo: un 502 di un proxy arriva
  // come HTML e res.json() lancerebbe, mascherando il vero codice di stato
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const message =
      body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string"
        ? (body as { error: string }).error
        : `Errore ${res.status}`;
    throw new ApiError(message, res.status);
  }

  return (await res.json()) as T;
}

const jsonPost = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export async function createPage(body: CreatePageBody): Promise<Page> {
  const data = await request<{ page: Page }>("/api/page", jsonPost(body));
  return data.page;
}

export function fetchVideoConfig(): Promise<VideoConfig> {
  return request<VideoConfig>("/api/video-config");
}

export function startTour(pageIds: string[]): Promise<TourJob> {
  return request<TourJob>("/api/tour", jsonPost({ pageIds }));
}

export function fetchTour(tourId: string): Promise<TourJob> {
  return request<TourJob>(`/api/tour/${tourId}`);
}
