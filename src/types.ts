export interface Point {
  x: number;
  y: number;
}

export type PageStyle = "illustration" | "photo";

export interface Page {
  id: string;
  imageUrl: string;
  parentId: string | null;
  parentClick: Point | null;
  initialQuery: string | null;
  style: PageStyle;
  sourcePhoto: string | null;
  width: number;
  height: number;
}

export type ClipStatus = "pending" | "running" | "ready" | "error";

export interface Clip {
  index: number;
  status: ClipStatus;
  url: string | null;
  error: string | null;
}

export type TourStatus = "pending" | "running" | "done" | "error";

export interface TourJob {
  tourId: string;
  status: TourStatus;
  clips: Clip[];
}

export interface VideoConfig {
  model: string;
  durationSeconds: number;
  resolution: string;
  costPerSecondUsd: number | null;
}

export interface PhotoDraft {
  dataBase64: string;
  mimeType: string;
  name: string;
  previewUrl: string;
}
