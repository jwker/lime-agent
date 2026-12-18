import SwiftUI

struct RootView: View {
    let model: AppModel

    var body: some View {
        switch model.route {
        case .login:
            LoginView(model: model.login)
        case .home:
            ConnectedPlaceholderView(serverAddress: model.connectedServerAddress)
        }
    }
}
