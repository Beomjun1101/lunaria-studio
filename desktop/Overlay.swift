import AppKit
import WebKit

// NSScreen's visible frame excludes the Dock and menu bar. Its origin is
// the lower left, including on displays with negative desktop coordinates.
private struct OverlayLayout: Equatable {
    let x, y, w, h, aspect: CGFloat

    init?(_ line: String) {
        guard line.utf8.count <= 512,
              let values = try? JSONDecoder().decode([String: CGFloat].self, from:Data(line.utf8)),
              values.count == 5, values.values.allSatisfy({ $0.isFinite }),
              let x = values["x"], let y = values["y"], let w = values["w"],
              let h = values["h"], let aspect = values["aspect"],
              x >= 0, x <= 1, y >= 0, y <= 1, w > 0, w <= 1, h > 0, h <= 1,
              x+w <= 1.00001, y+h <= 1.00001, aspect >= 0.1, aspect <= 10 else { return nil }
        self.x=x
        self.y=y
        self.w=w
        self.h=h
        self.aspect=aspect
    }

    static func initial(in bounds: NSRect) -> NSRect {
        let margin = (bounds.width * 0.026).rounded()
        let h = min(bounds.height * 0.44, (bounds.width - margin) / 0.71).rounded()
        let w = min(bounds.width - margin, (h * 0.71).rounded())
        return NSRect(x:bounds.maxX-margin-w, y:bounds.minY, width:w, height:h)
    }

    func frame(in bounds: NSRect) -> NSRect {
        // Map the studio's crop centre to the chosen monitor. Both axes use
        // the same scale, so a different display ratio cannot squash the face.
        let unit = min(bounds.height, bounds.width / (w * aspect))
        let width = max(1, (w * aspect * unit).rounded())
        let height = max(1, (h * unit).rounded())
        let left = ((x + w/2) * bounds.width - width/2).rounded()
        let top = ((y + h/2) * bounds.height - height/2).rounded()
        return NSRect(x:bounds.minX + max(0, min(bounds.width-width, left)),
                      y:bounds.maxY - height - max(0, min(bounds.height-height, top)),
                      width:width, height:height)
    }
}

// The window has no browser chrome and no camera or microphone permissions.
// Only the transparent output page runs here.
final class DragSurface: NSView {
    override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }
    override func rightMouseDown(with event: NSEvent) { NSApp.terminate(nil) }
}

final class Delegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, NSWindowDelegate {
    private var layout: OverlayLayout?
    private var workSize: NSSize = .zero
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
        panel.isRestorable=false
        workSize=screen.size
        panel.delegate=self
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
        let reset=menu.addItem(withTitle:"스튜디오 위치로 복원",action:#selector(resetPosition),keyEquivalent:"")
        reset.target=self
        menu.addItem(withTitle:"아바타 창 닫기",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        status.menu=menu
        activity=ProcessInfo.processInfo.beginActivity(options:[.userInitiatedAllowingIdleSystemSleep],reason:"Lunaria")
        // Keep the pipe off the UI thread. Only validated layout messages
        // reach AppKit, and EOF is valid for older URL-only launchers.
        DispatchQueue.global(qos:.userInitiated).async { [weak self] in
            while let line = readLine() {
                guard let next = OverlayLayout(line) else { continue }
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.layout != next else { return }
                    self.layout=next
                    self.applyLayout()
                }
            }
        }
        view.load(URLRequest(url:source))
        panel.orderFrontRegardless()
    }
    @objc func toggle(_ item:NSMenuItem) {
        panel.ignoresMouseEvents.toggle()
        item.state=panel.ignoresMouseEvents ? .on:.off
    }
    private func applyLayout(screenChange: Bool = false) {
        guard let panel, let bounds = (panel.screen ?? NSScreen.main)?.visibleFrame else { return }
        if screenChange && workSize == bounds.size { return }
        workSize=bounds.size
        var frame = layout?.frame(in:bounds) ?? OverlayLayout.initial(in:bounds)
        if screenChange {
            // Keep the user's drag position on the new display.
            let old=panel.frame
            frame.origin.x=max(bounds.minX, min(bounds.maxX-frame.width, old.midX-frame.width/2))
            frame.origin.y=max(bounds.minY, min(bounds.maxY-frame.height, old.midY-frame.height/2))
        }
        if frame != panel.frame { panel.setFrame(frame, display:true) }
    }
    @objc func resetPosition() { applyLayout() }
    func windowDidChangeScreen(_ notification: Notification) { applyLayout(screenChange:true) }
    func applicationDidChangeScreenParameters(_ notification: Notification) { applyLayout(screenChange:true) }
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
