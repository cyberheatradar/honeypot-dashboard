export function installAutoDetailGate({
  workspace,
  activate,
  getPhase,
  report
}) {
  let trigger=null;
  let activations=0;
  let replay="none";

  const fields=[
    ".hp-search-input",
    "#f-source-ip",
    "#f-honeypot",
    "#f-day",
    "#f-country",
    "#f-port",
    "#f-asn"
  ].join(",");

  function element(event){
    const target=event.target;

    return target instanceof Element &&
      workspace.contains(target)
        ?target:null;
  }

  function block(event){
    if(event.cancelable)event.preventDefault();
    event.stopImmediatePropagation();
  }

  function externalOrCopy(target){
    const link=target.closest("a[href]");

    if(link){
      const url=new URL(
        link.getAttribute("href"),
        location.href
      );

      if(url.origin!==location.origin ||
         link.target==="_blank")return true;
    }

    const button=target.closest("button");

    return Boolean(button&&
      /^copy\b/i.test(
        button.title||
        button.getAttribute("aria-label")||
        button.textContent.trim()
      ));
  }

  function captureClick(target,event){
    const row=target.closest("tbody tr");
    const body=row?.closest("tbody");
    const cell=target.closest("td");

    const control=target.closest(
      "button,a,[role='button']"
    );

    const label=node=>node?.textContent.trim()||"";

    const signature=node=>JSON.stringify([
      node.tagName,
      node.getAttribute("title"),
      node.getAttribute("aria-label"),
      label(node)
    ]);

    const key=row?label(row.cells[0]):null;

    const cellIndex=cell?.cellIndex??0;

    const controlKey=control
      ?signature(control):null;

    const mouse={
      bubbles:true,
      cancelable:true,
      view:window,
      clientX:event.clientX||0,
      clientY:event.clientY||0,
      button:0
    };

    return ()=>{
      let destination=control||target;

      if(row&&(!row.isConnected||
               !destination.isConnected)){
        if(!body?.id)return false;

        const current=document.getElementById(
          body.id
        );

        if(!current)return false;

        const matches=[...current.rows].filter(
          item=>label(item.cells[0])===key
        );

        if(matches.length!==1)return false;

        const next=matches[0];

        if(controlKey){
          const controls=[...next.querySelectorAll(
            "button,a,[role='button']"
          )].filter(
            node=>signature(node)===controlKey
          );

          if(controls.length!==1)return false;

          destination=controls[0];

        }else{
          destination=next.cells[cellIndex]||next;
        }
      }

      if(!destination.isConnected||
         !workspace.contains(destination)||
         destination.disabled||
         externalOrCopy(destination))
        return false;

      destination.dispatchEvent(
        new MouseEvent("click",mouse)
      );

      return true;
    };
  }

  function start(reason,continuation){
    if(getPhase()!=="summary")return;

    trigger=reason;
    activations++;

    workspace.inert=true;

    activate().then(()=>{
      if(getPhase()!=="ready"){
        replay="blocked";
        return;
      }

      try{
        replay=continuation()
          ?"applied":"repeat-required";

        if(replay==="repeat-required"){
          report(
            "Detailed filters ready. Repeat the selected action."
          );
        }

      }catch(error){
        replay="repeat-required";

        report(
          "Detailed filters ready. Repeat the selected action."
        );

        console.error(
          "DETAIL_ACTION_REPLAY",error
        );
      }
    });
  }

  function focusField(event){
    if(!event.isTrusted||
       getPhase()!=="summary")return;

    const target=element(event);
    const field=target?.closest(fields);

    if(!field||field.disabled)return;

    if(field.id==="hp-search-day"||
       field.id==="f-day")return;

    block(event);

    const id=field.id;

    start("filter:"+id,()=>{
      const current=document.getElementById(id);

      if(!current||current.disabled)return false;

      current.focus({preventScroll:true});

      if(current.tagName==="SELECT"){
        report(
          "Detailed filters ready. Select the desired value."
        );
      }

      return document.activeElement===current;
    });
  }

  function interaction(event){
    if(!event.isTrusted||
       getPhase()!=="summary")return;

    const target=element(event);

    if(!target||externalOrCopy(target))return;

    if(target.closest(
      "#hp-kind,#hp-search-day,#f-day"
    ))return;

    if(target.closest(fields)){
      focusField(event);
      return;
    }

    const action=target.closest(
      "button,tbody tr,[role='button'],"+
      "#world [data-code],#world use"
    );

    if(!action||action.disabled)return;

    const control=target.closest("button");

    const safeLabels=new Set([
      "Source IP",
      "Source ASN",
      "Destination port",
      "Source country",
      "Attack & Tools",
      "Reset Zoom",
      "2D Map"
    ]);

    if(control&&safeLabels.has(
      control.textContent.trim()
    ))return;

    if(control?.matches(
      ".hp-attack-modes button[data-mode]"
    ))return;

    const continuation=captureClick(
      target,event
    );

    block(event);

    start(
      "interaction:"+
        (action.id||action.tagName),
      continuation
    );
  }

  window.addEventListener(
    "pointerdown",focusField,true
  );

  // Focus movement alone is not a request
  // to download full-period observations.
  window.addEventListener("keydown",event=>{
    if(!event.isTrusted||
       event.ctrlKey||
       event.altKey||
       event.metaKey||
       event.key==="Tab"||
       event.key==="Escape"||
       event.key==="Shift"||
       event.key==="Control"||
       event.key==="Alt"||
       event.key==="Meta")
      return;

    const target=element(event);
    const field=target?.closest(fields);

    if(field){
      focusField(event);
    }
  },true);

  window.addEventListener(
    "click",interaction,true
  );

  window.addEventListener(
    "keydown",event=>{
      if(event.key!=="Enter"&&event.key!==" ")
        return;

      const target=element(event);

      if(target?.matches(
        "tr,[data-code]"
      )){
        interaction(event);
      }
    },true
  );

  return Object.freeze({
    status:()=>({
      trigger,
      activations,
      replay
    })
  });
}
