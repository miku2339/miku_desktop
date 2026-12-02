import Foundation

extension Notification.Name {
    static let mikuDesktopEnergyModeChanged = Notification.Name("mikuDesktopEnergyModeChanged")
}

struct DesktopRenderPolicy {
    static let defaultsKey = "desktopEnergyMode"

    enum Mode: String {
        case automatic, standard, lowPower
    }

    struct Budget: Equatable {
        let paused: Bool
        let fps: Int
        let interactionFPS: Int

        var payload: [String: Any] { ["paused": paused, "fps": fps, "interactionFPS": interactionFPS] }
    }

    enum Event {
        case screensSleep, screensWake, systemSleep, systemWake, sessionInactive, sessionActive
    }

    private var screensAsleep = false
    private var systemAsleep = false
    private var sessionActive = true

    mutating func receive(_ event: Event) {
        switch event {
        case .screensSleep: screensAsleep = true
        case .screensWake: screensAsleep = false
        case .systemSleep: systemAsleep = true
        case .systemWake: systemAsleep = false
        case .sessionInactive: sessionActive = false
        case .sessionActive: sessionActive = true
        }
    }

    static func storedMode(defaults: UserDefaults = .standard) -> Mode {
        Mode(rawValue: defaults.string(forKey: defaultsKey) ?? "") ?? .automatic
    }

    func budget(mode: Mode, onBattery: Bool, systemLowPower: Bool, thermal: ProcessInfo.ThermalState) -> Budget {
        var fps: Int
        switch mode {
        case .automatic: fps = onBattery ? 24 : 30
        case .standard: fps = 30
        case .lowPower: fps = 15
        }
        if systemLowPower { fps = min(fps, 24) }
        let interactionFPS: Int
        switch thermal {
        case .critical: interactionFPS = 10
        case .serious: interactionFPS = 15
        default: interactionFPS = mode == .lowPower ? 15 : 30
        }
        return Budget(paused: screensAsleep || systemAsleep || !sessionActive, fps: min(fps, interactionFPS), interactionFPS: interactionFPS)
    }

    static func pointerInterval(interactive: Bool, pageReady: Bool, paused: Bool, nearCharacter: Bool, dragging: Bool) -> TimeInterval? {
        guard interactive, pageReady, !paused else { return nil }
        return nearCharacter || dragging ? 1.0 / 30.0 : 1.0 / 5.0
    }
}
