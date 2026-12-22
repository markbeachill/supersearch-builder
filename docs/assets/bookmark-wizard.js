// Windows app: import browser bookmarks in four short steps, so the editor stays uncluttered.
// 1 Choose bookmarks · 2 Check the list · 3 Edit · 4 Import into a new or existing page.
// Browser files are only read. Nothing is uploaded and no browser is changed.
const BookmarkWizard=(()=>{
  let api,ctx,state=null,test=null,view="";
  const make=(tag,parent,cls="",text="")=>{
    const n=document.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;parent.append(n);return n;
  };
  const records=()=>api.el("records");
  const chosen=()=>state.groups.filter(g=>g.included).map(g=>({...g,links:g.links.filter(l=>l.included)})).filter(g=>g.links.length);
  const total=list=>list.reduce((n,g)=>n+g.links.length,0);
  const plural=(n,word)=>n+" "+word+(n===1?"":"s");
  function steps(at){
    const strip=make("ol",records(),"bm-steps");
    ["Choose bookmarks","Check the list","Edit","Import"].forEach((t,i)=>{
      const li=make("li",strip,i+1===at?"current":i+1<at?"done":"",t);
      if(i+1===at)li.setAttribute("aria-current","step");
    });
  }
  function hint(text,parent=records()){return make("p",parent,"hint",text)}

  // Step 1: browsers and profiles on this PC, or an exported file from any browser.
  async function choose(){
    view="choose";
    const bar=api.page("Import bookmarks");
    api.box.classList.add("bm-wizard");
    api.button("Cancel",()=>api.box.close(),bar,true);
    steps(1);
    hint("Bookmarks are read from this PC only. Nothing is uploaded and your browsers are not changed.");
    const list=make("div",records());
    hint("Looking for browsers…",list);
    const file=api.row("Bookmarks file","An exported bookmarks HTML file from any browser, or a Firefox JSON backup. In most browsers: Bookmarks manager, then Export bookmarks.");
    api.button("Choose file…",pickFile,file,true);
    let sources=[];
    try{sources=await api.call("bookmarksScan")}catch(e){list.replaceChildren();hint("Couldn't look for browsers: "+e.message,list);return}
    if(view!=="choose")return;
    list.replaceChildren();
    if(!sources.length)hint("No Chrome, Edge, Brave, Opera, Vivaldi or Firefox bookmarks were found for this Windows account. Choose an exported file instead.",list);
    for(const s of sources){
      const r=api.row(s.browser+" · "+s.profile,"Reading…",list);
      const note=r.querySelector("small");
      try{
        const tree=Bookmarks.parse(Uint8Array.from(atob(await api.call("bookmarksRead",{key:s.key})),c=>c.charCodeAt(0)));
        const n=Bookmarks.count(tree);
        note.textContent=plural(n,"bookmark")+(s.kind==="firefox"?" · Firefox backup from ":" · updated ")+s.modified;
        if(n)api.button("Use these",()=>load(tree,s.browser+" · "+s.profile),r);
      }catch(e){note.textContent="Couldn't read these bookmarks: "+e.message}
    }
  }
  function pickFile(){
    const input=document.createElement("input");
    input.type="file";input.accept=".html,.htm,.json,.jsonlz4";
    input.onchange=api.act(async()=>{
      const f=input.files[0];if(!f)return;
      if(f.size>16e6)throw Error("That file is too large for a bookmarks file.");
      load(Bookmarks.parse(new Uint8Array(await f.arrayBuffer())),f.name);
    });
    input.click();
  }
  function load(tree,source){
    const groups=Bookmarks.groups(tree);
    if(!groups.length)throw Error("No web links were found in "+source+".");
    state={source,labels:"url",groups:groups.map(g=>({name:g.name,path:g.path,included:true,
      links:g.links.map(l=>({title:l.title,url:l.url,label:Bookmarks.labelFromUrl(l.url),included:true,status:""}))}))};
    check();
  }
  function relabel(){
    for(const g of state.groups)for(const l of g.links)if(!l.edited)
      l.label=state.labels==="title"?Bookmarks.tidyTitle(l.title,l.url):Bookmarks.labelFromUrl(l.url);
  }

  // Step 2: see what will be imported, untick what isn't wanted and optionally test the links.
  function check(){
    view="check";
    const bar=api.page("Import bookmarks");
    api.box.classList.add("bm-wizard");
    api.button("← Back",choose,bar,true);
    api.button("Next: edit →",()=>{if(!chosen().length)throw Error("Tick at least one link.");edit()},bar);
    steps(2);
    const head=make("div",records(),"bm-head");
    const summary=make("p",head,"bm-summary");
    const labels=make("select",head);labels.setAttribute("aria-label","Labels");
    labels.add(new Option("Labels from web addresses","url"));labels.add(new Option("Labels from bookmark names","title"));
    labels.value=state.labels;
    labels.onchange=()=>{state.labels=labels.value;relabel();draw()};
    const tools=make("div",head,"bm-tools");
    const list=make("div",records(),"bm-list");
    function counts(){
      const picked=chosen();
      summary.textContent=plural(total(picked),"link")+" in "+plural(picked.length,"folder")+" selected from "+state.source+".";
      tools.replaceChildren();
      if(test){
        make("span",tools,"",(test.stopped?"Stopping… ":"Testing ")+test.count+" of "+test.total);
        const meter=make("progress",tools);meter.max=Math.max(1,test.total);meter.value=test.count;
        api.button("Stop",async()=>{test.stopped=true;await api.call("linksStop")},tools,true);
      }else{
        api.button("Test links",startTest,tools,true).title="Contacts each website from this PC to see whether the address still works.";
        const broken=state.groups.flatMap(g=>g.links).filter(l=>l.included&&bad(l.status));
        if(broken.length)api.button("Untick "+plural(broken.length,"broken link"),()=>{broken.forEach(l=>l.included=false);draw()},tools,true);
      }
    }
    function draw(){
      list.replaceChildren();
      for(const g of state.groups){
        const box=make("section",list,"bm-group");
        const line=make("label",box,"bm-folder");
        const tick=make("input",line);tick.type="checkbox";tick.checked=g.included;
        make("strong",line,"",g.name);
        make("small",line,"",g.path.length>1?g.path.join(" › "):"");
        tick.onchange=()=>{g.included=tick.checked;draw()};
        if(!g.included)continue;
        for(const l of g.links){
          const r=make("label",box,"bm-link"+(l.included?"":" off"));
          const t=make("input",r);t.type="checkbox";t.checked=l.included;
          t.onchange=()=>{l.included=t.checked;r.classList.toggle("off",!t.checked);counts()};
          const text=make("span",r);
          make("b",text,"",l.label);make("small",text,"",l.url);
          if(l.status)make("span",r,"bm-status "+(bad(l.status)?"bad":good(l.status)?"good":"review"),l.status);
        }
      }
      counts();
    }
    state.redraw=()=>{if(view==="check")draw()};
    draw();
  }
  const group=s=>typeof LinkReport!=="undefined"?LinkReport.group(s):s;
  const good=s=>["Working","Redirects"].includes(group(s));
  const bad=s=>group(s)==="Broken";
  async function startTest(){
    if(test)return;
    const urls=[...new Set(state.groups.filter(g=>g.included).flatMap(g=>g.links).filter(l=>l.included).map(l=>l.url))];
    if(!urls.length)throw Error("Tick at least one link.");
    if(!confirm("Test "+plural(urls.length,"address")+"? This contacts each website directly from this PC. Addresses can appear in local process logs. Nothing is changed."))return;
    const run=test={count:0,total:urls.length,stopped:false};
    const byUrl=new Map();
    for(const g of state.groups)for(const l of g.links){if(!byUrl.has(l.url))byUrl.set(l.url,[]);byUrl.get(l.url).push(l)}
    state.redraw();
    try{
      await api.call("linksStart",{urls,seconds:10,retry:true});
      while(true){
        const {done,rows}=await api.call("linksPoll");
        for(const r of rows){(byUrl.get(r.url)||[]).forEach(l=>l.status=r.status);run.count++}
        if(view==="check")state.redraw();
        if(done)break;
        await new Promise(resolve=>setTimeout(resolve,300));
      }
    }catch(e){
      await api.call("linksStop").catch(()=>{});
      if(view==="check")alert("Testing stopped. "+e.message);
    }finally{test=null;state.redraw()}
  }

  // Step 3: rename folders and links, correct addresses or remove items.
  function edit(){
    view="edit";
    const bar=api.page("Import bookmarks");
    api.box.classList.add("bm-wizard");
    api.button("← Back",check,bar,true);
    api.button("Next: import →",()=>{if(!chosen().length)throw Error("Nothing is left to import.");destination()},bar);
    steps(3);
    hint("Each folder becomes a section and each bookmark a link. Remove anything you don't want on the page.");
    const list=make("div",records(),"bm-list");
    function draw(){
      list.replaceChildren();
      for(const g of state.groups){
        if(!g.included||!g.links.some(l=>l.included))continue;
        const box=make("section",list,"bm-group");
        const head=make("div",box,"bm-edit-folder");
        const name=make("input",head);name.value=g.name;name.setAttribute("aria-label","Section name");
        name.oninput=()=>g.name=name.value;
        api.button("Remove section",()=>{g.included=false;draw()},head,true);
        for(const l of g.links){
          if(!l.included)continue;
          const r=make("div",box,"bm-edit-link");
          const label=make("input",r);label.value=l.label;label.setAttribute("aria-label","Link label");
          label.oninput=()=>{l.label=label.value;l.edited=true};
          const url=make("input",r);url.type="url";url.value=l.url;url.setAttribute("aria-label","Web address");
          url.onchange=()=>{l.url=url.value.trim();l.status=""};
          const mode=make("select",r);mode.setAttribute("aria-label","Import as");
        for(const [k,v] of [["","Default"],["link","Fixed"],["site","Site search"],["match","Match"]])mode.add(new Option(v,k));
        mode.value=l.method||"";mode.onchange=()=>l.method=mode.value;
        const x=api.button("Remove",()=>{l.included=false;r.remove()},r,true);x.title="Remove this link";
        }
      }
    }
    draw();
  }

  // Step 4: a new page, the page open in the editor, or one of the saved pages.
  function destination(){
    view="import";
    const bar=api.page("Import bookmarks");
    api.box.classList.add("bm-wizard");
    api.button("← Back",edit,bar,true);
    steps(4);
    const picked=chosen();
    for(const g of picked){
      g.name=g.name.trim()||"Bookmarks";
      for(const l of g.links)if(!/^https?:\/\/\S+$/i.test(l.url))throw Error("Check the address for "+(l.label||l.url)+" in step 3.");
    }
    const form=make("div",records(),"bm-destination");
    const method=make("select",form);method.setAttribute("aria-label","Import bookmarks as");
    for(const [k,v] of [["link","Keep fixed links"],["site","Create site searches"],["match","Use catalogue searches where available, otherwise site search"]])method.add(new Option(v,k));
    const converted=()=>picked.map(g=>({...g,links:g.links.map(l=>api.convert(l,l.method||method.value))}));
    const options=[];
    function option(value,text,note){
      const line=make("label",form,"bm-choice");
      const radio=make("input",line);radio.type="radio";radio.name="bm-dest";radio.value=value;
      const t=make("span",line);make("b",t,"",text);if(note)make("small",t,"",note);
      options.push(radio);return line;
    }
    const current=ctx.current();
    if(current)option("current","Add to "+(current.title||"this page"),"The page open in the editor. Review the new sections, then save.");
    const fresh=option("new","Create a new page","Starts from a blank page with your usual search engines.");
    const title=make("input",fresh,"bm-title");title.value="My bookmarks";title.setAttribute("aria-label","New page name");
    const pages=ctx.pages();
    let select=null;
    if(!current&&pages.length){
      const saved=option("saved","Add to a saved page","Opens the page in the editor with the new sections. Save to keep them.");
      select=make("select",saved);select.setAttribute("aria-label","Saved page");
      pages.forEach((m,i)=>select.add(new Option(m.data.title||m.data.filename,String(i))));
      select.onchange=()=>{options.find(o=>o.value==="saved").checked=true;preview()};
    }
    options[0].checked=true;
    const outcome=make("p",records(),"bm-outcome");
    function target(){
      const v=options.find(o=>o.checked).value;
      if(v==="current")return {kind:v,data:current};
      if(v==="saved")return {kind:v,page:pages[Number(select.value)],data:pages[Number(select.value)].data};
      return {kind:v,data:{sections:[]}};
    }
    function preview(){
      const t=target();
      const r=Bookmarks.addToProject(structuredClone(t.data),converted());
      outcome.textContent="Adds "+plural(r.added,"link")+(r.sections?" in "+plural(r.sections,"new section"):"")+
        (r.skipped?". "+plural(r.skipped,"link")+" already on the page "+(r.skipped===1?"is":"are")+" skipped.":".");
    }
    form.onchange=preview;preview();
    api.button("Import",async()=>{
      const t=target(),groups=converted();
      let result;
      if(t.kind==="new"){
        if(!title.value.trim())throw Error("Enter a name for the new page.");
        result=await ctx.newPage(groups,title.value.trim());
      }else result=await ctx.addTo(t.page||null,groups);
      if(result)api.box.close();
    },bar);
  }

  function open(options){ctx=options;api=options.api;state=null;test=null;return choose()}
  return {open};
})();
