// Bookmark parsers and page conversion used by the import wizard. Node built-ins only.
const assert=require("node:assert/strict");
const B=require("../docs/assets/bookmarks.js");

// Chrome / Edge / Brave / Opera profile "Bookmarks" file.
const chromium={version:1,roots:{
  bookmark_bar:{type:"folder",name:"Bookmarks bar",children:[
    {type:"url",name:"BBC News - Home",url:"https://www.bbc.co.uk/news"},
    {type:"folder",name:"Work",children:[
      {type:"url",name:"Mail",url:"https://mail.google.com/mail/u/0/#inbox"},
      {type:"url",name:"Script",url:"javascript:alert(1)"},
      {type:"folder",name:"Empty",children:[]}
    ]}
  ]},
  other:{type:"folder",name:"Other bookmarks",children:[
    {type:"folder",name:"Work",children:[{type:"url",name:"GitHub",url:"https://github.com/markbeachill/start-page-builder"}]}
  ]},
  synced:{type:"folder",name:"",children:[]}
}};
let tree=B.parse(JSON.stringify(chromium));
assert.equal(B.count(tree),3,"javascript: links are skipped");
assert.deepEqual(tree.folders.map(f=>f.name),["Bookmarks bar","Other bookmarks","Mobile bookmarks"]);
let groups=B.groups(tree);
assert.deepEqual(groups.map(g=>g.name),["Bookmarks bar","Bookmarks bar / Work","Other bookmarks / Work"],"repeated folder names get their parent");
assert.equal(groups[1].links[0].url,"https://mail.google.com/mail/u/0/#inbox");

// Firefox JSON backup, plain and as mozLz4 (jsonlz4).
const firefox={type:"text/x-moz-place-container",root:"placesRoot",children:[
  {type:"text/x-moz-place-container",root:"bookmarksMenuFolder",title:"menu",children:[
    {type:"text/x-moz-place",title:"Mozilla",uri:"https://www.mozilla.org/en-GB/"},
    {type:"text/x-moz-place-separator"},
    {type:"text/x-moz-place",title:"Recent",uri:"place:sort=8&maxResults=10"}
  ]},
  {type:"text/x-moz-place-container",root:"toolbarFolder",title:"toolbar",children:[
    {type:"text/x-moz-place-container",title:"News",children:[{type:"text/x-moz-place",title:"Guardian",uri:"https://www.theguardian.com/uk"}]}
  ]}
]};
tree=B.parse(JSON.stringify(firefox));
assert.equal(B.count(tree),2,"place: queries are skipped");
assert.deepEqual(B.groups(tree).map(g=>g.name),["Bookmarks menu","News"]);
// A minimal LZ4 block: one literal run, then a back-reference, then a final literal.
function mozLz4(text){
  const data=Buffer.from(text,"utf8"),head=Buffer.from("mozLz40\0","binary"),size=Buffer.alloc(4);
  size.writeUInt32LE(data.length);
  const lengthBytes=n=>{const out=[];n-=15;while(n>=255){out.push(255);n-=255}out.push(n);return out};
  const token=data.length>=15?[0xF0,...lengthBytes(data.length)]:[data.length<<4];
  return Buffer.concat([head,size,Buffer.from(token),data]);
}
assert.equal(B.count(B.parse(new Uint8Array(mozLz4(JSON.stringify(firefox))))),2);
const repeat=Buffer.concat([Buffer.from("mozLz40\0","binary"),Buffer.from([13,0,0,0]),Buffer.from([0x35]),Buffer.from("abc"),Buffer.from([3,0]),Buffer.from([0x10]),Buffer.from("!")]);
assert.equal(B.decodeMozLz4(repeat),"abcabcabcabc!","LZ4 back-references");
assert.throws(()=>B.decodeMozLz4(Buffer.from("mozLz40\0\x10\0\0\0\x50hello","binary")),/Damaged/);

// Exported bookmarks.html, as Chrome and Firefox write it.
const html=`<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
    <DL><p>
        <DT><A HREF="https://www.bbc.co.uk/sport" ADD_DATE="1">BBC Sport &amp; more</A>
        <DT><H3>Shopping &lt;UK&gt;</H3>
        <DL><p>
            <DT><A HREF='https://www.amazon.co.uk/'>Amazon</A>
            <DT><A HREF="file:///C:/secret.txt">Local file</A>
        </DL><p>
    </DL><p>
    <DT><A HREF="https://example.com/?a=1&amp;b=2">Loose link</A>
    <DD>A description that is not a title
</DL><p>`;
tree=B.parse(html);
assert.equal(B.count(tree),3);
groups=B.groups(tree);
assert.deepEqual(groups.map(g=>g.name),["Bookmarks","Bookmarks bar","Shopping <UK>"]);
assert.equal(groups[0].links[0].url,"https://example.com/?a=1&b=2");
assert.equal(groups[1].links[0].title,"BBC Sport & more");
assert.throws(()=>B.parse("<html><body>Hello</body></html>"),/not a bookmarks/);
assert.throws(()=>B.parse('{"hello":1}'),/not a browser bookmarks/);
assert.equal(B.count(B.parse("\uFEFF"+JSON.stringify(chromium))),3,"a byte order mark is ignored");

// Labels from web addresses and tidied titles.
const labels={
  "https://www.bbc.co.uk/news/technology":"BBC News",
  "https://mail.google.com/mail/u/0/#inbox":"Google Mail",
  "https://github.com/markbeachill/start-page-builder":"Github Markbeachill",
  "https://www.amazon.co.uk/":"Amazon",
  "https://en.wikipedia.org/wiki/Main_Page":"Wikipedia Main Page",
  "https://docs.python.org/3/library/index.html":"Python Docs Library",
  "https://www.gov.uk/check-vehicle-tax":"GOV Check vehicle tax",
  "https://www.youtube.com/watch?v=abc":"Youtube Watch",
  "https://example.org/a-really-long-article-title-that-goes-on-and-on":"Example A really long article title",
  "http://192.168.1.1/":"192.168.1.1"
};
for(const [url,label] of Object.entries(labels))assert.equal(B.labelFromUrl(url),label,url);
assert.equal(B.tidyTitle("(3) Inbox","https://mail.google.com/"),"Inbox");
assert.equal(B.tidyTitle("","https://www.amazon.co.uk/"),"Amazon");
assert.equal(B.tidyTitle("A very long page title about something | Example Site | The best tagline ever","https://example.com"),"A very long page title about something");

// Adding to a page: same-named sections merge and links already there are skipped.
const page={title:"Mine",columns:3,sections:[{name:"News",colour:"red",column:1,links:[{label:"BBC",url:"https://bbc.co.uk/news/"}]}]};
const result=B.addToProject(page,[
  {name:"news",links:[{url:"http://www.bbc.co.uk/news",label:"BBC again"},{url:"https://www.theguardian.com/uk",label:"Guardian"}]},
  {name:"Shopping",links:[{url:"https://www.amazon.co.uk/",label:"Amazon",included:false}]},
  {name:"Tools",links:[{url:"https://example.com/",label:""},{url:"https://example.com",label:"Duplicate within the import"}]}
]);
assert.deepEqual([result.added,result.skipped,result.sections],[2,2,1]);
assert.deepEqual(page.sections.map(s=>s.name),["News","Tools"]);
assert.deepEqual(page.sections[0].links.map(l=>l.label),["BBC","Guardian"]);
assert.equal(page.sections[1].links[0].label,"Example","an empty label falls back to the address");
assert.equal(B.urlKey("HTTPS://WWW.Example.com/a/"),B.urlKey("http://example.com/a"));

console.log("Bookmark import tests passed");
