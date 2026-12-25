import UIKit
import WebKit

/// One local, transparent WebKit layer. It receives milestones, never camera
/// frames, location coordinates, or the measurements used by the estimators.
final class ARCloudTransition: NSObject, WKNavigationDelegate {
    struct State: Equatable, Encodable {
        let gps: Bool
        let tracking: Bool
        let heading: Bool
        let gpsProgress: Double
        let headingProgress: Double
        let trackingProgress: Double

        init(gps: Bool = false, tracking: Bool = false, heading: Bool = false,
             normalFrame: Bool = false, pairs: Int = 0, samples: Int = 0) {
            self.gps = gps
            self.tracking = tracking
            self.heading = heading
            // Partial evidence only. Counts cannot complete a readiness check.
            // ARKit can already have a normal frame while fusion is paused.
            trackingProgress = tracking ? 1 : (normalFrame ? 0.75 : 0)
            gpsProgress = gps ? 1 : Double(min(pairs, 3)) / 3
            headingProgress = heading ? 1 : Double(min(samples, 8)) / 8
        }

        var ready: Bool { gps && tracking && heading }
    }

    private final class Receiver: NSObject, WKScriptMessageHandler {
        weak var owner: ARCloudTransition?
        func userContentController(_ userContentController: WKUserContentController,
                                   didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, let owner = owner,
                  let version = message.body as? Int, version == owner.revision,
                  owner.active, owner.latest.ready else { return }
            owner.onFinish?(true)
        }
    }

    private let web: WKWebView
    private let dismissButton = UIButton(type: .system)
    private var loaded = false
    private var started = false
    private var latest = State()
    private var revision = 0
    private(set) var active = false
    private var hud: [(UIView, CGFloat)] = []
    var onFinish: ((Bool) -> Void)?

    init?(behind map: UIView) {
        guard let parent = map.superview,
              let file = Bundle.main.url(forResource: "pullup-ar-transition-v15", withExtension: "html")
        else { return nil }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let receiver = Receiver()
        config.userContentController.add(receiver, name: "pullupTransition")
        web = WKWebView(frame: parent.bounds, configuration: config)
        super.init()
        receiver.owner = self
        web.navigationDelegate = self
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.isOpaque = false
        web.backgroundColor = .clear
        web.underPageBackgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.isScrollEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsLinkPreview = false
        web.accessibilityElementsHidden = true
        parent.insertSubview(web, belowSubview: map)
        // The document paints a stationary first frame while the map is open.
        // There is no animation loop until the user actually enters AR.
        web.loadFileURL(file, allowingReadAccessTo: file)
    }

    func begin(above camera: UIView) {
        guard let parent = web.superview else { onFinish?(false); return }
        active = true
        web.accessibilityElementsHidden = false
        parent.bringSubviewToFront(web)
        // Keep ARSCNView attached and rendering. Only hide its sibling HUD.
        for view in parent.subviews where view !== camera && view !== web {
            hud.append((view, view.alpha))
            view.alpha = 0
        }
        // Poor indoor GPS can leave the overlay waiting indefinitely. The
        // user can dismiss it without changing the session or its readiness.
        var config = UIButton.Configuration.tinted()
        config.title = "Скрыть заставку"
        config.baseForegroundColor = .white
        config.background.backgroundColor = UIColor.black.withAlphaComponent(0.65)
        config.cornerStyle = .capsule
        dismissButton.configuration = config
        dismissButton.accessibilityHint = "Калибровка продолжится"
        dismissButton.isHidden = true
        dismissButton.translatesAutoresizingMaskIntoConstraints = false
        dismissButton.addAction(UIAction { [weak self] _ in
            self?.onFinish?(false)
        }, for: .touchUpInside)
        parent.addSubview(dismissButton)
        NSLayoutConstraint.activate([
            dismissButton.centerXAnchor.constraint(equalTo: parent.centerXAnchor),
            dismissButton.topAnchor.constraint(equalTo: parent.safeAreaLayoutGuide.topAnchor, constant: 48),
            dismissButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        ])
        DispatchQueue.main.asyncAfter(deadline: .now()+10) { [weak self] in
            guard let self = self, self.active else { return }
            self.dismissButton.isHidden = false
        }
        // Independent of camera callbacks, including a stalled AR session.
        DispatchQueue.main.asyncAfter(deadline: .now()+12) { [weak self] in
            guard let self = self, self.active else { return }
            self.onFinish?(false)
        }
        send()
    }

    func update(_ state: State) {
        guard active, state != latest else { return }
        latest = state
        send()
    }

    private func send() {
        guard active, loaded else { return }
        guard let data = try? JSONEncoder().encode(latest),
              let json = String(data: data, encoding: .utf8) else { onFinish?(false); return }
        revision += 1
        let reset = started ? "" : "window.resetTransition();"
        started = true
        // Only JSON-encoded booleans and bounded numbers cross this bridge.
        let script = reset + "window.setCalibrationState({...\(json),revision:\(revision)});"
        web.evaluateJavaScript(script) { [weak self] _, error in
            if error != nil { self?.onFinish?(false) }
        }
    }

    func remove() {
        active = false
        onFinish = nil
        web.navigationDelegate = nil
        web.configuration.userContentController.removeScriptMessageHandler(forName: "pullupTransition")
        web.stopLoading()
        dismissButton.removeFromSuperview()
        web.removeFromSuperview()
        for (view, alpha) in hud { view.alpha = alpha }
        hud.removeAll()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loaded = true
        send()
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        onFinish?(false)
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        onFinish?(false)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { onFinish?(false) }
}
