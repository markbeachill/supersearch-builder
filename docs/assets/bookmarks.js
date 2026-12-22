// Bookmark import: read browser bookmark files and turn them into page sections.
// Pure functions with no DOM use, shared by the Windows app's import wizard and
// tools/test-bookmarks.cjs. Nothing here writes to a browser's own files.
(function(root,factory){
  const api=factory();
  if(typeof module==="object"&&module.exports)module.exports=api;else root.Bookmarks=api;
})(this,function(){
  // A folder is {name, folders:[folder], links:[{title,url}]}.
  const folder=(name="")=>({name,folders:[],links:[]});
  const usable=url=>/^https?:\/\/[^\s]+$/i.test(String(url||"").trim());
  function addLink(node,title,url){
    url=String(url||"").trim();
    if(usable(url))node.links.push({title:String(title||"").replace(/\s+/g," ").trim(),url});
  }

  // Chrome, Edge, Brave, Opera, Vivaldi: the profile's "Bookmarks" JSON file.
  const chromiumRoots={bookmark_bar:"Bookmarks bar",other:"Other bookmarks",synced:"Mobile bookmarks"};
  function parseChromium(text){
    const data=typeof text==="string"?JSON.parse(text):text;
    if(!data||typeof data.roots!=="object")throw Error("This is not a Chromium bookmarks file.");
    const top=folder();
    const walk=(node,into)=>{
      for(const child of node.children||[]){
        if(child.type==="url")addLink(into,child.name,child.url);
        else if(child.type==="folder"){const f=folder(child.name||"Folder");walk(child,f);into.folders.push(f)}
      }
    };
    for(const [key,fallback] of Object.entries(chromiumRoots)){
      const node=data.roots[key];
      if(!node)continue;
      const f=folder(node.name||fallback);walk(node,f);top.folders.push(f);
    }
    return top;
  }

  // Firefox: an automatic backup (bookmarkbackups/*.jsonlz4) or a manual JSON backup.
  const firefoxRoots={
    bookmarksMenuFolder:"Bookmarks menu",toolbarFolder:"Bookmarks toolbar",unfiledBookmarksFolder:"Other bookmarks",mobileFolder:"Mobile bookmarks",
    menu:"Bookmarks menu",toolbar:"Bookmarks toolbar",unfiled:"Other bookmarks",mobile:"Mobile bookmarks"
  };
  function parseFirefox(text){
    const data=typeof text==="string"?JSON.parse(text):text;
    if(!data||data.type!=="text/x-moz-place-container")throw Error("This is not a Firefox bookmarks backup.");
    const walk=(node,into)=>{
      for(const child of node.children||[]){
        if(child.type==="text/x-moz-place")addLink(into,child.title,child.uri);
        else if(child.type==="text/x-moz-place-container"){
          const f=folder(firefoxRoots[child.root]||firefoxRoots[child.title]||child.title||"Folder");
          walk(child,f);into.folders.push(f);
        }
      }
    };
    const top=folder();walk(data,top);return top;
  }

  // Firefox compresses its backups as "mozLz40\0" + uint32 size + one LZ4 block.
  function decodeMozLz4(bytes){
    bytes=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
    const magic=[109,111,122,76,122,52,48,0];
    if(bytes.length<12||magic.some((b,i)=>bytes[i]!==b))throw Error("This is not a Firefox jsonlz4 file.");
    const size=(bytes[8]|bytes[9]<<8|bytes[10]<<16|bytes[11]<<24)>>>0;
    if(size>64e6)throw Error("Bookmark backup is too large.");
    const out=new Uint8Array(size);
    let i=12,o=0;
    while(i<bytes.length){
      const token=bytes[i++];
      let literal=token>>4;
      if(literal===15){let b;do{b=bytes[i++];literal+=b}while(b===255&&i<bytes.length)}
      if(o+literal>size||i+literal>bytes.length)throw Error("Damaged Firefox backup.");
      out.set(bytes.subarray(i,i+literal),o);i+=literal;o+=literal;
      if(i>=bytes.length)break;
      const offset=bytes[i]|bytes[i+1]<<8;i+=2;
      let length=(token&15)+4;
      if((token&15)===15){let b;do{b=bytes[i++];length+=b}while(b===255&&i<bytes.length)}
      if(!offset||offset>o||o+length>size)throw Error("Damaged Firefox backup.");
      for(let k=0;k<length;k++,o++)out[o]=out[o-offset];
    }
    if(o!==size)throw Error("Damaged Firefox backup.");
    return new TextDecoder("utf-8").decode(out);
  }

  // Any browser: the exported "bookmarks.html" (Netscape bookmark file format).
  function decodeEntities(s){
    return String(s).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|#39);/gi,(m,e)=>{
      const k=e.toLowerCase();
      if(k[0]==="#"){const n=k[1]==="x"?parseInt(k.slice(2),16):parseInt(k.slice(1),10);return n>0&&n<0x110000?String.fromCodePoint(n):""}
      return {amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:" "}[k]??m;
    });
  }
  function parseHtml(text){
    text=String(text);
    if(!/<dl\b/i.test(text)||!/<a\b[^>]*href/i.test(text)&&!/<h3\b/i.test(text))throw Error("This is not a bookmarks HTML export.");
    const top=folder(),stack=[top];
    let pending=null,started=false;
    const tags=/<\s*(\/?)\s*(dl|h3|a)\b([^>]*)>/gi;
    let m;
    while((m=tags.exec(text))){
      const [,close,tag,attrs]=m,name=tag.toLowerCase();
      const content=()=>{
        const end=text.slice(tags.lastIndex).search(new RegExp("<\\s*/\\s*"+name+"\\s*>|<\\s*(dt|dl|h3|a)\\b","i"));
        const raw=end<0?text.slice(tags.lastIndex):text.slice(tags.lastIndex,tags.lastIndex+end);
        return decodeEntities(raw.replace(/<[^>]*>/g,"")).replace(/\s+/g," ").trim();
      };
      if(name==="dl"&&!close){
        if(!started){started=true;pending=null;continue}
        const f=pending||folder("Folder");pending=null;
        stack[stack.length-1].folders.push(f);stack.push(f);
      }else if(name==="dl"&&close){if(stack.length>1)stack.pop()}
      else if(name==="h3"&&!close)pending=folder(content()||"Folder");
      else if(name==="a"&&!close){
        const href=/\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
        if(href)addLink(stack[stack.length-1],content(),decodeEntities(href[2]??href[3]??href[4]));
      }
    }
    return top;
  }

  // Pick the parser from the file's content. bytes may be a string or Uint8Array.
  function parse(bytes){
    let text=bytes;
    if(typeof bytes!=="string"){
      const b=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
      if(b[0]===109&&b[1]===111&&b[2]===122)return parseFirefox(decodeMozLz4(b));
      text=new TextDecoder("utf-8").decode(b);
    }
    text=text.replace(/^\uFEFF/,"");
    const start=text.trimStart()[0];
    if(start==="{"){
      const data=JSON.parse(text);
      if(data.roots)return parseChromium(data);
      if(data.type==="text/x-moz-place-container")return parseFirefox(data);
      throw Error("This JSON file is not a browser bookmarks file.");
    }
    return parseHtml(text);
  }

  function count(node){return node.links.length+node.folders.reduce((n,f)=>n+count(f),0)}

  // Every folder that holds links becomes one group (a future section). Links that
  // sit directly in a root, such as the bookmarks bar, form a group named after it.
  function groups(top){
    const list=[];
    const walk=(node,path)=>{
      if(node.links.length)list.push({path,name:path[path.length-1]||"Bookmarks",links:node.links.map(l=>({...l}))});
      for(const f of node.folders)walk(f,[...path,f.name]);
    };
    walk(top,[]);
    // Repeated folder names ("Work" in two places) get their parent's name.
    const seen=new Map();
    for(const g of list)seen.set(g.name.toLowerCase(),(seen.get(g.name.toLowerCase())||0)+1);
    for(const g of list)if(seen.get(g.name.toLowerCase())>1&&g.path.length>1)g.name=g.path.slice(-2).join(" / ");
    return list;
  }

  // Labels from the web address: "https://www.bbc.co.uk/news/technology" → "BBC News"
  const secondLevel=new Set(["co","com","org","net","gov","ac","edu","sch","ltd","plc","nhs","police","mod","me"]);
  const ignoredHosts=new Set(["www","www2","www3","m","mobile","web","en","uk","home"]);
  const ignoredSegments=/^(index|default|home|main|en|en-gb|en-us|gb|uk|us|wiki|pages?|web|app|s|u|r|c|in|#|\d+|[0-9a-f]{12,}|[a-z0-9_]{16,})$/i;
  const words=s=>s.replace(/\.[a-z0-9]{2,5}$/i,"").replace(/[-_+.]+/g," ").replace(/\s+/g," ").trim();
  function siteName(word){
    if(!word)return "";
    if(word.length<=3&&!/\d/.test(word))return word.toUpperCase();
    return word[0].toUpperCase()+word.slice(1);
  }
  function labelFromUrl(url){
    let u;
    try{u=new URL(url)}catch{return String(url||"Link").slice(0,60)}
    const parts=u.hostname.toLowerCase().replace(/\.$/,"").split(".");
    if(/^\d+$/.test(parts[parts.length-1]))return u.hostname;
    let tld=1;
    if(parts.length>2&&secondLevel.has(parts[parts.length-2])&&parts[parts.length-1].length===2&&
      !ignoredHosts.has(parts[parts.length-3]))tld=2;
    const name=parts[parts.length-tld-1]||parts[0];
    const subs=parts.slice(0,Math.max(0,parts.length-tld-1)).filter(s=>!ignoredHosts.has(s));
    let label=siteName(name);
    if(subs.length)label+=" "+siteName(subs[subs.length-1]);
    let segments=[];
    try{segments=u.pathname.split("/").map(s=>decodeURIComponent(s))}catch{segments=u.pathname.split("/")}
    const known=new Set([name,...subs]);
    segments=segments.map(words).filter(s=>s&&!ignoredSegments.test(s.replace(/ /g,"-"))&&!known.has(s.toLowerCase()));
    // One path part keeps labels short enough for a menu button.
    let extra=segments[0]||"";
    if(extra.length>28)extra=extra.slice(0,28).replace(/\s\S*$/,"");
    if(extra)label+=" "+extra[0].toUpperCase()+extra.slice(1);
    return label.slice(0,60);
  }
  // Bookmark titles, tidied: "Inbox (3) - Gmail" → "Inbox - Gmail" is left readable;
  // very long "Page | Site | Tagline" titles keep their first part.
  function tidyTitle(title,url){
    let t=String(title||"").replace(/\s+/g," ").replace(/^\(\d+\)\s*/,"").trim();
    if(!t)return labelFromUrl(url);
    if(t.length>48){
      const first=t.split(/\s+[|·–—-]\s+/)[0].trim();
      t=first.length>=3?first:t;
    }
    return t.length>60?t.slice(0,57).replace(/\s\S*$/,"")+"…":t;
  }

  // The same address with or without www, https or a trailing slash counts as already there.
  function urlKey(url){
    try{
      const u=new URL(String(url).trim());
      return u.hostname.toLowerCase().replace(/^www\./,"")+(u.port?":"+u.port:"")+u.pathname.replace(/\/+$/,"")+u.search;
    }catch{return String(url).trim().toLowerCase()}
  }

  const palette=["blue","green","orange","purple","red"];
  // Add groups to a page project. A group joins a section with the same name; others
  // become new sections. Links already anywhere on the page are skipped.
  function addToProject(project,list){
    const seen=new Set();
    for(const s of project.sections||[])for(const l of s.engines||s.links||[])seen.add(urlKey(l.template||l.url));
    project.sections=project.sections||[];
    let added=0,skipped=0,sections=0;
    for(const g of list){
      const links=g.links.filter(l=>l.included!==false);
      if(!links.length)continue;
      let section=project.sections.find(s=>String(s.name).trim().toLowerCase()===g.name.trim().toLowerCase());
      const fresh=!section;
      if(fresh)section={name:g.name.trim()||"Bookmarks",colour:palette[(project.sections.length)%palette.length],column:null,links:[]};
      for(const l of links){
        const key=urlKey(l.url);
        if(seen.has(key)){skipped++;continue}
        seen.add(key);if(section.engines)section.engines.push({label:l.label,template:l.url.trim(),colour:section.colour});else section.links.push({label:l.label||labelFromUrl(l.url),url:l.url.trim()});added++;
      }
      if(fresh&&section.links.length){if(project.format==="supersearch-builder-v1"){section.engines=section.links.map(l=>({label:l.label,template:l.url,colour:section.colour}));delete section.links}project.sections.push(section);sections++}
    }
    return {project,added,skipped,sections};
  }

  return {parse,parseChromium,parseFirefox,parseHtml,decodeMozLz4,count,groups,labelFromUrl,tidyTitle,urlKey,addToProject};
});
