import SwiftUI

// The drive at a glance on the CarPlay Dashboard and in the Apple Watch Smart
// Stack: the score, big, and one short cue. No speed, since the car already shows
// it, and no buttons, since CarPlay turns them off.
//
// SwiftUI only (no ActivityKit), so ios/preview can draw it on a Mac at Apple's
// published sizes: 240x78, 240x100 and 170x78 in CarPlay, 152x69.5 on a 40mm watch.
struct DriveCard: View {
    let score: Int
    let status: String   // "smooth" | "ok" | "rough"
    let cue: String?
    let isStale: Bool    // the app stopped reporting, so the score isn't live

    // Night Circuit, from src/styles/variables.css
    private let ink = Color(red: 0.949, green: 0.945, blue: 0.933)   // --cream
    private let dim = Color(red: 0.647, green: 0.643, blue: 0.627)   // --cream-dim

    private var hasScore: Bool { score > 0 && !isStale }

    private var scoreColor: Color {
        guard hasScore else { return dim }
        switch status {
        case "smooth": return Color(red: 0.247, green: 0.769, blue: 0.416)   // --good
        case "rough":  return Color(red: 0.898, green: 0.282, blue: 0.302)   // --danger
        default:       return Color(red: 0.910, green: 0.722, blue: 0.227)   // --warn
        }
    }

    private var line: String {
        if isStale { return "Score paused" }
        return cue ?? "Smooth score"
    }

    var body: some View {
        HStack(spacing: 12) {
            Text(hasScore ? "\(score)" : "--")
                .font(.system(size: 52, weight: .bold))
                .fontWidth(.condensed)
                .monospacedDigit()
                .foregroundStyle(scoreColor)
                .lineLimit(1)
                .fixedSize()
            Text(line)
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(cue != nil && !isStale ? ink : dim)
                .lineLimit(2)
                .minimumScaleFactor(0.8)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(hasScore ? "Smooth score \(score). \(cue ?? "")" : line)
    }
}
