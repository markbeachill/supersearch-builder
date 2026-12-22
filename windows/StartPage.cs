using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Net;
using System.Diagnostics;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Security.Cryptography;
using System.Windows.Forms;
using System.Reflection;
using System.Threading;
using Map = System.Collections.Generic.Dictionary<string,object>;

partial class StartPage {
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength=8000000 };
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
    static readonly Dictionary<string,byte[]> Site = new Dictionary<string,byte[]>();
    static string Root;
    static bool Testing;
    static string PathOf(string relative){return Path.Combine(Root,relative);}
    static string Get(Map m,string k){return m.ContainsKey(k)?Convert.ToString(m[k]):"";}
    static string Id(string s){return Guid.ParseExact(s,"N").ToString("N");}
    static string NewId(){return Guid.NewGuid().ToString("N");}
    static string Hash(byte[] data){
        if(data==null)return "absent";
        using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(data)).Replace("-","");
    }
    static byte[] Read(string p){
        try{if(new FileInfo(p).Length>8000000)throw new Exception("File exceeds 8 MB.");return File.ReadAllBytes(p);}
        catch(FileNotFoundException){return null;}
    }
    static void Write(string p,byte[] data,string expected){
        string tmp=Path.Combine(Path.GetDirectoryName(p),Path.GetRandomFileName());
        try{
            using(var s=new FileStream(tmp,FileMode.CreateNew,FileAccess.Write)){s.Write(data,0,data.Length);s.Flush(true);}
            var old=Read(p);
            if(Hash(old)!=expected)throw new Exception("File changed. Review it and try again.");
            if(old==null)File.Move(tmp,p);
            else {
                File.WriteAllBytes(PathOf("Backups/"+Hash(old)+".bak"),old);
                File.Replace(tmp,p,null);
            }
        }finally{if(File.Exists(tmp))File.Delete(tmp);}
    }
    static void Save(string p,object data){
        Write(p,Utf8.GetBytes(Json.Serialize(data)),Hash(Read(p)));
    }
    static Map Load(string p){
        var bytes=Read(p);
        return bytes==null?new Map():Json.Deserialize<Map>(Utf8.GetString(bytes));
    }
    static string Run(string command,string[] args,string input=null,string cwd=null){
        var exe=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            command=="git" ? @"Git\cmd\git.exe" : @"GitHub CLI\gh.exe");
        if(!File.Exists(exe))throw new Exception("Install "+command+" in Program Files first.");
        var info=new ProcessStartInfo(exe,string.Join(" ",args.Select(a=>{
            if(a.Contains("\"")||a.EndsWith("\\")||a.Any(char.IsControl))throw new Exception("Invalid argument");
            return "\""+a+"\"";
        }))){
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,
            RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Utf8,
            WorkingDirectory=cwd??Root
        };
        info.EnvironmentVariables["GIT_TERMINAL_PROMPT"]="0";
        info.EnvironmentVariables["GH_PROMPT_DISABLED"]="1";
        using(var p=Process.Start(info)){
            var output=p.StandardOutput.ReadToEndAsync();
            var error=p.StandardError.ReadToEndAsync();
            if(input!=null){var b=Utf8.GetBytes(input);p.StandardInput.BaseStream.Write(b,0,b.Length);}
            p.StandardInput.Close();
            if(!p.WaitForExit(90000)){p.Kill();throw new Exception("Timed out. Verify the destination before retrying.");}
            if(p.ExitCode!=0)throw new Exception(command+": "+error.Result.Trim());
            return output.Result.Trim();
        }
    }
    static string Git(string dir,params string[] args){
        return Run("git",new[]{"--literal-pathspecs"}.Concat(args).ToArray(),null,dir);
    }
    static string Api(Map d){
        string repo=Get(d,"repo"), path=Get(d,"path"), branch=Get(d,"branch");
        if(!System.Text.RegularExpressions.Regex.IsMatch(repo,@"^[\w.-]+/[\w.-]+$")||
           !System.Text.RegularExpressions.Regex.IsMatch(branch,@"^[\w][\w./-]*$")||
           !System.Text.RegularExpressions.Regex.IsMatch(path,@"^[\w ./-]+\.html?$",System.Text.RegularExpressions.RegexOptions.IgnoreCase)||
           path.Split('/').Any(s=>s==""||s=="."||s=="..")||repo.Split('/').Any(s=>s=="."||s==".."))
             throw new Exception("Expected owner/repository, branch and a relative HTML path.");
        return "repos/"+repo+"/contents/"+string.Join("/",path.Split('/').Select(Uri.EscapeDataString));
    }
    static string Gh(string endpoint,string body=null){
        return Run("gh",new[]{"api","--hostname","github.com",endpoint}.Concat(
            body==null?new string[0]:new[]{"--method","PUT","--input","-"}).ToArray(),body);
    }
    static byte[] Remote(Map d,out string sha){
        sha="";
        string raw;
        try{raw=Gh(Api(d)+"?ref="+Uri.EscapeDataString(Get(d,"branch")));}
        catch(Exception e){if(e.Message.Contains("HTTP 404"))return null;throw;}
        var obj=Json.Deserialize<Map>(raw);
        if(Get(obj,"encoding")!="base64"||Get(obj,"type")!="file")throw new Exception("Expected a regular GitHub file below 1 MB.");
        sha=Get(obj,"sha");
        return Convert.FromBase64String(Get(obj,"content"));
    }
    static string Label(Map d){
        return Get(d,"kind")=="github"?Get(d,"repo")+" @ "+Get(d,"branch")+" / "+Get(d,"path"):Get(d,"path")+" ("+Get(d,"kind")+")";
    }
    static string Deploy(Map d,byte[] data,bool rollback){
        string kind=Get(d,"kind"), path=Get(d,"path"), sha="", dir=Path.GetDirectoryName(path), file=Path.GetFileName(path);
        bool remote=kind=="github", git=kind=="commit"||kind=="push";
        if(!new[]{".html",".htm"}.Contains(Path.GetExtension(path).ToLowerInvariant()))throw new Exception("Choose an HTML destination.");
        if(remote && data.Length>1000000)throw new Exception("Direct publication supports up to 1 MB.");
        if(!remote&&!Path.IsPathRooted(path))throw new Exception("Choose a full path.");
        if(git){
            if(Git(dir,"branch","--show-current")!=Get(d,"branch"))throw new Exception("Checkout the saved branch first.");
            if(Git(dir,"status","--porcelain","--",file)!="")throw new Exception("Target has uncommitted edits. Review them in Git first.");
            if(kind=="push"){
                Git(dir,"fetch","origin",Get(d,"branch"));
                if(Git(dir,"rev-parse","HEAD")!=Git(dir,"rev-parse","FETCH_HEAD"))
                    throw new Exception("Local and origin branches differ. Sync them before deploying.");
            }
        }
        var old=remote?Remote(d,out sha):Read(path);
        string prior=Hash(old), next=Hash(data);
        if(prior==next){d["hash"]=next;return "Already identical";}
        if(NeedsReview(d,prior,rollback)){
            var warning=old==null?"Create this page?":Get(d,"hash")!=""&&prior!=Get(d,"hash")
                ?"The file changed outside this app. Back up and replace it?":"Back up and replace this file?";
            if(rollback)warning="Restore the previous version? The current file will be backed up.";
            if(!Ask(warning+"\n\n"+Label(d)+
                (kind=="copy"?"\n\nFuture publications to this location will replace it without asking unless the file changes externally.":"")+
                (git?"\nBranch: "+Get(d,"branch"):"")+
                (remote||kind=="push"?"\nThis may publish your personal links publicly.":"")))throw new Exception("Cancelled");
        }
        if(old!=null)File.WriteAllBytes(PathOf("Backups/"+prior+".bak"),old);
        if(remote){
            var body=new Map{{"message","Update Super Search page "+path},{"branch",Get(d,"branch")},{"content",Convert.ToBase64String(data)}};
            if(sha!="")body.Add("sha",sha);
            Gh(Api(d),Json.Serialize(body));
        }else{
            Write(path,data,prior);
            if(git){
                Git(dir,"add","--",file);
                Git(dir,"commit","--only","-m","Update Super Search page "+file,"--",file);
                if(kind=="push")Git(dir,"push","origin","HEAD:refs/heads/"+Get(d,"branch"));
            }
        }
        if(kind=="copy"&&Get(d,"association")!="")File.WriteAllText(ApprovalFile(d),next);
        d["hash"]=next;
        if(old!=null)d["backup"]=prior;
        d["time"]=DateTime.Now.ToString("g");
        return rollback?"Restored":"Published";
    }
    static object Handle(Map m){
        string op=Get(m,"op"), id=Get(m,"id");
        if(m.ContainsKey("folder")&&Get(m,"folder")!=Home)throw new Exception("Library changed. Reopen the application.");
        if(op.StartsWith("links"))return LinkAction(m,op);
        if(op.StartsWith("bookmarks"))return BookmarkAction(m,op);
        if(op=="choose"&&scan!=null&&!scan.done)throw new Exception("Stop the link check before switching libraries.");
        if(new[]{"choose","preferences","loose","readHtml","preview","deleted"}.Contains(op))return LibraryAction(m,op);
        if(op=="export")return Export(m);
        if(op=="pickFolder"){
            string start=Get(m,"start");
            var picked=PickFolder("Choose a folder for the published HTML page",Directory.Exists(start)?start:Home);
            if(picked!="")SelectedFolder=picked;
            return picked;
        }
        string library=PathOf("Library/catalog.json");
        if(op=="library")return Load(library);
        if(op=="update"){
            using(var web=new WebClient()){
                web.Encoding=Utf8;
                var body=web.DownloadString("https://markbeachill.github.io/supersearch-builder/library.json");
                var data=Json.Deserialize<Map>(body);
                if(Get(data,"format")!="supersearch-library-v1"||!(data["items"] is System.Collections.ArrayList))throw new Exception("Unsupported library.");
                return data;
            }
        }
        if(op=="release"){
            // Latest published app release. Drafts and pre-releases are excluded by this endpoint.
            using(var web=new WebClient()){
                web.Encoding=Utf8;
                web.Headers[HttpRequestHeader.UserAgent]="SuperSearchBuilder/"+Version;
                web.Headers[HttpRequestHeader.Accept]="application/vnd.github+json";
                var data=Json.Deserialize<Map>(web.DownloadString("https://api.github.com/repos/"+Repository+"/releases/latest"));
                string tag=Get(data,"tag_name");
                if(!System.Text.RegularExpressions.Regex.IsMatch(tag,@"^v\d+\.\d+\.\d+$"))throw new Exception("Unexpected release "+tag);
                // A release without its installer yet is still being published: report the running version as current.
                var assets=data.ContainsKey("assets")?data["assets"] as System.Collections.ArrayList:null;
                bool ready=assets!=null&&assets.Cast<object>().Any(a=>a is Map&&Get((Map)a,"name")=="SuperSearchBuilder-Setup-"+tag.Substring(1)+".exe"&&Get((Map)a,"state")=="uploaded");
                if(!ready)return new Map{{"version",Version},{"latest",Version}};
                return new Map{{"version",Version},{"latest",tag.Substring(1)}};
            }
        }
        if(op=="version")return Version;
        if(op=="install"){Save(library,m["data"]);return true;}
        if(op=="list")return Directory.GetFiles(PathOf("Projects"),"*.json").Select(p=>Load(p)).ToArray();
        if(op=="personal")return Directory.GetFiles(PathOf("My Library"),"*.json",SearchOption.AllDirectories).Select(p=>Load(p)).ToArray();
        if(op=="keep"){
            string type=Get(m,"type");
            if(!new[]{"Templates","Sections","Links","Themes"}.Contains(type))throw new Exception("Unknown type");
            Save(PathOf("My Library/"+type+"/"+NewId()+".json"),m["data"]);return true;
        }
        if(op=="folders"){Process.Start("explorer.exe","\""+Home+"\"");return true;}
        string project=PathOf("Projects/"+Id(id)+".json"), state=PathOf("Deployment/"+Id(id)+".json");
        if(op=="save")return StorePage(m,project);
        if(new[]{"open","trash","history","revision","log"}.Contains(op))return PageAction(m,op,id,project);
        var targets=Load(state);
        if(op=="targets")return targets;
        if(op=="add")return SetLocation(m,targets,state);
        string key=Id(Get(m,"key"));
        if(op=="toggle"){
            var target=(Map)targets[key];target["disabled"]=!true.Equals(target.ContainsKey("disabled")?target["disabled"]:false);
            Save(state,targets);return targets;
        }
        if(op=="remove"){targets.Remove(key);Save(state,targets);return targets;}
        if(op!="deploy"&&op!="rollback")throw new Exception("Unknown action");
        var d=(Map)targets[key];
        string result;
        try{
            if(Get(Load(project),"version")!=Get(m,"version"))throw new Exception("Page changed. Reopen before publishing.");
            if(op=="deploy"&&true.Equals(d.ContainsKey("disabled")?d["disabled"]:false))throw new Exception("Location is disabled.");
            d["association"]=id+"-"+key;
            var bytes=op=="deploy"?PageBytes(m):Read(PathOf("Backups/"+Get(d,"backup")+".bak"));
            if(bytes==null||!Utf8.GetString(bytes).Contains("ss-menu-config")&&op=="deploy")throw new Exception("Missing page");
            if(op=="rollback"&&Hash(bytes)!=Get(d,"backup"))throw new Exception("Backup changed");
            result=Deploy(d,bytes,op=="rollback");
            d["version"]=op=="deploy"?Get(m,"version"):"";
        }catch(Exception e){result="Incomplete: "+e.Message;}
        d["result"]=result;
        Save(state,targets);
        File.AppendAllText(PathOf("Deployment/"+id+".log"),Json.Serialize(new{date=DateTime.Now,target=Label(d),result})+Environment.NewLine);
        return result;
    }
    [STAThread] static void Main(string[] args){
        try{
            Application.EnableVisualStyles();
            ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
            Root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),"Super Search Builder");
            Testing=args.Contains("--test");
