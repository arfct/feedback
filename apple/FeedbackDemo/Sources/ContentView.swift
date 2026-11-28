import FeedbackKit
import SwiftUI

enum DemoTab: String, Hashable {
    case today, trips, settings
}

struct ContentView: View {
    @Binding var tab: DemoTab

    var body: some View {
        TabView(selection: $tab) {
            Tab("Today", systemImage: "sun.max", value: DemoTab.today) {
                NavigationStack { TodayView() }
            }
            Tab("Trips", systemImage: "airplane", value: DemoTab.trips) {
                NavigationStack { TripsView() }
            }
            Tab("Settings", systemImage: "gearshape", value: DemoTab.settings) {
                NavigationStack { SettingsView() }
            }
        }
    }
}

struct TodayView: View {
    struct Item: Identifiable {
        let id = UUID()
        let time: String, title: String, place: String, symbol: String, color: Color
    }

    let items = [
        Item(time: "8:30", title: "Coffee with Ines", place: "Blue Bottle, Hayes Valley", symbol: "cup.and.saucer.fill", color: .brown),
        Item(time: "10:00", title: "Design review", place: "Studio, 3rd floor", symbol: "paintpalette.fill", color: .purple),
        Item(time: "12:30", title: "Lunch", place: "Souvla", symbol: "fork.knife", color: .orange),
        Item(time: "15:00", title: "Ship build 212", place: "TestFlight", symbol: "shippingbox.fill", color: .blue),
        Item(time: "18:45", title: "Climbing", place: "Mission Cliffs", symbol: "figure.climbing", color: .green),
    ]

    var body: some View {
        List {
            Section {
                HStack(spacing: 14) {
                    Image(systemName: "cloud.sun.fill")
                        .symbolRenderingMode(.multicolor)
                        .font(.system(size: 40))
                    VStack(alignment: .leading, spacing: 2) {
                        Text("64° and clearing").font(.title3.weight(.semibold))
                        Text("San Francisco · High 68° Low 54°").font(.subheadline).foregroundStyle(.secondary)
                    }
                }
                .padding(.vertical, 6)
            }
            Section("Schedule") {
                ForEach(items) { item in
                    HStack(spacing: 12) {
                        Image(systemName: item.symbol)
                            .foregroundStyle(.white)
                            .frame(width: 34, height: 34)
                            .background(RoundedRectangle(cornerRadius: 8).fill(item.color.gradient))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.title).font(.body.weight(.medium))
                            Text(item.place).font(.subheadline).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text(item.time).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .navigationTitle("Today")
    }
}

struct TripsView: View {
    let trips = [
        ("Lisbon", "Mar 4 – 11", "Flights and hotel booked", "sailboat.fill", Color.teal),
        ("Kyoto", "May 18 – 29", "Ryokan on hold", "leaf.fill", Color.pink),
        ("Reykjavík", "Sep 2 – 8", "Looking at cars", "mountain.2.fill", Color.indigo),
    ]

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                ForEach(trips, id: \.0) { trip in
                    HStack(spacing: 14) {
                        Image(systemName: trip.3)
                            .font(.title)
                            .foregroundStyle(.white)
                            .frame(width: 64, height: 64)
                            .background(RoundedRectangle(cornerRadius: 14).fill(trip.4.gradient))
                        VStack(alignment: .leading, spacing: 4) {
                            Text(trip.0).font(.title3.weight(.semibold))
                            Text(trip.1).font(.subheadline)
                            Text(trip.2).font(.footnote).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Image(systemName: "chevron.right").foregroundStyle(.tertiary)
                    }
                    .padding(14)
                    .background(RoundedRectangle(cornerRadius: 18).fill(Color(uiColor: .secondarySystemGroupedBackground)))
                }
            }
            .padding()
        }
        .background(Color(uiColor: .systemGroupedBackground))
        .navigationTitle("Trips")
    }
}

struct SettingsView: View {
    @AppStorage("shake") private var shake = false
    @AppStorage("units") private var metric = false

    var body: some View {
        Form {
            Section("Account") {
                LabeledContent("Name", value: "Sam Rivera")
                LabeledContent("Plan", value: "Free")
            }
            Section("Preferences") {
                Toggle("Metric units", isOn: $metric)
                Toggle("Shake to send feedback", isOn: $shake)
                    .onChange(of: shake, initial: true) { _, on in
                        Feedback.triggers = on ? [.screenshot, .shake] : [.screenshot]
                    }
            }
            Section {
                FeedbackButton()
            } footer: {
                Text("Or take a screenshot anywhere in the app.")
            }
            Section {
                LabeledContent("Version", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")
            }
        }
        .navigationTitle("Settings")
    }
}
