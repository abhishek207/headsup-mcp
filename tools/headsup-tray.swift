// Heads-up Mac helper: floating answer card and menu bar panel.
// Build: swiftc -O tools/headsup-tray.swift -o bin/headsup-tray

import AppKit
import Foundation
import SwiftUI

// MARK: - Constants & Theme

let kMaxLife: TimeInterval = 300
let kGuardSec: TimeInterval = 0.5
let kMaxDetailChars = 16_384
let kMaxDetailLayoutH: CGFloat = 12_000
let kCardW: CGFloat = 412
let kTrayW: CGFloat = 388
let kRadius: CGFloat = 20

let kLabels: [String: String] = [
    "completed": "Task complete", "review": "Review", "feedback": "Feedback", "input": "Input needed",
    "approval": "Approval", "question": "Question", "blocked": "Stuck", "error": "Error",
    "tests_passed": "Tests passed", "tests_failed": "Tests failed", "deployed": "Deployed",
    "deploy_failed": "Deploy failed", "pr_ready": "Pull request ready", "next_task": "Ready for next task",
    "limit_warning": "Near usage limit", "limit_reached": "Usage limit hit", "sign_in": "Sign-in needed",
    "long_task": "Long task started", "progress": "Progress update", "reminder": "Reminder",
    "permission": "Permission", "plan": "Plan", "text": "Reply"
]

func trim(_ s: String?) -> String { s?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }
func appName(_ s: String?) -> String { let t = trim(s); return t.isEmpty ? "Unknown app" : t }

func alertLabel(_ raw: String?) -> String {
    let s = trim(raw)
    guard !s.isEmpty else { return "Alert" }
    if let hit = kLabels[s.lowercased()] { return hit }
    let t = s.replacingOccurrences(of: "_", with: " ")
    return t.prefix(1).uppercased() + t.dropFirst()
}

func rgb(_ h: UInt32, _ a: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat((h >> 16) & 0xFF) / 255, green: CGFloat((h >> 8) & 0xFF) / 255, blue: CGFloat(h & 0xFF) / 255, alpha: a)
}

extension NSColor { var su: Color { Color(nsColor: self) } }

struct Palette {
    let dark, reduceTrans, reduceMotion: Bool
    let scale: CGFloat
    let cardTop, cardBot, quiet, btnQuiet, btnHover, row, rowHover, waiting: NSColor
    let divider, edge, topEdge, ink, ink2, ink3, accA, accB, onAcc, amber, amberSoft: NSColor

    static func resolve(_ mode: String?) -> Palette {
        let m = mode?.lowercased()
        let d = m == "dark" ? true : m == "light" ? false
            : (NSApp?.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua)
        let rt = NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
        let rm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        let sc = max(1.0, min(1.5, NSFont.preferredFont(forTextStyle: .body).pointSize / 13.0))
        func c(_ dh: UInt32, _ lh: UInt32, _ da: CGFloat = 1, _ la: CGFloat = 1) -> NSColor { d ? rgb(dh, da) : rgb(lh, la) }
        // Dark: warm charcoal, violet-to-rose accent only on main action, no blue, no glow, no edge lines.
        // Light: liquid glass matching settings.html. All text pairs maintain >= 4.5:1 contrast.
        return Palette(
            dark: d, reduceTrans: rt, reduceMotion: rm, scale: sc,
            cardTop: c(0x272320, 0xFFFFFF, rt ? 1 : 0.90, rt ? 1 : 0.78),
            cardBot: c(0x1E1B19, 0xF7F8FE, rt ? 1 : 0.92, rt ? 1 : 0.72),
            quiet: c(0x151312, 0xE9EDF8, rt ? 1 : 0.92, rt ? 1 : 0.76),
            btnQuiet: c(0x312C29, 0xFFFFFF, 1, rt ? 1 : 0.86),
            btnHover: c(0x3B3531, 0xFFFFFF),
            row: c(0x2B2724, 0xFFFFFF, 1, rt ? 1 : 0.66),
            rowHover: c(0x342F2B, 0xFFFFFF, 1, 0.92),
            waiting: c(0x2D2824, 0xFFFFFF, 1, rt ? 1 : 0.84),
            divider: c(0xFFF5EB, 0x0F173C, 0.06, 0.08),
            edge: d ? .clear : rgb(0x0F173C, 0.09),
            topEdge: d ? .clear : rgb(0xFFFFFF, 0.92),
            ink: c(0xF2EEEA, 0x0E1430), ink2: c(0xBCB4AC, 0x454E70), ink3: c(0xA39B94, 0x555E80),
            accA: c(0xB48CFF, 0x5B5CF0), accB: c(0xF08CC4, 0x7C4CE8), onAcc: c(0x151114, 0xFFFFFF),
            amber: c(0xFBBF24, 0x9A4306), amberSoft: c(0xFBBF24, 0xF59E0B, 0.14, 0.16)
        )
    }

    func nsFont(_ sz: CGFloat, _ w: NSFont.Weight = .regular) -> NSFont { NSFont.systemFont(ofSize: round(sz * scale), weight: w) }
    func nsMono(_ sz: CGFloat) -> NSFont { NSFont.monospacedSystemFont(ofSize: round(sz * scale), weight: .regular) }
    func uiFont(_ sz: CGFloat, _ w: Font.Weight = .regular) -> Font { .system(size: round(sz * scale), weight: w) }
    func uiMono(_ sz: CGFloat) -> Font { .system(size: round(sz * scale), weight: .regular, design: .monospaced) }
}

// MARK: - Models, Validation & Safety

struct CardOption: Decodable { let label: String; let description: String? }

struct CardPayload: Decodable {
    let v: Int
    let id, kind, ask: String
    let app, project, title, detail, cwd, theme: String?
    let options: [CardOption]?
    let multi, accept: Bool?
    let seconds: Double?
    let slot: Int?
    var cleanId: String { trim(id) }
    var cleanAsk: String { trim(ask) }
    var acceptRequested: Bool { accept == true }

    func valid() -> Bool {
        guard v == 1, !cleanId.isEmpty, !cleanAsk.isEmpty else { return false }
        guard ["permission", "question", "plan", "text"].contains(kind) else { return false }
        if let t = theme, !["auto", "light", "dark"].contains(t) { return false }
        if let s = seconds, (!s.isFinite || s <= 0) { return false }
        if kind == "question" {
            guard let opts = options, !opts.isEmpty, !opts.contains(where: { trim($0.label).isEmpty }) else { return false }
        }
        return true
    }
}

struct TrayConfig: Decodable {
    struct Tray: Decodable { let enabled: Bool?; let count: Int? }
    let muted_until: String?
    let tray: Tray?
    var enabled: Bool { tray?.enabled ?? true }
    var count: Int { max(1, min(50, tray?.count ?? 10)) }
    var muted: Bool { parseISO(muted_until).map { $0 > Date() } ?? false }
}

