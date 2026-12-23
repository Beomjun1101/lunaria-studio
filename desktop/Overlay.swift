import AppKit
import WebKit

// The window has no browser chrome and no camera or microphone permissions.
// Only the transparent output page runs here.
final class DragSurface: NSView {
    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 { resize(to: 480) }
        else { window?.performDrag(with: event) }
    }
    override func rightMouseDown(with event: NSEvent) { NSApp.terminate(nil) }
    override func scrollWheel(with event: NSEvent) {
        guard let window else { return }
        let step = event.hasPreciseScrollingDeltas ? 1.5 : 22.0
        resize(to: window.frame.height + event.scrollingDeltaY * step)
    }
    func resize(to value: CGFloat) {
        guard let window, let screen = window.screen else { return }
        let f = window.frame, bounds = screen.visibleFrame
        let h = max(160, min(bounds.height, value))
        let w = h * 1.12
        let x = max(bounds.minX, min(bounds.maxX-w, f.midX-w/2))
        let y = max(bounds.minY, min(bounds.maxY-h, f.minY))
        window.setFrame(NSRect(x:x,y:y,width:w,height:h), display:true)
    }
}

final class Delegate: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    let source: URL
    var panel: NSPanel!
    var view: WKWebView!
    var status: NSStatusItem!
    var activity: NSObjectProtocol?
    init(_ url: URL) { source = url }
    func applicationDidFinishLaunching(_ notification: Notification) {
        let screen = NSScreen.main!.visibleFrame
        let rect = NSRect(x:screen.maxX-555,y:screen.minY+6,width:538,height:480)
        panel = NSPanel(contentRect:rect, styleMask:[.borderless,.nonactivatingPanel],
                        backing:.buffered, defer:false)
        panel.isFloatingPanel=true
        panel.hidesOnDeactivate=false
        panel.backgroundColor = .clear
        panel.isOpaque=false
        panel.hasShadow=false
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces,.fullScreenAuxiliary]
        panel.setFrameAutosaveName("LunariaOverlay")
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let container=panel.contentView!
        view=WKWebView(frame:container.bounds,configuration:config)
        view.navigationDelegate=self
        view.setValue(false,forKey:"drawsBackground")
        if #available(macOS 12.0, *) { view.underPageBackgroundColor = .clear }
        view.autoresizingMask=[.width,.height]
        container.addSubview(view)
        let surface=DragSurface(frame:container.bounds)
        surface.autoresizingMask=[.width,.height]
        container.addSubview(surface)
        status=NSStatusBar.system.statusItem(withLength:NSStatusItem.variableLength)
        status.button?.title="☾"
        status.button?.toolTip="Lunaria"
        let menu=NSMenu()
        let lock=menu.addItem(withTitle:"마우스 클릭 통과", action:#selector(toggle(_:)),keyEquivalent:"")
        lock.target=self
        let reset=menu.addItem(withTitle:"위치와 크기 초기화",action:#selector(resetPosition),keyEquivalent:"")
        reset.target=self
        menu.addItem(withTitle:"아바타 창 닫기",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        status.menu=menu
        activity=ProcessInfo.processInfo.beginActivity(options:[.userInitiatedAllowingIdleSystemSleep],reason:"Lunaria")
        view.load(URLRequest(url:source))
        panel.orderFrontRegardless()
    }
    @objc func toggle(_ item:NSMenuItem) {
        panel.ignoresMouseEvents.toggle()
        item.state=panel.ignoresMouseEvents ? .on:.off
    }
    @objc func resetPosition(){
        guard let screen=NSScreen.main?.visibleFrame else { return }
        panel.setFrame(NSRect(x:screen.maxX-555,y:screen.minY+6,width:538,height:480),display:true)
    }
    func webView(_ webView:WKWebView,decidePolicyFor navigationAction:WKNavigationAction,
                 decisionHandler:@escaping (WKNavigationActionPolicy)->Void) {
        decisionHandler(navigationAction.request.url == source ? .allow:.cancel)
    }
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView) { webView.reload() }
}

guard let line=readLine(), let source=URL(string:line), source.scheme=="http",
      source.host=="127.0.0.1",source.path.hasPrefix("/output/") else { exit(1) }
let app=NSApplication.shared
let delegate=Delegate(source)
app.setActivationPolicy(.accessory)
app.delegate=delegate
app.run()
