import SwiftUI

/// Main areas as native tabs (Liquid Glass tab bar).
enum Area: String, CaseIterable, Identifiable {
    case start, konten, fixkosten, planen, mehr
    var id: String { rawValue }
    var title: String {
        switch self {
        case .start: String(localized: "Start")
        case .konten: String(localized: "Konten")
        case .fixkosten: String(localized: "Fixkosten")
        case .planen: String(localized: "Planen")
        case .mehr: String(localized: "Mehr")
        }
    }
    var symbol: String {
        switch self {
        case .start: "house"
        case .konten: "creditcard"
        case .fixkosten: "list.bullet"
        case .planen: "chart.line.uptrend.xyaxis"
        case .mehr: "ellipsis"
        }
    }
}

/// One page of the app: a main area or one of its sub-pages. Selection of the iPad / unfolded Duo
/// sidebar; the raw value is also the debug preset `finanzbear.devTab` (e.g. "konten", "vorhersage").
enum Page: String, CaseIterable, Identifiable, Hashable {
    case start, konten, fixkosten, planen, mehr
    case vorhersage, kredite, sparen, auswertung, planspiele
    case auslagen, tanken, einstellungen

    var id: String { rawValue }

    init(_ area: Area) {
        self = Page(rawValue: area.rawValue)!
    }

    /// The main area the page belongs to (its tab on the iPhone).
    var area: Area {
        switch self {
        case .start: .start
        case .konten: .konten
        case .fixkosten: .fixkosten
        case .planen, .vorhersage, .kredite, .sparen, .auswertung, .planspiele: .planen
        case .mehr, .auslagen, .tanken, .einstellungen: .mehr
        }
    }

    var isArea: Bool { Area(rawValue: rawValue) != nil }

    /// Sub-pages shown indented below an area in the sidebar.
    static func children(of area: Area) -> [Page] {
        switch area {
        case .planen: [.vorhersage, .kredite, .sparen, .auswertung, .planspiele]
        case .mehr: [.auslagen, .tanken, .einstellungen]
        default: []
        }
    }

    var title: String {
        switch self {
        case .vorhersage: String(localized: "Vorhersage")
        case .kredite: String(localized: "Kredite & Raten")
        case .sparen: String(localized: "Sparen")
        case .auswertung: String(localized: "Auswertung")
        case .planspiele: String(localized: "Planspiele")
        case .auslagen: String(localized: "Auslagen")
        case .tanken: String(localized: "Tanken")
        case .einstellungen: String(localized: "Einstellungen")
        default: area.title
        }
    }

    var symbol: String {
        switch self {
        case .vorhersage: "chart.line.uptrend.xyaxis"
        case .kredite: "creditcard.and.123"
        case .sparen: "banknote"
        case .auswertung: "chart.bar.xaxis"
        case .planspiele: "flask"
        case .auslagen: "person.2"
        case .tanken: "fuelpump"
        case .einstellungen: "gearshape"
        case .planen: "square.grid.2x2"
        default: area.symbol
        }
    }

    @MainActor @ViewBuilder
    func view(open: @escaping (Area) -> Void) -> some View {
        switch self {
        case .start: StartView(open: open)
        case .konten: KontenView(open: open)
        case .fixkosten: FixkostenView(open: open)
        case .planen: PlanenView(open: open)
        case .mehr: MehrView(open: open)
        case .vorhersage: VorhersageView()
        case .kredite: KrediteView()
        case .sparen: SparenView()
        case .auswertung: AuswertungView()
        case .planspiele: PlanspieleView()
        case .auslagen: AuslagenView()
        case .tanken: TankenView()
        case .einstellungen: EinstellungenView()
        }
    }
}

