import UIKit

/// Native screen wake lock backed by `UIApplication.shared.isIdleTimerDisabled`.
@MainActor
final class WakeLockService {
    func setEnabled(_ enabled: Bool) -> [String: Any] {
        UIApplication.shared.isIdleTimerDisabled = enabled
        return ["active": UIApplication.shared.isIdleTimerDisabled]
    }
}
