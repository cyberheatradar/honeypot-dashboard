import { installAutoDetailGate } from "./hp-range-auto-detail-gate-r1.mjs";
const LEGACY_SCRIPTS = Object.freeze(["assets/hp-table-ui.js", "assets/poc-summary-allports-bootstrap.js?v=f362a713798a", "assets/hp-range-packet-presentation.js?v=94a02ac32c2c", "assets/poc-dual-map.js", "assets/poc-dual-unified-globe.js?v=c94380f467e0", "assets/poc-range-filter-counts.js?v=f5a7fca4b834", "assets/poc-r2-hp-sensor-data.js?v=cba317e01cab", "assets/poc-range-source-facets.js?v=ef3741f6f86d", "assets/poc-shared-source-stats.js?v=baec87e5e82d", "assets/search-filters.js?v=ec2b6acfd18a", "assets/ranking-click.js", "assets/poc-legacy-hp-status-preview.js?v=f1677860edf9", "assets/poc-r2-hp-ip-ranking-v2.js?v=1bded8f5f02e", "assets/poc-dual-port-insights.js", "assets/poc-lazy-sigma-analyze-tabs.js?v=e816903dfe20"]);

import "./hp-progress.mjs?v=ffb80bab8c37";
import { createDataLoader } from "./hp-data-loader.mjs";
import { createObservationData } from "./hp-observation-data.mjs?v=4a2f63675a2f";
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

