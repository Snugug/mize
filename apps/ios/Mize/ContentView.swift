import SwiftUI

struct ContentView: View {
    let bridgeRouter: BridgeRouter

    private static let spineColor = Color(
        red: Double(0x24) / 255.0,
        green: Double(0x15) / 255.0,
        blue: Double(0x0b) / 255.0
    )

    var body: some View {
        ZStack {
            Self.spineColor
                .ignoresSafeArea()

            MizeWebViewContainer(bridgeRouter: bridgeRouter)
                .ignoresSafeArea(.container, edges: [.bottom, .horizontal])
        }
        .preferredColorScheme(nil)
    }
}
