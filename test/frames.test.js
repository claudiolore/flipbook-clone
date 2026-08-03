import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { padTo16x9, PAPER } from "../lib/frames.js";

// makes a PNG filled with one colour, at the requested size
async function solid(width, height, color = { r: 10, g: 20, b: 30, alpha: 1 }) {
  return sharp({ create: { width, height, channels: 4, background: color } }).png().toBuffer();
}

async function size(buffer) {
  const meta = await sharp(buffer).metadata();
  return { width: meta.width, height: meta.height };
}

test("PAPER is the paper beige", () => {
  assert.deepEqual(PAPER, { r: 0xf3, g: 0xea, b: 0xd9, alpha: 1 });
});

test("a square image becomes 16:9 by growing sideways", async () => {
  const out = await padTo16x9(await solid(400, 400));
  const { width, height } = await size(out);
  assert.equal(height, 400, "the height must not change");
  assert.ok(width > 400, "it has to grow in width");
  assert.ok(Math.abs(width / height - 16 / 9) < 0.01, `ratio ${width}/${height}`);
});

test("a portrait image becomes 16:9 and stays within the 1280x720 cap", async () => {
  const out = await padTo16x9(await solid(300, 900));
  const { width, height } = await size(out);
  assert.ok(width <= 1280 && height <= 720, `${width}x${height} exceeds the cap`);
  assert.ok(Math.abs(width / height - 16 / 9) < 0.01);
});

test("an image wider than 16:9 grows in height", async () => {
  const out = await padTo16x9(await solid(1000, 200));
  const { width, height } = await size(out);
  assert.equal(width, 1000);
  assert.ok(height > 200);
  assert.ok(Math.abs(width / height - 16 / 9) < 0.01);
});

test("an image already 16:9 but bigger than the cap is scaled to 1280x720", async () => {
  const out = await padTo16x9(await solid(1600, 900));
  assert.deepEqual(await size(out), { width: 1280, height: 720 });
});

test("a real Gemini page (1376x768, 0.78% off 16:9) is not framed, only scaled to the cap", async () => {
  const out = await padTo16x9(await solid(1376, 768));
  const { width, height } = await size(out);
  assert.ok(width <= 1280 && height <= 720, `${width}x${height} exceeds the cap`);
  assert.ok(Math.abs(width / height - 16 / 9) < 0.02, `ratio ${width}/${height}`);
});

test("a frame smaller than the cap is never enlarged", async () => {
  const out = await padTo16x9(await solid(160, 90));
  assert.deepEqual(await size(out), { width: 160, height: 90 });
});

test("the added bands are beige and the content stays centred", async () => {
  const out = await padTo16x9(await solid(400, 400, { r: 10, g: 20, b: 30, alpha: 1 }));
  const { width } = await size(out);
  const raw = await sharp(out).raw().toBuffer({ resolveWithObject: true });
  const px = (x, y) => {
    const i = (y * raw.info.width + x) * raw.info.channels;
    return { r: raw.data[i], g: raw.data[i + 1], b: raw.data[i + 2] };
  };
  assert.deepEqual(px(1, 200), { r: 0xf3, g: 0xea, b: 0xd9 }, "left band beige");
  assert.deepEqual(px(width - 2, 200), { r: 0xf3, g: 0xea, b: 0xd9 }, "right band beige");
  assert.deepEqual(px(Math.floor(width / 2), 200), { r: 10, g: 20, b: 30 }, "content in the middle");
});

test("an unreadable buffer gives a clear error", async () => {
  await assert.rejects(() => padTo16x9(Buffer.from("not an image")), /unreadable/i);
});

// The "beige bands" test above uses a 400x400 that comes out at 711x400: it
// never touches the 1280x720 cap branch, so it proves nothing about that
// branch — the cap assertions elsewhere in this file are all purely
// dimensional, and a fit:"cover" (which CROPS instead of framing) would pass
// them all just the same. This test deliberately goes through the cap branch
// (300x900, portrait enough to pass both the framing and the resize) and checks
// the pixels: were the content cropped instead of scaled with bands, the middle
// column would not be full height in the original colour, and the edges would
// not be beige.
test("a very tall image, capped at 1280x720, is framed and not cropped", async () => {
  const contentColor = { r: 200, g: 30, b: 40, alpha: 1 };
  const out = await padTo16x9(await solid(300, 900, contentColor));
  const { width, height } = await size(out);
  assert.deepEqual({ width, height }, { width: 1280, height: 720 });

  const raw = await sharp(out).raw().toBuffer({ resolveWithObject: true });
  const px = (x, y) => {
    const i = (y * raw.info.width + x) * raw.info.channels;
    return { r: raw.data[i], g: raw.data[i + 1], b: raw.data[i + 2] };
  };

  // beige bands on both sides, not a crop of the red running to the edge
  assert.deepEqual(px(1, height / 2), { r: 0xf3, g: 0xea, b: 0xd9 }, "left band beige");
  assert.deepEqual(px(width - 2, height / 2), { r: 0xf3, g: 0xea, b: 0xd9 }, "right band beige");

  // the middle column is the original colour for the WHOLE height: a crop
  // (fit:"cover") would still be the right colour in the centre, so we also
  // check the top and the bottom to rule out a vertical crop that would have
  // cut the extremities of the original image away
  const cx = Math.floor(width / 2);
  assert.deepEqual(px(cx, 0), { r: 200, g: 30, b: 40 }, "content at the top of the middle column");
  assert.deepEqual(px(cx, height - 1), { r: 200, g: 30, b: 40 }, "content at the bottom of the middle column");

  // ~236 columns of centred content: 300×900 → framed to 1600×900 (16:9),
  // scaled by 0.8 down to the cap → 300×0.8=240 "ideal" columns, slightly
  // fewer because of the resize antialiasing at the content edges
  let firstContent = -1;
  let lastContent = -1;
  const midY = Math.floor(height / 2);
  for (let x = 0; x < width; x++) {
    const p = px(x, midY);
    if (p.r === 200 && p.g === 30 && p.b === 40) {
      if (firstContent === -1) firstContent = x;
      lastContent = x;
    }
  }
  const contentWidth = lastContent - firstContent + 1;
  assert.ok(
    Math.abs(contentWidth - 236) <= 6,
    `expected ~236 content columns, found ${contentWidth}`,
  );
});