// Work needed to show a number of days.
function viewStages(days,ranking,source=null){
  return [
    ["packet",days],["merge",days],
    ...(source?[[source,days],["filter",days]]:[]),
    ["draw",1],[ranking,days]
  ];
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

  const query=new URLSearchParams(location.search);
  const requested=[query.get("from"),query.get("to")];

  // Days in the address, before the published days are known.
  const span=Math.min(400,Math.max(1,Math.round(
    (Date.parse(requested[1])-Date.parse(requested[0]))/864e5
  )+1||1));

  const startup=window.HP_PROGRESS.start(
    "load","Opening dashboard",[
      ["open",2],["scripts",LEGACY_SCRIPTS.length],
      ...viewStages(span,"rankload")
    ]
  );

  let opened=0;

  const [packetSummary, summary] = await Promise.all([
    "startup-summary/packet.json",
    "startup-summary/source.json"
  ].map(async name=>{
    const value=await loader.get(name);
    startup.set("open",++opened);
    return value;
  }));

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

  // Shown above the page, so loading never moves the layout.
  const notice=document.createElement("p");

  notice.style.cssText=
    "position:fixed;top:12px;left:50%;transform:translateX(-50%);"+
    "z-index:50;margin:0;padding:10px 16px;border-radius:8px;"+
    "border:1px solid #42506a;background:#101b2c;color:#eff7ff";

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

  // The applied From/To range decides which days are loaded.
  // #f-day stays hidden: it carries the change event, and its
  // value when the range is a single day.
  const allDays=packetSummary.day_totals.map(r=>r[0]).sort();

  window.HP_DEFAULT_DAY=allDays.at(-1);

  const daySelect=document.getElementById("f-day");
  const fromSelect=document.getElementById("hp-day-from");
  const toSelect=document.getElementById("hp-day-to");
  const applyDays=document.getElementById("hp-day-apply");

  ensure(
    daySelect&&fromSelect&&toSelect&&applyDays&&
    allDays.length>0,
    "DAY_SELECT_MISSING"
  );

  const everyDay=[allDays[0],allDays.at(-1)];

  for(const select of [fromSelect,toSelect]){
    for(const day of [...allDays].reverse()){
      select.append(new Option(
        day+(day===allDays[0]?" (first day)":""),day
      ));
    }
  }

  // ISO dates compare correctly as text.
  const daysIn=([from,to])=>
    allDays.filter(day=>from<=day&&day<=to);

  const sameRange=(a,b)=>a[0]===b[0]&&a[1]===b[1];

  const chosenRange=()=>[fromSelect.value,toSelect.value];

  function refreshApply(){
    const range=chosenRange();
    const days=daysIn(range).length;

    applyDays.disabled=sameRange(range,loadedRange);
    applyDays.textContent=applyDays.disabled
      ?"Apply dates"
      :"Apply "+days+(days===1?" day":" days");
  }

  function setLoadedRange(range){
    loadedRange=range;

    daySelect.value=range[0]===range[1]?range[0]:"";
    [fromSelect.value,toSelect.value]=range;

    refreshApply();
  }

  let loadedRange=everyDay;
  let rangeBeforeDay=null;

  let detailPhase="summary";
  let detailPromise=null;
  let detailRows=0;
  let detailRequests=0;
  let detailMs=0;

  window.HP_DETAIL_STATE=Object.freeze({
    status:()=>({
      phase:detailPhase,
      from:loadedRange[0],
      to:loadedRange[1],
      rows:detailRows,
      requests:detailRequests,
      durationMs:detailMs,
      summaryActive:
        window.HP_PACKET_VIEW?.summaryActive
    })
  });

  function activateDetails(){
    if(detailPhase==="ready")return Promise.resolve();

    return detailPhase==="loading"?detailPromise:loadDetails(everyDay);
  }

  // Active filters and the sensor are kept.
  function loadDetails(range){
    const days=sameRange(range,everyDay)
      ?null:daysIn(range);

    detailPhase="loading";
    workspace.inert=true;
    workspace.style.opacity=".4";
    detailButton.disabled=true;

    setDetailNotice("");

    const count=(days||allDays).length;
    const scope=window.HP_HONEYPOT_SCOPE;

    const source=scope!=="all"?"sensor":
      window.HP_NEEDS_SOURCE_DETAILS()?"source":null;

    const outer=window.HP_PROGRESS.get("load");

    const progress=outer||window.HP_PROGRESS.start(
      "load","Loading "+[...new Set(range)].join(" to "),
      viewStages(count,source?"rank":"rankload",source)
    );

    let received=0;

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
          "packet-data",days,
          ()=>progress.set("packet",++received)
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

        setLoadedRange(range);

        await window.HP_PACKET_VIEW.activateDetails(full,days);
        announceDays();

        // Allow synchronous renderers and scheduled
        // microtasks to finish before unlocking controls.
        await new Promise(resolve=>setTimeout(resolve,0));
        await window.HP_RANKING_READY();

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
        workspace.style.opacity="";

        setDetailNotice("");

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
        if(!outer)progress.end();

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
    await startup.set("scripts",loaded.length);

    if(url === "assets/poc-summary-allports-bootstrap.js?v=f362a713798a"){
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

  function noOtherFilters(){
    return window.HP_HONEYPOT_SCOPE==="all"&&
      !window.HP_HTTP_GROUP_IP_SET&&
      !window.HP_TABLE_UI.listedActive&&
      ["f-country","f-port","f-asn","f-source-ip"]
        .every(id=>!document.getElementById(id)?.value);
  }

  // The map and rankings follow the new rows by themselves;
  // this updates the totals and the other tabs.
  function announceDays(){
    document.dispatchEvent(new Event("hp-honeypot-changed"));
  }

  async function changeRange(range){
    if(sameRange(range,loadedRange)){
      setLoadedRange(range);
      announceDays();
    }else if(!sameRange(range,everyDay)||!noOtherFilters()){
      await loadDetails(range);
    }else{
      // Unfiltered totals of all days need no details.
      setLoadedRange(range);
      detailPhase="summary";

      await window.HP_PACKET_VIEW.restoreSummary();
      announceDays();
    }

    const url=new URL(location.href);

    for(const [key,value] of [
      ["from",loadedRange[0]],["to",loadedRange[1]]
    ]){
      if(loadedRange[0]===window.HP_DEFAULT_DAY)
        url.searchParams.delete(key);
      else
        url.searchParams.set(key,value);
    }

    history.replaceState(history.state,"",url);
  }

  const idle=()=>["summary","ready"].includes(detailPhase);

  window.addEventListener("change",event=>{
    const target=event.target;

    if(target===fromSelect||target===toSelect){
      event.stopImmediatePropagation();

      // Nothing is loaded until the range is applied.
      if(fromSelect.value>toSelect.value){
        (target===fromSelect?toSelect:fromSelect)
          .value=target.value;
      }

      refreshApply();
      return;
    }

    if(target!==daySelect)return;

    event.stopImmediatePropagation();

    // One day was chosen in a table, or filters were cleared.
    const day=daySelect.value;
    const range=day?[day,day]:rangeBeforeDay||everyDay;

    // Keep the old selection until its data is replaced.
    daySelect.value=loadedRange[0]===loadedRange[1]
      ?loadedRange[0]:"";

    if(!idle())return;

    // Clicking the same day again returns to the earlier range.
    rangeBeforeDay=day&&day!==window.HP_DEFAULT_DAY
      ?rangeBeforeDay||loadedRange:null;

    void changeRange(range);
  },true);

  window.addEventListener("click",event=>{
    if(event.target!==applyDays)return;

    event.stopImmediatePropagation();

    if(!idle())return;

    rangeBeforeDay=null;
    void changeRange(chosenRange());
  },true);

  setLoadedRange(everyDay);

  const initialRange=
    requested.every(day=>allDays.includes(day))&&
    requested[0]<=requested[1]
      ?requested
      :[window.HP_DEFAULT_DAY,window.HP_DEFAULT_DAY];

  if(!sameRange(initialRange,everyDay)){
    await loadDetails(initialRange);
  }

  startup.end();

  document.getElementById(
    "hp-poc-status"
  ).remove();

  document.body.removeAttribute(
    "data-hp-poc-loading"
  );

  if(detailPhase!=="failed")workspace.inert=false;

  window.HP_PREPARE_SENSOR_SWITCH=async()=>{
    if(detailPhase!=="ready"){
      ensure(
        ["summary","loading"].includes(detailPhase),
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
    getPhase:()=>detailPhase,
    report:text=>{
      setDetailNotice(text);
      setTimeout(()=>setDetailNotice(""),4000);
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
  window.HP_PROGRESS.get("load")?.end();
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
