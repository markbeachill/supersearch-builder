// Windows-only page manager. The hosted builder continues to use its own toolbar.
const Desktop=(()=>{
  let el,act,box,button,page,row,call,browse,uid,update,resourceStatus,installResources,shared,appUpdate=null;
  let root,editor,prefs,items=[],current=null,snapshot="",undo=[],redo=[],last="",mode="split",width=48;
  const copy=structuredClone;
  const html=data=>exportClassicStandaloneHtml(projectToInternalState(copy(data)),data);
  const dirty=()=>!!current&&(JSON.stringify(project)!==snapshot||current.auto!==current.savedAuto);
  const identity=m=>({id:m.id,version:m.version});
  const label=m=>m.data.title||m.data.filename;
  const active=d=>!d.disabled;
  const pending=(m,d)=>d.version!==m.version||d.result?.startsWith("Incomplete");
  const make=(tag,parent,cls="",text="")=>{
    const n=document.createElement(tag);n.className=cls;n.textContent=text;parent.append(n);return n;
  };
  function indicator(){
    if(!current)return;
    el("editing").textContent=(dirty()?"● ":"")+(project.title||"Untitled");
    el("editing").title=dirty()?"Unsaved changes":"Saved";
    document.title=el("editing").textContent+" · Super Search Builder";
    el("undoPage").disabled=!undo.length;el("redoPage").disabled=!redo.length;
  }
  function track(){
    if(!current)return;
    const now=JSON.stringify(project);
    if(now!==last){undo.push(last);if(undo.length>80)undo.shift();redo=[];last=now}
    indicator();
  }
  function step(from,to){
    if(!from.length)return;
    to.push(last);last=from.pop();project=JSON.parse(last);renderAll();indicator();
  }
  function available(filename){
    const base=(filename||"My page").replace(/[<>:"/\\|?*]/g,"-").replace(/\.html?$/i,"").trim()||"Page";
    return base+".html";
  }
  function edit(m,isNew=false){
    box.close();current={...m,auto:!!m.auto,savedAuto:!!m.auto};
    project=normaliseFriendlyProject(copy(m.data));
    if(isNew)project.filename=available(project.filename);
    undo=[];redo=[];root.hidden=true;editor.hidden=false;renderAll();
    last=JSON.stringify(project);snapshot=isNew?"":last;
    setStatus(isNew?"New page • save to add to your library":project.filename);indicator();
  }
  function create(data){edit({id:uid(),version:"",data:copy(data),targets:{}},true)}
  function imported(){create(project)}
  function duplicate(data){
    const title=prompt("New page name",data.title+" copy");if(!title?.trim())return;
    create({...copy(data),title:title.trim(),filename:available(title)});
  }
  async function persist(m,data){
    const saved=copy(data);
    const version=await call("save",{...identity(m),data:saved,html:html(saved),auto:!!m.auto});
    Object.assign(m,{version,data:saved,file:saved.filename,savedAuto:m.auto});
    return m;
  }
  async function save(automatic=true){
    if(!current)return;
    if(!current.version){
      const f=prompt("Save in your library as",project.filename);
      if(!f?.trim())throw Error("Page was not saved.");
      project.filename=ensureHtmlFilename(f.trim());renderSettings();
    }
    const m=current;
    if(dirty()||!m.file){
      setStatus("Saving…");await persist(m,project);snapshot=JSON.stringify(m.data);track();
    }
    setStatus("Saved • "+m.data.filename);indicator();
    if(automatic&&m.auto)await publish(m);
    return m;
  }
  async function preview(data=project){await call("preview",{html:html(data)})}
  function leave(){
    if(!dirty())return home();
    const bar=page("Save changes before leaving?");
    row(project.title,"Discard leaves your last saved page and published copies unchanged.");
    button("Save",async()=>{await save();await home()},bar);
    button("Discard",home,bar,true);button("Cancel",()=>box.close(),bar,true);
  }
  function settings(m=current){
    const inside=m===current,data=inside?project:m.data;
    const bar=page("Page settings");
    function field(name,value,type="text"){
      const label=make("label",el("records"),"page-field",name);
      const input=make("input",label);input.type=type;
      if(type==="checkbox")input.checked=value;else input.value=value||"";
      return input;
    }
    const title=field("Page name and browser title",data.title);
    const filename=field("Library filename",data.filename);
    const notes=field("Description",data.description);
    const auto=field("Publish to enabled locations after saving",m.auto,"checkbox");
    make("p",el("records"),"hint","File copies update the exact confirmed path. External changes prompt again. Manage publish locations from My Super Searches.");
    button(inside?"Apply":"Save settings",async()=>{
      if(!title.value.trim()||!filename.value.trim())throw Error("Enter a page name and filename.");
      const next={...data,title:title.value.trim(),filename:ensureHtmlFilename(filename.value.trim()),description:notes.value};
      if(inside){m.auto=auto.checked;project=next;renderAll();track();box.close()}
      else{const changed=await persist({...m,auto:auto.checked},next);if(changed.auto)await publish(changed);await home()}
    },bar);
    button("Cancel",()=>box.close(),bar,true);
  }
  async function history(m){
    const bar=page("Page backups");
    button("Back",()=>more(m),bar,true);
    const versions=await call("history",identity(m));
    if(!versions.length)row("No earlier saves","A backup is created when you change a saved page.");
    for(const v of versions){
      const r=row(v.updated.replace("T"," "),m.data.title);
      button("Review in editor",async()=>{
        const old=await call("revision",{id:m.id,revision:v.version});
        edit(m);project=normaliseFriendlyProject(old.data);renderAll();track();
        setStatus("Earlier version • save to restore, or discard to cancel");
      },r);
    }
  }
  function more(m){
    const bar=page(label(m));
    button("Rename / Settings",()=>settings(m),bar);
    button("Publish locations",()=>locations(m),bar,true);
    button("Duplicate",()=>duplicate(m.data),bar,true);
    button("Backups",()=>history(m),bar,true);
    button("Open folder",()=>call("folders"),bar,true);
    const r=row("Export a copy","HTML opens in a browser. JSON retains editable settings and excluded links.");
    button("HTML",()=>downloadBlob(html(m.data),m.data.filename,"text/html"),r);
    button("JSON",()=>downloadBlob(JSON.stringify(m.data,null,2),m.data.filename.replace(/\.html?$/i,".json"),"application/json"),r,true);
    button("Delete",async()=>{if(await call("trash",identity(m)))await home()},row("Move to Deleted","Published copies are kept."),true);
  }
  function gallery(){
    const b=page("New Super Search");
    button("Blank page",()=>create({...defaultProject(),sections:[]}),b);
    button("From bookmarks",bookmarks,b,true);
    for(const {data} of shared.resources()){
      const r=row(data.title,data.sections.map(s=>s.name).join(" · "));
      button("Preview",()=>preview(data),r,true);
      button("Use this template",()=>create(data),r);
    }
  }
  function bookmarks(){
    const plural=(n,w)=>n+" "+w+(n===1?"":"s");
    return BookmarkWizard.open({api:shared,current:()=>current?project:null,pages:()=>items,
      newPage:async(groups,title)=>{
        if(dirty()&&!confirm("Leave your unsaved changes and start a new page?"))return false;
        const data=defaultProject();
        Object.assign(data,{title,filename:available(title),sections:[]});
        const r=Bookmarks.addToProject(data,groups);
        if(data.sections.length>8)data.columns=4;
        create(data);
        setStatus("Imported "+plural(r.added,"bookmark")+" • save to add to your library");
        return true;
      },
      addTo:async(m,groups)=>{
        if(m)edit(m);
        const r=Bookmarks.addToProject(project,groups);
        project=normaliseFriendlyProject(project);renderAll();track();
        setStatus("Added "+plural(r.added,"bookmark")+(r.skipped?", skipped "+r.skipped+" already on the page":"")+" • save when ready");
        return true;
      }});
  }
  function copyPage(){
    const bar=page("Copy a page");
    button("Back",gallery,bar,true);
    row("Copy one of your pages","The copy starts without publish locations.");
    for(const m of items)button("Copy",()=>duplicate(m.data),row(label(m),m.file||""),true);
  }
  async function send(m,keys,op="deploy"){
    if(!keys.length)throw Error("Select an enabled location.");
    const results=[];
    for(const key of keys){
      try{results.push(await call(op,{...identity(m),key,html:html(m.data)}))}
      catch(e){results.push("Incomplete: "+e.message)}
    }
    return results;
  }
  async function publish(m){
    const targets=await call("targets",{id:m.id});
    const keys=Object.keys(targets).filter(k=>active(targets[k]));
    if(!keys.length){await locations(m);return}
    const results=await send(m,keys);
    if(results.some(x=>x.startsWith("Incomplete")))return locations(m);
    if(current)setStatus("Saved • "+results.join(" · "));else await home();
  }
  function configure(m,kind,key="",d={}){
    const bar=page(key?"Edit publish location":"Add publish location");
    const fields=make("div",el("records"),"location-fields");
    function field(label,value){
      const line=make("label",fields,"page-field",label);
      const input=make("input",line);input.value=value||"";input.autocomplete="off";return input;
    }
    let params;
    if(kind==="github"){
      const repo=field("GitHub owner/repository",d.repo);
      const branch=field("Branch",d.branch||"main");
      const path=field("HTML path",d.path||"docs/index.html");
      make("p",fields,"hint","Use gh auth login first. Publishing may make these links public.");
      params=()=>({repo:repo.value.trim(),branch:branch.value.trim(),path:path.value.trim()});
    }else{
      const split=(d.path||"").lastIndexOf("\\");
      const directory=field("Folder",split>=0?d.path.slice(0,split+1):"");directory.readOnly=true;
      if(directory.value.length>3)directory.value=directory.value.replace(/\\$/,"");
      const browse=button("Browse…",async()=>{
        const chosen=await call("pickFolder",{start:directory.value});
        if(chosen)directory.value=chosen;
        show();filename.focus();filename.select();
      },fields,true);
      const filename=field("Filename",split>=0?d.path.slice(split+1):m.data.filename);
      const path=make("output",fields,"exact-path");
      function show(){
        path.textContent=directory.value?directory.value.replace(/\\$/,"")+"\\"+filename.value:"Choose a folder, then check the full path here.";
      }
      show();filename.oninput=show;
      make("p",fields,"hint","Publish uses this exact path every time. Changing it leaves the old file in place.");
      if(/\s\(\d+\)\.html?$/i.test(filename.value))make("p",fields,"hint","This name has a numbered suffix. Remove it here if you want the original filename.");
      params=()=>({directory:directory.value,filename:filename.value});
      if(!directory.value)browse.focus();
    }
    button("Save location",async()=>{
      if(await call("add",{kind,id:m.id,key,...params()}))await locations(m);
    },bar);
    button("Cancel",()=>locations(m),bar,true);
  }
  async function locations(m){
    const targets=await call("targets",{id:m.id});
    const bar=page("Publish • "+label(m));
    const method=make("select",bar);
    for(const [k,v] of Object.entries({copy:"File / OneDrive / network / USB",commit:"Local Git • commit",push:"Local Git • commit and push",github:"GitHub via gh"}))method.add(new Option(v,k));
    button("Add location",()=>configure(m,method.value),bar);
    const checks=[];
    if(!Object.keys(targets).length)row("Where should this page go?","Save already updates the copy in your library. Add other locations here. Nothing is sent until you publish.");
    for(const [key,d] of Object.entries(targets)){
      const r=row((d.repo?d.repo+" / ":"")+d.path,[d.kind,d.branch,d.result||"Never published",d.time,d.disabled?"Disabled":pending(m,d)?"Changes pending":"Current"].filter(Boolean).join(" • "));
      const c=make("input",r);c.type="checkbox";c.checked=!d.disabled;c.disabled=!!d.disabled;c.value=key;c.setAttribute("aria-label",d.path);r.prepend(c);checks.push(c);
      const action=async op=>{await call(op,{id:m.id,key});await locations(m)};
      button("Edit location",()=>configure(m,d.kind,key,d),r,true);
      button(d.disabled?"Enable":"Disable",()=>action("toggle"),r,true);
      if(d.backup)button("Undo",async()=>{await send(m,[key],"rollback");await locations(m)},r,true);
      button("Forget",()=>confirm("Forget this location and leave the published file in place?")&&action("remove"),r,true);
    }
    if(checks.length){
      button("Publish selected",async()=>{await send(m,checks.filter(c=>c.checked).map(c=>c.value));await locations(m)},bar);
      button("History",async()=>{
        const b=page("Publishing history");button("Back",()=>locations(m),b);
        for(const l of await call("log",{id:m.id}))row(l.target,l.date+" • "+l.result);
      },bar,true);
    }
    button("Done",()=>current?box.close():home(),bar,true);
  }
  let picker;
  async function home(){
    current=null;box.close();editor.hidden=true;root.hidden=false;document.title="My Super Searches";
    root.replaceChildren();
    const head=make("div",root,"desk-top");
    make("strong",head,"","Super Search Builder");
    button("Search Manager",()=>LinkManager.show(),head,true);
    if(appUpdate)button("Update available",updates,head);
    button("Check for updates",updates,head,true);
    button("Help",help,head,true);
    button("About",about,head,true);
    const body=make("div",root,"desk-body");
    make("h1",body,"","My Super Searches");
    make("p",body,"intro","Your library is the folder containing your Super Search pages. Save updates your local page. Publish sends copies to other locations.");
    const line=make("div",body,"desk-line");
    make("span",line,"folder",prefs.folder);
    button("Open folder",()=>call("folders"),line,true);
    button("Change library",async()=>{if(await call("choose")){location.reload()}},line,true);
    button("Deleted pages",()=>call("deleted"),line,true);
    const tools=make("div",body,"desk-line");
    button("+ New page",()=>gallery(),tools);
    button("Import page",()=>{
      const b=page("Import a page");
      row("Choose a saved page","You can import an exported Super Search page or a JSON configuration. Save it as a new page in this library.");
      button("Choose HTML",()=>{box.close();el("importHtmlInput").click()},b);
      button("Choose JSON",()=>{box.close();el("importConfigInput").click()},b,true);
    },tools,true);
    button("Import bookmarks",bookmarks,tools,true);
    button("Resources",()=>browse(true),tools,true);
    const list=make("div",body,"desk-list");
    list.textContent="Reading pages…";
    items=(await call("list")).sort((a,b)=>b.updated.localeCompare(a.updated));
    prefs.loose=await call("loose");
    for(const m of items)m.targets=await call("targets",{id:m.id});
    list.replaceChildren();
    if(!items.length){
      make("h2",list,"","Create your first Super Search page");
      make("p",list,"intro","Start with a blank page, choose a template or import an existing page. Resources are reusable sections, searches and fixed links you can add while editing.");
      button("Choose a starting point",()=>gallery(),list);
    }
    const pendingPages=[];
    for(const m of items){
      const enabled=Object.values(m.targets).filter(active);
      const needs=enabled.some(d=>pending(m,d));
      if(needs)pendingPages.push(m);
      const r=make("div",list,"desk-page");
      const info=make("div",r,"desk-title");
      const openPage=()=>m.file?call("open",identity(m)):preview(m.data);
      const name=button(label(m),openPage,info,true);name.title=m.file?"Open saved page in browser":"Preview in browser";
      make("small",info,"",(m.file||"Save to create HTML")+" · "+m.updated.replace("T"," ").slice(0,16));
      LinkManager.badge(info,m);
      const status=!enabled.length?"Not published":needs?"Changes to publish":"Up to date";
      make("span",r,"state "+(needs?"waiting":enabled.length?"ready":""),status);
      button("Edit",()=>edit(m),r);
      button("Preview",()=>preview(m.data),r,true);
      if(m.file)button("Open",openPage,r,true);
      button("Publish",()=>locations(m),r,true);
      button("More…",()=>more(m),r,true);
      r.ondblclick=e=>{if(e.target===r||e.target.tagName==="SMALL")openPage()};
    }
    LinkManager.loaded();
    if(pendingPages.length)button("Publish changes ("+pendingPages.length+")",async()=>{
      if(!confirm("Review changed locations for "+pendingPages.length+" pages?"))return;
      const results=[];
      for(const m of pendingPages){
        const keys=Object.keys(m.targets).filter(k=>active(m.targets[k])&&pending(m,m.targets[k]));
        results.push(...await send(m,keys));
      }
      await home();alert(results.join("\n"));
    },tools,true);
    if(prefs.loose.length){
      make("h2",body,"","Other HTML files");
      make("p",body,"intro","Import compatible Super Search pages as editable copies. Originals stay untouched.");
      for(const file of prefs.loose){
        const r=make("div",body,"desk-line");make("span",r,"folder",file);
        button("Import a copy",async()=>importHtmlPage(new File([await call("readHtml",{file})],file,{type:"text/html"})),r,true);
      }
    }
  }
  const Website="https://markbeachill.github.io/supersearch-builder/";
  const newer=(a,b)=>String(a).localeCompare(String(b),"en",{numeric:true})>0;
  function link(parent,text,href){
    // External https links open in the default browser; the host blocks navigation away from the editor.
    const a=make("a",parent,"",text);a.href=href;a.target="_blank";a.rel="noopener";return a;
  }
  // One quiet check per session so My Super Searches can show "Update available" without a prompt.
  async function backgroundCheck(){
    try{
      const r=await call("release");
      if(r&&newer(r.latest,r.version)){appUpdate=r;if(!current&&!box.open)home()}
    }catch(e){}
  }
  async function about(){
    page("Super Search Builder "+await call("version"));
    link(row("Windows help","Library, search tests and publishing"),"Read the guide",Website+"windows.html");
  }
  async function updates(){
    const bar=page("Updates");
    make("p",el("records"),"hint","Checking…");
    let app,res,appError="",resError="";
    try{app=await call("release")}catch(e){appError=e.message}
    try{res=await resourceStatus()}catch(e){resError=e.message}
    el("records").replaceChildren();
    if(app){
      if(newer(app.latest,app.version)){
        appUpdate=app;
        const r=row("App: version "+app.latest+" is available","You have "+app.version+". Download and run the new Setup. Your pages stay in your library folder.");
        link(r,"Download "+app.latest,Website+"windows.html#download");r.append(" ");
        link(r,"What’s new","https://github.com/markbeachill/supersearch-builder/releases/latest");
      }else row("App: up to date","You have the latest version, "+app.version+".");
    }else row("App: couldn't check",appError||"No response from GitHub. Check your internet connection and try again.");
    if(res){
      if(res.newer){
        row("Templates and links: new versions available","New or corrected starter templates, sections and links from the website. Your pages and personal resources are not changed.");
        button("Install new templates and links",async()=>{
          await installResources(res.next);
          el("records").replaceChildren();
          row("Templates and links: updated","Open Resources in the editor to use them. Check Search Manager for suggested updates.");
          bar.replaceChildren();button("Done",()=>box.close(),bar);
        },bar);
      }else row("Templates and links: up to date","The starter templates, sections and links match the website.");
    }else row("Templates and links: couldn't check",resError||"No response from the website. Check your internet connection and try again.");
    button("Done",()=>box.close(),bar,true);
  }
  function help(){
    page("Help");
    row("My Super Searches","Open a saved page by clicking its title. Edit changes the library copy. Publish sends a copy to saved locations.");
    row("Add searches","Choose Resources or paste a search address with %s where the query should go. A URL without %s stays fixed.");
    row("Search Manager","Check uses the sample query climate change. Deep Check inspects the rendered page. Always review changes before publishing.");
    row("Connect a start page","Add the published address with ?q=%s to a start page’s custom search engines.");
    link(el("records"),"Online guide",Website+"windows.html");
  }
  function layout(value,persist=true){
    mode=value;editor.dataset.mode=value;el("layoutMode").value=value;
    editor.style.setProperty("--editor-width",width+"%");
    if(persist)call("preferences",{view:mode,width}).catch(e=>setStatus(e.message));
  }
  function setup(){
    picker=el("templateSelect");
    const bar=el("workspaceActions");
    button("← My pages",leave,bar,true);make("strong",bar,"","").id="editing";
    button("Save",()=>save(),bar);
    button("Save & publish",async()=>{const m=await save(false);await publish(m)},bar);
    button("Preview in browser",()=>preview(),bar,true);
    const select=make("select",bar);select.id="layoutMode";select.setAttribute("aria-label","View");
    for(const [k,v] of [["split","Split view"],["edit","Editor only"],["preview","Preview only"]])select.add(new Option(v,k));
    select.onchange=()=>layout(select.value);
    button("More…",moreEditor,bar,true);
    const settingsPanel=document.querySelector(".builder-settings");
    const details=document.createElement("details");settingsPanel.before(details);
    make("summary",details,"","Appearance");details.append(settingsPanel);
    layout(prefs.view||"split",false);
    button("Undo",()=>step(undo,redo),bar,true).id="undoPage";
    button("Redo",()=>step(redo,undo),bar,true).id="redoPage";
    button("Resources",browse,bar,true);
    button("Check searches",()=>LinkManager.show({id:"editor",data:project}),bar,true);
    document.addEventListener("keydown",e=>{
      if(box.open||!current||document.querySelector("dialog[open]"))return;
      if(e.key==="F5"||e.ctrlKey&&e.key.toLowerCase()==="s"){e.preventDefault();act(()=>e.key==="F5"?preview():save())()}
    });
  }
  function moreEditor(){
    const b=page("Page options");
    button("Page settings",()=>settings(),b);
    button("Import bookmarks",bookmarks,b,true);
    button("Save a copy",()=>{if(!dirty()||confirm("Switch to a new copy with these edits?"))duplicate(project)},b,true);
    button("Export HTML",()=>downloadBlob(html(project),project.filename,"text/html"),b,true);
    button("Export JSON",()=>downloadBlob(JSON.stringify(project,null,2),"supersearch.json","application/json"),b,true);
  }
  async function start(api){
    ({el,act,box,button,page,row,call,browse,uid,update,resourceStatus,installResources}=api);
    shared=api;
    root=make("main",document.body,"desktop-home");
    editor=document.querySelector(".builder-page");editor.hidden=true;
    prefs=await call("preferences");setup();
    await LinkManager.init({call,persist,home,pages:()=>items,atHome:()=>!current&&!box.open,resources:api.resources,
      edit:data=>{project=data;renderAll();track();setStatus("Links changed • save when ready")}});
    await home();
    backgroundCheck();
  }
  return {start,track,save,imported,dirty,updates};
})();
