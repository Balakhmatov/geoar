import UIKit
import MapKit

// No AR session and no second location manager. TestController supplies fixes.
final class LaunchMap: UIView, MKMapViewDelegate, UIGestureRecognizerDelegate {
    private final class NumberPin:MKPointAnnotation {
        var label=""
    }
    private var numbers=[NumberPin]()
    private var zones=[CommercialZone:MKPolygon]()
    private var currentZone:CommercialZone?
    private(set) var demoZone=CommercialZone.kb
    private let gridToggle=UISwitch()
    private var gpsLabel="Ожидаем GPS"
    private var numbersCenter:CLLocationCoordinate2D?
    private var numbersRadius:Double=0
    var database:Novgorod? { didSet {refreshNumbers()} }
    func mapView(_ mapView:MKMapView,regionDidChangeAnimated animated:Bool) {refreshNumbers();refreshZones()}
    // v11.3: stable overlay identities. GPS changes only colours, not map
    // geometry or zoom. Tap a cell to choose the private demo campaign area.
    func mapView(_ mapView:MKMapView,regionWillChangeAnimated animated:Bool) {
        let gestures=(mapView.gestureRecognizers ?? [])+mapView.subviews.flatMap{$0.gestureRecognizers ?? []}
        if gestures.contains(where:{$0.state == .began || $0.state == .changed}) {centered=true}
    }
    private func refreshZones() {
        let r=map.region
        var desired=Set<CommercialZone>()
        if gridToggle.isOn,r.span.latitudeDelta<0.018,r.span.longitudeDelta<0.032 {
            let a=CommercialZone(CLLocationCoordinate2D(latitude:r.center.latitude-r.span.latitudeDelta/2,
                longitude:r.center.longitude-r.span.longitudeDelta/2))
            let b=CommercialZone(CLLocationCoordinate2D(latitude:r.center.latitude+r.span.latitudeDelta/2,
                longitude:r.center.longitude+r.span.longitudeDelta/2))
            if a.east<=b.east,a.north<=b.north,(b.east-a.east+1)*(b.north-a.north+1)<=400 {
                for x in a.east...b.east {for y in a.north...b.north {
                    desired.insert(CommercialZone(east:x,north:y))
                }}
            }
        }
        let obsolete=Set(zones.keys).subtracting(desired)
        for key in obsolete {
            if let polygon=zones.removeValue(forKey:key) {map.removeOverlay(polygon)}
        }
        for zone in desired where zones[zone]==nil {
            let coords=zone.corners
            let polygon=MKPolygon(coordinates:coords,count:coords.count)
            polygon.title=zone.id
            zones[zone]=polygon
            map.addOverlay(polygon,level:.aboveRoads)
        }
    }
    private func style(_ renderer:MKPolygonRenderer,_ zone:CommercialZone) {
        let selected=zone==demoZone
        let here=zone==currentZone
        let color:UIColor=selected ? .systemRed : here ? .systemTeal : .systemBlue
        renderer.fillColor=color.withAlphaComponent(selected ? 0.23 : here ? 0.17 : 0.025)
        renderer.strokeColor=color.withAlphaComponent(selected || here ? 0.9 : 0.40)
        renderer.lineWidth=selected || here ? 2 : 0.7
    }
    private func restyle(_ zone:CommercialZone?) {
        guard let zone=zone,let polygon=zones[zone],
              let renderer=map.renderer(for:polygon) as? MKPolygonRenderer else {return}
        style(renderer,zone);renderer.setNeedsDisplay()
    }
    func mapView(_ mapView:MKMapView,rendererFor overlay:MKOverlay)->MKOverlayRenderer {
        guard let polygon=overlay as? MKPolygon else {return MKOverlayRenderer(overlay:overlay)}
        let renderer=MKPolygonRenderer(polygon:polygon)
        if let zone=zones.first(where:{$0.value===polygon})?.key {style(renderer,zone)}
        return renderer
    }
    @objc private func toggleGrid() {refreshZones()}
    @objc private func chooseZone(_ tap:UITapGestureRecognizer) {
        guard tap.state == .ended,gridToggle.isOn else {return}
        let coord=map.convert(tap.location(in:map),toCoordinateFrom:map)
        guard CLLocationCoordinate2DIsValid(coord) else {return}
        let selected=CommercialZone(coord)
        guard zones[selected] != nil else {return}
        centered=true
        let old=demoZone
        demoZone=selected
        restyle(old);restyle(selected);updateStatus()
    }
    func gestureRecognizer(_ gestureRecognizer:UIGestureRecognizer,shouldRecognizeSimultaneouslyWith otherGestureRecognizer:UIGestureRecognizer)->Bool {true}
    private func updateStatus() {
        status.text=gpsLabel+"\nДемо-зона: "+demoZone.id+"\nКрасная — выбранная · нажмите ячейку"
    }
    private func refreshNumbers() {
        guard let db=database else {return}
        let center=map.centerCoordinate
        guard CLLocationCoordinate2DIsValid(center) else {return}
        if map.region.span.latitudeDelta>0.02 {
            map.removeAnnotations(numbers);numbers.removeAll();numbersCenter=nil;return
        }
        let radius=min(1200.0,max(320.0,map.region.span.latitudeDelta*85000))
        if let previous=numbersCenter,
           CLLocation(latitude:previous.latitude,longitude:previous.longitude).distance(from:CLLocation(latitude:center.latitude,longitude:center.longitude))<90,
           abs(radius-numbersRadius)<80 {return}
        numbersCenter=center;numbersRadius=radius
        map.removeAnnotations(numbers);numbers.removeAll()
        for b in db.nearby(center.latitude,center.longitude,radius:radius,labels:true).prefix(160) {
            let pin=NumberPin()
            pin.label=b.caption;pin.title=b.title;pin.coordinate=b.coordinate
            numbers.append(pin)
        }
        map.addAnnotations(numbers)
    }
    private let map = MKMapView()
    private let marker = MKPointAnnotation()
    private let status = UILabel()
    private var centered = false
    private var expiry: DispatchWorkItem?

