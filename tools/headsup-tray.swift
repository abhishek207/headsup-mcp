// Heads-up Mac helper: floating answer card, menu bar panel, and global Stop shortcut.
// Build: swiftc -O tools/headsup-tray.swift -o bin/headsup-tray

import AppKit
import Carbon
import Foundation
import SwiftUI

// MARK: - Constants, Labels & Theme

let kStartUptime = ProcessInfo.processInfo.systemUptime
let kMaxLife: TimeInterval = 300, kGuardSec: TimeInterval = 0.5, kKeysLingerSec: TimeInterval = 10.0
let kMaxDetailChars = 16_384, kMaxDetailLayoutH: CGFloat = 12_000
let kCardW: CGFloat = 412, kTrayW: CGFloat = 392, kRadius: CGFloat = 20

enum Lazy {
    static let labels: [String: String] = [
        "completed": "Task complete", "review": "Review", "feedback": "Feedback", "input": "Input needed",
        "approval": "Approval", "question": "Question", "blocked": "Stuck", "error": "Error",
        "tests_passed": "Tests passed", "tests_failed": "Tests failed", "deployed": "Deployed",
        "deploy_failed": "Deploy failed", "pr_ready": "Pull request ready", "next_task": "Ready for next task",
        "limit_warning": "Near usage limit", "limit_reached": "Usage limit hit", "sign_in": "Sign-in needed",
        "long_task": "Long task started", "progress": "Progress update", "reminder": "Reminder",
        "permission": "Permission", "plan": "Plan", "text": "Reply", "confirm": "Settings"
    ]
    static let isoFrac: ISO8601DateFormatter = { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f }()
    static let isoPlain = ISO8601DateFormatter()
    static let clockFmt: DateFormatter = { let f = DateFormatter(); f.dateStyle = .none; f.timeStyle = .short; return f }()
    static let keyMap: [String: (UInt32, String)] = Dictionary(uniqueKeysWithValues: [
        ("a", kVK_ANSI_A, "A"), ("b", kVK_ANSI_B, "B"), ("c", kVK_ANSI_C, "C"), ("d", kVK_ANSI_D, "D"), ("e", kVK_ANSI_E, "E"), ("f", kVK_ANSI_F, "F"),
        ("g", kVK_ANSI_G, "G"), ("h", kVK_ANSI_H, "H"), ("i", kVK_ANSI_I, "I"), ("j", kVK_ANSI_J, "J"), ("k", kVK_ANSI_K, "K"), ("l", kVK_ANSI_L, "L"),
        ("m", kVK_ANSI_M, "M"), ("n", kVK_ANSI_N, "N"), ("o", kVK_ANSI_O, "O"), ("p", kVK_ANSI_P, "P"), ("q", kVK_ANSI_Q, "Q"), ("r", kVK_ANSI_R, "R"),
        ("s", kVK_ANSI_S, "S"), ("t", kVK_ANSI_T, "T"), ("u", kVK_ANSI_U, "U"), ("v", kVK_ANSI_V, "V"), ("w", kVK_ANSI_W, "W"), ("x", kVK_ANSI_X, "X"),
        ("y", kVK_ANSI_Y, "Y"), ("z", kVK_ANSI_Z, "Z"), ("0", kVK_ANSI_0, "0"), ("1", kVK_ANSI_1, "1"), ("2", kVK_ANSI_2, "2"), ("3", kVK_ANSI_3, "3"),
        ("4", kVK_ANSI_4, "4"), ("5", kVK_ANSI_5, "5"), ("6", kVK_ANSI_6, "6"), ("7", kVK_ANSI_7, "7"), ("8", kVK_ANSI_8, "8"), ("9", kVK_ANSI_9, "9"),
        (".", kVK_ANSI_Period, "."), ("period", kVK_ANSI_Period, "."), ("dot", kVK_ANSI_Period, "."), (",", kVK_ANSI_Comma, ","), ("/", kVK_ANSI_Slash, "/"),
        (";", kVK_ANSI_Semicolon, ";"), ("'", kVK_ANSI_Quote, "'"), ("[", kVK_ANSI_LeftBracket, "["), ("]", kVK_ANSI_RightBracket, "]"),
        ("\\", kVK_ANSI_Backslash, "\\"), ("-", kVK_ANSI_Minus, "-"), ("=", kVK_ANSI_Equal, "="), ("`", kVK_ANSI_Grave, "`"),
        ("space", kVK_Space, "Space"), ("return", kVK_Return, "↩"), ("enter", kVK_Return, "↩"), ("tab", kVK_Tab, "⇥"),
        ("escape", kVK_Escape, "⎋"), ("esc", kVK_Escape, "⎋"), ("delete", kVK_Delete, "⌫"), ("backspace", kVK_Delete, "⌫"),
        ("up", kVK_UpArrow, "↑"), ("down", kVK_DownArrow, "↓"), ("left", kVK_LeftArrow, "←"), ("right", kVK_RightArrow, "→"),
        ("f1", kVK_F1, "F1"), ("f2", kVK_F2, "F2"), ("f3", kVK_F3, "F3"), ("f4", kVK_F4, "F4"), ("f5", kVK_F5, "F5"), ("f6", kVK_F6, "F6"),
        ("f7", kVK_F7, "F7"), ("f8", kVK_F8, "F8"), ("f9", kVK_F9, "F9"), ("f10", kVK_F10, "F10"), ("f11", kVK_F11, "F11"), ("f12", kVK_F12, "F12"),
        ("f13", kVK_F13, "F13"), ("f14", kVK_F14, "F14"), ("f15", kVK_F15, "F15"), ("f16", kVK_F16, "F16"), ("f17", kVK_F17, "F17"), ("f18", kVK_F18, "F18"),
        ("f19", kVK_F19, "F19"), ("f20", kVK_F20, "F20")
    ].map { ($0.0, (UInt32($0.1), $0.2)) })
}

func trim(_ s: String?) -> String { s?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }

func appName(_ s: String?) -> String {
    switch trim(s).lowercased() {
    case "": return "Unknown app"
    case "claude-code": return "Claude Code"
    case "codex": return "Codex"
    case "t3": return "T3 Code"
    case "other": return "Agent"
    default: return trim(s)
    }
}

func alertLabel(_ raw: String?) -> String {
    let s = trim(raw)
    if s.isEmpty { return "Alert" }
    if let hit = Lazy.labels[s.lowercased()] { return hit }
    let t = s.replacingOccurrences(of: "_", with: " "); return t.prefix(1).uppercased() + t.dropFirst()
}

func rgb(_ h: UInt32, _ a: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat((h >> 16) & 0xFF) / 255, green: CGFloat((h >> 8) & 0xFF) / 255, blue: CGFloat(h & 0xFF) / 255, alpha: a)
}

extension NSColor { var su: Color { Color(nsColor: self) } }

struct Palette {
    let dark, reduceTrans, reduceMotion: Bool; let scale: CGFloat
    let cardTop, cardBot, quiet, btnQuiet, btnHover, row, rowHover, waiting: NSColor
    let divider, edge, topEdge, ink, ink2, ink3, accA, accB, onAcc, amber, amberSoft: NSColor

    static func resolve(_ mode: String?, reduceTrans: Bool? = nil) -> Palette {
        let m = mode?.lowercased()
        let d = m == "dark" ? true : m == "light" ? false : (NSApp?.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua)
        let rt = reduceTrans ?? NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
        let rm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        let sc = max(1.0, min(1.5, NSFont.preferredFont(forTextStyle: .body).pointSize / 13.0))
        func c(_ dh: UInt32, _ lh: UInt32, _ da: CGFloat = 1, _ la: CGFloat = 1) -> NSColor { d ? rgb(dh, da) : rgb(lh, la) }
        // Dark: warm smoked glass over dark wallpaper, violet-to-rose accent, no blue/glow; depth via translucency, lit top edge + shadow.
        // Light: translucent liquid glass. Reduce transparency keeps the solid look. Contrast >= 4.5:1 over busy bright/dark wallpapers.
        return Palette(
            dark: d, reduceTrans: rt, reduceMotion: rm, scale: sc,
            cardTop: c(0x25201E, 0xFFFFFF, rt ? 1 : 0.68, rt ? 1 : 0.68), cardBot: c(0x161211, 0xF0F4FF, rt ? 1 : 0.74, rt ? 1 : 0.60),
            quiet: c(0x090706, 0x0F173C, rt ? 0.96 : 0.36, rt ? 0.10 : 0.068),
            btnQuiet: c(0xFFF5EB, 0xFFFFFF, rt ? 0.14 : 0.11, rt ? 0.94 : 0.56), btnHover: c(0xFFF5EB, 0xFFFFFF, 0.19, 0.80),
            row: c(0xFFF5EB, 0xFFFFFF, rt ? 0.10 : 0.075, rt ? 0.84 : 0.42), rowHover: c(0xFFF5EB, 0xFFFFFF, 0.14, 0.68),
            waiting: c(0xFFF5EB, 0xFFFFFF, rt ? 0.12 : 0.085, rt ? 0.92 : 0.46), divider: c(0xFFF5EB, 0x0F173C, 0.10, 0.10),
            edge: d ? rgb(0xFFF6EE, 0.13) : rgb(0x0F173C, 0.15), topEdge: d ? rgb(0xFFF6EE, 0.36) : rgb(0xFFFFFF, 0.98),
            ink: c(0xFCF9F6, 0x090E22), ink2: c(0xEFE9E2, 0x1D2542), ink3: c(0xE0D8D0, 0x2F3856),
            accA: c(0xB48CFF, 0x3E3EC8), accB: c(0xF08CC4, 0x7444E6), onAcc: c(0x120E11, 0xFFFFFF),
            amber: c(0xFDE068, 0x7A2E06), amberSoft: c(0xFBBF24, 0xF59E0B, 0.18, 0.17)
        )
    }
    var accentGrad: LinearGradient { LinearGradient(colors: [accA.su, accB.su], startPoint: .topLeading, endPoint: .bottomTrailing) }
    func nsFont(_ sz: CGFloat, _ w: NSFont.Weight = .regular) -> NSFont { NSFont.systemFont(ofSize: round(sz * scale), weight: w) }
    func nsMono(_ sz: CGFloat) -> NSFont { NSFont.monospacedSystemFont(ofSize: round(sz * scale), weight: .regular) }
    func uiFont(_ sz: CGFloat, _ w: Font.Weight = .regular) -> Font { .system(size: round(sz * scale), weight: w) }
    func uiMono(_ sz: CGFloat) -> Font { .system(size: round(sz * scale), weight: .regular, design: .monospaced) }
}

// MARK: - Models, Files & Safety

struct CardOption: Decodable { let label: String; let description: String? }

struct CardPayload: Decodable {
    let v: Int; let id, kind, ask: String
    let app, project, title, detail, cwd, theme: String?
    let options: [CardOption]?; let buttons: [String]?; let multi, accept, decline, detailComplete: Bool?; let seconds: Double?; let slot: Int?
    var cleanId: String { trim(id) }; var cleanAsk: String { trim(ask) }
    var isConfirm: Bool { kind == "confirm" }; var acceptRequested: Bool { accept == true && detailComplete != false }

    func valid() -> Bool {
        guard v == 1, !cleanId.isEmpty, !cleanAsk.isEmpty,
              ["permission", "question", "plan", "text", "confirm"].contains(kind) else { return false }
        if let t = theme, !["auto", "light", "dark"].contains(t) { return false }
        if let s = seconds, (!s.isFinite || s <= 0) { return false }
        if let bs = buttons, bs.contains(where: { !["accept", "decline", "change", "choose"].contains($0.lowercased()) }) { return false }
        if kind == "question" { guard let opts = options, !opts.isEmpty, !opts.contains(where: { trim($0.label).isEmpty }) else { return false } }
        return true
    }
}

struct TrayConfig: Decodable {
    struct Tray: Decodable { let enabled: Bool?; let count: Int? }
    struct Stop: Decodable { let quiet_minutes: Int?; let shortcut: String? }
    let muted_until: String?; let tray: Tray?; let stop: Stop?
    var enabled: Bool { tray?.enabled ?? false }
    var count: Int { max(1, min(50, tray?.count ?? 10)) }
    var quietMinutes: Int { max(0, min(240, stop?.quiet_minutes ?? 10)) }
    var shortcut: String { let s = trim(stop?.shortcut); return s.isEmpty ? "auto" : s }
    var mutedDate: Date? { parseISO(muted_until).flatMap { $0 > Date() ? $0 : nil } }
    var muted: Bool { mutedDate != nil }
}

