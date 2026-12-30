(function(root) {
  'use strict';

  function sourcePath(scope, day) {
    if (scope !== 'all' && !/^hp[0-9]{2}$/.test(scope))
      throw Error('INVALID_SENSOR');

    if (day !== 'manifest' && !/^\d{4}-\d{2}-\d{2}$/.test(day))
      throw Error('INVALID_DAY');

    return (scope === 'all'
      ? 'data/source-stats/'
      : 'data/sensors/' + scope + '/source-stats/')
      + day + '.json';
  }

  function packetRows(doc) {
    if (doc.schema !== 'hp-source-day-v1')
      throw Error('INVALID_SCHEMA');

    const groups = new Map();

    for (const [proto, port, idx, count] of doc.rows) {
      if (![0, 1].includes(proto) ||
          !Number.isInteger(port) ||
          port < 0 || port > 65535 ||
          !Number.isInteger(idx) ||
          !doc.sources[idx] ||
          !Number.isSafeInteger(count) ||
          count <= 0)
        throw Error('INVALID_ROW');

      const country = doc.sources[idx][3] || 'UNKNOWN';
      const transport = proto === 0 ? 'TCP_SYN' : 'UDP';
      const key = JSON.stringify([country, transport, port]);

      if (groups.has(key)) {
        groups.get(key).count += count;
      } else {
        groups.set(key, {
          day: doc.day,
          country,
          port: String(port),
          transport,
          method: '-',
          signal: '-',
          count
        });
      }
    }

    return [...groups.values()];
  }

  async function fetchJson(path) {
    const r = await window.HPDataRuntime.sourceFetch(path, {cache: 'no-store'});
    if (!r.ok) throw Error('HTTP_' + r.status);
    return r.json();
  }

  const api = Object.freeze({
    sourcePath,
    packetRows,
    fetchJson,
    loadSensors: () => fetchJson('data/sensors/manifest.json'),
    loadManifest: scope => fetchJson(sourcePath(scope, 'manifest')),
    // Shared read-only document: copying every day is slow.
    loadDay: async (scope, day) => (
      await window.HPDataRuntime.sourceFetch(
        sourcePath(scope, day), {readOnly: true}
      )
    ).json()
  });

  if (typeof module !== 'undefined' && module.exports)
    module.exports = api;
  else
    root.HPSensorData = api;
})(globalThis);
