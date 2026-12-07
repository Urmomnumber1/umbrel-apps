import UIKit
import WebKit

/// The one screen of the app: a web view that shows either the app's own connect page or the SourTube server.
final class WebController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private static let serverKey = "server"

    // The page's own background colours (dark and light), so the edges of the screen match it.
    private static let pageColor = UIColor { traits in
        traits.userInterfaceStyle == .light
            ? UIColor(red: 0xF6 / 255, green: 0xF7 / 255, blue: 0xF9 / 255, alpha: 1)
            : UIColor(red: 0x0F / 255, green: 0x11 / 255, blue: 0x15 / 255, alpha: 1)
    }

    private var web: WKWebView!
    private var server: URL? = UserDefaults.standard.string(forKey: WebController.serverKey).flatMap(URL.init(string:))
    /// True while the connect page is what the app means to show (so "back" can never land on it by accident).
    private var showingConnect = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.pageColor

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default() // where the page keeps "resume where I stopped" and the volume
        configuration.allowsInlineMediaPlayback = true // Shorts play in the page, not in a full screen player
        configuration.mediaTypesRequiringUserActionForPlayback = [] // and start playing as you swipe
        configuration.allowsAirPlayForMediaPlayback = true
        configuration.allowsPictureInPictureMediaPlayback = true
        configuration.applicationNameForUserAgent = "SourTubeApp iOS"
        configuration.userContentController.add(self, name: "sourtube")

        web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true // swipe from the edge to go back
        web.allowsLinkPreview = false
        web.isOpaque = false
        web.backgroundColor = Self.pageColor
        web.scrollView.backgroundColor = Self.pageColor
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        // Below the status bar and beside the camera cut-out; down to the very bottom, where the page
        // itself leaves room for the home bar.
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            web.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])

        if server == nil { showConnect(error: nil) } else { showServer() }
    }

    // MARK: - The two things the window shows

    private func showConnect(error: String?) {
        guard let page = Bundle.main.url(forResource: "connect", withExtension: "html"),
              var parts = URLComponents(url: page, resolvingAgainstBaseURL: false) else { return }
        parts.queryItems = [
            URLQueryItem(name: "current", value: server?.absoluteString ?? ""),
            URLQueryItem(name: "error", value: error ?? ""),
        ]
        showingConnect = true
        web.loadFileURL(parts.url ?? page, allowingReadAccessTo: page.deletingLastPathComponent())
    }

    private func showServer() {
        guard let server = server else { return }
        showingConnect = false
        web.load(URLRequest(url: server))
    }

    // MARK: - What a page may ask the app to do

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let body = message.body as? [String: Any] else { return }
        if body["changeServer"] != nil {
            showConnect(error: nil)
        } else if let address = body["connect"] as? String {
            // Only the app's own connect page may change the server, never a page loaded from the network.
            guard showingConnect, message.frameInfo.request.url?.isFileURL == true else { return }
            connect(to: address)
        }
    }

    private func connect(to address: String) {
        let next: URL
        do {
            next = try Address.normalize(address)
        } catch {
            answerConnect((error as? Address.Problem)?.message ?? "That does not look like an address.")
            return
        }
        var request = URLRequest(url: next.appendingPathComponent("api/state"))
        request.timeoutInterval = 8
        request.cachePolicy = .reloadIgnoringLocalCacheData
        // Any answer will do: behind Umbrel's login the server answers with the login page.
        URLSession.shared.dataTask(with: request) { [weak self] _, response, _ in
            DispatchQueue.main.async {
                guard let self = self, self.showingConnect else { return }
                if response == nil {
                    self.answerConnect("Nothing answered at \(next.absoluteString). Check the address, and that this "
                        + "device is on the same network as your Umbrel. If iOS just asked whether SourTube may find "
                        + "devices on your local network, allow it and tap Connect again.")
                    return
                }
                self.server = next
                UserDefaults.standard.set(next.absoluteString, forKey: Self.serverKey)
                self.showServer()
            }
        }.resume()
    }

    private func answerConnect(_ error: String) {
        guard let data = try? JSONSerialization.data(withJSONObject: ["ok": false, "error": error]),
              let json = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.sourtubeConnected && window.sourtubeConnected(\(json))", completionHandler: nil)
    }

    // MARK: - Staying on the server

    // The window stays on the server (and Umbrel's login page); every other link opens in Safari.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = navigationAction.request.url else { return .cancel }
        if url.isFileURL { return showingConnect ? .allow : .cancel }
        if let frame = navigationAction.targetFrame, !frame.isMainFrame { return .allow }
        if let server = server, Address.sameMachine(url, server) { return .allow }
        if Address.isWeb(url) {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
            return .cancel
        }
        // about:blank, blob: and data: belong to the page itself
        let scheme = url.scheme?.lowercased() ?? ""
        return ["about", "blob", "data"].contains(scheme) ? .allow : .cancel
    }

    // A link that asks for a new window (a link in a video description): Safari.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, Address.isWeb(url) {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }
        return nil
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let problem = error as NSError
        // -999: a page load that was replaced by another one. 102: a link the app sent to Safari instead.
        if problem.code == NSURLErrorCancelled || (problem.domain == "WebKitErrorDomain" && problem.code == 102) { return }
        if showingConnect { return }
        showConnect(error: "Could not reach \(server?.absoluteString ?? "the server") (\(problem.localizedDescription)) "
            + "Is the SourTube server running, and is this device on the same network?")
    }

    // iOS stopped the page to free memory while the app was in the background: load it again.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if showingConnect { showConnect(error: nil) } else { showServer() }
    }
}