struct HistoryRow: Decodable { let t, status, project, title, line, message, result, app: String? }
struct StateFile: Decodable { let history: [HistoryRow]? }
struct WaitingReq: Decodable { let v: Int?; let id, t, app, session, project, title, kind, need, status: String? }
struct PlayLock: Decodable { let pid: Int32?; let id: String?; let speaking: Bool? }
struct StopFile: Decodable { let id: String?; let t: Double?; let quietUntil: String? }
struct PlaybackInfo { let speaking: Bool; let queued: Int; let quietUntil: Date?; let activePid: Int32? }

func parseISO(_ s: String?) -> Date? { s.flatMap { Lazy.isoFrac.date(from: $0) ?? Lazy.isoPlain.date(from: $0) } }
func relTime(_ iso: String?, now: Date = Date()) -> String {
    guard let d = parseISO(iso) else { return "" }
    let s = max(0, Int(now.timeIntervalSince(d)))
    return s < 45 ? "Just now" : s < 3600 ? "\(max(1, s / 60))m ago" : s < 86400 ? "\(s / 3600)h ago" : "\(s / 86400)d ago"
}

func defaultDataDir() -> String {
    if let env = ProcessInfo.processInfo.environment["HEADS_UP_HOME"], !trim(env).isEmpty { return env }
    return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/heads-up").path
}
func defaultPlaybackDir() -> String {
    if let env = ProcessInfo.processInfo.environment["HEADS_UP_RUNTIME"], !trim(env).isEmpty { return env }
    return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".headsup-playback").path
}
func resolvePlaybackPaths(_ playingArg: String?) -> (playLock: String, keysLock: String) {
    let play = trim(playingArg).isEmpty ? (defaultPlaybackDir() as NSString).appendingPathComponent("playing.lock") : trim(playingArg)
    return (play, ((play as NSString).deletingLastPathComponent as NSString).appendingPathComponent("keys.lock"))
}
func readConfig(dataDir: String, previous: TrayConfig? = nil) -> TrayConfig {
    func decode(_ name: String) -> TrayConfig? {
        (try? Data(contentsOf: URL(fileURLWithPath: dataDir).appendingPathComponent(name)))
            .flatMap { try? JSONDecoder().decode(TrayConfig.self, from: $0) }
    }
    return decode("config.json") ?? previous ?? decode("config.last-good.json") ?? TrayConfig(muted_until: nil, tray: nil, stop: nil)
}
func safeRuntimeDir(_ dir: String) -> Bool {
    var pst = stat(), st = stat()
    guard lstat((dir as NSString).deletingLastPathComponent, &pst) == 0, (pst.st_mode & S_IFMT) == S_IFDIR, pst.st_uid == getuid(), (pst.st_mode & 0o022) == 0 else { return false }
    if mkdir(dir, 0o700) != 0 && errno != EEXIST { return false }
    return lstat(dir, &st) == 0 && (st.st_mode & S_IFMT) == S_IFDIR && st.st_uid == getuid() && (st.st_mode & 0o777) == 0o700
}
func pidAlive(_ pid: Int32) -> Bool { pid > 0 && (kill(pid, 0) == 0 || errno == EPERM) }
func readRegularFile<T: Decodable>(_ path: String, as type: T.Type) -> T? {
    var st = stat()
    guard lstat(path, &st) == 0, (st.st_mode & S_IFMT) == S_IFREG, st.st_uid == getuid(),
          let d = try? Data(contentsOf: URL(fileURLWithPath: path)) else { return nil }
    return try? JSONDecoder().decode(type, from: d)
}
func stopGeneration(_ stop: StopFile?) -> String {
    if let id = stop?.id, id.count == 36, id.unicodeScalars.allSatisfy({ ($0.value >= 48 && $0.value <= 57) || ($0.value >= 97 && $0.value <= 102) || $0.value == 45 }) { return id }
    return (stop?.t).flatMap { Int64(exactly: $0).map { String($0) } } ?? "initial"
}
func readPlayback(lockPath: String, strictDir: Bool = true) -> PlaybackInfo {
    let dir = (lockPath as NSString).deletingLastPathComponent
    if strictDir && !safeRuntimeDir(dir) { return PlaybackInfo(speaking: false, queued: 0, quietUntil: nil, activePid: nil) }
    let lock = readRegularFile(lockPath, as: PlayLock.self), activePid = lock?.pid.flatMap { pidAlive($0) ? $0 : nil }
    let speaking = activePid != nil && (lock?.speaking == true || lock?.id == nil)
    let stop = readRegularFile((dir as NSString).appendingPathComponent("stop.json"), as: StopFile.self), gen = stopGeneration(stop)
    var queued = 0
    for name in (try? FileManager.default.contentsOfDirectory(atPath: dir)) ?? [] where name.hasSuffix(".pending") {
        if speaking && name == lock?.id { continue }
        let parts = name.split(separator: "_", maxSplits: 2)
        var st = stat()
        if parts.count >= 2, let pid = Int32(parts[0]), pidAlive(pid), String(parts[1]) == gen,
           lstat((dir as NSString).appendingPathComponent(name), &st) == 0, (st.st_mode & S_IFMT) == S_IFREG { queued += 1 }
    }
    if activePid != nil && !speaking && queued == 0 { queued = 1 }
    return PlaybackInfo(speaking: speaking, queued: queued, quietUntil: parseISO(stop?.quietUntil).flatMap { $0 > Date() ? $0 : nil }, activePid: activePid)
}

class PlayingWatcher {
    let lockPath: String; private var dirSrc, fileSrc: DispatchSourceFileSystemObject?; private var procSrc: DispatchSourceProcess?
    private var watchedPid: Int32 = 0; private let onChange: (PlaybackInfo) -> Void
    init(lockPath: String, onChange: @escaping (PlaybackInfo) -> Void) { self.lockPath = lockPath; self.onChange = onChange; attachDir(); attachFile(); _ = sync() }

    func attachDir() {
        guard dirSrc == nil else { return }
        let fd = open((lockPath as NSString).deletingLastPathComponent, O_EVTONLY); guard fd >= 0 else { return }
        let s = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .rename, .delete], queue: .main)
        s.setEventHandler { [weak self] in guard let self else { return }; if s.data.contains(.delete) || s.data.contains(.rename) { self.dirSrc?.cancel(); self.dirSrc = nil; self.attachDir() }; self.attachFile(); self.onChange(self.sync()) }
        s.setCancelHandler { close(fd) }; s.resume(); dirSrc = s
    }
    func attachFile() {
        guard fileSrc == nil else { return }
        let fd = open(lockPath, O_EVTONLY); guard fd >= 0 else { return }
        let s = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .extend, .rename, .delete], queue: .main)
        s.setEventHandler { [weak self] in guard let self else { return }; if s.data.contains(.delete) || s.data.contains(.rename) { self.fileSrc?.cancel(); self.fileSrc = nil; self.attachFile() }; self.onChange(self.sync()) }
        s.setCancelHandler { close(fd) }; s.resume(); fileSrc = s
    }
    @discardableResult func sync() -> PlaybackInfo {
        attachFile(); let info = readPlayback(lockPath: lockPath), cur = info.activePid ?? 0
        if cur != watchedPid {
            procSrc?.cancel(); procSrc = nil; watchedPid = cur
            if cur > 0 {
                let s = DispatchSource.makeProcessSource(identifier: cur, eventMask: .exit, queue: .main)
                s.setEventHandler { [weak self] in guard let self else { return }; self.procSrc?.cancel(); self.procSrc = nil; self.watchedPid = 0; self.onChange(self.sync()) }
                s.resume(); procSrc = s
            }
        }
        return info
    }
    func stop() { dirSrc?.cancel(); dirSrc = nil; fileSrc?.cancel(); fileSrc = nil; procSrc?.cancel(); procSrc = nil; watchedPid = 0 }
}

struct CLIRunner {
    let dataDir: String
    let nodePath, cliPath: String?

    func run(_ args: [String]) {
        let exec: String, argv: [String], cli = trim(cliPath), node = trim(nodePath)
        if !cli.isEmpty { exec = node.isEmpty ? cli : node; argv = node.isEmpty ? args : [cli] + args }
        else {
            let shim = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".local/bin/headsup").path
            if FileManager.default.fileExists(atPath: shim) { exec = "/bin/sh"; argv = [shim] + args }
            else if let root = try? String(contentsOfFile: (dataDir as NSString).appendingPathComponent("root"), encoding: .utf8) {
                let script = (trim(root) as NSString).appendingPathComponent("cli.mjs"); guard FileManager.default.fileExists(atPath: script) else { return }
                exec = "/usr/bin/env"; argv = ["node", script] + args
            } else { return }
        }
        let p = Process(); p.executableURL = URL(fileURLWithPath: exec); p.arguments = argv
        var env = ProcessInfo.processInfo.environment; env["HEADS_UP_HOME"] = dataDir
        p.environment = env; p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice; try? p.run()
    }
}

func safeAttributed(_ raw: String, pal: Palette, font: NSFont, ink: NSColor) -> NSAttributedString {
    let out = NSMutableAttributedString()
    let base: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: ink]
    let mark: [NSAttributedString.Key: Any] = [.font: NSFont.monospacedSystemFont(ofSize: max(10, font.pointSize - 1), weight: .semibold), .foregroundColor: pal.amber, .backgroundColor: pal.amberSoft]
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
            || sc.properties.generalCategory == .format || (sc.properties.generalCategory == .control && v != 0x0A && v != 0x09)
        if hidden {
            flush()
            let hex = String(format: "U+%04X", v)
            out.append(NSAttributedString(string: names[v].map { "⟨\($0) \(hex)⟩" } ?? "⟨\(hex)⟩", attributes: mark))
        } else { buf.unicodeScalars.append(sc) }
    }
    flush()
    return out
}

func fnvHex(_ s: String) -> String {
    String(format: "%016llx", s.utf8.reduce(UInt64(14695981039346656037)) { ($0 ^ UInt64($1)) &* 1099511628211 })
}

func acquireLock(_ path: String, strictDir: Bool = false) -> Int32? {
    let dir = (path as NSString).deletingLastPathComponent
    if strictDir { guard safeRuntimeDir(dir) else { return nil } }
    else { try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700]) }
    let fd = open(path, O_CREAT | O_RDWR | O_NOFOLLOW, 0o600)
    guard fd >= 0 else { return nil }
    if flock(fd, LOCK_EX | LOCK_NB) != 0 { close(fd); return nil }
    return fd
}

func emitResponse(id: String, decision: String, text: String? = nil, choices: [String]? = nil) {
    var obj: [String: Any] = ["id": id, "decision": decision]
    switch decision {
    case "accept", "decline": break
    case "change": guard let t = text, !trim(t).isEmpty else { return }; obj["text"] = t
    case "choose":
        guard let ch = choices, !ch.isEmpty else { return }
        var seen = Set<String>(); let uniq = ch.filter { seen.insert($0).inserted }
        guard !uniq.isEmpty else { return }; obj["choices"] = uniq
    default: return
    }
    guard var data = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]) else { return }
    data.append(0x0A)
    data.withUnsafeBytes { raw in
        guard let base = raw.baseAddress else { return }
        var sent = 0
        while sent < data.count {
            let n = write(STDOUT_FILENO, base.advanced(by: sent), data.count - sent)
            if n > 0 { sent += n } else if n < 0 && errno == EINTR { continue } else { break }
        }
    }
}

func watchSigTerm(_ handler: @escaping () -> Void) -> DispatchSourceSignal {
    signal(SIGTERM, SIG_IGN); let src = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    src.setEventHandler(handler: handler); src.resume(); return src
}
func watchStdinEOF(_ onEOF: @escaping () -> Void) {
    DispatchQueue.global(qos: .utility).async {
        var buf = [UInt8](repeating: 0, count: 64)
        while true { let n = read(STDIN_FILENO, &buf, buf.count); if n == 0 || (n < 0 && errno != EINTR) { DispatchQueue.main.async(execute: onEOF); return } }
    }
}
func scheduleTimer(after sec: TimeInterval, _ handler: @escaping () -> Void) -> DispatchSourceTimer {
    let t = DispatchSource.makeTimerSource(queue: .main); t.schedule(deadline: .now() + sec); t.setEventHandler(handler: handler); t.resume(); return t
}

