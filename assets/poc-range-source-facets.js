(() => {
  'use strict';
  // HP_SOURCE_FACETS_V2
  const get=id=>document.getElementById(id);
  const day=get('f-day');
  const proto=get('hp-kind');
  const country=get('f-country');
  const port=get('f-port');
  const filters=port?.closest('.filters');
  const source=get('hp-packet-data');
  const base=get('map-data');

  if(!day||!proto||!country||!port||!filters||!source||!base)
    throw Error('SOURCE_FILTER_ELEMENTS_MISSING');

  if(get('f-asn')||get('f-source-ip'))
    throw Error('SOURCE_FILTER_ALREADY_EXISTS');

  let original=JSON.parse(base.textContent).rows;
  const packets=JSON.parse(source.textContent);
  if(!Array.isArray(original)||!Array.isArray(packets.rows))
    throw Error('SOURCE_FILTER_DATA_INVALID');

  const asn=document.createElement('select');
  asn.id='f-asn';
  asn.disabled=true;
  asn.append(new Option('Loading ASNs...',''));

  const asnLabel=document.createElement('label');
  asnLabel.textContent='ASN';
  asnLabel.append(asn);
  filters.append(asnLabel);

  const ip=document.createElement('input');
  ip.id='f-source-ip';
  ip.type='search';
  ip.placeholder='All / exact IP';
  ip.autocomplete='off';
  ip.maxLength=45;
  ip.disabled=true;

  const ipLabel=document.createElement('label');
  ipLabel.textContent='Source IP';
  ipLabel.append(ip);
  filters.append(ipLabel);

  const suggestions=document.createElement('datalist');
  suggestions.id='hp-source-ip-list';
  ip.setAttribute('list',suggestions.id);
  filters.append(suggestions);


  window.HP_SOURCE_ASN='';
  window.HP_SOURCE_IP='';

  let documents=[];
  let loadedTotal=0;
  let applyTicket=0;

  window.HP_GET_ACTIVE_SOURCE_DAY=(scope,day)=>{
    if(scope!==window.HP_HONEYPOT_SCOPE)
      return undefined;

    return documents.find(doc=>doc.day===day);
  };
  let allDetailsPromise=null;
  window.HP_HONEYPOT_SCOPE='all';
  let timer=null;

  const fmt=n=>Number(n).toLocaleString('en-US');


  async function initializeSummary(){
    const summary=window.HPDataRuntime.sourceSummary;
    const mode=summary.modes.all;

    if(mode.packets!==packets.total)
      throw Error('SOURCE_SUMMARY_TOTAL_MISMATCH');

    const changed=window.HP_HONEYPOT_SCOPE!=='all';
    const previousAsn=asn.value;

    asn.replaceChildren(new Option('All ASNs',''));
    suggestions.replaceChildren();

    for(const [number,organization,count] of
      [...mode.asn_rows].sort((a,b)=>b[2]-a[2])){

      const key=number===null?'?':String(number);
      const label=number===null?'Unknown ASN':'AS'+number;

      asn.append(new Option(
        label+(organization?' · '+organization:'')+
        // The count covers every day, not a selected one.
        (window.HP_PACKET_VIEW.detailDays
          ?'':' ('+fmt(count)+')'),
        key
      ));
    }

    for(const [address] of [...mode.ip_rows]
      .filter(([address])=>Boolean(address))
      .sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))
      .slice(0,500)){
      suggestions.append(new Option(address,address));
    }

    window.HP_HONEYPOT_DAY_TOTALS=
      summary.day_totals.flatMap(([day,tcp,udp])=>[
        {day,transport:'TCP_SYN',count:tcp},
        {day,transport:'UDP',count:udp}
      ]);

    documents=[];
    window.HP_HONEYPOT_SCOPE='all';

    if(changed){
      asn.value='';
      ip.value='';
    }else{
      asn.value=previousAsn;
    }

    const selector=get('f-honeypot');
    if(selector)selector.value='all';

    asn.disabled=false;
    ip.disabled=false;

    const applied=await apply();

    if(applied===false)
      throw Error('SOURCE_DETAIL_INITIALIZATION_FAILED');
  }

  const chosenDays=()=>
    window.HP_PACKET_VIEW.detailDays?.size||
    window.HP_PACKET_SUMMARY.day_totals.length;

  // Everything shown covers the chosen days, so the map and
  // the tables need one row per country and port, not per day.
  function addCount(countries,country,port,count){
    let ports=countries.get(country);

    if(!ports)countries.set(country,ports=new Map());

    ports.set(port,(ports.get(port)||0)+count);
  }

  function toRows(countries){
    const rows=[];

    for(const [country,ports] of countries){
      for(const [port,count] of ports){
        rows.push({
          day:day.value,
          country,
          transport:window.HP_KIND,
          port:String(port),
          method:'-',
          signal:'-',
          count
        });
      }
    }

    return rows;
  }

  window.HP_NEEDS_SOURCE_DETAILS=()=>Boolean(
    asn.value||ip.value.trim()||
    window.HP_HTTP_GROUP_IP_SET||
    window.HP_TABLE_UI.listedActive
  );

  function loadAllDetails(){
    if(allDetailsPromise)return allDetailsPromise;

    const days=chosenDays();
    const outer=window.HP_PROGRESS.get('load');

    const progress=outer||window.HP_PROGRESS.start(
      'load','Loading source details',[
        ['source',days],['filter',days],
        ['draw',1],['rank',days]
      ]
    );

    // Results on screen are not current while this runs.
    const workspace=filters.closest('.map-workspace');
    const focused=document.activeElement;

    if(!outer){
      workspace.inert=true;
      workspace.style.opacity='.4';
    }

    allDetailsPromise=(async()=>{
      try{
        const {nextDocuments}=
          await readDocuments('all','source');

        let total=0;

        for(const data of nextDocuments){
          await window.HP_PROGRESS.breathe();

          for(const [p,port,index,count] of data.rows){
            if((p!==0&&p!==1)||
               !Number.isSafeInteger(port)||
               port<0||port>65535||
               !Number.isSafeInteger(index)||
               index<0||index>=data.sources.length||
               !Number.isSafeInteger(count)||count<=0)
              throw Error('SOURCE_ROW_INVALID');

            total+=count;
          }
        }

        // Both datasets must agree over the same days.
        if(total!==loadedTotal)
          throw Error('SOURCE_DETAIL_TOTAL_MISMATCH');

        if(window.HP_HONEYPOT_SCOPE==='all'){
          documents=nextDocuments;
          await apply();
          await window.HP_RANKING_READY();
        }

        if(!outer){
          workspace.inert=false;
          workspace.style.opacity='';
          focused?.focus?.({preventScroll:true});
        }

        return true;

      }catch(error){
        const dialog=document.createElement('dialog');
        const message=document.createElement('p');

        message.textContent=
          'Source details unavailable. Results are not current.';

        const retry=document.createElement('button');
        retry.type='button';
        retry.textContent='Reload';
        retry.addEventListener('click',()=>location.reload());

        dialog.append(message,retry);

        dialog.addEventListener('cancel',event=>{
          event.preventDefault();
        });

        document.body.append(dialog);
        dialog.showModal();

        console.error('SOURCE_DETAILS_LOAD',error);

        return false;

      }finally{
        if(!outer)progress.end();
        allDetailsPromise=null;
      }
    })();

    return allDetailsPromise;
  }

  function requireRangeTransition(){
    if(window.HP_HONEYPOT_SCOPE!=='all'||
       asn.value||ip.value.trim()||
       country.value||port.value||
       window.HP_HTTP_GROUP_IP_SET||
       window.HP_TABLE_UI.listedActive){
      throw Error('RANGE_TRANSITION_STATE_INVALID');
    }
  }

  window.HP_RESTORE_PACKET_SUMMARY=function(){
    requireRangeTransition();

    if(day.value)
      throw Error('SUMMARY_RESTORE_DAY_NOT_CLEARED');

    original=[];
    loadedTotal=0;

    return initialize();
  };

  window.HP_ACCEPT_PACKET_DETAILS=async function(data){
    if(!data||!Array.isArray(data.rows)||
       data.total!==packets.total)
      throw Error('DETAIL_TRANSITION_STATE_INVALID');

    const kind=window.HP_KIND;

    const progress=window.HP_PROGRESS.get('load');
    const days=chosenDays();
    const countries=new Map();
    let total=0;

    for(let i=0;i<data.rows.length;i++){
      if(i%50000===0)
        await progress?.set('merge',days*i/data.rows.length);

      const row=data.rows[i];

      total+=row.count;

      if(row.transport===kind)
        addCount(countries,row.country,row.port,row.count);
    }

    progress?.set('merge',days);

    original=toRows(countries);
    loadedTotal=total;

    // Reload the current scope and keep its filters.
    return initialize(window.HP_HONEYPOT_SCOPE);
  };

  // A newer call replaces one that is still counting.
  async function apply(){
    if(asn.disabled)return;

    const selectedAsn=asn.value;
    const selectedIp=ip.value.trim();
    const group=window.HP_HTTP_GROUP_IP_SET;
    const all=window.HP_HONEYPOT_SCOPE==='all';
    const needsDetails=window.HP_NEEDS_SOURCE_DETAILS();

    if(all&&needsDetails&&documents.length===0){
      return loadAllDetails();
    }

    const ticket=++applyTicket;

    window.HP_SOURCE_ASN=selectedAsn;
    window.HP_SOURCE_IP=selectedIp;

    const days=documents.length||chosenDays();
    const load=window.HP_PROGRESS.get('load');

    const progress=load||window.HP_PROGRESS.start(
      'filter','Applying filters',[
        ...(all&&!needsDetails?[]:[['filter',days]]),
        ['draw',1],['rank',days]
      ]
    );

    try{
      let rows=original;
      let rankingRows=original;

      if(!all||needsDetails){
        const kind=window.HP_KIND==='UDP'?1:0;
        const counts=new Map();
        const rankCounts=new Map();

        for(let i=0;i<documents.length;i++){
          await progress.set('filter',i);
          if(ticket!==applyTicket)return;

          const data=documents[i];

          const allowed=data.sources.map(
            ([address])=>window.HP_TABLE_UI.allows(address)
          );

          const matched=data.sources.map(([address,number])=>
            (!selectedAsn||selectedAsn===
              (number===null?'?':String(number)))&&
            (!selectedIp||address===selectedIp)&&
            (!group||group.has(address))
          );

          for(const [p,dport,index,count] of data.rows){
            if(p!==kind||!allowed[index])continue;

            const country=data.sources[index][3]||'UNKNOWN';

            addCount(rankCounts,country,dport,count);

            if(matched[index])
              addCount(counts,country,dport,count);
          }
        }

        progress.set('filter',days);

        rows=toRows(counts);
        rankingRows=toRows(rankCounts);
      }

      await progress.set('draw',0);
      if(ticket!==applyTicket)return;

      document.dispatchEvent(new CustomEvent(
        'hp-source-facets-rows',
        {detail:{rows,rankingRows}}
      ));

      await progress.set('draw',1);

      if(!load)await window.HP_RANKING_READY();

    }finally{
      if(!load)progress.end();
    }
  }

  async function readDocuments(scope,stage){
    const nextDocuments=[];
    const progress=window.HP_PROGRESS.get('load');
    let received=0;
    const response=await window.HPDataRuntime.sourceFetch(
      window.HPSensorData.sourcePath(scope,'manifest'),
      {cache:'no-store'}
    );
    if(!response.ok)throw Error('SOURCE_MANIFEST_HTTP');
    const manifest=await response.json();

    if(manifest.schema!=='hp-source-manifest-v1'||
       !Array.isArray(manifest.days)||
       !manifest.days.length)
      throw Error('SOURCE_MANIFEST_SCHEMA');

    const days=manifest.days.filter(
      window.HP_PACKET_VIEW.inRange
    );

    for(let i=0;i<days.length;i+=4){
      const part=await Promise.all(
        days.slice(i,i+4).map(async d=>{
          if(!/^\d{4}-\d{2}-\d{2}$/.test(d))
            throw Error('SOURCE_DAY_NAME');
          const r=await window.HPDataRuntime.sourceFetch(
              window.HPSensorData.sourcePath(scope,d),
              {readOnly:true}
            );
          if(!r.ok)throw Error('SOURCE_DAY_HTTP');
          const data=await r.json();
          if(data.schema!=='hp-source-day-v1'||
             data.day!==d||
             !Array.isArray(data.sources)||
             !Array.isArray(data.rows))
            throw Error('SOURCE_DAY_SCHEMA');
          progress?.set(stage,++received);
          return data;
        })
      );
      nextDocuments.push(...part);
    }

    return {manifest,nextDocuments};
  }

  async function initialize(scope='all'){
    if(scope==='all'){
      return initializeSummary();
    }

    const {manifest,nextDocuments}=
      await readDocuments(scope,'sensor');

    const asnCounts=new Map();
    const ipCounts=new Map();
    const orgCounts=new Map();
    let total=0;

    for(const data of nextDocuments){
      for(const [p,dport,index,count] of data.rows){
        if((p!==0&&p!==1)||
           !Number.isSafeInteger(dport)||
           !Number.isSafeInteger(index)||
           index<0||index>=data.sources.length||
           !Number.isSafeInteger(count)||count<=0)
          throw Error('SOURCE_ROW_INVALID');

        const [address,number,organization]=data.sources[index];
        const key=number===null?'?':String(number);

        total+=count;
        asnCounts.set(key,(asnCounts.get(key)||0)+count);
        ipCounts.set(address,(ipCounts.get(address)||0)+count);

        const orgKey=key+'\u001f'+(organization||'');
        orgCounts.set(orgKey,(orgCounts.get(orgKey)||0)+count);
      }
    }

    // Every day file is hash-checked by the loader. The
    // sensor total is only comparable when all days are used.
    if(nextDocuments.length===manifest.days.length&&
       total!==manifest.total_packets)
      throw Error('SOURCE_TOTAL_MISMATCH');

    const bestOrg=new Map();
    for(const [key,count] of orgCounts){
      const sep=key.indexOf('\u001f');
      const number=key.slice(0,sep);
      const name=key.slice(sep+1);
      const old=bestOrg.get(number);
      if(!old||count>old.count)
        bestOrg.set(number,{name,count});
    }

    const changed=scope!==window.HP_HONEYPOT_SCOPE;
    const previousAsn=asn.value;

    asn.replaceChildren(new Option('All ASNs',''));
    suggestions.replaceChildren();

    for(const [number,count] of [...asnCounts]
      .sort((a,b)=>b[1]-a[1])){
      const label=number==='?'?'Unknown ASN':'AS'+number;
      const organization=bestOrg.get(number)?.name||'';
      asn.append(new Option(
        label+(organization?' · '+organization:'')+
        ' ('+fmt(count)+')',
        number
      ));
    }

    for(const [address] of [...ipCounts]
      .filter(([address])=>Boolean(address))
      .sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))
      .slice(0,500)){
      suggestions.append(new Option(address,address));
    }

    const scopeTotals=[];

    for(const doc of nextDocuments){
      let tcp=0,udp=0;

      for(const [p,,,n] of doc.rows){
        if(p===0)tcp+=n;
        else if(p===1)udp+=n;
      }

      scopeTotals.push(
        {day:doc.day,transport:'TCP_SYN',count:tcp},
        {day:doc.day,transport:'UDP',count:udp}
      );
    }

    window.HP_HONEYPOT_DAY_TOTALS=scopeTotals;

    documents=nextDocuments;
    window.HP_HONEYPOT_SCOPE=scope;

    if(changed){
      asn.value='';
      ip.value='';
    }else{
      asn.value=previousAsn;
    }

    const selector=get('f-honeypot');
    if(selector)selector.value=scope;

    asn.disabled=false;
    ip.disabled=false;
    await apply();
  }

  asn.addEventListener('change',apply);
  ip.addEventListener('input',()=>{
    if(timer!==null)clearTimeout(timer);
    timer=setTimeout(apply,300);
  });
  ip.addEventListener('change',()=>{
    if(timer!==null)clearTimeout(timer);
    apply();
  });

  document.addEventListener('hp-http-group-change',apply);
  let switching=false;
  const ready=initialize();

  window.HP_HONEYPOT_READY=ready;

  window.HP_SET_HONEYPOT=async scope=>{
    await ready;

    if(scope===window.HP_HONEYPOT_SCOPE)return;

    if(switching)throw Error('SENSOR_SWITCH_BUSY');

    switching=true;
    try{
      if(!await window.HP_SENSOR_START_GATE)
        throw Error('SENSOR_STARTUP_FAILED');

      const state=await window.HPDataRuntime.loader.ready();

      const logical=window.HPSensorData.sourcePath(
        scope,'manifest'
      );

      if(!Object.hasOwn(state.manifest.objects,logical))
        throw Error('SENSOR_NOT_AVAILABLE');

      if(typeof window.HP_PREPARE_SENSOR_SWITCH!=='function')
        throw Error('SENSOR_PREPARATION_MISSING');

      await window.HP_PREPARE_SENSOR_SWITCH();

      if(window.HP_PACKET_VIEW.coverage!=='full')
        throw Error('SENSOR_FULL_COVERAGE_REQUIRED');

      const days=chosenDays();

      const progress=window.HP_PROGRESS.start(
        'load','Loading '+(scope==='all'?'all honeypots':scope),[
          ...(scope==='all'?[]:[['sensor',days],['filter',days]]),
          ['draw',1],
          [scope==='all'?'rankload':'rank',days]
        ]
      );

      try{
        await initialize(scope);
        await window.HP_RANKING_READY();
      }finally{
        progress.end();
      }
    }finally{
      switching=false;
    }
  };

  ready.catch(err=>{
    asn.replaceChildren(new Option('Data unavailable',''));
    asn.disabled=true;
    ip.disabled=true;
    ip.placeholder='Data unavailable';
    console.error('SOURCE_FACETS_LOAD',err);
  });
})();

// HP_SOURCE_IP_SELECT_V3

// HP_SOURCE_IP_SEARCH_V4

// HP_HTTP_GROUP_APPLY_V1

// HP_TABLE_CONTROLS_V1

// HP_ANALYZE_ROW_FOCUS_V1

// HP_MULTISENSOR_FACETS_V1

// HP_SENSOR_DAY_TOTALS_V1
