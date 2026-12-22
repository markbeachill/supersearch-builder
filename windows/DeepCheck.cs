using System;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Net;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

partial class StartPage {
    // Only GET requests to the final origin are replayed. Never forward WebView cookies or request headers.
    sealed class Snapshot {
        public byte[] bytes;
        public string mime;
        public Snapshot(byte[] content,string type){bytes=content;mime=type;}
    }
    static Snapshot FetchPage(Uri uri,CancellationToken token){
        Uri checkedUri;
        if(LinkProbe.Policy(uri.AbsoluteUri,out checkedUri)!="")return null;
        token.ThrowIfCancellationRequested();
#if UI_TEST
        if(uri.IdnHost=="deepcheck.example.org"){
            if(uri.AbsolutePath=="/load.js")return new Snapshot(Utf8.GetBytes("document.querySelector('h1').textContent='Page not found'"),"application/javascript");
            return new Snapshot(Utf8.GetBytes("<main><h1>Loading</h1></main><script src='/load.js'></script>"),"text/html");
        }
#endif
        var lookup=Dns.GetHostAddressesAsync(uri.IdnHost);
        if(!lookup.Wait(5000,token))return null;
        var ips=lookup.Result.Where(a=>a.AddressFamily==System.Net.Sockets.AddressFamily.InterNetwork).ToArray();
        if(ips.Length==0||!ips.All(LinkProbe.Public))return null;
        var target=uri.Scheme+"://"+uri.IdnHost+uri.PathAndQuery;
        if(target.IndexOfAny(new[]{'"','\\','\r','\n'})>=0)return null;
        const int limit=3145728;
        var args="-q --noproxy \"*\" --proto =http,https --silent --globoff --include --max-time 10 --max-filesize "+limit+
            " --user-agent SuperSearchBuilder-LinkCheck/2.2 --resolve "+uri.IdnHost+":"+uri.Port+":"+ips[0]+" --url \""+target+"\"";
        var info=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"curl.exe"),args){
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true
        };
        using(var process=Process.Start(info))
        using(token.Register(()=>{try{process.Kill();}catch{}}))
        using(var buffer=new MemoryStream()){
            process.BeginErrorReadLine();
            var stream=process.StandardOutput.BaseStream;
            byte[] chunk=new byte[16384];int n;
            while((n=stream.Read(chunk,0,chunk.Length))>0){
                if(buffer.Length+n>limit){process.Kill();return null;}
                buffer.Write(chunk,0,n);
            }
            process.WaitForExit();
            if(process.ExitCode!=0)return null;
            var raw=buffer.ToArray();
            string headers=Encoding.ASCII.GetString(raw,0,Math.Min(raw.Length,32768));
            int end=headers.IndexOf("\r\n\r\n",StringComparison.Ordinal);
            if(end<0)return null;
            headers=headers.Substring(0,end);
            if(!Regex.IsMatch(headers,@"^HTTP/[\d.]+ 200\b"))return null;
            string mime=Regex.Match(headers,@"(?im)^content-type:[ \t]*([a-z0-9.+/-]+)").Groups[1].Value.ToLowerInvariant();
            if(mime=="")return null;
            return new Snapshot(raw.Skip(end+4).ToArray(),mime);
        }
    }

    static void InspectPage(LinkProbe.Result result,int seconds,CancellationToken stopToken){
        using(var timeout=CancellationTokenSource.CreateLinkedTokenSource(stopToken)){
            timeout.CancelAfter(TimeSpan.FromSeconds(Math.Max(10,seconds+5)));
            try{
                var target=new Uri(result.final);
                var page=FetchPage(target,timeout.Token);
                if(page==null){result.renderError="Could not retrieve page within limits";return;}
                if(page.mime!="text/html"&&page.mime!="application/xhtml+xml"){result.renderError="Not an HTML page";return;}
                timeout.Token.ThrowIfCancellationRequested();
                var task=(Task<string>)Window.Invoke(new Func<Task<string>>(()=>RenderPage(target,page,timeout.Token)));
                result.render=task.GetAwaiter().GetResult();
                if(String.IsNullOrEmpty(result.render))result.renderError="Page did not finish loading";
            }catch(OperationCanceledException){result.renderError="Browser check timed out";}
            finally{timeout.Cancel();}
        }
    }

    const string ReadPage=@"(()=>{
      const clean=s=>(s||'').replace(/\s+/g,' ').trim().slice(0,180);
      const main=document.querySelector('main,[role=main]')||document.body;
      const body=clean(main?.innerText);
      const heading=clean(main?.querySelector('h1,[role=heading]')?.innerText);
      const password=!!main?.querySelector('input[type=password]')?.getClientRects().length;
      const message=body.match(/^(?:404[: -]*)?(?:the requested page could not be found|page not found|this (?:page|resource|content) (?:has been (?:removed|deleted)|is no longer available)|please (?:log|sign) in to continue|access denied)\b/i);
      return {title:clean(document.title),heading,password,empty:!body||/^loading[.… ]*$/i.test(body),message:message?message[0]:''};
    })()";

    static async Task<string> RenderPage(Uri target,Snapshot page,CancellationToken cancel){
        // Independent InPrivate control. No bridge, popups, downloads, permissions or direct network fallback.
        using(var browser=new WebView2()){
            browser.CreationProperties=new CoreWebView2CreationProperties{
                UserDataFolder=Path.Combine(Path.GetDirectoryName(Preferences),"LinkCheckWebView"),
                IsInPrivateModeEnabled=true,
                AdditionalBrowserArguments="--host-resolver-rules=\"MAP * ~NOTFOUND\" --disable-background-networking"
            };
            browser.SetBounds(-1600,0,1200,850);
            Window.Controls.Add(browser);
            browser.SendToBack();
            var deadline=Task.Delay(-1,cancel);
            var init=browser.EnsureCoreWebView2Async();
            if(await Task.WhenAny(init,deadline)!=init)throw new OperationCanceledException();
            await init;
            var core=browser.CoreWebView2;
            var env=core.Environment;
            core.Settings.AreHostObjectsAllowed=false;
            core.Settings.IsWebMessageEnabled=false;
            core.Settings.AreDevToolsEnabled=false;
            core.Settings.AreDefaultScriptDialogsEnabled=false;
            core.Settings.IsBuiltInErrorPageEnabled=false;
            core.PermissionRequested+=(s,e)=>e.State=CoreWebView2PermissionState.Deny;
            core.NewWindowRequested+=(s,e)=>e.Handled=true;
            core.DownloadStarting+=(s,e)=>e.Cancel=true;
            core.FrameNavigationStarting+=(s,e)=>e.Cancel=true;
            var loaded=new TaskCompletionSource<bool>();
            bool started=false,served=false,partial=false;
            int requests=0,bytes=0;
            var slots=new SemaphoreSlim(4);
            const string policy="Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'self'; object-src 'none'";
            core.NavigationStarting+=(s,e)=>{
                Uri uri;
                if(started||!Uri.TryCreate(e.Uri,UriKind.Absolute,out uri)||uri!=target){e.Cancel=true;partial=true;return;}
                started=true;
            };
            core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            core.WebResourceRequested+=async (s,e)=>{
                e.Response=env.CreateWebResourceResponse(null,403,"Blocked","");
                Uri uri;
                if(cancel.IsCancellationRequested||e.Request.Method!="GET"||!Uri.TryCreate(e.Request.Uri,UriKind.Absolute,out uri)||
                   uri.Scheme!=target.Scheme||uri.Authority!=target.Authority||uri.UserInfo!="")return;
                var kind=e.ResourceContext;
                if(kind==CoreWebView2WebResourceContext.Document){
                    if(!served&&uri==target){
                        served=true;
                        e.Response=env.CreateWebResourceResponse(new MemoryStream(page.bytes,false),200,"OK","Content-Type: text/html; charset=utf-8\r\n"+policy);
                    }
                    return;
                }
                if(kind!=CoreWebView2WebResourceContext.Script&&kind!=CoreWebView2WebResourceContext.Stylesheet&&
                   kind!=CoreWebView2WebResourceContext.XmlHttpRequest&&kind!=CoreWebView2WebResourceContext.Fetch)return;
                if(++requests>48||bytes>12582912){partial=true;return;}
                var deferral=e.GetDeferral();
                try{
                    await slots.WaitAsync(cancel);
                    Snapshot asset;
                    try{asset=await Task.Run(()=>FetchPage(uri,cancel),cancel);}
                    finally{slots.Release();}
                    if(asset==null||cancel.IsCancellationRequested||browser.IsDisposed){partial=true;return;}
                    bytes+=asset.bytes.Length;
                    if(bytes>12582912){partial=true;return;}
                    e.Response=env.CreateWebResourceResponse(new MemoryStream(asset.bytes,false),200,"OK","Content-Type: "+asset.mime+"\r\nCache-Control: no-store");
                }catch{partial=true;}
                finally{try{deferral.Complete();}catch{}}
            };
            core.NavigationCompleted+=(s,e)=>loaded.TrySetResult(e.IsSuccess);
            core.Navigate(target.AbsoluteUri);
            if(await Task.WhenAny(loaded.Task,deadline)!=loaded.Task)throw new OperationCanceledException();
            if(!await loaded.Task||!served)return "";
            await Task.Delay(300,cancel);
            string snapshot=null;
            for(int i=0;i<5;i++){
                var read=core.ExecuteScriptAsync(ReadPage);
                if(await Task.WhenAny(read,deadline)!=read)throw new OperationCanceledException();
                snapshot=await read;
                if(i>0&&!snapshot.Contains("\"empty\":true"))break;
                await Task.Delay(450,cancel);
            }
            if(String.IsNullOrEmpty(snapshot)||!snapshot.StartsWith("{",StringComparison.Ordinal))return "";
            return partial?"{\"partial\":true,"+snapshot.Substring(1):snapshot;
        }
    }
}