// MARK: - Global Keyboard Shortcut (Carbon RegisterEventHotKey)

enum ShortcutSpec: Equatable {
    case off, combo(keyCode: UInt32, modifiers: UInt32, display: String), invalid(String)
    var displayText: String? { if case .combo(_, _, let d) = self { return d }; return nil }
}

func parseShortcut(_ raw: String) -> ShortcutSpec {
    let s = trim(raw).lowercased()
    if s.isEmpty || s == "auto" { return .combo(keyCode: UInt32(kVK_ANSI_Period), modifiers: UInt32(cmdKey | optionKey), display: "⌥⌘.") }
    if s == "off" { return .off }
    var parts = s.split(separator: "+", omittingEmptySubsequences: false).map { trim(String($0)) }
    if parts.count >= 2 && parts.last == "" && parts[parts.count - 2] == "" { parts.removeLast(2); parts.append("=") }
    if parts.contains("") { return .invalid("empty key in \"\(raw)\"") }

    var mods: UInt32 = 0
    var key: (UInt32, String)?
    func addMod(_ bit: Int) -> Bool { let b = UInt32(bit); guard mods & b == 0 else { return false }; mods |= b; return true }
    for tok in parts {
        switch tok {
        case "cmd", "command", "meta", "super", "⌘": if !addMod(cmdKey) { return .invalid("duplicate modifier in \"\(raw)\"") }
        case "opt", "option", "alt", "⌥": if !addMod(optionKey) { return .invalid("duplicate modifier in \"\(raw)\"") }
        case "ctrl", "control", "⌃": if !addMod(controlKey) { return .invalid("duplicate modifier in \"\(raw)\"") }
        case "shift", "⇧": if !addMod(shiftKey) { return .invalid("duplicate modifier in \"\(raw)\"") }
        default:
            guard key == nil, let found = Lazy.keyMap[tok] else { return .invalid("unrecognized key \"\(tok)\" in \"\(raw)\"") }
            key = found
        }
    }
    guard let k = key else { return .invalid("missing key in \"\(raw)\"") }
    guard (mods & UInt32(cmdKey | optionKey | controlKey)) != 0 else { return .invalid("shortcut \"\(raw)\" needs Cmd, Ctrl, or Option") }
    let disp = [(controlKey, "⌃"), (optionKey, "⌥"), (shiftKey, "⇧"), (cmdKey, "⌘")].reduce("") { $0 + ((mods & UInt32($1.0)) != 0 ? $1.1 : "") } + k.1
    return .combo(keyCode: k.0, modifiers: mods, display: disp)
}

enum HotKeyResult { case registered(String), disabled, lockedByOther, failed }

class HotKeyManager {
    private var lockFd: Int32 = -1; private var hotKeyRef: EventHotKeyRef?; private var handlerRef: EventHandlerRef?
    private var activeRaw, warnedRaw: String?; private var lastFire: TimeInterval = 0
    private let onTrigger: () -> Void; private(set) var display: String?
    init(onTrigger: @escaping () -> Void) { self.onTrigger = onTrigger }

    private func warnOnce(_ raw: String, _ msg: String) {
        guard warnedRaw != raw else { return }; warnedRaw = raw; fputs(msg + "\n", stderr); fflush(stderr)
    }
    func fire() { let now = ProcessInfo.processInfo.systemUptime; guard now - lastFire >= 0.15 else { return }; lastFire = now; onTrigger() }
    private func releaseLock() { if lockFd >= 0 { close(lockFd); lockFd = -1 } }
    func stop() {
        if let r = hotKeyRef { UnregisterEventHotKey(r); hotKeyRef = nil }
        if let h = handlerRef { RemoveEventHandler(h); handlerRef = nil }
        activeRaw = nil; display = nil; releaseLock()
    }

    @discardableResult func apply(rawShortcut: String, lockPath: String) -> HotKeyResult {
        if rawShortcut == activeRaw, let d = display { return .registered(d) }
        if let r = hotKeyRef { UnregisterEventHotKey(r); hotKeyRef = nil }; activeRaw = nil; display = nil
        switch parseShortcut(rawShortcut) {
        case .off: releaseLock(); warnedRaw = nil; return .disabled
        case .invalid(let reason): releaseLock(); warnOnce(rawShortcut, "Heads-up: invalid stop.shortcut (\(reason))."); return .failed
        case .combo(let code, let mods, let disp):
            if lockFd < 0 {
                let dir = (lockPath as NSString).deletingLastPathComponent
                guard safeRuntimeDir(dir) else { warnOnce("dir:" + dir, "Heads-up: unsafe playback runtime directory \"\(dir)\" (must be an owned 0700 directory)."); return .failed }
                guard let fd = acquireLock(lockPath, strictDir: true) else { return .lockedByOther }; lockFd = fd
            }
            if handlerRef == nil {
                var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
                let cb: EventHandlerUPP = { _, _, ud in guard let ptr = ud else { return noErr }; let mgr = Unmanaged<HotKeyManager>.fromOpaque(ptr).takeUnretainedValue(); DispatchQueue.main.async { mgr.fire() }; return noErr }
                let st = InstallEventHandler(GetApplicationEventTarget(), cb, 1, &spec, Unmanaged.passUnretained(self).toOpaque(), &handlerRef)
                if st != noErr { releaseLock(); warnOnce(rawShortcut, "Heads-up: could not watch shortcut \"\(rawShortcut)\" (status \(st))."); return .failed }
            }
            var ref: EventHotKeyRef?
            let st = RegisterEventHotKey(code, mods, EventHotKeyID(signature: OSType(0x48535550), id: 1), GetApplicationEventTarget(), OptionBits(kEventHotKeyExclusive), &ref)
            if st != noErr || ref == nil { releaseLock(); warnOnce(rawShortcut, "Heads-up: shortcut \"\(rawShortcut)\" is already taken or unavailable (status \(st))."); return .failed }
            hotKeyRef = ref; activeRaw = rawShortcut; display = disp; warnedRaw = nil; return .registered(disp)
        }
    }
}

// MARK: - AppKit Shell Primitives & Shared SwiftUI Components

class FloatingPanel: NSPanel {
    var allowKey = false
    var onEscape: (() -> Void)?
    override var canBecomeKey: Bool { allowKey }
    override var canBecomeMain: Bool { false }
    override func cancelOperation(_ sender: Any?) { if isKeyWindow { onEscape?() } }
    override func keyDown(with e: NSEvent) { if e.keyCode == 53 && isKeyWindow { onEscape?(); return }; super.keyDown(with: e) }
}

func presentPanel(frame: NSRect, view: NSView, pal: Palette, allowKey: Bool, fadeSec: TimeInterval, onEscape: @escaping () -> Void) -> FloatingPanel {
    let p = FloatingPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.level = .floating; p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
    p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = true
    p.hidesOnDeactivate = false; p.becomesKeyOnlyIfNeeded = true
    p.allowKey = allowKey; p.appearance = NSAppearance(named: pal.dark ? .darkAqua : .aqua)
    p.onEscape = onEscape; p.contentView = view
    if !pal.reduceMotion { p.alphaValue = 0 }
    p.orderFrontRegardless()
    if !pal.reduceMotion { NSAnimationContext.runAnimationGroup { $0.duration = fadeSec; p.animator().alphaValue = 1 } }
    return p
}

enum TrayIconState: Equatable { case idle, waiting, speaking(waiting: Bool), quiet }

func pingIcon(state: TrayIconState, template: Bool = true, tint: NSColor? = nil, dotTint: NSColor? = nil) -> NSImage {
    let img = NSImage(size: NSSize(width: 18, height: 18), flipped: false) { _ in
        let c = NSPoint(x: 9, y: 9), fg = tint ?? .labelColor
        if case .speaking(let hasWaiting) = state {
            let hs: [CGFloat] = [5.0, 10.5, 14.0, 9.5, 5.5], xs: [CGFloat] = [3.0, 6.0, 9.0, 12.0, 15.0]
            fg.setFill()
            for i in 0..<5 {
                let h = (hasWaiting && i == 4) ? 4.5 : hs[i], y = (hasWaiting && i == 4) ? 4.0 : (9.0 - h / 2.0)
                NSBezierPath(roundedRect: NSRect(x: xs[i] - 0.95, y: y, width: 1.9, height: h), xRadius: 0.95, yRadius: 0.95).fill()
            }
            if hasWaiting { (dotTint ?? fg).setFill(); NSBezierPath(ovalIn: NSRect(x: 12.6, y: 12.2, width: 4.4, height: 4.4)).fill() }
            return true
        }
        let hasDot = (state == .waiting), isQuiet = (state == .quiet)
        let outer = NSBezierPath()
        outer.appendArc(withCenter: c, radius: 7.2, startAngle: hasDot ? 98 : 0, endAngle: hasDot ? 350 : 360)
        outer.lineWidth = 1.35; outer.lineCapStyle = .round; fg.withAlphaComponent(isQuiet ? 0.38 : 0.55).setStroke(); outer.stroke()
        let mid = NSBezierPath(ovalIn: NSRect(x: c.x - 4.6, y: c.y - 4.6, width: 9.2, height: 9.2))
        mid.lineWidth = 1.45; fg.withAlphaComponent(isQuiet ? 0.52 : 0.90).setStroke(); mid.stroke()
        fg.withAlphaComponent(isQuiet ? 0.55 : 1.0).setFill()
        NSBezierPath(ovalIn: NSRect(x: c.x - 2.1, y: c.y - 2.1, width: 4.2, height: 4.2)).fill()
        if hasDot { (dotTint ?? fg).setFill(); NSBezierPath(ovalIn: NSRect(x: 12.1, y: 12.1, width: 4.8, height: 4.8)).fill() }
        if isQuiet {
            let slash = NSBezierPath(); slash.move(to: NSPoint(x: 3.2, y: 14.8)); slash.line(to: NSPoint(x: 14.8, y: 3.2))
            slash.lineWidth = 1.65; slash.lineCapStyle = .round; fg.setStroke(); slash.stroke()
        }
        return true
    }
    img.isTemplate = template; return img
}

