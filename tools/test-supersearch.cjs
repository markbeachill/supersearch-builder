const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const E=require("../docs/assets/converter.js"),R=require("../docs/assets/link-report.js");
const lib=require("../docs/library.json"),read=p=>fs.readFileSync("docs/assets/"+p+".js","utf8");
for(const f of ["workspace","builder","link-manager","desktop","bookmark-wizard"])new vm.Script(read(f));
const ctx=vm.createContext({window:{SuperSearchEngine:E},structuredClone,URL,URLSearchParams});
vm.runInContext(read("builder"),ctx);
const ids=new Set();
for(const t of lib.items){
  const model=ctx.normaliseFriendlyProject(t.data);
  const html=ctx.exportClassicStandaloneHtml(ctx.projectToInternalState(model),model);
  assert.ok(html.startsWith("<!DOCTYPE html>"));
  assert.match(html,/ss-menu-config/);assert.match(html,/ss-run/);
  new vm.Script(html.split("<script>")[1].split("</script>")[0]);
  for(const e of model.sections.flatMap(s=>s.engines)){
    assert.ok(e.resourceId&&!ids.has(e.resourceId));ids.add(e.resourceId);
    assert.ok(E.isUsableLink(e.template),e.template);
    assert.ok(/^https?:$/.test(new URL(E.applyTemplate(e.template,"a & b")).protocol));
  }
}
const [first]=R.inventory(lib.items);
const before=first.uses[0].page.data;
assert.equal(R.update(before,[first.uses[0]],first.url,"https://example.com/%s").sections[0].engines[0].template,"https://example.com/%s");
assert.equal(R.update(before,[first.uses[0]],first.url,null).sections[0].engines.length,before.sections[0].engines.length-1);
assert.equal(E.applyTemplate("https://example.org/%s","a b"),"https://example.org/a%20b");
assert.equal(E.applyTemplate("https://example.org/?q=%s","a b"),"https://example.org/?q=a+b");
assert.equal(R.record(null,{searchTest:true,url:"https://example.org/?q=climate+change",final:"https://example.org/result",render:'{"title":"Test"}',status:"Working"}).status,"Check query");
console.log("Standalone export, catalogue, encoding, search checks and selective edits passed",ids.size);