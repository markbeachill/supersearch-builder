using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Diagnostics;
using System.Windows.Forms;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Map=System.Collections.Generic.Dictionary<string,object>;

partial class StartPage {
    // WebView2 intercepts this reserved hostname. No sockets or HTTP server.
    const string Origin="https://start-page.invalid/";
    const string Editor=Origin+"builder.html";
    // The app version shown in the title bar and About box, and compared with GitHub releases.
    const string Version="2.0.0";
    const string Repository="markbeachill/supersearch-builder";
    static Form Window;
    static WebView2 View;
    static bool Closing;
    static int Pending;
    static readonly SemaphoreSlim Serial=new SemaphoreSlim(1,1);

    static T Owned<T>(Func<T> show){
        if(Window.InvokeRequired)return (T)Window.Invoke(new Func<T>(()=>Owned(show)));
        try{return show();}
        finally{if(!Window.IsDisposed){Window.Activate();View.Focus();}}
    }
    static bool Ask(string message){
        if(Testing)return true;
        return Owned(()=>MessageBox.Show(Window,message,"Super Search Builder",
            MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)==DialogResult.Yes);
    }
    static string PickFolder(string caption,string start){
#if UI_TEST
        return Owned(()=>Path.Combine(Home,"PublishHere"));
#else
        return Owned(()=>{
            using(var dlg=new FolderBrowserDialog{Description=caption,SelectedPath=start,ShowNewFolderButton=true}){
                return dlg.ShowDialog(Window)==DialogResult.OK?dlg.SelectedPath:"";
            }
        });
#endif
    }
    static object Export(Map request){
        string name=Path.GetFileName(Get(request,"filename"));
        string ext=Path.GetExtension(name).ToLowerInvariant();
        if(!new[]{".html",".htm",".json",".md",".txt",".csv"}.Contains(ext))throw new Exception("Unsupported export format.");
        var filename=Owned(()=>{
            using(var dlg=new SaveFileDialog{Filter="Export (*"+ext+")|*"+ext,FileName=name,DefaultExt=ext.TrimStart('.'),OverwritePrompt=true,RestoreDirectory=true}){
                return dlg.ShowDialog(Window)==DialogResult.OK?dlg.FileName:"";
            }
        });
        if(filename=="")return false;
        if(!filename.EndsWith(ext,StringComparison.OrdinalIgnoreCase))throw new Exception("Keep the "+ext+" extension.");
        if(IsLibraryFile(filename))throw new Exception("Use Save for your library page. Export a separate copy outside this folder.");
        Write(filename,Utf8.GetBytes(Get(request,"content")),Hash(Read(filename)));
        return true;
    }
    static void LoadResource(object sender,CoreWebView2WebResourceRequestedEventArgs e){
        string uri=e.Request.Uri;
        byte[] bytes;
        var env=View.CoreWebView2.Environment;
        if(e.Request.Method!="GET"||!uri.StartsWith(Origin,StringComparison.Ordinal)||
            !Site.TryGetValue(uri.Substring(Origin.Length),out bytes)){
            e.Response=env.CreateWebResourceResponse(null,404,"Not Found","");return;
        }
        string mime=uri.EndsWith(".js")?"text/javascript":uri.EndsWith(".css")?"text/css":uri.EndsWith(".html")?"text/html":"application/json";
        e.Response=env.CreateWebResourceResponse(new MemoryStream(bytes,false),200,"OK",
            "Content-Type: "+mime+"; charset=utf-8\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n"+
            "Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action https://www.google.co.uk https://www.google.com https://www.bing.com https://duckduckgo.com");
    }
    static async void Dispatch(string json){
        await Serial.WaitAsync();
        try{
            var response=await Task.Run(()=>{
                string ticket="";
                try{
                    var m=Json.Deserialize<Map>(json);
                    ticket=Id(Get(m,"ticket"));
                    return Json.Serialize(new{ticket,value=Handle(m)});
                }catch(Exception ex){return Json.Serialize(new{ticket,error=ex.Message});}
            });
            if(!Closing&&View.CoreWebView2.Source==Editor)View.CoreWebView2.PostWebMessageAsJson(response);
        }catch(Exception ex){MessageBox.Show(Window,ex.Message,"Super Search Builder");}
        finally{Pending--;Serial.Release();}
    }
    static void External(string uri){
        Uri target;
        if(!Testing&&Uri.TryCreate(uri,UriKind.Absolute,out target)&&
            (target.Scheme=="https"||target.Scheme=="http")&&target.Host!="start-page.invalid")
            Process.Start(new ProcessStartInfo(target.AbsoluteUri){UseShellExecute=true});
    }
    static async void Initialise(string profile){
        try{
            var env=await CoreWebView2Environment.CreateAsync(null,profile);
            await View.EnsureCoreWebView2Async(env);
            var core=View.CoreWebView2;
            core.Settings.AreHostObjectsAllowed=false;
            core.Settings.AreDevToolsEnabled=false;
            core.Settings.AreDefaultContextMenusEnabled=false;
            core.Settings.AreBrowserAcceleratorKeysEnabled=false;
            core.Settings.IsStatusBarEnabled=false;
            core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            core.WebResourceRequested+=LoadResource;
            core.DownloadStarting+=(s,e)=>e.Cancel=true;
            core.PermissionRequested+=(s,e)=>e.State=CoreWebView2PermissionState.Deny;
            core.NewWindowRequested+=(s,e)=>{e.Handled=true;if(e.IsUserInitiated)External(e.Uri);};
            core.NavigationStarting+=(s,e)=>{
                if(e.Uri==Editor)return;
                e.Cancel=true;if(e.IsUserInitiated)External(e.Uri);
            };
            core.WebMessageReceived+=(s,e)=>{
                if(Closing||e.Source!=Editor||core.Source!=Editor)return;
                var json=e.WebMessageAsJson;
                // Leave WebView2's event callback before showing modal Windows UI.
                Pending++;
                Window.BeginInvoke(new Action(()=>Dispatch(json)));
            };
#if UI_TEST
            core.Settings.AreDefaultScriptDialogsEnabled=false;
            core.ScriptDialogOpening+=(s,e)=>{
                if(e.Kind==CoreWebView2ScriptDialogKind.Prompt)e.ResultText="Example.html";
                if(e.Kind==CoreWebView2ScriptDialogKind.Alert)Console.Error.WriteLine(e.Message);
                e.Accept();
            };
#endif
            core.Navigate(Editor);
#if UI_TEST
            await CheckWindow();
            Console.WriteLine("WebView2 page lifecycle passed");
            Closing=true;Window.Close();
#endif
        }catch(Exception ex){
            Environment.ExitCode=1;
            if(Testing)Console.Error.WriteLine(ex);
            else MessageBox.Show(Window,"Unable to open the editor. Check the Microsoft Edge WebView2 Runtime.\n\n"+ex.Message,"Super Search Builder");
            Closing=true;Window.Close();
        }
    }
    static bool checking;
    static async void CheckClose(object sender,FormClosingEventArgs e){
        if(Closing||View.CoreWebView2==null)return;
        e.Cancel=true;
        if(checking||Pending>0)return;
        checking=true;
        try{
            bool dirty=await View.CoreWebView2.ExecuteScriptAsync("typeof Desktop !== 'undefined' && Desktop.dirty()")=="true";
            if(dirty&&!Ask("Close and discard unsaved changes? Choose No to return to your page."))return;
            if(Pending==0){Closing=true;Window.BeginInvoke(new Action(Window.Close));}
        }catch(Exception){if(Ask("The editor is unavailable. Close anyway?")){Closing=true;Window.BeginInvoke(new Action(Window.Close));}}
        finally{checking=false;}
    }
    static void RunDesktop(string config){
        using(Window=new Form{Text="Super Search Builder "+Version,Width=1380,Height=900,StartPosition=FormStartPosition.CenterScreen,MinimumSize=new System.Drawing.Size(750,540)})
        using(View=new WebView2{Dock=DockStyle.Fill}){
            // The same multi-size icon is the EXE's Win32 icon (Explorer, shortcuts) and the window's icon (title bar, taskbar, Alt+Tab).
            using(var icon=System.Reflection.Assembly.GetExecutingAssembly().GetManifestResourceStream("app.ico"))
                if(icon!=null)Window.Icon=new System.Drawing.Icon(icon);
            Window.Controls.Add(View);
            Window.Shown+=(s,e)=>Initialise(Path.Combine(config,"WebView2"));
            Window.FormClosing+=CheckClose;
            try{Application.Run(Window);}finally{if(scan!=null)scan.Cancel();Cleanup();}
        }
    }
}