class ReplyTextView: NSTextView {
    var onFocus, onSubmit, onEscape: (() -> Void)?
    var placeholder = ""; var placeholderColor = NSColor.secondaryLabelColor
    override func mouseDown(with e: NSEvent) { onFocus?(); super.mouseDown(with: e) }
    override func keyDown(with e: NSEvent) {
        if e.keyCode == 53 { onEscape?(); return }
        if e.keyCode == 36 || e.keyCode == 76 { if e.modifierFlags.contains(.shift) { insertNewline(nil) } else { onSubmit?() }; return }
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
    let pal: Palette; let placeholder: String; let ctrl: CardController

    class Coordinator: NSObject, NSTextViewDelegate {
        var parent: ReplyEditor
        init(_ p: ReplyEditor) { parent = p }
        func textDidChange(_ n: Notification) { if let tv = n.object as? NSTextView { parent.text = tv.string } }
    }
    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSScrollView {
        let sv = NSScrollView(); sv.drawsBackground = false; sv.borderType = .noBorder
        sv.hasVerticalScroller = true; sv.autohidesScrollers = true; sv.scrollerStyle = .overlay
        let tv = ReplyTextView()
        tv.font = pal.nsFont(13.5); tv.textColor = pal.ink; tv.insertionPointColor = pal.ink
        tv.drawsBackground = false; tv.isRichText = false; tv.isVerticallyResizable = true; tv.isHorizontallyResizable = false
        tv.autoresizingMask = [.width]; tv.textContainer?.widthTracksTextView = true
        tv.delegate = context.coordinator; tv.placeholder = placeholder; tv.placeholderColor = pal.ink3
        tv.setAccessibilityLabel("Reply text")
        tv.onFocus = { [weak ctrl] in ctrl?.focusReply() }; tv.onSubmit = { [weak ctrl] in ctrl?.submitReply() }; tv.onEscape = { [weak ctrl] in ctrl?.finishQuietly() }
        sv.documentView = tv; ctrl.editorView = tv; return sv
    }

    func updateNSView(_ sv: NSScrollView, context: Context) { if let tv = sv.documentView as? ReplyTextView, tv.string != text { tv.string = text } }
}

func keepTokens(_ s: String) -> String {
    s.replacingOccurrences(of: "-", with: "-\u{2060}").replacingOccurrences(of: "/", with: "/\u{2060}")
}

class NoHyphenLayoutDelegate: NSObject, NSLayoutManagerDelegate {
    static let shared = NoHyphenLayoutDelegate()
    func layoutManager(_ lm: NSLayoutManager, shouldBreakLineByWordBeforeCharacterAt charIndex: Int) -> Bool {
        guard let s = lm.textStorage?.string as NSString?, charIndex > 0, charIndex < s.length else { return true }
        let p = s.character(at: charIndex - 1)
        return p == 0x20 || p == 0x09 || p == 0x0A
    }
}

func linesBelow(_ lm: NSLayoutManager, _ tc: NSTextContainer, _ bottom: CGFloat) -> Int {
    var below = 0
    lm.enumerateLineFragments(forGlyphRange: lm.glyphRange(for: tc)) { _, used, _, _, _ in if used.maxY > bottom + 1 { below += 1 } }
    return below
}

final class EndScrollView: NSScrollView {
    var onScroll: ((Int) -> Void)?
    // Every way of scrolling moves the clip view's bounds.
    @objc func moved() {
        // Skip the empty and tiny sizes of layout; after that, what is visible is what counts.
        guard window != nil, contentView.bounds.height > 40, contentView.bounds.width > 200,
              let tv = documentView as? NSTextView, let lm = tv.layoutManager, let tc = tv.textContainer else { return }
        lm.ensureLayout(for: tc)
        let below = linesBelow(lm, tc, contentView.bounds.maxY)
        DispatchQueue.main.async { self.onScroll?(below) }
    }
}

struct DetailTextView: NSViewRepresentable {
    let attributed: NSAttributedString; let overflows: Bool; let a11y: String; let onScroll: (Int) -> Void
    func makeNSView(context: Context) -> NSScrollView {
        let sv = EndScrollView(); sv.onScroll = onScroll; sv.drawsBackground = false; sv.borderType = .noBorder
        sv.hasVerticalScroller = overflows; sv.autohidesScrollers = true; sv.scrollerStyle = .overlay
        let tv = NSTextView(); tv.drawsBackground = false; tv.isEditable = false; tv.isSelectable = true
        tv.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        tv.isVerticallyResizable = true; tv.isHorizontallyResizable = false; tv.autoresizingMask = [.width]
        tv.textContainerInset = .zero; tv.textContainer?.lineFragmentPadding = 0; tv.textContainer?.widthTracksTextView = true
        tv.layoutManager?.delegate = NoHyphenLayoutDelegate.shared; tv.setAccessibilityLabel(a11y)
        tv.textStorage?.setAttributedString(attributed); sv.documentView = tv
        sv.contentView.postsBoundsChangedNotifications = true
        NotificationCenter.default.addObserver(sv, selector: #selector(EndScrollView.moved), name: NSView.boundsDidChangeNotification, object: sv.contentView)
        return sv
    }
    func updateNSView(_ sv: NSScrollView, context: Context) {
        if let tv = sv.documentView as? NSTextView, tv.attributedString() != attributed { tv.textStorage?.setAttributedString(attributed) }
    }
}

struct GlassMaterial: NSViewRepresentable {
    let dark: Bool
    func makeNSView(context: Context) -> NSVisualEffectView { let v = NSVisualEffectView(); v.blendingMode = .behindWindow; v.material = dark ? .hudWindow : .popover; v.state = .active; return v }
    func updateNSView(_ v: NSVisualEffectView, context: Context) {}
}

struct GlassContainer<Content: View>: View {
    let pal: Palette; let offscreen: Bool; var accentWash = false
    @ViewBuilder let content: () -> Content
    var body: some View {
        ZStack(alignment: .top) {
            if !offscreen && !pal.reduceTrans { GlassMaterial(dark: pal.dark) }
            LinearGradient(colors: [pal.cardTop.su, pal.cardBot.su], startPoint: .top, endPoint: .bottom)
            if accentWash {
                LinearGradient(stops: [.init(color: pal.accA.withAlphaComponent(pal.dark ? 0.16 : 0.13).su, location: 0), .init(color: pal.accB.withAlphaComponent(pal.dark ? 0.06 : 0.04).su, location: 0.45), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom).frame(height: 120)
            }
            if !pal.reduceTrans {
                LinearGradient(colors: [(pal.dark ? rgb(0xFFF6EE, 0.14) : rgb(0xFFFFFF, 0.56)).su, .clear], startPoint: .top, endPoint: .bottom).frame(height: 68)
            }
            content()
        }
        .clipShape(RoundedRectangle(cornerRadius: kRadius, style: .continuous))
        .overlay {
            if !pal.reduceTrans {
                RoundedRectangle(cornerRadius: kRadius - 1, style: .continuous)
                    .strokeBorder(LinearGradient(stops: [.init(color: pal.topEdge.su, location: 0), .init(color: pal.topEdge.withAlphaComponent(pal.dark ? 0.10 : 0.30).su, location: 0.38), .init(color: (pal.dark ? rgb(0xFFF6EE, 0.05) : rgb(0xFFFFFF, 0.22)).su, location: 1)], startPoint: .top, endPoint: .bottom), lineWidth: 1)
                    .padding(1)
                RoundedRectangle(cornerRadius: kRadius, style: .continuous).strokeBorder(pal.edge.su, lineWidth: 1)
            } else if !pal.dark {
                RoundedRectangle(cornerRadius: kRadius, style: .continuous).strokeBorder(pal.edge.su, lineWidth: 1)
            }
        }
    }
}

extension View {
    func recessedWell(_ pal: Palette, radius: CGFloat = 14) -> some View {
        background { let s = RoundedRectangle(cornerRadius: radius, style: .continuous); s.fill(pal.quiet.su).overlay { s.strokeBorder((pal.dark ? rgb(0xFFF6EE, 0.09) : rgb(0x0F173C, 0.08)).su, lineWidth: 1) } }
    }
    func liftedCard(_ pal: Palette, fill: NSColor? = nil, radius: CGFloat = 13, shadowR: CGFloat = 4) -> some View {
        background {
            let s = RoundedRectangle(cornerRadius: radius, style: .continuous)
            s.fill((fill ?? pal.waiting).su).overlay {
                if !pal.reduceTrans { s.strokeBorder(LinearGradient(colors: [(pal.dark ? rgb(0xFFF6EE, 0.16) : rgb(0xFFFFFF, 0.88)).su, pal.edge.su], startPoint: .top, endPoint: .bottom), lineWidth: 1) }
                else if !pal.dark { s.strokeBorder(pal.edge.su, lineWidth: 1) }
            }.shadow(color: Color.black.opacity(pal.dark ? 0.22 : 0), radius: shadowR, x: 0, y: 2)
        }
    }
}

struct ActionPill: View {
    enum Kind { case primary, quiet }
    let title: String; let kind: Kind; let pal: Palette; var fillWidth = false; var stopGlyph = false
    let action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if stopGlyph { RoundedRectangle(cornerRadius: 2, style: .continuous).fill(kind == .primary ? pal.onAcc.su : pal.ink.su).frame(width: 8, height: 8) }
                Text(title).lineLimit(1)
            }
            .font(pal.uiFont(13, .semibold)).foregroundColor(kind == .primary ? pal.onAcc.su : pal.ink.su)
            .padding(.horizontal, 16)
            .frame(minWidth: fillWidth ? nil : 80, maxWidth: fillWidth ? .infinity : nil, minHeight: ceil(35 * pal.scale))
            .fixedSize(horizontal: !fillWidth, vertical: true)
            .background {
                if kind == .primary {
                    Capsule().fill(pal.accentGrad)
                        .overlay { if !pal.dark { Capsule().strokeBorder(LinearGradient(colors: [Color.white.opacity(0.38), .clear], startPoint: .top, endPoint: .bottom), lineWidth: 1) } }
                        .overlay(Capsule().fill(Color.white.opacity(hovered ? 0.08 : 0)))
                        .shadow(color: pal.dark ? Color.black.opacity(0.32) : pal.accA.withAlphaComponent(0.24).su, radius: pal.dark ? 5 : 7, x: 0, y: pal.dark ? 2 : 3.5)
                } else {
                    ZStack {
                        if !pal.dark || !pal.reduceTrans { Capsule().fill(pal.edge.su) }
                        Capsule().fill((hovered ? pal.btnHover : pal.btnQuiet).su).padding((!pal.dark || !pal.reduceTrans) ? 1 : 0)
                    }
                    .shadow(color: Color.black.opacity(pal.dark ? 0.22 : 0), radius: 3, x: 0, y: 1.5)
                }
            }
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
    }
}

// MARK: - Mode 1: Popup Card (SwiftUI Content + AppKit Panel & Safety)

struct DetailInfo { let nsAttributed: NSAttributedString; let contentHeight, scrollHeight: CGFloat; let overflows, shownWhole, leftToRight: Bool }

func cardScreen() -> NSScreen? { NSScreen.screens.first { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) } ?? NSScreen.main ?? NSScreen.screens.first }

class CardController: NSObject, ObservableObject {
    let payload: CardPayload; let pal: Palette; let cli: CLIRunner; let offscreen: Bool
    let detailInfo: DetailInfo?; let effectiveAccept: Bool
    @Published var moreLines = 0; @Published var endSeen = true; @Published var replyOpen: Bool; @Published var replyText = ""; @Published var picked: Set<Int> = []; @Published var voiceStopped = false

    var panel: FloatingPanel?; var hosting: NSHostingView<CardContentView>?; var editorView: NSTextView?
    var shownAt: TimeInterval = 0; var lockFd: Int32 = -1; var answered = false
    private let duration: TimeInterval
    private var deadlineTimer, stopBadgeTimer: DispatchSourceTimer?; private var sigSrc: DispatchSourceSignal?
    private var guardMonitor: Any?; private var blockedPress = false

    var acceptOffLineShown: Bool { !replyOpen && (payload.kind == "permission" || payload.kind == "plan" || payload.isConfirm) && !effectiveAccept }
    var actionDecisions: [String] {
        let raw = (payload.buttons?.isEmpty == false) ? payload.buttons!.map { $0.lowercased() }
            : payload.isConfirm ? ["accept", "decline"]
            : payload.kind == "permission" ? ["accept", "decline", "change"]
            : payload.kind == "plan" ? (payload.decline == true ? ["accept", "decline", "change"] : ["accept", "change"]) : []
        return raw.filter { $0 != "accept" || effectiveAccept }
    }
    var acceptOn: Bool { effectiveAccept && endSeen }
    var offHint: String? {
        if acceptOffLineShown {
            return payload.isConfirm ? "Cannot confirm: full details could not be displayed."
                : (payload.detailComplete == false || detailInfo?.shownWhole == false) ? "Accept is hidden because the full details cannot be shown here."
                : "Accept is off. Turn it on in Settings."
        }
        return !replyOpen && effectiveAccept && !endSeen ? "Scroll to the end to accept" : nil
    }
    func scrolled(_ below: Int) {
        moreLines = below
        if below == 0 && !endSeen { endSeen = true; DispatchQueue.main.async { self.resizePanel() } }
    }
    var buttonTitles: [String] {
        if replyOpen && !payload.isConfirm { return payload.kind == "text" ? ["Send"] : ["Send", "Back"] }
        if payload.kind == "question" { return payload.multi == true ? ["Send"] : [] }
        return actionDecisions.compactMap { $0 == "accept" ? (payload.isConfirm ? "Allow" : "Accept") : $0 == "decline" ? (payload.isConfirm ? "Not now" : "Decline") : ($0 == "change" && !payload.isConfirm) ? "Change" : nil }
    }

