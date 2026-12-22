using System;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Collections.Generic;
using System.Windows.Forms;
using Map=System.Collections.Generic.Dictionary<string,object>;

partial class StartPage {
    static string Home, Preferences;
    static void Library(string folder){
        var old=Root;
        var prior=Home;
        try{
            Home=Path.GetFullPath(folder);
            Root=Path.Combine(Home,".supersearch");
            foreach(var f in new[]{"Projects","Backups","History","Deleted","Library","My Library/Templates","My Library/Links","My Library/Sections","My Library/Themes","Start Pages","Deployment"})
                Directory.CreateDirectory(PathOf(f));
            if(Root!=Home)File.SetAttributes(Root,File.GetAttributes(Root)|FileAttributes.Hidden);
            if(!File.Exists(PathOf("Library/catalog.json")))File.WriteAllBytes(PathOf("Library/catalog.json"),Site["library.json"]);
        }catch{Root=old;Home=prior;throw;}
    }
    static string HtmlPath(string name){
        if(string.IsNullOrWhiteSpace(name)||name.IndexOfAny(Path.GetInvalidFileNameChars())>=0||
           name!=name.Trim()||!(name.EndsWith(".html",StringComparison.OrdinalIgnoreCase)||name.EndsWith(".htm",StringComparison.OrdinalIgnoreCase))||
           System.Text.RegularExpressions.Regex.IsMatch(name,@"^(con|prn|aux|nul|com[1-9]|lpt[1-9])\.",System.Text.RegularExpressions.RegexOptions.IgnoreCase))
            throw new Exception("Use a filename like Home.html, without a folder.");
        return Path.Combine(Home,name);
    }
    static byte[] PageBytes(Map m){
        string html=Get(m,"html");
        if(!html.StartsWith("<!DOCTYPE html>",StringComparison.OrdinalIgnoreCase)||!html.Contains("ss-menu-config"))
            throw new Exception("Expected a generated Super Search page.");
        return Utf8.GetBytes(html);
    }
    static void Archive(string id,Map current){
        if(current.Count==0)return;
        string dir=PathOf("History/"+Id(id));
        Directory.CreateDirectory(dir);
        var file=Path.Combine(dir,Id(Get(current,"version"))+".json");
        if(!File.Exists(file))Save(file,current);
    }
    static object StorePage(Map m,string record){
        var previous=Read(record);
        var current=previous==null?new Map():Json.Deserialize<Map>(Utf8.GetString(previous));
        var id=Id(Get(m,"id"));
        if(Get(current,"version")!=Get(m,"version"))throw new Exception("This page changed elsewhere. Reopen it before saving.");
        var data=(Map)m["data"];
        var file=Get(data,"filename");
        string path=HtmlPath(file),prior=Get(current,"file"),oldPath=prior==""?null:HtmlPath(prior);
        bool same=String.Equals(path,oldPath,StringComparison.OrdinalIgnoreCase);
        var existing=Read(path);
        if(!same&&existing!=null)throw new Exception("That filename already exists. Choose another name in Page settings.");
        if(same&&Hash(existing)!=Get(current,"hash")&&!Ask("This HTML file has changed outside the editor. Back it up and replace it?\n"+path))
            throw new Exception("Save cancelled.");
        var html=PageBytes(m);
        var version=NewId();
        var meta=new {id,version,updated=DateTime.Now.ToString("s"),data,file,hash=Hash(html),auto=m.ContainsKey("auto")&&true.Equals(m["auto"])};
        Archive(id,current);
        Write(path,html,Hash(existing));
        try{Write(record,Utf8.GetBytes(Json.Serialize(meta)),Hash(previous));}
        catch{
            if(Hash(Read(path))==Hash(html)){
                if(existing!=null)Write(path,existing,Hash(html));
                else File.Move(path,PathOf("Backups/"+NewId()+".html"));
            }
            throw;
        }
        if(!same&&oldPath!=null&&Hash(Read(oldPath))==Get(current,"hash"))
            File.Move(oldPath,PathOf("Backups/"+NewId()+".html"));
        return version;
    }
    static object PageAction(Map m,string op,string id,string record){
        var item=Load(record);
        if(op=="history"){
            var dir=PathOf("History/"+id);
            return Directory.Exists(dir)?Directory.GetFiles(dir,"*.json").Select(p=>new {version=Path.GetFileNameWithoutExtension(p),updated=Get(Load(p),"updated")}).OrderByDescending(x=>x.updated).ToArray():new object[0];
        }
        if(op=="revision")return Load(PathOf("History/"+id+"/"+Id(Get(m,"revision"))+".json"));
        if(op=="log"){
            var path=PathOf("Deployment/"+id+".log");
            return File.Exists(path)?File.ReadLines(path).Reverse().Take(50).Select(s=>Json.Deserialize<Map>(s)).ToArray():new Map[0];
        }
        if(Get(item,"version")!=Get(m,"version")||item.Count==0)throw new Exception("Reopen this page first.");
        var name=Get(item,"file");
        string file=name==""?null:HtmlPath(name);
        if(op=="trash"){
            if(file!=null&&File.Exists(file)&&Hash(Read(file))!=Get(item,"hash"))throw new Exception("HTML was edited externally. Keep a copy and resolve the changes first.");
            if(!Testing&&!Ask("Move this page to Deleted? Published copies will stay in place.\n"+name))return false;
            var dir=PathOf("Deleted/"+id+"-"+NewId());
            Directory.CreateDirectory(dir);
            if(file!=null&&File.Exists(file))File.Move(file,Path.Combine(dir,name));
            File.Move(record,Path.Combine(dir,id+".json"));
            return true;
        }
        if(file==null||Hash(Read(file))!=Get(item,"hash"))throw new Exception("Save the page first, or use Preview to see the saved configuration.");
        if(!Testing)Process.Start(file);
        return true;
    }
    static object LibraryAction(Map m,string op){
        if(op=="choose"){
            string next=PickFolder("Choose a trusted folder for your Super Search pages",Home);
            if(next=="")return false;
            Library(next);
            var prefs=Load(Preferences);prefs["folder"]=Home;Save(Preferences,prefs);
            return true;
        }
        if(op=="preview"){
            string dir=Path.Combine(Path.GetTempPath(),"SuperSearchBuilder-"+NewId());
            Directory.CreateDirectory(dir);
            string file=Path.Combine(dir,"Preview.html");
            File.WriteAllBytes(file,PageBytes(m));
            if(!Testing)Process.Start(file);
            lock(Previews)Previews.Add(file);
            return true;
        }
        if(op=="preferences"){
            var prefs=Load(Preferences);
            if(m.ContainsKey("view")){
                prefs["view"]=m["view"];prefs["width"]=m["width"];prefs["folder"]=Home;Save(Preferences,prefs);
            }
            if(m.ContainsKey("search")){prefs["search"]=m["search"];Save(Preferences,prefs);}
            prefs["folder"]=Home;return prefs;
        }
        if(op=="loose"){
            var pages=Directory.GetFiles(PathOf("Projects"),"*.json").Select(p=>Get(Load(p),"file")).ToArray();
            return Directory.GetFiles(Home,"*.htm*").Select(Path.GetFileName).Where(f=>
              !pages.Contains(f,StringComparer.OrdinalIgnoreCase)&&
              (f.EndsWith(".html",StringComparison.OrdinalIgnoreCase)||f.EndsWith(".htm",StringComparison.OrdinalIgnoreCase))).ToArray();
        }
        if(op=="readHtml")return Utf8.GetString(Read(HtmlPath(Get(m,"file"))));
        if(op=="deleted"){if(!Testing)Process.Start("explorer.exe","\""+PathOf("Deleted")+"\"");return true;}
        return null;
    }
    static readonly List<string> Previews=new List<string>();
    static void Cleanup(){
        lock(Previews)foreach(var f in Previews)try{File.Delete(f);Directory.Delete(Path.GetDirectoryName(f));}catch(IOException){}catch(UnauthorizedAccessException){}
    }
}