    init(places: [TestController.FieldPlace], open: @escaping () -> Void) {
        super.init(frame: .zero)
        backgroundColor = .systemBackground
        gridToggle.isOn=true
        gridToggle.addTarget(self,action:#selector(toggleGrid),for:.valueChanged)
        map.delegate = self
        let tap=UITapGestureRecognizer(target:self,action:#selector(chooseZone(_:)))
        tap.delegate=self;tap.cancelsTouchesInView=false
        map.addGestureRecognizer(tap)
        map.isPitchEnabled = false
        map.isRotateEnabled = false
        map.pointOfInterestFilter = .excludingAll
        for place in places {
            let pin = MKPointAnnotation()
            pin.coordinate = CLLocationCoordinate2D(latitude: place.lat, longitude: place.lon)
            pin.title = place.title
            map.addAnnotation(pin)
        }
        map.showAnnotations(map.annotations, animated: false)
        marker.title = "Моё положение по GPS"

        let title = UILabel()
        title.text = "PullUp!  ·  © OpenStreetMap contributors"
        title.font = .preferredFont(forTextStyle: .subheadline)
        status.font = .preferredFont(forTextStyle: .subheadline)
        status.numberOfLines = 0
        status.textColor = .secondaryLabel
        status.text = "Рекламные зоны · 100 × 100 м · ждём GPS…"
        status.numberOfLines=3
        status.heightAnchor.constraint(equalToConstant:66).isActive=true
        updateStatus()
        var config = UIButton.Configuration.filled()
        config.title = "Открыть AR"
        config.image = UIImage(systemName: "camera.viewfinder")
        config.imagePadding = 8
        config.cornerStyle = .medium
        let button = UIButton(configuration: config)
        button.addAction(UIAction { _ in open() }, for: .touchUpInside)
        let gridLabel=UILabel();gridLabel.text="Рекламная сетка 100 × 100 м";gridLabel.font = .preferredFont(forTextStyle:.subheadline)
        let gridRow=UIStackView(arrangedSubviews:[gridLabel,gridToggle]);gridRow.axis = .horizontal;gridRow.alignment = .center;gridRow.spacing=8
        let panel = UIStackView(arrangedSubviews: [title, gridRow, status, button])
        panel.axis = .vertical
        panel.spacing = 12
        for item in [map, panel] as [UIView] {
            item.translatesAutoresizingMaskIntoConstraints = false
            addSubview(item)
        }
        let safe = safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            map.topAnchor.constraint(equalTo: topAnchor),
            map.leadingAnchor.constraint(equalTo: leadingAnchor),
            map.trailingAnchor.constraint(equalTo: trailingAnchor),
            map.bottomAnchor.constraint(equalTo: panel.topAnchor, constant: -16),
            panel.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 20),
            panel.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -20),
            panel.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -12),
            button.heightAnchor.constraint(greaterThanOrEqualToConstant: 50)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
        if let number=annotation as? NumberPin {
            let pin=MKMarkerAnnotationView(annotation:number,reuseIdentifier:nil)
            pin.markerTintColor = .systemTeal
            pin.glyphText=number.label
            pin.titleVisibility = .hidden
            pin.canShowCallout=true
            pin.displayPriority = .defaultHigh
            return pin
        }
        guard annotation === marker else { return nil }
        let pin = MKMarkerAnnotationView(annotation: marker, reuseIdentifier: nil)
        pin.markerTintColor = .systemBlue
        pin.glyphImage = UIImage(systemName: "location.fill")
        pin.displayPriority = .required
        pin.canShowCallout = true
        return pin
    }

    func clear(denied: Bool = false) {
        expiry?.cancel()
        if denied {map.removeAnnotation(marker);let old=currentZone;currentZone=nil;restyle(old)}
        gpsLabel=denied ? "Геопозиция запрещена" : "GPS · последняя известная точка"
        updateStatus()
    }

    func update(_ fix: CLLocation, ready: Bool) {
        let age = -fix.timestamp.timeIntervalSinceNow
        guard age >= -0.5, age < 5, fix.horizontalAccuracy > 0,
              CLLocationCoordinate2DIsValid(fix.coordinate) else { return }
        marker.coordinate = fix.coordinate
        if !map.annotations.contains(where: { $0 === marker }) { map.addAnnotation(marker) }
        if !centered && fix.horizontalAccuracy <= 50 {
            centered = true
            map.setRegion(MKCoordinateRegion(center: fix.coordinate, latitudinalMeters: 450,
                                              longitudinalMeters: 450), animated: false)
        }
        let zone=CommercialZone(fix.coordinate)
        if currentZone != zone {let old=currentZone;currentZone=zone;restyle(old);restyle(zone)}
        gpsLabel=String(format:"GPS ±%.0f м · %@",fix.horizontalAccuracy,zone.id)
        updateStatus()
        expiry?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.clear() }
        expiry = work
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0,5-age), execute: work)
    }
}
