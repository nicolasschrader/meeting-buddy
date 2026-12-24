// A real ScreenCaptureKit capture that sees nothing of anybody's: one plain window of its own, 240 x 160, streamed for two and a half
// seconds. SCShareableContent.currentProcess offers a process its own windows only, and needs no Screen Recording permission.
// For test/screenWatch.test.ts. Prints lines of JSON: {"t": ms, "at": "idle|frame|ended", "blank": bool}.   --protected: left out of captures
import AppKit
import ScreenCaptureKit

func say(_ at: String, _ more: [String: Any] = [:]) {
  let v = more.merging(["t": Int(Date().timeIntervalSince1970 * 1000), "at": at]) { a, _ in a }
  print(String(data: try! JSONSerialization.data(withJSONObject: v), encoding: .utf8)!); fflush(stdout)
}
final class Frames: NSObject, SCStreamOutput {
  var seen = false
  func stream(_ s: SCStream, didOutputSampleBuffer b: CMSampleBuffer, of t: SCStreamOutputType) {
    guard !seen, let px = b.imageBuffer else { return }
    seen = true
    CVPixelBufferLockBaseAddress(px, .readOnly); defer { CVPixelBufferUnlockBaseAddress(px, .readOnly) }
    let row = CVPixelBufferGetBytesPerRow(px), middle = CVPixelBufferGetHeight(px) * 2 / 3 * row + CVPixelBufferGetWidth(px) / 2 * 4
    let p = CVPixelBufferGetBaseAddress(px)!.assumingMemoryBound(to: UInt8.self) + middle
    say("frame", ["blank": p[0] == 0 && p[1] == 0 && p[2] == 0])
  }
}
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let window = NSWindow(contentRect: NSRect(x: 40, y: 40, width: 240, height: 160), styleMask: [.titled], backing: .buffered, defer: false)
window.backgroundColor = NSColor(srgbRed: 1, green: 0, blue: 1, alpha: 1)
if CommandLine.arguments.contains("--protected") { window.sharingType = .none }
window.orderFrontRegardless()
let frames = Frames()
Task { @MainActor in
  do {
    say("idle")
    try await Task.sleep(for: .seconds(1.5))
    let own = try await SCShareableContent.currentProcess
    guard let mine = own.windows.first(where: { $0.windowID == CGWindowID(window.windowNumber) }) else { exit(3) }
    let c = SCStreamConfiguration(); c.width = 240; c.height = 160; c.pixelFormat = kCVPixelFormatType_32BGRA
    let stream = SCStream(filter: SCContentFilter(desktopIndependentWindow: mine), configuration: c, delegate: nil)
    try stream.addStreamOutput(frames, type: .screen, sampleHandlerQueue: .main)
    try await stream.startCapture()
    try await Task.sleep(for: .seconds(2.5))
    try await stream.stopCapture()
    say("ended")
    try await Task.sleep(for: .seconds(1.5))
    exit(0)
  } catch { FileHandle.standardError.write("\(error)\n".data(using: .utf8)!); exit(4) }
}
app.run()
