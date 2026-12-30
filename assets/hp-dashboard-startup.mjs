import { createDayDetail } from "./hp-day-detail.mjs";
import { installAutoDetailGate } from "./hp-range-auto-detail-gate-r1.mjs";
const LEGACY_SCRIPTS = Object.freeze(["assets/hp-table-ui.js", "assets/poc-summary-allports-bootstrap.js", "assets/hp-range-packet-presentation.js?v=94d37b58a41f", "assets/poc-dual-map.js", "assets/poc-dual-unified-globe.js", "assets/poc-range-filter-counts.js", "assets/poc-r2-hp-sensor-data.js", "assets/poc-range-source-facets.js?v=efc329c46497", "assets/poc-shared-source-stats.js?v=216c3d4f80cd", "assets/search-filters.js", "assets/ranking-click.js", "assets/poc-legacy-hp-status-preview.js?v=068fb78fcc99", "assets/poc-r2-hp-ip-ranking-v2.js", "assets/poc-dual-port-insights.js", "assets/poc-lazy-sigma-analyze-tabs.js"]);

import { createDataLoader } from "./hp-data-loader.mjs";
import { createObservationData } from "./hp-observation-data.mjs?v=5b213310e34a";
import { createSourceFetch } from "./hp-shared-source-fetch.mjs";
import { createIntelFetch } from "./hp-lazy-intel-fetch.mjs";

const baseURL = "https://honeypot-data-api.cyberheatradar.workers.dev";

const message = document.getElementById(
  "hp-poc-message"
);

const retry = document.getElementById(
  "hp-poc-retry"
);

const started = performance.now();

const errors = [];
const loaded = [];
const calls = [];

let phase = "initializing";

let resolveSensorStartup;

window.HP_SENSOR_START_GATE=new Promise(resolve=>{
  resolveSensorStartup=resolve;
});

function ensure(condition, code) {
  if (!condition) throw new Error(code);
}

function report(next, text) {
  phase = next;
  message.textContent = text;
}

function onError(event) {
  if (event instanceof ErrorEvent) {
    errors.push(event.message || "LEGACY_SCRIPT_ERROR");
  }
}

window.addEventListener("error", onError);

retry.addEventListener("click", () => {
  location.reload();
});

const loader = createDataLoader({
  baseURL,

  fetchImpl: (url, options) => {
    const target = new URL(url);

    ensure(
      target.origin === baseURL &&
      target.search === "",
      "UNEXPECTED_API_REQUEST"
    );

    calls.push(target.pathname);

    return fetch(url, options);
  }
});

const observations = createObservationData(loader);

const sourceFetch = createSourceFetch(loader);

const intelFetch = createIntelFetch(loader);

let sourceSummary = null;

window.HPDataRuntime = Object.freeze({
  get sourceSummary() {
    if (!sourceSummary)
      throw Error("SOURCE_SUMMARY_NOT_READY");
    return sourceSummary;
  },
  loader,
  observations,
  sourceFetch,
  intelFetch
});

window.HP_POC_STARTUP = Object.freeze({
  status: () => ({
    phase,
    loadedScripts: [...loaded],
    startupErrors: [...errors],
    apiFetches: calls.length,
    loader: loader.stats()
  })
});

function waitForNativeLoad() {
  if (document.readyState === "complete") {
    return Promise.resolve();
  }

  return new Promise(resolve => {
    window.addEventListener(
      "load", resolve, { once: true }
    );
  });
}

function loadScript(relativeURL) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");

    script.async = false;
    script.src = new URL(
      relativeURL, document.baseURI
    ).href;

    script.onload = () => {
      loaded.push(relativeURL);

      if (errors.length) {
        reject(new Error("LEGACY_SCRIPT_EXECUTION_FAILED"));
      } else {
        resolve();
      }
    };

    script.onerror = () => {
      reject(new Error("LEGACY_SCRIPT_LOAD_FAILED"));
    };

    document.head.appendChild(script);
  });
}