    init(_ payload: CardPayload, cli: CLIRunner, offscreen: Bool, reduceTrans: Bool? = nil, openChange: Bool) {
        self.payload = payload; let pal = Palette.resolve(payload.theme, reduceTrans: offscreen ? (reduceTrans ?? false) : nil); self.pal = pal; self.cli = cli; self.offscreen = offscreen
        self.replyOpen = payload.kind == "text" || (!payload.isConfirm && openChange)
        self.duration = min(kMaxLife, max(0.05, payload.seconds ?? 60))
        if let raw = payload.detail, !trim(raw).isEmpty {
            // Scroll bars that are always on (usual with a mouse) narrow the text.
            let bar = NSScroller.preferredScrollerStyle == .legacy ? NSScroller.scrollerWidth(for: .regular, scrollerStyle: .legacy) : 0
            let textW = kCardW - 75 - bar, clipped = raw.count > kMaxDetailChars
            let prose = payload.isConfirm || payload.kind == "text" || payload.kind == "plan"
            let shown = clipped ? String(raw.prefix(kMaxDetailChars)) + "\n… [too long to show in full]" : raw
            let nsAttr = NSMutableAttributedString(attributedString: safeAttributed(shown, pal: pal, font: prose ? pal.nsFont(13) : pal.nsMono(12), ink: payload.isConfirm ? pal.ink2 : pal.ink))
            let ps = NSMutableParagraphStyle(); ps.lineBreakMode = .byWordWrapping; ps.hyphenationFactor = 0; ps.lineSpacing = prose ? 2.5 : 1.5
            // A wrapped line must not start at the left edge, where the labels are.
            if payload.kind == "permission" || payload.kind == "plan" { ps.headIndent = 14 }
            // A command reads left to right whatever letters it holds.
            if payload.kind == "permission" {
                ps.baseWritingDirection = .leftToRight
                nsAttr.addAttribute(.writingDirection, value: [NSWritingDirection.leftToRight.rawValue | NSWritingDirectionFormatType.override.rawValue], range: NSRange(location: 0, length: nsAttr.length))
            }
            nsAttr.addAttribute(.paragraphStyle, value: ps, range: NSRange(location: 0, length: nsAttr.length))
            let ts = NSTextStorage(attributedString: nsAttr), lm = NSLayoutManager(), tc = NSTextContainer(size: NSSize(width: textW, height: kMaxDetailLayoutH + 500))
            tc.lineFragmentPadding = 0; lm.delegate = NoHyphenLayoutDelegate.shared; lm.addTextContainer(tc); ts.addLayoutManager(lm); lm.ensureLayout(for: tc)
            let rawH = ceil(lm.usedRect(for: tc).height) + 4
            let whole = !clipped && rawH <= kMaxDetailLayoutH, ch = min(rawH, kMaxDetailLayoutH), maxH = min(320 * pal.scale, (cardScreen()?.visibleFrame.height ?? 800) * 0.4)
            let box = min(max(ceil(22 * pal.scale), ch), maxH)
            var levels = [UInt8](repeating: 0, count: lm.numberOfGlyphs)
            _ = lm.getGlyphs(in: NSRange(location: 0, length: levels.count), glyphs: nil, properties: nil, characterIndexes: nil, bidiLevels: &levels)
            self.detailInfo = DetailInfo(nsAttributed: nsAttr, contentHeight: ch, scrollHeight: box, overflows: ch > maxH || !whole, shownWhole: whole, leftToRight: levels.allSatisfy { $0 % 2 == 0 })
            let below = linesBelow(lm, tc, box); _moreLines = Published(initialValue: below); _endSeen = Published(initialValue: below == 0)
            self.effectiveAccept = payload.acceptRequested && whole
        } else { self.detailInfo = nil; self.effectiveAccept = payload.acceptRequested }
        super.init()
    }

    func guardReady() -> Bool { shownAt == 0 || ProcessInfo.processInfo.systemUptime - shownAt >= kGuardSec }
    func guardedDecision(_ d: String, text: String? = nil, choices: [String]? = nil) { if guardReady() { finishDecision(d, text: text, choices: choices) } }
    func stopVoice() {
        guard guardReady() else { return }
        cli.run(["stop"]); voiceStopped = true; stopBadgeTimer?.cancel()
        stopBadgeTimer = scheduleTimer(after: 1.6) { [weak self] in self?.voiceStopped = false }
    }
    private func teardown() {
        deadlineTimer?.cancel(); stopBadgeTimer?.cancel(); sigSrc?.cancel()
        if let m = guardMonitor { NSEvent.removeMonitor(m); guardMonitor = nil }
        if lockFd >= 0 { close(lockFd); lockFd = -1 }; panel?.orderOut(nil)
    }
    func finishQuietly() { guard !answered else { return }; answered = true; teardown(); exit(0) }
    func finishDecision(_ d: String, text: String? = nil, choices: [String]? = nil) {
        if d == "accept", !acceptOn { return }
        guard !answered else { return }; answered = true; teardown(); emitResponse(id: payload.cleanId, decision: d, text: text, choices: choices); exit(0)
    }

    func openReply() { guard !payload.isConfirm, guardReady() else { return }; replyOpen = true; resizePanel(); DispatchQueue.main.async { self.focusReply() } }
    func closeReply() { guard guardReady() else { return }; replyOpen = false; resizePanel() }
    func focusReply() {
        guard let p = panel, let tv = editorView else { return }
        p.allowKey = true; NSApp.activate(ignoringOtherApps: true); p.makeKey(); p.makeFirstResponder(tv)
    }
    func submitReply() { guard guardReady() else { return }; let t = trim(replyText); if !t.isEmpty { finishDecision("change", text: t) } }

    func makeHostView() -> NSHostingView<CardContentView> {
        let hv = NSHostingView(rootView: CardContentView(ctrl: self))
        hv.appearance = NSAppearance(named: pal.dark ? .darkAqua : .aqua)
        hv.frame = NSRect(origin: .zero, size: NSSize(width: kCardW, height: ceil(hv.fittingSize.height)))
        hv.layoutSubtreeIfNeeded(); hosting = hv; return hv
    }

    private func resizePanel() {
        guard let p = panel, let hv = hosting else { return }
        hv.layoutSubtreeIfNeeded(); let h = ceil(hv.fittingSize.height)
        p.setFrame(NSRect(x: p.frame.origin.x, y: max((p.screen?.visibleFrame.minY ?? 12) + 12, p.frame.maxY - h), width: kCardW, height: h), display: true, animate: !pal.reduceMotion)
    }
    func start(showWindow: Bool, inspectUI: Bool) {
        sigSrc = watchSigTerm { [weak self] in self?.finishQuietly() }
        watchStdinEOF { [weak self] in self?.finishQuietly() }
        deadlineTimer = scheduleTimer(after: duration) { [weak self] in self?.finishQuietly() }
        let hv = makeHostView()
        if showWindow {
            let scr = cardScreen()
            let vis = scr?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
            let oy = max(vis.minY + 12, vis.maxY - 12 - CGFloat(max(0, payload.slot ?? 0)) * (hv.frame.height + 12) - hv.frame.height)
            shownAt = ProcessInfo.processInfo.systemUptime
            panel = presentPanel(frame: NSRect(x: vis.maxX - kCardW - 16, y: oy, width: kCardW, height: hv.frame.height), view: hv, pal: pal, allowKey: false, fadeSec: 0.14) { [weak self] in self?.finishQuietly() }
            guardMonitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .leftMouseUp]) { [weak self] ev in
                guard let self, ev.window === self.panel else { return ev }
                if ev.type == .leftMouseDown { self.blockedPress = (ProcessInfo.processInfo.systemUptime - self.shownAt) < kGuardSec; return self.blockedPress ? nil : ev }
                if ev.type == .leftMouseUp && self.blockedPress { self.blockedPress = false; return nil }
                return ev
            }
        }
        if inspectUI {
            var meta: [String: Any] = [
                "moreLines": moreLines, "acceptOn": acceptOn, "hint": offHint ?? "", "leftToRight": detailInfo?.leftToRight ?? true,
                "kind": payload.kind, "acceptShown": effectiveAccept, "detailWhole": detailInfo?.shownWhole ?? true,
                "acceptOffLine": acceptOffLineShown, "buttons": buttonTitles, "stopControl": !payload.isConfirm,
                "readyMs": Int(round((ProcessInfo.processInfo.systemUptime - kStartUptime) * 1000))
            ]
            if !showWindow && CommandLine.arguments.contains("--scroll-end") {
                // For the offscreen test: scroll the real text box to its end, as a person would.
                func find(_ v: NSView) -> EndScrollView? { (v as? EndScrollView) ?? v.subviews.lazy.compactMap(find).first }
                let window = NSWindow(contentRect: hv.frame, styleMask: .borderless, backing: .buffered, defer: false)
                window.contentView = hv; hv.layoutSubtreeIfNeeded(); RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.1))
                if let sv = find(hv), let text = sv.documentView as? NSTextView {
                    func state() -> [Double] { [sv.contentView.bounds.minY, sv.contentView.bounds.height, text.frame.minY, text.frame.height, sv.contentView.isFlipped ? 1 : 0].map { Double($0) } }
                    meta["before"] = state(); text.sizeToFit(); meta["sized"] = state()
                    text.scrollRangeToVisible(NSRange(location: text.string.utf16.count, length: 0)); meta["end"] = state()
                }
                RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.2))
                meta["onAtEnd"] = acceptOn
            }
            if let d = try? JSONSerialization.data(withJSONObject: meta, options: [.sortedKeys]), let s = String(data: d, encoding: .utf8) { fputs(s + "\n", stderr); fflush(stderr) }
        }
    }
}

struct CardContentView: View {
    @ObservedObject var ctrl: CardController
    @State private var closeHovered = false; @State private var stopHovered = false
    private var pal: Palette { ctrl.pal }; private var p: CardPayload { ctrl.payload }

    var body: some View {
        GlassContainer(pal: pal, offscreen: ctrl.offscreen, accentWash: p.isConfirm) {
            VStack(alignment: .leading, spacing: 12) {
                if p.isConfirm { confirmHeaderRow } else { agentHeaderRow }
                askSection
                if let info = ctrl.detailInfo { detailBox(info) }
                if p.kind == "question", let opts = p.options { optionsSection(opts) }
                if ctrl.replyOpen { replyBox }
                actionsSection
                if let msg = ctrl.offHint {
                    Text(msg).font(pal.uiFont(12)).foregroundColor(pal.ink3.su).fixedSize(horizontal: false, vertical: true)
                }
            }.padding(.horizontal, 20).padding(.top, 16).padding(.bottom, 18)
        }
        .frame(width: kCardW).accessibilityElement(children: .contain)
        .accessibilityLabel(p.isConfirm ? "Heads-up settings confirmation" : "\(appName(p.app)) \(alertLabel(p.kind))")
    }

