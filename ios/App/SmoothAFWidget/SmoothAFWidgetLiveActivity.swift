import ActivityKit
import WidgetKit
import SwiftUI

// The Live Activity UI: Lock Screen card + Dynamic Island (compact / minimal /
// expanded). Add this file to the Widget Extension target only.
@available(iOS 16.1, *)
struct SmoothAFWidgetLiveActivity: Widget {
    // Smooth AF palette
    private let cream = Color(red: 0.95, green: 0.91, blue: 0.84)
    private let ground = Color(red: 0.04, green: 0.035, blue: 0.03)

    private func scoreColor(_ status: String) -> Color {
        switch status {
        case "smooth": return Color(red: 0.44, green: 0.71, blue: 0.41) // good
        case "rough":  return Color(red: 0.88, green: 0.36, blue: 0.23) // tang
        default:       return Color(red: 0.77, green: 0.66, blue: 0.38) // gold
        }
    }

    var body: some WidgetConfiguration {
        ActivityConfiguration(for: DriveActivityAttributes.self) { context in
            if #available(iOS 18.0, *) {
                // CarPlay and Apple Watch ask for the small family; the Lock Screen
                // keeps its own card.
                ByFamily(
                    small: DriveCard(score: context.state.score, status: context.state.status,
                                     cue: context.state.cue, isStale: context.isStale),
                    regular: lockScreen(context.state)
                )
                .activityBackgroundTint(ground.opacity(0.92))
                .activitySystemActionForegroundColor(cream)
            } else {
                lockScreen(context.state)
                    .activityBackgroundTint(ground.opacity(0.92))
                    .activitySystemActionForegroundColor(cream)
            }

        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text("mph").font(.system(size: 11)).foregroundStyle(.secondary)
                        Text("\(context.state.speedMph)").font(.system(size: 24, weight: .bold, design: .serif)).italic().foregroundStyle(cream)
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    VStack(alignment: .trailing, spacing: 1) {
                        Text("Smooth").font(.system(size: 11)).foregroundStyle(.secondary)
                        Text(context.state.score > 0 ? "\(context.state.score)" : "--").font(.system(size: 24, weight: .bold, design: .serif)).italic()
                            .foregroundStyle(scoreColor(context.state.status))
                    }
                }
            } compactLeading: {
                Text("\(context.state.speedMph)").font(.system(size: 15, weight: .bold)).foregroundStyle(cream)
            } compactTrailing: {
                Text(context.state.score > 0 ? "\(context.state.score)" : "--").font(.system(size: 15, weight: .bold)).foregroundStyle(scoreColor(context.state.status))
            } minimal: {
                Text(context.state.score > 0 ? "\(context.state.score)" : "--").font(.system(size: 13, weight: .bold)).foregroundStyle(scoreColor(context.state.status))
            }
            .widgetURL(URL(string: "smoothaf://drive"))
            .keylineTint(scoreColor(context.state.status))
        }
        .withSmallFamily()
    }

    private func lockScreen(_ state: DriveActivityAttributes.ContentState) -> some View {
        HStack(alignment: .center) {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(state.speedMph)").font(.system(size: 34, weight: .bold, design: .serif)).italic().foregroundStyle(cream)
                Text("MPH").font(.system(size: 10, weight: .semibold)).kerning(1.5).foregroundStyle(.secondary)
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 2) {
                Text("SMOOTH AF").font(.system(size: 10, weight: .bold)).kerning(2).foregroundStyle(.secondary)
                Text(state.score > 0 ? "\(state.score)" : "--")
                    .font(.system(size: 42, weight: .bold, design: .serif)).italic()
                    .foregroundStyle(scoreColor(state.status))
            }
        }
        .padding(.horizontal, 18).padding(.vertical, 14)
    }
}

@available(iOS 18.0, *)
private struct ByFamily<Small: View, Regular: View>: View {
    @Environment(\.activityFamily) private var family
    let small: Small
    let regular: Regular

    var body: some View {
        if family == .small { small } else { regular }
    }
}

private extension WidgetConfiguration {
    /// Without this, CarPlay and Apple Watch squash the Dynamic Island's two
    /// numbers into a card instead of showing DriveCard.
    func withSmallFamily() -> some WidgetConfiguration {
        if #available(iOS 18.0, *) {
            return supplementalActivityFamilies([.small])
        }
        return self
    }
}
