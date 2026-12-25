import AppKit
import ImageIO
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

// The bridge supplies a single read-only portrait URL over stdin. There is
// one outstanding request and a serial delegate queue for network + decode.
// Keep response bytes and ImageIO work off AppKit's event loop.
private enum FrameResult {
    case image(CGImage, Date), idle, clear, retry, closed
}

private final class FrameDecoder: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let endpoint: URL
    private let deliver: (FrameResult) -> Void
    private let limit = 5 * 1024 * 1024
    private var data = Data()
    private var received = Date()
    private var invalid = false

    init(endpoint: URL, deliver: @escaping (FrameResult) -> Void) {
        self.endpoint = endpoint
        self.deliver = deliver
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        completionHandler(.cancelAuthenticationChallenge, nil)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        received = Date()
        guard let http = response as? HTTPURLResponse, http.url == endpoint,
              http.expectedContentLength <= limit,
              http.value(forHTTPHeaderField: "Content-Encoding") == nil,
              http.statusCode != 200 || http.mimeType == "image/png" else {
            invalid = true
            completionHandler(.cancel)
            return
        }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive chunk: Data) {
        guard !invalid, chunk.count <= limit - data.count else {
            invalid = true
            dataTask.cancel()
            return
        }
        data.append(chunk)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        defer { data = Data(); invalid = false }
        guard !invalid else { return deliver(.closed) }
        guard let http = task.response as? HTTPURLResponse else { return deliver(.retry) }
        switch http.statusCode {
        case 204 where error == nil && http.value(forHTTPHeaderField: "X-Lunaria-Idle") == "1":
            deliver(http.value(forHTTPHeaderField: "X-Lunaria-Clear") == "1" ? .clear : .idle)
        case 200:
            guard error == nil, let image = decode() else { return deliver(.retry) }
            deliver(.image(image, received))
        // A still-live poll may be superseded during a Space change.
        // Do not tear down both the native window and OBS for that race.
        case 408, 409, 429, 500...599: deliver(.retry)
        default: deliver(.closed)
        }
    }

    private func decode() -> CGImage? {
        // Enforce portrait.mjs's PNG bounds before allocating decoded pixels.
        guard data.count >= 57, data.starts(with: [137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]),
              data[24...28].elementsEqual([8,6,0,0,0]) else { return nil }
        let width = data[16..<20].reduce(0) { $0 * 256 + Int($1) }
        let height = data[20..<24].reduce(0) { $0 * 256 + Int($1) }
        guard (1...1280).contains(width), (1...1280).contains(height), width * height <= 1048576,
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              CGImageSourceGetCount(source) == 1, CGImageSourceGetStatus(source) == .statusComplete else { return nil }
        let options = [kCGImageSourceShouldCache: true, kCGImageSourceShouldCacheImmediately: true] as CFDictionary
        return CGImageSourceCreateImageAtIndex(source, 0, options)
    }
}

@MainActor
private final class NativeFrames {
    private let layer: CALayer
    private let endpoint: URL
    private var session: URLSession?
    private let stale = DispatchSource.makeTimerSource(queue: .main)
    private var connected = false
    private var painted = false
    private var failures = 0

    init(layer: CALayer, endpoint: URL) {
        self.layer = layer
        self.endpoint = endpoint
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.httpCookieAcceptPolicy = .never
        config.urlCredentialStorage = nil
        config.connectionProxyDictionary = [:]
        config.httpMaximumConnectionsPerHost = 1
        config.timeoutIntervalForRequest = 4
        config.timeoutIntervalForResource = 4
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        queue.qualityOfService = .userInitiated
        let decoder = FrameDecoder(endpoint: endpoint) { [weak self] result in
            DispatchQueue.main.async { self?.receive(result) }
        }
        session = URLSession(configuration: config, delegate: decoder, delegateQueue: queue)
        stale.setEventHandler { [weak self] in self?.draw(nil) }
        stale.resume()
        poll()
    }

    private func poll() {
        var request = URLRequest(url: endpoint)
        request.setValue("1", forHTTPHeaderField: "X-Lunaria-Poll")
        if painted { request.setValue("1", forHTTPHeaderField: "X-Lunaria-Painted") }
        session?.dataTask(with: request).resume()
    }

    private func draw(_ image: CGImage?) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.contents = image
        CATransaction.commit()
        painted = image != nil
    }

    private func receive(_ result: FrameResult) {
        guard session != nil else { return }
        switch result {
        case .image(let image, let received):
            // Discard an image decoded across suspension or a UI stall.
            guard Date().timeIntervalSince(received) <= 0.25 else { return poll() }
            draw(image)
        case .idle: break
        case .clear: draw(nil)
        case .retry where connected || failures < 11:
            let delay = min(2000, 32 << failures)
            failures = min(11, failures + 1)
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(delay)) { [weak self] in self?.poll() }
            return
        case .closed, .retry:
            stop()
            NSApp.terminate(nil)
            return
        }
        connected = true
        failures = 0
        if painted { stale.schedule(deadline: .now() + 5) }
        poll()
    }

    func stop() {
        guard let current = session else { return }
        session = nil
        current.invalidateAndCancel()
        stale.cancel()
        draw(nil)
    }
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
    private let native: Bool
    private var frames: NativeFrames?
    let source: URL
    var panel: NSPanel!
    var view: WKWebView!
    var status: NSStatusItem!
    var activity: NSObjectProtocol?
    init(_ url: URL, native: Bool) { source = url; self.native = native }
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
        let container=panel.contentView!
        if native {
            guard let endpoint = URL(string:"frame", relativeTo:source)?.absoluteURL,
                  endpoint.scheme == "http", endpoint.host == "127.0.0.1",
                  let port = endpoint.port, (1...65535).contains(port), port == source.port
            else { NSApp.terminate(nil); return }
            let display = NSView(frame: container.bounds)
            let layer = CALayer()
            layer.isOpaque = false
            layer.contentsGravity = .resize
            display.layer = layer
            display.wantsLayer = true
            display.autoresizingMask = [.width,.height]
            container.addSubview(display)
            frames = NativeFrames(layer: layer, endpoint: endpoint)
        } else {
            let config=WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            view=WKWebView(frame:container.bounds,configuration:config)
            view.navigationDelegate=self
            view.setValue(false,forKey:"drawsBackground")
            if #available(macOS 12.0, *) { view.underPageBackgroundColor = .clear }
            view.autoresizingMask=[.width,.height]
            container.addSubview(view)
            view.load(URLRequest(url:source))
        }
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
            // Only the native bridge promises a lifetime pipe. An older
            // WebKit launcher may close stdin after supplying the URL.
            DispatchQueue.main.async { [weak self] in
                if self?.native == true { NSApp.terminate(nil) }
            }
        }
        panel.orderFrontRegardless()
    }
    func applicationWillTerminate(_ notification: Notification) { frames?.stop() }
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
    let native = args.count == 2 && args[1] == "--native-frames"
    guard args.count == 1 || native, let line=readLine(),
          line.range(of:#"^http://127\.0\.0\.1:[0-9]{1,5}/output/[a-f0-9]{64}/$"#,options:.regularExpression) != nil,
          let source=URL(string:line+"#desktop"), source.scheme=="http",
          source.host=="127.0.0.1",source.path.hasPrefix("/output/") else { exit(1) }
    delegate=Delegate(source, native: native)
}
let app=NSApplication.shared
app.setActivationPolicy(.accessory)
app.delegate=delegate
app.run()
