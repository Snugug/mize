import Foundation
import UIKit
import WebKit

/// Modal browser sheet backed by `CaptureWebDataStore` (dedicated persistent cookies)
/// allowing users to sign in to paywalled/authenticated recipe sites and tap **Import Recipe**
/// to extract a `ScrapedPage` directly from the live DOM via `share-extractor.js`.
@MainActor
final class AuthenticatedCaptureService {
    func captureAuthenticatedPage(
        urlString: String,
        presenter: @MainActor () -> UIViewController?
    ) async throws -> [String: Any] {
        guard let url = URL(string: urlString.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = url.scheme?.lowercased(),
              (scheme == "http" || scheme == "https"),
              url.host != nil else {
            throw BridgeError.invalidParams("URL must be a valid http:// or https:// address")
        }

        try await SSRFGuard.validateURL(url)

        guard let hostVC = presenter() else {
            throw BridgeError.internalError("No active view controller to present capture sheet")
        }

        return try await withCheckedThrowingContinuation { continuation in
            let captureVC = AuthenticatedCaptureViewController(
                initialURL: url,
                dataStore: CaptureWebDataStore.shared.dataStore
            ) { result in
                switch result {
                case .success(let payload):
                    continuation.resume(returning: payload)
                case .failure(let error):
                    continuation.resume(throwing: error)
                }
            }

            let nav = UINavigationController(rootViewController: captureVC)
            nav.modalPresentationStyle = .pageSheet
            nav.presentationController?.delegate = captureVC
            hostVC.present(nav, animated: true)
        }
    }
}

@MainActor
private final class AuthenticatedCaptureViewController: UIViewController,
    WKNavigationDelegate,
    UIAdaptivePresentationControllerDelegate
{
    private static let maxExtractedJsonBytes = 512 * 1024 // 512 KB

    private let initialURL: URL
    private let dataStore: WKWebsiteDataStore
    private var completion: ((Result<[String: Any], Error>) -> Void)?

    private var webView: WKWebView!
    private let progressView = UIProgressView(progressViewStyle: .bar)
    private var progressObservation: NSKeyValueObservation?
    private var urlObservation: NSKeyValueObservation?
    private var canGoBackObservation: NSKeyValueObservation?
    private var canGoForwardObservation: NSKeyValueObservation?

    private lazy var backButton = UIBarButtonItem(
        image: UIImage(systemName: "chevron.backward"),
        style: .plain,
        target: self,
        action: #selector(goBack)
    )
    private lazy var forwardButton = UIBarButtonItem(
        image: UIImage(systemName: "chevron.forward"),
        style: .plain,
        target: self,
        action: #selector(goForward)
    )
    private lazy var reloadButton = UIBarButtonItem(
        image: UIImage(systemName: "arrow.clockwise"),
        style: .plain,
        target: self,
        action: #selector(reloadPage)
    )
    private lazy var importUIButton: UIButton = {
        var config = UIButton.Configuration.filled()
        config.title = "Import Recipe"
        config.baseBackgroundColor = UIColor(red: 0.56, green: 0.27, blue: 0.14, alpha: 1.0)
        config.baseForegroundColor = .white
        config.cornerStyle = .capsule
        config.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 14, bottom: 6, trailing: 14)

        return UIButton(configuration: config, primaryAction: UIAction { [weak self] _ in
            self?.importRecipeTapped()
        })
    }()
    private lazy var importButton = UIBarButtonItem(customView: importUIButton)

    init(
        initialURL: URL,
        dataStore: WKWebsiteDataStore,
        completion: @escaping (Result<[String: Any], Error>) -> Void
    ) {
        self.initialURL = initialURL
        self.dataStore = dataStore
        self.completion = completion
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        navigationItem.title = initialURL.host ?? "Sign In"
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .cancel,
            target: self,
            action: #selector(cancelTapped)
        )
        navigationItem.rightBarButtonItem = importButton

        navigationController?.isToolbarHidden = false
        toolbarItems = [
            backButton,
            UIBarButtonItem(barButtonSystemItem: .fixedSpace, target: nil, action: nil),
            forwardButton,
            UIBarButtonItem(barButtonSystemItem: .flexibleSpace, target: nil, action: nil),
            reloadButton,
        ]
        backButton.isEnabled = false
        forwardButton.isEnabled = false

        let config = WKWebViewConfiguration()
        config.websiteDataStore = dataStore
        config.allowsInlineMediaPlayback = true

        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.translatesAutoresizingMaskIntoConstraints = false

