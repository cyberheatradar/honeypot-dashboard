// The address holds the whole search, so a link opens the same view.
//
//   from, to                 UTC days; without both, the latest day
//   traffic                  tcp | udp
//   country, port, asn, ip, honeypot
//   suspicious, highlighted  true
//   indicator                <list>:<name>, the selected indicator
//   tab                      ip | asn | port | country | attack | scan
//   view                     list inside the attack and scan tabs
//   sort, order              column of the open table, asc | desc
//   rule-search, rule-type, rule-source, rule-status, rule-level
//   map, beams               3d, false
//
// Values left at their default are not written.
const VIEWS={
  attack:{
    patterns:"patterns",
    "user-agents":"user_agents",
    "ai-agents":"agentic",
    sigma:"sigma"
  },
  scan:{behavior:"behavior",daily:"daily",spikes:"spikes"}
};

const INDICATORS=["indicator","requests","source-ips","top-ip-share"];

// Column names by position in each table.
const COLUMNS={
  ip:["source-ip","packets","ip-reputation",
    "attack-detection","ai-tool-fingerprint"],
  asn:["asn","packets"],
  port:["port","packets","share","countries"],
  country:["country","packets","unique-ports"],
  "attack-patterns":INDICATORS,
  "attack-user_agents":INDICATORS,
  "attack-agentic":INDICATORS,
  "attack-sigma":INDICATORS,
  "scan-behavior":["source-ip","packets","unique-ports","days","pattern"],
  "scan-daily":["day","packets","source-ips",
    "first-seen-ips","unique-ports"],
  "scan-spikes":["day","port","packets","previous-day","increase"]
};

const TRAFFIC={tcp:"TCP_SYN",udp:"UDP",tcp_syn:"TCP_SYN"};
const RULES=["search","type","source","status","level"];

const get=id=>document.getElementById(id);

const nameOf=(object,value)=>
  Object.keys(object).find(key=>object[key]===value);

const tableOf=(tab,mode)=>VIEWS[tab]?tab+"-"+mode:tab;

const query=new Map();

for(const [key,value] of new URLSearchParams(location.search)){
  const name=key.toLowerCase();
  const text=value.trim();

  // kind is the name used before traffic.
  if(text&&!query.has(name))query.set(name,text);
}

const problems=[];

function reject(name,reason){
  problems.push(name+"="+query.get(name)+" ("+reason+")");
  return null;
}

function read(name,check,reason="unknown value"){
  if(!query.has(name))return null;

  return check(query.get(name))??reject(name,reason);
}

const oneOf=values=>text=>values.find(
  value=>value.toLowerCase()===text.toLowerCase()
)??null;

const isTrue=text=>/^(true|1|yes)$/i.test(text)||null;

const wantedTraffic=read(
  query.has("traffic")?"traffic":"kind",
  text=>TRAFFIC[text.toLowerCase()]??null
);

const wantedTab=read("tab",oneOf(
  ["ip","asn","port","country","attack","scan"]
))||"ip";

const wantedView=read("view",text=>{
  const views=VIEWS[wantedTab]||{};
  const name=oneOf(Object.keys(views))(text);

  return name&&views[name];
},"not in this tab");

const wanted={
  kind:wantedTraffic||"TCP_SYN",

  country:read("country",text=>
    /^([a-z]{2}|unknown)$/i.test(text)?text.toUpperCase():null,
    "use a two-letter code"),

  port:read("port",text=>
    /^\d{1,5}$/.test(text)&&Number(text)<65536
      ?String(Number(text)):null),

  asn:read("asn",text=>/^unknown$/i.test(text)
    ?"?":/^(?:as)?(\d{1,10})$/i.exec(text)?.[1].replace(/^0+(?=\d)/,"")),

  // Checked again when the table code is loaded.
  ip:read("ip",text=>/^[0-9a-f.:]{2,45}$/i.test(text)?text:null),

  honeypot:read("honeypot",text=>
    /^hp\d{2}$/i.test(text)?text.toLowerCase():null),

  suspicious:read("suspicious",isTrue,"use true"),
  highlighted:read("highlighted",isTrue,"use true"),

  indicator:read("indicator",text=>{
    const mode=VIEWS.attack[text.split(":",1)[0].toLowerCase()];
    const label=text.slice(text.indexOf(":")+1).trim();

    return mode&&label?{mode,label}:null;
  },"use list:name"),

  tab:wantedTab,

  view:wantedView||
    {attack:"patterns",scan:"behavior"}[wantedTab]||null,

  threeD:read("map",text=>/^3d$/i.test(text)||null,"use 3d"),
  noBeams:read("beams",text=>/^false$/i.test(text)||null,"use false")
};