struct HistoryRow: Decodable { let t, status, project, title, line, message, result, app: String? }
struct StateFile: Decodable { let history: [HistoryRow]? }
struct WaitingReq: Decodable { let v: Int?; let id, t, app, session, project, title, kind, need, status: String? }

let kISOFrac: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
}()
let kISOPlain = ISO8601DateFormatter()
func parseISO(_ s: String?) -> Date? { s.flatMap { kISOFrac.date(from: $0) ?? kISOPlain.date(from: $0) } }

func relTime(_ iso: String?, now: Date = Date()) -> String {
    guard let d = parseISO(iso) else { return "" }
    let s = max(0, Int(now.timeIntervalSince(d)))
    if s < 45 { return "Just now" }
    if s < 3600 { return "\(max(1, s / 60))m ago" }
    if s < 86400 { return "\(s / 3600)h ago" }
    return "\(s / 86400)d ago"
}

func safeAttributed(_ raw: String, pal: Palette, font: NSFont, ink: NSColor) -> NSAttributedString {
    let out = NSMutableAttributedString()
    let base: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: ink]
    let mark: [NSAttributedString.Key: Any] = [
        .font: NSFont.monospacedSystemFont(ofSize: max(10, font.pointSize - 1), weight: .semibold),
        .foregroundColor: pal.amber, .backgroundColor: pal.amberSoft
    ]
    let names: [UInt32: String] = [
        0x202A: "LRE", 0x202B: "RLE", 0x202C: "PDF", 0x202D: "LRO", 0x202E: "RLO", 0x2066: "LRI",
        0x2067: "RLI", 0x2068: "FSI", 0x2069: "PDI", 0x200E: "LRM", 0x200F: "RLM", 0x061C: "ALM",
        0x200B: "ZWSP", 0x200C: "ZWNJ", 0x200D: "ZWJ", 0xFEFF: "BOM", 0x2060: "WJ", 0x00AD: "SHY"
    ]
    var buf = ""
    func flush() { if !buf.isEmpty { out.append(NSAttributedString(string: buf, attributes: base)); buf = "" } }
    for sc in raw.replacingOccurrences(of: "\r\n", with: "\n").unicodeScalars {
        let v = sc.value
        let hidden = names[v] != nil || (v >= 0xE0000 && v <= 0xE007F) || (v >= 0x2061 && v <= 0x2064)
            || v == 0x034F || v == 0x180E || v == 0x2028 || v == 0x2029
            || (v < 0x20 && v != 0x0A && v != 0x09) || (v >= 0x7F && v <= 0x9F)
            || sc.properties.generalCategory == .format
            || (sc.properties.generalCategory == .control && v != 0x0A && v != 0x09)
        if hidden {
            flush()
            let hex = String(format: "U+%04X", v)
            out.append(NSAttributedString(string: names[v].map { "⟨\($0) \(hex)⟩" } ?? "⟨\(hex)⟩", attributes: mark))
        } else {
            buf.unicodeScalars.append(sc)
        }
    }
    flush()
    return out
}

func fnvHex(_ s: String) -> String {
    var h: UInt64 = 14695981039346656037
    for b in s.utf8 { h = (h ^ UInt64(b)) &* 1099511628211 }
    return String(format: "%016llx", h)
}

func acquireLock(_ path: String) -> Int32? {
    try? FileManager.default.createDirectory(atPath: (path as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
    let fd = open(path, O_CREAT | O_RDWR, 0o600)
    guard fd >= 0 else { return nil }
    if flock(fd, LOCK_EX | LOCK_NB) != 0 { close(fd); return nil }
    return fd
}

func emitResponse(id: String, decision: String, text: String? = nil, choices: [String] = []) {
    let obj: [String: Any] = ["id": id, "decision": decision, "text": text ?? NSNull(), "choices": choices]
    if let d = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]),
       let s = String(data: d, encoding: .utf8) {
        print(s)
        fflush(stdout)
    }
}

func watchSigTerm(_ handler: @escaping () -> Void) -> DispatchSourceSignal {
    signal(SIGTERM, SIG_IGN)
    let src = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    src.setEventHandler(handler: handler)
    src.resume()
    return src
}

func scheduleTimer(after sec: TimeInterval, _ handler: @escaping () -> Void) -> DispatchSourceTimer {
    let t = DispatchSource.makeTimerSource(queue: .main)
    t.schedule(deadline: .now() + sec)
    t.setEventHandler(handler: handler)
    t.resume()
    return t
}

// MARK: - AppKit Shell Primitives & Shared SwiftUI Components

class FloatingPanel: NSPanel {
    var allowKey = false
    var onEscape: (() -> Void)?
    override var canBecomeKey: Bool { allowKey }
    override var canBecomeMain: Bool { false }
    override func cancelOperation(_ sender: Any?) { if isKeyWindow { onEscape?() } }
    override func keyDown(with e: NSEvent) {
        if e.keyCode == 53 && isKeyWindow { onEscape?(); return }
        super.keyDown(with: e)
    }
}

func presentPanel(frame: NSRect, view: NSView, pal: Palette, allowKey: Bool, fadeSec: TimeInterval, onEscape: @escaping () -> Void) -> FloatingPanel {
    let p = FloatingPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.level = .floating
    p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
    p.isOpaque = false
    p.backgroundColor = .clear
    p.hasShadow = true
    p.hidesOnDeactivate = false
    p.becomesKeyOnlyIfNeeded = true
    p.allowKey = allowKey
    p.appearance = NSAppearance(named: pal.dark ? .darkAqua : .aqua)
    p.onEscape = onEscape
    p.contentView = view
    if !pal.reduceMotion { p.alphaValue = 0 }
    p.orderFrontRegardless()
    if !pal.reduceMotion { NSAnimationContext.runAnimationGroup { $0.duration = fadeSec; p.animator().alphaValue = 1 } }
    return p
}

func pingIcon(waiting: Bool, template: Bool = true, tint: NSColor? = nil, dotTint: NSColor? = nil) -> NSImage {
    let img = NSImage(size: NSSize(width: 18, height: 18), flipped: false) { _ in
        let c = NSPoint(x: 9, y: 9), fg = tint ?? .labelColor
        let outer = NSBezierPath()
        outer.appendArc(withCenter: c, radius: 7.2, startAngle: waiting ? 98 : 0, endAngle: waiting ? 350 : 360)
        outer.lineWidth = 1.35
        outer.lineCapStyle = .round
        fg.withAlphaComponent(0.55).setStroke()
        outer.stroke()
        let mid = NSBezierPath(ovalIn: NSRect(x: c.x - 4.6, y: c.y - 4.6, width: 9.2, height: 9.2))
        mid.lineWidth = 1.45
        fg.withAlphaComponent(0.90).setStroke()
        mid.stroke()
        fg.setFill()
        NSBezierPath(ovalIn: NSRect(x: c.x - 2.1, y: c.y - 2.1, width: 4.2, height: 4.2)).fill()
        if waiting {
            (dotTint ?? fg).setFill()
            NSBezierPath(ovalIn: NSRect(x: 12.1, y: 12.1, width: 4.8, height: 4.8)).fill()
        }
        return true
    }
    img.isTemplate = template
    return img
}

