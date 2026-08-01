// Deposito in memoria degli asset generati (immagini e clip). Non tocca il
// disco: un riavvio del server azzera tutto, per scelta. Il tetto è sui byte,
// non sul numero di voci, perché una clip video pesa quanto dieci immagini.
export class MemoryStore {
  #entries = new Map(); // id -> { buffer, contentType }; l'ordine della Map è l'ordine LRU
  #evicted = new Set();
  #bytes = 0;

  constructor({ capBytes }) {
    this.capBytes = capBytes;
  }

  put(id, { buffer, contentType }) {
    if (buffer.length > this.capBytes) {
      throw new RangeError(
        `asset di ${buffer.length} byte più grande del cap di ${this.capBytes} byte`,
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
    // rimuovere e reinserire rimette la voce in coda: è il "tocco" della LRU
    this.#entries.delete(id);
    this.#entries.set(id, entry);
    return entry;
  }

  has(id) {
    return this.#entries.has(id);
  }

  // Serve a distinguere il 410 dal 404: un id mai visto non è "scaduto".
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
