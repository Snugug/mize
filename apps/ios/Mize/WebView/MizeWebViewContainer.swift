import SafariServices
import SwiftUI
import UIKit
import WebKit

/// SwiftUI wrapper hosting Mize's bundled `WKWebView` shell.
struct MizeWebViewContainer: UIViewControllerRepresentable {
    let bridgeRouter: BridgeRouter

    func makeUIViewController(context: Context) -> MizeWebViewController {
        MizeWebViewController(bridgeRouter: bridgeRouter)
    }

    func updateUIViewController(_ uiViewController: MizeWebViewController, context: Context) {
        // Persistent WKWebView instance; updates flow over the JS bridge.
    }
}

/// Hosts the full-bleed `WKWebView` serving `mize-app://app/` with:
/// - Spine background color `#24150b`
/// - `WKScriptMessageHandler` named `mizeBridge` (weakly proxied to avoid retain cycles)
/// - `WKNavigationDelegate` opening external `http(s)` links in `SFSafariViewController`
/// - `WKUIDelegate` handling `window.open` and JS alert/confirm/prompt dialogs
@MainActor
final class MizeWebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    static let spineBackgroundColor = UIColor(
        red: 0x24 / 255.0,
        green: 0x15 / 255.0,
        blue: 0x0b / 255.0,
        alpha: 1.0
    )

    private let bridgeRouter: BridgeRouter
    private let schemeHandler = BundleSchemeHandler()
    private var webView: WKWebView!

    init(bridgeRouter: BridgeRouter) {
        self.bridgeRouter = bridgeRouter
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        .lightContent
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.spineBackgroundColor

        let contentController = WKUserContentController()
        contentController.add(
            WeakScriptMessageHandler(delegate: bridgeRouter),
            name: BridgeRouter.messageHandlerName
        )

        let config = WKWebViewConfiguration()
        config.userContentController = contentController
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.setURLSchemeHandler(schemeHandler, forURLScheme: BundleSchemeHandler.scheme)

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = Self.spineBackgroundColor
        webView.scrollView.backgroundColor = Self.spineBackgroundColor
        webView.scrollView.contentInsetAdjustmentBehavior = .automatic
        webView.allowsBackForwardNavigationGestures = false

        #if DEBUG
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
        #endif

        self.webView = webView
        view.addSubview(webView)

        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])

        bridgeRouter.attach(webView: webView, hostViewController: self)
        webView.load(URLRequest(url: BundleSchemeHandler.entryURL))
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard BundleSchemeHandler.isAppOrigin(webView.url) else { return }
        bridgeRouter.markWebContentLoaded()
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }

        // Allow ONLY main-frame navigations to the bundled app origin (mize-app://app/...)
        if BundleSchemeHandler.isAppOrigin(url) {
            let isMainFrameTarget = navigationAction.targetFrame?.isMainFrame == true
            decisionHandler(isMainFrameTarget ? .allow : .cancel)
            return
        }

        // Block all subframes and non-link-activated navigations (including data:, blob:, file:, about:, javascript:)
        let isMainFrameLink =
            navigationAction.navigationType == .linkActivated &&
            navigationAction.sourceFrame.isMainFrame &&
            (navigationAction.targetFrame == nil || navigationAction.targetFrame?.isMainFrame == true)

        guard isMainFrameLink else {
            decisionHandler(.cancel)
            return
        }

        let scheme = url.scheme?.lowercased() ?? ""

        // Open external http(s) links ONLY on main-frame user link activation in SFSafariViewController (#3 §1.4)
        if scheme == "http" || scheme == "https" {
            try? bridgeRouter.openExternalURL(url.absoluteString)
            decisionHandler(.cancel)
            return
        }

        // Restrict UIApplication.shared.open to mailto: ONLY on main-frame user link activation
        if scheme == "mailto", UIApplication.shared.canOpenURL(url) {
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
            return
        }

        decisionHandler(.cancel)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        guard navigationResponse.isForMainFrame,
              BundleSchemeHandler.isAppOrigin(navigationResponse.response.url) else {
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    // MARK: - WKUIDelegate

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if navigationAction.navigationType == .linkActivated,
           navigationAction.sourceFrame.isMainFrame,
           let url = navigationAction.request.url,
           let scheme = url.scheme?.lowercased(),
           (scheme == "http" || scheme == "https") {
            try? bridgeRouter.openExternalURL(url.absoluteString)
        }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        guard presentedViewController == nil, view.window != nil else {
            completionHandler()
            return
        }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(alert, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        guard presentedViewController == nil, view.window != nil else {
            completionHandler(false)
            return
        }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        guard presentedViewController == nil, view.window != nil else {
            completionHandler(nil)
            return
        }
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { textField in
            textField.text = defaultText
        }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
            completionHandler(alert.textFields?.first?.text)
        })
        present(alert, animated: true)
    }
}

/// Breaks the strong reference cycle between `WKUserContentController` and `BridgeRouter`.
private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    private weak var delegate: WKScriptMessageHandler?

    init(delegate: WKScriptMessageHandler) {
        self.delegate = delegate
        super.init()
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        delegate?.userContentController(userContentController, didReceive: message)
    }
}
