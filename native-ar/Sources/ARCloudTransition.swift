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

    private let sweepPanel=UIStackView()
    private let sweepTitle=UILabel()
    private let sweepBar=UIProgressView(progressViewStyle:.default)
    private let sweepArrow=UIImageView(image:UIImage(systemName:"arrow.right"))
    private func installSweep(in parent:UIView) {
        sweepPanel.axis = .vertical
        sweepPanel.spacing=7
        sweepPanel.isLayoutMarginsRelativeArrangement=true
        sweepPanel.directionalLayoutMargins=NSDirectionalEdgeInsets(top:10,leading:16,bottom:13,trailing:16)
        sweepPanel.backgroundColor=UIColor(red:0.03,green:0.10,blue:0.15,alpha:0.87)
        sweepPanel.layer.cornerRadius=18
        sweepPanel.translatesAutoresizingMaskIntoConstraints=false
        sweepPanel.isUserInteractionEnabled=false
        sweepTitle.textColor = .white
        sweepTitle.textAlignment = .center
        sweepTitle.numberOfLines=2
        sweepTitle.font = .systemFont(ofSize:16,weight:.semibold)
        sweepTitle.text="Поднимите камеру к домам"
        sweepArrow.contentMode = .center
        sweepArrow.tintColor = .systemMint
        sweepArrow.isHidden=true
        sweepBar.progressTintColor = .systemMint
        sweepBar.trackTintColor = UIColor.white.withAlphaComponent(0.25)
        sweepBar.accessibilityLabel="Обзор фасадов"
        for item in [sweepTitle,sweepArrow,sweepBar] as [UIView] {sweepPanel.addArrangedSubview(item)}
        parent.addSubview(sweepPanel)
        NSLayoutConstraint.activate([
            sweepPanel.centerXAnchor.constraint(equalTo:parent.centerXAnchor),
            sweepPanel.widthAnchor.constraint(equalTo:parent.safeAreaLayoutGuide.widthAnchor,multiplier:0.90),
            sweepPanel.topAnchor.constraint(equalTo:parent.safeAreaLayoutGuide.topAnchor,constant:12)
        ])
    }
    func sweep(_ state:FacadeSweep,level:Bool,tracking:Bool) {
        guard active else {return}
        let moving=level && tracking && state.progress<1
        sweepTitle.text = !level ? "Поднимите камеру к домам" : !tracking ? "Держите камеру спокойно" : moving ? "Медленно проведите камерой слева направо" : "Обзор выполнен · держите дома в кадре"
        sweepBar.setProgress(Float(state.progress),animated:!UIAccessibility.isReduceMotionEnabled)
        sweepArrow.isHidden = !moving
        if moving && !UIAccessibility.isReduceMotionEnabled {
            if sweepArrow.layer.animation(forKey:"sweep")==nil {
                let animation=CABasicAnimation(keyPath:"transform.translation.x")
                animation.fromValue = -60
                animation.toValue = 60
                animation.duration=2.2
                animation.repeatCount = .infinity
                sweepArrow.layer.add(animation,forKey:"sweep")
            }
        } else {sweepArrow.layer.removeAnimation(forKey:"sweep")}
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
        installSweep(in:parent)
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
            dismissButton.topAnchor.constraint(equalTo: sweepPanel.bottomAnchor, constant: 8),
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
        sweepArrow.layer.removeAllAnimations()
        sweepPanel.removeFromSuperview()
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
