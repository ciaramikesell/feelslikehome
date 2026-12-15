// Founder phone test UI (Debug + FLH_SHARE_DIAGNOSTICS only). Shows a
// metadata-only report of what the share delivered and lets the founder copy
// it. It opens nothing, sends nothing and saves nothing. Copying happens only
// when the founder taps "Copy report".
// See docs/property-intelligence/share-once-phone-test.md.

#if DEBUG && FLH_SHARE_DIAGNOSTICS
import UIKit
import ImageIO
import UniformTypeIdentifiers

extension ShareViewController {
    /// Replaces the normal handoff while the diagnostic switch is on.
    func showShareDiagnostics() {
        let diagnostics = ShareDiagnosticsViewController()
        diagnostics.onDone = { [weak self] in self?.extensionContext?.completeRequest(returningItems: nil) }
        addChild(diagnostics)
        diagnostics.view.frame = view.bounds
        diagnostics.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(diagnostics.view)
        diagnostics.didMove(toParent: self)
        let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        Task { @MainActor in
            let described = await ShareDiagnosticsCollector.describe(items)
            diagnostics.show(ShareDiagnosticsReport.render(
                items: described,
                osVersion: UIDevice.current.systemVersion,
                deviceModel: UIDevice.current.model, // "iPhone" / "iPad" only; no identifier
                date: Date()
            ))
        }
    }
}

enum ShareDiagnosticsCollector {
    static func describe(_ items: [NSExtensionItem]) async -> [ShareDiagnosticsItem] {
        var result: [ShareDiagnosticsItem] = []
        for item in items {
            var attachments: [ShareDiagnosticsAttachment] = []
            for provider in item.attachments ?? [] {
                attachments.append(await describe(provider))
            }
            result.append(ShareDiagnosticsItem(
                titleCharacters: item.attributedTitle.map { $0.length },
                contentTextCharacters: item.attributedContentText.map { $0.length },
                attachments: attachments
            ))
        }
        return result
    }

    static func describe(_ provider: NSItemProvider) async -> ShareDiagnosticsAttachment {
        let types = provider.registeredTypeIdentifiers
        var payloads: [ShareDiagnosticsPayload] = []
        let conforming = { (target: UTType) in types.first { UTType($0)?.conforms(to: target) == true } }

        if let imageType = conforming(.image) {
            payloads.append(await describeImage(provider, type: imageType))
        }
        if let urlType = conforming(.url) {
            let value = try? await provider.loadItem(forTypeIdentifier: urlType)
            if let url = value as? URL {
                // A file URL is how images usually arrive; report it as a file, never its path.
                payloads.append(url.isFileURL ? .url(scheme: "file", host: nil, pathSegments: 0, hasQuery: false, hasFragment: false)
                                              : ShareDiagnosticsReport.describeURL(url))
            } else if let string = value as? String, let url = URL(string: string) {
                payloads.append(ShareDiagnosticsReport.describeURL(url))
            } else if let data = value as? Data, let url = URL(string: String(decoding: data, as: UTF8.self)) {
                payloads.append(ShareDiagnosticsReport.describeURL(url))
            } else {
                payloads.append(.unreadable(typeIdentifier: urlType))
            }
        }
        if let textType = conforming(.plainText) ?? conforming(.text) {
            let value = try? await provider.loadItem(forTypeIdentifier: textType)
            if let string = value as? String {
                payloads.append(ShareDiagnosticsReport.describeText(string))
            } else if let data = value as? Data {
                payloads.append(ShareDiagnosticsReport.describeText(String(decoding: data, as: UTF8.self)))
            } else if let attributed = value as? NSAttributedString {
                payloads.append(ShareDiagnosticsReport.describeText(attributed.string))
            } else if value is URL {
                payloads.append(.text(characters: 0, lines: 0, urlHosts: [], otherURLs: 0))
            } else {
                payloads.append(.unreadable(typeIdentifier: textType))
            }
        }
        return ShareDiagnosticsAttachment(typeIdentifiers: types, payloads: payloads)
    }

    /// Pixel size from image properties only (no decoding), byte size from the file or data.
    static func describeImage(_ provider: NSItemProvider, type: String) async -> ShareDiagnosticsPayload {
        let value = try? await provider.loadItem(forTypeIdentifier: type)
        if let url = value as? URL, url.isFileURL {
            let size = pixelSize(CGImageSourceCreateWithURL(url as CFURL, nil))
            let bytes = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize
            return .image(representation: "file", width: size?.0, height: size?.1, bytes: bytes)
        }
        if let data = value as? Data {
            let size = pixelSize(CGImageSourceCreateWithData(data as CFData, nil))
            return .image(representation: "data", width: size?.0, height: size?.1, bytes: data.count)
        }
        if let image = value as? UIImage {
            return .image(representation: "image object", width: Int(image.size.width * image.scale),
                          height: Int(image.size.height * image.scale), bytes: nil)
        }
        return .unreadable(typeIdentifier: type)
    }

    static func pixelSize(_ source: CGImageSource?) -> (Int, Int)? {
        guard let source,
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int else { return nil }
        return (width, height)
    }
}

final class ShareDiagnosticsViewController: UIViewController {
    var onDone: (() -> Void)?
    private let reportView = UITextView()
    private let copyButton = UIButton(type: .system)
    private let doneButton = UIButton(type: .system)
    private var report = ""

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        let title = UILabel()
        title.text = "FLH share diagnostics (debug build)"
        title.font = .preferredFont(forTextStyle: .headline)
        title.adjustsFontForContentSizeCategory = true
        title.numberOfLines = 0

        reportView.isEditable = false
        reportView.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .monospacedSystemFont(ofSize: 13, weight: .regular))
        reportView.adjustsFontForContentSizeCategory = true
        reportView.text = "Reading what was shared…"
        reportView.accessibilityLabel = "Diagnostic report"

        copyButton.setTitle("Copy report", for: .normal)
        copyButton.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        copyButton.isEnabled = false
        copyButton.addTarget(self, action: #selector(copyReport), for: .touchUpInside)

        doneButton.setTitle("Done", for: .normal)
        doneButton.addTarget(self, action: #selector(finish), for: .touchUpInside)

        let buttons = UIStackView(arrangedSubviews: [copyButton, doneButton])
        buttons.axis = .horizontal
        buttons.distribution = .fillEqually
        let stack = UIStackView(arrangedSubviews: [title, reportView, buttons])
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 16),
            stack.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -16),
            stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
            buttons.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
        ])
    }

    func show(_ text: String) {
        report = text
        reportView.text = text
        copyButton.isEnabled = true
    }

    @objc private func copyReport() {
        UIPasteboard.general.string = report
        copyButton.setTitle("Copied", for: .normal)
    }

    @objc private func finish() { onDone?() }
}
#endif
