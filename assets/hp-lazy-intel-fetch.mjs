const EXPECTED = Object.freeze({
  "data/source-ip-intel/preview.json": 1,
  "data/analyze/attack-tools.json": 2,
  "data/analyze/agentic.json": 2,
  "data/analyze/sigma-poc.json": 0
});

export function createIntelFetch(loader) {
  const paths = new Map();
  const pending = new Set();

  let requests = 0;
  let completed = 0;
  let failures = 0;

  function intelFetch(logical, options = {}) {
    requests++;

    const job = (async () => {
      try {
        if (
          typeof logical !== "string" ||
          !Object.hasOwn(EXPECTED, logical)
        ) {
          throw new Error("INTEL_PATH_NOT_ALLOWED");
        }

        if (
          Object.keys(options).some(k => k !== "cache") ||
          (
            options.cache !== undefined &&
            options.cache !== "no-store" &&
            options.cache !== "default"
          )
        ) {
          throw new Error("INTEL_OPTIONS_NOT_ALLOWED");
        }

        paths.set(
          logical,
          (paths.get(logical) || 0) + 1
        );

        const verified = await loader.get(logical);

        if (
          !verified ||
          typeof verified !== "object" ||
          Array.isArray(verified)
        ) {
          throw new Error("INVALID_INTEL_DOCUMENT");
        }

        const data = structuredClone(verified);

        completed++;

        return Object.freeze({
          ok: true,
          status: 200,
          json: async () => data
        });

      } catch (error) {
        failures++;
        throw error;
      }
    })();

    pending.add(job);

    job.then(
      () => pending.delete(job),
      () => pending.delete(job)
    );

    return job;
  }

  intelFetch.stats = () => ({
    requests,
    completed,
    failures,
    pending: pending.size,
    uniquePaths: paths.size,
    paths: Object.fromEntries(paths)
  });

  intelFetch.waitForInitial = async () => {
    while (pending.size) {
      await Promise.allSettled([...pending]);
    }

    if (
      failures !== 0 ||
      requests !== 5 ||
      completed !== 5 ||
      paths.size !== 3
    ) {
      throw new Error("INTEL_INITIALIZATION_FAILED");
    }

    for (const [name, count] of Object.entries(EXPECTED)) {
      if ((paths.get(name) || 0) !== count) {
        throw new Error("INTEL_REQUEST_COUNT_MISMATCH");
      }
    }

    return intelFetch.stats();
  };

  return Object.freeze(intelFetch);
}
