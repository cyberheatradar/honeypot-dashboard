const ALLOWED_BASES = new Set([

  "https://honeypot-data-api.cyberheatradar.workers.dev"
]);

const SHA256 = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;

function requireValid(condition, code) {
  if (!condition) throw new Error(code);
}

function isObject(value) {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value);
}

function freeze(value) {
  if (value && typeof value === "object") {
    Object.freeze(value);

    for (const child of Object.values(value)) {
      freeze(child);
    }
  }

  return value;
}

async function digest(bytes) {
  const hash = await globalThis.crypto.subtle.digest(
    "SHA-256", bytes
  );

  return Array.from(
    new Uint8Array(hash),
    b => b.toString(16).padStart(2, "0")
  ).join("");
}

function parse(bytes) {
  return JSON.parse(
    new TextDecoder("utf-8", {
      fatal: true
    }).decode(bytes)
  );
}

export function createDataLoader({
  baseURL,
  concurrency = 4,
  cacheBytes = 64 * 1024 * 1024,
  timeoutMs = 30000,
  fetchImpl = (...args) => globalThis.fetch(...args)
} = {}) {
  requireValid(
    ALLOWED_BASES.has(baseURL),
    "INVALID_API_BASE"
  );

  requireValid(
    Number.isInteger(concurrency) &&
    concurrency >= 1 && concurrency <= 4,
    "INVALID_CONCURRENCY"
  );

  requireValid(
    Number.isSafeInteger(cacheBytes) &&
    cacheBytes >= 0,
    "INVALID_CACHE_SIZE"
  );

  requireValid(
    Number.isSafeInteger(timeoutMs) &&
    timeoutMs > 0,
    "INVALID_TIMEOUT"
  );

  let bootstrap = null;
  let active = 0;
  let cachedBytes = 0;

  const queue = [];
  const cache = new Map();
  const inflight = new Map();

  const counters = {
    requests: 0,
    cacheHits: 0,
    inflightHits: 0,
    failures: 0,
    peakConcurrency: 0
  };

  function drain() {
    while (active < concurrency && queue.length) {
      const job = queue.shift();

      active++;

      counters.peakConcurrency = Math.max(
        counters.peakConcurrency, active
      );

      Promise.resolve()
        .then(job.task)
        .then(job.resolve, job.reject)
        .finally(() => {
          active--;
          drain();
        });
    }
  }

  function limited(task) {
    return new Promise((resolve, reject) => {
      queue.push({ task, resolve, reject });
      drain();
    });
  }

  async function request(key, noStore = false) {
    const controller = new AbortController();

    const timer = setTimeout(
      () => controller.abort(),
      timeoutMs
    );

    counters.requests++;

    try {
      const response = await fetchImpl(
        baseURL + "/" + key,
        {
          method: "GET",
          mode: "cors",
          credentials: "omit",
          redirect: "error",
          referrerPolicy: "no-referrer",
          cache: noStore ? "no-store" : "default",
          signal: controller.signal
        }
      );

      requireValid(
        response.status === 200,
        "HTTP_" + response.status
      );

      requireValid(
        (response.headers.get("content-type") || "")
          .toLowerCase()
          .startsWith("application/json"),
        "INVALID_CONTENT_TYPE"
      );

      return await response.arrayBuffer();

    } finally {
      clearTimeout(timer);
    }
  }

  function validateEntry(entry) {
    requireValid(
      isObject(entry),
      "INVALID_OBJECT_ENTRY"
    );

    requireValid(
      SHA256.test(entry.stored_sha256) &&
      SHA256.test(entry.json_sha256),
      "INVALID_OBJECT_HASH"
    );

    requireValid(
      entry.content_type === "application/json",
      "INVALID_OBJECT_TYPE"
    );

    requireValid(
      ["identity", "gzip"].includes(
        entry.content_encoding
      ),
      "INVALID_OBJECT_ENCODING"
    );

    const suffix = entry.content_encoding === "gzip"
      ? ".json.gz" : ".json";

    requireValid(
      entry.object_key ===
        "objects/sha256/" +
        entry.stored_sha256 + suffix,
      "INVALID_OBJECT_KEY"
    );

    for (const field of ["stored_bytes", "json_bytes"]) {
      requireValid(
        Number.isSafeInteger(entry[field]) &&
        entry[field] > 0,
        "INVALID_OBJECT_SIZE"
      );
    }

    if (entry.content_encoding === "identity") {
      requireValid(
        entry.stored_sha256 === entry.json_sha256 &&
        entry.stored_bytes === entry.json_bytes,
        "INVALID_IDENTITY_METADATA"
      );
    }
  }

  async function initialize() {
    const pointerBytes = await request(
      "current.json", true
    );

    requireValid(
      pointerBytes.byteLength <= 16384,
      "POINTER_TOO_LARGE"
    );

    const pointer = parse(pointerBytes);

    requireValid(
      isObject(pointer) &&
      pointer.schema === "hp-public-current-v1" &&
      SHA256.test(pointer.generation) &&
      COMMIT.test(pointer.source_commit),
      "INVALID_CURRENT_POINTER"
    );

    const manifestKey =
      "releases/" + pointer.generation +
      "/manifest.json";

    requireValid(
      pointer.manifest_key === manifestKey &&
      pointer.manifest_sha256 === pointer.generation,
      "INVALID_MANIFEST_REFERENCE"
    );

    const manifestBytes = await request(manifestKey);

    requireValid(
      manifestBytes.byteLength <= 8 * 1024 * 1024,
      "MANIFEST_TOO_LARGE"
    );

    requireValid(
      await digest(manifestBytes) ===
        pointer.manifest_sha256,
      "MANIFEST_SHA256_MISMATCH"
    );

    const manifest = parse(manifestBytes);

    requireValid(
      isObject(manifest) &&
      manifest.schema === "hp-public-generation-v1" &&
      manifest.source_commit === pointer.source_commit &&
      isObject(manifest.objects),
      "INVALID_GENERATION_MANIFEST"
    );

    const entries = Object.entries(manifest.objects);

    requireValid(
      entries.length === manifest.logical_object_count &&
      entries.length > 0,
      "INVALID_OBJECT_COUNT"
    );

    const physical = new Map();

    for (const [logical, entry] of entries) {
      requireValid(
        /^[A-Za-z0-9_.\/-]+\.json$/.test(logical) &&
        logical.split("/").every(
          part => part &&
            part !== "." &&
            part !== ".."
        ),
        "INVALID_LOGICAL_PATH"
      );

      validateEntry(entry);

      const previous = physical.get(entry.object_key);

      if (previous) {
        for (const k of [
          "stored_sha256",
          "json_sha256",
          "stored_bytes",
          "json_bytes",
          "content_encoding",
          "content_type"
        ]) {
          requireValid(
            previous[k] === entry[k],
            "CONFLICTING_OBJECT_METADATA"
          );
        }
      } else {
        physical.set(entry.object_key, entry);
      }
    }

    return freeze({ pointer, manifest });
  }

  function ready() {
    if (!bootstrap) {
      bootstrap = initialize().catch(error => {
        bootstrap = null;
        counters.failures++;
        throw error;
      });
    }

    return bootstrap;
  }

  function remember(key, value, bytes) {
    if (bytes > cacheBytes || cacheBytes === 0) {
      return;
    }

    while (
      cache.size &&
      cachedBytes + bytes > cacheBytes
    ) {
      const oldest = cache.keys().next().value;
      cachedBytes -= cache.get(oldest).bytes;
      cache.delete(oldest);
    }

    cache.set(key, { value, bytes });
    cachedBytes += bytes;
  }

  async function get(logical) {
    const { manifest } = await ready();

    requireValid(
      typeof logical === "string" &&
      Object.hasOwn(manifest.objects, logical),
      "UNKNOWN_LOGICAL_OBJECT"
    );

    const entry = manifest.objects[logical];
    const key = entry.object_key;

    if (cache.has(key)) {
      const hit = cache.get(key);

      cache.delete(key);
      cache.set(key, hit);

      counters.cacheHits++;

      return hit.value;
    }

    if (inflight.has(key)) {
      counters.inflightHits++;
      return inflight.get(key);
    }

    const promise = limited(async () => {
      const bytes = await request(key);

      // Fetch automatically decodes HTTP gzip.
      requireValid(
        bytes.byteLength === entry.json_bytes,
        "DATA_SIZE_MISMATCH"
      );

      requireValid(
        await digest(bytes) === entry.json_sha256,
        "DATA_SHA256_MISMATCH"
      );

      const value = freeze(parse(bytes));

      remember(key, value, bytes.byteLength);

      return value;
    }).catch(error => {
      counters.failures++;
      throw error;
    }).finally(() => {
      inflight.delete(key);
    });

    inflight.set(key, promise);

    return promise;
  }

  function stats() {
    return {
      ...counters,
      active,
      queued: queue.length,
      inflight: inflight.size,
      cachedObjects: cache.size,
      cachedBytes
    };
  }

  return Object.freeze({
    ready,
    get,
    stats
  });
}
