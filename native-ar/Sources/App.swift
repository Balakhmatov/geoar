import UIKit
import ARKit
import SceneKit
import CoreLocation
import simd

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
    let kind = UISegmentedControl(items: ["Крест","Бабл","Неон","3D"])
    var markers: [SCNNode] = []
    var fps: Double = 0
    var lastFrame: TimeInterval = 0
    var frameCount = 0
    override func viewDidLoad() {
        super.viewDidLoad()
        scene.frame = view.bounds
        scene.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(scene)
        scene.session.delegate = self
        scene.preferredFramesPerSecond = 60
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
        kind.selectedSegmentIndex = 1
        panel.addArrangedSubview(kind)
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
        panel.addArrangedSubview(button("Убрать объекты", #selector(clear)))
        panel.addArrangedSubview(button("Сброс трекинга", #selector(reset)))
        NSLayoutConstraint.activate([panel.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 8),panel.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -8),panel.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -8)])
        reset()
    }
    @objc func clear() {
        markers.forEach { $0.removeFromParentNode() }
        markers.removeAll()
        marker = nil
    }
    @objc func reset() {
        clear()
        guard ARWorldTrackingConfiguration.isSupported else { status.text = "ARKit unsupported"; return }
        let config = ARWorldTrackingConfiguration()
        config.worldAlignment = .gravityAndHeading
        scene.session.run(config, options: [.resetTracking,.removeExistingAnchors])
    }
    func material(_ color: UIColor, glow: Bool = false) -> SCNMaterial {
        let m = SCNMaterial()
        m.diffuse.contents = color
        m.lightingModel = glow ? .constant : .physicallyBased
        if glow { m.emission.contents = color }
        m.isDoubleSided = true
        return m
    }
    func plate(_ text: String, icon: String, color: UIColor) -> SCNNode {
        let image = UIGraphicsImageRenderer(size: CGSize(width: 640,height: 360)).image { ctx in
            let rect = CGRect(x: 12,y: 12,width: 616,height: 336)
            UIColor.black.withAlphaComponent(0.30).setFill()
            UIBezierPath(roundedRect: rect, cornerRadius: 90).fill()
            color.setFill()
            UIBezierPath(roundedRect: CGRect(x: 20,y: 20,width: 600,height: 310),cornerRadius: 85).fill()
            let paragraph = NSMutableParagraphStyle()
            paragraph.alignment = .center
            (icon as NSString).draw(in: CGRect(x: 0,y: 25,width: 640,height: 180),withAttributes: [.font:UIFont.systemFont(ofSize: 140),.paragraphStyle:paragraph])
            (text as NSString).draw(in: CGRect(x: 0,y: 220,width: 640,height: 85),withAttributes: [.font:UIFont.boldSystemFont(ofSize: 54),.foregroundColor:UIColor.white,.paragraphStyle:paragraph])
        }
        let p = SCNPlane(width: 2.4,height: 1.35)
        let m = SCNMaterial()
        m.diffuse.contents = image
        m.lightingModel = .constant
        m.isDoubleSided = true
        p.materials = [m]
        return SCNNode(geometry: p)
    }
    func tube(_ a: SCNVector3, _ b: SCNVector3, color: UIColor) -> SCNNode {
        let d = SIMD3<Float>(b.x-a.x,b.y-a.y,b.z-a.z)
        let g = SCNCylinder(radius: 0.035,height: CGFloat(simd_length(d)))
        g.materials = [material(color,glow:true)]
        let n = SCNNode(geometry:g)
        n.simdPosition = SIMD3<Float>((a.x+b.x)/2,(a.y+b.y)/2,(a.z+b.z)/2)
        n.simdOrientation = simd_quatf(from: SIMD3<Float>(0,1,0),to: simd_normalize(d))
        let halo = SCNCylinder(radius:0.085,height:CGFloat(simd_length(d)))
        let hm = material(color.withAlphaComponent(0.18),glow:true)
        hm.transparency = 0.18
        hm.writesToDepthBuffer = false
        halo.materials = [hm]
        n.addChildNode(SCNNode(geometry:halo))
        return n
    }
    func place(_ p: SIMD3<Float>) {
        let node = SCNNode()
        let visual = SCNNode()
        node.addChildNode(visual)
        switch kind.selectedSegmentIndex {
        case 1:
            visual.addChildNode(plate("Хочу торт",icon:"🍰",color:UIColor(red:0.91,green:0.19,blue:0.16,alpha:1)))
            visual.runAction(.repeatForever(.sequence([.scale(to:1.06,duration:1.2),.scale(to:1,duration:1.2)])))
            visual.constraints = [SCNBillboardConstraint()]
        case 2:
            let neon = UIColor(red:1,green:0.25,blue:0.08,alpha:1)
            let points = [SCNVector3(-0.8,0.65,0),SCNVector3(0.8,0.65,0),SCNVector3(0,-0.05,0),SCNVector3(0,-0.75,0),SCNVector3(-0.5,-0.75,0),SCNVector3(0.5,-0.75,0)]
            for (i,j) in [(0,1),(1,2),(2,0),(2,3),(4,5)] { visual.addChildNode(tube(points[i],points[j],color:neon)) }
            visual.addChildNode(tube(SCNVector3(0.15,0.1,0),SCNVector3(0.65,1.05,0),color:.systemYellow))
            let label = plate("Завод-бар",icon:"",color:UIColor.black.withAlphaComponent(0.7))
            label.position.y = -1.5
            label.scale = SCNVector3(0.8,0.6,1)
            visual.addChildNode(label)
            visual.constraints = [SCNBillboardConstraint()]
            visual.runAction(.repeatForever(.sequence([.fadeOpacity(to:0.72,duration:1),.fadeOpacity(to:1,duration:1)])))
        case 3:
            func layer(_ y: Float,_ radius: CGFloat,_ h: CGFloat,_ color: UIColor) {
                let g = SCNSphere(radius:radius)
                g.materials = [material(color)]
                let n = SCNNode(geometry:g)
                n.position.y = y
                n.scale = SCNVector3(1,Float(h/radius),1)
                visual.addChildNode(n)
            }
            layer(-0.42,0.85,0.22,.systemOrange)
            layer(-0.18,0.87,0.17,UIColor(red:0.36,green:0.15,blue:0.07,alpha:1))
            layer(0.02,0.91,0.09,.systemGreen)
            layer(0.12,0.87,0.08,.systemRed)
            layer(0.4,0.85,0.38,.systemOrange)
            for i in 0..<12 {
                let angle = Float(i)*2*Float.pi/12
                let seed = SCNNode(geometry:SCNSphere(radius:0.045))
                seed.geometry?.materials = [material(.white)]
                seed.position = SCNVector3(cos(angle)*0.46,0.72,sin(angle)*0.46)
                seed.scale = SCNVector3(1,0.4,0.6)
                visual.addChildNode(seed)
            }
            visual.runAction(.repeatForever(.rotateBy(x:0,y:2*CGFloat.pi,z:0,duration:8)))
        default:
            for dimensions in [(CGFloat(0.6),CGFloat(0.075)),(CGFloat(0.075),CGFloat(0.6))] {
                let plane = SCNPlane(width:dimensions.0,height:dimensions.1)
                plane.materials = [material(.systemRed,glow:true)]
                visual.addChildNode(SCNNode(geometry:plane))
            }
            visual.constraints = [SCNBillboardConstraint()]
        }
        let scale = max(0.2,markerDistance/50)
        node.scale = SCNVector3(scale,scale,scale)
        node.simdPosition = p
        scene.scene.rootNode.addChildNode(node)
        markers.append(node)
        marker = node
        view.endEditing(true)
        refresh()
    }
    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        frameCount += 1
        if lastFrame == 0 { lastFrame = frame.timestamp }
        let dt = frame.timestamp-lastFrame
        if dt >= 1 {
            let measured = Double(frameCount)/dt
            frameCount = 0
            lastFrame = frame.timestamp
            DispatchQueue.main.async { self.fps = measured; self.refresh() }
        }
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
        status.text = String(format:"Камера %.0f FPS | объектов %d\n",fps,markers.count)+"AR: "+tracking+" | "+String(format:"%.0f м",markerDistance)+"\nGPS: "+(fix.map { String(format:"%.6f %.6f ±%.1fm",$0.coordinate.latitude,$0.coordinate.longitude,$0.horizontalAccuracy) } ?? "ожидание")+"\nКомпас: "+(heading.map { String(format:"%.1f° ±%.1f°",$0.trueHeading >= 0 ? $0.trueHeading : $0.magneticHeading,$0.headingAccuracy) } ?? "—")+" "+notice
    }
}
