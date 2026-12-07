import Foundation

/// Turns what someone types as "my Umbrel's address" into the address the app opens
/// (the same rules as the computer app and the Android app).
enum Address {
    struct Problem: Error {
        let message: String
    }

    private static let example = Problem(message: "That does not look like an address. Example: umbrel.local:3418")

    /// Returns scheme://host[:port], or throws a Problem with a message for the person.
    static func normalize(_ input: String) throws -> URL {
        var text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { throw Problem(message: "Type the address of your SourTube server.") }
        if text.range(of: "^[a-z][a-z0-9+.-]*://", options: [.regularExpression, .caseInsensitive]) == nil {
            text = "http://" + text
        }
        guard let parts = URLComponents(string: text), let scheme = parts.scheme?.lowercased() else { throw example }
        guard scheme == "http" || scheme == "https" else {
            throw Problem(message: "The address has to start with http:// or https://")
        }
        guard let host = parts.host, !host.isEmpty else { throw example }
        var origin = URLComponents()
        origin.scheme = scheme
        origin.host = host.lowercased()
        if let port = parts.port, !((scheme == "http" && port == 80) || (scheme == "https" && port == 443)) {
            origin.port = port
        }
        guard let url = origin.url else { throw example }
        return url
    }

    /// Pages the app may show: the server itself, and anything on the same machine
    /// (Umbrel's login page lives on another port of the same host).
    static func sameMachine(_ target: URL, _ server: URL) -> Bool {
        guard let a = target.host, let b = server.host else { return false }
        return a.caseInsensitiveCompare(b) == .orderedSame
    }

    static func isWeb(_ target: URL) -> Bool {
        let scheme = target.scheme?.lowercased()
        return scheme == "http" || scheme == "https"
    }
}
