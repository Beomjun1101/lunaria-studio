import AppKit
import WebKit
import zlib

// Only the hosted, password-protected studio can use the avatar relay.
let studioURL = URL(string: "https://lunaria-avatar-studio.jeongwoo-son81.chatgpt.site/")!
func isStudio(_ url: URL?) -> Bool {
    guard let u=url else { return false }
    return u.scheme=="https" && u.host==studioURL.host && (u.port ?? 443)==443 &&
        u.user==nil && u.password==nil
}

private final class RelayPolicy: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
    func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        completionHandler(.cancelAuthenticationChallenge,nil)
    }
}

// No generic native fetch or access to the OBS reader URL. Only the main
// studio may submit a bounded transparent portrait to the local writer.
@MainActor private final class AvatarRelay: NSObject, WKScriptMessageHandlerWithReply {
    weak var web: WKWebView?
    private var pendingTick=false
    private var nextTick:UInt64=0
    private var requests=0
    private let limit=5*1024*1024
    private let session: URLSession = {
        let config=URLSessionConfiguration.ephemeral
        config.httpCookieStorage=nil
        config.httpShouldSetCookies=false
        config.urlCredentialStorage=nil
        config.urlCache=nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.connectionProxyDictionary=[:]
        config.timeoutIntervalForResource=4
        return URLSession(configuration:config,delegate:RelayPolicy(),delegateQueue:nil)
    }()
    private func validPNG(_ data:Data)->Bool {
        guard data.count>=57, data.count<=limit,
              data.starts(with:[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]),
              data[24]==8, data[25]==6, data[26]==0, data[27]==0, data[28]==0 else {return false}
        return data.withUnsafeBytes { (raw:UnsafeRawBufferPointer) in
            func number(_ at:Int)->Int {Int(UInt32(bigEndian:raw.loadUnaligned(fromByteOffset:at,as:UInt32.self)))}
            let w=number(16), h=number(20)
            guard (1...1280).contains(w),(1...1280).contains(h),w*h<=1048576 else {return false}
            let bytes=raw.bindMemory(to:UInt8.self).baseAddress!
            var i=8, pixels=false
            while i+12<=raw.count {
                let size=number(i),kind=number(i+4),end=i+8+size
                guard end+4<=raw.count,crc32(0,bytes+i+4,UInt32(size+4))==UInt(number(end)) else {return false}
                if kind==0x49454e44 {return pixels && size==0 && end+4==raw.count} // IEND
                if kind==0x49444154 && size>0 {pixels=true} // IDAT
                if kind==0x6163544c || (kind==0x49484452 && i != 8) {return false} // acTL, duplicate IHDR
                i=end+4
            }
            return false
        }
    }
    private func request(_ action:String,_ args:[String:Any])->URLRequest? {
        guard let token=args["token"] as? String else {return nil}
        switch action {
        case "status": guard token=="check" else {return nil}
        case "open": guard token=="start" else {return nil}
        case "frame","stop":
            guard token.utf8.count==64, token.utf8.allSatisfy({(48...57).contains($0)||(97...102).contains($0)}) else {return nil}
        default: return nil
        }
        let url=URL(string:"http://127.0.0.1:18765/overlay/"+action)!
        var req=URLRequest(url:url,timeoutInterval:action=="frame" ? 1.2 : 4)
        req.httpMethod="POST"
        req.setValue(String(studioURL.absoluteString.dropLast()),forHTTPHeaderField:"Origin")
        req.setValue(token,forHTTPHeaderField:"X-Lunaria-Overlay")
        if action=="frame" {
            guard args.count==4, let layout=args["layout"] as? String,layout.utf8.count<=512,
                  let rect=try? JSONDecoder().decode([String:Double].self,from:Data(layout.utf8)),
                  rect.count==5,let x=rect["x"],let y=rect["y"],let w=rect["w"],let h=rect["h"],let aspect=rect["aspect"],
                  x>=0,x<=1,y>=0,y<=1,w>0,w<=1,h>0,h<=1,x+w<=1.00001,y+h<=1.00001,aspect>=0.1,aspect<=10,
                  let line=try? JSONEncoder().encode(rect),let header=String(data:line,encoding:.utf8),
                  let png=args["png"] as? String,png.utf8.count<=4*((limit+2)/3),
                  let data=Data(base64Encoded:png),validPNG(data) else {return nil}
            req.setValue(header,forHTTPHeaderField:"X-Lunaria-Layout")
            req.setValue("image/png",forHTTPHeaderField:"Content-Type")
            req.httpBody=data
        } else if args.count != 2 {return nil}
        return req
    }
    func userContentController(_ userContentController:WKUserContentController,didReceive message:WKScriptMessage,
                               replyHandler:@escaping @MainActor (Any?,String?)->Void){
        let origin=message.frameInfo.securityOrigin
        guard let web=web,message.webView===web,message.frameInfo.isMainFrame,isStudio(web.url),
              origin.protocol=="https",origin.host==studioURL.host,(origin.port==0||origin.port==443),
              let args=message.body as? [String:Any],let action=args["action"] as? String
        else {replyHandler(nil,"Invalid studio request");return}
        if action=="tick" {
            guard args.count==1,!pendingTick else {replyHandler(nil,"Tick unavailable");return}
            pendingTick=true
            // Count IPC and scheduling overhead within the same 32 Hz
            // interval. A suspended Space never receives catch-up bursts.
            let now=DispatchTime.now().uptimeNanoseconds, period:UInt64=31_250_000
            if nextTick<=now {nextTick=now+period}
            let deadline=DispatchTime(uptimeNanoseconds:nextTick)
            nextTick+=period
            DispatchQueue.main.asyncAfter(deadline:deadline){
                self.pendingTick=false
                replyHandler(true,nil)
            }
            return
        }
        guard requests<3,let req=request(action,args) else {replyHandler(nil,"Invalid relay request");return}
        requests+=1
        Task {
            defer {requests-=1}
            do {
                let (bytes,response)=try await session.bytes(for:req)
                guard let http=response as? HTTPURLResponse,http.url==req.url,!(300..<400).contains(http.statusCode),
                      http.expectedContentLength<=4096 else {throw URLError(.badServerResponse)}
                var data=Data()
                for try await byte in bytes {
                    guard data.count<4096 else {throw URLError(.dataLengthExceedsMaximum)}
                    data.append(byte)
                }
                guard let text=String(data:data,encoding:.utf8) else {throw URLError(.cannotDecodeContentData)}
                func flag(_ key:String)->Bool {http.value(forHTTPHeaderField:key)=="1"}
                replyHandler(["status":http.statusCode,"body":text,"painted":flag("X-Overlay-Ready"),
                              "obs":http.value(forHTTPHeaderField:"X-Lunaria-OBS") ?? "",
                              "resumed":flag("X-Overlay-Resumed"),"standby":flag("X-Lunaria-Standby")],nil)
            }catch{replyHandler(nil,"Local avatar relay unavailable")}
        }
    }
}

