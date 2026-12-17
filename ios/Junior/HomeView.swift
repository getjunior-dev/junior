import SwiftUI

/// Where the stack goes from Junior's DM: one thread.
enum Route: Hashable {
    case thread(String)
}

/// The app's home: Junior's DM, its open threads on top. Threads open over it.
struct HomeView: View {
    let client: JuniorClient
    var onForget: () -> Void
    @State private var path: [Route] = HomeView.launchRoute()

    var body: some View {
        NavigationStack(path: $path) {
            VStack(spacing: 0) {
                ConnBanner(client: client)
                DMView(client: client)
            }
            .background(Theme.canvas)
            .toolbar { ToolbarItem(placement: .topBarLeading) { WorkspaceMenu(client: client, onForget: onForget) } }
            .navigationDestination(for: Route.self) { r in
                switch r {
                case .thread(let id): ThreadView(client: client, sessionId: id)
                }
            }
            .onChange(of: client.workspaceId) { _, _ in path = [] }
        }
    }

    /// Debug builds: `-route thread:<id>` opens there at launch, for checking the Simulator without taps.
    private static func launchRoute() -> [Route] {
        #if DEBUG
        guard let r = UserDefaults.standard.string(forKey: "route"), r.hasPrefix("thread:") else { return [] }
        return [.thread(String(r.dropFirst(7)))]
        #else
        return []
        #endif
    }
}

/// Junior's face, in the persona's colour and shape.
struct JuniorFaceView: View {
    let client: JuniorClient
    var mood: Mood = .hello
    var size: CGFloat = 36

    var body: some View {
        FaceView(colour: client.persona.colour, shape: client.persona.shape, mood: mood, size: size)
    }
}
