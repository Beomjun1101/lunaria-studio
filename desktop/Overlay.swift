import AppKit
import WebKit
import ServiceManagement

// Use the full display for the game surface. The Dock and menu bar shrink
// visibleFrame even when the game draws all the way down to the last row.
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
        // Keep a crop that ends at the waist flush even after rounding
        // or fitting it onto a narrower monitor. Preserve floating poses.
        let top = y+h >= 0.99999 ? bounds.height-height
            : ((y + h/2) * bounds.height - height/2).rounded()
        return NSRect(x:bounds.minX + max(0, min(bounds.width-width, left)),
                      y:bounds.maxY - height - max(0, min(bounds.height-height, top)),
                      width:width, height:height)
    }
}

private final class OverlayPanel: NSPanel {
    // AppKit's default constraint may move the panel above the Dock.
    // The verified layout already clamps the crop to the display frame.
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect {
        frameRect
    }
}

// The window has no browser chrome and no camera or microphone permissions.
// Only the transparent output page runs here.
final class DragSurface: NSView {
    override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }
    override func rightMouseDown(with event: NSEvent) { NSApp.terminate(nil) }
}

// A standby menu for the hosted studio. No panel or WebKit instance
// exists until the studio requests a real avatar. The viewer then supplies
// its own menu until it closes. The bridge never receives a user-supplied URL.
final class Standby: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let bridge = Process()
    private let lifetime = Pipe()
    private var status: NSStatusItem!
    private var signals: [DispatchSourceSignal] = []
    private var stopping = false
    private var loginItem: NSMenuItem?

    // System settings belong to the local menu. The site and the network
    // process have no route to either of these actions.
    func menuWillOpen(_ menu: NSMenu) {
        guard #available(macOS 13.0, *), let item = loginItem else { return }
        let state = SMAppService.mainApp.status
        item.state = state == .enabled ? .on : (state == .requiresApproval ? .mixed : .off)
        item.title = state == .requiresApproval ? "로그인 시 자동 시작 요청 취소" : "로그인 시 자동 시작"
    }

    @available(macOS 13.0, *)
    @objc private func openLoginSettings() {
        SMAppService.openSystemSettingsLoginItems()
    }

    @available(macOS 13.0, *)
    @objc private func toggleLogin() {
        let service = SMAppService.mainApp
        let alert = NSAlert()
        do {
            if service.status == .enabled || service.status == .requiresApproval {
                try service.unregister()
                return
            }
            alert.messageText = "로그인할 때 루나리아 투명 출력을 시작할까요?"
            alert.informativeText = "이 Mac의 사용자 계정에 로그인하면 달 메뉴가 대기합니다. 카메라와 마이크는 꺼져 있고, 아바타는 스튜디오에서 직접 띄울 때만 보여요."
            alert.addButton(withTitle: "자동 시작 켜기")
            alert.addButton(withTitle: "취소")
            guard alert.runModal() == .alertFirstButtonReturn else { return }
            try service.register()
            if service.status == .enabled { return }
        } catch {
            if service.status != .requiresApproval {
                let failure = NSAlert()
                failure.messageText = "자동 시작 설정을 변경하지 못했어요."
                failure.informativeText = error.localizedDescription
                failure.runModal()
                return
            }
        }
        let pending = NSAlert()
        pending.messageText = "로그인 항목에서 루나리아를 확인해 주세요."
        pending.informativeText = "macOS의 승인이 필요할 수 있습니다."
        pending.addButton(withTitle: "시스템 설정 열기")
        pending.addButton(withTitle: "나중에")
        if pending.runModal() == .alertFirstButtonReturn { openLoginSettings() }
    }

    init(node: URL, project: URL) {
        bridge.executableURL = node
        bridge.currentDirectoryURL = project
        bridge.arguments = [project.appendingPathComponent("desktop/bridge.mjs").path]
        var env = ProcessInfo.processInfo.environment
        env["LUNARIA_STANDBY"] = "1"
        bridge.environment = env
        // EOF also lets the child detect an unexpected parent exit.
        bridge.standardInput = lifetime
        bridge.standardError = FileHandle.standardError
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        status.button?.title = "☾"
        status.button?.toolTip = "루나리아 · 투명 출력 대기 중"
        let menu = NSMenu()
        menu.addItem(withTitle: "루나리아 · 투명 출력 대기 중", action: nil, keyEquivalent: "")
        if #available(macOS 13.0, *), Bundle.main.bundleIdentifier == standbyIdentifier {
            menu.delegate = self
            let item = menu.addItem(withTitle:"로그인 시 자동 시작", action:#selector(toggleLogin), keyEquivalent:"")
            item.target = self
            loginItem = item
            menu.addItem(withTitle:"macOS 로그인 항목 열기", action:#selector(openLoginSettings), keyEquivalent:"").target = self
        }
        menu.addItem(.separator())
        menu.addItem(withTitle: "투명 출력 종료", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        status.menu = menu

        let output = Pipe()
        bridge.standardOutput = output
        bridge.terminationHandler = { [weak self] process in
            DispatchQueue.main.async {
                if self?.stopping == true {
                    NSApp.reply(toApplicationShouldTerminate: true)
                } else if process.terminationStatus != 0 {
                    exit(process.terminationStatus)
                } else {
                    NSApp.terminate(nil)
                }
            }
        }
        do { try bridge.run() }
        catch {
            fputs("루나리아 투명 출력을 시작할 수 없어요. \(error.localizedDescription)\n", stderr)
            exit(1)
        }
        for number in [SIGTERM, SIGINT, SIGHUP] {
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
            source.setEventHandler { NSApp.terminate(nil) }
            source.resume()
            signals.append(source)
        }
        // Pipe reads can split or combine lines. Handle both cases without
        // interpreting any other child output as commands.
        let reader = output.fileHandleForReading
        DispatchQueue.global(qos: .utility).async { [weak self] in
            var buffer = Data()
            while let chunk = try? reader.read(upToCount: 4096), !chunk.isEmpty {
                buffer.append(chunk)
                while let end = buffer.firstIndex(of: 10) {
                    let line = String(decoding: buffer[..<end], as: UTF8.self)
                    buffer.removeSubrange(...end)
                    switch line {
                    case "LUNARIA_OVERLAY_OPEN", "LUNARIA_OVERLAY_CLOSED":
                        DispatchQueue.main.async { [weak self] in
                            self?.status.isVisible = line == "LUNARIA_OVERLAY_CLOSED"
                        }
                    default: print(line)
                    }
                }
                if buffer.count > 8192 { buffer.removeAll() }
            }
        }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if !bridge.isRunning { return .terminateNow }
        if !stopping {
            stopping = true
            bridge.terminate()
        }
        return .terminateLater
    }
}

final class Delegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, NSWindowDelegate {
    private var layout: OverlayLayout?
    private var displayBounds: NSRect = .zero
    let source: URL
    var panel: NSPanel!
    var view: WKWebView!
    var status: NSStatusItem!
    var activity: NSObjectProtocol?
    init(_ url: URL) { source = url }
    func applicationDidFinishLaunching(_ notification: Notification) {
        let screen = NSScreen.main!.frame
        let rect = OverlayLayout.initial(in:screen)
        panel = OverlayPanel(contentRect:rect, styleMask:[.borderless,.nonactivatingPanel],
                        backing:.buffered, defer:false)
        panel.isFloatingPanel=true
        panel.hidesOnDeactivate=false
        panel.backgroundColor = .clear
        panel.isOpaque=false
        panel.hasShadow=false
        // The transparent padding covers part of the game as well. Leave
        // every click to the game unless the user explicitly enables dragging.
        panel.ignoresMouseEvents=true
        // Stay above the game's floating panels without covering system menus.
        panel.level = .modalPanel
        panel.collectionBehavior = [.canJoinAllSpaces,.fullScreenAuxiliary,.ignoresCycle]
        panel.isRestorable=false
        displayBounds=screen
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
        lock.state = .on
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
        guard let panel, let bounds = (panel.screen ?? NSScreen.main)?.frame else { return }
        if screenChange && displayBounds == bounds { return }
        let previousBounds=displayBounds
        displayBounds=bounds
        var frame = layout?.frame(in:bounds) ?? OverlayLayout.initial(in:bounds)
        if screenChange && panel.frame != (layout?.frame(in:previousBounds) ?? OverlayLayout.initial(in:previousBounds)) {
            // Follow a manual drag across displays. Undragged windows
            // keep their studio placement through resolution changes.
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

let standbyIdentifier = "studio.lunaria.avatar.standby"
let delegate: NSApplicationDelegate
let args = CommandLine.arguments
let bundled = Bundle.main.bundleIdentifier == standbyIdentifier &&
    URL(fileURLWithPath: args[0]).lastPathComponent == "LunariaStandby"
if bundled || (args.count == 3 && args[1] == "--standby") {
    // A login item must not depend on access to a synced Documents folder.
    let project = bundled ? Bundle.main.bundleURL.appendingPathComponent("Contents/Resources")
        : URL(fileURLWithPath: args[0]).resolvingSymlinksInPath().deletingLastPathComponent().deletingLastPathComponent()
    let path = bundled ? (Bundle.main.object(forInfoDictionaryKey:"LunariaNode") as? String ?? "") : args[2]
    let node = URL(fileURLWithPath: path)
    guard path.hasPrefix("/"), node.lastPathComponent == "node",
          FileManager.default.isExecutableFile(atPath: node.path),
          FileManager.default.isReadableFile(atPath: project.appendingPathComponent("desktop/bridge.mjs").path)
    else {
        fputs("Node.js와 루나리아의 desktop 폴더를 확인해 주세요.\n", stderr)
        exit(1)
    }
    delegate = Standby(node: node, project: project)
} else {
    guard args.count == 1, let line=readLine(),
          line.range(of:#"^http://127\.0\.0\.1:[0-9]{1,5}/output/[a-f0-9]{64}/$"#,options:.regularExpression) != nil,
          let source=URL(string:line+"#desktop"), source.scheme=="http",
          source.host=="127.0.0.1",source.path.hasPrefix("/output/") else { exit(1) }
    delegate=Delegate(source)
}
let app=NSApplication.shared
app.setActivationPolicy(.accessory)
app.delegate=delegate
app.run()
