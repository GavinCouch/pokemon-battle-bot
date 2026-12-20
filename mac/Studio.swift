import AppKit
import SwiftUI
import Darwin

private let name = "com.gavincouch.battlestudio"
private let firefoxID = "battle-studio@gavincouch.local"
private let origin = "chrome-extension://hnkdneieeochebeomaimnfekbmmjpcgo/"
private let files = FileManager.default
private let resources = Bundle.main.resourceURL!
private let launcher = Bundle.main.executableURL!
private let extensionURL = resources.appendingPathComponent("Extension")
private let firefoxManifest = resources.appendingPathComponent("Firefox/manifest.json")
private let browsers = [
    // On macOS Brave reads Chrome's native host directory.
    ("Chrome and Brave", "Google/Chrome"),
    ("Microsoft Edge", "Microsoft Edge"),
    ("Firefox", "Mozilla"),
]

private func manifest(_ profile: URL) -> URL {
    profile.appendingPathComponent("NativeMessagingHosts").appendingPathComponent(name + ".json")
}

private func change(_ profile: URL, installing: Bool, firefox: Bool = false) throws {
    let allow = firefox ? "allowed_extensions" : "allowed_origins"
    let identifier = firefox ? firefoxID : origin
    let path = manifest(profile)
    if files.fileExists(atPath: path.path) {
        let json = try JSONSerialization.jsonObject(with: Data(contentsOf: path)) as? [String: Any]
        guard json?["name"] as? String == name, json?[allow] as? [String] == [identifier] else {
            throw NSError(domain: name, code: 1, userInfo: [NSLocalizedDescriptionKey: "An unrelated file already occupies " + path.path])
        }
        if !installing {
            guard json?["path"] as? String == launcher.path else { return }
            try files.removeItem(at: path)
        }
    }
    guard installing else { return }
    let json: [String: Any] = [
        "name": name, "description": "Battle Studio local helper",
        "type": "stdio", "path": launcher.path, allow: [identifier]
    ]
    let bytes = try JSONSerialization.data(withJSONObject: json, options: [.prettyPrinted, .sortedKeys])
    try files.createDirectory(at: path.deletingLastPathComponent(), withIntermediateDirectories: true)
    try bytes.write(to: path, options: .atomic)
}

// The same executable handles registration and the private stdio bridge.
// Replace the host process so disconnecting the browser closes the pipe.
private func nativeHost(_ extensionOrigin: String) -> Never {
    guard extensionOrigin == origin || extensionOrigin == firefoxID else { exit(64) }
    unsetenv("NODE_OPTIONS")
    unsetenv("NODE_PATH")
    let node = launcher.deletingLastPathComponent().appendingPathComponent("node").path
    let script = resources.appendingPathComponent("runtime/dist/src/companion/native.js").path
    var args = [node, script, extensionOrigin].map { strdup($0) }
    args.append(nil)
    args.withUnsafeMutableBufferPointer { ptr in
        _ = execv(node, ptr.baseAddress!)
    }
    exit(70)
}

struct Setup: View {
    @State private var selected = Set([0, 1])
    @State private var note = "Chrome and Brave share one helper. Load the extension only in the profiles you choose."
    @State private var failed = false
    private let support = files.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!

    private func apply(_ install: Bool) {
        do {
            for i in selected.sorted() {
                try change(support.appendingPathComponent(browsers[i].1), installing: install, firefox: browsers[i].1 == "Mozilla")
            }
            failed = false
            note = install ? "Helper installed. Load the extension once in each selected browser." :
                             "Helper removed for the selected browsers."
        } catch {
            note = error.localizedDescription
            failed = true
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("Battle Studio", systemImage: "bolt.horizontal.circle.fill").font(.largeTitle.bold())
            Text("Your on-device AI companion for Pokémon Showdown").font(.headline).foregroundStyle(.secondary)
            Text("1. Install the browser helper").font(.title3.weight(.semibold))
            Text("Keep this app in Applications. If you move it, install the helper again.").foregroundStyle(.secondary)
            HStack(spacing: 24) {
                ForEach(browsers.indices, id: \.self) { i in
                    Toggle(browsers[i].0, isOn: Binding(
                        get: { selected.contains(i) },
                        set: { value in
                            if value { selected.insert(i) } else { selected.remove(i) }
                        }
                    ))
                }
            }
            HStack {
                Button("Install helper") { apply(true) }.buttonStyle(.borderedProminent)
                Button("Remove helper") { apply(false) }
            }.disabled(selected.isEmpty)
            Text(note).foregroundStyle(failed ? Color.red : .secondary).fixedSize(horizontal: false, vertical: true)
            Divider()
            Text("2. Load the extension").font(.title3.weight(.semibold))
            Text("Open chrome://extensions, brave://extensions or edge://extensions and enable Developer mode. Click Load unpacked and select the Extension folder. Use ⇧⌘G to paste its path.")
                .fixedSize(horizontal: false, vertical: true)
            HStack {
                Button("Copy folder path") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(extensionURL.path, forType: .string)
                }
                Button("Show folder") { NSWorkspace.shared.activateFileViewerSelecting([extensionURL]) }
            }
            Group {
                Text("Firefox uses a temporary add-on. Open about:debugging#/runtime/this-firefox and choose Load Temporary Add-on. Repeat after restarting Firefox.")
                    .fixedSize(horizontal: false, vertical: true)
                Button("Copy Firefox manifest path") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(firefoxManifest.path, forType: .string)
                }
            }
            Text("3. Open a battle on play.pokemonshowdown.com").font(.title3.weight(.semibold))
            Text("Select your player tab and choose Connect to battle in the extension. The engine starts automatically. Local practice is optional. You can close this window.")
                .fixedSize(horizontal: false, vertical: true)
            Text("Unauthorized automation can get you banned. Follow Showdown’s bot rules.").fontWeight(.medium).foregroundStyle(.orange)
        }.padding(26).frame(width: 610)
    }
}

@main
struct Studio {
    @MainActor static func main() throws {
        let args = CommandLine.arguments
        if args.count > 1 && args[1].hasPrefix("chrome-extension://") { nativeHost(args[1]) }
        // Firefox sends the absolute manifest path followed by the add-on ID.
        if args.count >= 2 && args[1].hasPrefix("/") {
            guard args.count == 3, args[2] == firefoxID,
                  URL(fileURLWithPath: args[1]).lastPathComponent == name + ".json" else { exit(64) }
            nativeHost(args[2])
        }
        // Exercise exactly the same registration path in isolated test profiles.
        if args.count == 3 && ["--register-profile", "--remove-profile", "--register-firefox", "--remove-firefox"].contains(args[1]) {
            try change(URL(fileURLWithPath: args[2]), installing: args[1].hasPrefix("--register-"),
                       firefox: args[1].hasSuffix("-firefox"))
            return
        }
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        let window = NSWindow(contentViewController: NSHostingController(rootView: Setup()))
        window.title = "Battle Studio"
        window.styleMask = [.titled, .closable, .miniaturizable]
        window.center()
        window.makeKeyAndOrderFront(nil)
        let observer = NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification,
            object: window, queue: .main) { _ in NSApplication.shared.terminate(nil) }
        app.activate(ignoringOtherApps: true)
        app.run()
        NotificationCenter.default.removeObserver(observer)
    }
}
