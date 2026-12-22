const LinkManager=(()=>{
  const R=LinkReport;
  let api,modal,scope="library",pages=[],selection,activeTab="All",search="",limit=60;
  let cache=new Map(),ignored=new Map(),prefs={},job=null,notice="",batch=[],changed=false;
  let badges=new Map(),editor=null,view="list",localOnly=new Set();
  const $=id=>document.getElementById(id);
  const now=()=>new Date().toISOString();
  const date=x=>x?new Date(x).toLocaleString():"Never";
  const host=url=>{try{return new URL(url).hostname}catch{return ""}};
  const status=r=>r?.status||"Unchecked";
  const issue=r=>["Broken","Review","Redirects"].includes(R.group(status(r)));
  const ignoreKey=url=>[url,"host:"+host(url)].find(k=>ignored.get(k)>Date.now());
  function result(url){return ignoreKey(url)||localOnly.has(url)?{status:"Ignored"}:cache.get(url)}
  function items(){
    const all=R.inventory(pages.filter(p=>selection.has(p.id)),prefs.excluded);
    const catalogue=api.resources().flatMap(t=>t.data.sections.flatMap(s=>s.engines));
    const byID=new Map(catalogue.map(e=>[e.resourceId,e.template]));
    for(const x of all){
      x.result=result(x.url);
      const current=x.uses.map(u=>byID.get(u.resourceId)).find(t=>t&&t!==x.url);
      if(current&&scope!=="resources")x.suggestion=current;
    }
    return all;
  }
  function matches(x){
    const q=search.toLowerCase();
    return (activeTab==="All"||activeTab==="Duplicates"&&x.uses.length>1||R.group(x.result?.status)===activeTab)&&
      (!q||x.url.toLowerCase().includes(q)||x.uses.some(u=>[u.page.data.title,u.section,u.label].join(" ").toLowerCase().includes(q)));
  }
  async function store(){
    // Retain recent checks without storing whole pages or an unbounded log.
    const entries=[...cache.entries()];
    let size=0,keep=[];
    for(let i=entries.length-1;i>=0;i--){
      size+=JSON.stringify(entries[i]).length*3;
      if(size>5800000)break;
      keep.push(entries[i]);
    }
    await api.call("linksSave",{data:{entries:keep.reverse(),ignored:[...ignored],prefs}});
  }
  function node(parent,tag,text="",cls=""){
    const n=document.createElement(tag);n.textContent=text;n.className=cls;parent.append(n);return n;
  }
  function btn(parent,label,fn,primary=false){
    const b=node(parent,"button",label,primary?"lm-primary":"");b.type="button";
    b.onclick=async()=>{
      b.disabled=true;
      try{await fn()}catch(e){alert(e.message)}finally{b.disabled=false}
    };return b;
  }
  function tick(parent,label,value,fn){
    const l=node(parent,"label"),c=node(l,"input");c.type="checkbox";c.checked=value;l.append(" "+label);
    c.onchange=()=>fn(c.checked);return c;
  }
  function menu(parent,label,options,value,fn){
    const s=node(parent,"select");s.setAttribute("aria-label",label);
    options.forEach(([v,t])=>s.add(new Option(t,v)));s.value=value;s.onchange=()=>fn(s.value);return s;
  }
  function bar(parent){return node(parent,"div","","lm-bar")}
  function address(parent,url,compact=false){
    let target;
    try{if(Workspace.valid(url))target=new URL(E.applyTemplate(url,"climate change"))}catch{}
    const web=target&&/^https?:$/.test(target.protocol)&&!target.username&&!target.password;
    const el=node(parent,web?"a":"div",url||"(empty address)","lm-url");
    if(!web)return;
    el.href=target.href;el.target="_blank";el.rel="noopener noreferrer";el.title=url.includes("%s")?"Open with the sample query climate change":"Open in browser";
    if(!compact)btn(parent,"Open in browser",()=>el.click());
  }
  function shell(title,sub=false){
    modal.replaceChildren();
    const header=bar(modal);header.classList.add("lm-title");
    if(sub)btn(header,"← Results",list);
    node(header,"h2",title);btn(header,"Close",()=>modal.close());
    const main=node(modal,"div","","lm-main");
    if(!modal.open)modal.showModal();
    return main;
  }
  function panel(parent){return node(parent,"div","","lm-panel")}
  function progress(){
    if(!$("lm-progress"))return;
    const p=$("lm-progress");p.replaceChildren();
    if(job){
      node(p,"span",(job.deep?"Deep Check · ":"Checking ")+job.count+" of "+job.total);
      const meter=node(p,"progress");meter.max=Math.max(1,job.total);meter.value=job.count;
      btn(p,job.stopped?"Stopping…":"Stop",async()=>{job.stopped=true;await api.call("linksStop")});
    }else node(p,"span",notice);
  }
  async function check(urls,scheduled=false,deep=false){
    if(job)throw Error("A check is already running.");
    const unique=[...new Set(urls)].filter(u=>!ignoreKey(u)&&!localOnly.has(u));
    localOnly.clear();
    if(!unique.length){notice="No eligible links selected.";progress();return}
    if(!scheduled&&!confirm((deep?"Deep Check "+unique.length+" addresses? This runs page scripts in a separate private browser and saves titles and headings locally. It can take several seconds per link.":"Check "+unique.length+" addresses?")+" Searches use the sample query climate change. This contacts public websites directly from this PC. Addresses can appear in local process logs. Exclude confidential links first. Pages will not be changed."))return;
    const run=job={deep,count:0,total:unique.length,stopped:false};
    notice="";progress();
    try{
      const targets=new Map();
      for(const key of unique){
        if(!Workspace.valid(key)){
          cache.set(key,R.record(cache.get(key),{url:key,final:key,status:"Invalid URL",checkedAt:now(),code:0,ms:0}));run.count++;continue;
        }
        const target=E.applyTemplate(key,"climate change");
        if(!targets.has(target))targets.set(target,[]);
        targets.get(target).push(key);
      }
      if(!targets.size){notice="Check invalid addresses.";await store();return}
      await api.call("linksStart",{deep,urls:[...targets.keys()],seconds:prefs.seconds||10,retry:prefs.retry!==false});
      while(true){
        const {done,rows}=await api.call("linksPoll");
        for(const r of rows){
          for(const key of targets.get(r.url)||[]){
            const next=R.record(cache.get(key),{...r,searchTest:key.includes("%s")});
            next.url=key;
            cache.delete(key);cache.set(key,next);run.count++;
          }
        }
        progress();
        if(done)break;
        await new Promise(resolve=>setTimeout(resolve,300));
      }
      notice=(run.stopped?"Stopped after ":"Checked ")+run.count+" addresses · "+date(now());
      if(scheduled&&!run.stopped)prefs.lastAuto=Date.now();
      await store();
    }catch(e){
      await api.call("linksStop").catch(()=>{});
      notice="Check interrupted. "+e.message;
      if(!modal.open)alert(notice);
    }finally{
      job=null;progress();refreshBadges();
      if(modal.open&&view==="list")draw();
    }
  }
  function draw(){
    const all=items(),shown=all.filter(matches),out=$("lm-results");
    out.replaceChildren();
    const counts=$("lm-tabs");counts.replaceChildren();
    for(const t of ["All","Broken","Redirects","Review","Duplicates","Skipped","Working","Unchecked"]){
      const n=all.filter(x=>t==="All"||(t==="Duplicates"?x.uses.length>1:t===R.group(x.result?.status))).length;
      btn(counts,t+" "+n,()=>{activeTab=t;limit=60;draw()},t===activeTab);
    }
    node(out,"small",shown.length+" matching addresses • "+all.reduce((n,x)=>n+x.uses.length,0)+" link occurrences in selection");
    if(!shown.length)node(out,"p",all.length?"No matches in this view.":"Choose pages containing links to start.");
    for(const x of shown.slice(0,limit)){
      const r=node(out,"div","","lm-row"),label=node(r,"div");
      node(label,"strong",x.uses[0].label);
      address(label,x.url,true);
      node(label,"small",x.url.includes("%s")?"Search · sample query climate change":"Fixed link");
      if(x.suggestion)node(label,"small","Catalogue differs · "+x.suggestion);
      node(label,"small",x.uses.length+" uses • "+x.uses[0].page.data.title+" / "+x.uses[0].section);
      const side=node(r,"div"),res=x.result;
      const tag=node(side,"strong",status(res)+(res?.code?" · "+res.code:""));tag.dataset.group=R.group(res?.status);
      node(side,"small",res?.checkedAt?date(res.checkedAt):"");
      if(res?.deepAt)node(side,"small","Deep Check · "+date(res.deepAt));
      if(res?.evidence)node(label,"small",res.evidence);
      btn(r,"Test",()=>Workspace.test(x.url));
      btn(r,"Details",()=>detail(x));
      if(scope!=="resources"){
        btn(r,res?.status==="Moved"?"Review move":"Replace",()=>replace(x));
        btn(r,"Remove",()=>remove(x)).classList.add("lm-remove");
      }
    }
    if(shown.length>limit)btn(out,"Show more",()=>{limit+=60;draw()});
  }
  function setScope(value,one){
    scope=value;
    pages=value==="resources"?api.resources():value==="editor"?[editor]:api.pages();
    selection=new Set(one?[one]:pages.map(p=>p.id));search="";activeTab="All";limit=60;
    list();
  }
  function list(){
    view="list";
    const main=shell("Search Manager"),top=bar(main);
    if(scope==="editor")node(top,"strong","Current edits • "+editor.data.title);
    else menu(top,"Collection",[["library","My Super Searches"],["resources","Official resources"]],scope,v=>setScope(v));
    if(scope!=="editor")btn(top,"Choose pages ("+selection.size+")",choose);
    btn(top,"Check selected pages",()=>{check(items().map(x=>x.url)).catch(e=>alert(e.message))},true);
    btn(top,"Settings",settings);
    if(batch.length&&scope==="library")btn(top,"Undo corrections",undo);
    const p=bar(main);p.id="lm-progress";progress();
    const filters=bar(main),field=node(filters,"input");field.type="search";field.placeholder="Find a URL, page, section or label";field.value=search;
    field.oninput=()=>{search=field.value;limit=60;draw()};
    btn(filters,"Recheck visible results",()=>{check(items().filter(matches).map(x=>x.url)).catch(e=>alert(e.message))});
    btn(filters,"Deep Check results",()=>check(items().filter(matches).map(x=>x.url),false,true)).title="Inspect the rendered content of all matching pages, including results below Show more";
    const type=menu(filters,"Report format",["html","csv","json"].map(t=>[t,t.toUpperCase()]),"html",()=>{});
    btn(filters,"Export results",async()=>{
      const shown=items().filter(matches);
      if(!shown.length)throw Error("No rows to export.");
      const ok=await api.call("export",{filename:"Link-report-"+now().slice(0,10)+"."+type.value,content:R.exportText(shown,type.value)});
      if(ok){notice="Report saved.";progress()}
    });
    bar(main).id="lm-tabs";node(main,"section").id="lm-results";draw();
  }
  function choose(){
    view="choose";
    const main=shell("Choose pages",true),b=bar(main);
    const draft=new Set(selection),checks=[];
    for(const p of pages)checks.push(tick(panel(main),p.data.title+" • "+p.data.filename,draft.has(p.id),v=>v?draft.add(p.id):draft.delete(p.id)));
    for(const [label,v] of [["All",true],["None",false]])btn(b,label,()=>checks.forEach(c=>{c.checked=v;c.onchange()}));
    btn(b,"Apply selection",()=>{if(!draft.size)throw Error("Select at least one page.");selection=draft;list()},true);
  }
  function detail(x){
    view="detail";
    const main=shell("Search details",true),url=x.url,r=cache.get(url);
    address(main,url);
    bar(main).id="lm-progress";progress();
    if(r){
      node(main,"h3",r.status+" • "+(r.code||"No HTTP reply")+" • "+r.ms+" ms");
      if(r.deepAt){
        node(main,"strong","Deep Check · "+date(r.deepAt));
        if(r.title)node(main,"div","Title · "+r.title);
        if(r.heading)node(main,"div","Heading · "+r.heading);
        node(main,"p",r.evidence||"No warning signs detected in the rendered content.");
      }
      if(r.final!==url){node(main,"strong","Final address");address(main,r.final)}
      if(r.route?.length>2)node(main,"p",r.route.join(" → "));
      node(main,"p","Last success "+date(r.lastSuccess)+" · Consecutive failures "+r.failures+(r.firstFailure?" · First failure "+date(r.firstFailure):""));
    }
    const actions=bar(main);
    if(scope!=="resources")btn(actions,"Replace URL",()=>replace(x),true);
    if(scope!=="resources")btn(actions,"Remove",()=>remove(x)).classList.add("lm-remove");
    if(ignoreKey(url)||localOnly.has(url))btn(actions,"Stop ignoring",async()=>{
      const k=ignoreKey(url);
      if(k?.startsWith("host:")&&!confirm("Resume checks for the whole domain?"))return;
      if(k)ignored.delete(k);localOnly.delete(url);await store();list();
    });
    else{
      const recheck=async deep=>{
        const current=actions;
        await check([url],false,deep);
        if(modal.open&&current.isConnected)detail({...x,result:cache.get(url)});
      };
      btn(actions,"Retry",()=>recheck(false));
      btn(actions,"Deep Check",()=>recheck(true));
      const choice=menu(actions,"Ignore duration",[["once","Next run"],["month","30 days"],["always","Always"],["domain","Entire hostname"]],"once",()=>{});
      btn(actions,"Ignore",async()=>{
        const v=choice.value;
        if(v==="once")localOnly.add(url);
        else{
          if(v==="domain"&&!host(url))throw Error("No hostname.");
          ignored.set(v==="domain"?"host:"+host(url):url,v==="month"?Date.now()+2592000000:Number.MAX_SAFE_INTEGER);
          await store();
        }
        list();
      });
    }
    node(main,"h3","Used in the selected pages");
    for(const u of x.uses)node(main,"div",u.page.data.title+" / "+u.section+" / "+u.label+(u.excluded?" • excluded":""),"lm-panel");
    node(main,"h3","Last ten checks");
    for(const [at,s,c,ms] of [...(r?.history||[])].reverse())node(main,"div",date(at)+" • "+s+" "+(c||"")+" • "+ms+" ms");
  }
  function replace(x){
    view="replace";
    const main=shell("Replace URL",true);
    address(main,x.url);
    const field=node(main,"input");field.type="url";field.id="lm-new";field.placeholder="https://…";
    field.setAttribute("aria-label","New address");
    if(x.suggestion)field.value=x.suggestion;
    else if(x.result?.status==="Moved"&&!x.url.includes("%s"))field.value=x.result.final;
    node(main,"small","Use one %s where the query goes. No %s creates a fixed link.");
    const test=bar(main),feedback=node(test,"span");
    function candidate(){
      const value=field.value.trim();let parsed;
      try{parsed=new URL(value)}catch{}
      if(!Workspace.valid(value)||!parsed||!/^https?:$/.test(parsed.protocol)||parsed.username||parsed.password||value===x.url)throw Error("Enter a different HTTP or HTTPS address without credentials.");
      return value;
    }
    field.oninput=()=>feedback.textContent="";
    btn(test,"Test new address",async()=>{
      const url=candidate();feedback.textContent="Checking…";
      const old=cache.get(url);await check([url]);
      if(field.value.trim()===url)feedback.textContent=old===cache.get(url)?"Not checked":status(cache.get(url));
    });
    node(main,"p","Choose individual links to update. Labels, colours and layout stay unchanged. Nothing will be published.");
    occurrences(main,x,candidate);
  }
  function remove(x){
    if(scope==="resources")return;
    view="remove";
    const main=shell("Remove resource",true);
    address(main,x.url);
    node(main,"p","Choose which links to remove. Other copies, official resources and published files will stay unchanged.");
    occurrences(main,x,null);
  }
  function occurrences(main,x,candidate){
    const removing=candidate===null;
    const selected=new Set(),checks=[];
    const controls=bar(main);
    btn(controls,"Select all",()=>checks.forEach(c=>{c.checked=true;c.onchange()}));
    for(const u of x.uses){
      const line=panel(main);
      checks.push(tick(line,u.page.data.title+" / "+u.section+" / "+u.label+(u.excluded?" • excluded":""),false,on=>on?selected.add(u):selected.delete(u)));
    }
    if(removing&&checks.length===1){checks[0].checked=true;checks[0].onchange()}
    btn(controls,removing?"Remove selected":"Apply selected",async()=>{
      const url=removing?null:candidate();
      if(!selected.size)throw Error("Select the occurrences you want to change.");
      const affected=[...new Set([...selected].map(u=>u.page))];
      if(!removing&&x.url.includes("%s")&&!url.includes("%s")&&!confirm("Convert the selected searches to fixed links?"))return;
      const summary=(removing?"Remove ":"Replace ")+selected.size+" link(s) on "+affected.length+" page(s)?";
      if(!confirm(summary+"\n\n"+x.url+(removing?"":"\n→ "+url)+"\n\nNo copies will be published."))return;
      const errors=[];
      const saved=[];
      for(const p of affected){
        try{
          const before=structuredClone(p.data);
          const data=R.update(before,[...selected].filter(u=>u.page===p),x.url,url);
          if(scope==="editor"){api.edit(data);editor.data=data}
          else{
            await api.persist(p,data);
            saved.push({page:p,before,version:p.version});changed=true;
          }
        }catch(e){errors.push(p.data.title+" • "+e.message)}
      }
      if(saved.length)batch=saved;
      notice=scope==="editor"?"Editor updated. Save to keep these changes.":saved.length+" pages saved. Use Publish changes on My Super Searches when ready.";
      search="";activeTab="All";list();refreshBadges();
      if(errors.length)alert("These pages were not updated:\n"+errors.join("\n"));
    },true);
  }
  async function undo(){
    if(!confirm("Restore the last group of corrected pages? Pages edited since then will be skipped."))return;
    const remaining=[];
    for(const item of batch){
      const p=api.pages().find(x=>x.id===item.page.id);
      try{
        if(!p||p.version!==item.version)throw Error("Edited since correction");
        await api.persist(p,item.before);changed=true;
      }catch(e){remaining.push(item)}
    }
    batch=remaining;notice=remaining.length?"Some pages changed. Review their backups from My Super Searches.":"Corrections undone. Published files are unchanged.";
    list();refreshBadges();
  }
  function settings(){
    view="settings";
    const main=shell("Link check settings",true);
    node(main,"p","Checks run from this PC, without browser cookies. Public HTTP and HTTPS sites can see your requests. Local files, private networks, nonstandard ports and some sensitive addresses are skipped. Exclude confidential links before checking.");
    const exclude=tick(panel(main),"Include excluded sections and links",!!prefs.excluded,()=>{});
    const retry=tick(panel(main),"Retry timeouts and server errors once",prefs.retry!==false,()=>{});
    const frequency=menu(panel(main),"Automatic checks",[["0","Manual only"],["1","Daily when open"],["7","Weekly when open"],["30","Every 30 days when open"]],String(prefs.days||0),()=>{});
    const seconds=menu(panel(main),"Timeout",[5,10,20,30].map(n=>[String(n),n+" seconds per request"]),String(prefs.seconds||10),()=>{});
    node(main,"p","Automatic checks cover saved personal pages in this library. They run only while the app is open. Exclude confidential links first. Addresses can appear in local process logs. Results remain in the library. Back up and protect this folder.");
    const b=bar(main);
    btn(b,"Save settings",async()=>{
      prefs={...prefs,excluded:exclude.checked,retry:retry.checked,days:Number(frequency.value),seconds:Number(seconds.value)};
      await store();list();refreshBadges();
    },true);
    btn(b,"Clear history",async()=>{
      if(job)throw Error("Stop the current check first.");
      if(confirm("Clear saved check results and history for this library?")){cache.clear();await store();notice="History cleared.";list();refreshBadges()}
    });
    node(main,"h3","Ignored addresses and hostnames");
    for(const [key,until] of ignored)if(until>Date.now()){
      const r=panel(main);node(r,"span",key+" • "+(until===Number.MAX_SAFE_INTEGER?"Always":date(until)));
      btn(r,"Resume",async()=>{ignored.delete(key);await store();settings()});
    }
  }
  function refreshBadges(){
    for(const [p,b] of badges){
      if(!b.isConnected){badges.delete(p);continue}
      const links=R.inventory([p],prefs.excluded).map(x=>result(x.url));
      const issues=links.filter(issue).length,checked=links.filter(r=>r?.checkedAt).length;
      b.textContent=issues?issues+" to review":checked?checked+" / "+links.length+" checked":"Check searches";
      b.title="Last checked • "+date(links.map(r=>r?.checkedAt).filter(Boolean).sort().pop());
      b.classList.toggle("lm-warning",!!issues);
    }
  }
  function badge(parent,p){
    const b=btn(parent,"Check searches",()=>setScope("library",p.id));b.className="lm-badge";badges.set(p,b);
  }
  function auto(){
    if(!prefs.days||job||modal.open||!api.atHome()||Date.now()-(prefs.lastAuto||0)<prefs.days*86400000)return;
    const urls=R.inventory(api.pages(),prefs.excluded).map(x=>x.url);
    if(urls.length)check(urls,true).catch(e=>console.warn(e));
  }
  async function init(config){
    api=config;
    const state=await api.call("linksLoad")||{};
    cache=new Map(state.entries||[]);ignored=new Map(state.ignored||[]);prefs=state.prefs||{};
    modal=node(document.body,"dialog","","lm");modal.setAttribute("aria-label","Search Manager");
    modal.addEventListener("close",()=>{
      if(changed){changed=false;api.home().catch(e=>alert(e.message))}
      refreshBadges();
    });
    setInterval(auto,60000);
  }
  function show(saved){editor=saved;setScope(saved?"editor":"library")}
  return {init,show,badge,loaded(){refreshBadges();auto()}};
})();