    private var confirmHeaderRow: some View {
        HStack(spacing: 10) {
            ZStack { RoundedRectangle(cornerRadius: 8, style: .continuous).fill(pal.accentGrad); Image(nsImage: pingIcon(state: .idle, template: false, tint: pal.onAcc)).frame(width: 16, height: 16) }
                .frame(width: 28, height: 28).shadow(color: pal.dark ? Color.black.opacity(0.35) : pal.accA.withAlphaComponent(0.28).su, radius: 5, x: 0, y: 2).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text("Heads-up").font(pal.uiFont(13.5, .semibold)).foregroundColor(pal.ink.su)
                Text("Settings confirmation").font(pal.uiFont(11.5, .medium)).foregroundColor(pal.ink3.su)
            }
            Spacer(minLength: 6); closeButton
        }
    }

    private var agentHeaderRow: some View {
        let meta = NSMutableAttributedString(string: appName(p.app), attributes: [.font: pal.nsFont(12, .semibold), .foregroundColor: pal.ink2])
        meta.append(NSAttributedString(string: " · \(alertLabel(p.kind))", attributes: [.font: pal.nsFont(12, .medium), .foregroundColor: pal.ink3]))
        let proj = trim(p.project)
        if !proj.isEmpty { meta.append(NSAttributedString(string: " · \(proj)", attributes: [.font: pal.nsFont(12), .foregroundColor: pal.ink3])) }
        return HStack(spacing: 6) {
            Text(AttributedString(meta)).lineLimit(1).truncationMode(.tail)
            Spacer(minLength: 6)
            Button { ctrl.stopVoice() } label: {
                HStack(spacing: 4) {
                    RoundedRectangle(cornerRadius: 1.5, style: .continuous).fill((ctrl.voiceStopped ? pal.amber : pal.ink2).su).frame(width: 6.5, height: 6.5)
                    Text(ctrl.voiceStopped ? "Stopped" : "Stop").lineLimit(1)
                }
                .font(pal.uiFont(11.5, .medium)).foregroundColor((ctrl.voiceStopped ? pal.amber : pal.ink2).su)
                .padding(.horizontal, 9).frame(height: 24).fixedSize()
                .background {
                    let bg = ctrl.voiceStopped ? pal.amberSoft : (stopHovered ? pal.btnHover : pal.btnQuiet)
                    Capsule().fill(bg.su).overlay { if !pal.dark && !ctrl.voiceStopped { Capsule().strokeBorder(pal.edge.su, lineWidth: 1) } }
                }
            }
            .buttonStyle(.plain).onHover { stopHovered = $0 }.accessibilityLabel("Stop speaking without answering")
            closeButton
        }
    }

    private var closeButton: some View {
        Button { if ctrl.guardReady() { ctrl.finishQuietly() } } label: {
            Text("×").font(pal.uiFont(15, .medium)).foregroundColor(pal.ink2.su).frame(width: 24, height: 24)
                .background(Circle().fill(closeHovered ? (pal.dark ? pal.btnQuiet : pal.quiet).su : .clear))
        }.buttonStyle(.plain).onHover { closeHovered = $0 }.accessibilityLabel("Dismiss")
    }

    private var askSection: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(AttributedString(safeAttributed(p.cleanAsk, pal: pal, font: pal.nsFont(p.isConfirm ? 16.5 : 16, .semibold), ink: pal.ink))).fixedSize(horizontal: false, vertical: true)
            let title = trim(p.title)
            if !p.isConfirm && !title.isEmpty && title != p.cleanAsk { Text(title).font(pal.uiFont(12.5)).foregroundColor(pal.ink3.su).fixedSize(horizontal: false, vertical: true) }
        }
    }

    private func detailBox(_ info: DetailInfo) -> some View {
        let cwd = p.isConfirm ? "" : trim(p.cwd), hasFoot = info.overflows || !cwd.isEmpty
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 6) {
                DetailTextView(attributed: info.nsAttributed, overflows: info.overflows, a11y: p.isConfirm ? "Confirmation details" : "Command details") { [weak ctrl] in ctrl?.scrolled($0) }
                    .frame(height: info.scrollHeight)
                if info.overflows {
                    RoundedRectangle(cornerRadius: 1.5, style: .continuous).fill(pal.ink3.withAlphaComponent(0.38).su)
                        .frame(width: 3, height: max(24, info.scrollHeight * (info.scrollHeight / max(info.scrollHeight, info.contentHeight))))
                }
            }
            if hasFoot {
                Rectangle().fill(pal.divider.su).frame(height: 1)
                VStack(alignment: .leading, spacing: 4) {
                    if info.overflows { Text(!info.shownWhole ? "Too long to show whole" : ctrl.moreLines == 0 ? "End" : "\(ctrl.moreLines) more line\(ctrl.moreLines == 1 ? "" : "s")").font(pal.uiFont(11, .medium)).foregroundColor(pal.amber.su).lineLimit(1).fixedSize() }
                    if !cwd.isEmpty { folderLines(cwd) }
                }
            }
        }.padding(.horizontal, 13).padding(.top, 12).padding(.bottom, hasFoot ? 9 : 12).recessedWell(pal)
    }

    // Three lines and nothing cut: a long folder gets smaller type.
    private func folderLines(_ cwd: String) -> some View {
        let per = max(48, (cwd.count + 2) / 3)
        let lines: [String] = stride(from: 0, to: cwd.count, by: per).map { "\u{200E}\u{202D}\(cwd.dropFirst($0).prefix(per))\u{202C}" }
        return Text(verbatim: lines.joined(separator: "\n")).font(pal.uiMono(min(11, floor(340 / (CGFloat(per) * 0.62))))).foregroundColor(pal.ink3.su).fixedSize(horizontal: false, vertical: true)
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
            if !ctrl.replyOpen { OptionRow(label: "Something else", desc: nil, multi: false, other: true, selected: false, pal: pal) { ctrl.openReply() } }
        }
    }

    private var replyBox: some View {
        ReplyEditor(text: $ctrl.replyText, pal: pal, placeholder: p.kind == "text" ? "Write your reply…" : "Tell the agent what to change…", ctrl: ctrl)
            .frame(height: ceil(64 * pal.scale)).padding(.horizontal, 9).padding(.vertical, 7).recessedWell(pal)
    }

    @ViewBuilder
    private var actionsSection: some View {
        if ctrl.replyOpen && !p.isConfirm {
            HStack(spacing: 8) {
                ActionPill(title: "Send", kind: .primary, pal: pal) { ctrl.submitReply() }
                if p.kind != "text" { ActionPill(title: "Back", kind: .quiet, pal: pal) { ctrl.closeReply() } }
                Spacer(minLength: 4)
                Text("Return sends · ⇧Return line").font(pal.uiFont(10.5)).foregroundColor(pal.ink3.su).lineLimit(1)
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
        } else if !ctrl.actionDecisions.isEmpty {
            HStack(spacing: 8) {
                ForEach(Array(ctrl.actionDecisions.enumerated()), id: \.offset) { _, dec in
                    if dec == "accept" { ActionPill(title: p.isConfirm ? "Allow" : "Accept", kind: .primary, pal: pal) { ctrl.guardedDecision("accept") }.disabled(!ctrl.acceptOn).opacity(ctrl.acceptOn ? 1 : 0.4) }
                    else if dec == "decline" { ActionPill(title: p.isConfirm ? "Not now" : "Decline", kind: .quiet, pal: pal) { ctrl.guardedDecision("decline") } }
                    else if dec == "change" && !p.isConfirm { ActionPill(title: "Change", kind: .quiet, pal: pal) { ctrl.openReply() } }
                }; Spacer(minLength: 0)
            }
        }
    }
}

struct OptionRow: View {
    let label: String; let desc: String?; let multi, other, selected: Bool; let pal: Palette; let action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                if multi && !other {
                    ZStack {
                        RoundedRectangle(cornerRadius: 5, style: .continuous).fill(selected ? AnyShapeStyle(pal.accentGrad) : AnyShapeStyle((pal.dark ? pal.quiet : pal.btnQuiet).su))
                        if selected { Text("✓").font(.system(size: 11, weight: .bold)).foregroundColor(pal.onAcc.su) }
                        else { RoundedRectangle(cornerRadius: 5, style: .continuous).strokeBorder(pal.ink3.withAlphaComponent(0.45).su, lineWidth: 1.2) }
                    }.frame(width: 16, height: 16)
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text(label).font(pal.uiFont(13.5, other ? .medium : .semibold)).foregroundColor(other ? pal.ink2.su : pal.ink.su).fixedSize(horizontal: false, vertical: true)
                    if let d = desc, !d.isEmpty { Text(d).font(pal.uiFont(12)).foregroundColor(pal.ink2.su).fixedSize(horizontal: false, vertical: true) }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 14).padding(.vertical, 9).frame(minHeight: 38, alignment: .leading)
            .background {
                let fill = selected ? (pal.dark ? rgb(0xB48CFF, 0.20) : rgb(0x3E3EC8, 0.13)) : (hovered ? pal.rowHover : pal.row)
                let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
                let border = selected ? pal.accA.withAlphaComponent(pal.dark ? 0.45 : 0.35) : pal.edge
                shape.fill(fill.su).overlay { if !pal.dark || !pal.reduceTrans || selected { shape.strokeBorder(border.su, lineWidth: 1) } }
                    .shadow(color: Color.black.opacity(pal.dark ? 0.22 : 0), radius: 3, x: 0, y: 1.5)
            }
        }
        .buttonStyle(.plain).onHover { hovered = $0 }.accessibilityElement(children: .combine)
        .accessibilityAddTraits(multi && !other && selected ? [.isButton, .isSelected] : .isButton)
    }
}

// MARK: - Mode 2: Menu Bar Tray (AppKit Status Item + Lazy SwiftUI Panel)

struct TraySnap {
    let cfg: TrayConfig; let speaking: Bool; let queued: Int; let quietUntil: Date?
    let waiting: [WaitingReq]; let history: [HistoryRow]; let shortcutDisplay: String?
    var iconState: TrayIconState { speaking ? .speaking(waiting: !waiting.isEmpty || queued > 0) : (!waiting.isEmpty || queued > 0) ? .waiting : quietUntil != nil ? .quiet : .idle }
    var activeStop: Bool { speaking || queued > 0 }
}

struct TrayContentView: View {
    let snap: TraySnap; let pal: Palette; let offscreen: Bool; let onAction: ([String], Bool) -> Void

    var body: some View {
        GlassContainer(pal: pal, offscreen: offscreen) {
            VStack(alignment: .leading, spacing: 12) {
                headerRow
                if snap.activeStop { stopBar }
                if let until = snap.quietUntil { quietBanner(until) }
                listSection
                Rectangle().fill(pal.divider.su).frame(height: 1)
                footerRow
            }.padding(.horizontal, 18).padding(.vertical, 15)
        }.frame(width: kTrayW).accessibilityElement(children: .contain).accessibilityLabel("Heads-up alerts")
    }

    private var headerRow: some View {
        let stText = snap.speaking ? (snap.queued > 0 ? "Speaking · +\(snap.queued)" : "Speaking")
            : snap.queued > 0 ? "\(snap.queued) queued" : !snap.waiting.isEmpty ? "\(snap.waiting.count) waiting"
            : snap.quietUntil != nil ? "Quiet" : "Ready"
        let amberTone = !snap.speaking && (snap.queued > 0 || !snap.waiting.isEmpty || snap.quietUntil != nil)
        let badgeFg = snap.speaking ? pal.onAcc : (amberTone ? pal.amber : pal.ink2)
        return HStack(spacing: 8) {
            Image(nsImage: pingIcon(state: snap.iconState, template: false, tint: snap.speaking ? pal.accA : pal.ink, dotTint: pal.amber)).frame(width: 18, height: 18).accessibilityHidden(true)
            Text("Heads-up").font(pal.uiFont(15, .semibold)).foregroundColor(pal.ink.su)
            Spacer()
            Text(stText).font(pal.uiFont(11.5, .semibold)).foregroundColor(badgeFg.su).padding(.horizontal, 9).padding(.vertical, 3)
                .background { if snap.speaking { Capsule().fill(pal.accentGrad) } else { Capsule().fill((amberTone ? pal.amberSoft : pal.quiet).su) } }
        }
    }

