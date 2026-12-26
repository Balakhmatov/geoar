import UIKit

/// Temporary coach above the camera. It never schedules or gates an AR update.
final class OrientationGuide: UIView {
    enum Step: Equatable {
        case tilt(String,String)
        case lift(String), waiting(String), opening, tracking, gps, denied, walk, landmark(String), applied
        var copy: (String, String, String) {
            switch self {
            case .tilt(let title,let hint): return (title,hint,"gyroscope")
            case .lift(let nearby): return ("Поднимите телефон", nearby, "iphone")
            case .waiting(let nearby): return ("Наведите камеру на улицу", nearby, "viewfinder")
            case .opening: return ("Открываем AR", "Держите телефон ровно", "location.north.fill")
            case .tracking: return ("Ловим направление", "Держите телефон спокойно", "scope")
            case .gps: return ("Уточняем позицию", "Ждём свежий сигнал GPS", "mappin")
            case .denied: return ("Геопозиция выключена", "Разрешите доступ в настройках iPhone", "location.slash")
            case .walk: return ("Можно идти", "Проверим направление на ходу", "figure.walk")
            case .landmark(let name): return ("Видите \(name)?", "Уточнить по ориентиру", "viewfinder")
            case .applied: return ("Направление обновлено", "По вашему ориентиру", "checkmark")
            }
        }
        var actionable: Bool {
            if case .landmark = self { return true }
            return false
        }
    }

    var onDismiss: (() -> Void)?
    var onSelect: (() -> Void)?
    private let accent = UIColor(red: 0.74, green: 1, blue: 0.42, alpha: 1)
    private let headline = UILabel()
    private let detail = UILabel()
    private let symbol = UIImageView()
    private let orbit = CAShapeLayer()
    private let action = UIControl()
    private let arrow = UIImageView(image: UIImage(systemName: "chevron.right"))
    private var current: Step?
    private var reduced = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(red: 0.035, green: 0.105, blue: 0.12, alpha: 0.96)
        layer.cornerRadius = 20
        layer.cornerCurve = .continuous
        layer.borderWidth = 1
        layer.borderColor = accent.withAlphaComponent(0.28).cgColor
        isHidden = true

