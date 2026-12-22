using System;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Map=System.Collections.Generic.Dictionary<string,object>;

partial class StartPage {
    static string SelectedFolder="";
    static string FullDir(string dir){return Path.GetFullPath(dir).TrimEnd('\\','/');}
    static bool Same(string a,string b){return String.Equals(a,b,StringComparison.OrdinalIgnoreCase);}
    static bool IsLibraryFile(string path){
        string dir=FullDir(Path.GetDirectoryName(path));
        return Same(dir,FullDir(Home))||dir.StartsWith(FullDir(Path.Combine(Home,".builder"))+"\\",StringComparison.OrdinalIgnoreCase)
           ||Same(dir,FullDir(Path.Combine(Home,".builder")));
    }
    static string LocalTarget(string directory,string filename){
        HtmlPath(filename); // validate the exact basename, including Windows reserved names
        if(!Directory.Exists(directory))throw new Exception("The selected folder is unavailable.");
        string result=Path.GetFullPath(Path.Combine(directory,filename));
        if(IsLibraryFile(result))throw new Exception("Choose a publish folder outside the library root. Save already updates your local HTML.");
        if(File.Exists(result)&&(File.GetAttributes(result)&FileAttributes.ReparsePoint)!=0&&
           (File.GetAttributes(result)&FileAttributes.Offline)!=0)throw new Exception("Make this file available offline before replacing it.");
        return result;
    }
    static object SetLocation(Map m,Map targets,string state){
        string kind=Get(m,"kind"),key=Get(m,"key");
        var previous=key==""?new Map():(Map)targets[Id(key)];
        if(key=="")key=NewId();
        var dest=new Map{{"kind",kind}};
        if(kind=="github"){
            dest["repo"]=Get(m,"repo");dest["path"]=Get(m,"path");dest["branch"]=Get(m,"branch");Api(dest);
        }else{
            if(!new[]{"copy","commit","push"}.Contains(kind))throw new Exception("Unknown publish method.");
            string dir=Get(m,"directory");
            if(String.IsNullOrWhiteSpace(dir)||!(Same(dir,SelectedFolder)||
                (Get(previous,"kind")==kind&&Same(dir,Path.GetDirectoryName(Get(previous,"path"))))))
                throw new Exception("Choose the folder with Browse first.");
            string path=LocalTarget(dir,Get(m,"filename"));
            dest["path"]=path;
            if(kind!="copy"){
                if(!Ask("Use this trusted Git checkout?\n"+path))return false;
                var branch=Git(dir,"branch","--show-current");
                if(branch=="")throw new Exception("Select a named branch.");
                dest["branch"]=branch;
            }
        }
        if(Label(previous)==Label(dest)&&Get(previous,"branch")==Get(dest,"branch"))return true;
        foreach(var entry in targets){
            if(entry.Key==key)continue;
            var d=(Map)entry.Value;
            if(kind=="github"?Label(d)==Label(dest):Get(d,"kind")!="github"&&Same(Get(d,"path"),Get(dest,"path")))
                throw new Exception("This page already has that location.");
        }
        if(previous.ContainsKey("disabled"))dest["disabled"]=previous["disabled"];
        targets[key]=dest;Save(state,targets);SelectedFolder="";
        return true;
    }
    // A trusted association belongs to one user, page, destination and exact version of the target.
    static string ApprovalFile(Map d){
        string folder=Path.Combine(Path.GetDirectoryName(Preferences),"Confirmed");
        Directory.CreateDirectory(folder);
        return Path.Combine(folder,Hash(Utf8.GetBytes(Home+"\n"+Get(d,"path")+"\n"+Get(d,"association")))+".txt");
    }
    static bool NeedsReview(Map d,string prior,bool rollback){
        if(rollback||Get(d,"kind")!="copy"||Get(d,"hash")!=prior||prior=="absent"||Get(d,"association")=="")return true;
        var p=ApprovalFile(d);
        return !File.Exists(p)||File.ReadAllText(p)!=prior;
    }
    static void CheckPublish(){
        var folder=Path.Combine(Home,"PublishingTest");
        Directory.CreateDirectory(folder);
        string path=Path.Combine(folder,"index.html"),other=Path.Combine(folder,"index (1).html");
        File.WriteAllText(path,"original");File.WriteAllText(other,"leave alone");
        var target=new Map{{"kind","copy"},{"path",LocalTarget(folder,"index.html")},{"association",NewId()}};
        if(!NeedsReview(target,Hash(Read(path)),false))throw new Exception("First publication should prompt.");
        Deploy(target,Utf8.GetBytes("one"),false);
        if(NeedsReview(target,Hash(Read(path)),false))throw new Exception("Expected remembered publication.");
        Deploy(target,Utf8.GetBytes("two"),false);
        if(File.ReadAllText(path)!="two"||File.ReadAllText(other)!="leave alone"||Directory.GetFiles(folder).Length!=2)throw new Exception("Numbered copy touched.");
        File.WriteAllText(path,"other editor");
        if(!NeedsReview(target,Hash(Read(path)),false))throw new Exception("Missed external edit.");
        Deploy(target,Utf8.GetBytes("three"),false);
        Deploy(target,Read(PathOf("Backups/"+Get(target,"backup")+".bak")),true);
        if(File.ReadAllText(path)!="other editor")throw new Exception("External contents not recoverable.");
        File.Delete(other);
        Deploy(target,Utf8.GetBytes("four"),false);
        if(File.Exists(other)||File.ReadAllText(path)!="four")throw new Exception("Created a numbered file.");
        Console.WriteLine("Exact destination, repeat, conflict and rollback tests passed");
    }
}