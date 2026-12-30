
(() => {
  'use strict';

  const summary=window.HP_PACKET_SUMMARY;

  if(!summary||
     summary.schema!=='hp-packet-summary-v1')
    throw Error('PACKET_SUMMARY_MISSING');

  const modes=new Map();

  for(const kind of ['TCP_SYN','UDP']){
    const src=summary.modes[kind];

    const countries=new Map();
    const countryPorts=new Map();
    const ports=new Map();
    const portCountries=new Map();

    for(const [cc,n,unique] of src.country_rows){
      countries.set(cc,n);
      countryPorts.set(cc,unique);
    }

    for(const [port,n,all,identified] of src.port_rows){
      ports.set(String(port),n);
      portCountries.set(String(port),identified);
    }

    modes.set(kind,{
      packets:src.packets,
      countries,
      countryPorts,
      ports,
      portCountries
    });
  }

  let summaryActive=true;
  let coverage="summary";

  // Days behind the detailed rows; null means every day.
  let detailDays=null;

  window.HP_PACKET_VIEW=Object.freeze({
    get summaryActive(){
      return summaryActive&&
        (window.HP_HONEYPOT_SCOPE||"all")==="all";
    },

    get coverage(){
      return coverage;
    },

    get detailDays(){
      return detailDays;
    },

    inRange(day){
      return detailDays?.has(day)??true;
    },

    restoreSummary(){
      if(coverage!=="full"||
         typeof window.HP_RESTORE_PACKET_SUMMARY!=="function"){
        throw Error("SUMMARY_RESTORE_INVALID");
      }

      summaryActive=true;
      coverage="summary";
      detailDays=null;

      return window.HP_RESTORE_PACKET_SUMMARY();
    },

    activateDetails(data,days=null){
      if(typeof window.HP_ACCEPT_PACKET_DETAILS!==
         'function')
        throw Error('DETAIL_CONSUMER_MISSING');

      summaryActive=false;
      coverage="full";
      detailDays=days===null?null:new Set(days);

      return window.HP_ACCEPT_PACKET_DETAILS(data);
    },
    mode(){
      const value=modes.get(window.HP_KIND);

      if(!value)
        throw Error('PACKET_SUMMARY_MODE_INVALID');

      return value;
    }
  });
})();