wanted.sort=read("sort",text=>{
  const column=COLUMNS[tableOf(wanted.tab,wanted.view)]
    .indexOf(text.toLowerCase());

  return column<0?null:{
    column,
    direction:/^asc/i.test(query.get("order")||"")?1:-1
  };
},"not a column of this table");

const isDay=text=>/^\d{4}-\d{2}-\d{2}$/.test(text)?text:null;

const asked=["from","to"].map(
  name=>read(name,isDay,"use YYYY-MM-DD")
);

// Days as asked, before the published days are known.
function askedDays(){
  const [from,to]=asked;

  return from&&to?Math.min(400,Math.max(1,Math.round(
    (Date.parse(to)-Date.parse(from))/864e5
  )+1||1)):1;
}

function range(allDays){
  const first=allDays[0],latest=allDays.at(-1);

  // Without days, or with an unreadable one, show the latest day.
  if(!asked[0]&&!asked[1]||
     ["from","to"].some((name,i)=>query.has(name)&&!asked[i]))
    return [latest,latest];

  const from=asked[0]||first;
  const to=asked[1]||latest;
  const days=allDays.filter(day=>from<=day&&day<=to);

  if(from>to||!days.length||days[0]!==from||days.at(-1)!==to){
    problems.push(
      "from="+from+", to="+to+" (published days: "+
      first+" to "+latest+")"
    );
  }

  return days.length?[days[0],days.at(-1)]:[latest,latest];
}

// Which source files the first view needs besides the days.
const sourceStage=()=>wanted.honeypot?"sensor":
  wanted.asn||wanted.ip||wanted.suspicious?"source":null;

async function until(test,limit){
  const end=performance.now()+limit;

  while(!test()){
    if(performance.now()>end)return false;
    await new Promise(resolve=>setTimeout(resolve,25));
  }

  return true;
}

function choose(id,value,add=false){
  const select=get(id);

  if(add&&![...select.options].some(o=>o.value===value))
    select.append(new Option(value,value));

  select.value=value;
}

// Set before the days are loaded, so everything is counted once.
async function prepare(){
  if(wanted.honeypot){
    const known=await window.HPSensorData.loadSensors()
      .then(list=>list.sensors.some(sensor=>
        sensor.id===wanted.honeypot&&sensor.total_packets>0
      ),()=>false);

    if(known)
      window.HP_HONEYPOT_SCOPE=wanted.honeypot;
    else reject("honeypot","no published data");
  }

  if(wanted.country)choose("f-country",wanted.country);
  if(wanted.port)choose("f-port",wanted.port,true);
  if(wanted.asn)choose("f-asn",wanted.asn);

  if(wanted.ip){
    if(window.HP_TABLE_UI.ipKey(wanted.ip))
      get("f-source-ip").value=wanted.ip;
    else reject("ip","not an IP address");
  }

  if(wanted.suspicious){
    if(await until(()=>!get("hp-listed-only").disabled,5000))
      window.HP_TABLE_UI.setListed(true,false);
    else reject("suspicious","reputation data unavailable");
  }

  if(wanted.sort){
    window.HP_TABLE_UI.setSort(
      tableOf(wanted.tab,wanted.view),
      wanted.sort.column,wanted.sort.direction
    );
  }
}

const busy=()=>window.HP_PROGRESS.active()
  .some(job=>["load","filter","rank"].includes(job));

// Set after the days are loaded.
async function finish(){
  const analyze=window.HP_ANALYZE_STATE;

  if(!analyze)return;

  if(wanted.indicator){
    if(await analyze.setGroup(wanted.indicator))
      await until(()=>!busy(),180000);
    else reject("indicator","not in the published data");
  }

  const rules={};

  for(const name of RULES){
    const key="rule-"+name;

    if(query.has(key)&&!analyze.setRule(name,query.get(key)))
      reject(key,"unknown value");
  }

  if(wanted.highlighted)window.HP_ROW_FOCUS.setOnly(true);

  analyze.open(wanted.tab,wanted.view);

  if(wanted.sort)
    window.HP_TABLE_UI.showSort(tableOf(wanted.tab,wanted.view));

  if(wanted.noBeams){
    get("map-beam-toggle").checked=false;
    get("map-beam-toggle").dispatchEvent(
      new Event("change",{bubbles:true})
    );
  }

  if(wanted.threeD)get("map-view-3d").click();

  // The page removes a choice that has no data.
  for(const [name,id] of [
    ["country","f-country"],["port","f-port"],["asn","f-asn"]
  ]){
    if(wanted[name]&&get(id).value!==wanted[name])
      reject(name,"no data for this search");
  }
}