        progressView.translatesAutoresizingMaskIntoConstraints = false
        progressView.trackTintColor = .clear

        view.addSubview(webView)
        view.addSubview(progressView)

        NSLayoutConstraint.activate([
            progressView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            progressView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            progressView.trailingAnchor.constraint(equalTo: view.trailingAnchor),

            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])

        observeWebViewState()
        webView.load(URLRequest(url: initialURL))
    }

    // MARK: - WKNavigationDelegate (SSRF + Scheme Hardening)

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url,
              let scheme = url.scheme?.lowercased(),
              (scheme == "http" || scheme == "https"),
              url.host != nil else {
            decisionHandler(.cancel)
            return
        }

        Task { @MainActor in
            do {
                try await SSRFGuard.validateURL(url)
                decisionHandler(.allow)
            } catch {
                decisionHandler(.cancel)
            }
        }
    }

    private func observeWebViewState() {
        progressObservation = webView.observe(\.estimatedProgress, options: [.new]) { [weak self] wv, _ in
            Task { @MainActor in
                guard let self else { return }
                let progress = Float(wv.estimatedProgress)
                self.progressView.setProgress(progress, animated: true)
                self.progressView.isHidden = progress >= 1.0
            }
        }
        urlObservation = webView.observe(\.url, options: [.new]) { [weak self] wv, _ in
            Task { @MainActor in
                self?.navigationItem.title = wv.url?.host ?? self?.initialURL.host ?? "Sign In"
            }
        }
        canGoBackObservation = webView.observe(\.canGoBack, options: [.new]) { [weak self] wv, _ in
            Task { @MainActor in
                self?.backButton.isEnabled = wv.canGoBack
            }
        }
        canGoForwardObservation = webView.observe(\.canGoForward, options: [.new]) { [weak self] wv, _ in
            Task { @MainActor in
                self?.forwardButton.isEnabled = wv.canGoForward
            }
        }
    }

    @objc private func goBack() {
        webView.goBack()
    }

    @objc private func goForward() {
        webView.goForward()
    }

    @objc private func reloadPage() {
        webView.reload()
    }

    @objc private func cancelTapped() {
        dismiss(animated: true) {
            self.finish(.success(["cancelled": true]))
        }
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finish(.success(["cancelled": true]))
    }

    private func importRecipeTapped() {
        importUIButton.isEnabled = false
        importButton.isEnabled = false

        Task { @MainActor in
            do {
                let extractorSource = try Self.loadShareExtractorScript()
                // Execute share-extractor.js inside the isolated .defaultClient WKContentWorld
                // so untrusted page scripts in .page cannot tamper with extraction or globals.
                // Trailing `;null;` avoids WKError.javaScriptResultTypeIsUnsupported on function assignment.
                _ = try await webView.evaluateJavaScript(
                    "\(extractorSource)\n;null;",
                    in: nil,
                    in: .defaultClient
                )
                let rawResult = try await webView.evaluateJavaScript(
                    "globalThis.__mizeExtractRecipeJson()",
                    in: nil,
                    in: .defaultClient
                )
                guard let jsonString = rawResult as? String,
                      jsonString.utf8.count <= Self.maxExtractedJsonBytes,
                      let page = BridgeJSON.parseObject(from: jsonString) else {
                    throw BridgeError.internalError("Failed to extract recipe payload from page (invalid or exceeded 512 KB limit).")
                }

                dismiss(animated: true) {
                    self.finish(.success([
                        "cancelled": false,
                        "page": page,
                    ]))
                }
            } catch {
                self.importUIButton.isEnabled = true
                self.importButton.isEnabled = true
                guard presentedViewController == nil else { return }
                let alert = UIAlertController(
                    title: "Couldn't Extract Recipe",
                    message: error.localizedDescription,
                    preferredStyle: .alert
                )
                alert.addAction(UIAlertAction(title: "OK", style: .default))
                present(alert, animated: true)
            }
        }
    }

    private func finish(_ result: Result<[String: Any], Error>) {
        let cb = completion
        completion = nil
        cb?(result)
    }

    private static func loadShareExtractorScript() throws -> String {
        if let url = Bundle.main.url(forResource: "share-extractor", withExtension: "js"),
           let script = try? String(contentsOf: url, encoding: .utf8),
           !script.isEmpty {
            return script
        }
        throw BridgeError.internalError(
            "share-extractor.js is missing from the app bundle. Run `pnpm build:share-extractor` before building."
        )
    }
}
