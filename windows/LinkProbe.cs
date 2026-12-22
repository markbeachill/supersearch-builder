using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

// Shared with the scheduled catalogue check. No listener, cookies, browser profile or proxy credentials.
public sealed class LinkProbe {
    public sealed class Result {
        public string url, final, status, checkedAt, render, renderError;
        public int code, ms;
        public string[] route;
    }
    sealed class Response {
        public int code;
        public string next="",error="";
    }
    readonly ConcurrentQueue<Result> ready=new ConcurrentQueue<Result>();
    readonly CancellationTokenSource stop=new CancellationTokenSource();
    readonly ConcurrentDictionary<string,SemaphoreSlim> gates=new ConcurrentDictionary<string,SemaphoreSlim>();
    public volatile bool done;
    public int total;
    public void Cancel(){stop.Cancel();}
    public Result[] Drain(){
        var list=new List<Result>();Result r;
        while(list.Count<100&&ready.TryDequeue(out r))list.Add(r);
        return list.ToArray();
    }
    public bool Empty{get{return ready.IsEmpty;}}
    public void Start(string[] urls,int seconds,bool retry,Action<Result,CancellationToken> inspect=null){
        var jobs=new ConcurrentQueue<string>(urls.Distinct(StringComparer.Ordinal));
        total=jobs.Count;
        var workers=Enumerable.Range(0,Math.Min(total,inspect==null?5:1)).Select(i=>Task.Run(()=>{
            string url;
            while(!stop.IsCancellationRequested&&jobs.TryDequeue(out url)){
                Result r=Probe(url,seconds);
                if(retry&&!stop.IsCancellationRequested&&(r.status=="Timeout"||r.status=="Server error"||r.status=="Connection failed")){
                    if(stop.Token.WaitHandle.WaitOne(800))break;
                    r=Probe(url,seconds);
                }
                if(inspect!=null&&!stop.IsCancellationRequested&&r.code>=200&&r.code<300){
                    var elapsed=Stopwatch.StartNew();
                    try{inspect(r,stop.Token);}
                    catch(Exception){r.renderError="Browser check unavailable";}
                    r.ms+=(int)elapsed.ElapsedMilliseconds;r.checkedAt=DateTime.UtcNow.ToString("o");
                }
                if(!stop.IsCancellationRequested)ready.Enqueue(r);
            }
        })).ToArray();
        Task.WhenAll(workers).ContinueWith(t=>{done=true;});
    }
    internal static bool Public(IPAddress addr){
        if(addr.AddressFamily!=AddressFamily.InterNetwork)return false;
        var b=addr.GetAddressBytes();int x=b[0],y=b[1],z=b[2];
        return !(x==0||x==10||x==127||x>=224||x==100&&y>=64&&y<=127||
          x==169&&y==254||x==172&&y>=16&&y<=31||x==192&&(y==168||y==0||y==88&&z==99)||
          x==198&&(y==18||y==19||y==51&&z==100)||x==203&&y==0&&z==113);
    }
    internal static string Policy(string raw,out Uri uri){
        uri=null;
        if(String.IsNullOrWhiteSpace(raw)||raw.Length>4096||raw.Any(Char.IsControl))return "Invalid URL";
        if(!Uri.TryCreate(raw,UriKind.Absolute,out uri))return "Invalid URL";
        if(uri.IsFile)return "Local file";
        if(uri.Scheme!="https"&&uri.Scheme!="http")return "Unsupported";
        if(!uri.IsDefaultPort||uri.UserInfo!=""||raw.Contains("\\")||
            Regex.IsMatch(uri.GetComponents(UriComponents.PathAndQuery,UriFormat.Unescaped),
             @"(?i)(?:^|[/&?;])(?:log[-_]?out|sign[-_]?out|unsubscribe|reset[-_]?password|delete|activate|confirm|magic[-_]?link)(?:[/#?&.=]|$)|(?:^|[?&;])[^=&]*(?:token|passw|secret|session|signature|key|auth|code|sig|credential|ticket|jwt)[^=&]*="))
            return "Skipped";
        string h=uri.IdnHost.ToLowerInvariant();
        if(uri.HostNameType!=UriHostNameType.Dns||!h.Contains(".")||!Regex.IsMatch(h,@"^[a-z0-9][a-z0-9.-]*[a-z0-9]$")||
           Regex.IsMatch(h,@"\.(?:local|localhost|internal|home|lan|corp|test|invalid|onion|arpa|example)$"))return "Non-public";
        return "";
    }
    static string Category(int code){
        if(code==404||code==410)return "Missing";
        if(code==401||code==407)return "Login required";
        if(code==403||code==451)return "Restricted";
        if(code==429)return "Rate limited";
        if(code==408||code==504)return "Timeout";
        if(code>=500)return "Server error";
        if(code>=200&&code<300)return "Working";
        return "Review";
    }
    Response Request(Uri uri,bool get,int seconds){
#if UI_TEST
        if(uri.IdnHost=="deepcheck.example.org")return new Response{code=200};
#endif
        string host=uri.IdnHost;
        var gate=gates.GetOrAdd(host,h=>new SemaphoreSlim(1,1));
        gate.Wait(stop.Token);
        try{
            var lookup=Dns.GetHostAddressesAsync(host);
            if(!lookup.Wait(seconds*1000,stop.Token))return new Response{error="Timeout"};
            var addresses=lookup.Result.Where(a=>a.AddressFamily==AddressFamily.InterNetwork).ToArray();
            if(addresses.Length==0)return new Response{error="No IPv4 address"};
            if(!addresses.All(Public))return new Response{error="Non-public"};
            // Pin the actual connection to the validated address. Recheck every redirect separately.
            var target=uri.Scheme+"://"+host+uri.PathAndQuery;
            if(target.IndexOfAny(new[]{'"','\\','\r','\n'})>=0)return new Response{error="Skipped"};
            var args="-q --noproxy \"*\" --proto =http,https --silent --show-error --globoff --output NUL --write-out \"%{http_code}\\n%{redirect_url}\" "+
                "--user-agent SuperSearchBuilder-LinkCheck/2.2 --max-time "+seconds+" --resolve "+host+":"+uri.Port+":"+addresses[0]+
                (get?" --range 0-1023 --max-filesize 65536":" --head")+" --url \""+target+"\"";
            var info=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"curl.exe"),args){
                UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true
            };
            using(var process=Process.Start(info)){
                var output=process.StandardOutput.ReadToEndAsync();
                var errors=process.StandardError.ReadToEndAsync();
                while(!process.WaitForExit(100)){
                    if(stop.IsCancellationRequested){process.Kill();throw new OperationCanceledException();}
                }
                var lines=output.Result.Split('\n');int code;
                Int32.TryParse(lines[0].Trim(),out code);
                int exit=process.ExitCode;
#if SAMPLE
                Console.WriteLine("Public sample "+host+" exit "+exit+" response "+code+" "+errors.Result.Trim());
#else
                errors.Wait();
#endif
                if(exit==2||exit==3)return new Response{error="Check unavailable"};
                if(exit==28)return new Response{error="Timeout"};
                if(exit==60||exit==35||exit==51||exit==77)return new Response{error="TLS error"};
                if(code==0||(exit!=0&&exit!=63))return new Response{error="Connection failed"};
                return new Response{code=code,next=lines.Length>1?lines[1].Trim():""};
            }
        }finally{stop.Token.WaitHandle.WaitOne(250);gate.Release();}
    }
    Result Probe(string url,int seconds){
        var r=new Result{url=url,final=url,status="Review"};
        var watch=Stopwatch.StartNew();var route=new List<string>();
        try{
            bool permanent=true;
            for(int i=0;i<=6;i++){
                stop.Token.ThrowIfCancellationRequested();
                Uri uri;
                var skip=Policy(r.final,out uri);
                if(skip!=""){r.status=skip;break;}
                if(route.Contains(r.final)){r.status="Redirect loop";break;}
                route.Add(r.final);
                var response=Request(uri,false,seconds);
                if(response.code==405||response.code==501||response.code==403||response.code==404)
                    response=Request(uri,true,seconds);
                r.code=response.code;
                if(response.error!=""){r.status=response.error;break;}
                if(new[]{301,302,303,307,308}.Contains(r.code)&&response.next!=""){
                    permanent&=r.code==301||r.code==308;
                    Uri next;
                    if(Policy(response.next,out next)!=""){r.status="Redirect blocked";break;}
                    if(uri.Scheme=="https"&&next.Scheme=="http"){r.status="Insecure redirect";break;}
                    r.final=next.AbsoluteUri;
                    if(uri.Fragment!=""&&!response.next.Contains("#"))r.final+=uri.Fragment;
                    r.status="Too many redirects";continue;
                }
                r.status=Category(r.code);
                if(r.status=="Working"&&route.Count>1)r.status=permanent?"Moved":"Temporary redirect";
                if(r.status=="Working"&&watch.ElapsedMilliseconds>5000)r.status="Slow";
                break;
            }
        }catch(AggregateException ex){
            var socket=ex.GetBaseException() as SocketException;
            r.status=socket!=null&&socket.SocketErrorCode==SocketError.HostNotFound?"Unresolved":"DNS error";
        }catch(OperationCanceledException){r.status="Stopped";}
        catch(System.ComponentModel.Win32Exception){r.status="Check unavailable";}
        catch(Exception e){
#if SAMPLE
            Console.Error.WriteLine(e);
#endif
            r.status=e is IOException?"I/O error":"Connection failed";
        }
        r.ms=(int)watch.ElapsedMilliseconds;r.route=route.ToArray();r.checkedAt=DateTime.UtcNow.ToString("o");return r;
    }
    public static void Test(){
        Uri u;
        foreach(var s in new[]{"http://127.0.0.1/","http://example.local/","http://[::1]/","https://user:pass@host.com/","https://site.com/?token=x","file:///C:/test","https://site.com/logout","http://example.com:8000/"})
            if(Policy(s,out u)=="")throw new Exception("Missed unsafe URL");
        foreach(var ip in new[]{"10.0.0.1","192.168.1.2","172.16.1.2","169.254.169.254","100.64.1.2","::1"})
            if(Public(IPAddress.Parse(ip)))throw new Exception("Missed non-public address");
        if(Policy("https://example.com/a",out u)!=""||Category(404)!="Missing"||Category(403)!="Restricted"||Category(503)!="Server error")throw new Exception("Classification");
    }
}