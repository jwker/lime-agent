import SwiftUI

struct RootView: View {
    let model: AppModel

    var body: some View {
        switch model.route {
        case .login:
            LoginView(model: model.login)
        case .home:
            if let home = model.home {
                HomeView(model: home)
                    .id(ObjectIdentifier(home))
            } else {
                LoginView(model: model.login)
            }
        }
    }
}
