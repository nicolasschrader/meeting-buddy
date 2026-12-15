import SwiftUI
import UIKit

/// Otter's tokens, the same ones desktop Meeting Buddy uses (app/src/renderer/src/styles.css, the main window's
/// `:root:not(.widget)` palette and its dark twin, coral accent), so the phone reads as the same app.
enum Theme {
    static let bg = dynamic(0xFFFFFF, 0x1E1E21)
    static let chrome = dynamic(0xEBEBED, 0x141416)
    static let card = dynamic(0xF7F7F8, 0x242428)
    static let float = dynamic(0xFFFFFF, 0x2A2A2E)
    static let ink = dynamic(0x1B1B1D, 0xF3F3F4)
    static let muted = dynamic(0x6C6C6E, 0xA9A9AB)
    static let heading = dynamic(0x1B1B1D, 0xF3F3F4)
    /// the written summary, a step softer than ink
    static let written = dynamic(0x525256, 0xC7C7CA)
    static let line = dynamic(0xE5E5E7, 0x36363A)
    static let accent = dynamic(0xE2483D, 0xE2483D)
    static let accentSoft = dynamic(0xFCECEB, 0x3A2020)
    static let onAccent = dynamic(0xFFFFFF, 0xFFFFFF)
    static let control = dynamic(0xECECEE, 0x333338)
    static let rowPressed = dynamic(0xF0F0F1, 0x28282D)
    static let live = dynamic(0x047857, 0x34D399)
    static let danger = dynamic(0xB91C1C, 0xF87171)
    /// a high-priority task, desktop's --priority-high
    static let priorityHigh = dynamic(0xB42318, 0xFF91A4)

    private static func dynamic(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
                  blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

/// A full-width accent button, like desktop's primary buttons.
struct PrimaryButtonStyle: ButtonStyle {
    var background: Color = Theme.accent
    var foreground: Color = Theme.onAccent
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .foregroundStyle(enabled ? foreground : Theme.accent)
            .padding(.horizontal, 22)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(enabled ? background : Theme.accentSoft, in: Capsule())
            .opacity(configuration.isPressed ? 0.85 : 1)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// A list row that darkens a little while pressed, the phone's version of desktop's row hover.
struct RowButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .background(configuration.isPressed ? Theme.rowPressed : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
}

/// One equal-width choice in the meeting and recording tab rows.
struct MeetingTabStyle: ButtonStyle {
    let selected: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(selected ? .semibold : .regular))
            .foregroundStyle(selected ? Theme.ink : Theme.muted)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 6)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(selected ? Theme.float : .clear, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
            // float on card is one step apart in both appearances, so a hairline carries the selected edge
            .overlay { RoundedRectangle(cornerRadius: 11, style: .continuous).strokeBorder(selected ? Theme.line : .clear) }
            .contentShape(Rectangle())
    }
}

/// An inline sheet heading that can wrap at larger text sizes.
struct SheetHeader: View {
    let title: String
    var dismissLabel = S.done
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        HStack(spacing: 12) {
            Text(title)
                .font(.body.weight(.semibold))
                .foregroundStyle(Theme.heading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityAddTraits(.isHeader)
            Button { dismiss() } label: {
                Text(dismissLabel)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Theme.accent)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .layoutPriority(1)
        }
        .padding(.horizontal, 20)
        .padding(.top, 8)
        .padding(.bottom, 4)
        .background(Theme.bg)
    }
}