struct MainView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.horizontalSizeClass) private var sizeClass

    private static let initialPage: Page = {
        #if DEBUG
        // Simulator automation: start page via `defaults write … finanzbear.devTab konten` (or a sub-page like "vorhersage").
        if let tab = UserDefaults.standard.string(forKey: "finanzbear.devTab"), let p = Page(rawValue: tab) { return p }
        #endif
        return .start
    }()

    @State private var page: Page = Self.initialPage
    /// iPhone: a sub-page preset (devTab) is pushed onto its tab once.
    @State private var pushed: Page? = Self.initialPage.isArea ? nil : Self.initialPage
    @State private var columns: NavigationSplitViewVisibility = .automatic
    /// Whether the sidebar (with the plan switcher) is on screen right now.
    @State private var sidebarShown = false

    /// Tapping the current area again goes back to its first page.
    @State private var resets: [Area: Int] = [:]

    private func open(_ area: Area) {
        page = Page(area)
    }

    private func select(_ area: Area) {
        if page.area == area { resets[area, default: 0] += 1 } else { page = Page(area) }
    }

    /// The system keeps its controls at the side of the screen: iPhone Duo, also folded.
    @State private var side = EdgeInsets()
    private var sideControls: Bool { max(side.leading, side.trailing) > 0 }

    /// iPhone: own glass bar with the + beside it. The Duo (folded or unfolded) keeps the
    /// system's bar, which iOS places next to its side controls.
    private var showsBar: Bool {
        #if os(macOS)
        false
        #else
        sizeClass != .regular && !sideControls
        #endif
    }

    var body: some View {
        Group {
            // iPhone and iPhone Duo (folded or unfolded): the system tab bar, which iOS places
            // natively for the device; iPad: sidebar + page.
            #if os(macOS)
            // Mac: always sidebar + page (the window is wide enough).
            split
            #else
            if sizeClass != .regular || isDuo { tabs } else { split }
            #endif
        }
        .onGeometryChange(for: EdgeInsets.self) { EdgeInsets(top: 0, leading: $0.safeAreaInsets.leading, bottom: 0, trailing: $0.safeAreaInsets.trailing) } action: { side = $0 }
        .environment(\.sideInsets, sizeClass == .regular ? EdgeInsets() : side)
        .overlay { QuickFab(open: open, bar: showsBar ? AreaBar(selection: page.area, select: select) : nil) }
        #if os(macOS)
        .modifier(MacFileCommands())
        #endif
        // Menu bar "Gehe zu" (Mac) and other page requests.
        .onChange(of: model.command) { _, command in
            guard case .page(let p) = command else { return }
            model.command = nil
            page = p
        }
        .task(id: "\(model.store?.planId ?? ""):\(model.store?.revision ?? 0)") { await model.refreshMood() }
        // Local reminders follow the plan (debounced), not only while the settings are open.
        .task(id: model.store?.revision) {
            try? await Task.sleep(for: .seconds(3))
            guard !Task.isCancelled, let store = model.store, let p = store.project, store.scenarioId == nil else { return }
            await LocalReminders.reschedule(project: p, planId: store.planId, planName: model.currentPlan?.name ?? "", myPersonId: store.myPersonId)
        }
        .overlay(alignment: .top) { NoticeBanner() }
        // Apple-Pay notification "Ändern": show Fixkosten, which opens the editor for the cost.
        .task(id: model.pendingOpenCostId) {
            if model.pendingOpenCostId != nil { page = Page(.fixkosten) }
        }
        .sheet(isPresented: Bindable(model).showWizard) {
            PlanWizard(onCancel: { model.showWizard = false }).presentationSizing(.form)
        }
    }

    // ---------- iPhone / folded Duo: tab bar ----------

    private var tabs: some View {
        TabView(selection: Binding(get: { page.area }, set: { page = Page($0) })) {
            ForEach(Area.allCases) { a in
                Tab(a.title, systemImage: a.symbol, value: a) {
                    NavigationStack {
                        Page(a).view(open: open)
                            .navigationDestination(isPresented: Binding(get: { pushed?.area == a }, set: { if !$0 { pushed = nil } })) {
                                if let pushed { pushed.view(open: open) }
                            }
                            // Duo: room below the last row for the floating +.
                            .contentMargins(.bottom, showsBar ? 0 : 72, for: .scrollContent)
                            .toolbar { PlanToolbar() }
                            // The page's hero is its title.
                            .toolbar(removing: sizeClass != .regular ? .title : nil)
                            .clearNavigationBar()
                    }
                    .id(resets[a, default: 0])
                    // Room for the glass bar, for pushed pages too.
                    .safeAreaPadding(.bottom, showsBar ? 72 : 0)
                    .hideTabBar(showsBar)
                }
            }
        }
    }

    /// Unfolded iPhone Duo: a phone with a regular-width screen. It keeps the system tab bar,
    /// which iOS shows as a rail on the right edge next to the system controls.
    private var isDuo: Bool { sizeClass == .regular && Platform.isPhone }

    // ---------- iPad: sidebar + page ----------

    private var split: some View {
        NavigationSplitView(columnVisibility: $columns) {
            Sidebar(selection: Binding(get: { page }, set: { if let p = $0 { page = p } }))
                .onAppear { sidebarShown = true }
                .onDisappear { sidebarShown = false }
                // Room for "Kredite & Raten", "Einstellungen" and the plan name (Mac and iPad).
                .navigationSplitViewColumnWidth(min: 220, ideal: 250, max: 340)
        } detail: {
            NavigationStack {
                page.view(open: open)
                    // Room for the floating + (none on the Mac).
                    .contentMargins(.bottom, Platform.isMac ? 0 : 72, for: .scrollContent)
                    .toolbar {
                        // The plan switcher lives in the sidebar; show it here only while the sidebar is hidden.
                        if !sidebarShown { PlanToolbar() } else { ToolbarItem(placement: .barTrailing) { SyncDot() } }
                        #if os(macOS)
                        ToolbarItem(placement: .primaryAction) { QuickAddMenu() }
                        #endif
                    }
                    .clearNavigationBar()
            }
            // A new sidebar selection starts with a fresh stack (drill-downs push inside it).
            .id(page)
        }
        .tint(Theme.accent)
    }
}

