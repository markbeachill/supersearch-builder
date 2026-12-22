#if UI_TEST
using System;
using System.IO;
using System.Threading.Tasks;
using System.Reflection;
partial class StartPage {
    static async Task CheckWindow(){
        using(var stop=new System.Threading.CancellationTokenSource(15000)){
            const string html="<html><title>Loading</title><body><main><h1>Loading</h1></main><script>setTimeout(()=>{document.title='Not Found - Docs';document.querySelector('h1').textContent='Page not found'},100)</script></body></html>";
            var result=await RenderPage(new Uri("https://fixture.invalid/article"),new Snapshot(Utf8.GetBytes(html),"text/html"),stop.Token);
            stop.Cancel();
            if(!result.Contains("Page not found")||!result.Contains("Not Found - Docs"))throw new Exception("Deep Check fixture failed: "+result);
            Console.WriteLine("Deep Check JavaScript fixture passed");
        }
        var dir=Directory.CreateDirectory(Path.Combine(Home,"PublishHere")).FullName;
        var path=Path.Combine(dir,"index.html");
        var numbered=Path.Combine(dir,"index (1).html");
        File.WriteAllText(path,"old");
        File.WriteAllText(numbered,"untouched");
        for(int i=0;i<200;i++){
            await Task.Delay(100);
            if(await View.CoreWebView2.ExecuteScriptAsync("!!document.querySelector('.desktop-home .desk-list h2')")=="true")break;
            if(i==199)throw new Exception("Library did not load: "+await View.CoreWebView2.ExecuteScriptAsync("document.body.innerText.slice(0,220)"));
        }
        using(var reader=new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("test.js")))
            await View.CoreWebView2.ExecuteScriptAsync(reader.ReadToEnd());
        for(int i=0;i<300;i++){
            await Task.Delay(100);
            var result=await View.CoreWebView2.ExecuteScriptAsync("window.testResult || ''");
            if(result=="\"pass\"")break;
            if(result!="\"\""||i==299)throw new Exception("UI test: "+result);
        }
        if(!File.ReadAllText(path).Contains("Second save")||File.ReadAllText(numbered)!="untouched"||
           Directory.GetFiles(dir).Length!=2||!File.ReadAllText(HtmlPath("Example.html")).Contains("Second save"))
            throw new Exception("Wrong publish destination or missing edit");
        using(var stop=new System.Threading.CancellationTokenSource(15000)){
            string script=@"<script>
              const q=id=>document.getElementById('ss-'+id);
              const first=document.querySelector('a.ss-btn');
              if(q('input').value==='coastal change'&&first.href.includes('coastal+change')){
                q('select').click();first.click();
                const selected=q('run').textContent.includes('(1)');
                q('clear').click();
                if(selected&&!q('input').value&&first.getAttribute('href')==='#')document.title='Search interactions passed';
              }
            </script>";
            var result=await RenderPage(new Uri("https://fixture.invalid/page?q=coastal+change"),
                new Snapshot(Utf8.GetBytes(File.ReadAllText(path)+script),"text/html"),stop.Token);
            stop.Cancel();
            if(!result.Contains("Search interactions passed"))throw new Exception("Export test failed: "+result);
            Console.WriteLine("Standalone incoming query, selection and clear passed");
        }
    }
}
#endif