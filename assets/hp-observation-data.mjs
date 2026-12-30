const DEFINITIONS = Object.freeze({
  "port-time": Object.freeze({
    manifestSchema: "hp-porttime-delivery-manifest-v1",
    daySchema: "hp-porttime-day-v2",
    rowKey: "groups",
    dayKey: "day_utc",
    countKey: "packet_count",
    fields: Object.freeze([
      "country_code",
      "protocol",
      "destination_port",
      "packet_count"
    ])
  }),

  "packet-data": Object.freeze({
    manifestSchema: "hp-packet-delivery-manifest-v1",
    daySchema: "hp-packet-day-v2",
    rowKey: "rows",
    dayKey: "day",
    countKey: "count",
    fields: Object.freeze([
      "country",
      "port",
      "transport",
      "method",
      "signal",
      "count"
    ])
  })
});

function ensure(condition, message) {
  if (!condition) throw new Error(message);
}

function sameFields(actual, expected) {
  return Array.isArray(actual) &&
    actual.length === expected.length &&
    actual.every((v, i) => v === expected[i]);
}

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function createObservationData(loader) {
  ensure(
    loader &&
    typeof loader.get === "function" &&
    typeof loader.ready === "function",
    "INVALID_DATA_LOADER"
  );

  const manifests = new Map();

  function definition(kind) {
    ensure(
      Object.hasOwn(DEFINITIONS, kind),
      "UNKNOWN_OBSERVATION_KIND"
    );

    return DEFINITIONS[kind];
  }

  async function initialize(kind) {
    const def = definition(kind);

    const { manifest: release } =
      await loader.ready();

    const m = await loader.get(
      kind + "/manifest.json"
    );

    ensure(
      m.schema === def.manifestSchema &&
      m.source_commit === release.source_commit,
      "INVALID_OBSERVATION_MANIFEST"
    );

    ensure(
      sameFields(m.fields, def.fields),
      "INVALID_OBSERVATION_FIELDS"
    );

    ensure(
      m.source_metadata &&
      typeof m.source_metadata === "object" &&
      !Array.isArray(m.source_metadata) &&
      !Object.hasOwn(m.source_metadata, def.rowKey),
      "INVALID_SOURCE_METADATA"
    );

    ensure(
      Array.isArray(m.days) &&
      Array.isArray(m.row_order_runs) &&
      safeCount(m.row_count),
      "INVALID_OBSERVATION_STRUCTURE"
    );

    const days = new Map();
    let totalRows = 0;

    for (const entry of m.days) {
      ensure(
        /^\d{4}-\d{2}-\d{2}$/.test(entry.day),
        "INVALID_OBSERVATION_DAY"
      );

      ensure(
        !days.has(entry.day),
        "DUPLICATE_OBSERVATION_DAY"
      );

      ensure(
        entry.path === kind + "/" +
          entry.day + ".json" &&
        Object.hasOwn(release.objects, entry.path),
        "INVALID_DAY_PATH"
      );

      ensure(
        safeCount(entry.rows) &&
        safeCount(entry.packets),
        "INVALID_DAY_COUNTS"
      );

      days.set(entry.day, entry);
      totalRows += entry.rows;
    }

    ensure(
      totalRows === m.row_count,
      "MANIFEST_ROW_COUNT_MISMATCH"
    );

    const orderCounts = new Map();

    for (const run of m.row_order_runs) {
      ensure(
        Array.isArray(run) &&
        run.length === 2 &&
        days.has(run[0]) &&
        safeCount(run[1]) &&
        run[1] > 0,
        "INVALID_ROW_ORDER_RUN"
      );

      orderCounts.set(
        run[0],
        (orderCounts.get(run[0]) || 0) + run[1]
      );
    }

    for (const [day, entry] of days) {
      ensure(
        (orderCounts.get(day) || 0) === entry.rows,
        "ROW_ORDER_COUNT_MISMATCH"
      );
    }

    return { def, manifest: m, days };
  }

  function info(kind) {
    definition(kind);

    if (!manifests.has(kind)) {
      const promise = initialize(kind)
        .catch(error => {
          manifests.delete(kind);
          throw error;
        });

      manifests.set(kind, promise);
    }

    return manifests.get(kind);
  }

  async function listDays(kind) {
    const { days } = await info(kind);

    return Array.from(days.keys()).sort();
  }

  async function loadDay(kind, day) {
    const { def, days } = await info(kind);

    ensure(days.has(day), "UNKNOWN_OBSERVATION_DAY");

    const entry = days.get(day);
    const doc = await loader.get(entry.path);

    ensure(
      doc.schema === def.daySchema &&
      doc.day === day &&
      sameFields(doc.fields, def.fields) &&
      Array.isArray(doc.rows) &&
      doc.rows.length === entry.rows,
      "INVALID_DAILY_DOCUMENT"
    );

    let packets = 0;

    const rows = doc.rows.map(values => {
      ensure(
        Array.isArray(values) &&
        values.length === def.fields.length,
        "INVALID_DAILY_ROW"
      );

      const row = { [def.dayKey]: day };

      for (let i = 0; i < def.fields.length; i++) {
        row[def.fields[i]] = values[i];
      }

      ensure(
        safeCount(row[def.countKey]),
        "INVALID_PACKET_COUNT"
      );

      packets += row[def.countKey];

      return row;
    });

    ensure(
      packets === entry.packets,
      "DAILY_PACKET_COUNT_MISMATCH"
    );

    return { day, rows, packets };
  }

  // Without "only", every published day is loaded.
  async function loadAll(kind, only = null, onDay = null) {
    const { def, manifest, days } = await info(kind);

    const wanted = only === null
      ? Array.from(days.keys())
      : Array.from(new Set(only));

    const documents = await Promise.all(
      wanted.map(async day => {
        const doc = await loadDay(kind, day);
        onDay?.();
        return doc;
      })
    );

    const byDay = new Map(
      documents.map(doc => [doc.day, doc])
    );

    const offsets = new Map();
    const restored = [];

    for (const [day, length] of
         manifest.row_order_runs) {

      if (!byDay.has(day)) continue;

      const doc = byDay.get(day);
      const start = offsets.get(day) || 0;

      ensure(
        start + length <= doc.rows.length,
        "ROW_ORDER_OVERFLOW"
      );

      for (let i = start; i < start + length; i++) {
        restored.push(doc.rows[i]);
      }

      offsets.set(day, start + length);
    }

    ensure(
      restored.length === wanted.reduce(
        (n, day) => n + days.get(day).rows, 0
      ),
      "RESTORED_ROW_COUNT_MISMATCH"
    );

    for (const [day, doc] of byDay) {
      ensure(
        (offsets.get(day) || 0) === doc.rows.length,
        "UNCONSUMED_DAILY_ROWS"
      );
    }

    return {
      ...structuredClone(manifest.source_metadata),
      [def.rowKey]: restored
    };
  }

  return Object.freeze({
    listDays,
    loadDay,
    loadAll
  });
}
