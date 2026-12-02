import Foundation

@main
struct DesktopRenderPolicyTests {
    static func main() throws {
        var checks = 0
        func check(_ condition: Bool, _ message: String) {
            precondition(condition, message)
            checks += 1
        }
        var policy = DesktopRenderPolicy()
        func budget(_ lowPower: Bool = false, _ thermal: ProcessInfo.ThermalState = .nominal) -> DesktopRenderPolicy.Budget {
            policy.budget(mode: .automatic, onBattery: false, systemLowPower: lowPower, thermal: thermal)
        }
        check(budget() == .init(paused: false, fps: 30, interactionFPS: 30), "normal use keeps smooth animation")
        check(budget(false, .fair).fps == 30, "fair thermal state keeps the normal budget")
        check(budget(true).fps == 24, "system Low Power Mode uses the 24 fps budget")
        check(budget(false, .serious).fps == 15, "serious thermal pressure limits animation")
        check(budget(false, .critical).fps == 10, "critical thermal pressure uses the smallest budget")
        check(budget(true, .critical).fps == 10, "critical thermal pressure wins over Low Power Mode")

        for mode in [DesktopRenderPolicy.Mode.automatic, .standard, .lowPower] {
            for onBattery in [false, true] {
                let expected = mode == .lowPower ? 15 : (mode == .automatic && onBattery ? 24 : 30)
                check(policy.budget(mode: mode, onBattery: onBattery, systemLowPower: false, thermal: .nominal).fps == expected,
                      "each energy mode chooses its AC and battery frame budget")
                check(policy.budget(mode: mode, onBattery: onBattery, systemLowPower: true, thermal: .nominal).fps == min(expected, 24),
                      "system Low Power Mode also limits manually selected standard mode")
                check(policy.budget(mode: mode, onBattery: onBattery, systemLowPower: false, thermal: .serious).fps == 15,
                      "serious thermal pressure applies to every mode and source")
                check(policy.budget(mode: mode, onBattery: onBattery, systemLowPower: true, thermal: .critical).fps == 10,
                      "critical thermal pressure is the strictest frame budget")
                for systemLowPower in [false, true] {
                    check(policy.budget(mode: mode, onBattery: onBattery, systemLowPower: systemLowPower, thermal: .nominal).interactionFPS == (mode == .lowPower ? 15 : 30),
                          "dragging and talking retain 30 fps while respecting the manual low-power cap")
                    check(policy.budget(mode: mode, onBattery: onBattery, systemLowPower: systemLowPower, thermal: .serious).interactionFPS == 15,
                          "interaction cannot bypass serious thermal pressure")
                    check(policy.budget(mode: mode, onBattery: onBattery, systemLowPower: systemLowPower, thermal: .critical).interactionFPS == 10,
                          "interaction cannot bypass critical thermal pressure")
                }
            }
        }
        let suiteName = "MikuDesktopRenderPolicyTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }
        check(DesktopRenderPolicy.storedMode(defaults: defaults) == .automatic, "a new installation follows its power source")
        for mode in [DesktopRenderPolicy.Mode.automatic, .standard, .lowPower] {
            defaults.set(mode.rawValue, forKey: DesktopRenderPolicy.defaultsKey)
            check(DesktopRenderPolicy.storedMode(defaults: defaults) == mode, "the stored mode survives a settings read")
        }
        defaults.set("unsupported", forKey: DesktopRenderPolicy.defaultsKey)
        check(DesktopRenderPolicy.storedMode(defaults: defaults) == .automatic, "unknown modes safely use automatic scheduling")
        defaults.set(42, forKey: DesktopRenderPolicy.defaultsKey)
        check(DesktopRenderPolicy.storedMode(defaults: defaults) == .automatic, "malformed modes safely use automatic scheduling")

        policy.receive(.screensSleep)
        check(budget().paused, "a sleeping display pauses rendering")
        for mode in [DesktopRenderPolicy.Mode.automatic, .standard, .lowPower] {
            let paused = policy.budget(mode: mode, onBattery: true, systemLowPower: true, thermal: .nominal)
            check(paused.paused && paused.interactionFPS == (mode == .lowPower ? 15 : 30),
                  "a higher interaction budget never clears the display sleep pause")
        }
        policy.receive(.sessionInactive)
        policy.receive(.screensWake)
        check(budget().paused, "a lit display cannot resume another inactive session")
        policy.receive(.sessionActive)
        check(!budget().paused, "returning to the active session resumes rendering")

        policy.receive(.systemSleep)
        policy.receive(.screensSleep)
        policy.receive(.systemWake)
        check(budget().paused, "system wake alone keeps a sleeping display paused")
        policy.receive(.screensWake)
        check(budget(true).fps == 24 && !budget(true).paused, "wake retains the current power budget")
        policy.receive(.sessionInactive)
        policy.receive(.systemSleep)
        policy.receive(.sessionActive)
        check(budget().paused, "an active-session event cannot override system sleep")
        policy.receive(.systemWake)
        check(budget() == .init(paused: false, fps: 30, interactionFPS: 30), "all awake conditions restore the normal budget")

        for near in [false, true] {
            for dragging in [false, true] {
                check(DesktopRenderPolicy.pointerInterval(interactive: false, pageReady: true, paused: false, nearCharacter: near, dragging: dragging) == nil,
                      "interaction disabled stops polling, including an old drag")
                check(DesktopRenderPolicy.pointerInterval(interactive: true, pageReady: false, paused: false, nearCharacter: near, dragging: dragging) == nil,
                      "a page reload stops polling")
                check(DesktopRenderPolicy.pointerInterval(interactive: true, pageReady: true, paused: true, nearCharacter: near, dragging: dragging) == nil,
                      "sleep stops polling even near the character")
            }
        }
        let far = DesktopRenderPolicy.pointerInterval(interactive: true, pageReady: true, paused: false, nearCharacter: false, dragging: false)
        let near = DesktopRenderPolicy.pointerInterval(interactive: true, pageReady: true, paused: false, nearCharacter: true, dragging: false)
        let drag = DesktopRenderPolicy.pointerInterval(interactive: true, pageReady: true, paused: false, nearCharacter: false, dragging: true)
        check(far == 0.2, "far-away cursors still get checked for movement and approaching Miku")
        check(near == 1.0 / 30.0, "nearby cursors retain the interactive rate")
        check(drag == near, "dragging remains responsive outside the character bounds")
        check(budget().payload["paused"] as? Bool == false && budget().payload["fps"] as? Int == 30
              && budget().payload["interactionFPS"] as? Int == 30,
              "the page receives a Boolean pause and numeric idle and interaction budgets")
        print("DesktopRenderPolicy: \(checks) checks passed")
    }
}
