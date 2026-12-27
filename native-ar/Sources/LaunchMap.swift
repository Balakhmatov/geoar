import UIKit
import MapKit

// No AR session and no second location manager. TestController supplies fixes.
final class LaunchMap: UIView, MKMapViewDelegate {
    private final class NumberPin:MKPointAnnotation {
        var label=""
    }
    private var numbers=[NumberPin]()
    private var zones=[MKPolygon]()
    private var currentZone:CommercialZone?
    var database:Novgorod? { didSet {refreshNumbers()} }
    func mapView(_ mapView:MKMapView,regionDidChangeAnimated animated:Bool) {refreshNumbers();refreshZones()}
    // Pilot inventory grid: fixed IDs across sessions; the highlighted GPS cell
    // is eligibility only. Draw visible cells, not every polygon in the city.
    private func refreshZones() {
        map.removeOverlays(zones);zones.removeAll()
        let r=map.region
        guard r.span.latitudeDelta<0.018,r.span.longitudeDelta<0.032 else {return}
        let a=CommercialZone(CLLocationCoordinate2D(latitude:r.center.latitude-r.span.latitudeDelta/2,
            longitude:r.center.longitude-r.span.longitudeDelta/2))
        let b=CommercialZone(CLLocationCoordinate2D(latitude:r.center.latitude+r.span.latitudeDelta/2,
            longitude:r.center.longitude+r.span.longitudeDelta/2))
        guard a.east<=b.east,a.north<=b.north,(b.east-a.east+1)*(b.north-a.north+1)<=400 else {return}
        for x in a.east...b.east {for y in a.north...b.north {
            let zone=CommercialZone(east:x,north:y)
            let coords=zone.corners
            let polygon=MKPolygon(coordinates:coords,count:coords.count)
            polygon.title=zone==CommercialZone.kb ? "kb-demo" : zone==currentZone ? "selected" : zone.id
            zones.append(polygon)
        }}
        map.addOverlays(zones,level:.aboveRoads)
    }
    func mapView(_ mapView:MKMapView,rendererFor overlay:MKOverlay)->MKOverlayRenderer {
        guard let polygon=overlay as? MKPolygon else {return MKOverlayRenderer(overlay:overlay)}
        let renderer=MKPolygonRenderer(polygon:polygon)
        let selected=polygon.title=="selected"
        let kb=polygon.title=="kb-demo"
        let color:UIColor=kb ? .systemRed : .systemBlue
        renderer.fillColor=color.withAlphaComponent(kb ? 0.23 : selected ? 0.19 : 0.025)
        renderer.strokeColor=color.withAlphaComponent(kb || selected ? 0.9 : 0.40)
        renderer.lineWidth=kb || selected ? 2 : 0.7
        return renderer
    }
    private func refreshNumbers() {
        guard let db=database else {return}
        let center=map.centerCoordinate
        guard CLLocationCoordinate2DIsValid(center) else {return}
        map.removeAnnotations(numbers)
        numbers.removeAll()
        if map.region.span.latitudeDelta>0.02 {return}
        let radius=min(1200.0,max(320.0,map.region.span.latitudeDelta*85000))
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
        map.delegate = self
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
        var config = UIButton.Configuration.filled()
        config.title = "Открыть AR"
        config.image = UIImage(systemName: "camera.viewfinder")
        config.imagePadding = 8
        config.cornerStyle = .medium
        let button = UIButton(configuration: config)
        button.addAction(UIAction { _ in open() }, for: .touchUpInside)
        let panel = UIStackView(arrangedSubviews: [title, status, button])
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
        map.removeAnnotation(marker)
        status.text = denied ? "Разрешите геопозицию в настройках iPhone для привязки AR." : "Уточняем положение по GPS…"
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
        if currentZone != zone {currentZone=zone;refreshZones()}
        status.text=String(format:"GPS ±%.0f м · %@",fix.horizontalAccuracy,zone.id)+"\nКрасная ячейка: КБ (тест) · доступ до 100 м от центра"
        expiry?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.clear() }
        expiry = work
        DispatchQueue.main.asyncAfter(deadline: .now() + ((ready ? 2 : 5) - age), execute: work)
    }
}
