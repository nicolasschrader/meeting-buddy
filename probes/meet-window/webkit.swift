// The same test page in Apple's own web view (WKWebView), unchanged: how it names itself, what it offers, who plays its sound.
// webkit-probe PAGE.html HELPERS_DIR → JSON lines. Asks for no camera, microphone or screen: only looks whether the page could.
import AppKit
import WebKit
func say(_ what: String, _ v: [String: Any]) {
  print(String(data: try! JSONSerialization.data(withJSONObject: v.merging(["part": "webkit", "what": what]) { a, _ in a }, options: [.sortedKeys]), encoding: .utf8)!); fflush(stdout)
}
NSApplication.shared.setActivationPolicy(.accessory)
let conf = WKWebViewConfiguration(); conf.websiteDataStore = .nonPersistent(); conf.mediaTypesRequiringUserActionForPlayback = []
let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 480, height: 320), configuration: conf)
let window = NSWindow(contentRect: view.frame, styleMask: [.titled], backing: .buffered, defer: false)
window.contentView = view; window.orderFrontRegardless()
Task { @MainActor in
  do {
    view.loadHTMLString(try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8), baseURL: URL(string: "https://probe.invalid/"))
    // asked before the page is there, the empty page answers
    while try await view.callAsyncJavaScript("return location.host === 'probe.invalid' && typeof farSide === 'function'", contentWorld: .page) as? Bool != true { try await Task.sleep(for: .milliseconds(200)) }
    let page = try await view.callAsyncJavaScript("return { userAgent: navigator.userAgent, microphoneAndCamera: !!navigator.mediaDevices?.getUserMedia, screen: !!navigator.mediaDevices?.getDisplayMedia }", contentWorld: .page)
    say("page", page as? [String: Any] ?? [:])
    say("call", ["state": try await view.callAsyncJavaScript("return await farSide(440)", contentWorld: .page) as? String ?? "?"])
    try await Task.sleep(for: .seconds(1.5))
    let p = Process(), pipe = Pipe(); p.executableURL = URL(fileURLWithPath: CommandLine.arguments[2] + "/audio-processes"); p.arguments = [String(getpid())]; p.standardOutput = pipe
    try p.run(); p.waitUntilExit()
    let all = try JSONSerialization.jsonObject(with: pipe.fileHandleForReading.readDataToEndOfFile()) as! [[String: Any]]
    say("processes", ["app": Int(getpid()), "playing": all.filter { $0["playing"] as? Bool == true }])
    exit(0)
  } catch { say("failed", ["error": "\(error)"]); exit(1) }
}
DispatchQueue.main.asyncAfter(deadline: .now() + 30) { say("stopped", ["error": "took longer than 30 s"]); exit(2) }
NSApplication.shared.run()
