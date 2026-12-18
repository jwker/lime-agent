import SwiftUI

@main
@MainActor
struct LimeAgentApp: App {
    @State private var model = AppModel.live()

    var body: some Scene {
        WindowGroup {
            RootView(model: model)
        }
    }
}
