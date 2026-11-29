import Foundation

/// The Mac side's payloads, in the console window's own shapes (sidecar/phoneapi.mjs serves
/// consoleState() unchanged at /state, and its chat buffer at /chat). Times are milliseconds
/// since the epoch, as JavaScript counts them.
struct ConsoleState: Decodable {
    var version: String?
    var name: String
    var look: String?
    var status: Status
    var busy: Bool?
    var facts: [Fact]
    var commitments: [Commitment]
    var work: Work

    struct Status: Decodable {
        var state: String // "ready" | "busy" | "off"
        var text: String
    }

    struct Fact: Decodable, Identifiable {
        var id: String
        var text: String
    }

    struct Commitment: Decodable, Identifiable {
        var id: String
        var text: String
        var due: Double?
        var when: String?
        var overdue: Bool?
    }

    struct Work: Decodable {
        var hubDir: String?
        var waiting: Waiting
        var items: [Item]
        var card: Card?

        struct Waiting: Decodable {
            var on: Bool
            var soft: Bool?
            var count: Int?
            var since: Double?
            var ids: [String]?
        }

        struct Item: Decodable, Identifiable {
            var rel: String?
            var sub: String? // "outbox" | "digest"
            var name: String
            var outcome: String?
            var told: Bool?
            var old: Bool?
            var at: Double?
            var id: String { rel ?? name }
        }

        struct Card: Decodable {
            var summary: String?
        }
    }
}

/// One line of the conversation, from GET /chat.
struct ChatEvent: Decodable, Identifiable {
    var id: Int
    var role: String // "user" | "assistant" | "error"
    var text: String
    var at: Double
    var date: Date { Date(timeIntervalSince1970: at / 1000) }
}

struct ChatResponse: Decodable {
    var events: [ChatEvent]
}

extension Double {
    /// A JavaScript millisecond timestamp as a Date.
    var jsDate: Date { Date(timeIntervalSince1970: self / 1000) }
}
