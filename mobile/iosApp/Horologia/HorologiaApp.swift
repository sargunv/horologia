import SwiftUI
import WidgetKit
import Shared

@main
struct HorologiaApp: App {
    @Environment(\.scenePhase) private var scenePhase

    init() {
        ComposeIntegrations.registerAuthenticationServices()
        HorologiaIosBridge.shared.onReloadWidgets = {
            WidgetCenter.shared.reloadAllTimelines()
        }
    }

    var body: some Scene {
        WindowGroup {
            ComposeView { HorologiaIosAppKt.horologiaApp() }
                .onOpenURL { url in
                    HorologiaIosBridge.shared.handleOpenUrl(url: url.absoluteString)
                }
                .onChange(of: scenePhase) { _, nextPhase in
                    if nextPhase == .active {
                        HorologiaIosBridge.shared.onForegrounded()
                    }
                }
        }
    }
}