class ReplyTextView: NSTextView {
    var onFocus, onSubmit, onEscape: (() -> Void)?
    var placeholder = ""
    var placeholderColor = NSColor.secondaryLabelColor

    override func mouseDown(with e: NSEvent) { onFocus?(); super.mouseDown(with: e) }
    override func keyDown(with e: NSEvent) {
        if e.keyCode == 53 { onEscape?(); return }
        if e.keyCode == 36 || e.keyCode == 76 {
            if e.modifierFlags.contains(.shift) { insertNewline(nil) } else { onSubmit?() }
            return
        }
        super.keyDown(with: e)
    }
    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        if string.isEmpty, let f = font {
            (placeholder as NSString).draw(at: NSPoint(x: textContainerInset.width + 5, y: textContainerInset.height), withAttributes: [.font: f, .foregroundColor: placeholderColor])
        }
    }
}

struct ReplyEditor: NSViewRepresentable {
    @Binding var text: String
    let pal: Palette
    let placeholder: String
    let ctrl: CardController

    class Coordinator: NSObject, NSTextViewDelegate {
        var parent: ReplyEditor
        init(_ p: ReplyEditor) { parent = p }
        func textDidChange(_ n: Notification) { if let tv = n.object as? NSTextView { parent.text = tv.string } }
        func textDidBeginEditing(_ n: Notification) { parent.ctrl.setEditing(true) }
        func textDidEndEditing(_ n: Notification) { parent.ctrl.setEditing(false) }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSScrollView {
        let sv = NSScrollView()
        sv.drawsBackground = false
        sv.borderType = .noBorder
        sv.hasVerticalScroller = true
        sv.autohidesScrollers = true
        sv.scrollerStyle = .overlay
        let tv = ReplyTextView()
        tv.font = pal.nsFont(13.5)
        tv.textColor = pal.ink
        tv.insertionPointColor = pal.ink
        tv.drawsBackground = false
        tv.isRichText = false
        tv.isVerticallyResizable = true
        tv.isHorizontallyResizable = false
        tv.autoresizingMask = [.width]
        tv.textContainer?.widthTracksTextView = true
        tv.delegate = context.coordinator
        tv.placeholder = placeholder
        tv.placeholderColor = pal.ink3
        tv.setAccessibilityLabel("Reply text")
        tv.onFocus = { [weak ctrl] in ctrl?.focusReply() }
        tv.onSubmit = { [weak ctrl] in ctrl?.submitReply() }
        tv.onEscape = { [weak ctrl] in ctrl?.finish("dismiss") }
        sv.documentView = tv
        ctrl.editorView = tv
        return sv
    }

    func updateNSView(_ sv: NSScrollView, context: Context) {
        if let tv = sv.documentView as? ReplyTextView, tv.string != text { tv.string = text }
    }
}

struct GlassMaterial: NSViewRepresentable {
    let dark: Bool
    func makeNSView(context: Context) -> NSVisualEffectView {
        let v = NSVisualEffectView()
        v.blendingMode = .behindWindow
        v.material = dark ? .hudWindow : .popover
        v.state = .active
        return v
    }
    func updateNSView(_ v: NSVisualEffectView, context: Context) {}
}

struct GlassContainer<Content: View>: View {
    let pal: Palette
    let offscreen: Bool
    @ViewBuilder let content: () -> Content

    var body: some View {
        ZStack(alignment: .top) {
            if !offscreen && !pal.reduceTrans { GlassMaterial(dark: pal.dark) }
            LinearGradient(colors: [pal.cardTop.su, pal.cardBot.su], startPoint: .top, endPoint: .bottom)
            if !pal.dark { Rectangle().fill(pal.topEdge.su).frame(height: 1.5) }
            content()
        }
        .clipShape(RoundedRectangle(cornerRadius: kRadius, style: .continuous))
        .overlay {
            if !pal.dark {
                RoundedRectangle(cornerRadius: kRadius, style: .continuous).strokeBorder(pal.edge.su, lineWidth: 1)
            }
        }
    }
}

struct ActionPill: View {
    enum Kind { case primary, quiet }
    let title: String
    let kind: Kind
    let pal: Palette
    var fillWidth = false
    let action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            let pill = Text(title)
                .font(pal.uiFont(13, .semibold))
                .foregroundColor(kind == .primary ? pal.onAcc.su : pal.ink.su)
                .padding(.horizontal, 18)
                .frame(minWidth: fillWidth ? nil : 84, maxWidth: fillWidth ? .infinity : nil, minHeight: ceil(35 * pal.scale))
                .background {
                    if kind == .primary {
                        Capsule().fill(LinearGradient(colors: [pal.accA.su, pal.accB.su], startPoint: .topLeading, endPoint: .bottomTrailing))
                            .overlay(Capsule().fill(Color.white.opacity(hovered ? 0.08 : 0)))
                    } else if pal.dark {
                        Capsule().fill((hovered ? pal.btnHover : pal.btnQuiet).su)
                    } else {
                        ZStack {
                            Capsule().fill(pal.edge.su)
                            Capsule().fill((hovered ? pal.btnHover : pal.btnQuiet).su).padding(1)
                        }
                    }
                }
            if pal.dark {
                pill.shadow(color: Color.black.opacity(kind == .primary ? 0.36 : 0.28), radius: kind == .primary ? 5 : 3, x: 0, y: kind == .primary ? 2 : 1.5)
            } else {
                pill
            }
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
    }
}

// MARK: - Mode 1: Popup Card (SwiftUI Content + AppKit Panel & Safety)

struct DetailInfo {
    let attributed: AttributedString
    let contentHeight, scrollHeight: CGFloat
    let overflows, shownWhole: Bool
}

class CardController: NSObject, ObservableObject {
    let payload: CardPayload
    let pal: Palette
    let offscreen: Bool
    let detailInfo: DetailInfo?
    let effectiveAccept: Bool

    @Published var replyOpen: Bool
    @Published var replyText = ""
    @Published var picked: Set<Int> = []

    var panel: FloatingPanel?
    var hosting: NSHostingView<CardContentView>?
    var editorView: NSTextView?
    var shownAt: TimeInterval = 0
    var lockFd: Int32 = -1
    var answered = false

    private var remaining: TimeInterval
    private var timerStart: TimeInterval?
    private var cdTimer, hardTimer: DispatchSourceTimer?
    private var sigSrc: DispatchSourceSignal?
    private var guardMonitor: Any?
    private var blockedPress = false
    private var hovered = false
    private var editing = false

    var acceptOffLineShown: Bool {
        !replyOpen && (payload.kind == "permission" || payload.kind == "plan") && !effectiveAccept
    }

