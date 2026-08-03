import { hash, isPageId } from "./ids.js";
import { PROMPT_VERSION } from "./prompts.js";

export const MAX_TOUR_PAGES = 20;

export class TourError extends Error {
  constructor(message) {
    super(message);
    this.name = "TourError";
  }
}

export function clipId({ fromId, toId, model, durationSeconds, resolution }) {
  return hash(`clip${PROMPT_VERSION}|${fromId}|${toId}|${model}|${durationSeconds}|${resolution}`);
}

export function tourId({ pageIds, model, durationSeconds, resolution }) {
  return hash(`tour${PROMPT_VERSION}|${pageIds.join(":")}|${model}|${durationSeconds}|${resolution}`);
}

// The client only sends ids: the shape of the chain is rebuilt from pagesMeta,
// never from what arrives over the network.
export function validateChain(pageIds, pagesMeta) {
  if (!Array.isArray(pageIds) || pageIds.length < 2) {
    throw new TourError("A video needs at least two pages.");
  }
  if (pageIds.length > MAX_TOUR_PAGES) {
    throw new TourError(`At most ${MAX_TOUR_PAGES} pages per video.`);
  }

  for (const id of pageIds) {
    if (!isPageId(id)) {
      throw new TourError("Invalid page identifier.");
    }
    if (!pagesMeta[id]) {
      throw new TourError("Page not found.");
    }
  }

  const pairs = [];
  for (let i = 1; i < pageIds.length; i += 1) {
    const fromId = pageIds[i - 1];
    const toId = pageIds[i];
    const meta = pagesMeta[toId];
    if (meta.parentId !== fromId) {
      throw new TourError("The selected pages do not form a continuous chain.");
    }
    const click = meta.parentClick;
    if (!click || !Number.isFinite(click.x) || !Number.isFinite(click.y)) {
      throw new TourError("A page is missing its click coordinates.");
    }
    pairs.push({
      fromId,
      toId,
      click: { x: click.x, y: click.y },
      style: meta.style === "photo" ? "photo" : "illustration",
    });
  }
  return pairs;
}

// --- Job: one clip at a time, in order, with a status the client can read ---

export function createJob({ id, pairs }) {
  return {
    id,
    status: "pending",
    clips: pairs.map((pair, index) => ({
      index,
      fromId: pair.fromId,
      toId: pair.toId,
      click: pair.click,
      style: pair.style,
      status: "pending",
      url: null,
      error: null,
    })),
  };
}

export function publicJob(job) {
  return {
    tourId: job.id,
    status: job.status,
    clips: job.clips.map(({ index, status, url, error }) => ({ index, status, url, error })),
  };
}

// After an error you can retry: the clips already done stay, the others go
// back to pending. The cached ones get skipped anyway.
export function armJob(job) {
  job.status = "pending";
  for (const clip of job.clips) {
    if (clip.status !== "ready") {
      clip.status = "pending";
      clip.error = null;
      clip.url = null;
    }
  }
  return job;
}

export async function runJob(job, generateClip) {
  job.status = "running";
  for (const clip of job.clips) {
    if (clip.status === "ready") continue;
    clip.status = "running";
    try {
      clip.url = await generateClip(clip);
      clip.status = "ready";
    } catch (err) {
      clip.status = "error";
      clip.error = err.message || "unknown error";
      job.status = "error";
      return job;
    }
  }
  job.status = "done";
  return job;
}
