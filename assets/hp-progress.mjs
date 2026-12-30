// One progress panel for every wait on this page.
//
// A job is a list of [stage, units]. Each stage has a cost in
// milliseconds per unit: the default below, then the value this
// browser measured last time. Percent and ETA use those costs.
const STAGES={
  open:["Opening published data",300],
  scripts:["Starting the dashboard",60],
  packet:["Downloading observations",70],
  merge:["Combining days",12],
  source:["Downloading source details",70],
  sensor:["Downloading sensor data",50],
  filter:["Applying filters",12],
  draw:["Drawing the map",600],
  rank:["Ranking source IPs",25],
  rankload:["Loading source rankings",90],
  scanfiles:["Downloading daily data",70],
  scanindex:["Finding first-seen IPs",10],
  behavior:["Calculating scan behavior",20],
  daily:["Calculating daily trends",20],
  spikes:["Calculating port spikes",30],
  table:["Building the table",300],
  sigma:["Loading Sigma results",700],
  globe:["Loading the 3D globe",700]
};

// These depend on the connection, the others on the computer.
const NETWORK=new Set([
  "open","packet","source","sensor","rankload","scanfiles","sigma"
]);

const STORE="hp-progress-costs-v1";

let measured={};

try{
  measured=JSON.parse(localStorage.getItem(STORE))||{};
}catch{
  // Storage is optional; defaults are used.
}

function cost(stage){
  const normal=STAGES[stage][1];
  const limit=value=>
    Math.min(normal*20,Math.max(normal/10,value));

  if(measured[stage]>0)return limit(measured[stage]);

  // Not measured yet: use the speed of similar stages.
  const ratios=Object.keys(STAGES)
    .filter(name=>measured[name]>0&&
      NETWORK.has(name)===NETWORK.has(stage))
    .map(name=>measured[name]/STAGES[name][1])
    .sort((a,b)=>a-b);

  return limit(normal*(ratios[ratios.length>>1]||1));
}

const panel=document.createElement("div");

panel.id="hp-progress";
panel.hidden=true;

const jobs=new Map();
let lastPause=performance.now();
let timer=null;

// Lets the browser paint and handle input during long work.
function breathe(){
  if(performance.now()-lastPause<40)return undefined;

  return new Promise(resolve=>{
    const next=()=>{
      lastPause=performance.now();
      resolve();
    };

    if(document.hidden){
      // Timers are slowed down in background tabs.
      const channel=new MessageChannel();
      channel.port1.onmessage=()=>{
        channel.port1.close();
        next();
      };
      channel.port2.postMessage(0);
    }else setTimeout(next,0);
  });
}

const time=seconds=>seconds<60?seconds+"s":
  Math.floor(seconds/60)+"m "+
  String(seconds%60).padStart(2,"0")+"s";

function paint(){
  const now=performance.now();

  for(const job of jobs.values()){
    if(!job.row.isConnected){
      if(now-job.started<300&&job.total<1000)continue;
      panel.append(job.row);
    }

    const left=Math.max(1,Math.ceil((job.due-now)/1000));

    job.bar.value=job.percent;
    job.text.textContent=job.percent+"% \u00b7 ETA "+time(left);
    job.detail.textContent=job.note;
  }

  const shown=panel.childElementCount>0;

  if(shown&&!panel.isConnected){
    (document.getElementById("hp-poc-status")||document.body)
      .append(panel);
  }

  panel.hidden=!shown;
}

function start(key,title,list){
  jobs.get(key)?.end();

  const stages=new Map(list.map(([name,units])=>[
    name,{units,done:0,cost:cost(name),since:0,spent:0}
  ]));

  const row=document.createElement("div");
  const head=document.createElement("div");
  const name=document.createElement("strong");
  const text=document.createElement("span");
  const bar=document.createElement("progress");
  const detail=document.createElement("small");

  name.textContent=title;
  bar.max=100;
  bar.setAttribute("aria-label",title);
  head.append(name,text);
  row.append(head,bar,detail);

  let boundary=performance.now();

  const job={
    row,text,bar,detail,
    started:performance.now(),
    percent:0,note:"",due:0,total:0,

    // Returns a promise when the browser needs a pause.
    set(stage,done){
      const state=stages.get(stage);

      if(state&&jobs.get(key)===job){
        const now=performance.now();

        // A stage begins when the one before it is finished.
        state.since||=boundary;
        state.spent=now-state.since;
        state.done=Math.min(state.units,Math.max(state.done,done));

        if(state.done===state.units&&!state.closed){
          state.closed=true;
          boundary=now;

          const value=state.spent/state.units;
          const old=Number(measured[stage]);

          const normal=STAGES[stage][1];

          // One or two days say little about the cost per day,
          // and files already in memory nothing about the network.
          if((state.units>4||normal>=300)&&
             !(NETWORK.has(stage)&&value<normal/4)){
            measured[stage]=Math.round(
              10*(old>0?(old+value)/2:value)
            )/10;
          }
        }

        job.note=STAGES[stage][0]+(state.units>1
          ?" \u00b7 "+Math.floor(state.done)+" / "+state.units:"");

        update(now);
      }

      return breathe();
    },

    end(){
      row.remove();

      if(jobs.get(key)!==job)return;

      jobs.delete(key);

      if(!jobs.size){
        clearInterval(timer);
        timer=null;
        panel.remove();
      }

      try{
        localStorage.setItem(STORE,JSON.stringify(measured));
      }catch{
        // Storage is optional.
      }

      paint();
    }
  };

  // Speed seen in this job, compared with the stored costs.
  function pace(network){
    let expected=0,spent=0;

    for(const [name,state] of stages){
      if(NETWORK.has(name)!==network)continue;

      expected+=state.done*state.cost;
      spent+=state.done?state.spent:0;
    }

    return expected>200
      ?Math.min(20,Math.max(0.1,spent/expected)):1;
  }

  function update(now){
    const speed={true:pace(true),false:pace(false)};
    let total=0,done=0,left=0;

    for(const [name,state] of stages){
      total+=state.units*state.cost;
      done+=state.done*state.cost;
      left+=(state.units-state.done)*state.cost*
        speed[NETWORK.has(name)];
    }

    job.total=total;
    job.percent=Math.min(99,Math.floor(100*done/total));
    job.due=now+left;

    paint();
  }

  jobs.set(key,job);
  update(job.started);
  timer||=setInterval(paint,250);

  return job;
}

window.HP_PROGRESS=Object.freeze({
  start,
  breathe,
  get:key=>jobs.get(key),
  active:()=>[...jobs.keys()]
});
