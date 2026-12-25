import SwiftUI
import WebKit
import QuickLook
import SafariServices

// adresse de ton instance : AGENT_URL dans project.yml
private let home = URL(string: Bundle.main.object(forInfoDictionaryKey: "AgentURL") as? String ?? "")
    ?? URL(string: "https://agent.example.com/businessagent/")!

@main
struct BusinessAgentApp: App {
    var body: some Scene { WindowGroup { RootView() } }
}

struct RootView: View {
    @StateObject private var web = Web()
    @Environment(\.scenePhase) private var phase
    var body: some View {
        ZStack {
            Color("Back").ignoresSafeArea()
            // la page gère elle-même les zones sûres (env(safe-area-inset-*))
            WebView(view: web.view).ignoresSafeArea()
            if let error = web.error {
                VStack(spacing: 14) {
                    Text("Serveur injoignable").font(.headline)
                    Text(error).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    Button("Réessayer") { web.load() }.buttonStyle(.borderedProminent)
                }.padding(30).frame(maxWidth: .infinity, maxHeight: .infinity).background(Color("Back"))
            }
        }
        .quickLookPreview($web.preview)
        .onChange(of: phase) { _, p in if p == .active && web.error != nil { web.load() } }
    }
}

struct WebView: UIViewRepresentable {
    let view: WKWebView
    func makeUIView(context: Context) -> WKWebView { view }
    func updateUIView(_ v: WKWebView, context: Context) {}
}

@MainActor
final class Web: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let view: WKWebView
    @Published var error: String?
    @Published var preview: URL?
    private var target: URL?

    override init() {
        let c = WKWebViewConfiguration()
        c.websiteDataStore = .default()
        c.applicationNameForUserAgent = "BusinessAgentApp" // le serveur garde alors la session un an
        c.allowsInlineMediaPlayback = true
        #if DEBUG && targetEnvironment(simulator)
        c.preferences.javaScriptCanOpenWindowsAutomatically = true // essais : BA_JS « touche » les liens
        #endif
        view = WKWebView(frame: .zero, configuration: c)
        super.init()
        view.navigationDelegate = self
        view.uiDelegate = self
        view.isOpaque = false
        view.backgroundColor = UIColor(named: "Back")
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.scrollView.isScrollEnabled = false // seules les zones de la page défilent
        view.scrollView.bounces = false
        #if DEBUG && targetEnvironment(simulator)
        if let token = ProcessInfo.processInfo.environment["BA_SESSION"],
           let cookie = HTTPCookie(properties: [.domain: home.host ?? "", .path: "/businessagent", .name: "ba_session", .value: token, .secure: "TRUE"]) {
            c.websiteDataStore.httpCookieStore.setCookie(cookie) { [weak self] in self?.load() }
            return
        }
        #endif
        load()
    }

    func load() {
        error = nil
        view.load(URLRequest(url: home))
    }

    private func isOurs(_ url: URL) -> Bool { url.host == home.host && url.path.hasPrefix("/businessagent") }

    func webView(_ w: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if isOurs(url) { return action.shouldPerformDownload ? .download : .allow }
        if action.targetFrame == nil { return .allow } // nouvel onglet : traité par createWebViewWith (reste dans l'app)
        if url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" { return .allow }
        if ["http", "https", "mailto", "tel"].contains(url.scheme ?? "") { await UIApplication.shared.open(url) }
        return .cancel
    }

    func webView(_ w: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        let disposition = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
        return disposition.hasPrefix("attachment") || !response.canShowMIMEType ? .download : .allow
    }

    func webView(_ w: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ w: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    // liens « nouvel onglet » : nos fichiers s'ouvrent en aperçu, le reste dans Safari
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = action.request.url else { return nil }
        if isOurs(url) && url.path.contains("/api/") { w.startDownload(using: action.request) { $0.delegate = self } }
        else if ["http", "https"].contains(url.scheme ?? ""), let top = w.window?.rootViewController {
            top.present(SFSafariViewController(url: url), animated: true) // l'onglet Liens reste dans l'app
        } else { UIApplication.shared.open(url) }
        return nil
    }

    func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename name: String) async -> URL? {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let file = dir.appendingPathComponent((name as NSString).lastPathComponent)
        target = file
        return file
    }
    func downloadDidFinish(_ d: WKDownload) { preview = target } // aperçu iOS, avec le bouton Partager

    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { fail(e) }
    func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { fail(e) }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
        error = nil
        #if DEBUG && targetEnvironment(simulator)
        if let js = ProcessInfo.processInfo.environment["BA_JS"] { w.evaluateJavaScript("setTimeout(()=>{\(js)},1500);0") }
        #endif
    }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { load() }
    private func fail(_ e: Error) {
        let ns = e as NSError
        if ns.code == NSURLErrorCancelled || (ns.domain == "WebKitErrorDomain" && ns.code == 102) { return } // 102 : devenu un téléchargement
        error = ns.localizedDescription
    }
}
