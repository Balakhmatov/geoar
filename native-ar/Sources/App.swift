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
    var tracking = "Запуск"
    let distance = UISegmentedControl(items: ["10","30","50","100","200","300"])
    let cameraHeight = UITextField()
    var heading: CLHeading?
    var notice = ""
    var markerDistance: Float = 10
    let aim = UILabel()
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
        if CLLocationManager.headingAvailable() { location.startUpdatingHeading() }
        aim.text = "+"
        aim.textColor = .white
        aim.font = .systemFont(ofSize: 24, weight: .light)
        aim.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(aim)
        NSLayoutConstraint.activate([aim.centerXAnchor.constraint(equalTo: scene.centerXAnchor),aim.centerYAnchor.constraint(equalTo: scene.centerYAnchor)])
        let panel = UIStackView()
        panel.axis = .vertical
        panel.spacing = 3
        panel.backgroundColor = UIColor.black.withAlphaComponent(0.75)
        panel.isLayoutMarginsRelativeArrangement = true
        panel.layoutMargins = UIEdgeInsets(top: 8, left: 10, bottom: 8, right: 10)
        panel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(panel)
        status.textColor = .white
        status.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        status.numberOfLines = 0
        panel.addArrangedSubview(status)
        for (field, hint) in [(lat,"Широта"),(lon,"Долгота"),(height,"Высота объекта (м)"),(cameraHeight,"Высота камеры (м)")] {
            field.placeholder = hint
            field.borderStyle = .roundedRect
            field.keyboardType = .numbersAndPunctuation
            panel.addArrangedSubview(field)
        }
        height.text = "18"
        cameraHeight.text = "7.5"
        distance.selectedSegmentIndex = 2
        panel.addArrangedSubview(distance)
        func button(_ title: String, _ action: Selector) -> UIButton {
            let b = UIButton(type: .system)
            b.setTitle(title, for: .normal)
            b.tintColor = .white
            b.backgroundColor = .darkGray
            b.addTarget(self, action: action, for: .touchUpInside)
            return b
        }
        panel.addArrangedSubview(button("Зафиксировать по прицелу (м)", #selector(manual)))
        panel.addArrangedSubview(button("Загрузить пятиэтажку", #selector(loadTarget)))
        panel.addArrangedSubview(button("Поставить GPS-якорь", #selector(geo)))
        let row = UIStackView(arrangedSubviews: [button("← 1m", #selector(left)),button("→ 1m", #selector(right)),button("↑ 1m", #selector(up)),button("↓ 1m", #selector(down))])
        row.distribution = .fillEqually
        panel.addArrangedSubview(row)
        panel.addArrangedSubview(button("Сброс трекинга", #selector(reset)))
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
        let node = SCNNode()
        let size = CGFloat(max(0.1, markerDistance * 0.012))
        for dimensions in [(size,size/8),(size/8,size)] {
            let plane = SCNPlane(width: dimensions.0, height: dimensions.1)
            plane.firstMaterial?.diffuse.contents = UIColor.systemRed
            plane.firstMaterial?.lightingModel = .constant
            plane.firstMaterial?.isDoubleSided = true
            node.addChildNode(SCNNode(geometry: plane))
        }
        node.constraints = [SCNBillboardConstraint()]
        node.simdPosition = p
        scene.scene.rootNode.addChildNode(node)
        marker = node
        view.endEditing(true)
    }
    @objc func manual() {
        guard let t = scene.session.currentFrame?.camera.transform else { return }
        markerDistance = Float([10,30,50,100,200,300][max(0,distance.selectedSegmentIndex)])
        let p = t.columns.3 - markerDistance * t.columns.2
        place(SIMD3<Float>(p.x,p.y,p.z))
    }
    func number(_ field: UITextField) -> Double? { Double((field.text ?? "").replacingOccurrences(of: ",", with: ".")) }
    @objc func geo() {
        guard let f = fix, f.horizontalAccuracy >= 0, abs(f.timestamp.timeIntervalSinceNow) < 15,
              let a = number(lat), let b = number(lon), abs(a) <= 90, abs(b) <= 180,
              let t = scene.session.currentFrame?.camera.transform else { status.text = "Need fresh GPS and valid coordinates"; return }
        let east = (b-f.coordinate.longitude)*111320*cos(f.coordinate.latitude * .pi/180)
        let north = (a-f.coordinate.latitude)*111132
        markerDistance = Float(hypot(east,north))
        place(SIMD3<Float>(t.columns.3.x+Float(east),t.columns.3.y+Float((number(height) ?? 18)-(number(cameraHeight) ?? 1.5)),t.columns.3.z-Float(north)))
    }
    @objc func loadTarget() {
        notice = "Загрузка объекта..."
        refresh()
        URLSession.shared.dataTask(with: URL(string: "https://pullup.website/api/objects")!) { data, _, _ in
            let rows = data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [[String:Any]]
            let target = rows?.first { ($0["_id"] as? String) == "670000000000000000000001" }
            DispatchQueue.main.async {
                guard let target = target, let a = target["lat"] as? Double, let b = target["lon"] as? Double else {
                    self.notice = "Объект не найден; введите координаты вручную"
                    self.refresh()
                    return
                }
                self.lat.text = String(a)
                self.lon.text = String(b)
                if let h = target["height"] as? Double { self.height.text = String(h) }
                self.notice = "Координаты загружены"
                self.refresh()
            }
        }.resume()
    }
    func locationManager(_ manager: CLLocationManager, didUpdateHeading newHeading: CLHeading) {
        heading = newHeading
        refresh()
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
        status.text = "AR: "+tracking+" | "+String(format:"%.0f м",markerDistance)+"\nGPS: "+(fix.map { String(format:"%.6f %.6f ±%.1fm",$0.coordinate.latitude,$0.coordinate.longitude,$0.horizontalAccuracy) } ?? "ожидание")+"\nКомпас: "+(heading.map { String(format:"%.1f° ±%.1f°",$0.trueHeading >= 0 ? $0.trueHeading : $0.magneticHeading,$0.headingAccuracy) } ?? "—")+" "+notice
    }
}
