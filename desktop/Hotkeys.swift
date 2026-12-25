import AppKit
import Carbon.HIToolbox

// Physical ANSI positions match the studio's KeyboardEvent.code bindings.
private let keyCodes = Dictionary(uniqueKeysWithValues: zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", [
    kVK_ANSI_A, kVK_ANSI_B, kVK_ANSI_C, kVK_ANSI_D, kVK_ANSI_E, kVK_ANSI_F,
    kVK_ANSI_G, kVK_ANSI_H, kVK_ANSI_I, kVK_ANSI_J, kVK_ANSI_K, kVK_ANSI_L,
    kVK_ANSI_M, kVK_ANSI_N, kVK_ANSI_O, kVK_ANSI_P, kVK_ANSI_Q, kVK_ANSI_R,
    kVK_ANSI_S, kVK_ANSI_T, kVK_ANSI_U, kVK_ANSI_V, kVK_ANSI_W, kVK_ANSI_X,
    kVK_ANSI_Y, kVK_ANSI_Z, kVK_ANSI_0, kVK_ANSI_1, kVK_ANSI_2, kVK_ANSI_3,
    kVK_ANSI_4, kVK_ANSI_5, kVK_ANSI_6, kVK_ANSI_7, kVK_ANSI_8, kVK_ANSI_9
]))

private func emit(_ line: String) {
    print(line)
    fflush(stdout)
}

private final class Hotkeys {
    static let signature: OSType = 0x4C554E41 // LUNA
    var registered: [UInt32: Character] = [:]
    var held = Set<UInt32>()

    func handle(_ event: EventRef) -> OSStatus {
        var token = EventHotKeyID()
        guard GetEventParameter(event, EventParamName(kEventParamDirectObject),
                                EventParamType(typeEventHotKeyID), nil,
                                MemoryLayout<EventHotKeyID>.size, nil, &token) == noErr,
              token.signature == Self.signature, let key = registered[token.id] else {
            return OSStatus(eventNotHandledErr)
        }
        if GetEventKind(event) == kEventHotKeyPressed {
            if held.insert(token.id).inserted { emit("+\(key)") }
        } else if held.remove(token.id) != nil {
            emit("-\(key)")
        }
        return noErr
    }
}

// Called on the main queue. Wake AppKit even when the parent closes the
// pipe while the event loop is idle. This event stays inside this process.
private func stop() {
    NSApp.stop(nil)
    if let wake = NSEvent.otherEvent(with: .applicationDefined, location: .zero,
            modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil,
            subtype: 0, data1: 0, data2: 0) {
        NSApp.postEvent(wake, atStart: true)
    }
}

private func run(_ arguments: [String]) {
    guard arguments.count == 3, (1...36).contains(arguments[1].utf8.count),
          arguments[1].allSatisfy({ keyCodes[$0] != nil }),
          Set(arguments[1]).count == arguments[1].utf8.count,
          ["plain", "chord"].contains(arguments[2]) else { return emit("ready") }
    let modifiers = arguments[2] == "chord" ? UInt32(controlKey | optionKey) : 0
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    let target = GetApplicationEventTarget()
    let keys = Hotkeys()
    var events = [kEventHotKeyPressed, kEventHotKeyReleased].map {
        EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32($0))
    }
    var handler: EventHandlerRef?
    let status = InstallEventHandler(target, { _, event, context in
        guard let event, let context else { return OSStatus(eventNotHandledErr) }
        return Unmanaged<Hotkeys>.fromOpaque(context).takeUnretainedValue().handle(event)
    }, numericCast(events.count), &events, Unmanaged.passUnretained(keys).toOpaque(), &handler)
    guard status == noErr, let handler else { return emit("ready") }
    var references: [EventHotKeyRef] = []
    defer {
        for reference in references { UnregisterEventHotKey(reference) }
        RemoveEventHandler(handler)
    }
    var accepted = ""
    for (index, key) in arguments[1].enumerated() {
        let token = EventHotKeyID(signature: Hotkeys.signature, id: UInt32(index + 1))
        var reference: EventHotKeyRef?
        guard let code = keyCodes[key],
              RegisterEventHotKey(UInt32(code), modifiers, token, target,
                                  UInt32(kEventHotKeyExclusive), &reference) == noErr,
              let reference else { continue }
        references.append(reference)
        keys.registered[token.id] = key
        accepted.append(key)
    }
    guard !accepted.isEmpty else { return emit("ready") }

    // The parent's pipe owns the lifetime of these registrations.
    let input = DispatchSource.makeReadSource(fileDescriptor: STDIN_FILENO, queue: .main)
    input.setEventHandler {
        var bytes = [UInt8](repeating: 0, count: 128)
        let count = read(STDIN_FILENO, &bytes, bytes.count)
        if count == 0 || (count < 0 && errno != EINTR && errno != EAGAIN) { stop() }
    }
    input.resume()
    let signals = [SIGTERM, SIGINT].map { number in
        signal(number, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
        source.setEventHandler { stop() }
        source.resume()
        return source
    }
    defer {
        input.cancel()
        for source in signals { source.cancel() }
    }
    emit("ready \(accepted)")
    withExtendedLifetime(keys) { app.run() }
}

run(CommandLine.arguments)