    var buttonTitles: [String] {
        if replyOpen { return payload.kind == "text" ? ["Send"] : ["Send", "Back"] }
        if payload.kind == "permission" { return effectiveAccept ? ["Accept", "Decline", "Change"] : ["Decline", "Change"] }
        if payload.kind == "plan" { return effectiveAccept ? ["Accept", "Change"] : ["Change"] }
        if payload.kind == "question" && payload.multi == true { return ["Send"] }
        return []
    }

    init(_ payload: CardPayload, offscreen: Bool, openChange: Bool) {
        self.payload = payload
        let pal = Palette.resolve(payload.theme)
        self.pal = pal
        self.offscreen = offscreen
        self.replyOpen = payload.kind == "text" || openChange
        self.remaining = min(kMaxLife, max(0.05, payload.seconds ?? 60))

        if let raw = payload.detail, !trim(raw).isEmpty {
            let textW = kCardW - 64
            let clipped = raw.count > kMaxDetailChars
            let shown = clipped ? String(raw.prefix(kMaxDetailChars)) + "\n… [too long to show in full]" : raw
            let nsAttr = safeAttributed(shown, pal: pal, font: pal.nsMono(12), ink: pal.ink)
            let rawH = ceil(nsAttr.boundingRect(with: NSSize(width: textW - 10, height: kMaxDetailLayoutH + 500), options: [.usesLineFragmentOrigin, .usesFontLeading]).height) + 6
            let whole = !clipped && rawH <= kMaxDetailLayoutH
            let ch = min(rawH, kMaxDetailLayoutH)
            let maxH: CGFloat = 152 * pal.scale
            let svH = min(max(ceil(22 * pal.scale), ch), maxH)
            self.detailInfo = DetailInfo(attributed: AttributedString(nsAttr), contentHeight: ch, scrollHeight: svH, overflows: ch > maxH || !whole, shownWhole: whole)
            self.effectiveAccept = payload.acceptRequested && whole
        } else {
            self.detailInfo = nil
            self.effectiveAccept = payload.acceptRequested
        }
        super.init()
    }

    func guardReady() -> Bool { shownAt == 0 || ProcessInfo.processInfo.systemUptime - shownAt >= kGuardSec }
    func guardedDecision(_ decision: String, text: String? = nil, choices: [String] = []) { if guardReady() { finish(decision, text: text, choices: choices) } }
    func setEditing(_ active: Bool) { editing = active; syncTimer() }
    func setHovered(_ inside: Bool) { hovered = inside; syncTimer() }

    func finish(_ decision: String, text: String? = nil, choices: [String] = []) {
        guard !answered else { return }
        answered = true
        cdTimer?.cancel()
        hardTimer?.cancel()
        sigSrc?.cancel()
        if let m = guardMonitor { NSEvent.removeMonitor(m); guardMonitor = nil }
        if lockFd >= 0 { close(lockFd); lockFd = -1 }
        panel?.orderOut(nil)
        emitResponse(id: payload.cleanId, decision: decision, text: text, choices: choices)
        exit(0)
    }

    func openReply() {
        guard guardReady() else { return }
        replyOpen = true
        resizePanel()
        DispatchQueue.main.async { self.focusReply() }
    }

    func closeReply() {
        guard guardReady() else { return }
        replyOpen = false
        editing = false
        syncTimer()
        resizePanel()
    }

    func focusReply() {
        guard let p = panel, let tv = editorView else { return }
        editing = true
        syncTimer()
        p.allowKey = true
        NSApp.activate(ignoringOtherApps: true)
        p.makeKey()
        p.makeFirstResponder(tv)
    }

    func submitReply() {
        guard guardReady() else { return }
        let t = trim(replyText)
        if !t.isEmpty { finish("change", text: t) }
    }

    func makeHostView() -> NSHostingView<CardContentView> {
        let hv = NSHostingView(rootView: CardContentView(ctrl: self))
        hv.appearance = NSAppearance(named: pal.dark ? .darkAqua : .aqua)
        hv.frame = NSRect(origin: .zero, size: NSSize(width: kCardW, height: ceil(hv.fittingSize.height)))
        hosting = hv
        return hv
    }

    private func resizePanel() {
        guard let p = panel, let hv = hosting else { return }
        hv.layoutSubtreeIfNeeded()
        let h = ceil(hv.fittingSize.height)
        let ny = max((p.screen?.visibleFrame.minY ?? 12) + 12, p.frame.maxY - h)
        p.setFrame(NSRect(x: p.frame.origin.x, y: ny, width: kCardW, height: h), display: true, animate: !pal.reduceMotion)
    }

    private func syncTimer() {
        if hovered || editing {
            if let s = timerStart { remaining = max(0.05, remaining - (ProcessInfo.processInfo.systemUptime - s)); timerStart = nil }
            cdTimer?.cancel()
            cdTimer = nil
        } else if cdTimer == nil && !answered {
            timerStart = ProcessInfo.processInfo.systemUptime
            cdTimer = scheduleTimer(after: remaining) { [weak self] in self?.finish("timeout") }
        }
    }

    func start(showWindow: Bool, inspectUI: Bool) {
        if inspectUI {
            let meta: [String: Any] = ["acceptShown": effectiveAccept, "detailWhole": detailInfo?.shownWhole ?? true, "acceptOffLine": acceptOffLineShown, "buttons": buttonTitles]
            if let d = try? JSONSerialization.data(withJSONObject: meta, options: [.sortedKeys]), let s = String(data: d, encoding: .utf8) {
                fputs(s + "\n", stderr); fflush(stderr)
            }
        }
        sigSrc = watchSigTerm { [weak self] in self?.finish("dismiss") }
        DispatchQueue.global(qos: .utility).async { [weak self] in
            var buf = [UInt8](repeating: 0, count: 64)
            while true {
                let n = read(STDIN_FILENO, &buf, buf.count)
                if n == 0 || (n < 0 && errno != EINTR) { DispatchQueue.main.async { self?.finish("dismiss") }; return }
            }
        }
        hardTimer = scheduleTimer(after: kMaxLife) { [weak self] in self?.finish("timeout") }

        let hv = makeHostView()
        if showWindow {
            let mouse = NSEvent.mouseLocation
            let scr = NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main ?? NSScreen.screens.first
            let vis = scr?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
            let oy = max(vis.minY + 12, vis.maxY - 12 - CGFloat(max(0, payload.slot ?? 0)) * (hv.frame.height + 12) - hv.frame.height)
            shownAt = ProcessInfo.processInfo.systemUptime
            panel = presentPanel(frame: NSRect(x: vis.maxX - kCardW - 16, y: oy, width: kCardW, height: hv.frame.height), view: hv, pal: pal, allowKey: false, fadeSec: 0.14) { [weak self] in
                self?.finish("dismiss")
            }
            // Reject any pointer press that began within 500 ms of the card appearing.
            guardMonitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .leftMouseUp]) { [weak self] ev in
                guard let self, ev.window === self.panel else { return ev }
                if ev.type == .leftMouseDown {
                    self.blockedPress = (ProcessInfo.processInfo.systemUptime - self.shownAt) < kGuardSec
                    return self.blockedPress ? nil : ev
                }
                if ev.type == .leftMouseUp && self.blockedPress { self.blockedPress = false; return nil }
                return ev
            }
        }
        syncTimer()
    }
}

