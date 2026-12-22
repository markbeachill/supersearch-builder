const Workspace = (()=>{
  const el=id=>document.getElementById(id);
  const clone=structuredClone;
  const desktop=location.origin==="https://start-page.invalid"&&!!window.chrome?.webview;
  const requests=new Map();
  if(desktop)window.chrome.webview.addEventListener("message",({data})=>{
    const resolve=requests.get(data.ticket);
    if(resolve){requests.delete(data.ticket);resolve(data)}
  });
  const uid=()=>crypto.randomUUID().replaceAll("-","");
  const storage="spb-personal-v1";
  let folder="",library,personal=[],busy=false;
  const box=document.createElement("dialog");
  box.className="spb-manager";
  document.body.append(box);
  const act=(fn)=>async()=>{
    if(busy)return;
    busy=true;
    if(desktop)document.body.setAttribute("aria-busy","true");
    try{await fn()}catch(e){alert(e.message)}finally{
      busy=false;
      if(desktop)document.body.setAttribute("aria-busy","false");
    }
  };
  function button(label,fn,parent,secondary=false){
    const b=document.createElement("button");
    b.type="button";b.textContent=label;b.onclick=act(fn);
    if(secondary)b.className="secondary";
    parent.append(b);return b;
  }
  function row(title,note,parent=el("records")){
    const r=document.createElement("div");r.className="spb-record";
    const t=document.createElement("div");t.textContent=title;
    const n=document.createElement("small");n.textContent=note||"";
    t.append(n);r.append(t);parent.append(r);return r;
  }
  function page(title){
    box.className="spb-manager";
    box.innerHTML='<header><h2></h2><button aria-label="Close">Close</button></header><div id="bar"></div><div id="records"></div>';
    box.querySelector("h2").textContent=title;
    box.querySelector("button").onclick=()=>box.close();
    if(!box.open)box.showModal();
    return el("bar");
  }
  async function call(op,params={}){
    if(!desktop)throw Error("Open the Windows application to use local folders.");
    const ticket=uid();
    const data=await new Promise((resolve,reject)=>{
      requests.set(ticket,resolve);
      try{window.chrome.webview.postMessage({op,ticket,...(folder?{folder}:{}),...params})}
      catch(e){requests.delete(ticket);reject(e)}
    });
    if(data.error)throw Error(data.error);
    if(op==="preferences")folder=data.value.folder;
    return data.value;
  }

  function valid(t){
    try{
      const u=new URL(t);
      return /^https?:\/\/[^/\s]+/i.test(t)&&!u.username&&!u.password&&!/[\s\\]/.test(t)&&
        !t.split(/[/?#]/).slice(0,3).join("").includes("%s")&&(t.match(/%s/g)||[]).length<=1;
    }catch{return false}
  }
  function test(t){
    if(!valid(t))return alert("Use an HTTP or HTTPS address with at most one %s after the host.");
    const q=t.includes("%s")?prompt("Test search in your browser","climate change"):"link";
    if(q?.trim())window.open(E.applyTemplate(t,q),"_blank","noopener,noreferrer");
  }
  const resources=()=>library.items.map(t=>({id:t.code,data:normaliseFriendlyProject(t.data)}));
  function check(lib){
    if(lib?.format!=="supersearch-library-v1"||!Number.isInteger(lib.revision)||!lib.items?.length)throw Error("Invalid catalogue");
    for(const t of lib.items)for(const s of t.data.sections)for(const e of s.engines)
      if(!valid(e.template))throw Error("Invalid search in "+s.name);
    return lib;
  }
  const resourceStatus=async()=>{const next=check(await call("update"));return {next,newer:next.revision>library.revision}};
  async function installResources(next){check(next);await call("install",{data:next});library=next}
  const entries=()=>resources().flatMap(t=>t.data.sections.flatMap(s=>s.engines));
  const suggested=id=>id&&entries().find(e=>e.resourceId===id)?.template;
  function convert(l,method){
    if(method==="link")return l;
    const host=new URL(l.url).hostname.replace(/^www\./,"");
    const match=method==="match"&&entries().find(e=>e.template.includes("%s")&&new URL(e.template).hostname.replace(/^www\./,"")===host&&!e.template.includes("site:"));
    const site=E.siteSearchTemplate(host);
    if(!match&&!site.ok)throw Error("Cannot create a site search for "+host+". Choose a fixed link.");
    return {...l,url:match?match.template:site.template};
  }
  function browse(viewOnly=false){
    const bar=page("Resources"),filter=document.createElement("input"),type=document.createElement("select"),dest=document.createElement("select");
    filter.type="search";filter.placeholder="Find a search or subject";filter.setAttribute("aria-label","Find resources");
    for(const name of ["Searches","Sections","Pages"])type.add(new Option(name,name));
    type.setAttribute("aria-label","Resource type");
    bar.append(filter,type);
    if(!viewOnly){
      dest.add(new Option("New section","new"));
      project.sections.forEach((s,i)=>dest.add(new Option("Add to "+s.name,i)));
      dest.setAttribute("aria-label","Destination");bar.append(dest);
    }
    function draw(){
      el("records").replaceChildren();dest.hidden=type.value!=="Searches";
      const seen=new Set();
      function show(title,note,add,t){
        if(!(title+" "+note).toLowerCase().includes(filter.value.trim().toLowerCase()))return;
        const r=row(title,note);
        if(!viewOnly)button("Add",()=>{
          add();project=normaliseFriendlyProject(project);renderAll();saveToBrowser();box.close();setStatus("Added "+title);
        },r);
        if(t)button("Test",()=>test(t),r,true);
      }
      for(const {data} of resources()){
        if(type.value==="Pages"){show(data.title,"Append "+data.sections.length+" sections",()=>project.sections.push(...clone(data.sections)));continue}
        for(const s of data.sections){
          if(type.value==="Sections"){show(s.name,data.title+" · "+s.engines.length+" entries",()=>project.sections.push(clone(s)));continue}
          for(const e of s.engines){
            if(seen.has(e.template))continue;
            seen.add(e.template);
            show(e.label,s.name+" · "+e.template,()=>{
              if(dest.value==="new")project.sections.push({name:s.name,colour:s.colour,engines:[clone(e)]});
              else project.sections[Number(dest.value)].engines.push(clone(e));
            },e.template);
          }
        }
      }
      if(!el("records").children.length)row("No matches","Try a different search or category.");
    }
    filter.oninput=type.onchange=draw;draw();filter.focus();
  }
  async function start(){
    if(desktop)document.documentElement.classList.add("windows");
    const actions=el("workspaceActions");
    if(!desktop){
      await loadCatalog();
      const id=initialiseEvents();
      if(templateFiles[id])el("templateSelect").value=id;
      await loadTemplate(false);
      button("Preview in browser",()=>{
        const url=URL.createObjectURL(new Blob([exportClassicStandaloneHtml(getCurrentState(),project)],{type:"text/html"}));
        window.open(url,"_blank","noopener,noreferrer");setTimeout(()=>URL.revokeObjectURL(url),120000);
      },actions,true);
      try{library=check(await (await fetch("library.json")).json());button("Resources",browse,actions)}catch(e){setStatus("Resources unavailable • "+e.message)}
      return;
    }
    library=check(await call("library"));initialiseEvents();
    await Desktop.start({el,act,box,button,page,row,call,browse,uid,resourceStatus,installResources,resources,convert});
  }
  return {desktop,valid,test,convert,suggested,exportFile:(content,filename)=>call("export",{content,filename}),start};
})();
Workspace.start().catch(e=>{setStatus(e.message);if(Workspace.desktop)alert(e.message)});
