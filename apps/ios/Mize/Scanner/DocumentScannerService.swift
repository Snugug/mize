import AVFoundation
import Foundation
import ImageIO
import UIKit
import Vision
import VisionKit

/// Native document scanner (`VNDocumentCameraViewController`) and on-device Vision OCR
/// (`VNRecognizeTextRequest` with `.accurate` + language correction) for cookbook pages and photos.
final class DocumentScannerService: NSObject {
    static let maxImageDimension: CGFloat = 1200
    static let dishPhotoTextThreshold = 20

    var isSupported: Bool {
        VNDocumentCameraViewController.isSupported
    }

    // MARK: - scanner.scanRecipePages

    func scanRecipePages(
        maxPages: Int,
        includeImages: Bool,
        presenter: @escaping @MainActor () -> UIViewController?
    ) async throws -> [String: Any] {
        guard VNDocumentCameraViewController.isSupported else {
            throw BridgeError.internalError("Document scanner is not supported on this device")
        }

        try await ensureCameraPermission()

        let limit = max(1, min(maxPages, 30))
        let scannedImages: [UIImage]? = try await withCheckedThrowingContinuation { continuation in
            Task { @MainActor in
                guard let hostVC = presenter() else {
                    continuation.resume(
                        throwing: BridgeError.internalError("No active view controller to present scanner")
                    )
                    return
                }

                let coordinator = ScannerCoordinator(
                    maxPages: limit,
                    completion: { result in
                        switch result {
                        case .success(let images):
                            continuation.resume(returning: images)
                        case .failure(let error):
                            continuation.resume(throwing: error)
                        }
                    }
                )

                let scannerVC = VNDocumentCameraViewController()
                scannerVC.delegate = coordinator
                // Retain coordinator for the lifetime of the presented controller
                objc_setAssociatedObject(
                    scannerVC,
                    &ScannerCoordinator.associatedKey,
                    coordinator,
                    .OBJC_ASSOCIATION_RETAIN_NONATOMIC
                )
                hostVC.present(scannerVC, animated: true)
            }
        }

        guard let scannedImages else {
            return ["cancelled": true, "pages": []]
        }

        let pages = try await Task.detached(priority: .userInitiated) {
            try scannedImages.map { image -> [String: Any] in
                let text = try Self.recognizeText(in: image)
                var page: [String: Any] = ["text": text]

                let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
                if includeImages || trimmed.count < Self.dishPhotoTextThreshold {
                    if let jpegData = Self.encodeResizedJPEG(image, maxDimension: Self.maxImageDimension) {
                        page["imageBase64"] = jpegData.base64EncodedString()
                        page["mimeType"] = "image/jpeg"
                    }
                }
                return page
            }
        }.value

        return [
            "cancelled": false,
            "pages": pages,
        ]
    }

    // MARK: - scanner.ocrImages

    static let maxOcrImages = 30
    static let maxOcrImageBytes = 15 * 1024 * 1024 // 15 MB
    private static let maxOcrBase64Chars = ((maxOcrImageBytes + 2) / 3) * 4 + 4096

    func ocrImages(_ images: [[String: Any]]) async throws -> [String: Any] {
        guard images.count <= Self.maxOcrImages else {
            throw BridgeError.invalidParams("Too many images for OCR (maximum \(Self.maxOcrImages))")
        }

        let pages: [[String: Any]] = try await Task.detached(priority: .userInitiated) {
            var results: [[String: Any]] = []
            results.reserveCapacity(images.count)

            for item in images {
                guard let rawBase64 = item["base64"] as? String else {
                    throw BridgeError.invalidParams("Each image in scanner.ocrImages must include 'base64'")
                }
                guard rawBase64.utf8.count <= Self.maxOcrBase64Chars else {
                    throw BridgeError.invalidParams("OCR image exceeds maximum allowed size of 15 MB")
                }
                let cleaned = Self.stripDataURIPrefix(rawBase64)
                guard let data = Data(base64Encoded: cleaned, options: .ignoreUnknownCharacters),
                      !data.isEmpty,
                      data.count <= Self.maxOcrImageBytes,
                      let uiImage = UIImage(data: data) else {
                    throw BridgeError.invalidParams("Unable to decode base64 image for OCR or image exceeds 15 MB")
                }

                let text = try Self.recognizeText(in: uiImage)
                results.append(["text": text])
            }
            return results
        }.value

        return ["pages": pages]
    }

    // MARK: - Vision OCR Pipeline

