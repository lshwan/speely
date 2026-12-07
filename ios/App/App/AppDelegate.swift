import Capacitor
import UIKit

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(
      _ application: UIApplication,
      didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
      return true
    }

    func application(
      _ application: UIApplication, open url: URL,
      options: [UIApplication.OpenURLOptionsKey: Any] = [:]
    ) -> Bool {
      // Capacitor's App API sees opened URLs only through this proxy call.
      return ApplicationDelegateProxy.shared.application(application, open: url, options: options)
    }

    func application(
      _ application: UIApplication, continue userActivity: NSUserActivity,
      restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void
    ) -> Bool {
      // Universal Links reach Capacitor's App API only through this proxy call.
      return ApplicationDelegateProxy.shared.application(
        application, continue: userActivity, restorationHandler: restorationHandler)
    }

}
