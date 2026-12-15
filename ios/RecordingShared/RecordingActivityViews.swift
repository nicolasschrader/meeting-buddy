import SwiftUI
#if os(iOS)
import AppIntents
#endif

struct RecordingMark: View {
    var size: CGFloat = 20
    var ink: Color = .white
    var body: some View {
        Image("YogurtSymbol").resizable().renderingMode(.template).scaledToFit()
            .frame(width: size, height: size).foregroundStyle(ink)
            .accessibilityLabel(Text(verbatim: "Meeting Buddy"))
    }
}

struct RecordingTimer: View {
    let state: RecordingActivityState
    var stale = false

    var body: some View {
        Group {
            if state.paused || stale {
                Text(verbatim: state.elapsedText)
            } else {
                Text(timerInterval: state.timerStart...state.expiresAt, countsDown: false)
            }
        }
        .monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
    }
}

// Resolve ink and background from the same SwiftUI scheme, not separate UIKit traits.
struct RecordingColors {
    let scheme: ColorScheme
    var ink: Color { scheme == .dark ? .white : Color(red: 29/255, green: 29/255, blue: 32/255) }
    var background: Color { scheme == .dark ? .black : .white }
    var muted: Color { scheme == .dark ? Color(red: 152/255, green: 152/255, blue: 162/255) : Color(red: 108/255, green: 108/255, blue: 117/255) }
    var control: Color { scheme == .dark ? Color(red: 39/255, green: 39/255, blue: 42/255) : Color(red: 236/255, green: 236/255, blue: 239/255) }
    var accent: Color { scheme == .dark ? Color(red: 58/255, green: 129/255, blue: 246/255) : Color(red: 16/255, green: 95/255, blue: 217/255) }
    var onAccent: Color { .white }
}

struct RecordingActivityCard: View {
    let recordingID: String
    let state: RecordingActivityState
    var stale = false
    var small = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                RecordingActivityStatus(state: state, stale: stale, small: small)
                Spacer(minLength: 6)
                if !small { RecordingActivityControls(recordingID: recordingID, state: state) }
            }
            .frame(height: 32)
            RecordingActivityBubbles(state: state, stale: stale, small: small)
        }
        .padding(small ? 10 : 14)
    }
}

struct RecordingActivityCompactTimer: View {
    let state: RecordingActivityState
    var stale = false

    var body: some View {
        RecordingTimer(state: state, stale: stale)
            .font(.system(size: 13, weight: .semibold))
            .multilineTextAlignment(.trailing)
            // Reserve the hour format so live digits grow left without changing the right edge.
            .frame(width: 52, height: 20, alignment: .trailing)
            .foregroundStyle(.white)
            .accessibilityLabel(stale ? "Open Meeting Buddy" : state.paused ? "Paused" : "Recording")
            .accessibilityValue(Text(verbatim: state.elapsedText))
    }
}

struct RecordingActivityGrain: View {
    @Environment(\.isLuminanceReduced) private var reduced
    var body: some View {
        if !reduced {
            Image("YogurtGrain").resizable(resizingMode: .tile).interpolation(.none)
                .opacity(0.12)
                .mask(LinearGradient(stops: [
                    .init(color: .clear, location: 0), .init(color: .white, location: 1/6),
                    .init(color: .white, location: 5/6), .init(color: .clear, location: 1)
                ], startPoint: .top, endPoint: .bottom))
                .accessibilityHidden(true).allowsHitTesting(false)
        }
    }
}

struct RecordingActivityExpanded: View {
    let state: RecordingActivityState
    var stale = false

    var body: some View {
        // The 160pt Island leaves 64pt after controls, the system gap and our insets.
        RecordingActivityBubbles(state: state, stale: stale, expandedHeight: 64)
            // Fade outside the bubble stack; the texture behind its lines stays even.
            .background { RecordingActivityGrain().padding(.horizontal, -20).padding(.vertical, -20) }
            .padding(.horizontal, 6).padding(.vertical, 8)
            .environment(\.colorScheme, .dark)
    }
}

struct RecordingActivityStatus: View {
    let state: RecordingActivityState
    var stale = false
    var small = false
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        HStack(spacing: 7) {
            RecordingMark(size: small ? 16 : 20, ink: RecordingColors(scheme: scheme).ink)
            Text(stale ? "Open Meeting Buddy" : state.paused ? "Paused" : "Recording")
                .font(small ? .caption2 : .caption).foregroundStyle(RecordingColors(scheme: scheme).muted)
                // "Open Meeting Buddy" is the longest label; the small family has about 115pt for it
                .lineLimit(1).minimumScaleFactor(0.8)
        }
        .frame(height: 32)
    }
}

