import UIKit
import MapKit

// No AR session and no second location manager. TestController supplies fixes.
final class LaunchMap: UIView, MKMapViewDelegate {
    private final class NumberPin:MKPointAnnotation {
        var label=""
    }
    private var numbers=[NumberPin]()
    var database:Novgorod? { didSet {refreshNumbers()} }
    func mapView(_ mapView:MKMapView,regionDidChangeAnimated animated:Bool) {refreshNumbers()}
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
        status.text = "Уточняем положение по GPS…"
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
        let description = ready ? "Стартовая позиция подготовлена" : "Уточняем положение"
        status.text = String(format: "GPS ±%.0f м · %@", fix.horizontalAccuracy, description)
        expiry?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.clear() }
        expiry = work
        DispatchQueue.main.asyncAfter(deadline: .now() + ((ready ? 2 : 5) - age), execute: work)
    }
}