async function run() {
  ensure(
    location.origin === "https://cyberheatradar.github.io",
    "INVALID_DASHBOARD_ORIGIN"
  );

  ensure(
    isSecureContext && crypto.subtle,
    "WEB_CRYPTO_UNAVAILABLE"
  );

  report(
    "fetching",
    "Loading verified startup summaries..."
  );

  const [packetSummary, summary] = await Promise.all([
    loader.get("startup-summary/packet.json"),
    loader.get("startup-summary/source.json")
  ]);

  const data={
    rows:[],
    total:packetSummary.total,
    summary_only:true
  };

  const releaseState = await loader.ready();

  const guiMetadata=releaseState.manifest.gui_metadata;

  ensure(
    guiMetadata&&
    guiMetadata.schema==="hp-gui-metadata-v1"&&
    typeof guiMetadata.latest_observed_jst==="string"&&
    /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/.test(
      guiMetadata.latest_observed_jst
    ),
    "GUI_METADATA_INVALID"
  );

  const latestObserved=document.getElementById(
    "hp-latest-observed"
  );

  ensure(
    latestObserved,
    "GUI_METADATA_TARGET_MISSING"
  );

  latestObserved.textContent=
    "Latest observed: "+
    guiMetadata.latest_observed_jst+
    " JST";


  ensure(
    summary.schema === "hp-source-summary-v1" &&
    summary.scope === "all" &&
    summary.source_generation ===
      releaseState.manifest.parent_generation &&
    summary.source_commit ===
      releaseState.manifest.source_commit &&
    summary.modes.all.packets === data.total,
    "SOURCE_SUMMARY_VALIDATION_FAILED"
  );

  sourceSummary = summary;

  ensure(
    packetSummary.schema==="hp-packet-summary-v1" &&
    packetSummary.scope==="all" &&
    packetSummary.source_generation===
      releaseState.manifest.parent_generation &&
    packetSummary.source_commit===
      releaseState.manifest.source_commit &&
    packetSummary.total===summary.modes.all.packets &&
    JSON.stringify(packetSummary.day_totals)===
      JSON.stringify(summary.day_totals),
    "PACKET_SUMMARY_VALIDATION_FAILED"
  );

  window.HP_PACKET_SUMMARY=packetSummary;

  const workspace=document.querySelector(".map-workspace");

  ensure(workspace,"MAP_WORKSPACE_MISSING");

  workspace.inert=true;

  const notice=document.createElement("p");

  const detailStatus=document.createElement("span");

  function setDetailNotice(text){
    detailStatus.textContent=text;
    notice.hidden=!text.trim();
    notice.style.display=notice.hidden?"none":"";
  }

  setDetailNotice("");

  const detailButton=document.createElement("button");

  detailButton.type="button";
  detailButton.id="hp-enable-details";
  detailButton.textContent="Enable detailed filters";
  detailButton.disabled=true;
  detailButton.hidden=true;

  notice.append(detailStatus,detailButton);
  workspace.before(notice);

  // Detailed rows grow with every day and sensor, so
  // filters start with the latest days only.
  const DETAIL_DAYS=30;
  const allDays=packetSummary.day_totals.map(r=>r[0]).sort();

  function detailRange(){
    const recent=allDays.slice(-DETAIL_DAYS);
    const selected=document.getElementById("f-day")?.value;

    return recent.length===allDays.length||
      (selected&&!recent.includes(selected))
        ?null:recent;
  }

  function showDetailRange(days){
    document.getElementById("hp-detail-range")?.remove();
    if(!days)return;

    const line=document.createElement("p");
    const button=document.createElement("button");

    line.id="hp-detail-range";
    line.style.cssText="margin:0 0 12px;font-size:.85rem";
    line.textContent=
      "Map, IP / ASN / port / country rankings and filters: last "+
      days.length+" days ("+days[0]+" to "+days.at(-1)+" UTC). ";

    button.type="button";
    button.textContent="Use all "+allDays.length+" days";
    button.addEventListener(
      "click",()=>{void loadDetails(null);},{once:true}
    );

    line.append(button);
    workspace.before(line);
  }

  let detailPhase="summary";
  let detailPromise=null;
  let detailRows=0;
  let detailRequests=0;
  let detailMs=0;

  window.HP_DETAIL_STATE=Object.freeze({
    status:()=>({
      phase:detailPhase,
      rows:detailRows,
      requests:detailRequests,
      durationMs:detailMs,
      summaryActive:
        window.HP_PACKET_VIEW?.summaryActive
    })
  });

  function activateDetails(){
    if(detailPromise)return detailPromise;
    if(detailPhase==="ready")return Promise.resolve();

    return loadDetails(detailRange());
  }

  // Runs again with null to extend the range to every day.
  function loadDetails(days){
    detailPhase="loading";
    workspace.inert=true;
    detailButton.disabled=true;

    setDetailNotice(
      "Loading verified details. Filters unavailable during loading. "
    );

    const before=calls.length;
    const startedAt=performance.now();

    detailPromise=(async()=>{
      let committed=false;
      const transitionErrors=[];

      const capture=event=>{
        transitionErrors.push(
          event.message||
          "DETAIL_RENDER_ERROR"
        );
      };

      const rejection=event=>{
        transitionErrors.push(
          String(event.reason?.message||
          "DETAIL_ASYNC_ERROR")
        );
      };

      try{
        const full=await observations.loadAll(
          "packet-data",days
        );

        ensure(
          Array.isArray(full.rows)&&
          full.total===packetSummary.total,
          "DETAIL_SCHEMA_INVALID"
        );

        const expected={TCP_SYN:0,UDP:0};

        for(const [day,tcp,udp] of packetSummary.day_totals){
          if(days&&!days.includes(day))continue;

          expected.TCP_SYN+=tcp;
          expected.UDP+=udp;
        }

        const totals={TCP_SYN:0,UDP:0};
        const lengths={TCP_SYN:0,UDP:0};

        for(const row of full.rows){
          ensure(
            Object.hasOwn(totals,row.transport)&&
            Number.isSafeInteger(row.count)&&
            row.count>0,
            "DETAIL_ROW_INVALID"
          );

          totals[row.transport]+=row.count;
          lengths[row.transport]++;
        }

        for(const kind of ["TCP_SYN","UDP"]){
          ensure(
            totals[kind]===expected[kind]&&
            (days||lengths[kind]===
              packetSummary.modes[kind].input_rows),
            "DETAIL_SUMMARY_MISMATCH"
          );
        }

        const pinned=await loader.ready();

        ensure(
          pinned.pointer.generation===
            releaseState.pointer.generation,
          "DETAIL_GENERATION_MISMATCH"
        );

        window.addEventListener("error",capture);
        window.addEventListener(
          "unhandledrejection",rejection
        );

        committed=true;

        await window.HP_PACKET_VIEW.activateDetails(full,days);

        // Allow synchronous renderers and scheduled
        // microtasks to finish before unlocking controls.
        await new Promise(resolve=>setTimeout(resolve,0));

        ensure(
          transitionErrors.length===0,
          "DETAIL_RENDER_FAILED"
        );

        ensure(
          !window.HP_PACKET_VIEW.summaryActive,
          "DETAIL_MODE_NOT_ACTIVE"
        );

        detailRows=full.rows.length;
        detailPhase="ready";

        workspace.inert=false;

        setDetailNotice("");
        showDetailRange(days);

        detailButton.hidden=true;

      }catch(error){
        detailPhase="failed";

        workspace.inert=true;

        setDetailNotice(
          "Detail activation failed. Reload to retry. "
        );

        detailButton.hidden=false;
        detailButton.disabled=false;
        detailButton.textContent="Reload";

        detailButton.addEventListener(
          "click",()=>location.reload(),{once:true}
        );

        console.error(
          "DETAIL_ACTIVATION_FAILED",
          {committed,error,transitionErrors}
        );

      }finally{
        detailRequests=calls.length-before;

        detailMs=Math.round(
          performance.now()-startedAt
        );

        window.removeEventListener("error",capture);
        window.removeEventListener(
          "unhandledrejection",rejection
        );
      }
    })();

    return detailPromise;
  }

  detailButton.addEventListener(
    "click",activateDetails,{once:true}
  );

  ensure(
    Array.isArray(data.rows) &&
    data.rows.length === 0 &&
    data.summary_only === true,
    "INVALID_RESTORED_PACKET_DATA"
  );

  const total =
    packetSummary.modes.TCP_SYN.packets+
    packetSummary.modes.UDP.packets;

  ensure(
    Number.isSafeInteger(total) &&
    total === data.total,
    "PACKET_TOTAL_MISMATCH"
  );

  const target = document.getElementById(
    "hp-packet-data"
  );

  ensure(
    target &&
    target.textContent.trim() === "",
    "PACKET_PLACEHOLDER_INVALID"
  );

  // Compatibility bridge for existing synchronous
  // JSON consumers. No HTML interpretation.

  const mapTarget = document.getElementById("map-data");

  ensure(
    mapTarget &&
    mapTarget.textContent.trim() === "",
    "MAP_PLACEHOLDER_INVALID"
  );


  target.textContent = JSON.stringify(data);

  report(
    "starting-gui",
    "Initializing existing GUI functions..."
  );

  await waitForNativeLoad();

  for (const url of LEGACY_SCRIPTS) {
    await loadScript(url);

    if(url === "assets/poc-summary-allports-bootstrap.js"){
      ensure(
        mapTarget.textContent.length > 0,
        "PACKET_MAP_BOOTSTRAP_FAILED"
      );
    }
  }

  document.dispatchEvent(
    new Event("hp-poc-dom-ready")
  );

  window.dispatchEvent(
    new Event("hp-poc-legacy-ready")
  );

  ensure(
    errors.length === 0,
    "LEGACY_STARTUP_ERROR"
  );

  ensure(
    loaded.length === LEGACY_SCRIPTS.length,
    "LEGACY_SCRIPT_COUNT_MISMATCH"
  );

  ensure(
    window.HP_HONEYPOT_READY &&
    typeof window.HP_HONEYPOT_READY.then === "function",
    "SOURCE_INITIALIZATION_PROMISE_MISSING"
  );

  await window.HP_HONEYPOT_READY;

  ensure(
    window.HP_HONEYPOT_SCOPE === "all",
    "SOURCE_INITIAL_SCOPE_MISMATCH"
  );

  ensure(
    sourceFetch.stats().failures === 0,
    "SOURCE_INITIALIZATION_FAILED"
  );

  await intelFetch.waitForInitial();

  ensure(
    window.HP_SIGMA_LAZY?.status().phase==="idle",
    "SIGMA_PRELOAD_DETECTED"
  );

  const initialLogicalObjects=[
    "startup-summary/source.json",
    "startup-summary/packet.json",
    "data/sensors/manifest.json",
    "data/source-ip-intel/preview.json",
    "data/analyze/agentic.json",
    "data/analyze/attack-tools.json"
  ];

  const allowedInitialPaths=new Set([
    "/current.json",
    "/"+releaseState.pointer.manifest_key,
    ...initialLogicalObjects.map(name=>{
      const entry=releaseState.manifest.objects[name];

      ensure(entry,"INITIAL_OBJECT_MISSING");

      return "/"+entry.object_key;
    })
  ]);

  ensure(
    calls.length===allowedInitialPaths.size &&
    new Set(calls).size===allowedInitialPaths.size &&
    calls.every(path=>allowedInitialPaths.has(path)),
    "INITIAL_API_INVENTORY_MISMATCH"
  );

  const state = await loader.ready();

  phase = "ready";

  window.HP_POC_RESULT = Object.freeze({
    result: "PASS",
    generation: state.pointer.generation,
    packetRows: data.rows.length,
    packetSummaryEnabled: true,
    summaryOnly: true,
    detailActivationAvailable: true,
    automaticDetailActivation: true,
    sigmaLazyLoading: true,
    sharedSourceDocuments: true,
    singleDayLazyLoading: true,
    detailedPacketDataFetched: false,
    originalPacketRows:
      packetSummary.modes.TCP_SYN.input_rows+
      packetSummary.modes.UDP.input_rows,
    legacyMapObjectFetched: false,
    activeMapCountries:
      packetSummary.modes[window.HP_KIND].unique_countries,
    activeMapPorts:
      packetSummary.modes[window.HP_KIND].unique_ports,
    packets: total,
    apiFetches: calls.length,
    sourceFetches: sourceFetch.stats().requests,
    sourceUniquePaths: sourceFetch.stats().uniquePaths,
    intelFetches: intelFetch.stats().requests,
    intelUniquePaths: intelFetch.stats().uniquePaths,
    intelFailures: intelFetch.stats().failures,
    sourceSummaryEnabled: true,
    sourceSummaryUniqueIPs:
      sourceSummary.modes.all.unique_ips,
    sourceSummaryUniqueASNs:
      sourceSummary.modes.all.unique_asns,
    legacyScripts: loaded.length,
    startupMs: Math.round(
      performance.now() - started
    )
  });

  document.getElementById(
    "hp-poc-status"
  ).remove();

  document.body.removeAttribute(
    "data-hp-poc-loading"
  );

  workspace.inert=false;


  const dayRange=createDayDetail({
    loader,
    observations
  });

  const daySelect=document.getElementById("f-day");

  ensure(
    daySelect?.tagName==="SELECT",
    "DAY_SELECT_MISSING"
  );

  let committedDay="";
  let dayBusy=false;
  let dayReplay=false;
  let dayTransitions=0;
  let dayFetches=0;
  let dayRows=0;
  let dayPackets=null;
  let dayProtocolTotals=null;
  let dayError=null;

  window.HP_DAY_RANGE=Object.freeze({
    status:()=>({
      phase:detailPhase,
      coverage:window.HP_PACKET_VIEW.coverage,
      day:window.HP_PACKET_VIEW.coverage==="day"
        ?committedDay:null,
      selectedDay:daySelect.value||null,
      transitions:dayTransitions,
      lastAdditionalFetches:dayFetches,
      rows:window.HP_PACKET_VIEW.coverage==="day"
        ?dayRows
        :window.HP_PACKET_VIEW.coverage==="full"
        ?detailRows:0,
      packets:window.HP_PACKET_VIEW.coverage==="day"
        ?dayPackets:null,
      protocolTotals:
        window.HP_PACKET_VIEW.coverage==="day"
        ?dayProtocolTotals:null,
      error:dayError
    })
  });

  function noOtherFilters(){
    return window.HP_HONEYPOT_SCOPE==="all"&&
      !window.HP_HTTP_GROUP_IP_SET&&
      !window.HP_TABLE_UI.listedActive&&
      ["f-country","f-port","f-asn","f-source-ip"]
        .every(id=>!document.getElementById(id)?.value);
  }

  function replayDayChange(){
    dayReplay=true;

    try{
      daySelect.dispatchEvent(
        new Event("change",{bubbles:true})
      );
    }finally{
      dayReplay=false;
    }
  }

  async function changeDay(requested){
    if(dayBusy)return;

    if(requested===committedDay){
      daySelect.value=committedDay;
      replayDayChange();
      return;
    }

    dayBusy=true;
    detailPhase="day-loading";
    workspace.inert=true;

    const previousOpacity=workspace.style.opacity;

    workspace.style.opacity="0";

    setDetailNotice("Loading verified date selection...");

    const before=calls.length;
    const transitionErrors=[];

    const capture=event=>{
      transitionErrors.push(
        event.message||
        event.reason?.message||
        "DAY_RENDER_ERROR"
      );
    };

    window.addEventListener("error",capture);
    window.addEventListener("unhandledrejection",capture);

    try{
      ensure(
        noOtherFilters(),
        "DAY_SCOPE_NOT_SUPPORTED"
      );

      if(requested){
        const detail=await dayRange.loadDay(
          requested
        );

        ensure(
          detail.generation===
            releaseState.pointer.generation,
          "DAY_GENERATION_MISMATCH"
        );

        ensure(
          [...daySelect.options].some(
            option=>option.value===requested
          ),
          "DAY_OPTION_MISSING"
        );

        daySelect.value=requested;

        window.HP_PACKET_VIEW.activateDay(detail);

        committedDay=requested;
        dayRows=detail.packetRows.length;
        dayPackets=detail.packets;
        dayProtocolTotals=detail.protocolTotals;
        detailPhase="day";

      }else{
        daySelect.value="";

        window.HP_PACKET_VIEW.restoreSummary();

        committedDay="";
        dayRows=0;
        dayPackets=null;
        dayProtocolTotals=null;
        detailPhase="summary";
      }

      replayDayChange();

      await new Promise(resolve=>setTimeout(resolve,0));

      ensure(
        transitionErrors.length===0,
        "DAY_RENDER_FAILED"
      );

      ensure(
        daySelect.value===committedDay,
        "DAY_SELECTION_CHANGED"
      );

      dayTransitions++;
      dayError=null;

      workspace.inert=false;
      workspace.style.opacity=previousOpacity;

      setDetailNotice(
        committedDay
          ?"Verified day: "+committedDay+" UTC."
          :""
      );

    }catch(error){
      detailPhase="failed";
      dayError=error.message;

      workspace.inert=true;

      setDetailNotice(
        "Date data unavailable (not zero observations). "
      );

      const retryDay=document.createElement("button");

      retryDay.type="button";
      retryDay.textContent="Reload";
      retryDay.addEventListener(
        "click",()=>location.reload(),{once:true}
      );

      notice.append(retryDay);

      console.error(
        "DAY_RANGE_FAILED",
        error,
        transitionErrors
      );

    }finally{
      dayFetches=calls.length-before;

      dayBusy=false;

      window.removeEventListener("error",capture);
      window.removeEventListener(
        "unhandledrejection",capture
      );
    }
  }

  window.addEventListener("change",event=>{
    if(event.target!==daySelect||dayReplay)
      return;

    // Full coverage already loaded: retain the
    // original filter behavior.
    if(detailPhase==="ready")
      return;

    event.stopImmediatePropagation();

    if(dayBusy||
       !["summary","day"].includes(detailPhase)){
      daySelect.value=committedDay;
      return;
    }

    const requested=daySelect.value;

    // Keep old selection until the new coverage
    // has been downloaded and validated.
    daySelect.value=committedDay;

    void changeDay(requested);
  },true);

  window.addEventListener("click",event=>{
    if(detailPhase!=="day"||
       !(event.target instanceof Element))
      return;

    const button=event.target.closest("button");

    if(!button||
       !workspace.contains(button)||
       button.textContent.trim()!=="Clear All Filters"||
       !noOtherFilters())
      return;

    event.preventDefault();
    event.stopImmediatePropagation();

    daySelect.value="";

    daySelect.dispatchEvent(
      new Event("change",{bubbles:true})
    );
  },true);


  window.HP_PREPARE_SENSOR_SWITCH=async()=>{
    if(detailPhase!=="ready"){
      ensure(
        ["summary","day","loading"].includes(detailPhase),
        "SENSOR_DETAIL_STATE_INVALID"
      );

      await activateDetails();
    }

    ensure(
      detailPhase==="ready"&&
      window.HP_PACKET_VIEW.coverage==="full"&&
      !window.HP_PACKET_VIEW.summaryActive,
      "SENSOR_FULL_DETAIL_REQUIRED"
    );
  };

  window.HP_AUTO_DETAIL=installAutoDetailGate({
    workspace,
    activate:activateDetails,
    getPhase:()=>detailPhase==="day"
      ?"summary":detailPhase,
    report:text=>{
      setDetailNotice(text);
    }
  });

  console.info(
    "HP_POC_RESULT",
    window.HP_POC_RESULT
  );

  window.removeEventListener(
    "error", onError
  );
}

run().then(()=>{
  resolveSensorStartup(true);
}).catch(error => {
  resolveSensorStartup(false);
  report(
    "failed",
    "GUI initialization failed: " + error.message
  );

  retry.hidden = false;

  console.error(
    "HP_POC_STARTUP_FAILED",
    error,
    errors
  );
});
