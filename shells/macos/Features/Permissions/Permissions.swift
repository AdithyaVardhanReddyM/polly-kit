import AppKit
import ApplicationServices
import AVFoundation
import CoreGraphics
import KitCore

/// The macOS privacy permissions the shell's features need. Each is asked for only when its
/// feature is first used (Screen Recording at the first capture, Accessibility at the first
/// read, the microphone when the page first records), never all at once.
@MainActor
enum Permissions {
    static var screenRecording: Bool { CGPreflightScreenCaptureAccess() }
    static var accessibility: Bool { AXIsProcessTrusted() }
    static var inputMonitoring: Bool { CGPreflightListenEventAccess() }
    static var microphone: AVAuthorizationStatus { AVCaptureDevice.authorizationStatus(for: .audio) }

    /// Kinds asked this launch. A refused permission must not pull System Settings to the front
    /// at every use: each kind asks once per launch, and the page can ask again on a click.
    private static var askedThisLaunch: Set<PermissionKind> = []

    /// Each kind as the page shows it: "granted", "ask" (the system prompt will show) or
    /// "settings" (refused, or asked before: only System Settings can change it now).
    static func snapshot() -> [PermissionKind: String] {
        func state(_ granted: Bool, _ kind: PermissionKind) -> String {
            granted ? "granted" : (UserDefaults.standard.bool(forKey: promptedKey(kind)) ? "settings" : "ask")
        }
        let mic = switch microphone {
        case .authorized: "granted"
        case .notDetermined: "ask"
        default: "settings"
        }
        return [
            .microphone: mic,
            .screenRecording: state(screenRecording, .screenRecording),
            .accessibility: state(accessibility, .accessibility),
            .inputMonitoring: state(inputMonitoring, .inputMonitoring),
        ]
    }

    /// The system prompt the first time; after that the right pane of System Settings and the
    /// drag-helper guide (macOS shows each prompt only once). `byFeature` is a feature's first
    /// use (a capture, a read): that asks at most once per launch. A click on the page's Allow
    /// button always asks.
    static func request(_ kind: PermissionKind, byFeature: Bool = false) async {
        guard snapshot()[kind] != "granted" else { return }
        let firstThisLaunch = askedThisLaunch.insert(kind).inserted
        if byFeature && !firstThisLaunch { return }
        let first = !UserDefaults.standard.bool(forKey: promptedKey(kind))
        UserDefaults.standard.set(true, forKey: promptedKey(kind))
        if first {
            // The system prompt. Let the user answer it before sending them to Settings.
            switch kind {
            case .microphone: _ = await AVCaptureDevice.requestAccess(for: .audio)
            case .screenRecording: _ = CGRequestScreenCaptureAccess()
            case .accessibility: _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary)
            case .inputMonitoring: _ = CGRequestListenEventAccess()
            }
            return
        }
        if kind == .microphone && microphone == .notDetermined {
            _ = await AVCaptureDevice.requestAccess(for: .audio)
            return
        }
        openSettings(kind)
        PermissionGuide.shared.show(kind: kind)
    }

    static func openSettings(_ kind: PermissionKind) {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(pane(kind))") {
            NSWorkspace.shared.open(url)
        }
    }

    static func pane(_ kind: PermissionKind) -> String {
        switch kind {
        case .microphone: "Privacy_Microphone"
        case .screenRecording: "Privacy_ScreenCapture"
        case .accessibility: "Privacy_Accessibility"
        case .inputMonitoring: "Privacy_ListenEvent"
        }
    }

    private static func promptedKey(_ kind: PermissionKind) -> String { "app.permissions.prompted.\(kind.rawValue)" }
}
