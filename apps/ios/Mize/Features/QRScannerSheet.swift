import AVFoundation
import Foundation
import UIKit

/// Native camera QR code scanner for P2P sync pairing (`qr.scanSyncCode`).
/// Extracts `/sync/<CODE>` from `mize.place`, `mize.app`, or `mize://` URLs,
/// or raw Crockford Base32 codes (`XXXX-XXXX` / `XXXXXXXX`).
final class QRScannerService {
    var isSupported: Bool {
        AVCaptureDevice.default(for: .video) != nil
    }

    func scanSyncCode(presenter: @escaping @MainActor () -> UIViewController?) async throws -> [String: Any] {
        guard isSupported else {
            throw BridgeError.internalError("Camera is not available on this device.")
        }

        try await ensureCameraPermission()

        return try await withCheckedThrowingContinuation { continuation in
            Task { @MainActor in
                guard let hostVC = presenter() else {
                    continuation.resume(
                        throwing: BridgeError.internalError("No active view controller to present QR scanner")
                    )
                    return
                }

                let scannerVC = QRScannerViewController { result in
                    switch result {
                    case .success(let payload):
                        continuation.resume(returning: payload)
                    case .failure(let error):
                        continuation.resume(throwing: error)
                    }
                }
                let nav = UINavigationController(rootViewController: scannerVC)
                nav.modalPresentationStyle = .fullScreen
                hostVC.present(nav, animated: true)
            }
        }
    }

    private func ensureCameraPermission() async throws {
        let status = AVCaptureDevice.authorizationStatus(for: .video)
        switch status {
        case .authorized:
            return
        case .notDetermined:
            let granted = await AVCaptureDevice.requestAccess(for: .video)
            if !granted {
                throw BridgeError.permissionDenied("Camera access was denied.")
            }
        case .denied, .restricted:
            throw BridgeError.permissionDenied("Camera access is denied. Enable Camera permission for Mize in Settings.")
        @unknown default:
            throw BridgeError.permissionDenied("Camera permission unavailable.")
        }
    }

    private static let allowedSyncHosts: Set<String> = [
        "mize.place", "www.mize.place", "mize.app", "www.mize.app",
    ]
    private static let maxQRPayloadLength = 2048

    /// Parses a scanned QR string into `{ code, url? }`, strictly requiring either:
    /// - `https://(www.)mize.(place|app)/sync/<CROCKFORD_CODE>`
    /// - `mize://sync/<CROCKFORD_CODE>`
    /// - a raw Crockford Base32 sync code (`XXXX-XXXX` / `XXXXXXXX`)
    static func parseQRPayload(_ raw: String) -> [String: Any]? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= Self.maxQRPayloadLength else { return nil }

        // Check URL form: https://mize.place/sync/<CODE>, https://mize.app/sync/<CODE>, mize://sync/<CODE>
        if let url = URL(string: trimmed), let scheme = url.scheme?.lowercased() {
            if scheme == "https" {
                guard let host = url.host?.lowercased(),
                      Self.allowedSyncHosts.contains(host),
                      let extractedCode = extractSyncCode(from: url) else {
                    return nil
                }
                return ["url": trimmed, "code": extractedCode]
            }

            if scheme == "mize" {
                guard url.host?.lowercased() == "sync",
                      let extractedCode = extractSyncCode(from: url) else {
                    return nil
                }
                return ["url": trimmed, "code": extractedCode]
            }

            return nil
        }

        // Check raw Crockford Base32 sync code (XXXX-XXXX or XXXXXXXX)
        if let normalized = matchRawCrockfordCode(trimmed) {
            return ["code": normalized]
        }

        return nil
    }

    private static func extractSyncCode(from url: URL) -> String? {
        let parts = url.pathComponents.filter { $0 != "/" }
        if url.scheme?.lowercased() == "mize", url.host?.lowercased() == "sync" {
            guard parts.count == 1 else { return nil }
            return matchRawCrockfordCode(parts[0])
        }

        guard parts.count == 2, parts[0].lowercased() == "sync" else {
            return nil
        }
        return matchRawCrockfordCode(parts[1])
    }

    private static func matchRawCrockfordCode(_ raw: String) -> String? {
        let upper = raw.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let pattern = #"^[0-9A-HJKMNP-TV-Z]{4}-?[0-9A-HJKMNP-TV-Z]{4}$"#
        guard upper.range(of: pattern, options: .regularExpression) != nil else {
            return nil
        }
        let compact = upper.replacingOccurrences(of: "-", with: "")
        let prefix = compact.prefix(4)
        let suffix = compact.suffix(4)
        return "\(prefix)-\(suffix)"
    }
}

