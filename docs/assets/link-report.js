// Shared by WebView2 and the public catalogue report. No network or filesystem calls.
const LinkReport=(()=>{
  const skipped=["Local file","Skipped","Non-public","Unsupported","Ignored"];
  const successful=["Working","Slow","Moved","Temporary redirect"];
  function group(status){
    if(!status||status==="Unchecked")return "Unchecked";
    if(status==="Working")return "Working";
    if(["Missing","Invalid URL"].includes(status))return "Broken";
    if(["Moved","Temporary redirect"].includes(status))return "Redirects";
    return skipped.includes(status)?"Skipped":"Review";
  }
  function inventory(pages,includeExcluded=false){
    const map=new Map();
    for(const page of pages)page.data.sections.forEach((section,si)=>{
      section.engines.forEach((link,li)=>{
        const excluded=section.included===false||link.included===false;
        if(!includeExcluded&&excluded)return;
        const url=String(link.template||"");
        if(!map.has(url))map.set(url,{url,uses:[]});
        map.get(url).uses.push({page,si,li,excluded,section:section.name,label:link.label,resourceId:link.resourceId});
      });
    });
    return [...map.values()];
  }
  function inspect(old,raw){
    const {render,renderError,...r}=raw;
    const previous=old?.baseline||"";
    if(!render&&!renderError){
      if(!old?.deepAt)return r;
      Object.assign(r,{baseline:previous,deepAt:old.deepAt,title:old.title,heading:old.heading,evidence:old.evidence,warning:old.warning});
      if(old.warning&&successful.includes(r.status))r.status=old.warning;
      return r;
    }
    let page={};
    try{page=JSON.parse(render)||{}}catch{}
    const clean=s=>typeof s==="string"?s.trim().slice(0,180):"";
    const title=clean(page.title),heading=clean(page.heading);
    const fields=[heading,title,clean(page.message)].filter(Boolean);
    const find=re=>fields.find(s=>re.test(s));
    const words=s=>new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]);
    const before=words(previous),after=words(title);
    const common=[...before].filter(w=>after.has(w)).length;
    let from,to;
    try{from=new URL(r.url);to=new URL(r.final)}catch{return {...r,status:"Review",deepAt:r.checkedAt,warning:"Review",evidence:"Address could not be compared"}}
    const missing=find(/^(?:error\s*)?(?:404|410|not found|page (?:not found|missing|unavailable)|we (?:can['’]t|couldn['’]t) find (?:this|that) page|the requested page could not be found|(?:this )?(?:page|resource|article|content|product|video) (?:has been (?:removed|deleted)|is no longer available))\b/i);
    const login=find(/^(?:(?:please )?(?:log[ -]?in|sign[ -]?in)|authentication required|members only)\b/i);
    const restricted=find(/^(?:access denied|forbidden|verify (?:that )?you are human|just a moment|checking your browser|security check)\b/i);
    let warning="",evidence="";
    if(missing){warning="Possible missing page";evidence=missing}
    else if(login||page.password){warning="Possible login";evidence=login||"Visible password field"}
    else if(restricted){warning="Access check";evidence=restricted}
    else if(from.pathname!=="/"&&/^\/(?:index\.html?)?$/i.test(to.pathname)&&!to.search){warning="Homepage redirect";evidence=to.origin+to.pathname}
    else if(renderError||page.empty||page.partial||!render){
      warning="Incomplete check";evidence=renderError||(page.partial?"Some requests were blocked or incomplete":"No readable content");
    }else if(r.searchTest&&r.url!==r.final&&!r.final.replace(/%20/gi," ").replaceAll("+"," ").toLowerCase().includes("climate change")){
      warning="Check query";evidence="The redirected URL no longer shows the sample phrase.";
    }else if(before.size&&after.size&&2*common/(before.size+after.size)<0.5){
      warning="Title changed";evidence=previous+" → "+title;
    }
    return {...r,status:warning||r.status,deepAt:r.checkedAt,title,heading,warning,evidence,
      baseline:warning?previous:(title||previous)};
  }
  function record(old,raw){
    const result=inspect(old,raw);
    const ok=successful.includes(result.status);
    const failures=ok?0:result.warning===result.status||skipped.includes(result.status)?old?.failures||0:(old?.failures||0)+1;
    return {...result,failures,lastSuccess:ok?result.checkedAt:old?.lastSuccess,
      firstFailure:failures?old?.firstFailure||result.checkedAt:null,
      history:[...(old?.history||[]),[result.checkedAt,result.status,result.code,result.ms]].slice(-10)};
  }
  function rows(items){
    return items.map(({url,uses,result:r})=>({
      url,status:r?.status||"Unchecked",http:r?.code||"",final:r?.final||"",milliseconds:r?.ms??"",
      deepChecked:r?.deepAt||"",title:r?.title||"",heading:r?.heading||"",evidence:r?.evidence||"",
      checked:r?.checkedAt||"",lastSuccess:r?.lastSuccess||"",firstFailure:r?.firstFailure||"",
      failures:r?.failures||0,occurrences:uses.length,locations:uses.map(u=>
        [u.page.data.title,u.page.data.filename,u.section,u.label,u.excluded?"excluded":""].filter(Boolean).join(" / ")).join(" | ")
    }));
  }
  const esc=s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
  function cell(value){
    const s=String(value);
    return '"'+(/^\s*[=+@-]|^[\t\r\n]/.test(s)?"'":"")+s.replaceAll('"','""')+'"';
  }
  function exportText(items,type){
    const data=rows(items),headers=Object.keys(data[0]||{url:"",status:""});
    if(type==="json")return JSON.stringify(data,null,2);
    if(type==="csv")return "\uFEFF"+[headers,...data.map(r=>Object.values(r))].map(r=>r.map(cell).join(",")).join("\r\n");
    const link=url=>!url.includes("%s")&&/^https?:\/\//i.test(url)?'<a rel="noreferrer noopener" target="_blank" href="'+esc(url)+'">'+esc(url)+'</a>':esc(url);
    return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Link report</title>'+
      '<style>body{font:15px/1.5 system-ui;color:#18394b;margin:4%}table{border-collapse:collapse;width:100%}td,th{padding:12px;vertical-align:top;text-align:left;border-bottom:1px solid #dbe5ec;overflow-wrap:anywhere}th{background:#143349;color:white;cursor:pointer}input,select{padding:9px;margin:0 10px 15px 0}a{color:#006858}small{display:block}summary{cursor:pointer}</style>'+
      '<h1>Link report</h1><p>'+data.length+' unique addresses · '+new Date().toISOString().slice(0,10)+' · Restricted, slow or unreachable addresses need manual review.</p>'+
      '<input id="search" placeholder="Find a page or address" aria-label="Search"><select id="status" aria-label="Filter"><option value="">All results</option>'+
      [...new Set(data.map(r=>r.status))].sort().map(s=>'<option>'+esc(s)+'</option>').join("")+'</select>'+
      '<table><thead><tr><th>Result</th><th>Address and destination</th><th>Locations</th><th>Checked (UTC)</th></tr></thead><tbody>'+
      data.map(r=>'<tr data-status="'+esc(r.status)+'"><td>'+esc(r.status)+' '+esc(r.http)+'<small>'+(r.milliseconds!==""?r.milliseconds+' ms':'')+'</small><small>'+esc(r.evidence)+'</small></td><td>'+link(r.url)+(r.final&&r.final!==r.url?'<br>→ '+link(r.final):'')+'</td><td><details><summary>'+r.occurrences+' uses</summary>'+esc(r.locations)+'</details></td><td>'+esc(r.checked)+(r.deepChecked?'<small>Deep Check '+esc(r.deepChecked)+' · '+esc(r.title)+' · '+esc(r.heading)+'</small>':'')+'<small>Failures in a row '+r.failures+'</small></td></tr>').join("")+
      '</tbody></table><script>const q=document.querySelector("#search"),s=document.querySelector("#status"),b=document.querySelector("tbody");function filter(){for(const r of b.rows)r.hidden=(s.value&&r.dataset.status!==s.value)||!r.textContent.toLowerCase().includes(q.value.toLowerCase())}q.oninput=s.onchange=filter;document.querySelectorAll("th").forEach((t,i)=>{let dir=1;t.onclick=()=>{b.append(...Array.from(b.rows).sort((x,y)=>dir*x.cells[i].textContent.localeCompare(y.cells[i].textContent,undefined,{numeric:true})));dir=-dir}})</script></html>';
  }
  function update(data,uses,from,to){
    const copy=structuredClone(data);
    for(const u of [...uses].sort((a,b)=>b.li-a.li)){
      const link=copy.sections[u.si]?.engines[u.li];
      if(!link||link.template!==from)throw Error("Page changed. Reopen Search Manager.");
      if(to===null)copy.sections[u.si].engines.splice(u.li,1);
      else link.template=to;
    }
    return copy;
  }
  return {group,inventory,record,rows,exportText,update};
})();
if(typeof module!=="undefined")module.exports=LinkReport;
