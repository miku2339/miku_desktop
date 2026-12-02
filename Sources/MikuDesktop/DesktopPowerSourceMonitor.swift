import Foundation
import IOKit.ps

final class DesktopPowerSourceMonitor {
    private var source: CFRunLoopSource?
    private var lastOnBattery = false
    private let onChange: () -> Void

    static var isOnBattery: Bool {
        guard let snapshot = IOPSCopyPowerSourcesInfo()?.takeRetainedValue(),
              let source = IOPSGetProvidingPowerSourceType(snapshot)?.takeUnretainedValue() else { return false }
        return source as String == kIOPSBatteryPowerValue
    }

    init(onChange: @escaping () -> Void) {
        self.onChange = onChange
        source = IOPSNotificationCreateRunLoopSource({ context in
            guard let context else { return }
            let monitor = Unmanaged<DesktopPowerSourceMonitor>.fromOpaque(context).takeUnretainedValue()
            let onBattery = DesktopPowerSourceMonitor.isOnBattery
            // Battery percentage changes also arrive here; only a source change needs a new budget.
            guard onBattery != monitor.lastOnBattery else { return }
            monitor.lastOnBattery = onBattery
            monitor.onChange()
        }, Unmanaged.passUnretained(self).toOpaque())?.takeRetainedValue()
        lastOnBattery = Self.isOnBattery
        if let source { CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes) }
    }

    deinit {
        if let source {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes)
            CFRunLoopSourceInvalidate(source)
        }
    }
}