/// The areas of the app as a glass capsule (iPhone); the + sits beside it (QuickFab).
struct AreaBar: View {
    let selection: Area
    let select: (Area) -> Void
    var body: some View {
        HStack(spacing: 0) {
            ForEach(Area.allCases) { a in
                let on = a == selection
                Button { select(a) } label: {
                    VStack(spacing: 4) {
                        Image(systemName: a.symbol).font(.system(size: 20, weight: .medium)).frame(height: 24)
                        Text(a.title).font(.system(size: 11, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.7)
                    }
                    .foregroundStyle(on ? Theme.accent : Theme.text)
                    .frame(maxWidth: .infinity, minHeight: 56)
                    .background { if on { Capsule().fill(Theme.accent.opacity(0.16)) } }
                    .contentShape(.capsule)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(a.title)
                .accessibilityAddTraits(on ? [.isSelected] : [])
                .accessibilityShowsLargeContentViewer { Label(a.title, systemImage: a.symbol) }
            }
        }
        .padding(4)
        .frame(height: 64)
        .glassEffect(.regular, in: .capsule)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Bereiche")
    }
}

/// Sidebar of the split layout: plan switcher, areas and their indented sub-pages with counts.
private struct Sidebar: View {
    @Environment(AppModel.self) private var model
    @Binding var selection: Page?

    var body: some View {
        List(selection: $selection) {
            Section {
                PlanMenu()
                    .padding(.vertical, 4)
                    .selectionDisabled()
                if model.store?.scenarioId != nil {
                    Label("Planspiel aktiv", systemImage: "flask.fill").font(.footnote).foregroundStyle(Theme.plan)
                        .selectionDisabled()
                }
            }
            ForEach(Area.allCases) { a in
                Label(a.title, systemImage: Page(a).symbol)
                    .badge(count(Page(a)))
                    .tag(Page(a))
                ForEach(Page.children(of: a)) { p in
                    Label(p.title, systemImage: p.symbol)
                        .font(.callout)
                        .padding(.leading, 18)
                        .badge(count(p))
                        .tag(p)
                }
            }
        }
        .listStyle(.sidebar)
        .formGlass()
        .navigationTitle("finanzbear")
        .navigationBarTitleDisplayMode(.inline)
    }

    /// Small counts like the hub rows show them (0 hides the badge).
    private func count(_ p: Page) -> Int {
        guard let store = model.store else { return 0 }
        let project = store.project
        switch p {
        case .kredite: return project?.debts.count ?? 0
        case .sparen: return project?.savings.count ?? 0
        case .planspiele: return store.scenarios.count
        case .auslagen: return Int(store.summary?.ledger.openCount ?? 0)
        default: return 0
        }
    }
}

/// Plan switcher, sync status and what-if indicator in the navigation bar.
struct PlanToolbar: ToolbarContent {
    var body: some ToolbarContent {
        ToolbarItem(placement: .barLeading) { PlanMenu() }
        ToolbarItem(placement: .barTrailing) { SyncDot() }
    }
}

/// Menu with all plans and "Neuer Plan …"; label = current plan name.
struct PlanMenu: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Menu {
            ForEach(model.plans, id: \.id) { p in
                Button {
                    model.selectedPlanId = p.id
                } label: {
                    if p.id == model.selectedPlanId { Label(p.name, systemImage: "checkmark") } else { Text(p.name) }
                }
            }
            Divider()
            Button { model.showWizard = true } label: { Label("Neuer Plan …", systemImage: "plus") }
        } label: {
            HStack(spacing: 4) {
                Text(model.store?.renamedTo ?? model.currentPlan?.name ?? "finanzbear").font(.callout.weight(.semibold)).lineLimit(1)
                Image(systemName: "chevron.down").font(.caption2)
            }
            .foregroundStyle(Theme.text)
        }
    }
}

