(() => {
  'use strict';

  // HP_STATUS_HONEYPOT_PREVIEW_V1
  // 20 manually verified AbuseIPDB IPs.
  // Other IPs remain UNKNOWN, not benign.

  const verified = new Set(`
77.239.124.174 77.239.124.177 204.76.203.4
79.124.62.230 79.124.62.134 139.162.119.49
79.124.62.126 77.239.124.176 172.104.74.45
157.245.211.243 79.124.49.130 45.131.195.224
45.33.16.187 79.124.56.102 213.209.159.175
139.177.206.6 139.162.112.126 45.33.12.231
104.237.132.58 45.56.79.53
`.trim().split(/\s+/));

  const body = document.getElementById('hp-source-ips');
  const filters = document.querySelector(
    '.map-center-panel .filters'
  );

  if (!body || !filters) {
    throw Error('HP_GUI_PREVIEW_DOM_MISSING');
  }

  if (document.getElementById('f-honeypot')) return;

  const header = body.closest('table')
    ?.querySelector('thead tr');

  if (!header || header.cells.length !== 2) {
    throw Error('HP_GUI_PREVIEW_HEADER_CHANGED');
  }

  const th = document.createElement('th');
  th.textContent = 'Status';
  th.scope = 'col';
  th.title = 'Preview: 20 verified IPs; — means not evaluated';
  header.append(th);

  const label = document.createElement('label');
  label.textContent = 'Honeypot';

  const select = document.createElement('select');
  select.id = 'f-honeypot';

  select.append(
    new Option('All Honeypots','all')
  );

  select.disabled=true;

  for(let i=1;i<=5;i++){
    const id='hp'+String(i).padStart(2,'0');
    const option=new Option(id+' · Not connected',id);
    option.disabled=true;
    select.append(option);
  }

  select.title='Loading sensor inventory';

  function announceScope(scope){
    const url=new URL(location.href);

    if(scope==='all')
      url.searchParams.delete('honeypot');
    else
      url.searchParams.set('honeypot',scope);

    try{
      history.replaceState(history.state,'',url);
    }catch(err){
      console.error('SENSOR_URL_STATE',err);
    }

    document.dispatchEvent(new CustomEvent(
      'hp-honeypot-changed',
      {detail:{scope}}
    ));
  }

  async function loadInventory(){
    if(document.readyState!=='complete'){
      await new Promise(resolve=>{
        window.addEventListener('hp-poc-legacy-ready',resolve,{once:true});
      });
    }

    await window.HP_HONEYPOT_READY;

    const inventory=await window.HPSensorData.loadSensors();

    if(inventory.schema!=='hp-sensor-manifest-v1'||
       !Array.isArray(inventory.sensors))
      throw Error('INVALID_SENSOR_INVENTORY');

    const available=new Set();

    for(const sensor of inventory.sensors){
      if(!/^hp[0-9]{2}$/.test(sensor.id))
        throw Error('INVALID_SENSOR_ID');

      if(sensor.total_packets>0)
        available.add(sensor.id);
    }

    // Sensors beyond the five placeholders above.
    for(const id of [...available].sort()){
      if(![...select.options].some(o=>o.value===id))
        select.append(new Option(id,id));
    }

    for(const option of select.options){
      if(option.value==='all')continue;

      if(available.has(option.value)){
        option.textContent=option.value;
        option.disabled=false;
      }
    }

    select.disabled=false;
    select.title='Select observation sensor';

    const requested=new URLSearchParams(
      location.search
    ).get('honeypot');

    if(requested&&requested!=='all'){
      if(!available.has(requested)){
        select.title='Requested sensor unavailable';
        return;
      }

      select.disabled=true;

      try{
        await window.HP_SET_HONEYPOT(requested);
        select.value=requested;
        announceScope(requested);
      }catch(err){
        select.value=window.HP_HONEYPOT_SCOPE||'all';
        select.title='Requested sensor data unavailable';
        console.error('SENSOR_RESTORE',err);
      }finally{
        select.disabled=false;
      }
    }
  }

  select.addEventListener('change',async event=>{
    event.stopImmediatePropagation();

    const requested=select.value;
    const previous=window.HP_HONEYPOT_SCOPE||'all';

    const allowed=[...select.options].some(
      option=>option.value===requested&&!option.disabled
    );

    if(!allowed){
      select.value=previous;
      return;
    }

    select.value=previous;
    select.disabled=true;
    select.title='Loading '+requested;

    try{
      await window.HP_SET_HONEYPOT(requested);
      select.value=requested;
      select.title='Select observation sensor';

      announceScope(requested);
    }catch(err){
      select.value=previous;
      select.title='Sensor data unavailable';
      console.error('SENSOR_SWITCH',err);
    }finally{
      select.disabled=false;
    }
  },true);

  loadInventory().catch(err=>{
    select.disabled=true;
    select.title='Sensor inventory unavailable';
    console.error('SENSOR_INVENTORY',err);
  });

  label.append(select);
  filters.append(label);

  function decorate() {
    for (const row of body.rows) {
      if (
        row.cells.length === 1 &&
        row.cells[0].colSpan > 1
      ) {
        row.cells[0].colSpan = 3;
        continue;
      }

      if (row.cells.length !== 2) continue;

      const ip = row.cells[0].textContent.trim();
      const matched = verified.has(ip);

      const cell = document.createElement('td');
      cell.className = 'hp-cti-preview-status ' +
        (matched
          ? 'hp-cti-preview-detected'
          : 'hp-cti-preview-unknown');

      cell.textContent = matched ? 'suspicious' : '—';
      row.append(cell);
    }
  }

  decorate();

  new MutationObserver(decorate).observe(body, {
    childList: true
  });
})();

// HP_MULTISENSOR_SELECTOR_V1

// HP_SENSOR_URL_STATE_V1
