import SwiftUI

@main
struct NouPhoneApp: App {
    @StateObject private var store = PhoneStore()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(store)
        }
    }
}