@MainActor
private final class QRScannerViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private var completion: ((Result<[String: Any], Error>) -> Void)?
    private let captureSession = AVCaptureSession()
    private let sessionQueue = DispatchQueue(label: "app.mize.qr-scanner")
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private var hasHandledResult = false

    init(completion: @escaping (Result<[String: Any], Error>) -> Void) {
        self.completion = completion
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        navigationItem.title = "Scan Sync QR Code"
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .cancel,
            target: self,
            action: #selector(cancelTapped)
        )

        let appearance = UINavigationBarAppearance()
        appearance.configureWithOpaqueBackground()
        appearance.backgroundColor = UIColor(red: 0.141, green: 0.082, blue: 0.043, alpha: 1.0)
        appearance.titleTextAttributes = [.foregroundColor: UIColor.white]
        navigationController?.navigationBar.standardAppearance = appearance
        navigationController?.navigationBar.scrollEdgeAppearance = appearance
        navigationController?.navigationBar.tintColor = .white

        configureCaptureSession()
        configureOverlay()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        previewLayer?.frame = view.bounds
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        sessionQueue.async { [captureSession] in
            if !captureSession.isRunning {
                captureSession.startRunning()
            }
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        sessionQueue.async { [captureSession] in
            if captureSession.isRunning {
                captureSession.stopRunning()
            }
        }
    }

    private func configureCaptureSession() {
        guard let device = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: device),
              captureSession.canAddInput(input) else {
            finish(.failure(BridgeError.internalError("Unable to initialize camera input.")))
            return
        }
        captureSession.addInput(input)

        let metadataOutput = AVCaptureMetadataOutput()
        guard captureSession.canAddOutput(metadataOutput) else {
            finish(.failure(BridgeError.internalError("Unable to initialize QR metadata output.")))
            return
        }
        captureSession.addOutput(metadataOutput)
        metadataOutput.setMetadataObjectsDelegate(self, queue: DispatchQueue.main)
        metadataOutput.metadataObjectTypes = [.qr]

        let preview = AVCaptureVideoPreviewLayer(session: captureSession)
        preview.videoGravity = .resizeAspectFill
        preview.frame = view.bounds
        view.layer.addSublayer(preview)
        self.previewLayer = preview
    }

    private func configureOverlay() {
        let guideBox = UIView()
        guideBox.translatesAutoresizingMaskIntoConstraints = false
        guideBox.layer.borderColor = UIColor.white.withAlphaComponent(0.85).cgColor
        guideBox.layer.borderWidth = 2.5
        guideBox.layer.cornerRadius = 16
        guideBox.backgroundColor = .clear
        guideBox.isUserInteractionEnabled = false

        let hintLabel = UILabel()
        hintLabel.translatesAutoresizingMaskIntoConstraints = false
        hintLabel.text = "Point at the QR code shown on your other device"
        hintLabel.textColor = .white
        hintLabel.font = .preferredFont(forTextStyle: .callout)
        hintLabel.textAlignment = .center
        hintLabel.numberOfLines = 2
        hintLabel.backgroundColor = UIColor.black.withAlphaComponent(0.55)
        hintLabel.layer.cornerRadius = 10
        hintLabel.layer.masksToBounds = true

        view.addSubview(guideBox)
        view.addSubview(hintLabel)

        NSLayoutConstraint.activate([
            guideBox.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            guideBox.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: -24),
            guideBox.widthAnchor.constraint(equalToConstant: 240),
            guideBox.heightAnchor.constraint(equalToConstant: 240),

            hintLabel.topAnchor.constraint(equalTo: guideBox.bottomAnchor, constant: 24),
            hintLabel.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 32),
            hintLabel.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -32),
            hintLabel.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
        ])
    }

    @objc private func cancelTapped() {
        guard !hasHandledResult else { return }
        hasHandledResult = true
        dismiss(animated: true) {
            self.finish(.success(["cancelled": true]))
        }
    }

    nonisolated func metadataOutput(
        _ output: AVCaptureMetadataOutput,
        didOutput metadataObjects: [AVMetadataObject],
        from connection: AVCaptureConnection
    ) {
        guard let readable = metadataObjects.first as? AVMetadataMachineReadableCodeObject,
              let stringValue = readable.stringValue else {
            return
        }

        Task { @MainActor in
            guard !self.hasHandledResult,
                  let parsed = QRScannerService.parseQRPayload(stringValue) else {
                return
            }
            self.hasHandledResult = true

            let feedback = UINotificationFeedbackGenerator()
            feedback.notificationOccurred(.success)

            self.sessionQueue.async { [captureSession = self.captureSession] in
                if captureSession.isRunning {
                    captureSession.stopRunning()
                }
            }

            self.dismiss(animated: true) {
                self.finish(.success(parsed))
            }
        }
    }

    private func finish(_ result: Result<[String: Any], Error>) {
        let cb = completion
        completion = nil
        cb?(result)
    }
}