#if UI_TEST
            Testing=true;
#endif
            if(Testing)Root=Path.Combine(Path.GetTempPath(),Path.GetRandomFileName());
            var config=Testing?Root:Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Super Search Builder");
            Directory.CreateDirectory(config);
            Preferences=Path.Combine(config,"preferences.json");
            string selected=Get(Load(Preferences),"folder");
            if(Directory.Exists(selected))Root=selected;
            using(var zip=new ZipArchive(Assembly.GetExecutingAssembly().GetManifestResourceStream("site.zip"))){
                foreach(var entry in zip.Entries)using(var mem=new MemoryStream()){
                    using(var s=entry.Open())s.CopyTo(mem);
                    Site.Add(entry.FullName.Replace('\\','/'),mem.ToArray());
                }
            }
            Library(Root);
            if(args.Contains("--test"))Test();
            else RunDesktop(config);
        }catch(Exception e){if(Testing){Console.Error.WriteLine(e);Environment.ExitCode=1;return;}MessageBox.Show(e.Message,"Super Search Builder");}
    }
    static void Test(){
        if(!Site.ContainsKey("assets/workspace.js"))throw new Exception("Missing workspace");
        string p=PathOf("Start Pages/test.html");
        Write(p,Utf8.GetBytes("first"),"absent");
        var hash=Hash(Read(p));Write(p,Utf8.GetBytes("second"),hash);
        if(File.ReadAllText(PathOf("Backups/"+hash+".bak"))!="first")throw new Exception("Backup");
        try{Write(p,new byte[0],hash);throw new Exception("Conflict not detected");}catch(Exception e){if(!e.Message.StartsWith("File changed"))throw;}
        LinkProbe.Test();
        BookmarkSources();
        CheckPublish();
        string id=NewId();
        var model=new Map{{"id",id},{"op","save"},{"html","<!DOCTYPE html><!--ss-menu-config-->"},{"data",new Map{{"title","Sample"},{"filename","Sample.html"}}}};
        var first=(string)Handle(model);
        model["version"]=first;model["html"]+="test";
        model["version"]=Handle(model);
        if(!File.ReadAllText(HtmlPath("Sample.html")).EndsWith("test"))throw new Exception("HTML");
        model["op"]="preview";Handle(model);Cleanup();
        model["op"]="revision";model["revision"]=first;
        if(Get((Map)Handle(model),"version")!=first)throw new Exception("Revision");
        if(((Map[])Handle(new Map{{"op","list"}})).Length!=1)throw new Exception("Project");
        model["op"]="trash";Handle(model);if(File.Exists(HtmlPath("Sample.html")))throw new Exception("Trash");
        var target=new Map{{"kind","copy"},{"path",p}};
        var content=Utf8.GetBytes("test ss-menu-config");
        Deploy(target,content,false);
        Deploy(target,Read(PathOf("Backups/"+Get(target,"backup")+".bak")),true);
        if(File.ReadAllText(p)!="second")throw new Exception("Rollback");
        if(Environment.GetEnvironmentVariable("SPB_GIT_TEST")=="1"){
            string dir=PathOf("Start Pages");
            Git(dir,"init","-b","main");
            Git(dir,"config","user.name","Builder Test");
            Git(dir,"config","user.email","test@example.invalid");
            Git(dir,"add","test.html");Git(dir,"commit","-m","initial");
            File.WriteAllText(Path.Combine(dir,"other.txt"),"unrelated");Git(dir,"add","other.txt");
            target["kind"]="commit";target["branch"]="main";Deploy(target,content,false);
            if(Git(dir,"diff","--cached","--name-only")!="other.txt")throw new Exception("Index isolation");
            if(Environment.GetEnvironmentVariable("SPB_PUSH_TEST")=="1"){
            Git(Root,"init","--bare","origin.git");Git(dir,"remote","add","origin",PathOf("origin.git"));
            Git(dir,"push","origin","main");target["kind"]="push";
            Deploy(target,Utf8.GetBytes("next ss-menu-config"),false);
            if(Git(dir,"rev-parse","HEAD")!=Git(dir,"rev-parse","origin/main"))throw new Exception("Push");
            }
        }
        Console.WriteLine("PASS "+Root);
    }
}
