import AppKit
import WebKit

// Only the hosted, password-protected studio is loaded. No JS/native
// message bridge and no sharing of browser cookies or camera streams.
let studioURL = URL(string: "https://lunaria-avatar-studio.jeongwoo-son81.chatgpt.site/")!
func isStudio(_ url: URL?) -> Bool {
    guard let u=url else { return false }
    return u.scheme=="https" && u.host==studioURL.host && (u.port ?? 443)==443 &&
        u.user==nil && u.password==nil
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
        config.applicationNameForUserAgent="LunariaStudioMac/1.0"
        config.preferences.isElementFullscreenEnabled=true
        if #available(macOS 14.0,*) { config.preferences.inactiveSchedulingPolicy = .none }
        // No automatic permission grant. Media requests still go through
        // the normal WebKit and macOS dialogs after a user action.
        web=WKWebView(frame:.zero,configuration:config)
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
