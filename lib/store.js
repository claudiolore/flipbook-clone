// In-memory store for the generated assets (images and clips). It never
// touches the disk: restarting the server wipes everything, by design. The cap
// is on bytes, not on the number of entries, because one video clip weighs as
// much as ten images.
export class MemoryStore {
  #entries = new Map(); // id -> { buffer, contentType }; the Map order is the LRU order
  #evicted = new Set();
  #bytes = 0;

  constructor({ capBytes }) {
    this.capBytes = capBytes;
  }

  put(id, { buffer, contentType }) {
    if (buffer.length > this.capBytes) {
      throw new RangeError(
        `asset of ${buffer.length} bytes is larger than the cap of ${this.capBytes} bytes`,
      );
    }
    const existing = this.#entries.get(id);
    if (existing) {
      this.#bytes -= existing.buffer.length;
      this.#entries.delete(id);
    }
    this.#entries.set(id, { buffer, contentType });
    this.#bytes += buffer.length;
    this.#evicted.delete(id);
    this.#evict();
  }

  get(id) {
    const entry = this.#entries.get(id);
    if (!entry) return undefined;
    // deleting and re-inserting moves the entry to the back: this is the LRU "touch"
    this.#entries.delete(id);
    this.#entries.set(id, entry);
    return entry;
  }

  has(id) {
    return this.#entries.has(id);
  }

  // Tells a 410 apart from a 404: an id never seen is not "expired".
  wasEvicted(id) {
    return this.#evicted.has(id);
  }

  stats() {
    return { entries: this.#entries.size, bytes: this.#bytes, capBytes: this.capBytes };
  }

  #evict() {
    while (this.#bytes > this.capBytes) {
      const oldest = this.#entries.keys().next().value;
      if (oldest === undefined) break;
      this.#bytes -= this.#entries.get(oldest).buffer.length;
      this.#entries.delete(oldest);
      this.#evicted.add(oldest);
    }
  }
}