function notice(){
  if(!problems.length)return;

  const box=document.createElement("p");
  const text=document.createElement("span");
  const close=document.createElement("button");

  box.id="hp-link-notice";
  box.setAttribute("role","status");
  text.textContent="Part of this link was not applied: "+
    problems.join("; ");

  close.type="button";
  close.textContent="Dismiss";

  // The map height depends on what is above it.
  const settle=()=>window.dispatchEvent(new Event("resize"));

  close.addEventListener("click",()=>{
    box.remove();
    settle();
  });

  box.append(text,close);
  document.querySelector(".map-workspace").before(box);
  settle();
}

// What is on screen, in the order shown above.
function current(full,change={}){
  const detail=window.HP_DETAIL_STATE.status();
  const analyze=window.HP_ANALYZE_STATE?.get();
  const kind=change.kind||window.HP_KIND;
  const ip=get("f-source-ip").value.trim();
  const list=[];

  const add=(name,value)=>{
    if(value)list.push([name,value]);
  };

  add("country",get("f-country").value.toLowerCase());
  add("port",get("f-port").value);
  add("asn",get("f-asn").value.replace("?","unknown"));
  add("ip",window.HP_TABLE_UI.ipKey(ip)&&ip);

  if(window.HP_HONEYPOT_SCOPE!=="all")
    add("honeypot",window.HP_HONEYPOT_SCOPE);

  add("suspicious",window.HP_TABLE_UI.listedActive&&"true");
  add("highlighted",window.HP_ROW_FOCUS.only&&"true");

  if(analyze){
    const {group,tab,view,rules}=analyze;
    const table=tableOf(tab,view);
    const sort=window.HP_TABLE_UI.getSort(table);

    add("indicator",group&&
      nameOf(VIEWS.attack,group.mode)+":"+group.label);

    if(tab!=="ip")add("tab",tab);
    if(VIEWS[tab])add("view",nameOf(VIEWS[tab],view));

    if(sort){
      add("sort",COLUMNS[table][sort.column]);
      add("order",sort.direction===1?"asc":"desc");
    }

    if(view==="sigma"){
      for(const name of RULES)add("rule-"+name,rules[name]);
    }
  }

  if(get("map-view-3d").getAttribute("aria-pressed")==="true")
    add("map","3d");

  if(!get("map-beam-toggle").checked)add("beams","false");

  // The plain address always shows the latest day.
  const plain=!list.length&&kind==="TCP_SYN"&&
    detail.from===window.HP_DEFAULT_DAY;

  const url=new URL(location.href);

  url.search=plain&&!full?"":new URLSearchParams([
    ["from",detail.from],["to",detail.to],
    ["traffic",nameOf(TRAFFIC,kind)],...list
  ]).toString().replace(/%3A/g,":").replace(/%2F/g,"/");

  return url.href;
}

let timer=null;
let shown=null;

function schedule(){
  clearTimeout(timer);

  timer=setTimeout(()=>{
    if(busy()||
       !["summary","ready"].includes(
         window.HP_DETAIL_STATE.status().phase
       )){
      schedule();
      return;
    }

    const href=current(false);

    if(href===shown)return;

    shown=href;
    history.replaceState(history.state,"",href);
  },250);
}

// The address changes only when the search changes, so a link
// without days keeps showing the latest day.
function follow(){
  shown=current(false);

  for(const type of ["click","change","input","keydown"])
    window.addEventListener(type,schedule,true);

  // Sent when a search has been applied.
  document.addEventListener("hp-source-facets-rows",schedule);
}

function installCopy(){
  const after=get("hp-listed-only")?.parentElement;

  if(!after)return;

  const wrap=document.createElement("div");
  const button=document.createElement("button");

  wrap.className="hp-clear-filters-wrap";
  button.type="button";
  button.id="hp-copy-link";
  button.textContent="Copy Link";
  button.title="Copy a link that opens this search with these dates";

  button.addEventListener("click",async()=>{
    const href=current(true);

    try{
      await navigator.clipboard.writeText(href);
      button.textContent="Link Copied";
      setTimeout(()=>{button.textContent="Copy Link";},1500);
    }catch{
      window.prompt("Copy this link:",href);
    }
  });

  wrap.append(button);
  after.after(wrap);
}

window.HP_URL_STATE=Object.freeze({
  kind:wanted.kind,

  // Another traffic category needs a reload; the rest is kept.
  switchKind(kind){
    location.assign(current(false,{kind}));
  }
});

export {
  askedDays,range,sourceStage,prepare,finish,
  notice,follow,installCopy
};
