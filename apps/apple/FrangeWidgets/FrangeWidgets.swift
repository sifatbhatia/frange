import ActivityKit
import SwiftUI
import WidgetKit

@main
struct FrangeWidgets: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RunActivityAttributes.self) { context in
            HStack(spacing: 12) {
                glyph
                summary(context)
                Spacer(minLength: 8)
                timer(context.attributes.startedAt)
                    .fixedSize(horizontal: true, vertical: false)
            }
            .padding()
            .activityBackgroundTint(.black)
            .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { glyph }
                DynamicIslandExpandedRegion(.trailing) {
                    timer(context.attributes.startedAt)
                        .fixedSize(horizontal: true, vertical: false)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    summary(context)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            } compactLeading: {
                glyph
            } compactTrailing: {
                timer(context.attributes.startedAt)
                    .frame(maxWidth: 48)
            } minimal: {
                glyph
            }
        }
    }

    private var glyph: some View {
        Image(systemName: "line.3.horizontal.decrease")
            .foregroundStyle(Color(red: 0.55, green: 0.72, blue: 0.91))
            .accessibilityLabel("Frange")
    }

    private func summary(_ context: ActivityViewContext<RunActivityAttributes>) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(context.attributes.title).font(.headline).lineLimit(1)
            Text(context.state.status).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
        }
    }

    private func timer(_ start: Date) -> some View {
        Text(timerInterval: start...start.addingTimeInterval(8 * 60 * 60), countsDown: false)
            .font(.footnote.monospacedDigit())
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .accessibilityLabel("Elapsed time")
    }
}
