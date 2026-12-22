using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Security.Cryptography;
using Map=System.Collections.Generic.Dictionary<string,object>;

// Read-only access to browser bookmark files for the import wizard. The editor only
// sees the sources found here and asks for one by its key, never by path. Files are
// opened for reading with sharing, so a running browser is not disturbed.
partial class StartPage {
    sealed class BookmarkSource { public string key, browser, profile, kind, path; public DateTime modified; }

    static object BookmarkAction(Map m,string op){
        if(op=="bookmarksScan")return BookmarkSources().Select(s=>new Map{
            {"key",s.key},{"browser",s.browser},{"profile",s.profile},{"kind",s.kind},{"modified",s.modified.ToString("d MMM yyyy")}}).ToArray();
        if(op=="bookmarksRead"){
            var source=BookmarkSources().FirstOrDefault(s=>s.key==Get(m,"key"));
            if(source==null)throw new Exception("Those bookmarks are no longer there. Go back and look again.");
            return Convert.ToBase64String(ReadShared(source.path));
        }
        throw new Exception("Unknown action");
    }

    static byte[] ReadShared(string path){
        using(var s=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete)){
            if(s.Length>16000000)throw new Exception("Bookmarks file exceeds 16 MB.");
            var data=new byte[s.Length];int read=0,n;
            while(read<data.Length&&(n=s.Read(data,read,data.Length-read))>0)read+=n;
            if(read!=data.Length)throw new Exception("The bookmarks file changed while it was read. Try again.");
            return data;
        }
    }

    static List<BookmarkSource> BookmarkSources(){
        var list=new List<BookmarkSource>();
        string local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string roaming=Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        var chromium=new[]{
            new[]{"Chrome",Path.Combine(local,@"Google\Chrome\User Data")},
            new[]{"Edge",Path.Combine(local,@"Microsoft\Edge\User Data")},
            new[]{"Brave",Path.Combine(local,@"BraveSoftware\Brave-Browser\User Data")},
            new[]{"Vivaldi",Path.Combine(local,@"Vivaldi\User Data")},
            new[]{"Chromium",Path.Combine(local,@"Chromium\User Data")},
            new[]{"Opera",Path.Combine(roaming,@"Opera Software\Opera Stable")},
            new[]{"Opera GX",Path.Combine(roaming,@"Opera Software\Opera GX Stable")}
        };
        foreach(var b in chromium){
            try{AddChromium(list,b[0],b[1]);}catch(Exception){}
        }
        try{AddFirefox(list,Path.Combine(roaming,@"Mozilla\Firefox"));}catch(Exception){}
        return list;
    }

    static void AddSource(List<BookmarkSource> list,string browser,string profile,string kind,string path){
        string key;
        using(var sha=SHA256.Create())
            key=BitConverter.ToString(sha.ComputeHash(Utf8.GetBytes(kind+"|"+path.ToLowerInvariant()))).Replace("-","").Substring(0,16);
        list.Add(new BookmarkSource{key=key,browser=browser,profile=profile,kind=kind,path=path,modified=File.GetLastWriteTime(path)});
    }

    // Chromium browsers keep "Bookmarks" in each profile folder (Opera may keep it in the
    // top folder). "Local State" holds the names people gave their profiles.
    static void AddChromium(List<BookmarkSource> list,string browser,string root){
        if(!Directory.Exists(root))return;
        var names=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        try{
            var state=Json.Deserialize<Map>(Utf8.GetString(ReadShared(Path.Combine(root,"Local State"))));
            var profiles=state.ContainsKey("profile")?state["profile"] as Map:null;
            var cache=profiles!=null&&profiles.ContainsKey("info_cache")?profiles["info_cache"] as Map:null;
            if(cache!=null)foreach(var entry in cache){
                var info=entry.Value as Map;
                if(info!=null&&Get(info,"name")!="")names[entry.Key]=Get(info,"name");
            }
        }catch(Exception){}
        var dirs=new List<string>{root};
        dirs.AddRange(Directory.GetDirectories(root).Where(d=>{
            var n=Path.GetFileName(d);
            return n=="Default"||n.StartsWith("Profile ",StringComparison.OrdinalIgnoreCase)||names.ContainsKey(n);
        }).OrderBy(d=>d,StringComparer.OrdinalIgnoreCase));
        foreach(var dir in dirs){
            var file=Path.Combine(dir,"Bookmarks");
            if(!File.Exists(file))continue;
            string folder=dir==root?"Default":Path.GetFileName(dir);
            string name;
            AddSource(list,browser,names.TryGetValue(folder,out name)?name:folder,"chromium",file);
        }
    }

    // Firefox's live bookmarks are in a database it locks while running, so read the newest
    // automatic backup in each profile's bookmarkbackups folder instead.
    static void AddFirefox(List<BookmarkSource> list,string root){
        string profiles=Path.Combine(root,"Profiles");
        if(!Directory.Exists(profiles))return;
        var names=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        try{
            string name="";
            foreach(var raw in File.ReadAllLines(Path.Combine(root,"profiles.ini"))){
                var line=raw.Trim();
                if(line.StartsWith("["))name="";
                else if(line.StartsWith("Name="))name=line.Substring(5);
                else if(line.StartsWith("Path=")&&name!="")names[Path.GetFileName(line.Substring(5).Replace('/','\\'))]=name;
            }
        }catch(Exception){}
        foreach(var dir in Directory.GetDirectories(profiles).OrderBy(d=>d,StringComparer.OrdinalIgnoreCase)){
            var backups=Path.Combine(dir,"bookmarkbackups");
            if(!Directory.Exists(backups))continue;
            var newest=Directory.GetFiles(backups).Where(f=>f.EndsWith(".jsonlz4",StringComparison.OrdinalIgnoreCase)||f.EndsWith(".json",StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(File.GetLastWriteTimeUtc).FirstOrDefault();
            if(newest==null)continue;
            string folder=Path.GetFileName(dir),label;
            if(!names.TryGetValue(folder,out label))label=folder.IndexOf('.')>=0?folder.Substring(folder.IndexOf('.')+1):folder;
            AddSource(list,"Firefox",label,"firefox",newest);
        }
    }
}