        let badge = UIView()
        badge.backgroundColor = accent.withAlphaComponent(0.1)
        badge.layer.cornerRadius = 20
        badge.widthAnchor.constraint(equalToConstant: 40).isActive = true
        badge.heightAnchor.constraint(equalToConstant: 40).isActive = true
        orbit.frame = CGRect(x: 0, y: 0, width: 40, height: 40)
        let path = UIBezierPath(arcCenter: CGPoint(x: 20,y: 20), radius: 19,
                                startAngle: -.pi/2, endAngle: .pi/4, clockwise: true)
        orbit.path = path.cgPath
        orbit.fillColor = nil
        orbit.strokeColor = accent.cgColor
        orbit.lineWidth = 2
        orbit.lineCap = .round
        badge.layer.addSublayer(orbit)
        symbol.frame = CGRect(x: 9, y: 9, width: 22, height: 22)
        symbol.contentMode = .scaleAspectFit
        symbol.tintColor = accent
        badge.addSubview(symbol)
        headline.font = .systemFont(ofSize: 16, weight: .bold)
        headline.textColor = .white
        detail.font = .systemFont(ofSize: 13, weight: .medium)
        detail.numberOfLines = 3
        headline.adjustsFontSizeToFitWidth=true
        headline.minimumScaleFactor=0.75
        let text = UIStackView(arrangedSubviews: [headline, detail])
        text.axis = .vertical
        text.spacing = 2
        arrow.tintColor = accent
        arrow.setContentCompressionResistancePriority(.required, for: .horizontal)
        let row = UIStackView(arrangedSubviews: [badge, text, arrow])
        row.isUserInteractionEnabled = false
        row.alignment = .center
        row.spacing = 10
        action.addSubview(row)
        action.isAccessibilityElement = true
        action.addTarget(self, action: #selector(selectTarget), for: .touchUpInside)
        let dismiss = UIButton(type: .system)
        dismiss.setImage(UIImage(systemName: "xmark"), for: .normal)
        dismiss.tintColor = .white.withAlphaComponent(0.85)
        dismiss.accessibilityLabel = "Скрыть подсказку"
        dismiss.addTarget(self, action: #selector(closeHint), for: .touchUpInside)
        addSubview(action)
        addSubview(dismiss)
        for item in [action, row, dismiss] as [UIView] { item.translatesAutoresizingMaskIntoConstraints = false }
        NSLayoutConstraint.activate([
            action.leadingAnchor.constraint(equalTo: leadingAnchor),
            action.trailingAnchor.constraint(equalTo: dismiss.leadingAnchor),
            action.topAnchor.constraint(equalTo: topAnchor),
            action.bottomAnchor.constraint(equalTo: bottomAnchor),
            row.leadingAnchor.constraint(equalTo: action.leadingAnchor, constant: 12),
            row.trailingAnchor.constraint(equalTo: action.trailingAnchor),
            row.topAnchor.constraint(equalTo: action.topAnchor, constant: 10),
            row.bottomAnchor.constraint(equalTo: action.bottomAnchor, constant: -10),
            dismiss.widthAnchor.constraint(equalToConstant: 44),
            dismiss.topAnchor.constraint(equalTo: topAnchor),
            dismiss.bottomAnchor.constraint(equalTo: bottomAnchor),
            dismiss.trailingAnchor.constraint(equalTo: trailingAnchor)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    @objc private func closeHint() { onDismiss?() }
    @objc private func selectTarget() { if current?.actionable == true { onSelect?() } }

    func hide() {
        current = nil
        isHidden = true
        layer.removeAllAnimations()
        orbit.removeAllAnimations()
        symbol.layer.removeAllAnimations()
    }

    func show(_ step: Step) {
        let reduce = UIAccessibility.isReduceMotionEnabled
        guard current != step || reduced != reduce else { return }
        let first = current == nil
        current = step
        reduced = reduce
        isHidden = false
        let (title, subtitle, icon) = step.copy
        headline.text = title
        detail.text = subtitle
        detail.textColor = step.actionable ? accent : UIColor.white.withAlphaComponent(0.8)
        arrow.isHidden = !step.actionable
        action.accessibilityLabel = title + ". " + subtitle
        action.accessibilityTraits = step.actionable ? .button : .staticText
        symbol.image = UIImage(systemName: icon)
        orbit.removeAllAnimations()
        symbol.layer.removeAllAnimations()
        layer.removeAllAnimations()
        if case .tilt = step { return }
        guard !reduce else { return }
        if first {
            let slide = CABasicAnimation(keyPath: "transform.translation.y")
            slide.fromValue = -10
            slide.toValue = 0
            slide.duration = 0.32
            slide.timingFunction = CAMediaTimingFunction(name: .easeOut)
            layer.add(slide, forKey: "arrive")
        }
        let pop = CAKeyframeAnimation(keyPath: "transform.scale")
        pop.values = [0.65, 1.16, 0.96, 1]
        pop.duration = 0.48
        symbol.layer.add(pop, forKey: "pop")
        if step == .opening || step == .tracking || step == .gps {
            let turn = CABasicAnimation(keyPath: "transform.rotation.z")
            turn.byValue = 2 * Double.pi
            turn.duration = 1.65
            turn.repeatCount = .infinity
            orbit.add(turn, forKey: "search")
        }
    }
}

/// Pure decoration around the actual optical centre. No moving target or bearing.
final class AimHalo: UIView {
    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        let ring = CAShapeLayer()
        ring.frame = CGRect(x: 0, y: 0, width: 64, height: 64)
        let path = UIBezierPath()
        for i in 0..<4 {
            let start = CGFloat(i) * .pi / 2 + .pi / 8
            path.move(to: CGPoint(x: 32 + 25*cos(start), y: 32 + 25*sin(start)))
            path.addArc(withCenter: CGPoint(x: 32, y: 32), radius: 25,
                        startAngle: start, endAngle: start + .pi/4, clockwise: true)
        }
        ring.path = path.cgPath
        ring.lineWidth = 3
        ring.lineCap = .round
        ring.fillColor = nil
        ring.strokeColor = UIColor(red: 0.74, green: 1, blue: 0.42, alpha: 1).cgColor
        ring.shadowOpacity = 0.7
        ring.shadowRadius = 2
        ring.shadowOffset = .zero
        layer.addSublayer(ring)
        isHidden = true
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func pulse() {
        stop()
        guard !UIAccessibility.isReduceMotionEnabled else { return }
        isHidden = false
        let focus = CAKeyframeAnimation(keyPath: "transform.scale")
        focus.values = [1.32, 0.9, 1.04, 1]
        focus.duration = 0.85
        let fade = CAKeyframeAnimation(keyPath: "opacity")
        fade.values = [0, 1, 1, 0]
        fade.keyTimes = [0, 0.15, 0.72, 1]
        fade.duration = 1.9
        layer.opacity = 0
        layer.add(focus, forKey: "focus")
        layer.add(fade, forKey: "fade")
    }
    func stop() { layer.removeAllAnimations(); isHidden = true }
}
