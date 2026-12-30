// Draws DriveCard at Apple's CarPlay and Apple Watch sizes into one PNG, on a Mac.
// swiftc ios/App/SmoothAFWidget/DriveCard.swift ios/preview/main.swift -o /tmp/card && /tmp/card out.png
import AppKit
import SwiftUI

struct Sheet: View {
    let sizes: [(String, CGFloat, CGFloat)] = [
        ("CarPlay 240x78", 240, 78), ("CarPlay 240x100", 240, 100),
        ("CarPlay 170x78", 170, 78), ("Watch 152x69.5", 152, 69.5),
    ]
    let cards: [DriveCard] = [
        DriveCard(score: 94, status: "smooth", cue: "Nice and smooth", isStale: false),
        DriveCard(score: 81, status: "ok", cue: "Brake earlier", isStale: false),
        DriveCard(score: 62, status: "rough", cue: "Softer pedals", isStale: false),
        DriveCard(score: 100, status: "smooth", cue: "Nice and smooth", isStale: false),
        DriveCard(score: 86, status: "ok", cue: nil, isStale: false),
        DriveCard(score: 0, status: "smooth", cue: nil, isStale: false),
        DriveCard(score: 88, status: "ok", cue: "Brake earlier", isStale: true),
    ]
    var body: some View {
        HStack(alignment: .top, spacing: 20) {
            ForEach(sizes.indices, id: \.self) { i in
                VStack(alignment: .leading, spacing: 12) {
                    Text(sizes[i].0).font(.system(size: 11)).foregroundStyle(.white)
                    ForEach(cards.indices, id: \.self) { c in
                        cards[c].frame(width: sizes[i].1, height: sizes[i].2)
                            .background(Color(red: 0.04, green: 0.035, blue: 0.03))
                            .clipShape(RoundedRectangle(cornerRadius: 16))
                    }
                }
            }
        }
        .padding(20).background(Color(white: 0.25))
    }
}

MainActor.assumeIsolated {
    let renderer = ImageRenderer(content: Sheet())
    renderer.scale = 2
    guard let image = renderer.cgImage,
          let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else { exit(1) }
    try! png.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
}
