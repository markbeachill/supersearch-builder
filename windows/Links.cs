using System;
using System.Linq;
using System.IO;
using System.Collections;
using Map=System.Collections.Generic.Dictionary<string,object>;

partial class StartPage {
    static LinkProbe scan;
    static object LinkAction(Map m,string op){
        string path=PathOf("LinkManager.json");
        if(op=="linksLoad")return Load(path);
        if(op=="linksSave"){
            var bytes=Utf8.GetBytes(Json.Serialize(m["data"]));
            if(bytes.Length>7600000)throw new Exception("Link history is full. Export a report and clear the history.");
            // The history is a cache. Do not retain a backup of every poll.
            string tmp=PathOf(Path.GetRandomFileName());
            try{
                File.WriteAllBytes(tmp,bytes);
                if(File.Exists(path))File.Replace(tmp,path,null);else File.Move(tmp,path);
            }finally{if(File.Exists(tmp))File.Delete(tmp);}
            return true;
        }
        if(op=="linksStart"){
            if(scan!=null&&!scan.done)throw new Exception("A link check is already running.");
            if(!File.Exists(Path.Combine(Environment.SystemDirectory,"curl.exe")))throw new Exception("Windows curl.exe is unavailable.");
            var urls=((IEnumerable)m["urls"]).Cast<string>().Distinct(StringComparer.Ordinal).ToArray();
            int seconds=Math.Min(30,Math.Max(3,Convert.ToInt32(m["seconds"])));
            Action<LinkProbe.Result,System.Threading.CancellationToken> inspect=null;
            if(Get(m,"deep")=="True")inspect=(result,token)=>InspectPage(result,seconds,token);
            scan=new LinkProbe();scan.Start(urls,seconds,true.Equals(m["retry"]),inspect);
            return scan.total;
        }
        if(op=="linksStop"){if(scan!=null)scan.Cancel();return true;}
        if(op=="linksPoll"&&scan!=null){
            var rows=scan.Drain();
            return new {rows,done=scan.done&&scan.Empty};
        }
        throw new Exception("No active link check.");
    }
}
