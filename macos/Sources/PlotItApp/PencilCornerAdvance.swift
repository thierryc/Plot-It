enum PencilCorner: String, CaseIterable {
    case topLeft = "top-left"
    case topRight = "top-right"
    case bottomRight = "bottom-right"
    case bottomLeft = "bottom-left"

    var title: String {
        switch self {
        case .topLeft: "Top Left"
        case .topRight: "Top Right"
        case .bottomRight: "Bottom Right"
        case .bottomLeft: "Bottom Left"
        }
    }

    var next: Self? {
        switch self {
        case .topLeft: .topRight
        case .topRight: .bottomRight
        case .bottomRight: .bottomLeft
        case .bottomLeft: nil
        }
    }
}

struct PencilCornerAdvance: Equatable {
    static let duration: Duration = .seconds(5)

    let corner: PencilCorner
    let started: ContinuousClock.Instant

    var deadline: ContinuousClock.Instant { started + Self.duration }

    func progress(at instant: ContinuousClock.Instant) -> Double {
        min(1, max(0, started.duration(to: instant) / Self.duration))
    }
}
