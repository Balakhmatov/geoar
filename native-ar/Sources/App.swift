import UIKit
import ARKit
import SceneKit
import CoreLocation

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        window = UIWindow(frame: UIScreen.main.bounds)
        window?.rootViewController = TestController()
        window?.makeKeyAndVisible()
        return true
    }
}

final class TestController: UIViewController, CLLocationManagerDelegate, ARSessionDelegate {
    let scene = ARSCNView()
    let location = CLLocationManager()
    let status = UILabel()
    let lat = UITextField(), lon = UITextField(), height = UITextField()
    var fix: CLLocation?
    var marker: SCNNode?
    var tracking = "Starting"
    override func viewDidLoad() {
        super.viewDidLoad()
        scene.frame = view.bounds
        scene.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(scene)
        scene.session.delegate = self
        scene.automaticallyUpdatesLighting = true
        location.delegate = self
        location.desiredAccuracy = kCLLocationAccuracyBest
        location.requestWhenInUseAuthorization()
        location.startUpdatingLocation()
        let panel = UIStackView()
        panel.axis = .vertical
        panel.spacing = 6
        panel.backgroundColor = UIColor.black.withAlphaComponent(0.75)
        panel.isLayoutMarginsRelativeArrangement = true
        panel.layoutMargins = UIEdgeInsets(top: 8, left: 10, bottom: 8, right: 10)
        panel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(panel)
        status.textColor = .white
        status.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        status.numberOfLines = 0
        panel.addArrangedSubview(status)
        for (field, hint) in [(lat,"Latitude"),(lon,"Longitude"),(height,"Height relative to camera (m)")] {
            field.placeholder = hint
            field.borderStyle = .roundedRect
            field.keyboardType = .numbersAndPunctuation
            panel.addArrangedSubview(field)
        }
        height.text = "0"
        func button(_ title: String, _ action: Selector) -> UIButton {
            let b = UIButton(type: .system)
            b.setTitle(title, for: .normal)
            b.tintColor = .white
            b.backgroundColor = .darkGray
            b.addTarget(self, action: action, for: .touchUpInside)
            return b
        }
        panel.addArrangedSubview(button("Place 10 m ahead", #selector(manual)))
        panel.addArrangedSubview(button("Place GPS anchor", #selector(geo)))
        let row = UIStackView(arrangedSubviews: [button("← 1m", #selector(left)),button("→ 1m", #selector(right)),button("↑ 1m", #selector(up)),button("↓ 1m", #selector(down))])
        row.distribution = .fillEqually
        panel.addArrangedSubview(row)
        panel.addArrangedSubview(button("Reset tracking", #selector(reset)))
        NSLayoutConstraint.activate([panel.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 8),panel.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -8),panel.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -8)])
        reset()
    }
    @objc func reset() {
        marker?.removeFromParentNode()
        marker = nil
        guard ARWorldTrackingConfiguration.isSupported else { status.text = "ARKit unsupported"; return }
        let config = ARWorldTrackingConfiguration()
        config.worldAlignment = .gravityAndHeading
        scene.session.run(config, options: [.resetTracking,.removeExistingAnchors])
    }
    func place(_ p: SIMD3<Float>) {
        marker?.removeFromParentNode()
        let node = SCNNode(geometry: SCNSphere(radius: 0.35))
        node.geometry?.firstMaterial?.diffuse.contents = UIColor.systemRed
        node.geometry?.firstMaterial?.lightingModel = .constant
        node.simdPosition = p
        scene.scene.rootNode.addChildNode(node)
        marker = node
        view.endEditing(true)
    }
    @objc func manual() {
        guard let t = scene.session.currentFrame?.camera.transform else { return }
        let p = t.columns.3 - 10 * t.columns.2
        place(SIMD3<Float>(p.x,p.y,p.z))
    }
    func number(_ field: UITextField) -> Double? { Double((field.text ?? "").replacingOccurrences(of: ",", with: ".")) }
    @objc func geo() {
        guard let f = fix, f.horizontalAccuracy >= 0, abs(f.timestamp.timeIntervalSinceNow) < 15,
              let a = number(lat), let b = number(lon), abs(a) <= 90, abs(b) <= 180,
              let t = scene.session.currentFrame?.camera.transform else { status.text = "Need fresh GPS and valid coordinates"; return }
        let east = (b-f.coordinate.longitude)*111320*cos(f.coordinate.latitude * .pi/180)
        let north = (a-f.coordinate.latitude)*111132
        place(SIMD3<Float>(t.columns.3.x+Float(east),t.columns.3.y+Float(number(height) ?? 0),t.columns.3.z-Float(north)))
        marker?.scale = SCNVector3(3,3,3)
    }
    @objc func left() { marker?.position.x -= 1 }
    @objc func right() { marker?.position.x += 1 }
    @objc func up() { marker?.position.y += 1 }
    @objc func down() { marker?.position.y -= 1 }
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        fix = locations.last
        refresh()
    }
    func session(_ session: ARSession, cameraDidChangeTrackingState camera: ARCamera) {
        DispatchQueue.main.async { self.tracking = String(describing: camera.trackingState); self.refresh() }
    }
    func refresh() {
        status.text = "Tracking: "+tracking+"\nGPS: "+(fix.map { String(format:"%.6f %.6f ±%.1fm",$0.coordinate.latitude,$0.coordinate.longitude,$0.horizontalAccuracy) } ?? "waiting")
    }
}