struct CardContentView: View {
    @ObservedObject var ctrl: CardController
    @State private var closeHovered = false

    private var pal: Palette { ctrl.pal }
    private var p: CardPayload { ctrl.payload }

    var body: some View {
        GlassContainer(pal: pal, offscreen: ctrl.offscreen) {
            VStack(alignment: .leading, spacing: 11) {
                headerRow
                askSection
                if let info = ctrl.detailInfo { detailBox(info) }
                if p.kind == "question", let opts = p.options { optionsSection(opts) }
                if ctrl.replyOpen { replyBox }
                actionsSection
                if ctrl.acceptOffLineShown {
                    Text("Accept is off. Turn it on in Settings.")
                        .font(pal.uiFont(12)).foregroundColor(pal.ink3.su)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(.horizontal, 20).padding(.top, 16).padding(.bottom, 18)
        }
        .frame(width: kCardW)
        .onHover { ctrl.setHovered($0) }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("\(appName(p.app)) \(alertLabel(p.kind))")
    }

    private var headerRow: some View {
        let meta = NSMutableAttributedString(string: appName(p.app), attributes: [.font: pal.nsFont(12, .semibold), .foregroundColor: pal.ink2])
        meta.append(NSAttributedString(string: "  ·  \(alertLabel(p.kind))", attributes: [.font: pal.nsFont(12, .medium), .foregroundColor: pal.ink3]))
        let proj = trim(p.project)
        if !proj.isEmpty { meta.append(NSAttributedString(string: "  ·  \(proj)", attributes: [.font: pal.nsFont(12), .foregroundColor: pal.ink3])) }
        return HStack(spacing: 6) {
            Text(AttributedString(meta)).lineLimit(1).truncationMode(.tail)
            Spacer(minLength: 6)
            Button { ctrl.guardedDecision("dismiss") } label: {
                Text("×").font(pal.uiFont(15, .medium)).foregroundColor(pal.ink2.su)
                    .frame(width: 24, height: 24)
                    .background(Circle().fill(closeHovered ? (pal.dark ? pal.btnQuiet : pal.quiet).su : .clear))
            }
            .buttonStyle(.plain)
            .onHover { closeHovered = $0 }
            .accessibilityLabel("Dismiss")
        }
    }

    private var askSection: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(AttributedString(safeAttributed(p.cleanAsk, pal: pal, font: pal.nsFont(16, .semibold), ink: pal.ink)))
                .fixedSize(horizontal: false, vertical: true)
            let title = trim(p.title)
            if !title.isEmpty && title != p.cleanAsk {
                Text(title).font(pal.uiFont(12.5)).foregroundColor(pal.ink3.su).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func detailBox(_ info: DetailInfo) -> some View {
        let cwd = trim(p.cwd)
        let hasFoot = info.overflows || !cwd.isEmpty
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 6) {
                ScrollView(.vertical, showsIndicators: info.overflows) {
                    Text(info.attributed).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(height: info.scrollHeight)
                .accessibilityLabel("Command details")
                if info.overflows {
                    RoundedRectangle(cornerRadius: 1.5, style: .continuous)
                        .fill(pal.ink3.withAlphaComponent(0.38).su)
                        .frame(width: 3, height: max(24, info.scrollHeight * (info.scrollHeight / max(info.scrollHeight, info.contentHeight))))
                }
            }
            if hasFoot {
                Rectangle().fill(pal.divider.su).frame(height: 1)
                HStack(spacing: 8) {
                    if info.overflows {
                        Text(info.shownWhole ? "More below · scroll" : "Too long to show whole")
                            .font(pal.uiFont(11, .medium)).foregroundColor(pal.amber.su).lineLimit(1)
                    }
                    if !cwd.isEmpty {
                        if info.overflows { Spacer(minLength: 4) }
                        Text(cwd).font(pal.uiMono(10.5)).foregroundColor(pal.ink3.su).lineLimit(1).truncationMode(.tail)
                    }
                }
            }
        }
        .padding(.horizontal, 12).padding(.top, 12).padding(.bottom, hasFoot ? 9 : 12)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(pal.quiet.su))
    }

    private func optionsSection(_ opts: [CardOption]) -> some View {
        let multi = p.multi == true
        return VStack(spacing: 7) {
            ForEach(Array(opts.enumerated()), id: \.offset) { idx, opt in
                let sel = ctrl.picked.contains(idx)
                OptionRow(label: opt.label, desc: opt.description, multi: multi, other: false, selected: sel, pal: pal) {
                    guard ctrl.guardReady() else { return }
                    if multi { if sel { ctrl.picked.remove(idx) } else { ctrl.picked.insert(idx) } }
                    else { ctrl.guardedDecision("choose", choices: [opt.label]) }
                }
            }
            if !ctrl.replyOpen {
                OptionRow(label: "Something else", desc: nil, multi: false, other: true, selected: false, pal: pal) { ctrl.openReply() }
            }
        }
    }

    private var replyBox: some View {
        ReplyEditor(text: $ctrl.replyText, pal: pal, placeholder: p.kind == "text" ? "Write your reply…" : "Tell the agent what to change…", ctrl: ctrl)
            .frame(height: ceil(64 * pal.scale))
            .padding(.horizontal, 9).padding(.vertical, 7)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(pal.quiet.su))
    }

    @ViewBuilder
    private var actionsSection: some View {
        if ctrl.replyOpen {
            HStack(spacing: 8) {
                ActionPill(title: "Send", kind: .primary, pal: pal) { ctrl.submitReply() }
                if p.kind != "text" { ActionPill(title: "Back", kind: .quiet, pal: pal) { ctrl.closeReply() } }
                Spacer(minLength: 4)
                Text("Return sends · ⇧Return line").font(pal.uiFont(10.5)).foregroundColor(pal.ink3.su).lineLimit(1)
            }
        } else if p.kind == "permission" || p.kind == "plan" {
            HStack(spacing: 8) {
                if ctrl.effectiveAccept { ActionPill(title: "Accept", kind: .primary, pal: pal) { ctrl.guardedDecision("accept") } }
                if p.kind == "permission" { ActionPill(title: "Decline", kind: .quiet, pal: pal) { ctrl.guardedDecision("decline") } }
                ActionPill(title: "Change", kind: .quiet, pal: pal) { ctrl.openReply() }
                Spacer(minLength: 0)
            }
        } else if p.kind == "question", p.multi == true {
            HStack(spacing: 8) {
                ActionPill(title: "Send", kind: .primary, pal: pal) {
                    guard let opts = p.options else { return }
                    let ch = ctrl.picked.sorted().map { opts[$0].label }
                    if !ch.isEmpty { ctrl.guardedDecision("choose", choices: ch) }
                }
                Spacer(minLength: 0)
            }
        }
    }
}

