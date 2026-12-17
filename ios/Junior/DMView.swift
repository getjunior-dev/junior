import SwiftUI

/// Junior's DM: its open threads on top, then the chat.
/// Before the first message, a hello and the box; the first send makes the DM.
struct DMView: View {
    let client: JuniorClient

    var body: some View {
        let name = client.persona.name
        Group {
            if let dm = client.juniorDM {
                VStack(spacing: 0) {
                    ThreadStrip(client: client, dmId: dm.id)
                    ChatView(client: client, sessionId: dm.id, placeholder: "Message \(name)")
                }
            } else {
                DMStart(client: client)
            }
        }
        .background(Theme.canvas)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                HStack(spacing: 8) {
                    JuniorFaceView(client: client, mood: client.needsYou > 0 ? .needs : .hello, size: 24)
                    Text(name).font(Theme.sans(16, .medium)).foregroundStyle(Theme.ink)
                }
            }
        }
    }
}

/// The DM's open threads as chips: whose turn each is, newest first. Hidden when there are none.
struct ThreadStrip: View {
    let client: JuniorClient
    let dmId: String

    var body: some View {
        let threads = client.threads(of: dmId)
        if !threads.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(threads) { t in
                        NavigationLink(value: Route.thread(t.id)) {
                            HStack(spacing: 6) {
                                ThreadMark(state: ThreadState(t))
                                Text(t.title).font(Theme.sans(13)).foregroundStyle(Theme.body).lineLimit(1)
                            }
                            .frame(maxWidth: 220)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .background(Theme.elev)
                            .clipShape(Capsule())
                            .overlay(Capsule().stroke(Theme.hairStrong, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
            }
            .overlay(alignment: .bottom) { Divider().overlay(Theme.hair) }
        }
    }
}

/// Orange only when it needs you; sky while it works; red when it stopped.
struct ThreadMark: View {
    let state: ThreadState

    var body: some View {
        Circle()
            .fill(state == .you ? Theme.orange : state == .working ? Theme.blue : state == .stopped ? Theme.red : Theme.stone)
            .frame(width: 7, height: 7)
            .accessibilityLabel(state.words)
    }
}

/// Junior's DM before its first message: the face, a hello, the box.
struct DMStart: View {
    let client: JuniorClient

    var body: some View {
        let name = client.persona.name
        VStack(spacing: 0) {
            ScrollView {
                VStack(spacing: 16) {
                    JuniorFaceView(client: client, size: 88).padding(.top, 48)
                    Text("Hi, I’m \(name).")
                        .font(Theme.display(26))
                        .foregroundStyle(Theme.ink)
                        .multilineTextAlignment(.center)
                }
                .padding(.horizontal, 24)
            }
            if client.startingDM {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small).tint(Theme.ash)
                    Text("Starting…").font(Theme.sans(13)).foregroundStyle(Theme.ash)
                }
                .padding(.bottom, 12)
            }
            Composer(running: false, enabled: client.conn == .connected && !client.startingDM, placeholder: "Message \(name)", onSend: { text, images in
                client.startDM(text: text, images: images)
            })
        }
    }
}
