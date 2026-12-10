function ensure(condition,code){
  if(!condition)throw Error(code);
}

const SOURCE_MANIFEST=
  "data/source-stats/manifest.json";

export function createDayDetail({
  loader,
  observations
}){
  ensure(
    typeof loader?.get==="function"&&
    typeof loader?.ready==="function"&&
    typeof observations?.loadDay==="function",
    "INVALID_DAY_DETAIL_DEPENDENCIES"
  );

  let contextPromise=null;

  async function initialize(){
    const state=await loader.ready();

    const [source,packet]=await Promise.all([
      loader.get("startup-summary/source.json"),
      loader.get("startup-summary/packet.json")
    ]);

    for(const doc of [source,packet]){
      ensure(
        doc.scope==="all"&&
        doc.source_generation===
          state.manifest.parent_generation&&
        doc.source_commit===
          state.manifest.source_commit,
        "DAY_DETAIL_LINEAGE_MISMATCH"
      );
    }

    ensure(
      source.schema==="hp-source-summary-v1"&&
      packet.schema==="hp-packet-summary-v1",
      "DAY_DETAIL_SUMMARY_SCHEMA"
    );

    ensure(
      source.modes.all.packets===packet.total&&
      JSON.stringify(source.day_totals)===
        JSON.stringify(packet.day_totals),
      "DAY_DETAIL_SUMMARY_MISMATCH"
    );

    const days=new Map();

    for(const row of packet.day_totals){
      ensure(
        Array.isArray(row)&&row.length===3,
        "DAY_DETAIL_TOTAL_ROW_INVALID"
      );

      const [day,tcp,udp]=row;

      ensure(
        /^\d{4}-\d{2}-\d{2}$/.test(day)&&
        !days.has(day)&&
        Number.isSafeInteger(tcp)&&tcp>=0&&
        Number.isSafeInteger(udp)&&udp>=0,
        "DAY_DETAIL_TOTAL_VALUE_INVALID"
      );

      days.set(day,Object.freeze({tcp,udp}));
    }

    ensure(days.size>0,"DAY_DETAIL_NO_DAYS");

    const sum=[...days.values()].reduce(
      (n,d)=>n+d.tcp+d.udp,0
    );

    ensure(
      sum===packet.total,
      "DAY_DETAIL_ALL_TOTAL_MISMATCH"
    );

    return {
      generation:state.pointer.generation,
      total:packet.total,
      days
    };
  }

  function context(){
    if(!contextPromise){
      contextPromise=initialize().catch(error=>{
        contextPromise=null;
        throw error;
      });
    }

    return contextPromise;
  }

  async function listDays(){
    const ctx=await context();

    return [...ctx.days.keys()].sort();
  }

  async function loadDay(day){
    const ctx=await context();

    ensure(
      typeof day==="string"&&
      ctx.days.has(day),
      "UNKNOWN_DETAIL_DAY"
    );

    const expected=ctx.days.get(day);

    const sourceKey=
      "data/source-stats/"+day+".json";

    const [packet,manifest,source]=
      await Promise.all([
        observations.loadDay("packet-data",day),
        loader.get(SOURCE_MANIFEST),
        loader.get(sourceKey)
      ]);

    ensure(
      manifest.schema==="hp-source-manifest-v1"&&
      Array.isArray(manifest.days)&&
      manifest.days.includes(day)&&
      manifest.days.length===ctx.days.size&&
      new Set(manifest.days).size===ctx.days.size&&
      manifest.days.every(d=>ctx.days.has(d))&&
      manifest.total_packets===ctx.total,
      "DAY_DETAIL_SOURCE_MANIFEST_INVALID"
    );

    ensure(
      source.schema==="hp-source-day-v1"&&
      source.day===day&&
      Array.isArray(source.rows)&&
      Array.isArray(source.sources)&&
      Object.isFrozen(source),
      "DAY_DETAIL_SOURCE_SCHEMA"
    );

    ensure(
      packet.day===day&&
      Array.isArray(packet.rows),
      "DAY_DETAIL_PACKET_SCHEMA"
    );

    const pt={TCP_SYN:0,UDP:0};
    const st={TCP_SYN:0,UDP:0};

    for(const row of packet.rows){
      ensure(
        row.day===day&&
        Object.hasOwn(pt,row.transport)&&
        Number.isSafeInteger(row.count)&&
        row.count>0,
        "DAY_DETAIL_PACKET_ROW_INVALID"
      );

      pt[row.transport]+=row.count;
      Object.freeze(row);
    }

    for(const row of source.rows){
      ensure(
        Array.isArray(row)&&row.length===4,
        "DAY_DETAIL_SOURCE_ROW_INVALID"
      );

      const [p,port,index,count]=row;

      ensure(
        (p===0||p===1)&&
        Number.isSafeInteger(port)&&
        port>=0&&port<=65535&&
        Number.isSafeInteger(index)&&
        index>=0&&index<source.sources.length&&
        Number.isSafeInteger(count)&&count>0,
        "DAY_DETAIL_SOURCE_VALUE_INVALID"
      );

      st[p===0?"TCP_SYN":"UDP"]+=count;
    }

    ensure(
      pt.TCP_SYN===expected.tcp&&
      pt.UDP===expected.udp&&
      st.TCP_SYN===expected.tcp&&
      st.UDP===expected.udp&&
      packet.packets===expected.tcp+expected.udp,
      "DAY_DETAIL_PROTOCOL_TOTAL_MISMATCH"
    );

    const state=await loader.ready();

    ensure(
      state.pointer.generation===ctx.generation,
      "DAY_DETAIL_GENERATION_CHANGED"
    );

    return Object.freeze({
      schema:"hp-selected-day-detail-v1",
      generation:ctx.generation,
      scope:"all",
      coverage:"single-day",
      day,
      fullPeriod:false,
      packets:packet.packets,
      protocolTotals:Object.freeze(pt),
      packetRows:Object.freeze(packet.rows),
      sourceDocument:source
    });
  }

  return Object.freeze({
    listDays,
    loadDay
  });
}