struct OptionRow: View {
    let label: String
    let desc: String?
    let multi, other, selected: Bool
    let pal: Palette
    let action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                if multi && !other {
                    ZStack {
                        RoundedRectangle(cornerRadius: 5, style: .continuous)
                            .fill(selected ? AnyShapeStyle(LinearGradient(colors: [pal.accA.su, pal.accB.su], startPoint: .topLeading, endPoint: .bottomTrailing)) : AnyShapeStyle((pal.dark ? pal.quiet : pal.btnQuiet).su))
                        if selected {
                            Text("✓").font(.system(size: 11, weight: .bold)).foregroundColor(pal.onAcc.su)
                        } else {
                            RoundedRectangle(cornerRadius: 5, style: .continuous).strokeBorder(pal.ink3.withAlphaComponent(0.45).su, lineWidth: 1.2)
                        }
                    }
                    .frame(width: 16, height: 16)
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text(label).font(pal.uiFont(13.5, other ? .medium : .semibold)).foregroundColor(other ? pal.ink2.su : pal.ink.su)
                        .fixedSize(horizontal: false, vertical: true)
                    if let d = desc, !d.isEmpty {
                        Text(d).font(pal.uiFont(12)).foregroundColor(pal.ink2.su).fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 14).padding(.vertical, 9)
            .frame(minHeight: 38, alignment: .leading)
            .background {
                let fill = selected ? (pal.dark ? rgb(0x362E35) : rgb(0xECEAFF)) : (hovered ? pal.rowHover : pal.row)
                RoundedRectangle(cornerRadius: 12, style: .continuous).fill(fill.su)
                    .overlay {
                        if !pal.dark {
                            RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder((selected ? pal.accA.withAlphaComponent(0.35) : pal.edge).su, lineWidth: 1)
                        }
                    }
            }
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(multi && !other && selected ? [.isButton, .isSelected] : .isButton)
    }
}

// MARK: - Mode 2: Menu Bar Tray (AppKit Status Item + Lazy SwiftUI Panel)

struct TraySnap { let cfg: TrayConfig; let waiting: [WaitingReq]; let history: [HistoryRow] }

struct TrayContentView: View {
    let snap: TraySnap
    let pal: Palette
    let offscreen: Bool
    let onAction: ([String], Bool) -> Void

    var body: some View {
        GlassContainer(pal: pal, offscreen: offscreen) {
            VStack(alignment: .leading, spacing: 12) {
                headerRow
                listSection
                Rectangle().fill(pal.divider.su).frame(height: 1)
                footerRow
            }
            .padding(.horizontal, 18).padding(.vertical, 15)
        }
        .frame(width: kTrayW)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Heads-up alerts")
    }

    private var headerRow: some View {
        let stText = !snap.waiting.isEmpty ? "\(snap.waiting.count) waiting" : snap.cfg.muted ? "Muted" : "Ready"
        let alertTone = !snap.waiting.isEmpty || snap.cfg.muted
        return HStack(spacing: 8) {
            Image(nsImage: pingIcon(waiting: !snap.waiting.isEmpty, template: false, tint: pal.ink, dotTint: pal.amber))
                .frame(width: 18, height: 18).accessibilityHidden(true)
            Text("Heads-up").font(pal.uiFont(15, .semibold)).foregroundColor(pal.ink.su)
            Spacer()
            Text(stText).font(pal.uiFont(11.5, .semibold)).foregroundColor((alertTone ? pal.amber : pal.ink2).su)
                .padding(.horizontal, 9).padding(.vertical, 3)
                .background(Capsule().fill((alertTone ? pal.amberSoft : pal.quiet).su))
        }
    }

    @ViewBuilder
    private var listSection: some View {
        if snap.waiting.isEmpty && snap.history.isEmpty {
            VStack(spacing: 6) {
                Text("No recent alerts").font(pal.uiFont(14, .semibold)).foregroundColor(pal.ink.su)
                Text("Alerts appear here as your coding agents finish or ask for input.")
                    .font(pal.uiFont(12.5)).foregroundColor(pal.ink2.su)
                    .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity).padding(.horizontal, 18).padding(.vertical, 24)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(pal.quiet.su))
        } else {
            let content = VStack(alignment: .leading, spacing: 10) {
                if !snap.waiting.isEmpty { waitingSection }
                if !snap.history.isEmpty { historySection }
            }
            if offscreen { content } else { ScrollView(.vertical, showsIndicators: true) { content }.frame(maxHeight: 460) }
        }
    }

    private func rowHeader(dotSize: CGFloat, dotColor: Color, title: String, titleFont: Font, titleColor: Color, ago: String) -> some View {
        HStack(spacing: 7) {
            Circle().fill(dotColor).frame(width: dotSize, height: dotSize)
            Text(title).font(titleFont).foregroundColor(titleColor).lineLimit(1).truncationMode(.tail)
            Spacer(minLength: 4)
            Text(ago).font(pal.uiFont(11)).foregroundColor(pal.ink3.su).fixedSize()
        }
    }

    private var waitingSection: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Waiting for you").font(pal.uiFont(11.5, .semibold)).foregroundColor(pal.amber.su)
                Spacer()
                Text("Answer in the agent").font(pal.uiFont(11)).foregroundColor(pal.ink3.su)
            }
            .padding(.horizontal, 2)

            ForEach(Array(snap.waiting.enumerated()), id: \.offset) { _, w in
                let proj = trim(w.project)
                let top = proj.isEmpty ? "\(appName(w.app)) · \(alertLabel(w.kind))" : "\(appName(w.app)) · \(alertLabel(w.kind)) · \(proj)"
                let ago = relTime(w.t)
                let need = trim(w.need ?? w.title)
                VStack(alignment: .leading, spacing: 3) {
                    rowHeader(dotSize: 7, dotColor: pal.amber.su, title: top, titleFont: pal.uiFont(12, .semibold), titleColor: pal.ink.su, ago: ago)
                    if !need.isEmpty {
                        Text(need).font(pal.uiFont(12)).foregroundColor(pal.ink2.su)
                            .lineLimit(2).fixedSize(horizontal: false, vertical: true).padding(.leading, 14)
                    }
                }
                .padding(.horizontal, 11).padding(.vertical, 9)
                .background {
                    let shape = RoundedRectangle(cornerRadius: 13, style: .continuous)
                    if pal.dark { shape.fill(pal.waiting.su).shadow(color: Color.black.opacity(0.30), radius: 4, x: 0, y: 2) }
                    else { shape.fill(pal.waiting.su).overlay(shape.strokeBorder(pal.edge.su, lineWidth: 1)) }
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel("Waiting: \(top). \(need) \(ago)")
            }
        }
    }

    private var historySection: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Recent alerts").font(pal.uiFont(11.5, .semibold)).foregroundColor(pal.ink2.su)
                .padding(.horizontal, 2).padding(.bottom, 2)

            ForEach(Array(snap.history.enumerated()), id: \.offset) { idx, h in
                let dim = h.result == "skipped" || h.result == "stopped"
                let head = "\(appName(h.app)) · \(alertLabel(h.status))"
                let ago = relTime(h.t)
                let detail = [trim(h.project), trim(h.line ?? h.message ?? h.title)].filter { !$0.isEmpty }.joined(separator: " · ")
                let dotColor = dim ? pal.ink3.withAlphaComponent(0.55) : (pal.dark ? pal.ink2 : pal.accA)

                VStack(alignment: .leading, spacing: 2) {
                    rowHeader(dotSize: 5, dotColor: dotColor.su, title: head, titleFont: pal.uiFont(12.5, dim ? .regular : .medium), titleColor: (dim ? pal.ink2 : pal.ink).su, ago: ago)
                    if !detail.isEmpty {
                        Text(detail).font(pal.uiFont(11.5)).foregroundColor(pal.ink3.su)
                            .lineLimit(1).truncationMode(.tail).padding(.leading, 12)
                    }
                }
                .padding(.horizontal, 4).padding(.vertical, 5)
                .accessibilityElement(children: .combine)
                .accessibilityLabel("\(head). \(detail). \(ago)")

                if idx < snap.history.count - 1 {
                    Rectangle().fill(pal.divider.su).frame(height: 1).padding(.leading, 16)
                }
            }
        }
    }

    private var footerRow: some View {
        HStack(spacing: 8) {
            ActionPill(title: snap.cfg.muted ? "Unmute" : "Mute 1 hour", kind: .quiet, pal: pal, fillWidth: true) {
                onAction(snap.cfg.muted ? ["unmute"] : ["mute", "60"], false)
            }
            ActionPill(title: "Stop", kind: .quiet, pal: pal) { onAction(["stop"], false) }
            ActionPill(title: "Settings", kind: .quiet, pal: pal) { onAction(["settings"], true) }
        }
    }
}