    private var stopBar: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 7) {
                if snap.speaking { HStack(spacing: 2) { ForEach([6.0, 11.0, 8.0, 12.0, 5.0], id: \.self) { h in Capsule().fill(pal.accentGrad).frame(width: 2.2, height: h) } }.frame(height: 12) }
                else { Circle().fill(pal.amber.su).frame(width: 7, height: 7) }
                Text(snap.speaking ? (snap.queued > 0 ? "Speaking now · \(snap.queued) more queued" : "Speaking now") : "Preparing \(snap.queued == 1 ? "an alert" : "\(snap.queued) alerts")").font(pal.uiFont(12.5, .semibold)).foregroundColor(pal.ink.su)
                Spacer()
                if let sc = snap.shortcutDisplay { Text(sc).font(pal.uiFont(11, .medium)).foregroundColor(pal.ink3.su) }
            }
            HStack(spacing: 8) {
                ActionPill(title: "Stop", kind: .primary, pal: pal, fillWidth: true, stopGlyph: true) { onAction(["stop"], false) }
                if snap.cfg.quietMinutes > 0 { ActionPill(title: "Quiet for \(snap.cfg.quietMinutes) min", kind: .quiet, pal: pal) { onAction(["stop", "--quiet"], false) } }
            }
        }.padding(11).liftedCard(pal, radius: 15, shadowR: 5)
    }

    private func quietBanner(_ until: Date) -> some View {
        HStack(spacing: 10) {
            Circle().fill(pal.amber.su).frame(width: 7, height: 7)
            VStack(alignment: .leading, spacing: 1) {
                Text("Quiet until \(Lazy.clockFmt.string(from: until))").font(pal.uiFont(12.5, .semibold)).foregroundColor(pal.ink.su)
                Text("Alerts are paused").font(pal.uiFont(11.5)).foregroundColor(pal.ink2.su)
            }
            Spacer(minLength: 4)
            ActionPill(title: "Resume", kind: .quiet, pal: pal) { onAction(["unmute"], false) }
        }.padding(.horizontal, 12).padding(.vertical, 9)
            .background {
                let s = RoundedRectangle(cornerRadius: 14, style: .continuous)
                s.fill(pal.amberSoft.su).overlay { s.strokeBorder(pal.amber.withAlphaComponent(pal.dark ? 0.24 : 0.20).su, lineWidth: 1) }
            }
    }

    @ViewBuilder
    private var listSection: some View {
        if snap.waiting.isEmpty && snap.history.isEmpty {
            VStack(spacing: 6) {
                Text("No recent alerts").font(pal.uiFont(14, .semibold)).foregroundColor(pal.ink.su)
                Text("Alerts appear here as your coding agents finish or ask for input.").font(pal.uiFont(12.5)).foregroundColor(pal.ink2.su).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            }.frame(maxWidth: .infinity).padding(.horizontal, 18).padding(.vertical, 22).recessedWell(pal)
        } else {
            let content = VStack(alignment: .leading, spacing: 10) {
                if !snap.waiting.isEmpty { waitingSection }
                if !snap.history.isEmpty { historySection }
            }
            if offscreen { content } else { ScrollView(.vertical, showsIndicators: true) { content }.frame(maxHeight: 420) }
        }
    }

    private func rowHeader(_ dotSize: CGFloat, _ dotColor: Color, _ title: String, _ font: Font, _ color: Color, _ ago: String) -> some View {
        HStack(spacing: 7) {
            Circle().fill(dotColor).frame(width: dotSize, height: dotSize)
            Text(title).font(font).foregroundColor(color).lineLimit(1).truncationMode(.tail)
            Spacer(minLength: 4)
            Text(ago).font(pal.uiFont(11)).foregroundColor(pal.ink3.su).fixedSize()
        }
    }

    private var waitingSection: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Waiting for you").font(pal.uiFont(11.5, .semibold)).foregroundColor(pal.amber.su)
                Spacer(); Text("Answer in the agent").font(pal.uiFont(11)).foregroundColor(pal.ink3.su)
            }.padding(.horizontal, 2)
            ForEach(Array(snap.waiting.enumerated()), id: \.offset) { _, w in
                let proj = trim(w.project), ago = relTime(w.t), need = trim(w.need ?? w.title)
                let top = proj.isEmpty ? "\(appName(w.app)) · \(alertLabel(w.kind))" : "\(appName(w.app)) · \(alertLabel(w.kind)) · \(proj)"
                VStack(alignment: .leading, spacing: 3) {
                    rowHeader(7, pal.amber.su, top, pal.uiFont(12, .semibold), pal.ink.su, ago)
                    if !need.isEmpty { Text(keepTokens(need)).font(pal.uiFont(12)).foregroundColor(pal.ink2.su).lineLimit(2).fixedSize(horizontal: false, vertical: true).padding(.leading, 14) }
                }.padding(.horizontal, 11).padding(.vertical, 9).liftedCard(pal)
                .accessibilityElement(children: .combine).accessibilityLabel("Waiting: \(top). \(need) \(ago)")
            }
        }
    }

    private var historySection: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Recent alerts").font(pal.uiFont(11.5, .semibold)).foregroundColor(pal.ink2.su).padding(.horizontal, 2).padding(.bottom, 2)
            ForEach(Array(snap.history.enumerated()), id: \.offset) { idx, h in
                let dim = h.result == "skipped" || h.result == "stopped", ago = relTime(h.t)
                let head = "\(appName(h.app)) · \(alertLabel(h.status))"
                let detail = [trim(h.project), trim(h.line ?? h.message ?? h.title)].filter { !$0.isEmpty }.joined(separator: " · ")
                let dotColor = dim ? pal.ink3.withAlphaComponent(0.55) : (pal.dark ? pal.ink2 : pal.accA)
                VStack(alignment: .leading, spacing: 2) {
                    rowHeader(5, dotColor.su, head, pal.uiFont(12.5, dim ? .regular : .medium), (dim ? pal.ink2 : pal.ink).su, ago)
                    if !detail.isEmpty { Text(detail).font(pal.uiFont(11.5)).foregroundColor(pal.ink3.su).lineLimit(1).truncationMode(.tail).padding(.leading, 12) }
                }.padding(.horizontal, 4).padding(.vertical, 5).accessibilityElement(children: .combine).accessibilityLabel("\(head). \(detail). \(ago)")
                if idx < snap.history.count - 1 { Rectangle().fill(pal.divider.su).frame(height: 1).padding(.leading, 16) }
            }
        }
    }

    private var footerRow: some View {
        let showQuiet = !snap.activeStop && snap.quietUntil == nil && snap.cfg.quietMinutes > 0
        let hint = (snap.speaking || snap.queued > 0) ? "Option-click icon to stop"
            : showQuiet ? (snap.shortcutDisplay.map { "Stop \($0)" } ?? "Option-click to stop")
            : (snap.shortcutDisplay.map { "Stop shortcut \($0)" } ?? "Option-click icon to stop")
        return HStack(spacing: 8) {
            Text(hint).font(pal.uiFont(11.5)).foregroundColor(pal.ink3.su).lineLimit(1).truncationMode(.tail)
            Spacer(minLength: 4)
            if showQuiet { ActionPill(title: "Quiet for \(snap.cfg.quietMinutes) min", kind: .quiet, pal: pal) { onAction(["stop", "--quiet"], false) } }
            ActionPill(title: "Settings", kind: .quiet, pal: pal) { onAction(["settings"], true) }
        }
    }
}

class TrayController: NSObject {
    let dataDir, playLockPath, keysLockPath: String; let explicitPlay: Bool; let cli: CLIRunner; let theme: String?
    var lockFd: Int32 = -1; var item: NSStatusItem?; var panel: FloatingPanel?; var inspectIcons = false
    private var hotKey: HotKeyManager!; private var playWatcher: PlayingWatcher?
    private var watchers: [String: DispatchSourceFileSystemObject] = [:]
    private var lastConfig: TrayConfig?
    private var muteTimer, keyRetryTimer, requestSweepTimer: DispatchSourceTimer?; private var sigSrc: DispatchSourceSignal?
    private var monitor: Any?; private var reloadJob: DispatchWorkItem?; private var lastIconState: TrayIconState?

    init(_ dataDir: String, _ playingArg: String?, _ cli: CLIRunner, _ theme: String?) {
        let paths = resolvePlaybackPaths(playingArg)
        self.dataDir = dataDir; self.playLockPath = paths.playLock; self.keysLockPath = paths.keysLock
        self.explicitPlay = !trim(playingArg).isEmpty; self.cli = cli; self.theme = theme; super.init()
        self.hotKey = HotKeyManager { [weak self] in self?.cli.run(["stop"]) }
    }

    func loadSnap(forRender: Bool = false, includeHistory: Bool = true) -> TraySnap {
        let base = URL(fileURLWithPath: dataDir), cfg = readConfig(dataDir: dataDir, previous: lastConfig)
        lastConfig = cfg
        let hist: [HistoryRow] = includeHistory ? Array(((try? Data(contentsOf: base.appendingPathComponent("state.json"))).flatMap { try? JSONDecoder().decode(StateFile.self, from: $0) }?.history ?? [])
            .sorted { (parseISO($0.t) ?? .distantPast) > (parseISO($1.t) ?? .distantPast) }.prefix(cfg.count)) : []
        var wait: [WaitingReq] = []; let now = Date()
        if let files = try? FileManager.default.contentsOfDirectory(at: base.appendingPathComponent("requests"), includingPropertiesForKeys: nil) {
            for f in files where f.pathExtension == "json" {
                if let d = try? Data(contentsOf: f), let r = try? JSONDecoder().decode(WaitingReq.self, from: d),
                   r.v == 1, r.status == "waiting", let t = parseISO(r.t), now.timeIntervalSince(t) < 12 * 3600 { wait.append(r) }
            }
        }
        wait.sort { (parseISO($0.t) ?? .distantPast) > (parseISO($1.t) ?? .distantPast) }
        let pb = readPlayback(lockPath: playLockPath, strictDir: true)
        let quietUntil = [cfg.mutedDate, pb.quietUntil].compactMap { $0 }.max()
        return TraySnap(cfg: cfg, speaking: pb.speaking, queued: pb.queued, quietUntil: quietUntil, waiting: wait, history: hist,
                        shortcutDisplay: forRender ? parseShortcut(cfg.shortcut).displayText : hotKey.display)
    }

    func makeHostView(_ snap: TraySnap, _ pal: Palette, offscreen: Bool) -> NSHostingView<TrayContentView> {
        let hv = NSHostingView(rootView: TrayContentView(snap: snap, pal: pal, offscreen: offscreen) { [weak self] args, close in
            self?.cli.run(args); if close { self?.closePanel() } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self?.reload() } }
        })
        hv.appearance = NSAppearance(named: pal.dark ? .darkAqua : .aqua)
        hv.frame = NSRect(origin: .zero, size: NSSize(width: kTrayW, height: ceil(hv.fittingSize.height))); return hv
    }

    private func syncHotKey(_ cfg: TrayConfig) {
        keyRetryTimer?.cancel(); keyRetryTimer = nil
        if case .lockedByOther = hotKey.apply(rawShortcut: cfg.shortcut, lockPath: keysLockPath) {
            keyRetryTimer = scheduleTimer(after: kKeysLingerSec + 1.0) { [weak self] in guard let self else { return }; self.syncHotKey(readConfig(dataDir: self.dataDir, previous: self.lastConfig)) }
        }
    }

    private func syncMuteTimer(_ until: Date?) {
        muteTimer?.cancel(); muteTimer = nil
        if let u = until { muteTimer = scheduleTimer(after: max(0.5, u.timeIntervalSinceNow + 0.5)) { [weak self] in self?.reload() } }
    }

    private func syncRequests(_ waiting: Bool) {
        if !waiting { requestSweepTimer?.cancel(); requestSweepTimer = nil; return }
        guard requestSweepTimer == nil else { return }
        requestSweepTimer = scheduleTimer(after: 5) { [weak self] in
            guard let self else { return }
            self.requestSweepTimer = nil
            self.cli.run(["tray", "prune"])
            self.scheduleReload()
        }
    }

    private func updateStatusButton(_ snap: TraySnap) {
        let st = snap.iconState
        if st != lastIconState || (item != nil && item?.button?.image == nil) {
            lastIconState = st
            if inspectIcons {
                let tag: String = { switch st { case .speaking: return "speaking"; case .waiting: return "waiting"; case .quiet: return "quiet"; case .idle: return "idle" } }()
                fputs("icon:\(tag)\n", stderr); fflush(stderr)
            }
            item?.button?.image = pingIcon(state: st, template: true)
            let label = snap.speaking ? "Heads-up: speaking" : snap.queued > 0 ? "Heads-up: \(snap.queued) queued" : !snap.waiting.isEmpty ? "Heads-up: \(snap.waiting.count) waiting" : snap.quietUntil != nil ? "Heads-up: quiet" : "Heads-up alerts"
            item?.button?.setAccessibilityLabel(label)
        }
    }

    func start(headless: Bool, inspect: Bool = false) {
        guard let fd = acquireLock((dataDir as NSString).appendingPathComponent("tray.lock")) else { exit(0) }
        lockFd = fd; inspectIcons = headless && inspect
        let snap = loadSnap(includeHistory: false); if !snap.cfg.enabled { exit(0) }
        sigSrc = watchSigTerm { [weak self] in self?.shutdown() }
        syncHotKey(snap.cfg); syncMuteTimer(snap.quietUntil); syncRequests(!snap.waiting.isEmpty)
        playWatcher = PlayingWatcher(lockPath: playLockPath) { [weak self] _ in self?.scheduleReload() }
        if !headless {
            let si = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
            si.button?.sendAction(on: [.leftMouseUp, .rightMouseUp])
            si.button?.target = self; si.button?.action = #selector(statusItemClicked(_:))
            si.button?.toolTip = "Heads-up (Option-click or right-click to stop)"
            item = si
        }
        updateStatusButton(snap); attachWatchers()
    }

    private func shutdown() {
        hotKey.stop(); playWatcher?.stop(); muteTimer?.cancel(); keyRetryTimer?.cancel(); requestSweepTimer?.cancel()
        if lockFd >= 0 { close(lockFd); lockFd = -1 }; exit(0)
    }

    private func scheduleReload() {
        reloadJob?.cancel()
        let job = DispatchWorkItem { [weak self] in self?.reload() }
        reloadJob = job; DispatchQueue.main.asyncAfter(deadline: .now() + 0.12, execute: job)
    }

    private func attachWatchers() {
        let targets = [("dir", dataDir), ("req", (dataDir as NSString).appendingPathComponent("requests")), ("cfg", (dataDir as NSString).appendingPathComponent("config.json")), ("st", (dataDir as NSString).appendingPathComponent("state.json"))]
        for (key, path) in targets where watchers[key] == nil && FileManager.default.fileExists(atPath: path) {
            let fd = open(path, O_EVTONLY); guard fd >= 0 else { continue }
            let s = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .rename, .delete, .extend], queue: .main)
            s.setEventHandler { [weak self] in
                guard let self else { return }
                if s.data.contains(.delete) || s.data.contains(.rename) { self.watchers[key]?.cancel(); self.watchers[key] = nil }
                self.scheduleReload()
            }
            s.setCancelHandler { close(fd) }; s.resume(); watchers[key] = s
        }
    }

    private func reload() {
        attachWatchers(); playWatcher?.attachDir(); _ = playWatcher?.sync()
        let isOpen = panel?.isVisible == true
        let snap = loadSnap(includeHistory: isOpen); if !snap.cfg.enabled { shutdown() }
        syncHotKey(snap.cfg); syncMuteTimer(snap.quietUntil); syncRequests(!snap.waiting.isEmpty); updateStatusButton(snap)
        if isOpen, let p = panel {
            let hv = makeHostView(snap, Palette.resolve(theme), offscreen: false)
            p.contentView = hv; p.setFrame(NSRect(x: p.frame.origin.x, y: p.frame.maxY - hv.frame.height, width: kTrayW, height: hv.frame.height), display: true)
        }
    }

    @objc private func statusItemClicked(_ sender: Any?) {
        if let ev = NSApp.currentEvent {
            let isRight = ev.type == .rightMouseUp || ev.type == .rightMouseDown || (ev.type == .leftMouseUp && ev.modifierFlags.contains(.control))
            if isRight || ev.modifierFlags.contains(.option) {
                cli.run(["stop"]); DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in self?.reload() }; return
            }
        }
        togglePanel()
    }

    private func togglePanel() {
        if let p = panel, p.isVisible { closePanel(); return }
        let snap = loadSnap(), pal = Palette.resolve(theme), hv = makeHostView(snap, pal, offscreen: false)
        updateStatusButton(snap)
        let anchor = item?.button?.window?.frame ?? NSRect(x: 900, y: 800, width: 28, height: 24)
        let vis = (item?.button?.window?.screen ?? NSScreen.main)?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
        let x = min(vis.maxX - kTrayW - 10, max(vis.minX + 10, anchor.midX - kTrayW / 2))
        panel = presentPanel(frame: NSRect(x: x, y: anchor.minY - hv.frame.height - 6, width: kTrayW, height: hv.frame.height), view: hv, pal: pal, allowKey: true, fadeSec: 0.12) { [weak self] in self?.closePanel() }
        monitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in self?.closePanel() }
    }

    private func closePanel() {
        if let m = monitor { NSEvent.removeMonitor(m); monitor = nil }
        panel?.contentView = nil; panel?.orderOut(nil); panel = nil
    }
}