    private static func recognizeText(in image: UIImage) throws -> String {
        guard let cgImage = image.cgImage else {
            return ""
        }
        let orientation = CGImagePropertyOrientation(image.imageOrientation)
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true

        let handler = VNImageRequestHandler(cgImage: cgImage, orientation: orientation, options: [:])
        do {
            try handler.perform([request])
        } catch {
            throw BridgeError.internalError("Vision text recognition failed: \(error.localizedDescription)")
        }

        let observations = request.results ?? []
        guard !observations.isEmpty else { return "" }

        // Sort into natural top-to-bottom, left-to-right reading order.
        // Vision bounding boxes use normalized coordinates with origin at bottom-left.
        struct TextLine {
            let text: String
            let box: CGRect
        }

        let candidates: [TextLine] = observations.compactMap { obs in
            guard let top = obs.topCandidates(1).first else { return nil }
            let trimmed = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return nil }
            return TextLine(text: trimmed, box: obs.boundingBox)
        }

        guard !candidates.isEmpty else { return "" }

        // Sort initially top-to-bottom (descending midY)
        let topDown = candidates.sorted { $0.box.midY > $1.box.midY }

        // Cluster lines sharing the same horizontal row, then order each row left-to-right
        var rows: [[TextLine]] = []
        for item in topDown {
            if var lastRow = rows.last, let anchor = lastRow.first {
                let tolerance = max(anchor.box.height, item.box.height) * 0.5
                if abs(anchor.box.midY - item.box.midY) <= tolerance {
                    lastRow.append(item)
                    rows[rows.count - 1] = lastRow
                    continue
                }
            }
            rows.append([item])
        }

        let orderedLines = rows.map { row in
            row.sorted { $0.box.minX < $1.box.minX }
                .map(\.text)
                .joined(separator: " ")
        }

        return orderedLines.joined(separator: "\n")
    }

    // MARK: - Image Resizing & Permissions

    static func encodeResizedJPEG(
        _ image: UIImage,
        maxDimension: CGFloat = 1200,
        quality: CGFloat = 0.82
    ) -> Data? {
        let size = image.size
        let longest = max(size.width, size.height)
        guard longest > 0 else { return nil }

        let targetImage: UIImage
        if longest > maxDimension {
            let scale = maxDimension / longest
            let newSize = CGSize(
                width: (size.width * scale).rounded(),
                height: (size.height * scale).rounded()
            )
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1.0
            let renderer = UIGraphicsImageRenderer(size: newSize, format: format)
            targetImage = renderer.image { _ in
                image.draw(in: CGRect(origin: .zero, size: newSize))
            }
        } else {
            targetImage = image
        }

        return targetImage.jpegData(compressionQuality: quality)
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

    private static func stripDataURIPrefix(_ raw: String) -> String {
        if raw.hasPrefix("data:"), let comma = raw.firstIndex(of: ",") {
            return String(raw[raw.index(after: comma)...])
        }
        return raw
    }
}

// MARK: - VNDocumentCameraViewController Delegate Coordinator

private final class ScannerCoordinator: NSObject, VNDocumentCameraViewControllerDelegate {
    static var associatedKey: UInt8 = 0

    private let maxPages: Int
    private var completion: ((Result<[UIImage]?, Error>) -> Void)?

    init(maxPages: Int, completion: @escaping (Result<[UIImage]?, Error>) -> Void) {
        self.maxPages = maxPages
        self.completion = completion
    }

    private func finish(_ result: Result<[UIImage]?, Error>) {
        let cb = completion
        completion = nil
        cb?(result)
    }

    func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
        controller.dismiss(animated: true) {
            self.finish(.success(nil))
        }
    }

    func documentCameraViewController(
        _ controller: VNDocumentCameraViewController,
        didFailWithError error: Error
    ) {
        controller.dismiss(animated: true) {
            self.finish(.failure(BridgeError.internalError("Document scan failed: \(error.localizedDescription)")))
        }
    }

    func documentCameraViewController(
        _ controller: VNDocumentCameraViewController,
        didFinishWith scan: VNDocumentCameraScan
    ) {
        let count = min(scan.pageCount, maxPages)
        var images: [UIImage] = []
        images.reserveCapacity(count)
        for idx in 0..<count {
            images.append(scan.imageOfPage(at: idx))
        }
        controller.dismiss(animated: true) {
            self.finish(.success(images))
        }
    }
}

private extension CGImagePropertyOrientation {
    init(_ uiOrientation: UIImage.Orientation) {
        switch uiOrientation {
        case .up: self = .up
        case .upMirrored: self = .upMirrored
        case .down: self = .down
        case .downMirrored: self = .downMirrored
        case .left: self = .left
        case .leftMirrored: self = .leftMirrored
        case .right: self = .right
        case .rightMirrored: self = .rightMirrored
        @unknown default: self = .up
        }
    }
}