class TrayController: NSObject {
    let dataDir, nodePath, cliPath: String
    let theme: String?
    var lockFd: Int32 = -1
    var item: NSStatusItem?
    var panel: FloatingPanel?
    private var watchers: [String: DispatchSourceFileSystemObject] = [:]
    private var sigSrc: DispatchSourceSignal?
    private var monitor: Any?
    private var reloadJob: DispatchWorkItem?
    private var lastWaiting = false

    init(_ dataDir: String, _ nodePath: String, _ cliPath: String, _ theme: String?) {
        self.dataDir = dataDir
        self.nodePath = nodePath
        self.cliPath = cliPath
        self.theme = theme
        super.init()
    }

    func loadSnap() -> TraySnap {
        let base = URL(fileURLWithPath: dataDir)
        let cfg = (try? Data(contentsOf: base.appendingPathComponent("config.json")))
            .flatMap { try? JSONDecoder().decode(TrayConfig.self, from: $0) } ?? TrayConfig(muted_until: nil, tray: nil)
        let rawH = (try? Data(contentsOf: base.appendingPathComponent("state.json")))
            .flatMap { try? JSONDecoder().decode(StateFile.self, from: $0) }?.history ?? []
        let hist = Array(rawH.sorted { (parseISO($0.t) ?? .distantPast) > (parseISO($1.t) ?? .distantPast) }.prefix(cfg.count))
        var wait: [WaitingReq] = []
        if let files = try? FileManager.default.contentsOfDirectory(at: base.appendingPathComponent("requests"), includingPropertiesForKeys: nil) {
            for f in files where f.pathExtension == "json" {
                if let d = try? Data(contentsOf: f),
                   let r = try? JSONDecoder().decode(WaitingReq.self, from: d),
                   r.status == nil || r.status == "waiting" {
                    wait.append(r)
                }
            }
        }
        wait.sort { (parseISO($0.t) ?? .distantPast) > (parseISO($1.t) ?? .distantPast) }
        return TraySnap(cfg: cfg, waiting: wait, history: hist)
    }

    func makeHostView(_ snap: TraySnap, _ pal: Palette, offscreen: Bool) -> NSHostingView<TrayContentView> {
        let view = TrayContentView(snap: snap, pal: pal, offscreen: offscreen) { [weak self] args, close in
            self?.runCLI(args)
            if close { self?.closePanel() }
        }
        let hv = NSHostingView(rootView: view)
        hv.appearance = NSAppearance(named: pal.dark ? .darkAqua : .aqua)
        hv.frame = NSRect(origin: .zero, size: NSSize(width: kTrayW, height: ceil(hv.fittingSize.height)))
        return hv
    }

    private func runCLI(_ args: [String]) {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: nodePath)
        p.arguments = [cliPath] + args
        var env = ProcessInfo.processInfo.environment
        env["HEADS_UP_HOME"] = dataDir
        p.environment = env
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        try? p.run()
    }

    func start(headless: Bool) {
        guard let fd = acquireLock((dataDir as NSString).appendingPathComponent("tray.lock")) else { exit(0) }
        lockFd = fd
        let snap = loadSnap()
        if !snap.cfg.enabled { exit(0) }
        lastWaiting = !snap.waiting.isEmpty
        sigSrc = watchSigTerm { [weak self] in if let f = self?.lockFd, f >= 0 { close(f) }; exit(0) }
        if !headless {
            let si = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
            si.button?.image = pingIcon(waiting: lastWaiting, template: true)
            si.button?.setAccessibilityLabel("Heads-up alerts")
            si.button?.target = self
            si.button?.action = #selector(togglePanel)
            item = si
        } else {
            _ = pingIcon(waiting: lastWaiting, template: true)
        }
        attachWatchers()
    }

    private func attachWatchers() {
        let targets = [
            ("dir", dataDir),
            ("req", (dataDir as NSString).appendingPathComponent("requests")),
            ("cfg", (dataDir as NSString).appendingPathComponent("config.json")),
            ("st", (dataDir as NSString).appendingPathComponent("state.json"))
        ]
        for (key, path) in targets where watchers[key] == nil && FileManager.default.fileExists(atPath: path) {
            let fd = open(path, O_EVTONLY)
            guard fd >= 0 else { continue }
            let s = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .rename, .delete, .extend], queue: .main)
            s.setEventHandler { [weak self] in
                guard let self else { return }
                if s.data.contains(.delete) || s.data.contains(.rename) { self.watchers[key]?.cancel(); self.watchers[key] = nil }
                self.reloadJob?.cancel()
                let job = DispatchWorkItem { [weak self] in self?.reload() }
                self.reloadJob = job
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.12, execute: job)
            }
            s.setCancelHandler { close(fd) }
            s.resume()
            watchers[key] = s
        }
    }

    private func reload() {
        attachWatchers()
        let snap = loadSnap()
        if !snap.cfg.enabled { if lockFd >= 0 { close(lockFd) }; exit(0) }
        let w = !snap.waiting.isEmpty
        if w != lastWaiting { lastWaiting = w; item?.button?.image = pingIcon(waiting: w, template: true) }
        if let p = panel, p.isVisible {
            let hv = makeHostView(snap, Palette.resolve(theme), offscreen: false)
            p.contentView = hv
            p.setFrame(NSRect(x: p.frame.origin.x, y: p.frame.maxY - hv.frame.height, width: kTrayW, height: hv.frame.height), display: true)
        }
    }

    @objc private func togglePanel() {
        if let p = panel, p.isVisible { closePanel(); return }
        let snap = loadSnap()
        let pal = Palette.resolve(theme)
        let hv = makeHostView(snap, pal, offscreen: false)
        let anchor = item?.button?.window?.frame ?? NSRect(x: 900, y: 800, width: 28, height: 24)
        let vis = (item?.button?.window?.screen ?? NSScreen.main)?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
        let x = min(vis.maxX - kTrayW - 10, max(vis.minX + 10, anchor.midX - kTrayW / 2))
        panel = presentPanel(frame: NSRect(x: x, y: anchor.minY - hv.frame.height - 6, width: kTrayW, height: hv.frame.height), view: hv, pal: pal, allowKey: true, fadeSec: 0.12) { [weak self] in
            self?.closePanel()
        }
        monitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in self?.closePanel() }
    }

    private func closePanel() {
        if let m = monitor { NSEvent.removeMonitor(m); monitor = nil }
        panel?.orderOut(nil)
        panel = nil
    }
}

