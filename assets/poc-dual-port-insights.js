(() => {
  "use strict";

  // Derived only from published aggregated packet rows.
  // No raw IP addresses or new data collection.

  const byId = id => document.getElementById(id);

  const source = byId("hp-packet-data");
  const portBody = byId("map-port-rows");
  const countryBody = byId("countries");

  const daySelect = byId("f-day");
  const countrySelect = byId("f-country");
  const portSelect = byId("f-port");

  if (
    !source || !portBody || !countryBody ||
    !daySelect || !countrySelect || !portSelect
  ) {
    throw Error("PORT_INSIGHTS_REQUIRED_ELEMENTS_MISSING");
  }

  const parsed = JSON.parse(source.textContent);

  if (!Array.isArray(parsed.rows)) {
    throw Error("PORT_INSIGHTS_DATA_INVALID");
  }

  let packetRows = parsed.rows;

  const fmt = value =>
    Number(value).toLocaleString("en-US");

  const portTable = portBody.closest("table");
  const countryTable = countryBody.closest("table");

  if (!portTable || !countryTable) {
    throw Error("PORT_INSIGHTS_TABLE_MISSING");
  }

  const portHeaders =
    portTable.querySelectorAll("thead th");

  const countryHeaders =
    countryTable.querySelectorAll("thead th");

  if (
    portHeaders.length !== 3 ||
    countryHeaders.length !== 2
  ) {
    throw Error("PORT_INSIGHTS_HEADER_MISMATCH");
  }

  portTable.classList.add(
    "hp-port-four-columns"
  );

  portHeaders[1].textContent = "Packets";
  portHeaders[2].textContent = "Share";

  const countriesHeader = document.createElement("th");
  countriesHeader.textContent = "Countries";
  portHeaders[2].after(countriesHeader);

  countryTable.classList.add("hp-country-metrics");
  countryHeaders[1].textContent = "Packets";

  const targetedHeader = document.createElement("th");
  targetedHeader.textContent = "Unique ports";
  countryHeaders[1].after(targetedHeader);


  let scheduled = false;

  function schedule() {
    if (scheduled) return;

    scheduled = true;

    queueMicrotask(() => {
      scheduled = false;
      update();
    });
  }

  function update() {
    const kind = window.HP_KIND;

    if (kind !== "TCP_SYN" && kind !== "UDP") {
      throw Error("PORT_INSIGHTS_UNKNOWN_PROTOCOL");
    }

    const selectedDay = daySelect.value;
    const selectedCountry = countrySelect.value;
    const selectedPort = portSelect.value;



    const countriesByPort = new Map();
    const portsByCountry = new Map();
    const initial=window.HP_PACKET_VIEW.mode();

    const observationsByCountry =
      new Map(window.HP_PACKET_VIEW.summaryActive?initial.countries:[]);

    const observationsByPort =
      new Map(window.HP_PACKET_VIEW.summaryActive?initial.ports:[]);

    let total = window.HP_PACKET_VIEW.summaryActive?initial.packets:0;

    // Apply the same selections used by the map.

    for (const row of packetRows) {
      if (
        row.transport !== kind ||
        (selectedDay && row.day !== selectedDay)
      ) {
        continue;
      }

      const count = Number(row.count);

      if (
        !Number.isSafeInteger(count) ||
        count <= 0
      ) {
        continue;
      }

      const port = String(row.port);
      const country = String(row.country);


      total += count;

      observationsByPort.set(
        port,
        (observationsByPort.get(port) || 0) + count
      );

      observationsByCountry.set(
        country,
        (observationsByCountry.get(country) || 0)
        + count
      );

      if (!portsByCountry.has(country)) {
        portsByCountry.set(country, new Set());
      }

      portsByCountry.get(country).add(port);

      // Unknown GeoIP country is not counted as
      // an identified source country.

      if (/^[A-Z]{2}$/.test(country)) {
        if (!countriesByPort.has(port)) {
          countriesByPort.set(port, new Set());
        }

        countriesByPort.get(port).add(country);
      }
    }


    // RIGHT TOP: Packets / Share / Countries.

    for (const row of portBody.rows) {
      // The original map renderer creates three cells.
      // Add the fourth cell after each map update.

      if (row.cells.length === 1) {
        // No matching observations.
        row.cells[0].colSpan = 4;
        continue;
      }

      if (row.cells.length === 3) {
        const td = document.createElement("td");
        td.className = "number";
        row.appendChild(td);
      }

      if (row.cells.length !== 4) {
        throw Error("PORT_RANKING_COLUMNS_INVALID");
      }

      const cells = row.cells;

      const match = cells[0].textContent.match(
        /^\s*(\d{1,5})(?:\/tcp|\/udp)\b/
      );

      if (!match) {
        throw Error("PORT_RANKING_PORT_INVALID");
      }

      const port = String(Number(match[1]));

      const packets =
        observationsByPort.get(port) || 0;

      const countries =
        (window.HP_PACKET_VIEW.summaryActive?initial.portCountries.get(port):countriesByPort.get(port)?.size) || 0;

      cells[1].textContent = fmt(packets);

      cells[2].textContent = total
        ? (100 * packets / total).toFixed(1) + "%"
        : "0.0%";

      cells[3].textContent = fmt(countries);
    }

    // RIGHT BOTTOM: packets and unique targeted ports.

    // Match the original map renderer's ranking order.
    const ranking = [
      ...observationsByCountry.entries()
    ].sort(
      (a, b) =>
        b[1] - a[1] ||
        a[0].localeCompare(b[0])
    );

    if (ranking.length !== countryBody.rows.length) {
      throw Error("COUNTRY_RANKING_ROW_MISMATCH");
    }

    for (let i = 0; i < ranking.length; i++) {
      const tr = countryBody.rows[i];

      if (tr.cells.length === 2) {
        const td = document.createElement("td");
        td.className = "number";
        tr.appendChild(td);
      }

      if (tr.cells.length !== 3) {
        throw Error("COUNTRY_RANKING_COLUMNS_INVALID");
      }

      const country = tr.dataset.countryCode;

      if(!observationsByCountry.has(country)){
        throw Error("COUNTRY_METRIC_KEY_MISSING");
      }

      tr.cells[1].textContent = fmt(
        observationsByCountry.get(country)
      );
      tr.cells[2].textContent = fmt(
        (window.HP_PACKET_VIEW.summaryActive?initial.countryPorts.get(country):portsByCountry.get(country)?.size) || 0
      );
    }
  }

  for (const control of [
    daySelect,
    countrySelect,
    portSelect
  ]) {
    control.addEventListener("change", schedule);
  }

  // The existing map also updates tables directly
  // when a country or port is clicked.
  // Observe row replacement without modifying
  // either 2D or 3D rendering code.

  new MutationObserver(schedule).observe(
    portBody,
    {childList: true}
  );

  new MutationObserver(schedule).observe(
    countryBody,
    {childList: true}
  );

  document.addEventListener("hp-source-facets-rows",event=>{
    packetRows=event.detail.rankingRows||event.detail.rows;
    schedule();
  });
  schedule();
})();

// HP_FACET_INSIGHTS_V2

// HP_TABLE_CONTROLS_V1

// HP_ANALYZE_ROW_FOCUS_V1