// MARK: - Offscreen PNG Renderer & Entry Point

struct RenderBackdrop<Content: View>: View {
    let dark: Bool; let icon: NSImage?; let content: Content
    private func orb(_ hex: UInt32, _ a: CGFloat, _ cx: CGFloat, _ cy: CGFloat, _ r: CGFloat) -> some View {
        RadialGradient(stops: [.init(color: rgb(hex, a).su, location: 0), .init(color: rgb(hex, a * 0.56).su, location: 0.42), .init(color: rgb(hex, a * 0.14).su, location: 0.76), .init(color: .clear, location: 1)], center: UnitPoint(x: cx, y: cy), startRadius: 0, endRadius: r)
    }
    var body: some View {
        content
            .shadow(color: (dark ? Color.black.opacity(0.62) : rgb(0x1E2963, 0.24).su), radius: 24, x: 0, y: 14)
            .shadow(color: (dark ? Color.black.opacity(0.36) : rgb(0x1E2963, 0.10).su), radius: 5, x: 0, y: 2)
            .padding(.top, icon != nil ? 42 : 34).padding(.horizontal, 34).padding(.bottom, 34)
            .background {
                ZStack {
                    LinearGradient(colors: dark ? [rgb(0x130D11).su, rgb(0x23131C).su, rgb(0x19100D).su] : [rgb(0xCED9FD).su, rgb(0xE8DAFC).su, rgb(0xCBEAF9).su], startPoint: .topLeading, endPoint: .bottomTrailing)
                    orb(dark ? 0xF43F5E : 0x4F46E5, dark ? 0.74 : 0.62, 0.16, 0.18, 280)
                    orb(dark ? 0xA855F7 : 0x0EA5E9, dark ? 0.70 : 0.60, 0.84, 0.24, 270)
                    orb(dark ? 0xF97316 : 0xEC4899, dark ? 0.64 : 0.54, 0.78, 0.78, 260)
                    orb(dark ? 0xEAB308 : 0x8B5CF6, dark ? 0.50 : 0.52, 0.18, 0.82, 250)
                    orb(dark ? 0xD946EF : 0xF59E0B, dark ? 0.44 : 0.42, 0.52, 0.50, 220)
                }
            }
            .overlay(alignment: .top) {
                if let ic = icon {
                    HStack { Spacer(); Image(nsImage: ic).frame(width: 18, height: 18).padding(.trailing, 54) }
                        .frame(height: 26).background((dark ? rgb(0x181414, 0.68) : rgb(0xFFFFFF, 0.58)).su)
                }
            }.clipped()
    }
}

func renderOffscreen<V: View>(_ content: V, dark: Bool, outPath: String, icon: NSImage? = nil) {
    let hv = NSHostingView(rootView: RenderBackdrop(dark: dark, icon: icon, content: content))
    hv.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    let sz = hv.fittingSize; hv.frame = NSRect(origin: .zero, size: NSSize(width: ceil(sz.width), height: ceil(sz.height))); hv.layoutSubtreeIfNeeded()
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(hv.bounds.width) * 2, pixelsHigh: Int(hv.bounds.height) * 2, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    rep.size = hv.bounds.size; hv.cacheDisplay(in: hv.bounds, to: rep)
    if let png = rep.representation(using: .png, properties: [:]) {
        let u = URL(fileURLWithPath: outPath); try? FileManager.default.createDirectory(at: u.deletingLastPathComponent(), withIntermediateDirectories: true); try? png.write(to: u)
    }
}

func readStdinLine() -> Data? {
    var bytes: [UInt8] = [], ch: UInt8 = 0
    while true {
        let n = read(STDIN_FILENO, &ch, 1)
        if n == 1 { if ch == 0x0A { break }; bytes.append(ch); if bytes.count > 1_000_000 { return nil } }
        else if n == 0 { break } else if errno != EINTR { return nil }
    }
    return bytes.isEmpty ? nil : Data(bytes)
}
func argVal(_ args: [String], _ flag: String) -> String? { args.firstIndex(of: flag).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil } }

let args = Array(CommandLine.arguments.dropFirst())
let mode = args.first ?? ""
let renderOut = argVal(args, "--render"), headless = args.contains("--headless"), inspectUI = args.contains("--inspect-ui")
let themeArg = argVal(args, "--theme"), openChange = args.contains("--open-change"), forceSolid = args.contains("--reduce-transparency")
let dataDir = argVal(args, "--data") ?? defaultDataDir()
let cliRunner = CLIRunner(dataDir: dataDir, nodePath: argVal(args, "--node"), cliPath: argVal(args, "--cli"))

let app = NSApplication.shared
app.setActivationPolicy((renderOut != nil || headless || mode == "keys") ? .prohibited : .accessory)

if mode == "card" {
    let line = readStdinLine()
    guard let raw = line, let payload = try? JSONDecoder().decode(CardPayload.self, from: raw), payload.valid() else { exit(0) }
    let ctrl = CardController(payload, cli: cliRunner, offscreen: renderOut != nil, reduceTrans: forceSolid, openChange: openChange)
    if let out = renderOut { renderOffscreen(CardContentView(ctrl: ctrl), dark: ctrl.pal.dark, outPath: out); exit(0) }
    let lock = (NSTemporaryDirectory() as NSString).appendingPathComponent("headsup-cards/\(fnvHex(payload.cleanId)).lock")
    guard let fd = acquireLock(lock) else { exit(0) }
    ctrl.lockFd = fd; ctrl.start(showWindow: !headless, inspectUI: headless && inspectUI)
#if HEADSUP_TEST
    if headless, let action = argVal(args, "--test-action") {
        DispatchQueue.main.async {
            switch action {
            case "accept", "decline": ctrl.guardedDecision(action); ctrl.finishQuietly()
            case "change": ctrl.openReply(); ctrl.replyText = "Use the sample file."; ctrl.submitReply()
            default: break
            }
        }
    }
#endif
    app.run()
} else if mode == "tray" {
    guard argVal(args, "--data") != nil else { fputs("Missing --data\n", stderr); exit(2) }
    let ctrl = TrayController(dataDir, argVal(args, "--playing"), cliRunner, themeArg)
    if let out = renderOut {
        let snap = ctrl.loadSnap(forRender: true), pal = Palette.resolve(themeArg, reduceTrans: forceSolid)
        let view = TrayContentView(snap: snap, pal: pal, offscreen: true) { _, _ in }
        renderOffscreen(view, dark: pal.dark, outPath: out, icon: pingIcon(state: snap.iconState, template: false, tint: pal.ink, dotTint: pal.amber))
        exit(0)
    }
    ctrl.start(headless: headless, inspect: inspectUI); app.run()
} else if mode == "keys" {
    let linger = max(0.05, argVal(args, "--linger").flatMap(Double.init) ?? kKeysLingerSec)
    let paths = resolvePlaybackPaths(argVal(args, "--playing"))
    let hk = HotKeyManager { cliRunner.run(["stop"]) }
    var lastConfig: TrayConfig?
    func syncKeys() {
        let cfg = readConfig(dataDir: dataDir, previous: lastConfig)
        lastConfig = cfg
        let raw = argVal(args, "--shortcut") ?? cfg.shortcut
        guard case .registered = hk.apply(rawShortcut: raw, lockPath: paths.keysLock) else { hk.stop(); exit(0) }
    }
    syncKeys()
    let configFD = open(dataDir, O_EVTONLY)
    let configWatcher = configFD >= 0 ? DispatchSource.makeFileSystemObjectSource(fileDescriptor: configFD, eventMask: .write, queue: .main) : nil
    configWatcher?.setEventHandler(handler: syncKeys)
    configWatcher?.setCancelHandler { close(configFD) }
    configWatcher?.resume()
    var stdinClosed = false, lingerTimer: DispatchSourceTimer?
    var pw: PlayingWatcher!
    func syncLinger(_ pb: PlaybackInfo) {
        guard stdinClosed else { return }
        pw.attachDir()
        if pb.activePid != nil || pb.queued > 0 { lingerTimer?.cancel(); lingerTimer = nil }
        else if lingerTimer == nil { lingerTimer = scheduleTimer(after: linger) { pw.stop(); hk.stop(); exit(0) } }
    }
    pw = PlayingWatcher(lockPath: paths.playLock) { pb in syncLinger(pb) }
    let sigSrc = watchSigTerm { pw.stop(); hk.stop(); exit(0) }
    withExtendedLifetime((hk, pw, sigSrc, configWatcher)) {
        watchStdinEOF { stdinClosed = true; syncLinger(pw.sync()) }
        app.run()
    }
} else {
    fputs("Usage: headsup-tray card | tray --data <dir> --node <path> --cli <path> | keys --node <path> --cli <path> [--playing <path>]\n", stderr)
    exit(2)
}