// MARK: - Offscreen PNG Renderer & Entry Point

struct RenderBackdrop<Content: View>: View {
    let dark: Bool
    let icon: NSImage?
    let content: Content

    var body: some View {
        ZStack(alignment: .top) {
            LinearGradient(
                colors: dark ? [rgb(0x110F0E).su, rgb(0x1A1516).su, rgb(0x13100F).su] : [rgb(0xE6E9FB).su, rgb(0xF0EAFD).su, rgb(0xE1F1FD).su],
                startPoint: .topLeading, endPoint: .bottomTrailing
            )
            RadialGradient(colors: [rgb(dark ? 0xF472B6 : 0x6366F1, dark ? 0.09 : 0.22).su, .clear], center: UnitPoint(x: 0.12, y: 0.1), startRadius: 0, endRadius: 320)
            RadialGradient(colors: [rgb(dark ? 0xC084FC : 0x38BDF8, dark ? 0.10 : 0.22).su, .clear], center: UnitPoint(x: 0.9, y: dark ? 0.85 : 0.15), startRadius: 0, endRadius: 300)
            if let ic = icon {
                HStack {
                    Spacer()
                    Image(nsImage: ic).frame(width: 18, height: 18).padding(.trailing, 54)
                }
                .frame(height: 26)
                .background((dark ? rgb(0x1C1918, 0.86) : rgb(0xFFFFFF, 0.72)).su)
            }
            content
                .shadow(color: (dark ? Color.black.opacity(0.60) : rgb(0x1E2963, 0.20).su), radius: 22, x: 0, y: 12)
                .shadow(color: (dark ? Color.black.opacity(0.40) : rgb(0x1E2963, 0.08).su), radius: 5, x: 0, y: 2)
                .padding(.top, icon != nil ? 42 : 34)
                .padding(.horizontal, 34)
                .padding(.bottom, 34)
        }
    }
}

func renderOffscreen<V: View>(_ content: V, dark: Bool, outPath: String, icon: NSImage? = nil) {
    let hv = NSHostingView(rootView: RenderBackdrop(dark: dark, icon: icon, content: content))
    hv.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    let sz = hv.fittingSize
    hv.frame = NSRect(origin: .zero, size: NSSize(width: ceil(sz.width), height: ceil(sz.height)))
    hv.layoutSubtreeIfNeeded()
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: Int(hv.bounds.width) * 2, pixelsHigh: Int(hv.bounds.height) * 2,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
    )!
    rep.size = hv.bounds.size
    hv.cacheDisplay(in: hv.bounds, to: rep)
    if let png = rep.representation(using: .png, properties: [:]) {
        let u = URL(fileURLWithPath: outPath)
        try? FileManager.default.createDirectory(at: u.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? png.write(to: u)
    }
}

func readStdinLine() -> Data? {
    var bytes: [UInt8] = []
    var ch: UInt8 = 0
    while true {
        let n = read(STDIN_FILENO, &ch, 1)
        if n == 1 {
            if ch == 0x0A { break }
            bytes.append(ch)
            if bytes.count > 1_000_000 { return nil }
        } else if n == 0 { break } else if errno != EINTR { return nil }
    }
    return bytes.isEmpty ? nil : Data(bytes)
}

func argVal(_ args: [String], _ flag: String) -> String? {
    args.firstIndex(of: flag).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil }
}

let args = Array(CommandLine.arguments.dropFirst())
let mode = args.first ?? ""
let renderOut = argVal(args, "--render")
let headless = args.contains("--headless")
let inspectUI = args.contains("--inspect-ui")
let themeArg = argVal(args, "--theme")
let openChange = args.contains("--open-change")

let app = NSApplication.shared
app.setActivationPolicy((renderOut != nil || headless) ? .prohibited : .accessory)

if mode == "card" {
    let line = readStdinLine()
    guard let raw = line, let payload = try? JSONDecoder().decode(CardPayload.self, from: raw), payload.valid() else {
        let fid = line.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }?["id"] as? String
        emitResponse(id: trim(fid), decision: "dismiss")
        exit(0)
    }
    let ctrl = CardController(payload, offscreen: renderOut != nil, openChange: openChange)
    if let out = renderOut {
        renderOffscreen(CardContentView(ctrl: ctrl), dark: ctrl.pal.dark, outPath: out)
        exit(0)
    }
    let lock = (NSTemporaryDirectory() as NSString).appendingPathComponent("headsup-cards/\(fnvHex(payload.cleanId)).lock")
    guard let fd = acquireLock(lock) else {
        emitResponse(id: payload.cleanId, decision: "dismiss")
        exit(0)
    }
    ctrl.lockFd = fd
    ctrl.start(showWindow: !headless, inspectUI: headless && inspectUI)
    app.run()
} else if mode == "tray" {
    guard let dataDir = argVal(args, "--data") else {
        fputs("Missing --data\n", stderr)
        exit(2)
    }
    let ctrl = TrayController(dataDir, argVal(args, "--node") ?? "/usr/bin/env", argVal(args, "--cli") ?? "", themeArg)
    if let out = renderOut {
        let snap = ctrl.loadSnap()
        let pal = Palette.resolve(themeArg)
        let view = TrayContentView(snap: snap, pal: pal, offscreen: true) { _, _ in }
        renderOffscreen(view, dark: pal.dark, outPath: out, icon: pingIcon(waiting: !snap.waiting.isEmpty, template: false, tint: pal.ink))
        exit(0)
    }
    ctrl.start(headless: headless)
    app.run()
} else {
    fputs("Usage: headsup-tray card | tray --data <dir> --node <path> --cli <path>\n", stderr)
    exit(2)
}