struct SyncDot: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let status = model.store?.status ?? .connecting
        let pending = model.store?.pending ?? 0
        HStack(spacing: 6) {
            Circle().fill(color(status)).frame(width: 9, height: 9)
            if status != .online && status != .local || pending > 0 {
                Text(status == .online ? String(localized: "\(pending) offen") : label(status)).font(.footnote).foregroundStyle(Theme.muted)
            }
        }
        .accessibilityLabel(label(status))
    }

    private func color(_ s: PlanStore.Status) -> Color {
        switch s {
        case .online: Theme.pos
        case .local: Theme.accent
        case .connecting: Theme.warn
        default: Theme.neg
        }
    }
    private func label(_ s: PlanStore.Status) -> String {
        switch s {
        case .online: String(localized: "Live")
        case .connecting: String(localized: "Verbinde …")
        case .offline: String(localized: "Offline")
        case .unauthorized: String(localized: "Abgemeldet")
        case .gone: String(localized: "Plan gelöscht")
        case .local: String(localized: "Auf diesem Gerät")
        }
    }
}

/// Notices of the sync (rejected or overwritten changes).
struct NoticeBanner: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if let text = model.store?.notices.first {
            Text(text)
                .font(.footnote)
                .padding(12)
                .glassEffect(.regular, in: .rect(cornerRadius: 14))
                .padding(.horizontal)
                .onTapGesture { model.store?.dismissNotice() }
                .task(id: text) {
                    try? await Task.sleep(for: .seconds(8))
                    model.store?.dismissNotice()
                }
        }
    }
}

// ---------- wide layouts (iPad, unfolded Duo) ----------

/// Cards in two balanced columns on regular width (each card goes to the shorter column, order kept
/// within a column); a plain vertical stack on the iPhone or when the page is too narrow.
struct WideColumns<Content: View>: View {
    @Environment(\.horizontalSizeClass) private var sizeClass
    var spacing: CGFloat = 16
    @ViewBuilder var content: Content

