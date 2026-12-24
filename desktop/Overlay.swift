import AppKit
import WebKit

// NSScreen's visible frame excludes the Dock and menu bar. Its origin is
// the lower left, including on displays with negative desktop coordinates.
private enum OverlayLayout {
    static let aspect: CGFloat = 0.71
    static func initial(in bounds: NSRect) -> NSRect {
        // At 16:9 the portrait is centred near 89% of the display width.
        let margin = (bounds.width * 0.026).rounded()
        let h = min(bounds.height * 0.44, (bounds.width - margin) / aspect).rounded()
        let w = min(bounds.width - margin, (h * aspect).rounded())
        return NSRect(x:bounds.maxX-margin-w, y:bounds.minY, width:w, height:h)
    }

    static func reset(_ window: NSWindow?) {
        guard let window, let screen = window.screen ?? NSScreen.main else { return }
        window.setFrame(initial(in:screen.visibleFrame), display:true)
    }
}

// The window has no browser chrome and no camera or microphone permissions.
// Only the transparent output page runs here.
final class DragSurface: NSView {
    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 { OverlayLayout.reset(window) }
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
        let h = min(bounds.height, bounds.width / OverlayLayout.aspect, max(160, value))
        let w = h * OverlayLayout.aspect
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
        let rect = OverlayLayout.initial(in:screen)
        panel = NSPanel(contentRect:rect, styleMask:[.borderless,.nonactivatingPanel],
                        backing:.buffered, defer:false)
        panel.isFloatingPanel=true
        panel.hidesOnDeactivate=false
        panel.backgroundColor = .clear
        panel.isOpaque=false
        panel.hasShadow=false
        // Stay above the game's floating panels without covering system menus.
        panel.level = .modalPanel
        panel.collectionBehavior = [.canJoinAllSpaces,.fullScreenAuxiliary,.ignoresCycle]
        // Start from the new framing once, then remember manual placement.
        panel.setFrameAutosaveName("LunariaOverlayGamePortrait")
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
        OverlayLayout.reset(panel)
    }
    func webView(_ webView:WKWebView,decidePolicyFor navigationAction:WKNavigationAction,
                 decisionHandler:@escaping (WKNavigationActionPolicy)->Void) {
        decisionHandler(navigationAction.request.url == source ? .allow:.cancel)
    }
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView) { webView.reload() }
}

guard let line=readLine(),
      line.range(of:#"^http://127\.0\.0\.1:[0-9]{1,5}/output/[a-f0-9]{64}/$"#,options:.regularExpression) != nil,
      let source=URL(string:line+"#desktop"), source.scheme=="http",
      source.host=="127.0.0.1",source.path.hasPrefix("/output/") else { exit(1) }
let app=NSApplication.shared
let delegate=Delegate(source)
app.setActivationPolicy(.accessory)
app.delegate=delegate
app.run()
