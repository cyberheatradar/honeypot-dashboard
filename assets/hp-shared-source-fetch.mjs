const DAY = "\\d{4}-\\d{2}-\\d{2}";

const SOURCE_PATH = new RegExp(
  "^data/(?:source-stats/(?:manifest|" + DAY +
  ")|sensors/(?:manifest|hp\\d{2}/source-stats/" +
  "(?:manifest|" + DAY + "))|globe-world)\\.json$"
);

const SOURCE_DAY_PATH =
  /^data\/(?:source-stats|sensors\/hp\d{2}\/source-stats)\/\d{4}-\d{2}-\d{2}\.json$/;

export function isSourcePath(value) {
  return typeof value === "string" &&
    SOURCE_PATH.test(value);
}

export function createSourceFetch(loader) {
  const paths = new Map();

  let requests = 0;
  let completed = 0;
  let failures = 0;
  let sharedReads = 0;
  let cloneReads = 0;

  async function sourceFetch(logical, options = {}) {
    requests++;

    try {
      if (!isSourcePath(logical)) {
        throw new Error("SOURCE_PATH_NOT_ALLOWED");
      }

      if (
        Object.keys(options).some(
          k => k !== "cache" && k !== "readOnly"
        ) ||
        (
          options.cache !== undefined &&
          options.cache !== "no-store" &&
          options.cache !== "default"
        )
      ) {
        throw new Error("SOURCE_OPTIONS_NOT_ALLOWED");
      }

      const readOnly=options.readOnly===true;

      if(Object.hasOwn(options,"readOnly")&&
         (!readOnly||!SOURCE_DAY_PATH.test(logical))){
        throw Error("SOURCE_READONLY_NOT_ALLOWED");
      }

      paths.set(
        logical,
        (paths.get(logical) || 0) + 1
      );

      const data = await loader.get(logical);

      if(readOnly&&(
        data.schema!=="hp-source-day-v1"||
        !Array.isArray(data.rows)||
        !Array.isArray(data.sources)||
        !Object.isFrozen(data)||
        !Object.isFrozen(data.rows)||
        !Object.isFrozen(data.sources)
      )){
        throw Error("SOURCE_READONLY_DOCUMENT_INVALID");
      }

      completed++;

      // Compatibility interface for legacy JSON consumers.
      // Each consumer receives an independent object.
      // No native fetch fallback is permitted.
      return Object.freeze({
        ok: true,
        status: 200,
        json: async () => {
          if(readOnly){
            sharedReads++;
            return data;
          }

          cloneReads++;
          return structuredClone(data);
        }
      });

    } catch (error) {
      failures++;
      throw error;
    }
  }

  sourceFetch.stats = () => ({
    requests,
    completed,
    failures,
    sharedReads,
    cloneReads,
    uniquePaths: paths.size,
    paths: Object.fromEntries(paths)
  });

  return Object.freeze(sourceFetch);
}