struct RecordingActivityControls: View {
    let recordingID: String
    let state: RecordingActivityState
    var body: some View {
        HStack(spacing: 12) {
            RecordingActivityControl(recordingID: recordingID, state: state, stop: false)
            RecordingActivityControl(recordingID: recordingID, state: state, stop: true)
        }
    }
}

struct RecordingActivityControl: View {
    let recordingID: String
    let state: RecordingActivityState
    let stop: Bool
    var expanded = false
    @Environment(\.colorScheme) private var scheme
    private var colors: RecordingColors { .init(scheme: expanded ? .dark : scheme) }

    var body: some View {
        button.font(.caption.weight(.medium)).buttonStyle(.plain)
            .foregroundStyle(stop ? colors.onAccent : colors.ink)
            .accessibilityLabel(stop ? "Stop" : state.paused ? "Resume" : "Pause")
    }

    @ViewBuilder private var button: some View {
        #if os(iOS)
        if stop {
            Button(intent: StopRecordingIntent(recordingID: recordingID)) { label }
        } else {
            Button(intent: PauseRecordingIntent(recordingID: recordingID)) { label }
        }
        #else
        Button {} label: { label }
        #endif
    }
    private var circle: some View {
        Image(systemName: stop ? "stop.fill" : state.paused ? "play.fill" : "pause.fill")
            .frame(width: 32, height: 32)
            .background(stop ? colors.accent : colors.control, in: Circle())
    }
    @ViewBuilder private var label: some View {
        if expanded {
            // The round 44pt target fits the Island corner; the visible circle stays 32pt.
            circle.frame(width: 44, height: 44).contentShape(Circle())
        } else {
            circle.contentShape(Rectangle().inset(by: -6))
        }
    }
}

struct RecordingActivityBubbles: View {
    let state: RecordingActivityState
    var stale = false
    var small = false
    var expandedHeight: CGFloat?
    @ScaledMetric(relativeTo: .caption) private var rowHeight = 24.0
    @Environment(\.colorScheme) private var scheme
    @Environment(\.isLuminanceReduced) private var reduced
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private var colors: RecordingColors { .init(scheme: scheme) }
    private var still: Bool { reduced || reduceMotion }

    var body: some View {
        // no words yet: the card is just its header until the first line arrives
        if state.showsTranscript && !stale && !state.visibleLines.isEmpty {
            if let expandedHeight {
                stack(height: expandedHeight)
            } else {
                stack(height: small ? rowHeight : 80)
            }
        }
    }

    private func stack(height: CGFloat) -> some View {
        // In a short Island, omit a scaled line that cannot fit instead of cropping its glyphs.
        let fittedRowHeight = expandedHeight == nil ? min(rowHeight, max(0, height)) : rowHeight
        let count = RecordingActivityState.visibleCount(rowHeight: fittedRowHeight, availableHeight: height)
        let rows = Array(state.visibleLines.suffix(small ? min(1, count) : count))
        return VStack(alignment: .leading, spacing: 4) {
                ForEach(rows) { row in
                    let newest = row.id == rows.last?.id
                    Text(verbatim: row.text).font(.caption)
                        .foregroundStyle(newest ? colors.ink : colors.muted)
                        .lineLimit(1).truncationMode(newest ? .head : .tail)
                        .padding(.horizontal, 10).padding(.vertical, 4)
                        .frame(height: fittedRowHeight, alignment: .leading)
                        .background(colors.control.opacity(newest ? 1 : 0.6), in: RoundedRectangle(cornerRadius: 9))
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentTransition(.identity)
                        .transition(still ? .identity : .asymmetric(
                            insertion: .move(edge: .bottom).combined(with: .opacity),
                            removal: .move(edge: .top).combined(with: .opacity)))
                }
            }
            .padding(.trailing, small || expandedHeight != nil ? 0 : 20)
            .frame(height: height, alignment: expandedHeight == nil ? .bottomLeading : .topLeading).clipped()
            .animation(still ? nil : .easeOut(duration: 0.18), value: rows.map(\.id))
            .accessibilityElement(children: .combine)
    }
}
