import UIKit

// The map and sensors are already running under this cold-launch cover.
final class LaunchSplash: UIView {
    private let artwork = UIStackView()
    private var started = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(red: 244.0/255, green: 240.0/255, blue: 231.0/255, alpha: 1)
        autoresizingMask = [.flexibleWidth, .flexibleHeight]
        accessibilityViewIsModal = true
        let cat = UIImageView(image: UIImage(named: "LaunchCat"))
        cat.contentMode = .scaleAspectFit
        let title = UILabel()
        title.text = "PullUp!"
        title.font = .systemFont(ofSize: 33, weight: .heavy)
        title.textColor = UIColor(red: 41.0/255, green: 40.0/255, blue: 61.0/255, alpha: 1)
        artwork.axis = .vertical
        artwork.alignment = .center
        artwork.spacing = 12
        artwork.addArrangedSubview(cat)
        artwork.addArrangedSubview(title)
        artwork.alpha = 0
        artwork.translatesAutoresizingMaskIntoConstraints = false
        addSubview(artwork)
        NSLayoutConstraint.activate([
            cat.widthAnchor.constraint(equalToConstant: 190),
            cat.heightAnchor.constraint(equalToConstant: 220),
            artwork.centerXAnchor.constraint(equalTo: centerXAnchor),
            artwork.centerYAnchor.constraint(equalTo: centerYAnchor)
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil, !started else { return }
        started = true
        UIView.animate(withDuration: 0.35, delay: 0, options: .curveEaseOut,
                       animations: { self.artwork.alpha = 1 }, completion: nil)
        UIView.animate(withDuration: 0.35, delay: 1.15, options: .curveEaseInOut,
                       animations: { self.alpha = 0 }) { _ in self.removeFromSuperview() }
    }
}