@MainActor final class Studio: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private var window: NSWindow!
    private var web: WKWebView!
    private var child: Process?
    private var pipe: Pipe?
    private var auxiliary = [ObjectIdentifier:NSWindow]()
    private var activity: NSObjectProtocol?
    private var retried = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let bar=NSMenu()
        func menu(_ title:String)->NSMenu {
            let item=NSMenuItem()
            let group=NSMenu(title:title)
            item.submenu=group
            bar.addItem(item)
            return group
        }
        func add(_ menu:NSMenu,_ name:String,_ action:Selector,_ key:String) {
            menu.addItem(withTitle:name,action:action,keyEquivalent:key)
        }
        let main=menu("Lunaria Studio")
        add(main,"루나리아 숨기기",#selector(NSApplication.hide(_:)),"h")
        add(main,"루나리아 종료",#selector(NSApplication.terminate(_:)),"q")
        let edit=menu("편집")
        for (name,selector,key) in [("실행 취소","undo:","z"),("잘라내기","cut:","x"),("복사","copy:","c"),("붙여넣기","paste:","v"),("모두 선택","selectAll:","a")] {
            add(edit,name,NSSelectorFromString(selector),key)
        }
        let output=menu("방송")
        output.addItem(withTitle:"OBS 열기",action:#selector(openOBS),keyEquivalent:"").target=self
        output.addItem(withTitle:"출력 연결 준비",action:#selector(ensureRelay),keyEquivalent:"").target=self
        let windows=menu("윈도우")
        add(windows,"최소화",#selector(NSWindow.performMiniaturize(_:)),"m")
        add(windows,"닫기",#selector(NSWindow.performClose(_:)),"w")
        NSApp.windowsMenu=windows
        NSApp.mainMenu=bar

        let config=WKWebViewConfiguration()
        let relay=AvatarRelay()
        config.userContentController.addScriptMessageHandler(relay,contentWorld:.page,name:"lunariaOBS")
        config.applicationNameForUserAgent="LunariaStudioMac/1.0"
        config.preferences.isElementFullscreenEnabled=true
        if #available(macOS 14.0,*) { config.preferences.inactiveSchedulingPolicy = .none }
        // No automatic permission grant. Media requests still go through
        // the normal WebKit and macOS dialogs after a user action.
        web=WKWebView(frame:.zero,configuration:config)
        relay.web=web
        web.navigationDelegate=self
        web.uiDelegate=self
        let area=NSScreen.main?.visibleFrame.size ?? NSSize(width:1200,height:800)
        let rect=NSRect(x:0,y:0,width:min(1140,area.width*0.91),height:min(790,area.height*0.87))
        window=NSWindow(contentRect:rect,styleMask:[.titled,.resizable,.closable,.miniaturizable],backing:.buffered,defer:false)
        window.title="Lunaria Studio"
        window.backgroundColor=NSColor(calibratedRed:0.08,green:0.085,blue:0.13,alpha:1)
        window.isReleasedWhenClosed=false
        window.minSize=NSSize(width:640,height:490)
        window.contentView=web
        window.center()
        window.setFrameAutosaveName("Studio")
        window.makeKeyAndOrderFront(nil)
        ensureRelay()
        web.load(URLRequest(url:studioURL))
        NSApp.activate(ignoringOtherApps:true)
    }
    @objc private func ensureRelay() {
        guard child?.isRunning != true,
              let key=Bundle.main.object(forInfoDictionaryKey:"LunariaKeyLocation") as? String,
              FileManager.default.isReadableFile(atPath:key),
              let js=Bundle.main.resourceURL?.appendingPathComponent("desktop/studio-relay.mjs"),
              let node=["/opt/homebrew/bin/node","/usr/local/bin/node"].first(where:FileManager.default.isExecutableFile) else {return}
        // A separately running OBS bridge retains ownership of its port.
        let process=Process(), channel=Pipe()
        process.standardInput=channel
        process.executableURL=URL(fileURLWithPath:node)
        process.arguments=[js.path,key]
        process.environment=["PATH":"/usr/bin:/bin","HOME":NSHomeDirectory()]
        process.standardOutput=FileHandle.nullDevice
        process.standardError=FileHandle.nullDevice
        do {try process.run(); child=process; pipe=channel} catch {return}
    }
    @objc private func openOBS() {
        ensureRelay()
        let places=[NSHomeDirectory()+"/Applications/OBS.app","/Applications/OBS.app"]
        if let path=places.first(where:FileManager.default.fileExists(atPath:)) {
            let config=NSWorkspace.OpenConfiguration()
            config.arguments=["--profile","Lunaria","--collection","Lunaria","--scene","말티즈"]
            NSWorkspace.shared.openApplication(at:URL(fileURLWithPath:path),configuration:config)
        }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool { true }
    func applicationWillTerminate(_ notification:Notification) {
        try? pipe?.fileHandleForWriting.close()
        if let activity=activity {ProcessInfo.processInfo.endActivity(activity)}
    }
    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy)->Void) {
        let url=action.request.url
        let localBlob=url?.absoluteString.hasPrefix("blob:"+studioURL.absoluteString)==true
        if action.shouldPerformDownload && (localBlob || isStudio(url)) {
            decisionHandler(.download)
        } else if isStudio(url) || url?.absoluteString=="about:blank" {
            decisionHandler(.allow)
        } else {decisionHandler(.cancel)}
    }
    func webView(_ view:WKWebView, navigationAction action:WKNavigationAction, didBecome download:WKDownload){
        download.delegate=self
    }
    func download(_ download:WKDownload,decideDestinationUsing response:URLResponse,suggestedFilename:String,completionHandler:@escaping(URL?)->Void){
        let panel=NSSavePanel()
        panel.nameFieldStringValue=(suggestedFilename as NSString).lastPathComponent
        panel.begin { completionHandler($0 == .OK ? panel.url : nil) }
    }
    func webView(_ view:WKWebView,runOpenPanelWith parameters:WKOpenPanelParameters,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping([URL]?)->Void) {
        guard frame.isMainFrame,isStudio(view.url) else {completionHandler(nil);return}
        let panel=NSOpenPanel()
        panel.canChooseDirectories=false
        panel.allowsMultipleSelection=parameters.allowsMultipleSelection
        panel.begin { completionHandler($0 == .OK ? panel.urls : nil) }
    }
    func webView(_ view:WKWebView,requestMediaCapturePermissionFor origin:WKSecurityOrigin,initiatedByFrame frame:WKFrameInfo,type:WKMediaCaptureType,decisionHandler:@escaping(WKPermissionDecision)->Void) {
        guard view===web,frame.isMainFrame,isStudio(view.url),origin.host==studioURL.host,origin.protocol=="https" else {decisionHandler(.deny);return}
        if activity==nil {
            activity=ProcessInfo.processInfo.beginActivity(options:.userInitiatedAllowingIdleSystemSleep,reason:"Lunaria avatar tracking")
        }
        decisionHandler(.prompt)
    }
    func webView(_ view: WKWebView,createWebViewWith config:WKWebViewConfiguration,for action:WKNavigationAction,windowFeatures:WKWindowFeatures)->WKWebView? {
        guard view===web,isStudio(view.url),auxiliary.count<3,
              action.request.url?.absoluteString=="about:blank" || isStudio(action.request.url) else{return nil}
        let child=WKWebView(frame:.zero,configuration:config)
        child.navigationDelegate=self
        child.uiDelegate=self
        let w=NSWindow(contentRect:NSRect(x:0,y:0,width:840,height:540),styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
        w.isReleasedWhenClosed=false
        w.title="Lunaria · 아바타"
        w.contentView=child
        auxiliary[ObjectIdentifier(child)]=w
        NotificationCenter.default.addObserver(self,selector:#selector(closed(_:)),name:NSWindow.willCloseNotification,object:w)
        w.center()
        w.makeKeyAndOrderFront(nil)
        return child
    }
    @objc private func closed(_ notice:Notification){
        if let w=notice.object as? NSWindow, let c=w.contentView as? WKWebView {
            auxiliary.removeValue(forKey:ObjectIdentifier(c))
            NotificationCenter.default.removeObserver(self,name:NSWindow.willCloseNotification,object:w)
        }
    }
    func webViewDidClose(_ view:WKWebView){ auxiliary[ObjectIdentifier(view)]?.close() }
    func webViewWebContentProcessDidTerminate(_ view:WKWebView) {
        if view===web && !retried {retried=true;view.reload()}
    }
    func webView(_ view:WKWebView,didFailProvisionalNavigation nav:WKNavigation!,withError error:Error){
        guard view===web,(error as NSError).code != NSURLErrorCancelled else{return}
        let alert=NSAlert()
        alert.messageText="루나리아 스튜디오를 열 수 없습니다."
        alert.informativeText="네트워크 연결을 확인하고 다시 시도해 주세요."
        alert.addButton(withTitle:"다시 시도")
        alert.addButton(withTitle:"닫기")
        if alert.runModal() == .alertFirstButtonReturn {view.load(URLRequest(url:studioURL))}
    }
}
@main struct Entry {
    @MainActor static func main() {
        let app=NSApplication.shared
        let studio=Studio()
        app.setActivationPolicy(.regular)
        app.delegate=studio
        withExtendedLifetime(studio) {app.run()}
    }
}