    var body: some View {
        if sizeClass == .regular {
            MasonryColumns(spacing: spacing, minColumnWidth: 320) { content }
        } else {
            VStack(alignment: .leading, spacing: spacing) { content }
        }
    }
}

/// Two-column masonry; falls back to one column below 2 × minColumnWidth.
struct MasonryColumns: Layout {
    var spacing: CGFloat = 16
    var minColumnWidth: CGFloat = 320

    private func place(_ width: CGFloat, _ subviews: Subviews) -> (frames: [CGRect], height: CGFloat) {
        let cols = width >= minColumnWidth * 2 + spacing ? 2 : 1
        let colWidth = cols == 2 ? (width - spacing) / 2 : width
        var heights = Array(repeating: CGFloat(0), count: cols)
        var frames: [CGRect] = []
        for v in subviews {
            let h = v.sizeThatFits(ProposedViewSize(width: colWidth, height: nil)).height
            let c = heights.indices.min { heights[$0] < heights[$1] } ?? 0
            let y = heights[c] == 0 ? 0 : heights[c] + spacing
            frames.append(CGRect(x: CGFloat(c) * (colWidth + spacing), y: y, width: colWidth, height: h))
            if h > 0 { heights[c] = y + h }
        }
        return (frames, heights.max() ?? 0)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? minColumnWidth
        return CGSize(width: width, height: place(width, subviews).height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let frames = place(bounds.width, subviews).frames
        for (v, f) in zip(subviews, frames) {
            v.place(at: CGPoint(x: bounds.minX + f.minX, y: bounds.minY + f.minY), proposal: ProposedViewSize(width: f.width, height: f.height))
        }
    }
}

/// Two side-by-side columns on regular width (if the page is wide enough), one column below each
/// other on the iPhone.
struct TwoColumns<Leading: View, Trailing: View>: View {
    @Environment(\.horizontalSizeClass) private var sizeClass
    var spacing: CGFloat = 16
    @ViewBuilder var leading: Leading
    @ViewBuilder var trailing: Trailing

    var body: some View {
        if sizeClass == .regular {
            SideBySide(spacing: spacing, gap: spacing + 8, minColumnWidth: 320) {
                VStack(alignment: .leading, spacing: spacing) { leading }
                VStack(alignment: .leading, spacing: spacing) { trailing }
            }
        } else {
            VStack(alignment: .leading, spacing: spacing) {
                leading
                trailing
            }
        }
    }
}

/// Places exactly two subviews next to each other (top aligned), or below each other when narrow.
struct SideBySide: Layout {
    var spacing: CGFloat = 16
    var gap: CGFloat = 24
    var minColumnWidth: CGFloat = 320

    private func frames(_ width: CGFloat, _ subviews: Subviews) -> [CGRect] {
        let wide = width >= minColumnWidth * 2 + gap
        let colWidth = wide ? (width - gap) / 2 : width
        var out: [CGRect] = []
        var y: CGFloat = 0
        for (i, v) in subviews.enumerated() {
            let h = v.sizeThatFits(ProposedViewSize(width: colWidth, height: nil)).height
            if wide {
                out.append(CGRect(x: CGFloat(i % 2) * (colWidth + gap), y: 0, width: colWidth, height: h))
            } else {
                if h > 0, y > 0 { y += spacing }
                out.append(CGRect(x: 0, y: y, width: colWidth, height: h))
                y += h
            }
        }
        return out
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? minColumnWidth
        return CGSize(width: width, height: frames(width, subviews).map(\.maxY).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (v, f) in zip(subviews, frames(bounds.width, subviews)) {
            v.place(at: CGPoint(x: bounds.minX + f.minX, y: bounds.minY + f.minY), proposal: ProposedViewSize(width: f.width, height: f.height))
        }
    }
}
