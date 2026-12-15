import SwiftUI

enum WatchAppearance {
    // The iPhone Theme's coral accent, with white on the recording control.
    static let accent = Color(red: 226 / 255, green: 72 / 255, blue: 61 / 255)
    static let signal = Color(red: 254 / 255, green: 208 / 255, blue: 203 / 255)
    // A darker yellow keeps waiting distinct from the lighter green in grayscale.
    static let waiting = Color(red: 173 / 255, green: 145 / 255, blue: 0 / 255)
    // The iPhone dark-theme live status colour.
    static let synced = Color(red: 74 / 255, green: 222 / 255, blue: 128 / 255)
    // The iPhone dark-theme recording status colour.
    static let recording = Color(red: 248 / 255, green: 113 / 255, blue: 113 / 255)
}

struct WatchMark: View {
    var color = WatchAppearance.accent

    var body: some View {
        Image("WatchMark")
            .resizable()
            .renderingMode(.template)
            .scaledToFit()
            .foregroundStyle(color)
            .accessibilityHidden(true)
    }
}

