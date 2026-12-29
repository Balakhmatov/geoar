import UIKit
import ARKit
import SceneKit
import CoreLocation
import CoreMotion
import MapKit
import simd
import UniformTypeIdentifiers
import Vision
import ImageIO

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

// v11 commercial pilot: a geographic cell is advertising eligibility, NOT an
// AR anchor. Use a single fixed metric projection for inventory IDs. GPS errors
// may select the wrong cell. v11.1 permits ONE approximate GPS + north seed
// aimed inside a campaign cell, never a continuous geographic correction.
struct CommercialZone: Hashable {
    static let side = 100.0
    static let lat0 = 58.52, lon0 = 31.27
    static let metresLon = 111320.0 * cos(lat0 * Double.pi / 180)
    let east: Int
    let north: Int
    init(east:Int,north:Int) {self.east=east;self.north=north}
    init(_ c:CLLocationCoordinate2D) {
        east=Int(floor((c.longitude-Self.lon0)*Self.metresLon/Self.side))
        north=Int(floor((c.latitude-Self.lat0)*111132/Self.side))
    }
    var id:String {"VN100-\(east)-\(north)"}
    func corner(_ x:Int,_ y:Int)->CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude:Self.lat0+Double(north+y)*Self.side/111132,
          longitude:Self.lon0+Double(east+x)*Self.side/Self.metresLon)
    }
    var corners:[CLLocationCoordinate2D] {[corner(0,0),corner(1,0),corner(1,1),corner(0,1)]}
    var center:CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude:Self.lat0+(Double(north)+0.5)*Self.side/111132,
          longitude:Self.lon0+(Double(east)+0.5)*Self.side/Self.metresLon)
    }
    // Existing KB test coordinate from v10.12; campaign buys the cell, not a facade.
    static let kb = CommercialZone(CLLocationCoordinate2D(latitude:58.52656,longitude:31.231618))
    static let kbReach = 100.0
    func distanceToCenter(_ c:CLLocationCoordinate2D)->Double {
        hypot((c.longitude-center.longitude)*Self.metresLon,(c.latitude-center.latitude)*111132)
    }
}

final class TestController: UIViewController, CLLocationManagerDelegate, ARSessionDelegate, UIDocumentPickerDelegate, UIColorPickerViewControllerDelegate {
    struct PhotoPack: Codable {
        struct Reference: Codable {
            let name: String
            let physicalWidth: Double
            let image: String
            let offsetX: Double?
            let offsetY: Double?
        }
        let version: Int
        let venue: String
        let references: [Reference]
    }
    struct PhotoObservation {
        let id: UUID
        let start: TimeInterval
        let last: TimeInterval
        let center: SIMD3<Float>
        let count: Int
    }
    var photoMode: Bool { selectedModeIndex == 3 }
    var commercialMode: Bool { selectedModeIndex == 9 }
    var millMode: Bool { selectedModeIndex == 11 }
    var rurikMode: Bool { selectedModeIndex == 10 || millMode }
    private let monumentExperience = RurikExperience()
    private let millExperience = RurikExperience(isMill:true)
    private var rurik:RurikExperience { millMode ? millExperience : monumentExperience }
    private let rurikControls = UIStackView()
    private let millControls = UIStackView()
    private let monumentControls = UIStackView()
    private var millPickerOpen=false
    private var monumentPickerOpen=false
    var fieldTest: Bool { (4...8).contains(selectedModeIndex) }
    var hybridTest: Bool { selectedModeIndex == 5 }
    var fusionTest: Bool { selectedModeIndex == 6 || stableTest }
    var stableTest: Bool { selectedModeIndex == 7 || gravityFusionTest }
    var gravityFusionTest: Bool { selectedModeIndex == 8 }
    var gravityFusionSeed: Double?
    var gravityFusionSamples: [(time:TimeInterval,yaw:Double,accuracy:Int,wmm:Double?)] = []
    let gravityOrientationHealthy = GravityOrientationMath.selfTest()
    var gravityPoseHistory:[NorthAudit.Pose] = []
    var gravityMotionHistory:[NorthAudit.Motion] = []
    var gravityGyroHistory:[(time:Double,rate:Double,omega:SIMD3<Double>)] = []
    var gravityNorthLatest:(time:Double,yaw:Double,wmm:Double?,accuracy:Int,error:Double)?
    var gravityLastMatchedTime:Double = 0
    // Aggregated once per snapshot; never log every AR frame.
    var northDiagCounts:[String:Int] = [:]
    var northDiagDetail = "no pair yet"
    var northDiagFrameTime:Double = 0
    var northDiagCallbackTime:Double = 0
    func northDiag(_ key:String) { northDiagCounts[key,default:0] += 1 }
    func appendGravityMotion(_ data:CMDeviceMotion,source:String) {
        if source == "callback" { northDiagCallbackTime=data.timestamp }
        guard gravityFusionTest else { return }
        northDiag("CM_"+source)
        guard data.timestamp>(gravityMotionHistory.last?.t ?? 0) else { return }
        let r=data.attitude.rotationMatrix,g=data.gravity,b=data.magneticField.field,w=data.rotationRate
        let matrix=simd_double3x3(columns:(SIMD3<Double>(r.m11,r.m21,r.m31),
            SIMD3<Double>(r.m12,r.m22,r.m32),SIMD3<Double>(r.m13,r.m23,r.m33)))
        gravityMotionHistory.append(.init(t:data.timestamp,r:matrix,g:SIMD3<Double>(g.x,g.y,g.z),
            b:SIMD3<Double>(b.x,b.y,b.z),rate:SIMD3<Double>(w.x,w.y,w.z),accuracy:Int(data.magneticField.accuracy.rawValue)))
        gravityMotionHistory.removeAll{data.timestamp-$0.t>0.6}
        northDiag("CM_added_"+source)
    }
    var gravityLastNormal = false
    var gravityHeadingEvidenceAt:Double = 0
    var gravityStartupAt: TimeInterval = 0
    var gravitySeedAccuracy: Double = 180
    var gravitySeedAt: TimeInterval = 0
    var gravityHeadingGoal: Double?
    var gravityHeadingRefined = false
    var gravityYawGPSLocked = false
    var gravityPositionReady = false
    var gravityPositionProvisional = true
    var gravityPositionAccuracy: Double = 100
    var gravityPositionStartedAt: TimeInterval = 0
    var gravityPositionUpgradeUntil: TimeInterval = 0
    var gravityFusionLastSample: TimeInterval = 0
    var gravityFrameYaw: Double = 0
    var gravityRebaseCount = 0
    var gravityLastARHeading: Double?
    // Independent render sources; the baseline Fusion estimator is untouched.
    let labPositionButton = UIButton(type:.system)
    let labNorthButton = UIButton(type:.system)
    let labControls = UIStackView()
    let labMap = LabDiagnosticMap(frame:.zero)
    let labMapMode = UISegmentedControl(items:["AR","Карта","AR + карта"])
    let labMapBar = UIStackView()
    var labMapFullBottom: NSLayoutConstraint?
    var labMapMiniHeight: NSLayoutConstraint?
    var labMapReference: (yaw:Double,offset:SIMD2<Double>,source:String)?
    var labMapInitial: (yaw:Double,offset:SIMD2<Double>)?
    var labMapLastFrame: TimeInterval = 0
    private var city = CityLock()
    private var launchTurn = StartPivot()
    private var showLaunchTurn = true
    private var launchTurning = false
    // Sparse fixes with unknown speed can corroborate a later AR position only.
    private var mapHistory: [CLLocation] = []
    private var warmLocations:[CLLocation] = []
    private var launchMap: LaunchMap?
    private var cloudTransition: ARCloudTransition?
    private var preparedAt: Date?
    private var mapSensorTimes: [Date] = []
    private var warmSince = Date()
    private static let pilotPlaces = [
        FieldPlace(_id:"6b2a5fc73a133954defb76e2",title:"Красное&Белое",lat:58.52656,lon:31.231618,height:3.0),
        FieldPlace(_id:"6b2a5e0c3a133954defb76e1",title:"Rostic's",lat:58.525491,lon:31.231575,height:3.0)
    ]
    private var cityTransition:(time:Double,duration:Double,yaw:Double,offset:SIMD2<Double>)?
    private var physicalSigns = true
    private var obstruction:[String:(time:Double,blocked:Bool)] = [:]
    private func cityPose(_ time:Double) -> (Double,SIMD2<Double>) {
        let target = SIMD2<Double>(city.x,city.z)
        if showLaunchTurn && launchTurn.applied != 0 {
            let pose = pivotPose(city,launchTurn,time)
            launchTurning = time < launchTurn.appliedAt + launchTurn.duration
            return (pose.yaw,SIMD2<Double>(pose.x,pose.z))
        }
        guard let from = cityTransition else { return (city.yaw,target) }
        let u = max(0,min(1,(time-from.time)/from.duration))
        if u>=1 { cityTransition = nil;return (city.yaw,target) }
        let f = u*u*(3-2*u)
        return (from.yaw+gravityAngle(city.yaw-from.yaw)*f,from.offset+(target-from.offset)*f)
    }
    private var cityEnabled = true
    private var cityActive: Bool { cityEnabled && labPosition == 0 && labNorth == 0 }
    private var cityLabel: String {
        if labPosition == 2 { return "Ручная привязка" }
        if !cityActive { return "Сравнение" }
        if stablePaused { return "Пауза трекинга" }
        if scan?.locked != nil {return "OSM · тестовая привязка"}
        if city.fixed == 0 { return "Можно идти · привязка предварительная" }
        if cityTransition != nil { return "Коррекция привязки" }
        if !showLaunchTurn { return "Исходная фиксация" }
        if launchTurn.recovered != 0 { return launchTurning ? "Уточняем направление" : "Курс проверен ходьбой" }
        if launchTurn.applied != 0 { return launchTurning ? "Поворот вокруг старта" : "Курс по ходьбе · старт" }
        if stableStationary { return "Идите прямо для проверки курса" }
        return launchTurn.count > 0 ? "Проверка курса" : "Курс ещё не проверен"
    }
    var labPosition = 0
    var labNorth = 0
    var labManualPosition: (coordinate:CLLocationCoordinate2D,ar:SIMD2<Double>)?
    private var aimOffset: SIMD2<Double>?
    var labManualYaw: Double? {
        didSet { if labManualYaw == nil { aimOffset = nil } }
    }
    var labSensorYaw: [Int:Double] = [:]
    var labSensorTime: [Int:TimeInterval] = [:]
    var labDisplayYaw: Double?
    var labDisplayOffset: SIMD2<Double>?
    var labDisplayNote = ""
    var labLastGPS: FusionPair?
    let labPositionNames = ["Fusion","GPS последний","Ручная"]
    let labNorthNames = ["Fusion","Стартовый","CM текущий","Поле + WMM","Ручной"]
    func gravityAngle(_ angle:Double) -> Double { atan2(sin(angle),cos(angle)) }
    func gravityRawToContinuous(_ raw:SIMD3<Double>) -> SIMD3<Double> {
        let v = raw-stableShift
        let p = fusionRotate(SIMD2<Double>(v.x,v.z),-gravityFrameYaw)
        return SIMD3<Double>(p.x,v.y,p.y)
    }
    func gravityContinuousToRaw(_ p:SIMD3<Double>) -> SIMD3<Double> {
        let h = fusionRotate(SIMD2<Double>(p.x,p.z),gravityFrameYaw)
        return SIMD3<Double>(h.x,p.y,h.y)+stableShift
    }
    // Continuous Fusion coordinate frame. A raw ARKit position discontinuity
    // translates the display frame, not the geographic fit or the virtual city.
    var stableShift = SIMD3<Double>(repeating:0)
    var stableRawPrevious: SIMD3<Double>?
    var stableRawTime: TimeInterval = 0
    var stableRotationPrevious: simd_quatf?
    var stableResumeAt: TimeInterval = 0
    var stableMinFixTime: TimeInterval = 0
    var stablePaused = false
    private var stillSince: TimeInterval = 0
    private var stillTarget: (offset: SIMD2<Double>, yaw: Double)?
    private var stillReason = ""
    var stableStationary = false
    var stableTurnRate: Double = 0
    var stableJumpCount = 0
    var stablePauseCount = 0
    var stableLastJumpLog: TimeInterval = 0
    var stablePauseReason = ""
    private weak var diagnosticPanel: UIView?
    private var consensus = WalkConsensus()
    private var walkSource: Int { Int(consensus.locked) }
    private var walkConflict = false
    struct FusionPair {
        let motion: WalkMotion
        let time: TimeInterval
        let geo: SIMD2<Double>
        let ar: SIMD2<Double>
        let accuracy: Double
        let poseLag: Double
    }
    struct FusionPose {
        let time: TimeInterval
        let ar: SIMD2<Double>
    }
    var fusionOrigin: CLLocationCoordinate2D?
    var fusionPairs: [FusionPair] = []
    var fusionPoses: [FusionPose] = []
    var fusionLastFix = Date.distantPast
    var fusionLastFrame: TimeInterval = 0
    var fusionLastFit: TimeInterval = 0
    var fusionLastTarget: TimeInterval = 0
    // Geo east/south -> ARKit x/z. Never scale the city or individual signs.
    var fusionYaw: Double = 0
    var fusionYawGoal: Double = 0
    var fusionOffset = SIMD2<Double>(repeating:0)
    var fusionOffsetGoal = SIMD2<Double>(repeating:0)
    var fusionVotes: [Double] = []
    var fusionScaleDiagnostic: Double?
    var fusionFitRMS: Double?
    var fusionFitSpan: Double = 0
    var fusionYawFitTime: TimeInterval = 0
    var fusionResidual: Double = 0
    var fusionAccepted: Int = 0
    var fusionState = "Ожидание GPS"
    var fusionWasLimited = false
    var fusionLastPose: SIMD2<Double>?
    var fusionLastPoseTime: TimeInterval = 0
    struct FieldPlace: Decodable {
        let _id: String
        let title: String
        let lat: Double
        let lon: Double
        let height: Double?
    }
    struct FieldRef {
        let place: String
        let offset: SIMD2<Float>?
        let wide: Bool
    }
    struct FieldEvidence {
        let position: SIMD3<Float>
        let weight: Float
        let name: String
    }
    var fieldPlaces: [FieldPlace] = []
    var fieldNodes: [String:SCNNode] = [:]
    var fieldBases: [String:SIMD3<Float>] = [:]
    var fieldImages = Set<ARReferenceImage>()
    var fieldRefs: [String:FieldRef] = [:]
    var fieldObservations: [String:PhotoObservation] = [:]
    var fieldEvidence: [String:FieldEvidence] = [:]
    var fieldCorrection = SIMD3<Float>(repeating:0)
    var fieldGeneration = 0
    var fieldLastUpdate: TimeInterval = 0
    var fieldMessage = "Загрузка заведений"
    var fieldMapMessage = "Карта не загружена"
    var fieldMapPending = false
    var fieldMapStart: TimeInterval = 0
    var fieldMapControls: [UIView] = []
    var fieldScenePrints: [(String,VNFeaturePrintObservation)] = []
    var fieldSceneBusy = false
    var fieldSceneLast: TimeInterval = 0
    let fieldVisionQueue = DispatchQueue(label:"pullup.field.vision")
    var fieldMapURL: URL { FileManager.default.urls(for:.documentDirectory,in:.userDomainMask)[0].appendingPathComponent("field-test-v1.worldmap") }

    var nonMagneticMode: Bool { gameWorldMode || photoMode || commercialMode || rurikMode }
    var photoReferences = Set<ARReferenceImage>()
    var photoVenue = "ROSTIC'S"
    var photoImportButton: UIButton?
    var photoOtherControls: [UIView] = []
    var photoObservation: PhotoObservation?
    var photoLocked = false
    var photoName = ""
    var photoState = "Загрузите пакет фотоопор"
    var photoLastObservation: TimeInterval = 0
    var photoImportGeneration = 0
    let photoPackKey = "pullup.photo-pack-v1"
    let photoServerCacheKey = "pullup.photo-server-cache-v1"
    struct NearbyPhotoSigns: Decodable {
        struct Place: Decodable {
            let id: String
            let venue: String
            let distance: Double
            let revision: String
        }
        let places: [Place]
    }
    struct CachedPhotoSign: Codable {
        let id: String
        let revision: String
        let pack: PhotoPack
    }
    var photoOffsets: [String:SIMD2<Float>] = [:]
    var photoServerButton: UIButton?
    var photoServerBusy = false
    var photoServerLastRequest = Date.distantPast
    var photoServerGeneration = 0
    var photoServerRevision: String?
    var photoServerID: String?
    var photoManualOverride = false
    var photoPackSource = "нет"
    var photoNetworkState = "ожидание GPS"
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
    let kind = UISegmentedControl(items: ["Крест","Бабл","Неон","2.5D","3D"])
    var markers: [SCNNode] = []
    var fps: Double = 0
    var lastFrame: TimeInterval = 0
    var frameCount = 0
    var samples: [(CLLocation,SIMD3<Float>)] = []
    var geoNodes: [SCNNode] = []
    var geoOffset = SIMD3<Float>(repeating:0)
    var lastGeoTarget: SCNNode?
    var geoYaw: Float = 0
    var frozenOrigin: (Double,Double)?
    var surveyedCamera: (CLLocationCoordinate2D,SIMD3<Float>)?
    var bases: [ObjectIdentifier: SIMD3<Float>] = [:]
    var firstControl: (SIMD3<Float>,SIMD3<Float>)?
    let calibration = UIStackView()
    let rangeField = UITextField()
    var diagnostic = ""
    var surveyedTarget: CLLocationCoordinate2D?
    let controls = UIStackView()
    let settingsScroll = UIScrollView()
    var expandedPanelTop: NSLayoutConstraint?
    var collapsedScrollHeight: NSLayoutConstraint?
    var rawFitHealthy = false
    var rawCollecting = false
    var rawStarted: TimeInterval = 0
    var rawGeneration = 0
    var rawLastTimestamp: TimeInterval = 0
    var rawSamples: [RawNorthFit.Sample] = []
    var rawArchive: [String] = []
    var rawResult: RawNorthFit.Result?
    var rawNorthYaw: Double?
    var rawFitStatus = "RAW: нет калибровки"
    var rawButton: UIButton?
    var rawPoses: [NorthAudit.Pose] = []
    var rawMags: [NorthAudit.Mag] = []
    var rawGravities: [NorthAudit.Mag] = []
    var rawCandidateYaw: Double?
    var auditHealthy = false
    var auditActive = false
    var auditProcessing = false
    var auditNumber = 0
    var auditButton: UIButton?
    let auditBanner = UILabel()
    var auditDeclination: Double = 0
    var auditContext = ""
    var auditGeneration = 0
    var auditStart: Double = 0
    var auditPoses: [NorthAudit.Pose] = []
    var auditMags: [NorthAudit.Mag] = []
    var auditMotions: [NorthAudit.Motion] = []
    var auditArchive: [String] = []
    var auditStatus = "Аудит: не запускался"
    let radar = AnchorRadar()
    let locator = UILabel()
    let screenCross = UILabel()
    var crossIDs = Set<ObjectIdentifier>()
    var walkSamples: [(CLLocation,SIMD3<Float>)] = []
    var walking = false
    var walkStatus = "Ходьба: выкл."
    var logLines: [String] = []
    var lastOverlay: TimeInterval = 0
    var lastLog: TimeInterval = 0
    var northPending = false
    var northGeneration = 0
    var northSamples: [CLHeading] = []
    var northStatus = "Север: обычный запуск"
    var northStarted = Date.distantPast
    let motion = CMMotionManager()
    var sensorRestarting = false
    var calibrationAllowed = false
    var calibrationGeneration = 0
    var gyroOrientation: simd_quatd?
    var gyroLastTime: TimeInterval?
    var gyroBaseTime: TimeInterval?
    var gyroLastRate = SIMD3<Double>(repeating: 0)
    var arStartGeneration = 0
    var arStartPending = false
    var arInterrupted = false
    var arRunAt: TimeInterval = .infinity
    var arStartRequested = Date.distantPast
    var arReadyStreak = 0
    var arChecked = false
    var orientationStatus = "Ориентация: ожидание"
    var lastMotionError: String?
    var motionNeedsMovement = false
    let northMode = UIButton(type:.system)
    let modeNames = ["Север","Gravity","Game","Фото","Гео","Микс","Fusion","Stable","Gravity Fusion","Рекламные зоны","Тысячелетие России · Рюрик","Мельница · Vision"]
    var selectedModeIndex = 9
    var gameWorldMode: Bool { selectedModeIndex == 2 }
    var gameWorldLocked = false
    var gameWorldReference = "не задана"
    var gameDisabledControls: [UIView] = []
    var gameSyncButton: UIButton?
    var localGravityMode = false
    var wmmHealthy = false
    var wmmKey = ""
    var wmmField: WorldMagneticModel.Field?
    struct NorthSample {
        let time: TimeInterval
        let cmYaw: Double?
        let fieldYaw: Double?
    }
    var northWindow: [NorthSample] = []
    var lastNorthSample: TimeInterval = 0
    var lockedCMYaw: Double?
    var lockedFieldYaw: Double?
    var selectedNorthSource: String?
    override func viewDidLoad() {
        super.viewDidLoad()
        scene.frame = view.bounds
        scene.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(scene)
        scene.session.delegate = self
        scene.session.delegateQueue = .main
        logEvent("build v11.21-strawberry legacy=v11.8-rurik")
        scene.addGestureRecognizer(UITapGestureRecognizer(target:self,action:#selector(commercialTap(_:))))
        logEvent("MATRIX orientation self-test passed=\(gravityOrientationHealthy)")
        auditHealthy = NorthAudit.selfTest()
        logEvent("North audit self-test passed=\(auditHealthy)")
        rawFitHealthy = RawNorthFit.selfTest()
        logEvent("RAW fit self-test passed=\(rawFitHealthy)")
        wmmHealthy = WorldMagneticModel.selfTest()
        logEvent("WMM2025 Swift self-test passed=\(wmmHealthy)")
        scene.preferredFramesPerSecond = 60
        scene.automaticallyUpdatesLighting = true
        location.delegate = self
        location.desiredAccuracy = kCLLocationAccuracyBest
        location.headingFilter = kCLHeadingFilterNone
        location.headingOrientation = .portrait
        motion.showsDeviceMovementDisplay = true
        location.requestWhenInUseAuthorization()
        location.startUpdatingLocation()
        if !commercialMode,CLLocationManager.headingAvailable() { location.startUpdatingHeading() }
        startMotionIfAvailable()
        aim.text = "+"
        aim.textColor = .white
        aim.font = .systemFont(ofSize: 24, weight: .light)
        aim.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(aim)
        NSLayoutConstraint.activate([aim.centerXAnchor.constraint(equalTo: scene.centerXAnchor),aim.centerYAnchor.constraint(equalTo: scene.centerYAnchor)])
        radar.translatesAutoresizingMaskIntoConstraints = false
        radar.isUserInteractionEnabled = false
        view.addSubview(radar)
        locator.translatesAutoresizingMaskIntoConstraints = false
        locator.font = .monospacedSystemFont(ofSize: 12,weight:.semibold)
        locator.textColor = .white
        locator.backgroundColor = UIColor.black.withAlphaComponent(0.7)
        locator.numberOfLines = 2
        locator.isUserInteractionEnabled = false
        view.addSubview(locator)
        screenCross.translatesAutoresizingMaskIntoConstraints = true
        screenCross.frame = CGRect(x:0,y:0,width:40,height:40)
        screenCross.text = "+"
        screenCross.font = .systemFont(ofSize:40,weight:.bold)
        screenCross.textColor = .systemRed
        screenCross.textAlignment = .center
        screenCross.isUserInteractionEnabled = false
        screenCross.isHidden = true
        view.addSubview(screenCross)
        NSLayoutConstraint.activate([
            radar.topAnchor.constraint(equalTo:view.safeAreaLayoutGuide.topAnchor,constant:6),
            radar.trailingAnchor.constraint(equalTo:view.safeAreaLayoutGuide.trailingAnchor,constant:-8),
            radar.widthAnchor.constraint(equalToConstant:108),radar.heightAnchor.constraint(equalToConstant:108),
            locator.topAnchor.constraint(equalTo:radar.bottomAnchor,constant:4),
            locator.leadingAnchor.constraint(equalTo:view.safeAreaLayoutGuide.leadingAnchor,constant:8),
            locator.trailingAnchor.constraint(equalTo:view.safeAreaLayoutGuide.trailingAnchor,constant:-8)
        ])
        let panel = UIStackView()
        diagnosticPanel = panel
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
        settingsScroll.translatesAutoresizingMaskIntoConstraints = false
        settingsScroll.alwaysBounceVertical = true
        settingsScroll.showsVerticalScrollIndicator = true
        settingsScroll.keyboardDismissMode = .onDrag
        panel.addArrangedSubview(settingsScroll)
        let scrollContent = UIStackView()
        scrollContent.axis = .vertical
        scrollContent.spacing = 5
        scrollContent.translatesAutoresizingMaskIntoConstraints = false
        settingsScroll.addSubview(scrollContent)
        NSLayoutConstraint.activate([
            scrollContent.topAnchor.constraint(equalTo:settingsScroll.contentLayoutGuide.topAnchor),
            scrollContent.bottomAnchor.constraint(equalTo:settingsScroll.contentLayoutGuide.bottomAnchor),
            scrollContent.leadingAnchor.constraint(equalTo:settingsScroll.contentLayoutGuide.leadingAnchor),
            scrollContent.trailingAnchor.constraint(equalTo:settingsScroll.contentLayoutGuide.trailingAnchor),
            scrollContent.widthAnchor.constraint(equalTo:settingsScroll.frameLayoutGuide.widthAnchor)
        ])
        scrollContent.addArrangedSubview(status)
        controls.axis = .vertical
        controls.spacing = 3
        scrollContent.insertArrangedSubview(controls,at:0)
        controls.setContentCompressionResistancePriority(.required,for:.vertical)
        status.setContentCompressionResistancePriority(.required,for:.vertical)
        for (field, hint) in [(lat,"Широта"),(lon,"Долгота"),(height,"Высота объекта (м)"),(cameraHeight,"Высота камеры (м)")] {
            field.placeholder = hint
            field.borderStyle = .roundedRect
            field.keyboardType = .numbersAndPunctuation
            controls.addArrangedSubview(field)
        }
        height.text = "18"
        cameraHeight.text = "7.5"
        distance.selectedSegmentIndex = 2
        controls.addArrangedSubview(distance)
        kind.selectedSegmentIndex = 1
        controls.addArrangedSubview(kind)
        func button(_ title: String, _ action: Selector) -> UIButton {
            let b = UIButton(type: .system)
            b.setTitle(title, for: .normal)
            b.tintColor = .white
            b.backgroundColor = .darkGray
            b.heightAnchor.constraint(greaterThanOrEqualToConstant:34).isActive = true
            b.addTarget(self, action: action, for: .touchUpInside)
            let legacyControls: [Selector] = [
                #selector(toggleRawCalibration), #selector(useRawNorth), #selector(lockNorthCandidates),
                #selector(useCMNorth), #selector(useFieldNorth), #selector(toggleCalibration),
                #selector(restartSensors), #selector(resetGyroReference), #selector(startNorthCheck),
                #selector(measureAzimuth), #selector(calibrateBearing), #selector(toggleWalk),
                #selector(compareSensors), #selector(startNorthAudit)
            ]
            if legacyControls.contains(action) { gameDisabledControls.append(b) }
            return b
        }
        controls.addArrangedSubview(button("Зафиксировать по прицелу (м)", #selector(manual)))
        controls.addArrangedSubview(button("Загрузить пятиэтажку", #selector(loadTarget)))
        controls.addArrangedSubview(button("Поставить GPS-якорь", #selector(geo)))
        let row = UIStackView(arrangedSubviews: [button("← 1m", #selector(left)),button("→ 1m", #selector(right)),button("↑ 1m", #selector(up)),button("↓ 1m", #selector(down))])
        row.distribution = .fillEqually
        controls.addArrangedSubview(row)
        controls.addArrangedSubview(button("Убрать объекты", #selector(clear)))
        controls.addArrangedSubview(button("Сброс трекинга", #selector(reset)))
        northMode.tintColor = .white
        northMode.backgroundColor = .darkGray
        northMode.layer.cornerRadius = 8
        northMode.titleLabel?.font = .systemFont(ofSize:16,weight:.semibold)
        northMode.heightAnchor.constraint(greaterThanOrEqualToConstant:44).isActive = true
        northMode.showsMenuAsPrimaryAction = true
        rebuildModeMenu()
        controls.insertArrangedSubview(northMode,at:0)
        let rawControl = button("RAW: начать калибровку (25 с)", #selector(toggleRawCalibration))
        rawButton = rawControl
        controls.insertArrangedSubview(rawControl,at:1)
        controls.insertArrangedSubview(button("Применить RAW + WMM", #selector(useRawNorth)),at:2)
        controls.addArrangedSubview(button("Север: зафиксировать CM + WMM", #selector(lockNorthCandidates)))
        let sources = UIStackView(arrangedSubviews:[button("Применить CM",#selector(useCMNorth)),button("Применить WMM",#selector(useFieldNorth))])
        sources.distribution = .fillEqually
        controls.addArrangedSubview(sources)
        gameDisabledControls.append(sources)
        controls.addArrangedSubview(button("Спутник / линейка", #selector(openSurvey)))
        let sync = button("Game World: совместить по прицелу", #selector(syncGameWorld))
        sync.backgroundColor = .systemGreen
        sync.isHidden = true
        gameSyncButton = sync
        controls.addArrangedSubview(sync)
        controls.addArrangedSubview(button("GPS-калибровка", #selector(toggleCalibration)))
        controls.addArrangedSubview(button("Датчики: перезапуск CM + CL", #selector(restartSensors)))
        // Calibration is always allowed since north-lifecycle-v1.
        controls.addArrangedSubview(button("Датчики: начало отсчёта гироскопа", #selector(resetGyroReference)))
        controls.addArrangedSubview(button("Север: запуск после проверки", #selector(startNorthCheck)))
        controls.addArrangedSubview(button("Замер азимута по прицелу", #selector(measureAzimuth)))
        controls.addArrangedSubview(button("Калибровать север по прицелу", #selector(calibrateBearing)))
        controls.addArrangedSubview(button("Ходьба: старт / стоп",#selector(toggleWalk)))
        let diagnosticsRow = UIStackView(arrangedSubviews:[button("Сравнить азимуты",#selector(compareSensors)),button("Экспорт лога",#selector(exportLog))])
        diagnosticsRow.distribution = .fillEqually
        labControls.axis = .horizontal
        labControls.distribution = .fillEqually
        labControls.spacing = 4
        for b in [labPositionButton,labNorthButton] {
            b.tintColor = .white
            b.backgroundColor = .systemBlue
            b.titleLabel?.font = .systemFont(ofSize:13,weight:.semibold)
            b.titleLabel?.adjustsFontSizeToFitWidth = true
            b.heightAnchor.constraint(greaterThanOrEqualToConstant:34).isActive = true
            b.showsMenuAsPrimaryAction = true
            labControls.addArrangedSubview(b)
        }
        labControls.isHidden = true
        rebuildLabMenus()
        panel.addArrangedSubview(labControls)
        labMapMode.selectedSegmentIndex = 0
        labMapMode.selectedSegmentTintColor = .systemBlue
        labMapMode.setTitleTextAttributes([.foregroundColor:UIColor.white],for:.normal)
        labMapMode.addTarget(self,action:#selector(labMapChanged),for:.valueChanged)
        // Keep the map selector outside the crowded bottom stack. It stays
        // visible above the map and AR even when settings are collapsed.
        labMapBar.axis = .vertical
        labMapBar.spacing = 3
        labMapBar.backgroundColor = UIColor.black.withAlphaComponent(0.88)
        labMapBar.layer.cornerRadius = 9
        labMapBar.isLayoutMarginsRelativeArrangement = true
        labMapBar.layoutMargins = UIEdgeInsets(top:4,left:5,bottom:4,right:5)
        labMapBar.translatesAutoresizingMaskIntoConstraints = false
        let mapVersion = UILabel()
        mapVersion.text = "v10.12 · © OpenStreetMap\ncontributors · ODbL"
        mapVersion.numberOfLines = 2
        mapVersion.textColor = .white
        mapVersion.textAlignment = .center
        mapVersion.font = .monospacedSystemFont(ofSize:10,weight:.semibold)
        refineButton.setTitle("Уточнить",for:.normal)
        refineButton.tintColor = .white
        refineButton.backgroundColor = .systemBlue
        refineButton.addTarget(self,action:#selector(chooseVenue),for:.touchUpInside)
        isoButton.setTitle("Тест A–D",for:.normal)
        isoButton.tintColor = .white
        isoButton.backgroundColor = .systemIndigo
        isoButton.addTarget(self,action:#selector(isoToggle),for:.touchUpInside)
        testMenu()
        tiltButton.tintColor = .white
        tiltButton.backgroundColor = .systemTeal
        tiltButton.addTarget(self,action:#selector(cancelTest),for:.touchUpInside)
        for item in [isoButton,refineButton,tiltButton] {
            item.titleLabel?.font = .boldSystemFont(ofSize:14)
            item.titleLabel?.adjustsFontSizeToFitWidth = true
        }
        let header = UIStackView(arrangedSubviews:[mapVersion,refineButton,isoButton,tiltButton])
        header.spacing = 8
        header.heightAnchor.constraint(equalToConstant:34).isActive = true
        labMapBar.addArrangedSubview(header)
        setupIsolation()
        venueHint.textColor = .white
        venueHint.font = .systemFont(ofSize:14,weight:.semibold)
        venueHint.numberOfLines = 3
        venueActions.spacing = 4
        venueActions.distribution = .fillProportionally
        for b in [button("Фиксировать",#selector(captureVenue)),button("Три",#selector(startTripleVenue)),button("Ещё",#selector(chooseVenue)),button("Отмена",#selector(stopVenue))] {
            b.titleLabel?.font = .systemFont(ofSize:14,weight:.medium)
            b.titleLabel?.adjustsFontSizeToFitWidth = true
            venueActions.addArrangedSubview(b)
        }
        venueActions.arrangedSubviews[0].backgroundColor = .systemBlue
        labMapBar.addArrangedSubview(venueHint)
        labMapBar.addArrangedSubview(venueActions)
        closeVenue()
        labMapMode.backgroundColor = UIColor(white:0.22,alpha:1)
        labMapMode.setTitleTextAttributes([.foregroundColor:UIColor.white],for:.selected)
        labMapMode.heightAnchor.constraint(equalToConstant:34).isActive = true
        labMapBar.addArrangedSubview(labMapMode)
        labMapBar.isHidden = true
        view.addSubview(labMapBar)
        NSLayoutConstraint.activate([
            labMapBar.topAnchor.constraint(equalTo:view.safeAreaLayoutGuide.topAnchor,constant:4),
            labMapBar.leadingAnchor.constraint(equalTo:view.safeAreaLayoutGuide.leadingAnchor,constant:8),
            labMapBar.trailingAnchor.constraint(equalTo:view.safeAreaLayoutGuide.trailingAnchor,constant:-8)
        ])
        // The ARSCNView stays attached, visible and running beneath the map.
        // No session.run/pause/reset is called by any map control.
        labMap.translatesAutoresizingMaskIntoConstraints = false
        labMap.isHidden = true
        view.insertSubview(labMap,belowSubview:panel)
        NSLayoutConstraint.activate([
            labMap.leadingAnchor.constraint(equalTo:view.safeAreaLayoutGuide.leadingAnchor,constant:8),
            labMap.trailingAnchor.constraint(equalTo:view.safeAreaLayoutGuide.trailingAnchor,constant:-8),
            labMap.topAnchor.constraint(equalTo:labMapBar.bottomAnchor,constant:4)
        ])
        labMapFullBottom = labMap.bottomAnchor.constraint(equalTo:panel.topAnchor,constant:-4)
        labMapFullBottom?.priority = .defaultHigh
        labMapMiniHeight = labMap.heightAnchor.constraint(equalTo:view.safeAreaLayoutGuide.heightAnchor,multiplier:0.34)
        labMapMiniHeight?.priority = .defaultHigh
        labMapMiniHeight?.isActive = true
        labMap.onPick = { [weak self] coordinate in self?.labMapPick(coordinate) }
        labMap.onSource = { [weak self] satellite in self?.logEvent("MAP background satellite=\(satellite)") }
        panel.addArrangedSubview(diagnosticsRow)
        commercialFormatControl.selectedSegmentIndex=CommercialFormat.neon.rawValue
        commercialFormatControl.backgroundColor=UIColor(white:0.18,alpha:1)
        commercialFormatControl.selectedSegmentTintColor = .systemIndigo
        commercialFormatControl.setTitleTextAttributes([.foregroundColor:UIColor.white],for:.normal)
        commercialFormatControl.addTarget(self,action:#selector(commercialFormatChanged),for:.valueChanged)
        commercialFormatControl.heightAnchor.constraint(equalToConstant:34).isActive=true
        commercialFormatControl.isHidden = !commercialMode
        panel.addArrangedSubview(commercialFormatControl)
        let near=button("Поставить рядом · 2 м",#selector(commercialPlaceNear))
        let load=button("Импорт USDZ / UV",#selector(commercialImport))
        let previewButtons=UIStackView(arrangedSubviews:[near,load])
        previewButtons.axis = .horizontal;previewButtons.distribution = .fillEqually;previewButtons.spacing=6
        commercialSizeLabel.font = .monospacedDigitSystemFont(ofSize:12,weight:.medium)
        commercialSizeLabel.textColor = .white
        commercialSizeLabel.text="Размер: авто"
        commercialSizeSlider.minimumValue=0.25
        commercialSizeSlider.maximumValue=12
        commercialSizeSlider.value=1.2
        commercialSizeSlider.addTarget(self,action:#selector(commercialSizeChanged),for:.valueChanged)
        let sizeRow=UIStackView(arrangedSubviews:[commercialSizeLabel,commercialSizeSlider])
        sizeRow.axis = .horizontal;sizeRow.alignment = .center;sizeRow.spacing=8
        commercialSizeLabel.setContentHuggingPriority(.required,for:.horizontal)
        commercialPreviewControls.axis = .vertical;commercialPreviewControls.spacing=10
        commercialPreviewControls.isLayoutMarginsRelativeArrangement=true
        commercialPreviewControls.layoutMargins=UIEdgeInsets(top:6,left:4,bottom:8,right:4)
        sizeRow.heightAnchor.constraint(greaterThanOrEqualToConstant:44).isActive=true
        commercialPreviewControls.addArrangedSubview(previewButtons)
        commercialPreviewControls.addArrangedSubview(sizeRow)
        commercialDistanceLabel.font = .monospacedDigitSystemFont(ofSize:12,weight:.medium)
        commercialDistanceLabel.textColor = .white
        commercialDistanceLabel.text="Дистанция: 2 м"
        commercialDistanceSlider.minimumValue=1
        commercialDistanceSlider.maximumValue=60
        commercialDistanceSlider.value=2
        commercialDistanceSlider.addTarget(self,action:#selector(commercialDistanceBegin),for:.touchDown)
        commercialDistanceSlider.addTarget(self,action:#selector(commercialDistanceChanged),for:.valueChanged)
        commercialDistanceSlider.addTarget(self,action:#selector(commercialDistanceEnd),for:[.touchUpInside,.touchUpOutside,.touchCancel])
        let distanceRow=UIStackView(arrangedSubviews:[commercialDistanceLabel,commercialDistanceSlider])
        distanceRow.axis = .horizontal;distanceRow.alignment = .center;distanceRow.spacing=8
        commercialDistanceLabel.setContentHuggingPriority(.required,for:.horizontal)
        distanceRow.heightAnchor.constraint(greaterThanOrEqualToConstant:44).isActive=true
        commercialPreviewControls.addArrangedSubview(distanceRow)
        commercialHeightLabel.font = .monospacedDigitSystemFont(ofSize:12,weight:.medium)
        commercialHeightLabel.textColor = .white
        commercialHeightLabel.text="Высота: от камеры"
        commercialHeightSlider.minimumValue = -1.5
        commercialHeightSlider.maximumValue = 6
        commercialHeightSlider.value = 0.5
        commercialHeightSlider.addTarget(self,action:#selector(commercialHeightChanged),for:.valueChanged)
        commercialHeightLabel.setContentHuggingPriority(.required,for:.horizontal)
        let heightRow=UIStackView(arrangedSubviews:[commercialHeightLabel,commercialHeightSlider])
        heightRow.axis = .horizontal;heightRow.alignment = .center;heightRow.spacing=8
        heightRow.heightAnchor.constraint(greaterThanOrEqualToConstant:44).isActive=true
        commercialPreviewControls.addArrangedSubview(heightRow)
        commercialLightingControl.selectedSegmentIndex=0
        commercialLightingControl.addTarget(self,action:#selector(commercialLightingChanged),for:.valueChanged)
        commercialLightingControl.heightAnchor.constraint(greaterThanOrEqualToConstant:40).isActive=true
        commercialPreviewControls.addArrangedSubview(commercialLightingControl)
        // Keep advanced tests in one collapsible row, not another full screen.
        let advanced=button("Свет / тени / вращение",#selector(commercialToggleEnvironmentControls))
        commercialPreviewControls.addArrangedSubview(advanced)
        commercialEnvironmentControls.axis = .vertical;commercialEnvironmentControls.spacing=10
        for (title,toggle,action,on) in [
            ("Вращение 3D",commercialSpinSwitch,#selector(commercialSpinChanged),false),
            ("Свет на окружении",commercialSpillSwitch,#selector(commercialEnvironmentChanged),true),
            ("Тень на окружении (другие форматы)",commercialShadowSwitch,#selector(commercialEnvironmentChanged),true),
            ("Тень объекта на вывеске",commercialMatryoshkaShadowSwitch,#selector(commercialEnvironmentChanged),false),
            ("Свечение надписи",commercialTitleGlowSwitch,#selector(commercialEnvironmentChanged),false),
            ("Свечение скидки",commercialOfferGlowSwitch,#selector(commercialEnvironmentChanged),false),
            ("Свечение золотого канта",commercialRimGlowSwitch,#selector(commercialEnvironmentChanged),false),
            ("Мягкий свет торта",cakeSoftLightSwitch,#selector(cakeSoftLightChanged),true),
            ("Ореол вокруг 3D",commercialObjectGlowSwitch,#selector(commercialEnvironmentChanged),false),
            ("Усилить свечение ночью",commercialNightGlowSwitch,#selector(commercialEnvironmentChanged),true),
            ("Магия при раскрытии",commercialMagicSwitch,#selector(commercialEnvironmentChanged),true),
            ("Оживление объекта",commercialIdleSwitch,#selector(commercialAnimationChanged),true),
            ("Раскрытие по тапу",commercialRevealSwitch,#selector(commercialAnimationChanged),true),
            ("Показать плоскости",commercialPlaneDebugSwitch,#selector(commercialEnvironmentChanged),false)
        ] {
            let label=UILabel();label.text=title;label.textColor = .white;label.font = .systemFont(ofSize:12)
            toggle.isOn=on;toggle.addTarget(self,action:action,for:.valueChanged)
            let row=UIStackView(arrangedSubviews:[label,toggle]);row.axis = .horizontal;row.alignment = .center
            row.heightAnchor.constraint(greaterThanOrEqualToConstant:48).isActive=true
            if toggle === cakeSoftLightSwitch {row.isHidden = commercialFormat != .cake}
            commercialEnvironmentControls.addArrangedSubview(row)
        }
        commercialSignHeightLabel.font = .monospacedDigitSystemFont(ofSize:12,weight:.medium)
        commercialSignHeightLabel.textColor = .white
        commercialSignHeightLabel.text="Вывеска: 0%"
        commercialSignHeightLabel.setContentHuggingPriority(.required,for:.horizontal)
        commercialSignHeightSlider.minimumValue = -0.35
        commercialSignHeightSlider.maximumValue = 0.35
        commercialSignHeightSlider.value = 0
        commercialSignHeightSlider.addTarget(self,action:#selector(commercialSignHeightChanged),for:.valueChanged)
        let signHeightRow=UIStackView(arrangedSubviews:[commercialSignHeightLabel,commercialSignHeightSlider])
        signHeightRow.axis = .horizontal;signHeightRow.alignment = .center;signHeightRow.spacing=8
        signHeightRow.heightAnchor.constraint(greaterThanOrEqualToConstant:44).isActive=true
        commercialEnvironmentControls.addArrangedSubview(signHeightRow)
        commercialPulseControl.selectedSegmentIndex=0
        commercialPulseControl.addTarget(self,action:#selector(commercialEnvironmentChanged),for:.valueChanged)
        commercialPulseControl.heightAnchor.constraint(greaterThanOrEqualToConstant:40).isActive=true
        commercialEnvironmentControls.addArrangedSubview(commercialPulseControl)
        commercialEnvironmentControls.addArrangedSubview(button("Цвета ореолов",#selector(commercialChooseGlowColor)))
        commercialEnvironmentControls.addArrangedSubview(button("Текст / скидка",#selector(commercialEditMatryoshkaText)))
        commercialEnvironmentControls.isHidden=true
        commercialPreviewControls.addArrangedSubview(commercialEnvironmentControls)
        commercialPreviewScroll.isHidden = !commercialMode
        commercialPreviewScroll.showsVerticalScrollIndicator=true
        commercialPreviewScroll.delaysContentTouches=false
        commercialPreviewScroll.addSubview(commercialPreviewControls)
        commercialPreviewControls.translatesAutoresizingMaskIntoConstraints=false
        let previewHeight=commercialPreviewScroll.heightAnchor.constraint(equalToConstant:196)
        previewHeight.priority = .defaultHigh
        NSLayoutConstraint.activate([previewHeight,
            commercialPreviewControls.topAnchor.constraint(equalTo:commercialPreviewScroll.contentLayoutGuide.topAnchor),
            commercialPreviewControls.bottomAnchor.constraint(equalTo:commercialPreviewScroll.contentLayoutGuide.bottomAnchor),
            commercialPreviewControls.leadingAnchor.constraint(equalTo:commercialPreviewScroll.contentLayoutGuide.leadingAnchor),
            commercialPreviewControls.trailingAnchor.constraint(equalTo:commercialPreviewScroll.contentLayoutGuide.trailingAnchor),
            commercialPreviewControls.widthAnchor.constraint(equalTo:commercialPreviewScroll.frameLayoutGuide.widthAnchor)])
        panel.addArrangedSubview(commercialPreviewScroll)
        rurikControls.axis = .horizontal
        rurikControls.distribution = .fillEqually
        rurikControls.spacing = 4
        for b in [button("Фотоопора +",#selector(rurikCapture)),button("Показать",#selector(rurikPreview)),button("Повтор",#selector(rurikRepeat))] {
            b.titleLabel?.font = .systemFont(ofSize:13,weight:.semibold)
            b.titleLabel?.adjustsFontSizeToFitWidth = true
            rurikControls.addArrangedSubview(b)
        }
        rurikControls.isHidden = true
        panel.addArrangedSubview(rurikControls)
        millControls.axis = .horizontal
        millControls.distribution = .fillEqually
        millControls.spacing = 4
        for b in [button("Дневные фото",#selector(millImport)),button("День / все",#selector(millToggleDay)),button("Лог",#selector(exportLog))] {
            b.titleLabel?.font = .systemFont(ofSize:13,weight:.semibold)
            b.titleLabel?.adjustsFontSizeToFitWidth = true
            millControls.addArrangedSubview(b)
        }
        millControls.isHidden = true
        panel.addArrangedSubview(millControls)
        monumentControls.axis = .horizontal
        monumentControls.distribution = .fillEqually
        monumentControls.spacing = 4
        for b in [button("Ночные фото",#selector(monumentImport)),button("Лог",#selector(exportLog))] {
            b.titleLabel?.font = .systemFont(ofSize:13,weight:.semibold)
            b.titleLabel?.adjustsFontSizeToFitWidth = true
            monumentControls.addArrangedSubview(b)
        }
        monumentControls.isHidden = true
        panel.addArrangedSubview(monumentControls)
        auditBanner.textColor = .white
        auditBanner.backgroundColor = UIColor.black.withAlphaComponent(0.65)
        auditBanner.font = .systemFont(ofSize: 15, weight: .semibold)
        auditBanner.textAlignment = .center
        auditBanner.numberOfLines = 0
        auditBanner.setContentCompressionResistancePriority(.required, for: .vertical)
        panel.addArrangedSubview(auditBanner)
        let repeatAudit = button("Запустить аудит (18 с)", #selector(startNorthAudit))
        auditButton = repeatAudit
        repeatAudit.titleLabel?.font = .systemFont(ofSize: 16, weight: .semibold)
        repeatAudit.backgroundColor = .systemBlue
        panel.addArrangedSubview(repeatAudit)
        calibration.axis = .vertical
        calibration.spacing = 3
        calibration.isHidden = true
        controls.addArrangedSubview(calibration)
        // Keep all existing experiments; only their controls are hidden in photo mode.
        photoOtherControls = controls.arrangedSubviews.filter { view in
            view !== northMode && (view as? UIButton)?.currentTitle != "Сброс трекинга"
        }
        let photoImport = button("Загрузить фотоопоры (.json)", #selector(importPhotoPack))
        photoImport.backgroundColor = .systemBlue
        photoImport.isHidden = true
        photoImportButton = photoImport
        controls.insertArrangedSubview(photoImport,at:1)
        let photoServer = button("Фото AR: загрузить с сервера", #selector(reloadPhotoServer))
        photoServer.backgroundColor = .systemGreen
        photoServer.isHidden = true
        photoServerButton = photoServer
        controls.insertArrangedSubview(photoServer,at:1)
        let fieldSave = button("WorldMap: сохранить", #selector(saveFieldMap))
        let fieldRestore = button("WorldMap: восстановить", #selector(restoreFieldMap))
        let fieldReload = button("Гео/Микс: обновить заведения", #selector(reloadFieldTest))
        for b in [fieldSave,fieldRestore,fieldReload] {
            b.isHidden = true
            controls.insertArrangedSubview(b,at:1)
            fieldMapControls.append(b)
        }
        rangeField.placeholder = "Точная дистанция до точки (м)"
        rangeField.borderStyle = .roundedRect
        rangeField.keyboardType = .numbersAndPunctuation
        calibration.addArrangedSubview(rangeField)
        let yawRow = UIStackView(arrangedSubviews:[button("Азимут −1°",#selector(yawMinus)),button("Азимут +1°",#selector(yawPlus))])
        yawRow.distribution = .fillEqually
        calibration.addArrangedSubview(yawRow)
        calibration.addArrangedSubview(button("Совместить GPS с прицелом", #selector(alignGeo)))
        calibration.addArrangedSubview(button("Запомнить точку 1", #selector(controlOne)))
        calibration.addArrangedSubview(button("Запомнить точку 2 / рассчитать", #selector(controlTwo)))
        calibration.addArrangedSubview(button("Сброс геокоррекции", #selector(resetGeo)))
        panel.addArrangedSubview(button("Показать / скрыть настройки", #selector(togglePanel)))
        NSLayoutConstraint.activate([panel.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 8),panel.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -8),panel.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -8)])
        let ceiling = panel.topAnchor.constraint(greaterThanOrEqualTo:aim.bottomAnchor,constant:8)
        ceiling.isActive = true
        expandedPanelTop = panel.topAnchor.constraint(equalTo:aim.bottomAnchor,constant:8)
        collapsedScrollHeight = settingsScroll.heightAnchor.constraint(equalToConstant:112)
        collapsedScrollHeight?.priority = .defaultHigh
        setSettingsVisible(false)
        installGuide()
        let map = LaunchMap(places: Self.pilotPlaces) { [weak self] in self?.enterAR() }
        launchMap = map
        DispatchQueue.global(qos:.userInitiated).async {
            let db=Novgorod.shared
            DispatchQueue.main.async { [weak self] in
                self?.cityDB=db
                self?.launchMap?.database=db
                self?.logEvent("NUMBERS database=\(db.count)")
            }
        }
        map.frame = view.bounds
        map.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        map.accessibilityViewIsModal = true
        view.addSubview(map)
        view.addSubview(LaunchSplash(frame: view.bounds))
        // Let the map render first. Loading the bundled HTML does not start AR.
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let map = self.launchMap else { return }
            self.prepareCloudTransition(behind: map)
        }
        NotificationCenter.default.addObserver(self, selector: #selector(clearMapStart),
            name: UIApplication.didEnterBackgroundNotification, object: nil)
        if location.authorizationStatus == .denied || location.authorizationStatus == .restricted {
            map.clear(denied: true)
        }
        logEvent("MAP startup splash + sensors")
    }

    private func prepareCloudTransition(behind map: LaunchMap) {
        guard !commercialMode,cloudTransition == nil, let overlay = ARCloudTransition(behind: map) else { return }
        cloudTransition = overlay
        overlay.onFinish = { [weak self, weak overlay] completed in
            guard let self = self, let overlay = overlay, self.cloudTransition === overlay else { return }
            if completed {
                // A tracking interruption can race the last WebKit frame.
                guard let frame = self.validARFrame(), !self.stablePaused,
                      self.gravityPositionReady, self.gravityFusionSeed != nil,
                      ProcessInfo.processInfo.systemUptime-frame.timestamp < 0.5 else {
                    overlay.update(.init(gps: self.gravityPositionReady, heading: self.gravityFusionSeed != nil))
                    return
                }
            }
            let wasActive = overlay.active
            self.removeCloudTransition()
            if wasActive {
                self.logEvent("AR transition v15 completed=\(completed)")
                if self.warmHouses == nil && self.scan == nil {
                    self.startGuide(afterClouds: completed)
                }
            }
        }
    }

    private func removeCloudTransition() {
        cloudTransition?.remove()
        cloudTransition = nil
    }

    private func updateCloudTransition(_ frame: ARFrame) {
        guard let overlay = cloudTransition, overlay.active else { return }
        var normal = false
        if case .normal = frame.camera.trackingState { normal = true }
        overlay.update(.init(gps: gravityPositionReady, tracking: normal && !stablePaused,
                             heading: gravityFusionSeed != nil, normalFrame: normal, pairs: fusionPairs.count,
                             samples: gravityFusionSamples.count))
    }

    private func enterAR() {
        guard let map = launchMap else { return }
        preparedAt = stationaryGPSReady() ? Date() : nil
        logEvent("MAP enterAR history=\(mapHistory.count) prepared=\(preparedAt != nil) samples=\(warmLocations.count)")
        if commercialMode {
            commercialCampaignZone=map.demoZone
            logEvent("COMMERCIAL selected map zone=\(commercialCampaignZone.id)")
            removeCloudTransition()
            launchMap=nil
            map.removeFromSuperview()
            changeNorthMode()
            return
        }
        prepareCloudTransition(behind: map)
        launchMap = nil
        map.removeFromSuperview()
        changeNorthMode()
        if let overlay = cloudTransition, ARWorldTrackingConfiguration.isSupported,
           location.authorizationStatus != .denied, location.authorizationStatus != .restricted,
           gravityOrientationHealthy, gravityFusionTest {
            armHouseWindow()
            warmHouses=WarmHouses()
            testControls()
            logEvent("HOUSES armed clouds=1")
            overlay.begin(above: scene)
            DispatchQueue.main.asyncAfter(deadline: .now()+2) { [weak self, weak overlay] in
                guard let self = self, let overlay = overlay, overlay.active,
                      self.cloudTransition === overlay, self.faceUp else { return }
                self.logEvent("START face-up preview")
                overlay.onFinish?(false)
            }
        } else {
            removeCloudTransition()
            if gravityFusionTest && cityActive && ARWorldTrackingConfiguration.isSupported &&
                location.authorizationStatus != .denied && location.authorizationStatus != .restricted {
                armHouseWindow()
                warmHouses=WarmHouses()
                testControls()
                logEvent("HOUSES armed clouds=0")
            } else {startGuide()}
        }
    }

    @objc private func clearMapStart() {
        if cloudTransition?.active == true { removeCloudTransition() }
        endGuide()
        mapHistory.removeAll()
        warmSince = Date()
        mapSensorTimes.removeAll()
        preparedAt = nil
        warmLocations.removeAll()
        if launchMap != nil { fix = nil }
        launchMap?.clear(denied: location.authorizationStatus == .denied || location.authorizationStatus == .restricted)
    }

    private func stationaryGPSReady() -> Bool {
        guard let latest = warmLocations.last else { return false }
        let now = Date()
        let data = warmLocations.map {
            MapStartFix(age: now.timeIntervalSince($0.timestamp), distance: $0.distance(from: latest),
                        accuracy: $0.horizontalAccuracy, speed: $0.speed)
        }
        return data.withUnsafeBufferPointer { mapStartReady($0.baseAddress, Int32($0.count)) != 0 }
    }
    func setSettingsVisible(_ visible: Bool) {
        controls.isHidden = !visible
        collapsedScrollHeight?.isActive = !visible
        expandedPanelTop?.isActive = visible
        settingsScroll.setContentOffset(.zero,animated:false)
        if !visible { view.endEditing(true) }
    }
    @objc func togglePanel() { setSettingsVisible(controls.isHidden) }
    @objc func clear() {
        monumentExperience.reset();millExperience.reset()
        commercialNodes.removeAll();commercialZone=nil;commercialStarted=false;commercialState="Ожидание GPS и камеры"
        commercialResumeAt=nil;commercialNormalSince=nil;commercialVisualScale=1
        commercialInitialFacing=0;commercialNear=false;commercialHeightReference=nil
        commercialDistanceOrigin=nil;commercialDistanceDirection=nil
        commercialEnvironment.reset()
        commercialSizeLabel.text="Размер: авто"
        commercialDistanceSlider.value=2;commercialDistanceLabel.text="Дистанция: 2 м"
        markers.forEach { $0.removeFromParentNode() }
        markers.removeAll()
        crossIDs.removeAll()
        screenCross.isHidden = true
        radar.points = []
        geoNodes.removeAll()
        bases.removeAll()
        firstControl = nil
        lastGeoTarget = nil
        marker = nil
        photoLocked = false
        photoName = ""
        photoObservation = nil
        photoLastObservation = 0
        fieldNodes.removeAll(); fieldBases.removeAll(); fieldObservations.removeAll(); fieldEvidence.removeAll()
        fieldCorrection = .zero; fieldLastUpdate = 0; fieldSceneLast = 0
        resetFusionState()
    }
    func rebuildModeMenu() {
        northMode.setTitle("Режим: \(modeNames[selectedModeIndex])  ▾",for:.normal)
        northMode.menu = UIMenu(title:"Режим AR",children:modeNames.enumerated().map { index,name in
            UIAction(title:name,state:index == selectedModeIndex ? .on : .off) { [weak self] _ in
                guard let self = self,self.selectedModeIndex != index else { return }
                self.selectedModeIndex = index
                self.rebuildModeMenu()
                self.changeNorthMode()
            }
        })
    }
    @objc func changeNorthMode() {
        localGravityMode = selectedModeIndex == 1
        photoOtherControls.forEach { $0.isHidden = photoMode || fieldTest || commercialMode || rurikMode }
        gameDisabledControls.forEach { $0.isHidden = nonMagneticMode || fieldTest }
        fieldMapControls.forEach { v in
            let mapControl = (v as? UIButton)?.currentTitle?.hasPrefix("WorldMap:") == true
            v.isHidden = !fieldTest || (fusionTest && mapControl)
        }
        gameSyncButton?.isHidden = !gameWorldMode
        photoImportButton?.isHidden = !photoMode
        photoServerButton?.isHidden = !photoMode
        photoServerGeneration += 1
        photoServerBusy = false
        photoImportGeneration += 1
        photoManualOverride = false
        photoServerLastRequest = .distantPast
        auditBanner.isHidden = nonMagneticMode || fieldTest
        calibration.isHidden = true
        auditButton?.isHidden = commercialMode || rurikMode
        commercialFormatControl.isHidden = !commercialMode
        commercialPreviewScroll.isHidden = !commercialMode
        rurikControls.isHidden = !rurikMode
        millControls.isHidden = !millMode
        monumentControls.isHidden = !rurikMode || millMode
        if rurikMode { rurik.loadReferences() }
        scene.antialiasingMode = commercialMode ? .multisampling4X : .none
        scene.autoenablesDefaultLighting = false
        scene.automaticallyUpdatesLighting = !commercialMode
        radar.isHidden = photoMode || fieldTest || commercialMode || rurikMode
        aim.isHidden = photoMode || (fieldTest && !gravityFusionTest)
        labControls.isHidden = !gravityFusionTest
        labMapBar.isHidden = !gravityFusionTest
        labMapChanged()
        fieldGeneration += 1
        fieldSceneBusy = false
        fieldMapPending = false
        fieldImages.removeAll(); fieldRefs.removeAll(); fieldScenePrints.removeAll(); fieldPlaces.removeAll()
        if nonMagneticMode {
            location.stopUpdatingHeading()
            heading = nil
            motion.stopDeviceMotionUpdates()
            motion.stopMagnetometerUpdates()
            motion.stopGyroUpdates()
            sensorRestarting = false
            motionNeedsMovement = false
            calibrationGeneration += 1
            calibrationAllowed = false
            gyroOrientation = nil
            gyroLastTime = nil
            gyroBaseTime = nil
        } else {
            if CLLocationManager.headingAvailable() { location.startUpdatingHeading() }
            startMotionIfAvailable()
        }
        logEvent("north mode selected \(gravityFusionTest ? "gravityFusion" : stableTest ? "fusionStable" : fusionTest ? "geoFusion" : (hybridTest ? "hybrid" : (fieldTest ? "geoBaseline" : (photoMode ? "photoSign" : (gameWorldMode ? "gameWorld" : (localGravityMode ? "gravity" : "gravityAndHeading"))))))")
        if photoMode {
            photoReferences.removeAll()
            photoOffsets.removeAll()
            photoServerID = nil
            photoServerRevision = nil
            photoPackSource = "нет"
            photoVenue = "Поиск заведения"
            restorePhotoPack()
            photoNetworkState = "ожидание GPS"
        }
        reset()
        if fieldTest { reloadFieldTest() }
        if commercialMode || rurikMode { setSettingsVisible(false) }
    }
    @objc func reset() {
        fieldMapPending = false
        northPending = false
        northGeneration += 1
        northSamples.removeAll()
        northStatus = "Север: обычный запуск"
        restartTracking()
        if photoMode { requestNearbyPhotoSigns() }
    }
    func restartTracking() {
        if cloudTransition?.active == true { removeCloudTransition() }
        endGuide()
        clear()
        samples.removeAll()
        walking = false
        walkSamples.removeAll()
        walkStatus = "Ходьба: выкл."
        logEvent("reset")
        frozenOrigin = nil
        gameWorldLocked = false
        gameWorldReference = "не задана"
        photoState = photoReferences.isEmpty ? "Ожидание фотоопор" : "Поиск фасада…"
        surveyedCamera = nil
        surveyedTarget = nil
        diagnostic = ""
        geoYaw = 0
        geoOffset = SIMD3<Float>(repeating:0)
        cancelNorthAudit("AR reset")
        cancelRawCalibration("AR reset")
        rawResult = nil
        rawNorthYaw = nil
        rawCandidateYaw = nil
        rawFitStatus = "RAW: нет калибровки"
        northWindow.removeAll()
        lastNorthSample = 0
        lockedCMYaw = nil
        lockedFieldYaw = nil
        selectedNorthSource = nil
        guard ARWorldTrackingConfiguration.isSupported else { status.text = "ARKit unsupported"; return }
        arStartGeneration += 1
        arStartPending = true
        arInterrupted = false
        arRunAt = .infinity
        arChecked = false
        arStartRequested = Date()
        arReadyStreak = 0
        tracking = "Ожидание свежих датчиков"
        orientationStatus = "Ориентация: проверка запуска"
        scene.session.pause()
        startMotionIfAvailable()
        logEvent("AR startup gate begin generation=\(arStartGeneration)")
        refresh()
        pollARStartup(arStartGeneration)
    }
    func pollARStartup(_ generation: Int) {
        guard arStartPending, generation == arStartGeneration else { return }
        if UIApplication.shared.applicationState != .active {
            arStartRequested = Date()
            arReadyStreak = 0
        } else {
            startMotionIfAvailable()
            let elapsed = Date().timeIntervalSince(arStartRequested)
            let hReady = heading.map {
                $0.timestamp >= arStartRequested && abs($0.timestamp.timeIntervalSinceNow) <= 2 &&
                $0.trueHeading >= 0 && $0.headingAccuracy >= 0
            } ?? false
            let mReady = motion.deviceMotion.map {
                abs(ProcessInfo.processInfo.systemUptime-$0.timestamp) <= 0.3
            } ?? false
            arReadyStreak = hReady && mReady && !motionNeedsMovement && !sensorRestarting ? arReadyStreak+1 : 0
            // On the first foreground launch, the map may already have
            // completed the sensor availability check. AR still seeds its own yaw.
            var warmSensors = false
            if generation == 1, gravityFusionTest, !motionNeedsMovement, !sensorRestarting,
               let first = mapSensorTimes.first, let last = mapSensorTimes.last,
               let sample = motion.deviceMotion, heading?.timestamp == last {
                warmSensors = mapSensorsReady(last.timeIntervalSince(first), Int32(mapSensorTimes.count),
                    -last.timeIntervalSinceNow, ProcessInfo.processInfo.systemUptime-sample.timestamp) != 0
            }
            mapSensorTimes.removeAll()
            if nonMagneticMode || warmSensors || (elapsed >= 1 && arReadyStreak >= 3) || elapsed >= 8 {
                let ready = warmSensors || arReadyStreak >= 3
                if warmSensors { logEvent("MAP sensors ready before AR") }
                arStartPending = false
                arRunAt = ProcessInfo.processInfo.systemUptime
                lastFrame = 0
                frameCount = 0
                lastOverlay = 0
                lastLog = 0
                tracking = "Инициализация"
                orientationStatus = gameWorldMode ? "Game World: локальный трекинг, без магнитометра" : (ready ? "Ориентация: свежие данные; точность не подтверждена" : "Ориентация: запуск без подтверждения датчиков")
                let config = ARWorldTrackingConfiguration()
                config.worldAlignment = (gravityFusionTest || localGravityMode || nonMagneticMode) ? .gravity : .gravityAndHeading
                if commercialMode {
                    // Passive detection only, never blocks content on a scan.
                    config.planeDetection=[.horizontal,.vertical]
                    // v11.7: no physical-object/person occlusion for the pilot.
                    // Keep passive plane detection for spill and grounding shadows.
                    commercialEnvironment.attach(to:scene.scene)
                    commercialEnvironment.setNight(commercialLightingControl.selectedSegmentIndex==1)
                    logEvent("COMMERCIAL environment planes=true occlusion=false peopleDepth=false")
                }
                if photoMode {
                    config.detectionImages = photoReferences
                    config.maximumNumberOfTrackedImages = min(3,photoReferences.count)
                    config.automaticImageScaleEstimationEnabled = true
                    orientationStatus = "Фото AR: локальный трекинг, без компаса"
                }
                if hybridTest {
                    config.detectionImages = fieldImages
                    config.maximumNumberOfTrackedImages = min(3,fieldImages.count)
                    config.automaticImageScaleEstimationEnabled = false
                }
                logEvent("AR startup gate result ready=\(ready) CL=\(hReady) CM=\(mReady) movement=\(motionNeedsMovement) elapsed=\(elapsed)")
                scene.session.run(config, options: [.resetTracking,.removeExistingAnchors])
                logEvent("AR session start \(northStatus) mode=\(gravityFusionTest ? "gravityFusion/gravity" : gameWorldMode ? "gameWorld" : (localGravityMode ? "gravity" : "gravityAndHeading"))")
                refresh()
                return
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now()+0.25) { [weak self] in self?.pollARStartup(generation) }
    }
    func validARFrame() -> ARFrame? {
        guard !arStartPending, !arInterrupted,
              let frame = scene.session.currentFrame,
              frame.timestamp >= arRunAt,
              case .normal = frame.camera.trackingState else { return nil }
        return frame
    }
    func checkAROrientation(_ frame: ARFrame) {
        if commercialMode || rurikMode || gravityFusionTest || photoMode || (fieldTest && !fusionTest) { return }
        if gameWorldMode {
            if !arChecked, case .normal = frame.camera.trackingState {
                arChecked = true
                orientationStatus = "Game World: готов к ручной синхронизации"
                logEvent("GAME local tracking ready; no magnetic reference")
                refresh()
            }
            return
        }
        guard !arChecked, !arStartPending, !arInterrupted,
              frame.timestamp >= arRunAt, case .normal = frame.camera.trackingState,
              let m = motion.deviceMotion, abs(m.timestamp-frame.timestamp) <= 0.1 else { return }
        let r = m.attitude.rotationMatrix
        let g = SIMD3<Double>(m.gravity.x,m.gravity.y,m.gravity.z)
        guard simd_length(g+SIMD3<Double>(r.m13,r.m23,r.m33)) < 0.12 else { return }
        let t = frame.camera.transform
        guard let a = horizontalBearing(north:Double(t.columns.2.z),east:Double(-t.columns.2.x)),
              let b = horizontalBearing(north:-r.m31,east:r.m32) else { return }
        let delta = abs(signedDegrees(a-b))
        arChecked = true
        if localGravityMode {
            orientationStatus = "Gravity: локальные оси; север ещё не зафиксирован"
            logEvent("gravity initial local=\(a) CM=\(b) candidateYaw=\(signedDegrees(a-b))")
            refresh()
            return
        }
        orientationStatus = String(format:delta > 10 ? "Ориентация: AR/CM расходятся %.1f°" : "Ориентация: AR/CM согласованы %.1f° (не эталон)",delta)
        logEvent("AR startup alignment check AR=\(a) CM=\(b) delta=\(delta) noCorrection=true")
        refresh()
    }
    @objc func startNorthCheck() {
        guard !nonMagneticMode else { return }
        if northPending {
            northPending = false
            northGeneration += 1
            northSamples.removeAll()
            northStatus = "Север: проверка отменена"
            refresh(); return
        }
        guard CLLocationManager.headingAvailable() else { northStatus = "Север: компас недоступен"; refresh(); return }
        northPending = true
        northGeneration += 1
        let generation = northGeneration
        northSamples.removeAll()
        northStarted = Date()
        northStatus = "Север: держите телефон неподвижно, экран к себе"
        logEvent("north preflight start")
        refresh()
        DispatchQueue.main.asyncAfter(deadline:.now()+25) { [weak self] in
            guard let self = self, self.northPending, self.northGeneration == generation else { return }
            self.northPending = false
            self.northStatus = "Север: не прошёл проверку за 25 с; AR не перезапущен"
            self.logEvent("north preflight timeout")
            self.refresh()
        }
    }
    func collectNorth(_ h: CLHeading) {
        guard northPending else { return }
        guard h.timestamp >= northStarted, abs(h.timestamp.timeIntervalSinceNow) <= 2,
              h.trueHeading >= 0, h.headingAccuracy >= 0, h.headingAccuracy <= 10 else {
            northSamples.removeAll()
            northStatus = String(format:"Север: ждём точность ≤10° (сейчас %.1f°)",h.headingAccuracy)
            return
        }
        if let last = northSamples.last, h.timestamp <= last.timestamp { return }
        northSamples.append(h)
        northSamples = northSamples.filter { h.timestamp.timeIntervalSince($0.timestamp) <= 4 }
        let radians = northSamples.map { $0.trueHeading * Double.pi/180 }
        let mean = wrapDegrees(atan2(radians.reduce(0.0){$0+sin($1)},radians.reduce(0.0){$0+cos($1)})*180/Double.pi)
        let spread = northSamples.map { abs(signedDegrees($0.trueHeading-mean)) }.max() ?? 180
        if spread > 3 {
            northSamples = [h]
            northStatus = "Север: направление меняется, держите телефон ровно"
            return
        }
        let duration = h.timestamp.timeIntervalSince(northSamples.first?.timestamp ?? h.timestamp)
        let worst = northSamples.map { $0.headingAccuracy }.max() ?? h.headingAccuracy
        northStatus = String(format:"Север: %.1f° ±%.1f° · %.1f/2 с · %d зам.",mean,worst,duration,northSamples.count)
        guard northSamples.count >= 5, duration >= 2 else { return }
        northPending = false
        northGeneration += 1
        northStatus = String(format:"Север: проверка пройдена · ±%.1f° · разброс %.1f°",worst,spread)
        logEvent("north preflight pass mean=\(mean) accuracy=\(worst) spread=\(spread) n=\(northSamples.count)")
        restartTracking()
    }
    func locationManagerShouldDisplayHeadingCalibration(_ manager: CLLocationManager) -> Bool {
        guard !nonMagneticMode else { return false }
        logEvent("iOS heading calibration requested allowed=true")
        return true
    }
    func material(_ color: UIColor, glow: Bool = false) -> SCNMaterial {
        let m = SCNMaterial()
        m.diffuse.contents = color
        m.lightingModel = glow ? .constant : .physicallyBased
        if glow { m.emission.contents = color }
        else {
            m.emission.contents = color
            m.emission.intensity = 0.45
            m.roughness.contents = 0.45
        }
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
        let g = SCNCylinder(radius: 0.065,height: CGFloat(simd_length(d)))
        g.materials = [material(color,glow:true)]
        let n = SCNNode(geometry:g)
        n.simdPosition = SIMD3<Float>((a.x+b.x)/2,(a.y+b.y)/2,(a.z+b.z)/2)
        n.simdOrientation = simd_quatf(from: SIMD3<Float>(0,1,0),to: simd_normalize(d))
        let halo = SCNCylinder(radius:0.14,height:CGFloat(simd_length(d)))
        let hm = material(color,glow:true)
        hm.transparency = 0.45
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
            let gold = UIColor(red:1,green:0.85,blue:0.18,alpha:1)
            let cyan = UIColor(red:0.18,green:0.95,blue:1,alpha:1)
            func line(_ parent: SCNNode,_ points: [SCNVector3],_ color: UIColor) {
                for i in 1..<points.count { parent.addChildNode(tube(points[i-1],points[i],color:color)) }
            }
            func ring(_ parent: SCNNode,_ x: Float,_ y: Float,_ rx: Float,_ ry: Float,_ color: UIColor) {
                let pts = (0...24).map { i -> SCNVector3 in
                    let a = Float(i)*2*Float.pi/24
                    return SCNVector3(x+rx*cos(a),y+ry*sin(a),0)
                }
                line(parent,pts,color)
            }
            ring(visual,-0.25,0.92,0.37,0.42,gold)
            line(visual,[SCNVector3(-0.65,1.22,0),SCNVector3(0.13,1.22,0),SCNVector3(0.02,1.43,0),SCNVector3(-0.48,1.43,0),SCNVector3(-0.65,1.22,0)],neon)
            line(visual,[SCNVector3(-0.46,0.45,0),SCNVector3(-0.83,0.18,0),SCNVector3(-0.68,-0.85,0),SCNVector3(0.25,-0.85,0),SCNVector3(0.4,0.18,0),SCNVector3(-0.03,0.45,0)],cyan)
            line(visual,[SCNVector3(-0.8,0.12,0),SCNVector3(-1.03,-0.38,0),SCNVector3(-0.55,-0.52,0)],gold)
            line(visual,[SCNVector3(-0.25,0.35,0),SCNVector3(-0.42,0.12,0),SCNVector3(-0.25,-0.02,0),SCNVector3(-0.08,0.12,0),SCNVector3(-0.25,0.35,0)],neon)
            let frames = SCNNode()
            visual.addChildNode(frames)
            let poses: [(Float,Float,Float,Float)] = [(0.8,-0.42,1.03,-0.12),(0.85,0.05,0.96,0.4),(0.62,0.48,0.26,0.78),(0.62,0.48,0.26,0.78),(0.85,0.05,0.96,0.4)]
            for (i,p) in poses.enumerated() {
                let pose = SCNNode()
                line(pose,[SCNVector3(0.32,0.18,0),SCNVector3(p.0,p.1,0),SCNVector3(p.2,p.3,0)],gold)
                let glass = SCNNode()
                glass.position = SCNVector3(p.2,p.3+0.15,0)
                if i == 2 || i == 3 { glass.eulerAngles.z = 0.65 }
                line(glass,[SCNVector3(-0.25,0.25,0),SCNVector3(0.25,0.25,0),SCNVector3(0.15,-0.22,0),SCNVector3(-0.15,-0.22,0),SCNVector3(-0.25,0.25,0)],cyan)
                line(glass,[SCNVector3(-0.18,0.03,0),SCNVector3(0.18,0.03,0)],neon)
                pose.addChildNode(glass)
                frames.addChildNode(pose)
                pose.opacity = i == 0 ? 1 : 0
            }
            let durations: [TimeInterval] = [1.1,0.18,0.8,0.35,0.18]
            var actions: [SCNAction] = []
            for i in 0..<poses.count {
                actions.append(.run { node in
                    for (j,child) in node.childNodes.enumerated() { child.opacity = j == i ? 1 : 0 }
                })
                actions.append(.wait(duration:durations[i]))
            }
            frames.runAction(.repeatForever(.sequence(actions)))
            let label = plate("Завод-бар",icon:"",color:UIColor.black.withAlphaComponent(0.7))
            label.position.y = -1.5
            label.scale = SCNVector3(0.8,0.6,1)
            visual.addChildNode(label)
            visual.constraints = [SCNBillboardConstraint()]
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
            visual.constraints = [SCNBillboardConstraint()]
        case 4:
            let bee = SCNNode()
            func part(_ radius: CGFloat, _ color: UIColor, _ p: SCNVector3, _ scale: SCNVector3) -> SCNNode {
                let g = SCNSphere(radius:radius)
                g.materials = [material(color)]
                let n = SCNNode(geometry:g)
                n.position = p
                n.scale = scale
                bee.addChildNode(n)
                return n
            }
            _ = part(0.65,.systemYellow,SCNVector3(0,0,0),SCNVector3(1,0.8,1.35))
            for z: Float in [-0.38,0.15,0.55] {
                let g = SCNTorus(ringRadius:0.48,pipeRadius:0.10)
                g.materials = [material(UIColor(red:0.24,green:0.12,blue:0.03,alpha:1))]
                let n = SCNNode(geometry:g)
                n.eulerAngles.x = Float.pi/2
                n.position.z = z
                bee.addChildNode(n)
            }
            _ = part(0.43,.systemYellow,SCNVector3(0,0,-0.83),SCNVector3(1,1,1))
            for side: Float in [-1,1] {
                _ = part(0.12,.white,SCNVector3(side*0.22,0.12,-1.15),SCNVector3(1,1,0.8))
                _ = part(0.065,.black,SCNVector3(side*0.22,0.12,-1.24),SCNVector3(1,1,1))
                let wing = part(0.72,UIColor(red:0.65,green:0.94,blue:1,alpha:0.9),SCNVector3(side*0.65,0.45,0),SCNVector3(1,0.09,0.55))
                wing.runAction(.repeatForever(.sequence([.rotateTo(x:0,y:0,z:CGFloat(side)*0.7,duration:0.09),.rotateTo(x:0,y:0,z:CGFloat(side)*(-0.3),duration:0.09)])))
            }
            visual.addChildNode(bee)
            bee.runAction(.repeatForever(.rotateBy(x:0,y:2*CGFloat.pi,z:0,duration:9)))
            visual.runAction(.repeatForever(.sequence([.moveBy(x:0,y:0.22,z:0,duration:1.2),.moveBy(x:0,y:-0.22,z:0,duration:1.2)])))
        default:
            for dimensions in [(CGFloat(0.6),CGFloat(0.075)),(CGFloat(0.075),CGFloat(0.6))] {
                let plane = SCNPlane(width:dimensions.0,height:dimensions.1)
                plane.materials = [material(.systemRed,glow:true)]
                visual.addChildNode(SCNNode(geometry:plane))
            }
            visual.constraints = [SCNBillboardConstraint()]
        }
        let scale: Float = [1,3,3,3,3][max(0,kind.selectedSegmentIndex)]
        node.scale = SCNVector3(scale,scale,scale)
        node.simdPosition = p
        scene.scene.rootNode.addChildNode(node)
        markers.append(node)
        if kind.selectedSegmentIndex == 0 { crossIDs.insert(ObjectIdentifier(node)) }
        marker = node
        logEvent("place kind=\(kind.selectedSegmentIndex) xyz=\(p)")
        view.endEditing(true)
        refresh()
    }
    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        guard !arStartPending, !arInterrupted, frame.timestamp >= arRunAt else { return }
        if commercialMode {
            updateCommercial(frame)
            commercialEnvironment.attach(to:scene.scene)
            commercialEnvironment.update(frame:frame,ad:markers.first(where:{$0.name=="commercial-demo"}),size:commercialVisualScale,neon:commercialFormat == .neon,occlusion:false,spill:!commercialHasSign && commercialSpillSwitch.isOn,shadow:!commercialHasSign && commercialShadowSwitch.isOn,debug:commercialPlaneDebugSwitch.isOn)
        }
        if rurikMode { rurik.update(frame:frame,scene:scene,log:{ [weak self] in self?.logEvent($0) }) }
        if photoMode { updatePhotoSign(frame) }
        if fusionTest { updateFusion(frame) }
        else if fieldTest { updateFieldTest(frame) }
        if gravityFusionTest { tiltSample(frame);houseFrame(frame) }
        if cloudTransition != nil { updateCloudTransition(frame) }
        checkAROrientation(frame)
        if !nonMagneticMode {
            collectNorthCandidates(frame)
            collectRawCalibration(frame)
            collectAuditPose(frame)
        }
        frameCount += 1
        if lastFrame == 0 { lastFrame = frame.timestamp }
        let dt = frame.timestamp-lastFrame
        if frame.timestamp-lastOverlay >= 0.2 {
            lastOverlay = frame.timestamp
            DispatchQueue.main.async { self.updateLocator() }
        }
        if dt >= 1 {
            let measured = Double(frameCount)/dt
            frameCount = 0
            lastFrame = frame.timestamp
            DispatchQueue.main.async { self.fps = measured; self.refresh(); self.logSnapshot() }
        }
    }
    @objc func manual() {
        guard let t = validARFrame()?.camera.transform else { notice = "Дождитесь нового AR-трекинга"; refresh(); return }
        markerDistance = Float([10,30,50,100,200,300][max(0,distance.selectedSegmentIndex)])
        let p = t.columns.3 - markerDistance * t.columns.2
        place(SIMD3<Float>(p.x,p.y,p.z))
    }
    func number(_ field: UITextField) -> Double? { Double((field.text ?? "").replacingOccurrences(of: ",", with: ".")) }
    // Game World uses a fixed geographic frame. Only ARKit moves the view.
    // Ground elevation is assumed common to the test area, not re-read per object.
    func gameBase(lat: Double, lon: Double, height: Double, origin: (Double,Double)) -> SIMD3<Float> {
        let east = (lon-origin.1)*111320*cos(origin.0 * .pi/180)
        let north = (lat-origin.0)*111132
        return SIMD3<Float>(Float(east),Float(height),Float(-north))
    }
    @objc func syncGameWorld() {
        guard gameWorldMode, !gameWorldLocked else {
            notice = "Game World: для новой синхронизации сбросьте трекинг"; refresh(); return
        }
        guard let frame = validARFrame(),
              let a = number(lat), let b = number(lon), abs(a) <= 90, abs(b) <= 180,
              let h = number(cameraHeight), h.isFinite, h >= 0, h <= 100,
              let local = localCameraBearing(frame) else {
            notice = "Game World: укажите видимый ориентир и высоту камеры, дождитесь AR"; refresh(); return
        }
        let t = frame.camera.transform.columns.3
        let now = SIMD3<Float>(t.x,t.y,t.z)
        let start: CLLocationCoordinate2D
        let p: SIMD3<Float>
        let source: String
        if let (survey,point) = surveyedCamera {
            guard hypot(now.x-point.x,now.z-point.z) <= 0.75, abs(now.y-point.y) <= 0.75 else {
                notice = "Game World: камера сместилась; заново отметьте свою позицию на карте"; refresh(); return
            }
            start = survey
            p = point
            source = "карта"
        } else {
            guard let f = fix, abs(f.timestamp.timeIntervalSinceNow) <= 3,
                  f.horizontalAccuracy > 0, f.horizontalAccuracy <= 15 else {
                notice = "Game World: нужен свежий GPS до 15 м или точная позиция камеры на карте"; refresh(); return
            }
            start = f.coordinate
            p = now
            source = String(format:"GPS ±%.1f м",f.horizontalAccuracy)
        }
        let origin = (start.latitude,start.longitude)
        let reference = gameBase(lat:a,lon:b,height:0,origin:origin)
        let range = hypot(reference.x,reference.z)
        guard range >= 10, range <= 5000 else {
            notice = "Game World: выберите видимый ориентир на расстоянии 10–5000 м"; refresh(); return
        }
        let expected = wrapDegrees(atan2(Double(reference.x),Double(-reference.z))*180/Double.pi)
        let yaw = signedDegrees(local-expected)
        frozenOrigin = origin
        geoYaw = Float(yaw * Double.pi/180)
        geoOffset = SIMD3<Float>(p.x,p.y-Float(h),p.z)
        gameWorldLocked = true
        gameWorldReference = source
        selectedNorthSource = "GAME"
        orientationStatus = "Game World: мир зафиксирован; только ARKit"
        notice = "Направление зафиксировано. Теперь ставьте GPS-якоря."
        logEvent("GAME lock source=\(source) origin=\(origin) local=\(local) expected=\(expected) yaw=\(yaw) groundY=\(geoOffset.y) range=\(range)")
        refresh()
    }
    func placeGameGeo() {
        guard gameWorldLocked, let origin = frozenOrigin, let frame = validARFrame(),
              let a = number(lat), let b = number(lon), abs(a) <= 90, abs(b) <= 180,
              let h = number(height), h.isFinite, abs(h) <= 1000 else {
            notice = "Game World: сначала синхронизируйте мир и введите координаты объекта"; refresh(); return
        }
        let base = gameBase(lat:a,lon:b,height:h,origin:origin)
        let world = rotateGeo(base)+geoOffset
        let t = frame.camera.transform.columns.3
        markerDistance = hypot(world.x-t.x,world.z-t.z)
        place(world)
        if let node = marker { geoNodes.append(node); bases[ObjectIdentifier(node)] = base; lastGeoTarget = node }
        logEvent("GAME anchor target=\(a),\(b) height=\(h) base=\(base) world=\(world)")
        notice = "Game World: объект закреплён в общей системе"
        refresh()
    }
    @objc func geo() {
        if gameWorldMode { placeGameGeo(); return }
        if localGravityMode && (selectedNorthSource == nil || surveyedCamera == nil) {
            notice = "Gravity: сначала ручная камера на карте и применение CM/WMM"; refresh(); return
        }
        guard let origin = frozenOrigin ?? geoOrigin(),
              let a = number(lat), let b = number(lon), abs(a) <= 90, abs(b) <= 180,
              let t = validARFrame()?.camera.transform else { notice = "Нет свежего GPS, нового AR-трекинга или координаты неверны"; logEvent("geo rejected"); refresh(); return }
        let east = (b-origin.1)*111320*cos(origin.0 * .pi/180)
        let north = (a-origin.0)*111132
        let targetWorld = rotateGeo(SIMD3<Float>(Float(east),0,Float(-north)))+geoOffset
        markerDistance = hypot(targetWorld.x-t.columns.3.x,targetWorld.z-t.columns.3.z)
        frozenOrigin = origin
        let base = SIMD3<Float>(Float(east),t.columns.3.y+Float((number(height) ?? 18)-(number(cameraHeight) ?? 1.5)),Float(-north))
        place(rotateGeo(base)+geoOffset)
        if let node = marker { geoNodes.append(node); bases[ObjectIdentifier(node)] = base; lastGeoTarget = node }
        logEvent("geo target=\(a),\(b) origin=\(origin.0),\(origin.1) source=\(surveyedCamera == nil ? "GPS" : "map") yaw=\(geoYaw) offset=\(geoOffset)")
        notice = "GPS: единая система зафиксирована"
        refresh()
    }
    @objc func openSurvey() {
        let map = SurveyController()
        map.initial = surveyedCamera?.0 ?? fix?.coordinate
        if let a = number(lat), let b = number(lon), abs(a) <= 90, abs(b) <= 180 {
            map.target = CLLocationCoordinate2D(latitude:a,longitude:b)
        }
        map.useOrigin.isOn = gameWorldMode && !gameWorldLocked
        map.cameraHeight = number(cameraHeight) ?? 1.5
        map.objectHeight = number(height) ?? 18
        map.onDone = { [weak self] start,end,range,useOrigin in
            guard let self = self else { return }
            self.walking = false
            self.walkSamples.removeAll()
            self.walkStatus = "Ходьба: выкл."
            self.logEvent("survey camera=\(start.latitude),\(start.longitude) target=\(end.latitude),\(end.longitude) manual=\(useOrigin)")
            self.surveyedTarget = end
            self.diagnostic = ""
            self.lat.text = String(end.latitude)
            self.lon.text = String(end.longitude)
            self.rangeField.text = String(format:"%.2f",range)
            if self.gameWorldMode {
                if self.gameWorldLocked {
                    self.notice = "Game World: мир уже зафиксирован; координаты нового объекта сохранены"
                } else if useOrigin, let frame = self.validARFrame() {
                    let t = frame.camera.transform.columns.3
                    self.surveyedCamera = (start,SIMD3<Float>(t.x,t.y,t.z))
                    self.notice = "Game World: позиция камеры задана. Наведите прицел на ориентир и совместите мир."
                } else if useOrigin {
                    self.notice = "Game World: нет нормального AR-трекинга; повторите выбор позиции"
                } else {
                    self.surveyedCamera = nil
                    self.notice = "Game World: ориентир сохранён; позиция будет взята из GPS"
                }
                self.refresh()
                return
            }
            if useOrigin, let frame = self.validARFrame() {
                let t = frame.camera.transform.columns.3
                let p = SIMD3<Float>(t.x,t.y,t.z)
                self.surveyedCamera = (start,p)
                let old = self.frozenOrigin
                let origin = (start.latitude+Double(p.z)/111132,start.longitude-Double(p.x)/(111320*cos(start.latitude * .pi/180)))
                self.frozenOrigin = origin
                if let old = old {
                    let delta = SIMD3<Float>(Float((old.1-origin.1)*111320*cos(origin.0 * .pi/180)),0,Float((origin.0-old.0)*111132))
                    for key in Array(self.bases.keys) { if let base = self.bases[key] { self.bases[key] = base+delta } }
                }
                self.geoOffset = p - self.rotateGeo(p)
                self.geoOffset.y = 0
                self.firstControl = nil
                self.applyGeo()
                self.notice = "Позиция камеры задана по карте"
            } else {
                if !useOrigin, self.surveyedCamera != nil {
                    self.clear()
                    self.surveyedCamera = nil
                    self.frozenOrigin = nil
                    self.geoYaw = 0
                    self.geoOffset = .zero
                }
                self.notice = useOrigin ? "Нет нормального AR-трекинга; сохранена дистанция" : "Точка и дистанция сохранены"
            }
            self.refresh()
        }
        present(map,animated:true)
    }
    func startMotionIfAvailable() {
        // Independent, optional startup sample only. Do not start legacy
        // CM/gyro/WMM/Fusion collection in commercial mode.
        if commercialMode {
            if !commercialStarted,!commercialMotion.isDeviceMotionActive,
               commercialMotion.isDeviceMotionAvailable,
               CMMotionManager.availableAttitudeReferenceFrames().contains(.xTrueNorthZVertical),
               location.authorizationStatus == .authorizedWhenInUse || location.authorizationStatus == .authorizedAlways {
                commercialMotion.deviceMotionUpdateInterval=1.0/30.0
                commercialMotion.showsDeviceMovementDisplay=false
                commercialMotion.startDeviceMotionUpdates(using:.xTrueNorthZVertical)
            }
            return
        }
        commercialMotion.stopDeviceMotionUpdates()
        guard !nonMagneticMode else { return }
        guard location.authorizationStatus == .authorizedWhenInUse || location.authorizationStatus == .authorizedAlways else { return }
        if motion.isMagnetometerAvailable && !motion.isMagnetometerActive {
            motion.magnetometerUpdateInterval = 0.02
            motion.startMagnetometerUpdates()
            logEvent("raw magnetometer start")
        }
        if motion.isGyroAvailable && !motion.isGyroActive {
            motion.gyroUpdateInterval = 0.01
            motion.startGyroUpdates(to: .main) { [weak self] data, error in
                guard let self = self else { return }
                if let data = data { self.collectGyro(data) }
                else if let error = error { self.logEvent("gyro error \(error.localizedDescription)") }
            }
            logEvent("raw gyro start")
        }
        guard !sensorRestarting, !motion.isDeviceMotionActive, motion.isDeviceMotionAvailable,
              CMMotionManager.availableAttitudeReferenceFrames().contains(.xTrueNorthZVertical) else { return }
        gravityMotionHistory.removeAll();gravityNorthLatest=nil;gravityLastMatchedTime=0
        gravityFusionSamples.removeAll();gravityHeadingGoal=nil
        motion.deviceMotionUpdateInterval = 1.0/30.0
        motionNeedsMovement = false
        lastMotionError = nil
        motion.startDeviceMotionUpdates(using:.xTrueNorthZVertical, to:.main) { [weak self] data,error in
            guard let self = self else { return }
            if let data = data {
                self.collectAuditMotion(data)
                self.collectRawGravity(data)
                self.appendGravityMotion(data,source:"callback")
            }
            if let error = error {
                self.gravityMotionHistory.removeAll();self.gravityNorthLatest=nil;self.gravityFusionSamples.removeAll();self.gravityHeadingGoal=nil
                self.cancelNorthAudit("CM error")
                let e = error as NSError
                let key = "\(e.domain):\(e.code)"
                self.motionNeedsMovement = true
                if self.lastMotionError != key {
                    self.lastMotionError = key
                    self.logEvent("CM error \(key) \(e.localizedDescription)")
                    self.notice = "CoreMotion: \(e.localizedDescription)"
                    self.refresh()
                }
            } else if data != nil, self.motionNeedsMovement {
                self.motionNeedsMovement = false
                self.lastMotionError = nil
                self.logEvent("CM valid sample after error")
                self.notice = "CoreMotion: данные восстановлены"
                self.refresh()
            }
        }
        logEvent("CM true north start movementDisplay=true")
    }
    // Initial orientation comes from CM; later rotations use raw gyro only.
    func collectGyro(_ data: CMGyroData) {
        let t = data.timestamp
        let w = SIMD3<Double>(data.rotationRate.x,data.rotationRate.y,data.rotationRate.z)
        if gravityFusionTest,t>(gravityGyroHistory.last?.time ?? 0) {
            trialGyro.ingest(w,at:t)
            gravityGyroHistory.append((t,simd_length(w),w))
            gravityGyroHistory.removeAll{t-$0.time>0.6}
        }
        if let q = gyroOrientation, let last = gyroLastTime {
            let dt = t-last
            guard dt > 0 else { return }
            if dt <= 0.2 {
                let average = (w+gyroLastRate)*0.5
                let speed = simd_length(average)
                if speed > 1e-8 {
                    gyroOrientation = simd_normalize(q * simd_quatd(angle:speed*dt,axis:average/speed))
                }
                gyroLastTime = t
                gyroLastRate = w
                return
            }
            logEvent("gyro gap dt=\(dt); relative reference invalidated")
            gyroOrientation = nil
            gyroBaseTime = nil
        }
        guard let m = motion.deviceMotion, abs(t-m.timestamp) < 0.1 else { gyroLastTime = nil; return }
        let r = m.attitude.rotationMatrix
        let deviceToReference = simd_double3x3(columns:(
            SIMD3<Double>(r.m11,r.m12,r.m13),
            SIMD3<Double>(r.m21,r.m22,r.m23),
            SIMD3<Double>(r.m31,r.m32,r.m33)))
        gyroOrientation = simd_quatd(deviceToReference)
        gyroLastTime = t
        gyroBaseTime = t
        gyroLastRate = w
        logEvent("gyro relative reference start timestamp=\(t)")
    }
    @objc func resetGyroReference() {
        gyroOrientation = nil
        gyroLastTime = nil
        gyroBaseTime = nil
        logEvent("gyro reference reset by user")
        notice = "Гироскоп: новый относительный отсчёт"
        refresh()
    }
    @objc func restartSensors() {
        guard !nonMagneticMode else { return }
        cancelNorthAudit("CM restart")
        cancelRawCalibration("CM restart")
        guard !sensorRestarting else { return }
        sensorRestarting = true
        logSnapshot()
        logEvent("sensor restart begin: CM device motion + CL heading; AR and raw streams unchanged")
        location.stopUpdatingHeading()
        heading = nil
        motion.stopDeviceMotionUpdates()
        notice = "Перезапуск CM и CL; AR не сброшен"
        refresh()
        DispatchQueue.main.asyncAfter(deadline:.now()+1) { [weak self] in
            guard let self = self else { return }
            self.sensorRestarting = false
            guard !self.nonMagneticMode else { return }
            self.startMotionIfAvailable()
            if CLLocationManager.headingAvailable() { self.location.startUpdatingHeading() }
            self.logEvent("sensor restart end")
            self.notice = "Датчики запущены; сделайте замер через 5 с"
            self.refresh()
        }
    }
    @objc func allowCalibration() {
        guard !gameWorldMode else { return }
        calibrationAllowed = true
        calibrationGeneration += 1
        let generation = calibrationGeneration
        logEvent("iOS calibration allowed for 45s; CL heading restart")
        location.stopUpdatingHeading()
        heading = nil
        if CLLocationManager.headingAvailable() { location.startUpdatingHeading() }
        notice = "Калибровка разрешена; iOS решает, показывать ли окно"
        refresh()
        DispatchQueue.main.asyncAfter(deadline:.now()+45) { [weak self] in
            guard let self = self, self.calibrationGeneration == generation else { return }
            self.calibrationAllowed = false
            self.logEvent("iOS calibration permission window ended")
        }
    }
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus == .denied || manager.authorizationStatus == .restricted {
            clearMapStart()
            fix = nil
            return
        }
        startMotionIfAvailable()
    }
    func horizontalBearing(north: Double, east: Double) -> Double? {
        guard hypot(north,east) >= 0.2 else { return nil }
        return wrapDegrees(atan2(east,north)*180/Double.pi)
    }
    func degreesText(_ x: Double?) -> String {
        x.map { String(format:"%.1f°",$0) } ?? "—"
    }
    func differenceText(_ a: Double?,_ b: Double?) -> String {
        guard let a = a, let b = b else { return "—" }
        return String(format:"%+.1f°",signedDegrees(a-b))
    }
    @objc func toggleRawCalibration() {
        if rawCollecting { finishRawCalibration(); return }
        guard !auditActive && !auditProcessing else { notice = "Дождитесь окончания аудита"; refresh(); return }
        guard rawFitHealthy, localGravityMode, validARFrame() != nil, motion.isMagnetometerActive,
              magneticModel() != nil else {
            notice = "RAW: нужны Gravity, нормальный AR, магнитометр и координаты для WMM"; refresh(); return
        }
        guard selectedNorthSource == nil else {
            notice = "RAW: сначала сбросьте трекинг, не применяйте другие поправки"; refresh(); return
        }
        rawGeneration += 1
        let generation=rawGeneration
        rawCollecting = true
        rawSamples.removeAll()
        rawArchive.removeAll()
        rawPoses.removeAll()
        rawMags.removeAll()
        rawGravities.removeAll()
        rawResult = nil
        rawNorthYaw = nil
        rawCandidateYaw = nil
        rawStarted = ProcessInfo.processInfo.systemUptime
        rawLastTimestamp = 0
        rawFitStatus = "RAW: медленно вращайте телефон по всем осям"
        rawButton?.setTitle("RAW: закончить сбор",for:.normal)
        logEvent("RAW calibration start generation=\(generation)")
        setSettingsVisible(false)
        refresh()
        DispatchQueue.main.asyncAfter(deadline:.now()+25) { [weak self] in
            guard let self=self,self.rawCollecting,self.rawGeneration==generation else { return }
            self.finishRawCalibration()
        }
    }
    func cancelRawCalibration(_ reason: String) {
        guard rawCollecting else { return }
        rawCollecting = false
        rawGeneration += 1
        rawButton?.setTitle("RAW: начать калибровку (25 с)",for:.normal)
        logEvent("RAW calibration cancelled \(reason) samples=\(rawSamples.count)")
    }
    func collectRawGravity(_ m: CMDeviceMotion) {
        guard rawCollecting, m.timestamp>(rawGravities.last?.t ?? 0),
              rawGravities.count<1800 else{return}
        let g=m.gravity
        let v=SIMD3<Double>(g.x,g.y,g.z)
        if simd_length(v)>0.8 { rawGravities.append(.init(t:m.timestamp,v:v)) }
    }
    func collectRawCalibration(_ frame: ARFrame) {
        guard rawCollecting,localGravityMode else{return}
        if case .normal=frame.camera.trackingState,
           frame.timestamp>(rawPoses.last?.t ?? 0),rawPoses.count<2200 {
            let t=frame.camera.transform
            let r=simd_double3x3(columns:(
                SIMD3<Double>(Double(t.columns.0.x),Double(t.columns.0.y),Double(t.columns.0.z)),
                SIMD3<Double>(Double(t.columns.1.x),Double(t.columns.1.y),Double(t.columns.1.z)),
                SIMD3<Double>(Double(t.columns.2.x),Double(t.columns.2.y),Double(t.columns.2.z))))
            rawPoses.append(.init(t:frame.timestamp,r:r))
        }
        if let m=motion.magnetometerData,m.timestamp>(rawMags.last?.t ?? 0),rawMags.count<1800 {
            let b=SIMD3<Double>(m.magneticField.x,m.magneticField.y,m.magneticField.z)
            if simd_length(b).isFinite,simd_length(b)<2000 {rawMags.append(.init(t:m.timestamp,v:b))}
        }
        let remaining=max(0,Int(ceil(25-(ProcessInfo.processInfo.systemUptime-rawStarted))))
        rawFitStatus="RAW: \(remaining) с | \(rawMags.count) замеров — плавно вращайте"
    }
    func finishRawCalibration() {
        guard rawCollecting else { return }
        rawCollecting=false
        rawButton?.setTitle("RAW: начать калибровку (25 с)",for:.normal)
        // Interpolate both camera rotation and gravity at the magnetometer timestamp.
        // Never extrapolate or bridge a tracking gap larger than 65 ms.
        rawSamples=rawMags.compactMap { m in
            guard let r=NorthAudit.pose(rawPoses,m.t),
                  let g=NorthAudit.mag(rawGravities,m.t),simd_length(g)>0.8 else{return nil}
            return RawNorthFit.Sample(t:m.t,raw:m.v,camera:r,gravity:simd_normalize(g))
        }
        rawArchive=rawSamples.map{"RAW_SAMPLE time=\($0.t) magTime=\($0.t) cmTime=\($0.t) synchronized=true raw=\($0.raw) gravity=\($0.gravity) camera=\($0.camera)"}
        rawArchive += rawPoses.map{"SYNC_AR t=\($0.t) r=\($0.r)"}
        rawArchive += rawMags.map{"SYNC_RAW t=\($0.t) b=\($0.v)"}
        rawArchive += rawGravities.map{"SYNC_GRAVITY t=\($0.t) g=\($0.v)"}
        logEvent("RAW sync AR=\(rawPoses.count) mag=\(rawMags.count) gravity=\(rawGravities.count) paired=\(rawSamples.count)")
        guard let model=magneticModel(),let fit=RawNorthFit.fit(rawSamples) else {
            rawFitStatus="RAW: недостаточное покрытие осей / трекинг; повторите"
            logEvent("RAW fit rejected coverage samples=\(rawSamples.count)")
            refresh(); return
        }
        rawResult=fit
        let f=fit.field
        let h=hypot(f.x,f.z), total=simd_length(f), inclination=atan2(-f.y,h)*180/Double.pi
        let magnetic=wrapDegrees(atan2(f.x,-f.z)*180/Double.pi)
        let yaw=signedDegrees(magnetic-model.declination)
        let accepted=fit.trainRMS<=3 && fit.holdoutRMS<=3 && h>=5 && total>=15 && total<=100
        // Model agreement is reported separately; a stable distorted field can still point the wrong way.
        rawCandidateYaw=yaw
        rawNorthYaw=accepted ? yaw : nil
        rawFitStatus=String(format:"RAW %@ | RMS %.2f/%.2f мкТл | F %.1f (WMM %.1f)",accepted ? "готов" : "отклонён",fit.trainRMS,fit.holdoutRMS,total,model.total/1000)
        logEvent("RAW fit accepted=\(accepted) samples=\(rawSamples.count) axis=\(fit.axis) gravityRMS=\(fit.gravityRMS) pivot=\(fit.pivot) bias=\(fit.bias) localField=\(f) trainRMS=\(fit.trainRMS) holdoutRMS=\(fit.holdoutRMS) H=\(h) F=\(total) I=\(inclination) WMM_H=\(model.horizontal/1000) WMM_F=\(model.total/1000) WMM_I=\(model.inclination) yaw=\(yaw)")
        notice=accepted ? "RAW: расчёт готов, проверяйте по карте" : "RAW: невязка выше допуска; аудит доступен, применение запрещено"
        refresh()
    }
    @objc func useRawNorth() { applyNorthCandidate(rawNorthYaw,source:"RAW+WMM") }
    @objc func startNorthAudit() {
        logEvent("AUDIT button tap active=\(auditActive) processing=\(auditProcessing) raw=\(rawCandidateYaw != nil) generation=\(arStartGeneration)")
        if auditActive || auditProcessing { return }
        func reject(_ reason:String) {
            auditStatus=reason
            logEvent("AUDIT start blocked \(reason)")
            refresh()
        }
        guard !rawCollecting else {reject("Аудит: дождитесь окончания RAW");return}
        guard auditHealthy else {reject("Аудит: ошибка самопроверки");return}
        guard localGravityMode else {reject("Аудит: выберите Gravity");return}
        guard rawCandidateYaw != nil,rawResult != nil else {reject("Аудит: RAW сброшен, нужна калибровка");return}
        guard let frame=validARFrame() else {reject("Аудит: дождитесь нормального AR");return}
        guard let model=magneticModel() ?? wmmField else {reject("Аудит: нет модели WMM");return}
        auditGeneration += 1
        auditNumber += 1
        let generation=auditGeneration
        auditActive=true
        auditDeclination=model.declination
        auditContext="number=\(auditNumber) arGeneration=\(arStartGeneration) rawGeneration=\(rawGeneration) camera=\(frame.camera.transform.columns.3)"
        auditStart=ProcessInfo.processInfo.systemUptime
        auditPoses.removeAll()
        auditMags.removeAll()
        auditMotions.removeAll()
        auditStatus="Аудит №\(auditNumber): 18 с — неподвижно"
        setSettingsVisible(false)
        logEvent("AUDIT capture start \(auditContext)")
        refresh()
        DispatchQueue.main.asyncAfter(deadline:.now()+18) { [weak self] in
            guard let self=self,self.auditActive,self.auditGeneration==generation else{return}
            self.finishNorthAudit()
        }
    }
    func cancelNorthAudit(_ reason:String) {
        guard auditActive else{return}
        auditActive=false
        auditGeneration += 1
        auditStatus="Аудит №\(auditNumber) прерван: \(reason)"
        logEvent("AUDIT cancelled \(auditContext) reason=\(reason)")
        auditArchive.append("AUDIT cancelled \(auditContext) reason=\(reason)")
        refresh()
    }
    func collectAuditPose(_ frame: ARFrame) {
        guard auditActive else{return}
        let elapsed=ProcessInfo.processInfo.systemUptime-auditStart
        let phase=elapsed<5 ? "держите неподвижно" : (elapsed<13 ? "плавно поворачивайте и наклоняйте" : "снова наведите и держите")
        auditStatus="Аудит №\(auditNumber): \(max(0,Int(ceil(18-elapsed)))) с — \(phase)"
        auditBanner.text=auditStatus
        if case .normal=frame.camera.trackingState,
           frame.timestamp>(auditPoses.last?.t ?? 0),auditPoses.count<1500 {
            let t=frame.camera.transform
            let r=simd_double3x3(columns:(
                SIMD3<Double>(Double(t.columns.0.x),Double(t.columns.0.y),Double(t.columns.0.z)),
                SIMD3<Double>(Double(t.columns.1.x),Double(t.columns.1.y),Double(t.columns.1.z)),
                SIMD3<Double>(Double(t.columns.2.x),Double(t.columns.2.y),Double(t.columns.2.z))))
            auditPoses.append(.init(t:frame.timestamp,r:r))
        }
        if let m=motion.magnetometerData,m.timestamp>(auditMags.last?.t ?? 0),auditMags.count<1500 {
            auditMags.append(.init(t:m.timestamp,v:SIMD3<Double>(m.magneticField.x,m.magneticField.y,m.magneticField.z)))
        }
    }
    func collectAuditMotion(_ m: CMDeviceMotion) {
        guard auditActive,m.timestamp>(auditMotions.last?.t ?? 0),auditMotions.count<1000 else{return}
        let r=m.attitude.rotationMatrix
        let matrix=simd_double3x3(columns:(SIMD3<Double>(r.m11,r.m21,r.m31),SIMD3<Double>(r.m12,r.m22,r.m32),SIMD3<Double>(r.m13,r.m23,r.m33)))
        let g=m.gravity,b=m.magneticField.field,w=m.rotationRate
        auditMotions.append(.init(t:m.timestamp,r:matrix,g:SIMD3<Double>(g.x,g.y,g.z),b:SIMD3<Double>(b.x,b.y,b.z),rate:SIMD3<Double>(w.x,w.y,w.z),accuracy:Int(m.magneticField.accuracy.rawValue)))
    }
    func finishNorthAudit() {
        guard auditActive else{return}
        auditActive=false
        guard let result=rawResult,let yaw=rawCandidateYaw else{
            auditStatus="Аудит: потеряна RAW-калибровка"
            logEvent("AUDIT finish blocked \(auditContext) RAW unavailable")
            refresh();return
        }
        auditProcessing=true
        let p=auditPoses,b=auditMags,m=auditMotions,generation=auditGeneration
        let accepted=rawNorthYaw != nil
        let context=auditContext,number=auditNumber,declination=auditDeclination
        auditStatus="Аудит №\(number): обработка измерений";refresh()
        DispatchQueue.global(qos:.userInitiated).async { [weak self] in
            let report=NorthAudit.run(poses:p,mags:b,motions:m,bias:result.bias,declination:declination,yaw:yaw)
            let archive=["--- AUDIT \(context) ---","AUDIT calibrationAccepted=\(accepted)"]+report+p.map{"AUDIT_AR t=\($0.t) r=\($0.r)"}+b.map{"AUDIT_RAW t=\($0.t) b=\($0.v)"}+m.map{"AUDIT_CM t=\($0.t) r=\($0.r) g=\($0.g) b=\($0.b) rate=\($0.rate) acc=\($0.accuracy)"}
            DispatchQueue.main.async {
                guard let self=self,self.auditGeneration==generation else{return}
                self.auditProcessing=false
                self.auditArchive.append(contentsOf:archive)
                let done=report.last?.hasPrefix("AUDIT_SUMMARY") == true
                self.auditStatus=done ? "Аудит №\(number) готов — можно повторить" : "Аудит №\(number) отклонён — повторите с наклонами"
                self.logEvent("AUDIT finished success=\(done) \(context) AR=\(p.count) RAW=\(b.count) CM=\(m.count)")
                self.refresh()
            }
        }
    }
    func magneticModel() -> WorldMagneticModel.Field? {
        guard wmmHealthy, let coordinate = surveyedCamera?.0 ?? fix?.coordinate else { return nil }
        let year = WorldMagneticModel.decimalYear(Date())
        let key = String(format:"%.2f/%.2f/%.3f",coordinate.latitude,coordinate.longitude,year)
        if key != wmmKey {
            wmmKey = key
            // Sea-level approximation for street-level diagnostic measurements.
            wmmField = WorldMagneticModel.field(latitude:coordinate.latitude,longitude:coordinate.longitude,year:year)
            if let f = wmmField { logEvent("WMM2025 year=\(year) D=\(f.declination) H_uT=\(f.horizontal/1000) F_uT=\(f.total/1000) I=\(f.inclination)") }
        }
        return wmmField
    }
    func localCameraBearing(_ frame: ARFrame) -> Double? {
        let t = frame.camera.transform.columns.2
        guard hypot(t.x,t.z) >= 0.5 else { return nil }
        return horizontalBearing(north:Double(t.z),east:Double(-t.x))
    }
    func northEstimates(_ frame: ARFrame) -> (Double?,Double?) {
        if gravityFusionTest {
            guard let n=freshGravityNorth(frame),let local=localCameraBearing(frame) else { return (nil,nil) }
            let angle=local-gravityFrameYaw*180/Double.pi
            return (wrapDegrees(angle-n.yaw*180/Double.pi),n.wmm.map{wrapDegrees(angle-$0*180/Double.pi)})
        }
        guard let m = motion.deviceMotion, abs(m.timestamp-frame.timestamp) <= 0.1 else { return (nil,nil) }
        let r = m.attitude.rotationMatrix
        let g = SIMD3<Double>(m.gravity.x,m.gravity.y,m.gravity.z)
        var cm: Double?, field: Double?
        if simd_length(g+SIMD3<Double>(r.m13,r.m23,r.m33)) < 0.12,
           hypot(r.m31,r.m32) >= 0.5 {
            cm = horizontalBearing(north:-r.m31,east:r.m32)
        }
        if simd_length(g)>0.5, m.magneticField.accuracy.rawValue >= 0,
           let model = magneticModel(), model.horizontal >= 5000 {
            let b0 = m.magneticField.field
            let b = SIMD3<Double>(b0.x,b0.y,b0.z)
            let up = -simd_normalize(g)
            let h = b-simd_dot(b,up)*up
            if simd_length(h)>5 {
                let n = simd_normalize(h)
                let e = simd_cross(n,up)
                let f = SIMD3<Double>(0,0,-1)
                let nn = simd_dot(f,n), ee = simd_dot(f,e)
                if hypot(nn,ee)>=0.5, let magnetic = horizontalBearing(north:nn,east:ee) {
                    field = wrapDegrees(magnetic+model.declination)
                }
            }
        }
        return (cm,field)
    }
    func collectNorthCandidates(_ frame: ARFrame) {
        guard localGravityMode, case .normal = frame.camera.trackingState,
              frame.timestamp-lastNorthSample >= 0.1 else { return }
        lastNorthSample = frame.timestamp
        northWindow = northWindow.filter { frame.timestamp-$0.time <= 2.5 }
        guard let local = localCameraBearing(frame) else { return }
        let e = northEstimates(frame)
        northWindow.append(NorthSample(time:frame.timestamp,
            cmYaw:e.0.map { signedDegrees(local-$0) },
            fieldYaw:e.1.map { signedDegrees(local-$0) }))
    }
    func stableNorthYaw(_ samples: [(TimeInterval,Double)]) -> Double? {
        guard samples.count>=8, let first=samples.first, let last=samples.last,
              last.0-first.0>=1.5, abs(ProcessInfo.processInfo.systemUptime-last.0)<=0.5 else { return nil }
        let angles = samples.map { $0.1*Double.pi/180 }
        let mean = signedDegrees(atan2(angles.reduce(0.0){$0+sin($1)},angles.reduce(0.0){$0+cos($1)})*180/Double.pi)
        let spread = samples.map { abs(signedDegrees($0.1-mean)) }.max() ?? 180
        return spread<=3 ? mean : nil
    }
    @objc func lockNorthCandidates() {
        guard localGravityMode, validARFrame() != nil else { notice = "Выберите Gravity и дождитесь нормального AR"; refresh(); return }
        let cm = stableNorthYaw(northWindow.compactMap { sample in sample.cmYaw.map { (sample.time,$0) } })
        let field = stableNorthYaw(northWindow.compactMap { sample in sample.fieldYaw.map { (sample.time,$0) } })
        // Re-locking must not silently change a transform already applied to objects.
        if selectedNorthSource != nil {
            notice = "Сначала сбросьте трекинг для нового независимого отсчёта"; refresh(); return
        }
        lockedCMYaw = cm
        lockedFieldYaw = field
        logEvent("north lock CM_yaw=\(degreesText(cm)) WMM_yaw=\(degreesText(field)) samples=\(northWindow.count) noMapBearing=true")
        orientationStatus = "Gravity: CM \(degreesText(cm)) / WMM \(degreesText(field))"
        notice = cm == nil || field == nil ? "Неполная фиксация: направьте камеру горизонтально и повторите" : "Два направления зафиксированы; карту не использовали"
        refresh()
    }
    @objc func useCMNorth() { applyNorthCandidate(lockedCMYaw,source:"CM") }
    @objc func useFieldNorth() { applyNorthCandidate(lockedFieldYaw,source:"WMM") }
    func applyNorthCandidate(_ yaw: Double?, source: String) {
        guard !rawCollecting, localGravityMode, let yaw = yaw, let (_,p) = surveyedCamera, validARFrame() != nil else {
            notice = "Gravity: нужны фиксация севера и ручная камера на карте"; refresh(); return
        }
        geoYaw = Float(yaw*Double.pi/180)
        geoOffset = p-rotateGeo(p)
        geoOffset.y = 0
        selectedNorthSource = source
        firstControl = nil
        applyGeo()
        logEvent("north apply source=\(source) yaw=\(yaw)")
        notice = "Gravity: применён \(source); AR не перезапускался"
        refresh()
    }
    func sensorReport(_ frame: ARFrame) -> (String,String) {
        let t = frame.camera.transform
        let ar = horizontalBearing(north:Double(t.columns.2.z),east:Double(-t.columns.2.x))
        let camera = SIMD3<Float>(t.columns.3.x,t.columns.3.y,t.columns.3.z)
        var expected: Double?
        if let (start,p) = surveyedCamera, let target = surveyedTarget,
           hypot(camera.x-p.x,camera.z-p.z) <= 2,
           let a = number(lat), let b = number(lon),
           abs(a-target.latitude) < 0.0000001, abs(b-target.longitude) < 0.0000001 {
            let e = (target.longitude-start.longitude)*111320*cos(start.latitude * .pi/180)
            let n = (target.latitude-start.latitude)*111132
            if hypot(e,n) >= 5 { expected = horizontalBearing(north:n,east:e) }
        }
        let freshHeading = heading.flatMap { h -> CLHeading? in
            abs(h.timestamp.timeIntervalSinceNow) <= 2 && h.headingAccuracy >= 0 ? h : nil
        }
        let clTrue = freshHeading.flatMap { $0.trueHeading >= 0 ? $0.trueHeading : nil }
        let clMag = freshHeading?.magneticHeading
        let declination = clTrue.flatMap { truth in clMag.map { signedDegrees(truth-$0) } }
        let clAccuracy = freshHeading.map { String(format:"%.1f°",$0.headingAccuracy) } ?? "—"
        var cmCamera: Double?, cmTop: Double?, magCamera: Double?, magTrue: Double?
        var fieldText = "CM: нет свежих данных"
        var raw = "CM unavailable"
        var rawMagText = "RAW mag unavailable"
        var rawMagTrue: Double?
        var rawMagTop: Double?
        var gyroCamera: Double?
        var gyroTop: Double?
        var gyroText = "gyro reference unavailable"
        if let q = gyroOrientation, let t = gyroLastTime, let base = gyroBaseTime,
           abs(t-frame.timestamp) < 0.2 {
            let f = q.act(SIMD3<Double>(0,0,-1))
            let top = q.act(SIMD3<Double>(0,1,0))
            gyroCamera = horizontalBearing(north:f.x,east:-f.y)
            gyroTop = horizontalBearing(north:top.x,east:-top.y)
            gyroText = "gyro timestamp=\(t) base=\(base) rate=\(gyroLastRate) camera=\(degreesText(gyroCamera)) top=\(degreesText(gyroTop))"
        }
        if let m = motion.deviceMotion, abs(m.timestamp-frame.timestamp) <= 0.5 {
            let r = m.attitude.rotationMatrix
            let g = SIMD3<Double>(m.gravity.x,m.gravity.y,m.gravity.z)
            // CoreMotion maps reference coordinates into device coordinates.
            // X=north, Y=west, Z=up. Camera faces along device -Z.
            let gravityError = simd_length(g+SIMD3<Double>(r.m13,r.m23,r.m33))
            let transposedError = simd_length(g+SIMD3<Double>(r.m31,r.m32,r.m33))
            if gravityError < 0.12 {
                cmCamera = horizontalBearing(north:-r.m31,east:r.m32)
                cmTop = horizontalBearing(north:r.m21,east:-r.m22)
            }
            let field = m.magneticField.field
            let b = SIMD3<Double>(field.x,field.y,field.z)
            let length = simd_length(b)
            if simd_length(g) > 0.5 {
                let up = -simd_normalize(g)
                let horizontal = b-simd_dot(b,up)*up
                if simd_length(horizontal) > 5 {
                    let north = simd_normalize(horizontal)
                    let east = simd_cross(north,up)
                    let forward = SIMD3<Double>(0,0,-1)
                    magCamera = horizontalBearing(north:simd_dot(forward,north),east:simd_dot(forward,east))
                    magTrue = magCamera.flatMap { mag in declination.map { wrapDegrees(mag+$0) } }
                }
            }
            if let sample = motion.magnetometerData, abs(sample.timestamp-m.timestamp) < 0.15 {
                let field = sample.magneticField
                let b0 = SIMD3<Double>(field.x,field.y,field.z)
                if simd_length(g) > 0.5 {
                    let up = -simd_normalize(g)
                    let h = b0-simd_dot(b0,up)*up
                    if simd_length(h) > 5 {
                        let north = simd_normalize(h)
                        let east = simd_cross(north,up)
                        let f = SIMD3<Double>(0,0,-1)
                        let top = SIMD3<Double>(0,1,0)
                        rawMagTrue = horizontalBearing(north:simd_dot(f,north),east:simd_dot(f,east)).flatMap { x in declination.map { wrapDegrees(x+$0) } }
                        rawMagTop = horizontalBearing(north:simd_dot(top,north),east:simd_dot(top,east)).flatMap { x in declination.map { wrapDegrees(x+$0) } }
                    }
                }
                rawMagText = "RAW mag timestamp=\(sample.timestamp) vector=\(b0) norm=\(simd_length(b0)) raw-minus-CM=\(b0-b) camera+D=\(degreesText(rawMagTrue)) top+D=\(degreesText(rawMagTop))"
            }
            fieldText = String(format:"Поле %.0f мкТл | CM acc %d",length,Int(m.magneticField.accuracy.rawValue))
            raw = "CM timestamp=\(m.timestamp) matrix=\(r) gravity=\(g) gravityError=\(gravityError) transposeError=\(transposedError) field=\(b) fieldAccuracy=\(m.magneticField.accuracy.rawValue)"
        }
        let line1 = localGravityMode ? "Карта \(degreesText(expected)) | Локальный AR \(degreesText(ar))" : "Карта \(degreesText(expected)) | AR \(degreesText(ar)) | Δ \(differenceText(ar,expected))"
        let line2 = "CM объектив \(degreesText(cmCamera)) | Δ к AR \(differenceText(cmCamera,ar))"
        let line3 = "CM верх \(degreesText(cmTop)) | CL истин. \(degreesText(clTrue))"
        let line4 = "CL магн. \(degreesText(clMag)) ±\(clAccuracy) | D \(degreesText(declination))"
        let line5 = "Поле → объектив \(degreesText(magCamera)) | +D \(degreesText(magTrue))"
        let extra = "RAW+D \(degreesText(rawMagTrue)) | Gyro \(degreesText(gyroCamera)) | Δ CM \(differenceText(cmCamera,gyroCamera))"
        let model = magneticModel()
        let wmmLive = magCamera.flatMap { m in model.map { wrapDegrees(m+$0.declination) } }
        let modelLine = "WMM D \(degreesText(model?.declination)) | поле+WMM \(degreesText(wmmLive)) | Δ к карте \(differenceText(wmmLive,expected))"
        var lines = [line1,line2,line3,line4,line5,fieldText,extra,modelLine]
        if localGravityMode {
            let local = localCameraBearing(frame)
            let cm = local.flatMap { l in lockedCMYaw.map { wrapDegrees(l-$0) } }
            let field = local.flatMap { l in lockedFieldYaw.map { wrapDegrees(l-$0) } }
            lines.append("CM фикс. \(degreesText(cm)) Δ \(differenceText(cm,expected)) | WMM фикс. \(degreesText(field)) Δ \(differenceText(field,expected))")
            let rawFixed=local.flatMap { l in rawNorthYaw.map { wrapDegrees(l-$0) } }
            lines.append("RAW фикс. \(degreesText(rawFixed)) Δ \(differenceText(rawFixed,expected))")
            lines.append("Источник: \(selectedNorthSource ?? "не применён") | yaw \(degreesText(Double(geoYaw)*180/Double.pi))")
        }
        let report = lines.joined(separator:"\n")
        return (report,"\(report.replacingOccurrences(of:"\n",with:"; ")) | \(raw) | \(rawMagText) | \(gyroText) | gyro top Δ CM=\(differenceText(cmTop,gyroTop)) AR timestamp=\(frame.timestamp) transform=\(t)")
    }
    @objc func compareSensors() {
        guard !nonMagneticMode else { return }
        startMotionIfAvailable()
        guard let frame = validARFrame() else {
            diagnostic = "Датчики: дождитесь нормального AR-трекинга"; refresh(); return
        }
        let report = sensorReport(frame)
        diagnostic = report.0
        setSettingsVisible(false)
        logEvent("sensor comparison "+report.1)
        refresh()
    }
    func wrapDegrees(_ x: Double) -> Double {
        return (x.truncatingRemainder(dividingBy:360)+360).truncatingRemainder(dividingBy:360)
    }
    func signedDegrees(_ x: Double) -> Double { wrapDegrees(x+180)-180 }
    @objc func measureAzimuth() { measureBearing(apply: false) }
    @objc func calibrateBearing() { measureBearing(apply: true) }
    func measureBearing(apply: Bool) {
        guard !gameWorldMode else { return }
        if localGravityMode {
            notice = "Gravity: используйте сравнение датчиков; ручной азимут выключен"; refresh(); return
        }
        guard let (start,p) = surveyedCamera, let target = surveyedTarget,
              let frame = validARFrame(),
              let a = number(lat), let b = number(lon),
              abs(a-target.latitude) < 0.0000001, abs(b-target.longitude) < 0.0000001 else {
            diagnostic = "Нужны обе точки карты, ручная позиция камеры и нормальный AR"
            refresh(); return
        }
        let t = frame.camera.transform
        let camera = SIMD3<Float>(t.columns.3.x,t.columns.3.y,t.columns.3.z)
        let movement = hypot(camera.x-p.x,camera.z-p.z)
        guard movement <= 2 else {
            diagnostic = String(format:"Камера сместилась %.1f м. Повторите выбор позиции.",Double(movement))
            refresh(); return
        }
        let east = (target.longitude-start.longitude)*111320*cos(start.latitude * .pi/180)
        let north = (target.latitude-start.latitude)*111132
        guard hypot(east,north) >= 5, hypot(t.columns.2.x,t.columns.2.z) > 0.2 else {
            diagnostic = "Недостаточная дистанция или камера направлена вертикально"; refresh(); return
        }
        let expected = wrapDegrees(atan2(east,north)*180/Double.pi)
        let actual = wrapDegrees(atan2(Double(-t.columns.2.x),Double(t.columns.2.z))*180/Double.pi)
        let error = signedDegrees(actual-expected)
        if apply {
            let newYaw = Float(error * Double.pi / 180)
            // Map origin was surveyed at p; preserve that geographic reference.
            geoYaw = newYaw
            geoOffset = p - rotateGeo(p)
            geoOffset.y = 0
            firstControl = nil
            applyGeo()
            notice = String(format:"Север откалиброван: %+.1f°",error)
        }
        let predicted = wrapDegrees(expected+Double(geoYaw)*180/Double.pi)
        let compass = heading.map { h in
            String(format:"CLHeading: %.1f° истин. / %.1f° магн. ±%.1f°",h.trueHeading,h.magneticHeading,h.headingAccuracy)
        } ?? "CLHeading: нет данных"
        diagnostic = String(format:"Карта %.1f° | AR %.1f° | Δ %+.1f°\nПосле yaw %.1f° | остаток %+.1f°\nДистанция %.1f м | ход %.1f м\n",expected,actual,error,predicted,signedDegrees(actual-predicted),hypot(east,north),Double(movement))+compass
        refresh()
    }
    func geoOrigin() -> (Double,Double)? {
        let recent = samples.filter { abs($0.0.timestamp.timeIntervalSinceNow) < 25 && $0.0.horizontalAccuracy > 0 && $0.0.horizontalAccuracy <= 50 }
        guard !recent.isEmpty else { return nil }
        let best = recent.map { $0.0.horizontalAccuracy }.min() ?? 50
        var a = 0.0, b = 0.0, total = 0.0
        for (f,p) in recent where f.horizontalAccuracy <= max(8,best*1.6) {
            let w = 1/pow(max(3,f.horizontalAccuracy),2)
            a += (f.coordinate.latitude+Double(p.z)/111132)*w
            b += (f.coordinate.longitude-Double(p.x)/(111320*cos(f.coordinate.latitude * .pi/180)))*w
            total += w
        }
        return total > 0 ? (a/total,b/total) : nil
    }
    func rotateGeo(_ p: SIMD3<Float>) -> SIMD3<Float> {
        let c = cos(geoYaw), s = sin(geoYaw)
        return SIMD3<Float>(c*p.x-s*p.z,p.y,s*p.x+c*p.z)
    }
    func applyGeo() {
        for n in geoNodes {
            if let p = bases[ObjectIdentifier(n)] { n.simdPosition = rotateGeo(p)+geoOffset }
        }
        refresh()
    }
    @objc func toggleCalibration() { guard !gameWorldMode else { return }; calibration.isHidden.toggle() }
    func changeYaw(_ degrees: Float) {
        guard !gameWorldMode else { return }
        guard let t = scene.session.currentFrame?.camera.transform else { return }
        let pivot = SIMD3<Float>(t.columns.3.x,t.columns.3.y,t.columns.3.z)
        let old = geoYaw
        geoYaw += degrees * Float.pi/180
        let d = geoYaw-old, v = geoOffset-pivot
        geoOffset = pivot + SIMD3<Float>(cos(d)*v.x-sin(d)*v.z,v.y,sin(d)*v.x+cos(d)*v.z)
        firstControl = nil
        applyGeo()
    }
    @objc func yawMinus() { changeYaw(-1) }
    @objc func yawPlus() { changeYaw(1) }
    @objc func resetGeo() {
        guard !gameWorldMode else { return }
        selectedNorthSource = nil
        geoYaw = 0
        geoOffset = SIMD3<Float>(repeating:0)
        firstControl = nil
        notice = "Коррекция сброшена"
        applyGeo()
    }
    func observation() -> (SIMD3<Float>,SIMD3<Float>)? {
        guard !gameWorldMode else { return nil }
        guard let node = lastGeoTarget, let base = bases[ObjectIdentifier(node)],
              let frame = scene.session.currentFrame, case .normal = frame.camera.trackingState else {
            notice = "Нужен GPS-якорь и нормальный трекинг"; refresh(); return nil
        }
        let t = frame.camera.transform
        let camera = SIMD3<Float>(t.columns.3.x,t.columns.3.y,t.columns.3.z)
        let forward = -SIMD3<Float>(t.columns.2.x,t.columns.2.y,t.columns.2.z)
        let range = Float(number(rangeField) ?? Double([10,30,50,100,200,300][max(0,distance.selectedSegmentIndex)]))
        guard range.isFinite, range >= 1, range <= 1000 else { notice = "Дистанция 1–1000 м"; refresh(); return nil }
        return (base,camera+forward*range)
    }
    @objc func alignGeo() {
        guard let (base,target) = observation() else { return }
        geoOffset = target-rotateGeo(base)
        firstControl = nil
        notice = "Общее смещение применено"
        applyGeo()
    }
    @objc func controlOne() {
        guard let obs = observation() else { return }
        firstControl = obs
        notice = "Точка 1 сохранена. Поставьте другой GPS-якорь."
        refresh()
    }
    @objc func controlTwo() {
        guard let (a,u) = firstControl, let (b,v) = observation() else { return }
        let d = b-a, e = v-u
        let dl = hypot(d.x,d.z), el = hypot(e.x,e.z)
        guard dl >= 20, el >= 20, abs(dl-el) <= max(5,dl*0.2) else {
            notice = "Точки слишком близки или неверны дистанции"; refresh(); return
        }
        geoYaw = atan2(e.z,e.x)-atan2(d.z,d.x)
        geoYaw = atan2(sin(geoYaw),cos(geoYaw))
        geoOffset = (u+v-rotateGeo(a)-rotateGeo(b))/2
        let residual = simd_length(rotateGeo(a)+geoOffset-u)
        notice = String(format:"2 точки: невязка %.1f м",residual)
        firstControl = nil
        applyGeo()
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
        guard !nonMagneticMode else { return }
        heading = newHeading
        if launchMap != nil {
            let time = newHeading.timestamp
            if time >= warmSince, time > (mapSensorTimes.last ?? .distantPast),
               abs(time.timeIntervalSinceNow)<=0.75, newHeading.trueHeading>=0, newHeading.headingAccuracy>=0,
               let m = motion.deviceMotion, abs(ProcessInfo.processInfo.systemUptime-m.timestamp)<=0.3,
               !motionNeedsMovement, !sensorRestarting {
                if let last = mapSensorTimes.last, time.timeIntervalSince(last)>1.5 { mapSensorTimes.removeAll() }
                mapSensorTimes.append(time)
                mapSensorTimes.removeAll { time.timeIntervalSince($0)>4 }
            } else {
                mapSensorTimes.removeAll()
            }
        }
        collectNorth(newHeading)
        refresh()
    }
    func nudge(_ delta: SIMD3<Float>) {
        guard let n = marker else { return }
        if gameWorldMode && bases[ObjectIdentifier(n)] != nil { notice = "Game World: GPS-якорь зафиксирован"; refresh(); return }
        if bases[ObjectIdentifier(n)] != nil { geoOffset += delta; firstControl = nil; applyGeo() }
        else { n.simdPosition += delta }
    }
    @objc func left() { nudge(SIMD3<Float>(-1,0,0)) }
    @objc func right() { nudge(SIMD3<Float>(1,0,0)) }
    @objc func up() { nudge(SIMD3<Float>(0,1,0)) }
    @objc func down() { nudge(SIMD3<Float>(0,-1,0)) }
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        if gravityFusionTest {
            for f in locations {
                logEvent("V9 fix stamp=\(f.timestamp.timeIntervalSince1970) acc=\(f.horizontalAccuracy) course=\(f.course) courseAccuracy=\(f.courseAccuracy) speed=\(f.speed) speedAccuracy=\(f.speedAccuracy)")
            }
        }
        // A bad or moving fix breaks the window. Never join two stops.
        let now = Date()
        for f in locations {
            guard f.timestamp >= warmSince, f.timestamp > (fix?.timestamp ?? .distantPast),
                  now.timeIntervalSince(f.timestamp) >= -0.5,
                  CLLocationCoordinate2DIsValid(f.coordinate) else { continue }
            fix = f
            if launchMap != nil {
                if !(f.horizontalAccuracy > 0 && f.horizontalAccuracy <= 20 && f.speed < 0.4) {
                    mapHistory.removeAll()
                } else {
                    if mapHistory.contains(where: { $0.distance(from: f) > 4 }) {
                        mapHistory.removeAll()
                    }
                    mapHistory.append(f)
                    mapHistory = Array(mapHistory.filter { now.timeIntervalSince($0.timestamp) < 16 }.suffix(16))
                }
            } else if f.speed >= 0.4 || f.horizontalAccuracy <= 0 || f.horizontalAccuracy > 20 {
                mapHistory.removeAll()
            }
            if let previous = warmLocations.last, f.timestamp.timeIntervalSince(previous.timestamp) > 2.5 {
                warmLocations.removeAll()
                preparedAt = nil
            }
            guard f.horizontalAccuracy > 0, f.horizontalAccuracy <= 10,
                  f.speed >= 0, f.speed < 0.4 else {
                warmLocations.removeAll()
                preparedAt = nil
                continue
            }
            if warmLocations.contains(where: { $0.distance(from: f) >= 3 }) {
                preparedAt = nil
            }
            warmLocations.append(f)
            warmLocations = Array(warmLocations.filter { now.timeIntervalSince($0.timestamp) < 10 }.suffix(12))
        }
        if let map = launchMap {
            if let f = fix { map.update(f, ready: stationaryGPSReady()) }
            return
        }
        if photoMode { requestNearbyPhotoSigns() }
        if let f = fix, let frame = validARFrame(),
           abs(f.timestamp.timeIntervalSinceNow) < 3, f.horizontalAccuracy > 0 {
            let t = frame.camera.transform.columns.3
            samples.append((f,SIMD3<Float>(t.x,t.y,t.z)))
            samples = Array(samples.suffix(30))
            if walking { collectWalk(f,SIMD3<Float>(t.x,t.y,t.z)) }
        }
        refresh()
    }
    func session(_ session: ARSession, cameraDidChangeTrackingState camera: ARCamera) {
        guard !arStartPending, !arInterrupted else { return }
        if let overlay = cloudTransition, overlay.active {
            if case .normal = camera.trackingState {
                // Wait for the matching processed frame before marking AR ready.
            } else {
                overlay.update(.init(gps: gravityPositionReady, heading: gravityFusionSeed != nil))
            }
        }
        tracking = String(describing: camera.trackingState)
        logEvent("AR tracking state \(tracking)")
        refresh()
    }
    func sessionWasInterrupted(_ session: ARSession) {
        if rurikMode { rurik.reset() }
        // v11.2: preserve commercial world coordinates through app switching.
        // Hide content while ARKit has no valid pose; do not seed another layout.
        if commercialMode,commercialStarted {
            commercialResumeAt=nil;commercialNormalSince=nil
            markers.forEach{$0.isHidden=true}
            commercialState="Восстановление AR"
            logEvent("COMMERCIAL suspend generation=\(arStartGeneration) nodes=\(markers.count)")
        }
        commercialMotion.stopDeviceMotionUpdates()
        removeCloudTransition()
        endGuide()
        cancelNorthAudit("AR interrupted")
        cancelRawCalibration("AR interrupted")
        rawNorthYaw=nil
        rawCandidateYaw=nil
        arInterrupted = true
        arChecked = false
        tracking = "Прервано"
        orientationStatus = "Ориентация: недействительна после прерывания"
        logEvent("AR interrupted")
        refresh()
    }
    func sessionShouldAttemptRelocalization(_ session: ARSession) -> Bool {
        // Only the commercial experience opts into Apple's built-in recovery.
        // Legacy experiments keep their original reset behavior.
        return commercialMode && commercialStarted
    }
    func sessionInterruptionEnded(_ session: ARSession) {
        arInterrupted = false
        if arStartPending || launchMap != nil { return }
        if commercialMode,commercialStarted {
            let start=ProcessInfo.processInfo.systemUptime
            let generation=arStartGeneration
            commercialResumeAt=start;commercialNormalSince=nil
            markers.forEach{$0.isHidden=true}
            commercialState="Восстановление прежней сцены"
            logEvent("COMMERCIAL resume attempt generation=\(generation) noReset=true")
            refresh()
            // Bound recovery: don't send the user into a scanning/calibration loop.
            DispatchQueue.main.asyncAfter(deadline:.now()+5) { [weak self] in
                guard let self=self,self.commercialMode,self.commercialStarted,
                      self.arStartGeneration==generation,self.commercialResumeAt==start,
                      !self.arInterrupted,UIApplication.shared.applicationState == .active else {return}
                self.logEvent("COMMERCIAL resume timeout; new local session")
                self.reset()
            }
            return
        }
        logEvent("AR interruption ended; discard previous coordinate frame")
        reset()
    }
    func session(_ session: ARSession, didFailWithError error: Error) {
        if rurikMode { rurik.reset() }
        commercialMotion.stopDeviceMotionUpdates()
        removeCloudTransition()
        endGuide()
        cancelNorthAudit("AR failure")
        cancelRawCalibration("AR failure")
        rawNorthYaw=nil
        rawCandidateYaw=nil
        arStartGeneration += 1
        arStartPending = false
        arInterrupted = true
        arRunAt = .infinity
        tracking = "Ошибка AR"
        orientationStatus = "Ориентация: недействительна"
        notice = error.localizedDescription
        logEvent("AR failure \(error)")
        refresh()
    }
    func logEvent(_ text: String) {
        logLines.append("\(Date().timeIntervalSince1970) \(text)")
        if logLines.count > 24000 { logLines.removeFirst(logLines.count-24000) }
    }
    func logSnapshot() {
        guard !arStartPending, !arInterrupted, let frame = scene.session.currentFrame, frame.timestamp >= arRunAt, frame.timestamp-lastLog >= 0.9 else { return }
        lastLog = frame.timestamp
        let t = frame.camera.transform
        let camera = t.columns.3
        let gps = fix.map { "\($0.coordinate.latitude),\($0.coordinate.longitude) acc=\($0.horizontalAccuracy) age=\(-$0.timestamp.timeIntervalSinceNow)" } ?? "none"
        let compass = heading.map { "\($0.trueHeading),\($0.magneticHeading) acc=\($0.headingAccuracy)" } ?? "none"
        let arHeading = wrapDegrees(atan2(Double(-t.columns.2.x),Double(t.columns.2.z))*180/Double.pi)
        let nodes = markers.enumerated().map { i,n in "\(i+1):\(n.simdPosition)" }.joined(separator:";")
        if commercialMode {
            logEvent("COMMERCIAL ENV \(commercialEnvironment.diagnostics)")
            logEvent("COMMERCIAL frame generation=\(arStartGeneration) zone=\(commercialZone?.id ?? "none") tracking=\(frame.camera.trackingState) gps=\(gps) camera=\(camera) nodes=\(nodes) fixed=true")
            return
        }
        if fusionTest {
            let raw = SIMD3<Double>(Double(camera.x),Double(camera.y),Double(camera.z))
            let corrected = gravityFusionTest ? gravityRawToContinuous(raw) : stableTest ? raw-stableShift : raw
            if gravityFusionTest {
                let seed = gravityFusionSeed.map{String($0*180/Double.pi)} ?? "none"
                updateLabMap(frame,record:true)
                if isoAnchor != nil && presentedViewController == nil { isoMeasure(frame,capture:false) }
                let elapsed = frame.timestamp-arRunAt
                let pins=housePins.values.compactMap { item -> String? in
                    let p=scene.projectPoint(item.node.worldPosition)
                    guard !item.node.isHidden,p.z>=0,p.z<=1,scene.bounds.contains(CGPoint(x:CGFloat(p.x),y:CGFloat(p.y))) else {return nil}
                    return "\(item.building.id)=\(p.x),\(p.y)"
                }
                logEvent("NUMBERS screen "+pins.joined(separator:";"))
                let visiblePoints = fieldPlaces.compactMap { place -> String? in
                    guard let node = fieldNodes[place._id] else { return nil }
                    let screen = scene.projectPoint(node.worldPosition)
                    return "\(place._id)=\(screen.x),\(screen.y),\(screen.z) hidden=\(node.isHidden)"
                }
                logEvent("PIVOT screen seconds=\(elapsed) size=\(scene.bounds.size) enabled=\(showLaunchTurn) points=\(visiblePoints)")
                logEvent("LAB frame position=\(labPositionNames[labPosition]) north=\(labNorthNames[labNorth]) displayYawDeg=\(String(describing:labDisplayYaw.map{$0*180/Double.pi})) displayOffset=\(String(describing:labDisplayOffset)) note=\(labDisplayNote) visibility=\(labVisibility(frame))")
                logEvent("GRAVITY startup positionReady=\(gravityPositionReady) provisional=\(gravityPositionProvisional) positionAcc=\(gravityPositionAccuracy) northSpreadDeg=\(gravitySeedAccuracy) northGPS=\(gravityYawGPSLocked) northRefined=\(gravityHeadingRefined) headingGoal=\(String(describing:gravityHeadingGoal))")
                let counts=northDiagCounts.keys.sorted().map{"\($0)=\(northDiagCounts[$0,default:0])"}.joined(separator:" ")
                let motionLast=gravityMotionHistory.last?.t
                let pollLast=motion.deviceMotion?.timestamp
                let snapshotAge=ProcessInfo.processInfo.systemUptime-frame.timestamp
                logEvent("NORTH_DIAG snapshotAge=\(snapshotAge) processedFrameAge=\(frame.timestamp-northDiagFrameTime) callbackAge=\(frame.timestamp-northDiagCallbackTime) CMbufferAge=\(motionLast.map{frame.timestamp-$0} ?? -1) CMpollAge=\(pollLast.map{frame.timestamp-$0} ?? -1) CMactive=\(motion.isDeviceMotionActive) ARbuffer=\(gravityPoseHistory.count) CMbuffer=\(gravityMotionHistory.count) lastMatchedAge=\(frame.timestamp-gravityLastMatchedTime) counts=[\(counts)] \(northDiagDetail)")
                northDiagCounts.removeAll(keepingCapacity:true)
                if let n=freshGravityNorth(frame) {
                    logEvent("MATRIX sample yawDeg=\(n.yaw*180/Double.pi) WMMYawDeg=\(String(describing:n.wmm.map{$0*180/Double.pi})) syncAge=\(frame.timestamp-n.time) gravityError=\(n.error) fieldAccuracy=\(n.accuracy) evidenceAge=\(frame.timestamp-gravityHeadingEvidenceAt)")
                }
                logEvent("GRAVITY frame seedDeg=\(seed) yawDeg=\(fusionYaw*180/Double.pi) frameYawDeg=\(gravityFrameYaw*180/Double.pi) rebases=\(gravityRebaseCount) ARheadingLocal=\(arHeading) globalCameraHeading=\(wrapDegrees(arHeading-(gravityFrameYaw+fusionYaw)*180/Double.pi)) fps=\(fps)")
            }
            let estimated = fusionOrigin == nil ? "none" : String(describing:fusionRotate(SIMD2<Double>(corrected.x,corrected.z)-fusionOffset,-fusionYaw))
            if stableTest {
                logEvent("STABLE frame raw=\(raw) continuous=\(corrected) shift=\(stableShift) turnDegS=\(stableTurnRate) paused=\(stablePaused) stationary=\(stableStationary) jumps=\(stableJumpCount) pauses=\(stablePauseCount) cutoff=\(stableMinFixTime)")
            }
            logEvent("FUSION frame tracking=\(frame.camera.trackingState) gps=\(gps) compass=\(compass) ARheading=\(arHeading) camera=\(camera) geoCamera=\(estimated) yawDeg=\(fusionYaw*180/Double.pi) yawGoalDeg=\(fusionYawGoal*180/Double.pi) offset=\(fusionOffset) offsetGoal=\(fusionOffsetGoal) innovation=\(fusionResidual) pairs=\(fusionPairs.count) fitScale=\(String(describing:fusionScaleDiagnostic)) fitRMS=\(String(describing:fusionFitRMS)) fitSpan=\(fusionFitSpan) state=\(fusionState) nodes=\(nodes)")
            return
        }
        if fieldTest {
            let images = frame.anchors.compactMap { $0 as? ARImageAnchor }.map { "\($0.referenceImage.name ?? "?"):tracked=\($0.isTracked)" }.joined(separator:";")
            logEvent("FIELD frame hybrid=\(hybridTest) tracking=\(frame.camera.trackingState) mapping=\(frame.worldMappingStatus) gps=\(gps) compass=\(compass) camera=\(camera) correction=\(fieldCorrection) evidence=\(fieldEvidence.count) images=\(images) nodes=\(nodes)")
            return
        }
        if gameWorldMode {
            let global = gameWorldLocked ? wrapDegrees(arHeading-Double(geoYaw)*180/Double.pi) : nil
            logEvent("GAME frame tracking=\(frame.camera.trackingState) camera=\(camera) local=\(arHeading) global=\(degreesText(global)) gps=\(gps) locked=\(gameWorldLocked) yaw=\(geoYaw) offset=\(geoOffset) origin=\(String(describing:frozenOrigin)) nodes=\(nodes)")
            return
        }
        if photoMode {
            let images = frame.anchors.compactMap { $0 as? ARImageAnchor }.map { "\($0.referenceImage.name ?? "?"):tracked=\($0.isTracked):scale=\($0.estimatedScaleFactor)" }.joined(separator:";")
            logEvent("PHOTO frame tracking=\(frame.camera.trackingState) camera=\(camera) locked=\(photoLocked) state=\(photoState) images=\(images) nodes=\(nodes)")
            return
        }
        let sensors = sensorReport(frame).1
        logEvent("frame ar=\(frame.camera.trackingState) camera=\(camera) heading=\(arHeading) gps=\(gps) compass=\(compass) yaw=\(geoYaw) offset=\(geoOffset) origin=\(String(describing:frozenOrigin)) nodes=\(nodes) \(walkStatus) | \(sensors)")
    }
    @objc func exportLog() {
        guard !auditActive && !auditProcessing else {
            notice="Дождитесь завершения аудита перед экспортом";refresh();return
        }
        logEvent("AUDIT export count=\(auditNumber) archiveLines=\(auditArchive.count)")
        logSnapshot()
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("PullUpAR-v11.21-commercial-\(Int(Date().timeIntervalSince1970)).txt")
        do {
            try (logLines+["--- RAW calibration samples ---"]+rawArchive+["--- North audit synchronized samples ---"]+auditArchive).joined(separator:"\n").write(to:url,atomically:true,encoding:.utf8)
            let share = UIActivityViewController(activityItems:[url],applicationActivities:nil)
            share.popoverPresentationController?.sourceView = view
            present(share,animated:true)
        } catch { notice = "Ошибка экспорта: \(error.localizedDescription)"; refresh() }
    }
    func updateLocator() {
        if rurikMode { locator.text = rurik.status; return }
        if commercialMode {
            locator.text=commercialState+(commercialPlaneDebugSwitch.isOn ? "\n"+commercialEnvironment.diagnostics : "")
            return
        }
        if gravityFusionTest {
            if let frame = validARFrame(),!fieldNodes.isEmpty {
                if !labMap.isHidden { updateLabMap(frame,record:false) }
                locator.text = labVisibility(frame)+"\n"+String(format:"%.1f с · ",frame.timestamp-arRunAt)+(labDisplayNote.isEmpty ? "Позиция: "+labPositionNames[labPosition]+" · Север: "+labNorthNames[labNorth] : labDisplayNote)
            } else { locator.text = "OFFLINE LAB · "+fusionState }
            return
        }
        if fusionTest { locator.text = "GPS + ARKit • \(fusionState)"; return }
        if fieldTest { locator.text = "\(fieldMessage) • \(fieldMapMessage)"; return }
        if photoMode {
            locator.text = photoLocked ? "Вывеска зафиксирована • " + photoName : photoState
            return
        }
        guard let frame = scene.session.currentFrame else { return }
        let t = frame.camera.transform
        let camera = SIMD3<Float>(t.columns.3.x,t.columns.3.y,t.columns.3.z)
        let heading = atan2(-t.columns.2.x,t.columns.2.z)
        var points: [AnchorRadar.Dot] = []
        for (i,node) in markers.enumerated() {
            let d = node.simdPosition-camera
            let angle = atan2(d.x,-d.z)-heading
            let range = hypot(d.x,d.z)
            points.append(.init(angle:CGFloat(angle),range:CGFloat(range),index:i+1,selected:node === marker))
        }
        radar.points = points
        screenCross.isHidden = true
        guard let node = marker else { locator.text = "Нет якорей | "+walkStatus; return }
        let d = node.simdPosition-camera
        let relative = signedDegrees(Double(atan2(d.x,-d.z)-heading)*180/Double.pi)
        let distance = hypot(d.x,d.z)
        let elevation = atan2(Double(d.y),Double(distance))*180/Double.pi
        let projected = scene.projectPoint(node.worldPosition)
        let point = scene.convert(CGPoint(x:CGFloat(projected.x),y:CGFloat(projected.y)),to:view)
        let local = simd_inverse(t) * SIMD4<Float>(node.simdPosition.x,node.simdPosition.y,node.simdPosition.z,1)
        let visible = local.z < 0 && projected.z >= 0 && projected.z <= 1 && scene.bounds.contains(CGPoint(x:CGFloat(projected.x),y:CGFloat(projected.y)))
        let direction = abs(relative) < 3 ? "↑" : relative > 0 ? "→" : "←"
        locator.text = String(format:"#%d %@ %@ %.1f° | %.1f м | выс. %+.1f°\n%@",markers.count,visible ? "в кадре" : "вне кадра",direction,abs(relative),Double(distance),elevation,walkStatus)
        if visible && crossIDs.contains(ObjectIdentifier(node)) {
            screenCross.center = point
            screenCross.isHidden = false
        }
    }
    @objc func toggleWalk() {
        guard !nonMagneticMode else { return }
        walking.toggle()
        walkSamples.removeAll()
        walkStatus = walking ? "Ходьба: идите 60–100 м" : "Ходьба: остановлена"
        logEvent(walkStatus)
        refresh()
    }
    func collectWalk(_ f: CLLocation,_ p: SIMD3<Float>) {
        guard f.horizontalAccuracy <= 18 else { walkStatus = "Ходьба: GPS хуже 18 м"; return }
        if let last = walkSamples.last, f.timestamp.timeIntervalSince(last.0.timestamp) < 0.8 { return }
        walkSamples.append((f,p))
        walkSamples = Array(walkSamples.filter { f.timestamp.timeIntervalSince($0.0.timestamp) <= 150 }.suffix(160))
        guard let start = walkSamples.first else { return }
        let baseline = hypot(p.x-start.1.x,p.z-start.1.z)
        let accuracy = walkSamples.map { $0.0.horizontalAccuracy }.sorted()
        let median = accuracy[accuracy.count/2]
        let needed = max(50,5*median)
        walkStatus = String(format:"Ходьба %.0f/%.0f м · %d зам.",Double(baseline),needed,walkSamples.count)
        guard walkSamples.count >= 12, Double(baseline) >= needed else { return }
        let origin = frozenOrigin ?? (start.0.coordinate.latitude,start.0.coordinate.longitude)
        let scale = 111320*cos(origin.0 * .pi/180)
        // Weighted rigid 2-D fit: GPS east/south -> ARKit x/z.
        let pairs = walkSamples.map { fix,ar -> (SIMD2<Double>,SIMD2<Double>,Double) in
            (SIMD2((fix.coordinate.longitude-origin.1)*scale,-(fix.coordinate.latitude-origin.0)*111132),SIMD2(Double(ar.x),Double(ar.z)),1/pow(max(3,fix.horizontalAccuracy),2))
        }
        func fit(_ rows: ArraySlice<(SIMD2<Double>,SIMD2<Double>,Double)>) -> (Double,SIMD2<Double>,SIMD2<Double>,Double,Double)? {
            let sum = rows.reduce(0.0) { $0+$1.2 }
            guard sum > 0 else { return nil }
            let g = rows.reduce(SIMD2<Double>.zero) { $0+$1.0*$1.2 }/sum
            let a = rows.reduce(SIMD2<Double>.zero) { $0+$1.1*$1.2 }/sum
            var dot = 0.0, cross = 0.0, gv = 0.0, av = 0.0
            for (x,y,w) in rows {
                let u = x-g, v = y-a
                dot += w*(u.x*v.x+u.y*v.y)
                cross += w*(u.x*v.y-u.y*v.x)
                gv += w*simd_length_squared(u)
                av += w*simd_length_squared(v)
            }
            guard gv > 0.001, av > 0.001 else { return nil }
            let angle = atan2(cross,dot)
            let c = cos(angle), s = sin(angle)
            var error = 0.0
            for (x,y,w) in rows {
                let u = x-g
                let v = SIMD2(c*u.x-s*u.y,s*u.x+c*u.y)+a-y
                error += w*simd_length_squared(v)
            }
            return (angle,g,a,sqrt(error/sum),sqrt(av/gv))
        }
        guard let full = fit(pairs[...]), let first = fit(pairs.prefix(pairs.count/2)), let second = fit(pairs.suffix(pairs.count-pairs.count/2)) else { return }
        let agreement = abs(signedDegrees((first.0-second.0)*180/Double.pi))
        let candidate = full.0*180/Double.pi
        let good = full.3 <= max(5,median*0.7) && (0.8...1.25).contains(full.4) && agreement <= 12
        logEvent("walk candidate=\(candidate) rms=\(full.3) scale=\(full.4) split=\(agreement) accepted=\(good)")
        guard good else {
            walkStatus = String(format:"Ходьба: нет доверия · %.1f м / %.0f°",full.3,agreement)
            return
        }
        frozenOrigin = origin
        geoYaw = Float(full.0)
        if let (_,ref) = surveyedCamera {
            geoOffset = ref-rotateGeo(ref)
            geoOffset.y = 0
        } else {
            let center = SIMD3<Float>(Float(full.1.x),0,Float(full.1.y))
            let ar = SIMD3<Float>(Float(full.2.x),0,Float(full.2.y))
            geoOffset = ar-rotateGeo(center)
        }
        firstControl = nil
        walking = false
        walkStatus = String(format:"Ходьба: готово %+.1f° · RMS %.1f м",candidate,full.3)
        logEvent(walkStatus)
        applyGeo()
    }
    func decodePhotoPack(_ data: Data) -> (PhotoPack, Set<ARReferenceImage>)? {
        guard data.count <= 5_000_000, let pack = try? JSONDecoder().decode(PhotoPack.self,from:data),
              pack.version == 1, !pack.venue.isEmpty, pack.venue.count <= 48,
              !pack.references.isEmpty, pack.references.count <= 12 else { return nil }
        var result = Set<ARReferenceImage>()
        var names = Set<String>()
        for item in pack.references where !item.name.hasPrefix("wide-") && !item.name.hasPrefix("scene-") {
            guard !item.name.isEmpty, names.insert(item.name).inserted,
                  item.physicalWidth.isFinite, (0.1...20).contains(item.physicalWidth),
                  item.offsetX.map({ $0.isFinite && abs($0) <= 30 }) ?? true,
                  item.offsetY.map({ $0.isFinite && abs($0) <= 30 }) ?? true,
                  let bytes = Data(base64Encoded:item.image), let image = UIImage(data:bytes)?.cgImage,
                  image.width >= 64, image.height >= 64, image.width <= 2048, image.height <= 2048 else { return nil }
            let ref = ARReferenceImage(image,orientation:.up,physicalWidth:CGFloat(item.physicalWidth))
            ref.name = item.name
            result.insert(ref)
        }
        guard !result.isEmpty else { return nil }
        return (pack,result)
    }
    func restorePhotoPack() {
        guard let data = UserDefaults.standard.data(forKey:photoPackKey), let (pack,refs) = decodePhotoPack(data) else { return }
        photoVenue = pack.venue
        photoReferences = refs
        applyPhotoOffsets(pack)
        photoPackSource = "локальный файл"
    }
    func applyPhotoOffsets(_ pack: PhotoPack) {
        photoOffsets.removeAll()
        for ref in pack.references {
            if let y = ref.offsetY {
                photoOffsets[ref.name] = SIMD2<Float>(Float(ref.offsetX ?? 0),Float(y))
            }
        }
    }
    @objc func reloadPhotoServer() {
        guard photoMode else { return }
        photoImportGeneration += 1
        photoServerGeneration += 1
        photoServerBusy = false
        photoManualOverride = false
        photoServerLastRequest = .distantPast
        if photoLocked { reset() }
        requestNearbyPhotoSigns(force:true)
    }
    func requestNearbyPhotoSigns(force: Bool = false) {
        guard photoMode, !photoManualOverride, !photoLocked, !photoServerBusy,
              force || Date().timeIntervalSince(photoServerLastRequest) >= 15 else { return }
        guard let f = fix, abs(f.timestamp.timeIntervalSinceNow) <= 15,
              f.horizontalAccuracy > 0, f.horizontalAccuracy <= 100 else {
            photoNetworkState = "ожидание GPS"; refresh(); return
        }
        var components = URLComponents(string:"https://pullup.website/api/photo-signs/nearby")!
        components.queryItems = [URLQueryItem(name:"lat",value:String(f.coordinate.latitude)),URLQueryItem(name:"lon",value:String(f.coordinate.longitude))]
        guard let url = components.url else { return }
        photoServerBusy = true
        photoServerLastRequest = Date()
        photoServerGeneration += 1
        let generation = photoServerGeneration
        photoNetworkState = "поиск опор на сервере"
        refresh()
        var req = URLRequest(url:url)
        req.timeoutInterval = 10
        req.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with:req) { [weak self] data,response,error in
            DispatchQueue.main.async {
                guard let self = self,self.photoMode,!self.photoManualOverride,generation == self.photoServerGeneration else { return }
                guard !self.photoLocked else { self.photoServerBusy = false; return }
                guard let data = data, error == nil, (response as? HTTPURLResponse)?.statusCode == 200,
                      let list = try? JSONDecoder().decode(NearbyPhotoSigns.self,from:data) else {
                    self.photoServerBusy = false
                    self.photoNetworkState = "сервер недоступен; можно импортировать файл"
                    self.refresh(); return
                }
                guard let place = list.places.first else {
                    self.photoServerBusy = false
                    self.photoNetworkState = "нет опубликованных опор в радиусе 200 м"
                    if self.photoServerID != nil || !self.photoReferences.isEmpty {
                        self.photoReferences.removeAll()
                        self.photoOffsets.removeAll()
                        self.photoServerID = nil
                        self.photoServerRevision = nil
                        self.photoPackSource = "нет"
                        self.photoVenue = "Поиск заведения"
                        self.reset()
                    }
                    self.refresh(); return
                }
                if self.photoServerID == place.id && self.photoServerRevision == place.revision && !self.photoReferences.isEmpty {
                    self.photoServerBusy = false
                    self.photoNetworkState = "опоры актуальны"
                    self.refresh(); return
                }
                if let stored = UserDefaults.standard.data(forKey:self.photoServerCacheKey),
                   let cache = try? JSONDecoder().decode(CachedPhotoSign.self,from:stored),
                   cache.id == place.id, cache.revision == place.revision,
                   let bytes = try? JSONEncoder().encode(cache.pack),
                   let (pack,refs) = self.decodePhotoPack(bytes) {
                    self.installServerPhotoPack(pack,refs:refs,place:place,generation:generation)
                    return
                }
                self.fetchPhotoServerPack(place,generation:generation)
            }
        }.resume()
    }
    func fetchPhotoServerPack(_ place: NearbyPhotoSigns.Place,generation:Int) {
        guard place.id.count == 24, place.id.allSatisfy({ $0.isHexDigit }),
              let url = URL(string:"https://pullup.website/api/photo-signs/"+place.id) else {
            photoServerBusy = false; photoNetworkState = "неверный ID места"; refresh(); return
        }
        photoNetworkState = "загрузка: "+place.venue
        refresh()
        var req = URLRequest(url:url)
        req.timeoutInterval = 15
        req.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with:req) { [weak self] data,response,error in
            DispatchQueue.main.async {
                guard let self = self,self.photoMode,!self.photoManualOverride,generation == self.photoServerGeneration else { return }
                guard !self.photoLocked else { self.photoServerBusy = false; return }
                guard let data = data,error == nil,(response as? HTTPURLResponse)?.statusCode == 200,
                      let (pack,refs) = self.decodePhotoPack(data) else {
                    self.photoServerBusy = false; self.photoNetworkState = "пакет с сервера не загружен"; self.refresh(); return
                }
                self.installServerPhotoPack(pack,refs:refs,place:place,generation:generation)
            }
        }.resume()
    }
    func installServerPhotoPack(_ pack:PhotoPack,refs:Set<ARReferenceImage>,place:NearbyPhotoSigns.Place,generation:Int) {
        let group = DispatchGroup()
        var valid = Set<ARReferenceImage>()
        photoNetworkState = "проверка ARKit: "+pack.venue
        refresh()
        for ref in refs {
            group.enter()
            ref.validate { error in
                DispatchQueue.main.async {
                    if error == nil { valid.insert(ref) }
                    else { self.logEvent("PHOTO server reference rejected "+(ref.name ?? "?")) }
                    group.leave()
                }
            }
        }
        group.notify(queue:.main) { [weak self] in
            guard let self = self,self.photoMode,!self.photoManualOverride,generation == self.photoServerGeneration else { return }
            self.photoServerBusy = false
            guard !self.photoLocked else { return }
            guard !valid.isEmpty else { self.photoNetworkState = "ARKit отклонил серверные опоры";self.refresh();return }
            let accepted = Set(valid.compactMap { $0.name })
            let filtered = PhotoPack(version:pack.version,venue:pack.venue,references:pack.references.filter { accepted.contains($0.name) })
            if let data = try? JSONEncoder().encode(CachedPhotoSign(id:place.id,revision:place.revision,pack:filtered)) {
                UserDefaults.standard.set(data,forKey:self.photoServerCacheKey)
            }
            self.photoReferences = valid
            self.photoVenue = pack.venue
            self.applyPhotoOffsets(filtered)
            self.photoServerID = place.id
            self.photoServerRevision = place.revision
            self.photoPackSource = "сервер"
            self.photoNetworkState = "загружено "+String(valid.count)+"/"+String(refs.count)
            self.logEvent("PHOTO server install id="+place.id+" revision="+place.revision+" refs="+String(valid.count))
            self.reset()
            self.setSettingsVisible(false)
        }
    }
    @objc func importPhotoPack() {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes:[.json],asCopy:true)
        picker.delegate = self
        picker.allowsMultipleSelection = false
        present(picker,animated:true)
    }
    func documentPickerWasCancelled(_ controller:UIDocumentPickerViewController) { millPickerOpen=false;monumentPickerOpen=false }
    func documentPicker(_ controller: UIDocumentPickerViewController,didPickDocumentsAt urls: [URL]) {
        if monumentPickerOpen {
            monumentPickerOpen=false
            guard rurikMode,!millMode,let url=urls.first else{return}
            let access=url.startAccessingSecurityScopedResource()
            defer {if access {url.stopAccessingSecurityScopedResource()}}
            guard let size=try? url.resourceValues(forKeys:[.fileSizeKey]).fileSize,size<=20_000_000,
                  let data=try? Data(contentsOf:url) else {logEvent("RURIK night import read error");return}
            monumentExperience.importDayPack(data) { [weak self] success in
                self?.logEvent("RURIK night import success=\(success)")
                self?.refresh()
            }
            refresh();return
        }
        if millPickerOpen {
            millPickerOpen=false
            guard millMode,let url=urls.first else{return}
            let access=url.startAccessingSecurityScopedResource()
            defer {if access {url.stopAccessingSecurityScopedResource()}}
            guard let size=try? url.resourceValues(forKeys:[.fileSizeKey]).fileSize,size<=20_000_000,
                  let data=try? Data(contentsOf:url) else {logEvent("MELNITSA import read error");return}
            millExperience.importDayPack(data) { [weak self] success in
                self?.logEvent("MELNITSA day import success=\(success)")
                self?.refresh()
            }
            refresh();return
        }
        if commercialMode,let url=urls.first {
            if commercialFormat == .matryoshka {commercialImportMatryoshkaAtlas(url)}
            else {commercialImportUSDZ(url)}
            return
        }
        guard photoMode, let url = urls.first else { return }
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf:url), let (pack,refs) = decodePhotoPack(data) else {
            photoState = "Некорректный пакет фотоопор"; refresh(); return
        }
        photoManualOverride = true
        photoServerGeneration += 1
        photoServerBusy = false
        photoImportGeneration += 1
        let generation = photoImportGeneration
        photoState = "Проверка фотоопор…"
        refresh()
        let group = DispatchGroup()
        var valid = Set<ARReferenceImage>()
        for ref in refs {
            group.enter()
            ref.validate { error in
                DispatchQueue.main.async {
                    if error == nil { valid.insert(ref) }
                    else { self.logEvent("PHOTO reference rejected \(ref.name ?? "?") \(String(describing:error))") }
                    group.leave()
                }
            }
        }
        group.notify(queue:.main) { [weak self] in
            guard let self = self, generation == self.photoImportGeneration, self.photoMode else { return }
            guard !valid.isEmpty else { self.photoState = "ARKit отклонил все фотоопоры"; self.refresh(); return }
            // Persist only references that pass ARKit's own validation.
            let accepted = Set(valid.compactMap { $0.name })
            let filtered = PhotoPack(version:pack.version,venue:pack.venue,references:pack.references.filter { accepted.contains($0.name) })
            if let stored = try? JSONEncoder().encode(filtered) { UserDefaults.standard.set(stored,forKey:self.photoPackKey) }
            self.photoReferences = valid
            self.photoVenue = pack.venue
            self.applyPhotoOffsets(filtered)
            self.photoPackSource = "локальный файл"
            self.photoServerID = nil
            self.photoServerRevision = nil
            self.photoNetworkState = "ручной импорт"
            self.logEvent("PHOTO import venue=\(pack.venue) accepted=\(valid.count)/\(refs.count)")
            self.reset()
            self.setSettingsVisible(false)
        }
    }
    func updatePhotoSign(_ frame: ARFrame) {
        // Never move the sign based on subsequent recognition or GPS.
        guard case .normal = frame.camera.trackingState else {
            photoObservation = nil
            if photoLocked { marker?.isHidden = true }
            return
        }
        if photoLocked {
            marker?.isHidden = false
            return
        }
        guard !photoReferences.isEmpty, frame.timestamp-photoLastObservation >= 0.1 else { return }
        photoLastObservation = frame.timestamp
        let c = frame.camera.transform.columns.3
        let camera = SIMD3<Float>(c.x,c.y,c.z)
        let candidates = frame.anchors.compactMap { $0 as? ARImageAnchor }.filter { anchor in
            let t = anchor.transform
            let center = SIMD3<Float>(t.columns.3.x,t.columns.3.y,t.columns.3.z)
            let range = simd_distance(camera,center)
            let scale = anchor.estimatedScaleFactor
            return anchor.isTracked && range.isFinite && (1...100).contains(range)
                && abs(t.columns.1.y) < 0.35 && scale.isFinite && (0.2...5).contains(scale)
        }
        guard let anchor = candidates.first(where: { $0.identifier == photoObservation?.id }) ?? candidates.min(by: {
            let a = $0.transform.columns.3, b = $1.transform.columns.3
            return simd_distance(camera,SIMD3<Float>(a.x,a.y,a.z)) < simd_distance(camera,SIMD3<Float>(b.x,b.y,b.z))
        }) else {
            photoObservation = nil
            photoState = "Поиск фасада…"
            return
        }
        let t = anchor.transform.columns.3
        let center = SIMD3<Float>(t.x,t.y,t.z)
        let range = simd_distance(camera,center)
        let tolerance = max(0.20,min(0.70,range*0.015))
        let name = anchor.referenceImage.name ?? "фасад"
        if let old = photoObservation, old.id == anchor.identifier,
           frame.timestamp-old.last <= 0.35, simd_distance(old.center,center) <= tolerance {
            let count = old.count+1
            let average = old.center+(center-old.center)/Float(count)
            photoObservation = PhotoObservation(id:old.id,start:old.start,last:frame.timestamp,center:average,count:count)
            if frame.timestamp-old.start >= 0.7 && count >= 6 {
                let physicalHeight = Float(anchor.referenceImage.physicalSize.height*anchor.estimatedScaleFactor)
                var displacement = SIMD3<Float>(0,physicalHeight/2+1.0,0)
                if let offset = photoOffsets[name] {
                    let x = anchor.transform.columns.0
                    let horizontal = SIMD3<Float>(x.x,0,x.z)
                    if simd_length(horizontal) > 0.1 {
                        displacement = simd_normalize(horizontal)*offset.x + SIMD3<Float>(0,offset.y,0)
                    }
                }
                let position = average+displacement
                let root = SCNNode()
                let sign = plate(photoVenue,icon:"🍗",color:UIColor(red:0.88,green:0.10,blue:0.13,alpha:1))
                sign.constraints = [SCNBillboardConstraint()]
                root.addChildNode(sign)
                root.simdPosition = position
                scene.scene.rootNode.addChildNode(root)
                markers.append(root)
                marker = root
                photoLocked = true
                photoName = name
                photoState = "ВЫВЕСКА ЗАФИКСИРОВАНА"
                logEvent("PHOTO lock name=\(name) range=\(range) scale=\(anchor.estimatedScaleFactor) samples=\(count) center=\(average) sign=\(position)")
                refresh()
                return
            }
        } else {
            photoObservation = PhotoObservation(id:anchor.identifier,start:frame.timestamp,last:frame.timestamp,center:center,count:1)
            logEvent("PHOTO candidate name=\(name) range=\(range) scale=\(anchor.estimatedScaleFactor)")
        }
        photoState = "Опора найдена: "+name+" · проверка стабильности"
    }

    @objc func reloadFieldTest() {
        guard fieldTest else { return }
        fieldGeneration += 1
        let generation = fieldGeneration
        fieldMessage = "Загрузка заведений"
        fieldSceneBusy = false
        // Fixed snapshot from the field-test logs. The Gravity Fusion
        // experiment must not depend on network availability or a prior
        // successful online session. 3 m is a display default, not surveyed height.
        if gravityFusionTest {
            fieldPlaces = Self.pilotPlaces
            fieldMessage = "Офлайн · 2 заведения"
            facadePoints.removeAll()
            for place in fieldPlaces {
                if let pair = UserDefaults.standard.array(forKey:"arFacade.v1."+place._id) as? [Double],pair.count == 2 {
                    let c = CLLocationCoordinate2D(latitude:pair[0],longitude:pair[1])
                    if CLLocationCoordinate2DIsValid(c) { facadePoints[place._id] = c }
                }
            }
            rebuildLabMenus()
            loadVenues(generation)
            logEvent("FIELD source=bundled-offline landmarks=optional")
            logEvent("FIELD places "+fieldPlaces.map { "\($0._id):\($0.title):\($0.lat),\($0.lon):height=\(String(describing:$0.height))" }.joined(separator:";"))
            refresh()
            return
        }
        let url = URL(string:"https://pullup.website/api/objects")!
        var request = URLRequest(url:url)
        request.timeoutInterval = 12
        request.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with:request) { [weak self] data,response,error in
            DispatchQueue.main.async {
                guard let self = self,self.fieldTest,self.fieldGeneration == generation else { return }
                guard let data = data,error == nil,(response as? HTTPURLResponse)?.statusCode == 200,
                      let places = try? JSONDecoder().decode([FieldPlace].self,from:data) else {
                    self.fieldMessage = "Ошибка загрузки объектов"; self.refresh(); return
                }
                // Exact object IDs recorded in the previous field-test logs.
                let ids = Set(["6b2a5fc73a133954defb76e2","6b2a5e0c3a133954defb76e1"])
                let targets = places.filter {
                    ids.contains($0._id) && $0.lat.isFinite && $0.lon.isFinite && abs($0.lat) <= 90 && abs($0.lon) <= 180
                }
                // When duplicate titles exist, take the nearest two distinct brands.
                let sorted = targets.sorted { a,b in
                    guard let fix = self.fix else { return a._id < b._id }
                    return fix.distance(from:CLLocation(latitude:a.lat,longitude:a.lon)) < fix.distance(from:CLLocation(latitude:b.lat,longitude:b.lon))
                }
                var seen = Set<String>()
                self.fieldPlaces = sorted.filter { p in
                    let key = p._id
                    return seen.insert(key).inserted
                }
                self.fieldMessage = "Заведений: \(self.fieldPlaces.count)"
                self.logEvent("FIELD places "+self.fieldPlaces.map { "\($0._id):\($0.title):\($0.lat),\($0.lon)" }.joined(separator:";"))
                if self.hybridTest { self.loadFieldImages(generation) }
                self.refresh()
            }
        }.resume()
    }
    func loadFieldImages(_ generation:Int) {
        let group = DispatchGroup()
        var images = Set<ARReferenceImage>()
        var refs: [String:FieldRef] = [:]
        var prints: [(String,VNFeaturePrintObservation)] = []
        for place in fieldPlaces {
            guard place._id.count == 24,place._id.allSatisfy({ $0.isHexDigit }),
                  let url = URL(string:"https://pullup.website/api/photo-signs/"+place._id) else { continue }
            group.enter()
            var request = URLRequest(url:url)
            request.timeoutInterval = 12
            URLSession.shared.dataTask(with:request) { [weak self] data,response,error in
                guard let self = self,let data = data,error == nil,(response as? HTTPURLResponse)?.statusCode == 200,
                      let pack = try? JSONDecoder().decode(PhotoPack.self,from:data),pack.version == 1 else { group.leave(); return }
                for item in pack.references.prefix(12) {
                    guard item.physicalWidth.isFinite,(0.1...20).contains(item.physicalWidth),
                          let bytes = Data(base64Encoded:item.image),let image = UIImage(data:bytes)?.cgImage,
                          image.width >= 64,image.height >= 64,image.width <= 2048,image.height <= 2048 else { continue }
                    let name = place._id+"|"+item.name
                    if item.name.hasPrefix("scene-") {
                        group.enter()
                        self.fieldVisionQueue.async {
                            let req = VNGenerateImageFeaturePrintRequest()
                            req.imageCropAndScaleOption = .centerCrop
                            try? VNImageRequestHandler(cgImage:image,options:[:]).perform([req])
                            let print = req.results?.first as? VNFeaturePrintObservation
                            DispatchQueue.main.async {
                                if let print = print { prints.append((name,print)) }
                                group.leave()
                            }
                        }
                        continue
                    }
                    let ref = ARReferenceImage(image,orientation:.up,physicalWidth:CGFloat(item.physicalWidth))
                    ref.name = name
                    group.enter()
                    ref.validate { error in
                        DispatchQueue.main.async {
                            if error == nil {
                                images.insert(ref)
                                let offset = item.offsetY.map { SIMD2<Float>(Float(item.offsetX ?? 0),Float($0)) }
                                refs[name] = FieldRef(place:place._id,offset:offset,wide:item.name.hasPrefix("wide-"))
                            } else { self.logEvent("FIELD rejected "+name) }
                            group.leave()
                        }
                    }
                }
                group.leave()
            }.resume()
        }
        group.notify(queue:.main) { [weak self] in
            guard let self = self,self.hybridTest,self.fieldGeneration == generation else { return }
            self.fieldImages = images; self.fieldRefs = refs; self.fieldScenePrints = prints
            self.fieldMessage = "Опор: \(images.count), сцен: \(prints.count)"
            self.logEvent("FIELD refs ready images=\(images.count) scenes=\(prints.count)")
            if !self.arStartPending,!self.arInterrupted,!self.fieldMapPending,
               let config = self.scene.session.configuration as? ARWorldTrackingConfiguration {
                config.initialWorldMap = nil
                config.detectionImages = images
                config.maximumNumberOfTrackedImages = min(3,images.count)
                config.automaticImageScaleEstimationEnabled = false
                self.scene.session.run(config,options:[])
            }
            self.refresh()
        }
    }
    // v11: isolated commercial experiment, all v10 algorithms remain intact.
    // Once a scene is seeded, neither GPS, motion, nor camera pose can change
    // these root positions. Billboard changes only the visual orientation.
    // New session = new random layout. The selected cell is a delivery rule,
    // not a claim that the virtual coordinates lie inside a surveyed polygon.
    private let commercialMotion=CMMotionManager()
    private var commercialCampaignZone=CommercialZone.kb
    private let commercialFormatControl=UISegmentedControl(items:CommercialFormat.allCases.map{$0.title})
    private var commercialFormat:CommercialFormat = .neon
    private var commercialVisualScale:Float=1
    private var commercialInitialFacing:Float=0
    private var commercialNear=false
    private let commercialPreviewControls=UIStackView()
    private let commercialPreviewScroll=UIScrollView()
    private let commercialSizeLabel=UILabel()
    private let commercialSizeSlider=UISlider()
    private let commercialDistanceSlider=UISlider()
    private let commercialDistanceLabel=UILabel()
    private let commercialHeightSlider=UISlider()
    private let commercialHeightLabel=UILabel()
    private var commercialHeightReference:Float?
    private let commercialSignHeightSlider=UISlider()
    private let commercialSignHeightLabel=UILabel()
    private let commercialRimGlowSwitch=UISwitch()
    private let commercialObjectGlowSwitch=UISwitch()
    private let cakeSoftLightSwitch=UISwitch()
    private let commercialNightGlowSwitch=UISwitch()
    private var commercialGlowTarget="object"
    private var commercialHasSign:Bool {commercialFormat == .matryoshka || commercialFormat == .cake}
    private var cakeTitleText=UserDefaults.standard.string(forKey:"cakeTitle") ?? "Клубничный торт"
    private var cakeOfferText=UserDefaults.standard.string(forKey:"cakeOffer") ?? "Десерт со скидкой −20%"
    private func glowColor(_ key:String)->UIColor {
        if let values=UserDefaults.standard.array(forKey:"pullupGlow-"+key) as? [Double],values.count==3 {
            return UIColor(red:CGFloat(values[0]),green:CGFloat(values[1]),blue:CGFloat(values[2]),alpha:1)
        }
        if key=="rim" {return UIColor(red:1,green:0.64,blue:0.12,alpha:1)}
        if key=="object" {return UIColor(red:1,green:0.55,blue:0.10,alpha:1)}
        return UIColor(red:1,green:0.72,blue:0.20,alpha:1)
    }
    @objc private func commercialChooseGlowColor() {
        let dialog=UIAlertController(title:"Цвета ореолов",message:"Независимо для каждого элемента",preferredStyle:.alert)
        for (key,label) in [("title","Заголовок"),("offer","Скидка / оффер"),("rim","Рамка"),("object","3D-объект")] {
            dialog.addAction(UIAlertAction(title:label,style:.default){[weak self] _ in
                guard let self=self else {return}
                self.commercialGlowTarget=key
                let picker=UIColorPickerViewController()
                picker.title=label;picker.supportsAlpha=false;picker.selectedColor=self.glowColor(key);picker.delegate=self
                self.present(picker,animated:true)
            })
        }
        dialog.addAction(UIAlertAction(title:"Сбросить цвета",style:.destructive){[weak self] _ in
            for key in ["title","offer","rim","object"] {UserDefaults.standard.removeObject(forKey:"pullupGlow-"+key)}
            self?.commercialEnvironmentChanged()
        })
        dialog.addAction(UIAlertAction(title:"Отмена",style:.cancel))
        present(dialog,animated:true)
    }
    func colorPickerViewController(_ viewController:UIColorPickerViewController,didSelect color:UIColor,continuously:Bool) {
        var r:CGFloat=0,g:CGFloat=0,b:CGFloat=0,alpha:CGFloat=0
        guard color.getRed(&r,green:&g,blue:&b,alpha:&alpha) else {return}
        UserDefaults.standard.set([Double(r),Double(g),Double(b)],forKey:"pullupGlow-"+commercialGlowTarget)
        commercialEnvironmentChanged()
    }
    private let commercialPulseControl=UISegmentedControl(items:["Без пульса","Вместе","Волна →"])
    private let commercialMagicSwitch=UISwitch()
    private let commercialIdleSwitch=UISwitch()
    private let commercialRevealSwitch=UISwitch()
    private let commercialLightingControl=UISegmentedControl(items:["День","Ночь"])
    private let commercialSpinSwitch=UISwitch()
    private let commercialSpillSwitch=UISwitch()
    private let commercialShadowSwitch=UISwitch()
    private let commercialMatryoshkaShadowSwitch=UISwitch()
    private let commercialTitleGlowSwitch=UISwitch()
    private let commercialOfferGlowSwitch=UISwitch()
    private var commercialTitleText=UserDefaults.standard.string(forKey:"matryoshkaTitle") ?? "Сувениры"
    private var commercialOfferText=UserDefaults.standard.string(forKey:"matryoshkaOffer") ?? "Подарки со скидкой −20%"
    private let commercialPlaneDebugSwitch=UISwitch()
    private let commercialEnvironmentControls=UIStackView()
    private let commercialEnvironment=CommercialEnvironment()
    private var commercialDistanceOrigin:SIMD3<Float>?
    private var commercialDistanceDirection:SIMD3<Float>?
    private var commercialZone:CommercialZone?
    private var commercialStarted=false
    private var commercialResumeAt:TimeInterval?
    private var commercialNormalSince:TimeInterval?
    private var commercialState="Ожидание GPS и камеры"
    private struct CommercialAd {
        let title,icon,offer:String
        let color:UIColor
        let style:Int
    }
    private var commercialNodes:[String:CommercialAd]=[:]
    private func updateCommercial(_ frame:ARFrame) {
        if commercialStarted {
            guard let start=commercialResumeAt else {return}
            guard frame.timestamp>=start else {return}
            if case .normal=frame.camera.trackingState {
                if commercialNormalSince==nil {commercialNormalSince=frame.timestamp}
                if frame.timestamp-(commercialNormalSince ?? frame.timestamp)>=0.4 {
                    commercialResumeAt=nil;commercialNormalSince=nil
                    markers.forEach{$0.isHidden=false}
                    commercialState="Прежняя сцена восстановлена"
                    logEvent("COMMERCIAL resume success generation=\(arStartGeneration) elapsed=\(frame.timestamp-start) nodes=\(markers.map{$0.simdPosition}) noGeoCorrection=true")
                    refresh()
                    return
                }
            } else {
                commercialNormalSince=nil
            }
            // Frame-side fallback also covers an inactive app at timer deadline.
            if frame.timestamp-start>=5,UIApplication.shared.applicationState == .active {
                commercialResumeAt=nil
                let generation=arStartGeneration
                logEvent("COMMERCIAL resume timeout; new local session")
                DispatchQueue.main.async { [weak self] in
                    guard let self=self,self.commercialMode,self.arStartGeneration==generation,!self.arInterrupted else {return}
                    self.reset()
                }
            }
            return
        }
        guard case .normal=frame.camera.trackingState else {
            commercialState="Запускаем AR";return
        }
        guard let f=fix,(-0.5...8).contains(-f.timestamp.timeIntervalSinceNow),
              f.horizontalAccuracy>0,f.horizontalAccuracy<=50,
              CLLocationCoordinate2DIsValid(f.coordinate) else {
            commercialState="Ожидаем GPS для выбора зоны";return
        }
        let zone=commercialCampaignZone
        let distance=zone.distanceToCenter(f.coordinate)
        // Pilot: one named campaign cell, with 100 m viewing catchment.
        // No real offer, alcohol products or paid placement in this private test.
        guard CommercialZone(f.coordinate)==zone || distance<=CommercialZone.kbReach else {
            commercialState="Вне выбранной зоны · \(Int(distance.rounded())) м до центра"
            return
        }
        let transform=frame.camera.transform
        let flat=SIMD3<Float>(-transform.columns.2.x,0,-transform.columns.2.z)
        guard simd_length(flat)>0.35 else {commercialState="Поднимите камеру";return}
        let forward=simd_normalize(flat)
        let camera=SIMD3<Float>(transform.columns.3.x,transform.columns.3.y,transform.columns.3.z)
        // v11.1 Codex handoff: center of the *campaign cell*, not store coordinates.
        // Sample an approximate geographic direction once. Keep the target well
        // inside the cell (centre +/- 4m) to tolerate the imperfect initial north.
        // If no fresh usable sample is already available, spawn locally without
        // waiting. Never reposition on a later fix or heading sample.
        let e=(zone.center.longitude-f.coordinate.longitude)*CommercialZone.metresLon+Double.random(in:-4...4)
        let n=(zone.center.latitude-f.coordinate.latitude)*111132+Double.random(in:-4...4)
        var displacement=forward*15
        var source="local-fallback"
        var seedYaw:Double?
        if let m=commercialMotion.deviceMotion,abs(m.timestamp-frame.timestamp)<=0.15,
           m.magneticField.accuracy.rawValue>=1,simd_length(SIMD3<Double>(m.rotationRate.x,m.rotationRate.y,m.rotationRate.z))<1 {
            let r=m.attitude.rotationMatrix
            let g=SIMD3<Double>(m.gravity.x,m.gravity.y,m.gravity.z)
            if simd_length(g+SIMD3<Double>(r.m13,r.m23,r.m33))<0.12,
               hypot(r.m31,r.m32)>=0.5,
               let global=horizontalBearing(north:-r.m31,east:r.m32),
               let local=localCameraBearing(frame) {
                let yaw=(local-global)*Double.pi/180
                let localX=cos(yaw)*e+sin(yaw)*n
                let localZ=sin(yaw)*e-cos(yaw)*n
                if hypot(localX,localZ)>=3 {
                    displacement=SIMD3<Float>(Float(localX),0,Float(localZ))
                    source="one-shot-north"
                    seedYaw=yaw*180/Double.pi
                }
            }
        }
        commercialMotion.stopDeviceMotionUpdates()
        commercialZone=zone
        commercialStarted=true
        let node=SCNNode()
        let id="commercial-demo"
        node.name=id
        setCommercialHeightReference(camera.y,offset:3)
        node.simdPosition=camera+displacement+SIMD3<Float>(0,commercialHeightSlider.value,0)
        // Scale once from initial range, not on camera motion. All formats
        // share this exact root; only visual children change when selecting.
        commercialVisualScale=max(1.2,min(12,simd_length(displacement)*0.15))
        commercialInitialFacing=atan2(-displacement.x,-displacement.z)
        let range=simd_length(displacement)
        commercialDistanceSlider.value=max(1,min(60,range))
        commercialDistanceLabel.text=String(format:"Дистанция: %.1f м",range)
        commercialSizeSlider.value=commercialVisualScale
        commercialSizeLabel.text=String(format:"Размер: %.1f м",commercialVisualScale)
        scene.scene.rootNode.addChildNode(node)
        markers.append(node)
        if applyCommercialVisual(to:node) {
            commercialState="Демо · \(commercialFormat.title) · позиция закреплена"
        }
        logEvent("COMMERCIAL spawn zone=\(zone.id) userCell=\(CommercialZone(f.coordinate).id) id=\(id) source=\(source) yawDeg=\(String(describing:seedYaw)) center=\(zone.center.latitude),\(zone.center.longitude) centerDistance=\(distance) position=\(node.simdPosition) scale=\(commercialVisualScale)")
        logEvent("COMMERCIAL lock generation=\(arStartGeneration) zone=\(zone.id) fixAcc=\(f.horizontalAccuracy) inventory=private-demo noGeoCorrection=true")
        refresh()
    }

    // v11.3: format previews are fictional, not an actual advertiser's campaign.
    // Replace only child geometry. Preserve root position, session, eligibility,
    // interruption state and initial scale. Do not trigger reset() on selection.
    @discardableResult private func applyCommercialVisual(to root:SCNNode)->Bool {
        root.childNodes.forEach{$0.removeFromParentNode()}
        if let id=root.name {commercialNodes.removeValue(forKey:id)}
        guard let visual=CommercialVisuals.make(commercialFormat) else {
            commercialState = commercialFormat == .matryoshka ? "Матрёшка: не удалось загрузить текстуру" : "USDZ не загружен · нажмите Импорт USDZ"
            logEvent("COMMERCIAL asset missing format=\(commercialFormat.title)")
            return false
        }
        visual.simdScale=SIMD3<Float>(repeating:commercialVisualScale)
        if commercialFormat == .spatial || commercialHasSign {visual.eulerAngles.y=commercialInitialFacing}
        root.addChildNode(visual)
        commercialEnvironment.markVisual(visual)
        if commercialFormat == .cake {
            CommercialVisuals.setCakeSoftLight(visual,enabled:cakeSoftLightSwitch.isOn)
        }
        updateCommercialObjectGlow(visual)
        if commercialFormat == .matryoshka {
            configureMatryoshka(visual,rebuild:true)
            MatryoshkaVisual.updateIdle(visual,enabled:commercialIdleSwitch.isOn,interactive:commercialRevealSwitch.isOn,signOffset:commercialSignHeightSlider.value)
        } else if commercialFormat == .cake {
            configureMatryoshka(visual,rebuild:true)
            MatryoshkaVisual.updateCakeIdle(visual,enabled:commercialIdleSwitch.isOn,interactive:commercialRevealSwitch.isOn,offset:commercialSignHeightSlider.value)
        }
        updateCommercialSpin(visual)
        let ad:CommercialAd
        switch commercialFormat {
        case .neon:
            ad=CommercialAd(title:"CAFE · неон",icon:"",offer:"Демонстрация анимированных неоновых трубок.",color:.systemPink,style:0)
        case .billboard:
            ad=CommercialAd(title:"Товар · 2,5D",icon:"",offer:"Объёмная модель, всегда обращённая лицевой стороной.",color:.systemPink,style:1)
        case .spatial:
            ad=CommercialAd(title:"Товар · 3D",icon:"",offer:"Текстурированная модель. Можно обойти со всех сторон.",color:.systemRed,style:2)
        case .matryoshka:
            ad=CommercialAd(title:commercialTitleText,icon:"",offer:commercialOfferText,color:.systemRed,style:2)
        case .cake:
            ad=CommercialAd(title:cakeTitleText,icon:"",offer:cakeOfferText,color:.systemPink,style:2)
        }
        if let id=root.name {commercialNodes[id]=ad}
        logEvent("COMMERCIAL visual format=\(commercialFormat.title) asset=\(commercialFormat == .neon ? "native" : (commercialFormat == .matryoshka ? (MatryoshkaVisual.usingMatteAtlas ? "native-matryoshka-matte-uv" : "native-matryoshka-legacy-uv") : CommercialVisuals.modelSource)) fixedPosition=\(root.simdPosition) size=\(commercialVisualScale) generation=\(arStartGeneration)")
        return true
    }

    @objc private func commercialFormatChanged() {
        guard commercialMode,let format=CommercialFormat(rawValue:commercialFormatControl.selectedSegmentIndex) else {return}
        commercialFormat=format
        cakeSoftLightSwitch.superview?.isHidden = format != .cake
        if let root=markers.first(where:{$0.name=="commercial-demo"}) {
            if applyCommercialVisual(to:root),commercialResumeAt==nil && !arInterrupted {
                commercialState="\(commercialNear ? "Ближний тест" : "Демо") · \(format.title) · закреплено"
            }
        }
        refresh()
    }

    // Explicit, local-only art lab. Does not require GPS or geographic north.
    // The user intentionally places the root once; subsequent movement only
    // changes viewpoint. Legacy geographic campaign selection is unaffected.
    @objc private func commercialPlaceNear() {
        guard commercialMode,commercialResumeAt==nil,let frame=validARFrame() else {
            commercialState="Дождитесь нормального трекинга AR";refresh();return
        }
        let t=frame.camera.transform
        let flat=SIMD3<Float>(-t.columns.2.x,0,-t.columns.2.z)
        guard simd_length(flat)>0.35 else {commercialState="Поднимите камеру";refresh();return}
        let forward=simd_normalize(flat)
        let camera=SIMD3<Float>(t.columns.3.x,t.columns.3.y,t.columns.3.z)
        let node:SCNNode
        if let old=markers.first(where:{$0.name=="commercial-demo"}) {node=old}
        else {
            node=SCNNode();node.name="commercial-demo"
            scene.scene.rootNode.addChildNode(node);markers.append(node)
        }
        setCommercialHeightReference(camera.y,offset:commercialHasSign ? 0.45 : -0.25)
        node.simdPosition=camera+forward*2+SIMD3<Float>(0,commercialHeightSlider.value,0)
        node.isHidden=false
        commercialMotion.stopDeviceMotionUpdates()
        commercialStarted=true;commercialNear=true
        commercialInitialFacing=atan2(-forward.x,-forward.z)
        commercialVisualScale=1.15
        commercialDistanceSlider.value=2;commercialDistanceLabel.text="Дистанция: 2 м"
        commercialSizeSlider.value=commercialVisualScale
        commercialSizeLabel.text=String(format:"Размер: %.1f м",commercialVisualScale)
        if applyCommercialVisual(to:node) {commercialState="Ближний тест · обойдите объект"}
        logEvent("COMMERCIAL art lab placed range=2 noGPS=true position=\(node.simdPosition)")
        refresh()
    }

    // World Y is sampled only on explicit placement. Walking, tilting or
    // raising the phone never automatically moves an established AR anchor.
    private func setCommercialHeightReference(_ y:Float,offset:Float) {
        commercialHeightReference=y
        commercialHeightSlider.value=offset
        commercialHeightLabel.text=String(format:"Высота: %+.2f м",offset)
    }
    @objc private func commercialHeightChanged() {
        let offset=commercialHeightSlider.value
        commercialHeightLabel.text=String(format:"Высота: %+.2f м",offset)
        guard commercialMode,commercialResumeAt==nil,let reference=commercialHeightReference,
              let root=markers.first(where:{$0.name=="commercial-demo"}) else {return}
        var position=root.simdPosition;position.y=reference+offset;root.simdPosition=position
    }
    @objc private func commercialSignHeightChanged() {
        commercialSignHeightLabel.text=String(format:"Вывеска: %+.0f%%",commercialSignHeightSlider.value*100)
        guard commercialHasSign,let visual=markers.first(where:{$0.name=="commercial-demo"})?.childNodes.first else {return}
        configureMatryoshka(visual,rebuild:false)
    }
    @objc private func commercialAnimationChanged() {
        guard commercialHasSign,let visual=markers.first(where:{$0.name=="commercial-demo"})?.childNodes.first else {return}
        if commercialFormat == .cake {
            MatryoshkaVisual.updateCakeIdle(visual,enabled:commercialIdleSwitch.isOn,interactive:commercialRevealSwitch.isOn,offset:commercialSignHeightSlider.value)
        } else {
            MatryoshkaVisual.updateIdle(visual,enabled:commercialIdleSwitch.isOn,interactive:commercialRevealSwitch.isOn,signOffset:commercialSignHeightSlider.value)
        }
        updateCommercialSpin(visual)
    }
    @objc private func commercialSizeChanged() {
        guard commercialMode else {return}
        commercialVisualScale=commercialSizeSlider.value
        commercialSizeLabel.text=String(format:"Размер: %.1f м",commercialVisualScale)
        if let root=markers.first(where:{$0.name=="commercial-demo"}),let visual=root.childNodes.first {
            visual.simdScale=SIMD3<Float>(repeating:commercialVisualScale)
        }
    }

    // The range slider captures a fixed camera pose at touch-down. Moving the
    // slider is an explicit admin placement edit, never a camera-follow rule.
    @objc private func commercialDistanceBegin() {
        guard commercialMode,commercialResumeAt==nil,let frame=validARFrame(),
              let node=markers.first(where:{$0.name=="commercial-demo"}) else {return}
        let t=frame.camera.transform
        let camera=SIMD3<Float>(t.columns.3.x,t.columns.3.y,t.columns.3.z)
        var v=node.simdPosition-camera;v.y=0
        if simd_length(v)<0.1 {v=SIMD3<Float>(-t.columns.2.x,0,-t.columns.2.z)}
        guard simd_length(v)>0.1 else {return}
        commercialDistanceOrigin=camera;commercialDistanceDirection=simd_normalize(v)
    }
    @objc private func commercialDistanceChanged() {
        guard commercialMode else {return}
        if commercialDistanceOrigin==nil {commercialDistanceBegin()}
        guard commercialResumeAt==nil,let origin=commercialDistanceOrigin,let direction=commercialDistanceDirection,
              let node=markers.first(where:{$0.name=="commercial-demo"}) else {return}
        let range=commercialDistanceSlider.value
        var position=origin+direction*range;position.y=node.simdPosition.y
        node.simdPosition=position
        commercialDistanceLabel.text=String(format:"Дистанция: %.1f м",range)
        if !commercialDistanceSlider.isTracking {commercialDistanceEnd()}
    }
    @objc private func commercialDistanceEnd() {
        if commercialDistanceOrigin != nil {
            logEvent("COMMERCIAL manual range=\(commercialDistanceSlider.value) fixed=true")
        }
        commercialDistanceOrigin=nil;commercialDistanceDirection=nil
    }
    @objc private func commercialToggleEnvironmentControls() {
        commercialEnvironmentControls.isHidden.toggle()
        commercialPreviewScroll.layoutIfNeeded()
        if !commercialEnvironmentControls.isHidden {
            let rect=commercialEnvironmentControls.convert(commercialEnvironmentControls.bounds,to:commercialPreviewScroll)
            commercialPreviewScroll.scrollRectToVisible(CGRect(x:rect.minX,y:rect.minY,width:rect.width,height:min(140,rect.height)),animated:true)
        }
    }
    @objc private func commercialLightingChanged() {
        commercialEnvironment.setNight(commercialLightingControl.selectedSegmentIndex==1)
        if let visual=markers.first(where:{$0.name=="commercial-demo"})?.childNodes.first {
            updateCommercialObjectGlow(visual)
            if commercialHasSign {configureMatryoshka(visual,rebuild:false)}
        }
        logEvent("COMMERCIAL lighting mode=\(commercialLightingControl.selectedSegmentIndex==1 ? "night" : "day")")
    }
    private func configureMatryoshka(_ visual:SCNNode,rebuild:Bool) {
        MatryoshkaVisual.configure(visual,title:commercialFormat == .cake ? cakeTitleText : commercialTitleText,offer:commercialFormat == .cake ? cakeOfferText : commercialOfferText,titleGlow:commercialTitleGlowSwitch.isOn,offerGlow:commercialOfferGlowSwitch.isOn,shadow:commercialMatryoshkaShadowSwitch.isOn,rimGlow:commercialRimGlowSwitch.isOn,signOffset:commercialSignHeightSlider.value,rebuildText:rebuild,night:commercialLightingControl.selectedSegmentIndex==1 && commercialNightGlowSwitch.isOn,pulseMode:commercialPulseControl.selectedSegmentIndex,titleColor:glowColor("title"),offerColor:glowColor("offer"),rimColor:glowColor("rim"),cake:commercialFormat == .cake)
    }
    @objc private func commercialEditMatryoshkaText() {
        let dialog=UIAlertController(title:"Рекламная вывеска",message:"Надпись и предложение изменяются независимо",preferredStyle:.alert)
        dialog.addTextField { [weak self] field in field.placeholder="Основная надпись";field.text=self.map{$0.commercialFormat == .cake ? $0.cakeTitleText : $0.commercialTitleText} }
        dialog.addTextField { [weak self] field in field.placeholder="Скидка / оффер";field.text=self.map{$0.commercialFormat == .cake ? $0.cakeOfferText : $0.commercialOfferText} }
        dialog.addAction(UIAlertAction(title:"Отмена",style:.cancel))
        dialog.addAction(UIAlertAction(title:"Применить",style:.default) { [weak self,weak dialog] _ in
            guard let self=self,let fields=dialog?.textFields,fields.count==2 else {return}
            let title=String((fields[0].text ?? "").prefix(35)),offer=String((fields[1].text ?? "").prefix(45))
            if self.commercialFormat == .cake {
                self.cakeTitleText=title;self.cakeOfferText=offer
                UserDefaults.standard.set(title,forKey:"cakeTitle");UserDefaults.standard.set(offer,forKey:"cakeOffer")
            } else {
                self.commercialTitleText=title;self.commercialOfferText=offer
                UserDefaults.standard.set(title,forKey:"matryoshkaTitle");UserDefaults.standard.set(offer,forKey:"matryoshkaOffer")
            }
            if self.commercialHasSign,let root=self.markers.first(where:{$0.name=="commercial-demo"}),let visual=root.childNodes.first {
                self.configureMatryoshka(visual,rebuild:true)
                if let id=root.name {self.commercialNodes[id]=CommercialAd(title:title,icon:"",offer:offer,color:.systemRed,style:2)}
            }
        })
        present(dialog,animated:true)
    }
    private func updateCommercialObjectGlow(_ visual:SCNNode) {
        let eligible = commercialHasSign || commercialFormat == .spatial || commercialFormat == .billboard
        CommercialVisuals.setObjectGlow(visual,enabled:eligible && commercialObjectGlowSwitch.isOn,night:commercialLightingControl.selectedSegmentIndex==1 && commercialNightGlowSwitch.isOn,matryoshka:commercialFormat == .matryoshka,color:glowColor("object"),cake:commercialFormat == .cake)
    }
    @objc private func cakeSoftLightChanged() {
        guard commercialFormat == .cake,
              let visual=markers.first(where:{$0.name=="commercial-demo"})?.childNodes.first else {return}
        CommercialVisuals.setCakeSoftLight(visual,enabled:cakeSoftLightSwitch.isOn)
    }
    @objc private func commercialEnvironmentChanged() {
        if let visual=markers.first(where:{$0.name=="commercial-demo"})?.childNodes.first {updateCommercialObjectGlow(visual)}
        if commercialHasSign,let root=markers.first(where:{$0.name=="commercial-demo"}),let visual=root.childNodes.first {configureMatryoshka(visual,rebuild:false)}
        logEvent("COMMERCIAL environment occlusion=false spill=\(commercialSpillSwitch.isOn) shadow=\(commercialShadowSwitch.isOn) debug=\(commercialPlaneDebugSwitch.isOn)")
    }
    @objc private func commercialSpinChanged() {
        if let root=markers.first(where:{$0.name=="commercial-demo"}),let visual=root.childNodes.first {updateCommercialSpin(visual)}
    }
    private func updateCommercialSpin(_ visual:SCNNode) {
        if commercialFormat == .matryoshka {
            MatryoshkaVisual.updateSpin(visual,enabled:commercialSpinSwitch.isOn)
            return
        }
        let target=visual.childNode(withName:"cake-body",recursively:false) ?? visual
        let angle=target.presentation.eulerAngles.y
        if target.action(forKey:"commercial-spin") != nil {
            target.removeAction(forKey:"commercial-spin")
            target.eulerAngles.y=angle
        }
        guard (commercialFormat == .spatial || commercialHasSign),commercialSpinSwitch.isOn else {return}
        let action=SCNAction.rotateBy(x:0,y:2*CGFloat.pi,z:0,duration:12)
        action.timingMode = .linear
        target.runAction(.repeatForever(action),forKey:"commercial-spin")
    }
    @objc private func commercialImport() {
        guard commercialMode else {return}
        let type:UTType = commercialFormat == .matryoshka ? .image : (UTType(filenameExtension:"usdz") ?? .data)
        let picker=UIDocumentPickerViewController(forOpeningContentTypes:[type],asCopy:true)
        picker.delegate=self;picker.allowsMultipleSelection=false
        present(picker,animated:true)
    }

    private func commercialImportMatryoshkaAtlas(_ url:URL) {
        guard MatryoshkaVisual.importAtlas(url) else {commercialState="Нужна UV-текстура 2:1, PNG/JPEG до 20 МБ";refresh();return}
        if let root=markers.first(where:{$0.name=="commercial-demo"}) {_ = applyCommercialVisual(to:root)}
        commercialState="Матовая UV-текстура импортирована"
        logEvent("COMMERCIAL matte UV atlas imported")
        refresh()
    }
    private func commercialImportUSDZ(_ url:URL) {
        let access=url.startAccessingSecurityScopedResource()
        defer {if access {url.stopAccessingSecurityScopedResource()}}
        let fm=FileManager.default
        do {
            let bytes=try url.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? 0
            guard url.pathExtension.lowercased()=="usdz",bytes>0,bytes<=30_000_000 else {
                commercialState="Нужен USDZ до 30 МБ";refresh();return
            }
            let folder=try fm.url(for:.documentDirectory,in:.userDomainMask,appropriateFor:nil,create:true)
            let dest=folder.appendingPathComponent("PullUpModel-\(UUID().uuidString).usdz")
            try fm.copyItem(at:url,to:dest)
            guard (commercialFormat == .cake ? CommercialVisuals.importCake(dest) : CommercialVisuals.importUSDZ(dest)) else {
                try? fm.removeItem(at:dest)
                commercialState="Не удалось прочитать геометрию USDZ";refresh();return
            }
            logEvent("COMMERCIAL imported USDZ bytes=\(bytes)")
            if commercialFormat == .neon || commercialFormat == .matryoshka {
                commercialFormat = .spatial
                commercialFormatControl.selectedSegmentIndex=CommercialFormat.spatial.rawValue
            }
            if let root=markers.first(where:{$0.name=="commercial-demo"}) {
                if applyCommercialVisual(to:root) {commercialState="USDZ импортирован · позиция сохранена"}
            } else {commercialState="USDZ импортирован · поставьте рядом"}
            refresh()
        } catch {commercialState="Ошибка импорта USDZ";logEvent("COMMERCIAL import error \(error.localizedDescription)");refresh()}
    }

    @objc private func commercialTap(_ recognizer:UITapGestureRecognizer) {
        guard commercialMode,commercialStarted,!arInterrupted,commercialResumeAt==nil,recognizer.state == .ended,
              presentedViewController == nil else {return}
        let p=recognizer.location(in:scene)
        for hit in scene.hitTest(p,options:nil) {
            var n:SCNNode?=hit.node
            while let current=n {
                if let id=current.name,let ad=commercialNodes[id] {
                    if commercialFormat == .cake,commercialRevealSwitch.isOn,let visual=current.childNodes.first {
                        _ = MatryoshkaVisual.toggleCake(visual,offset:commercialSignHeightSlider.value,magic:commercialMagicSwitch.isOn)
                        return
                    }
                    if commercialFormat == .matryoshka,commercialRevealSwitch.isOn,let visual=current.childNodes.first {
                        if MatryoshkaVisual.toggleOpen(visual,idle:commercialIdleSwitch.isOn,spin:commercialSpinSwitch.isOn,signOffset:commercialSignHeightSlider.value,magic:commercialMagicSwitch.isOn) {
                            logEvent("COMMERCIAL matryoshka interactive tap")
                        }
                        return
                    }
                    logEvent("COMMERCIAL tap zone=\(commercialZone?.id ?? "?") id=\(id)")
                    let alert=UIAlertController(title:ad.title,message:ad.offer+"\nТестовая карточка. Не является реальной скидкой.",preferredStyle:.alert)
                    alert.addAction(UIAlertAction(title:"Проверить интерактив",style:.default){[weak self] _ in
                        self?.logEvent("COMMERCIAL demo_claim id=\(id)")
                        self?.commercialState="Демо-предложение открыто · позиции сохранены"
                        self?.refresh()
                    })
                    alert.addAction(UIAlertAction(title:"Закрыть",style:.cancel))
                    present(alert,animated:true)
                    return
                }
                n=current.parent
            }
        }
    }

    func fieldNode(_ place:FieldPlace,position:SIMD3<Float>) {
        guard fieldNodes[place._id] == nil else { return }
        let root = SCNNode()
        let kb = place._id == "6b2a5fc73a133954defb76e2"
        let sign = plate(kb ? "КБ" : "ROSTIC’S",icon:kb ? "КБ" : "🍗",color:UIColor(red:0.88,green:0.10,blue:0.13,alpha:1))
        // Rotate the centered plate only. The anchor and stem remain upright.
        let facing = SCNBillboardConstraint()
        if gravityFusionTest { facing.freeAxes = .Y }
        sign.constraints = [facing]
        root.addChildNode(sign)
        if gravityFusionTest {
            let stem = SCNNode(geometry:SCNCylinder(radius:0.045,height:3))
            stem.geometry?.firstMaterial?.diffuse.contents = UIColor.white
            stem.position.y = -1.5
            stem.name = "stem"
            root.addChildNode(stem)
        }
        root.simdPosition = position
        scene.scene.rootNode.addChildNode(root)
        fieldNodes[place._id] = root; fieldBases[place._id] = position; markers.append(root)
        logEvent("FIELD spawn id=\(place._id) pos=\(position)")
    }
    func resetFusionState() {
        clearNumbers()
        if trial != nil || scan != nil || warmHouses != nil { endGuide() }
        tiltLast = -Double.infinity; tiltPair=nil; trialGyro=TrialGyro()
        isoReset()
        fusionOrigin = nil
        fusionPairs.removeAll(); fusionPoses.removeAll(); fusionVotes.removeAll()
        fusionLastFix = .distantPast; fusionLastFrame = 0; fusionLastFit = 0; fusionLastTarget = 0
        fusionYaw = 0; fusionYawGoal = 0; fusionOffset = .zero; fusionOffsetGoal = .zero
        fusionScaleDiagnostic = nil; fusionFitRMS = nil; fusionFitSpan = 0; fusionYawFitTime = 0
        fusionResidual = 0; fusionAccepted = 0; fusionState = "Ожидание GPS"
        fusionWasLimited = false; fusionLastPose = nil; fusionLastPoseTime = 0
        stableShift = .zero; stableRawPrevious = nil; stableRawTime = 0
        stableRotationPrevious = nil; stableResumeAt = 0; stableMinFixTime = 0
        stillTarget = nil; stillReason = ""; stillSince = 0
        stablePaused = false; stableStationary = false; stableTurnRate = 0
        stableJumpCount = 0; stablePauseCount = 0; stableLastJumpLog = 0; stablePauseReason = ""
        gravityFusionSeed = nil; gravityFusionSamples.removeAll(); gravityFusionLastSample = 0
        gravityPoseHistory.removeAll();gravityMotionHistory.removeAll();gravityGyroHistory.removeAll()
        gravityNorthLatest=nil;gravityLastMatchedTime=0;gravityLastNormal=false;gravityHeadingEvidenceAt=0
        northDiagCounts.removeAll();northDiagDetail="no pair yet";northDiagFrameTime=0;northDiagCallbackTime=0
        gravityFrameYaw = 0; gravityRebaseCount = 0; gravityLastARHeading = nil
        gravityStartupAt = 0; gravitySeedAccuracy = 180; gravitySeedAt = 0
        cancelSights()
        launchTurn = StartPivot(); launchTurning = false; showLaunchTurn = true; cityTransition = nil
        obstruction.removeAll()
        city = CityLock(); cityEnabled = true
        consensus = WalkConsensus(); walkConflict = false
        gravityHeadingGoal = nil; gravityHeadingRefined = false; gravityYawGPSLocked = false
        gravityPositionReady = false; gravityPositionProvisional = true; gravityPositionAccuracy = 100
        gravityPositionStartedAt = 0; gravityPositionUpgradeUntil = 0
        labPosition = 0; labNorth = 0
        labManualPosition = nil; labManualYaw = nil
        labSensorYaw.removeAll();labSensorTime.removeAll()
        labDisplayYaw = nil;labDisplayOffset = nil;labDisplayNote = ""
        labLastGPS = nil
        labMapReference = nil;labMapInitial = nil;labMapLastFrame = 0
        labMap.clearSnapshot()
        rebuildLabMenus()
    }
    func fusionRotate(_ p: SIMD2<Double>,_ angle:Double) -> SIMD2<Double> {
        let c = cos(angle), s = sin(angle)
        return SIMD2<Double>(c*p.x-s*p.y,s*p.x+c*p.y)
    }
    func fusionLength(_ p:SIMD2<Double>) -> Double { hypot(p.x,p.y) }
    func fusionGeo(_ coordinate:CLLocationCoordinate2D) -> SIMD2<Double> {
        guard let origin = fusionOrigin else { return .zero }
        return SIMD2<Double>((coordinate.longitude-origin.longitude)*111320*cos(origin.latitude * .pi/180),
                             -(coordinate.latitude-origin.latitude)*111132)
    }
    func fusionMedian(_ a:[Double]) -> Double {
        let b = a.sorted()
        guard !b.isEmpty else { return 0 }
        return b.count%2 == 0 ? (b[b.count/2-1]+b[b.count/2])*0.5 : b[b.count/2]
    }
    func fusionPose(at time:TimeInterval) -> (SIMD2<Double>,Double)? {
        // Location and frame clocks are synchronized using system uptime below.
        guard let nearest = fusionPoses.min(by:{abs($0.time-time)<abs($1.time-time)}) else { return nil }
        if let before = fusionPoses.last(where:{$0.time <= time}),
           let after = fusionPoses.first(where:{$0.time >= time}),
           after.time-before.time <= 0.6,after.time-before.time > 0.001 {
            let k = (time-before.time)/(after.time-before.time)
            return (before.ar+(after.ar-before.ar)*k,0)
        }
        let lag = abs(nearest.time-time)
        return lag <= 1.2 ? (nearest.ar,lag) : nil
    }
    func fusionAcceptFix(_ frame:ARFrame) {
        guard let f = fix, f.timestamp > fusionLastFix,
              CLLocationCoordinate2DIsValid(f.coordinate) else { return }
        let age = Date().timeIntervalSince(f.timestamp)
        guard age >= -0.5,age <= 4, f.horizontalAccuracy.isFinite,f.horizontalAccuracy > 0 else { return }
        let threshold:Double = gravityFusionTest && !gravityPositionReady ? 35 : (fusionOrigin == nil ? 50 : 25)
        guard f.horizontalAccuracy <= threshold else {
            fusionLastFix = f.timestamp
            logEvent("FUSION reject accuracy=\(f.horizontalAccuracy) age=\(age)")
            return
        }
        let fixTime = ProcessInfo.processInfo.systemUptime-age
        // Wait until the AR timeline reaches the fix, rather than pairing
        // a future location with the newest available pose.
        if gravityFusionTest && fixTime > frame.timestamp { return }
        if gravityFusionTest, let last = fusionPairs.last, fixTime <= last.time {
            fusionLastFix = f.timestamp
            logEvent("V9 reject non-monotonic fix")
            return
        }
        if stableTest && fixTime < max(stableMinFixTime, arRunAt) {
            // Consume stale fixes exactly once. Never pair a pre-pause GPS fix
            // with a camera pose from after a tracking discontinuity.
            fusionLastFix = f.timestamp
            return
        }
        guard let (p,lag) = fusionPose(at:fixTime) else { return }
        if gravityFusionTest && lag > 0.35 {
            fusionLastFix = f.timestamp
            logEvent("V9 reject pose lag=\(lag)")
            return
        }
        fusionLastFix = f.timestamp
        if fusionOrigin == nil {
            fusionOrigin = f.coordinate
            fusionOffset = p; fusionOffsetGoal = p
            if gravityFusionTest { gravityPositionStartedAt = frame.timestamp }
            logEvent("FUSION init lat=\(f.coordinate.latitude) lon=\(f.coordinate.longitude) acc=\(f.horizontalAccuracy) poseLag=\(lag) ar=\(p)")
        }
        let geo = fusionGeo(f.coordinate)
        // Reject abrupt isolated excursions relative to the preceding fixes AND VIO.
        // Sustained corrections can still be accepted after the previous fix ages out.
        if let last = fusionPairs.last {
            let gap = fixTime-last.time
            if gap > 0,gap < 4 {
                let gpsStep = fusionLength(geo-last.geo)
                let arStep = fusionLength(p-last.ar)
                if gpsStep > max(18,arStep+max(12,1.4*(f.horizontalAccuracy+last.accuracy))) {
                    logEvent("FUSION reject jump=\(gpsStep) arStep=\(arStep) gap=\(gap)")
                    return
                }
            }
        }
        let movement = WalkMotion(course:f.course, courseError:f.courseAccuracy,
                                  speed:f.speed, speedError:f.speedAccuracy)
        if gravityFusionTest {
            logEvent("V9 pair stamp=\(f.timestamp.timeIntervalSince1970) time=\(fixTime) n=\(fusionAccepted+1) arX=\(p.x) arZ=\(p.y) geoX=\(geo.x) geoZ=\(geo.y) lag=\(lag)")
        }
        let pair = FusionPair(motion:movement,time:fixTime,geo:geo,ar:p,accuracy:f.horizontalAccuracy,poseLag:lag)
        fusionPairs.append(pair)
        if gravityFusionTest { labLastGPS = pair }
        fusionPairs = Array(fusionPairs.filter{frame.timestamp-$0.time <= (gravityFusionTest ? 150 : 75)}.suffix(gravityFusionTest ? 300 : 90))
        fusionAccepted += 1
        fusionResidual = fusionLength(p-fusionRotate(geo,fusionYaw)-fusionOffset)
        logEvent("FUSION pair n=\(fusionAccepted) geo=\(geo) ar=\(p) acc=\(f.horizontalAccuracy) lag=\(lag) innovation=\(fusionResidual)")
    }
    // GPS origin is only a numerical reference. Estimate the actual geographic
    // transform from multiple time-matched positions, including movement
    // during startup, rather than averaging raw latitude/longitude.
    func initializeGravityPosition(_ frame:ARFrame) -> Bool {
        if gravityPositionReady { return true }
        guard fusionOrigin != nil,gravityFusionSeed != nil else { return false }
        let recent = fusionPairs.filter {
            frame.timestamp-$0.time <= 9 && $0.poseLag <= 0.65 && $0.time >= stableMinFixTime
        }
        // Some CoreLocation fixes arrive in bursts. Count temporally separated
        // samples, not multiple almost-identical observations in one burst.
        var spaced: [FusionPair] = []
        for p in recent {
            if let last = spaced.last,p.time-last.time<0.6 {
                if p.accuracy<last.accuracy { spaced[spaced.count-1] = p }
            } else { spaced.append(p) }
        }
        guard let last = spaced.last,frame.timestamp-last.time<=6 else { return false }
        let best = spaced.map{$0.accuracy}.min() ?? 35
        let usable = spaced.filter{$0.accuracy<=min(35,max(12,best*1.5))}
        guard !usable.isEmpty else { return false }
        let offsets = usable.map{$0.ar-fusionRotate($0.geo,fusionYaw)}
        let center = SIMD2<Double>(fusionMedian(offsets.map{$0.x}),fusionMedian(offsets.map{$0.y}))
        var sum = SIMD2<Double>(repeating:0),weight = 0.0
        var inliers: [FusionPair] = []
        var errors: [Double] = []
        for i in usable.indices {
            let error = fusionLength(offsets[i]-center)
            if error<=max(4,min(10,usable[i].accuracy*0.65)) {
                let w = 1/pow(max(4,usable[i].accuracy),2)
                sum += offsets[i]*w;weight += w
                inliers.append(usable[i]);errors.append(error)
            }
        }
        guard weight>0,let first = inliers.first,let latestPair = inliers.last else { return false }
        let accuracy = fusionMedian(inliers.map{$0.accuracy})
        let spread = fusionMedian(errors)
        let sufficient = inliers.count>=3 && latestPair.time-first.time>=1.5 &&
            accuracy<=20 && spread<=max(3,accuracy*0.35)
        let fallback = frame.timestamp-gravityPositionStartedAt>=5 && frame.timestamp-latestPair.time<=6
        // Only a real post-start GPS/AR pair can confirm the map position.
        // Never feed samples from the map to the walk, lock or north estimators.
        let measured = sum/weight
        var prior: SIMD2<Double>?
        if stationaryGPSReady(), let f = fix, f.timestamp == fusionLastFix,
           f.timestamp == warmLocations.last?.timestamp,
           frame.timestamp-latestPair.time <= 2, latestPair.time >= arRunAt,
           latestPair.time == fusionPairs.last?.time,
           inliers.allSatisfy({fusionLength($0.ar-latestPair.ar)<0.6}) {
            let history = warmLocations.map { latestPair.ar-fusionRotate(fusionGeo($0.coordinate),fusionYaw) }
            let candidate = SIMD2<Double>(fusionMedian(history.map{$0.x}),fusionMedian(history.map{$0.y}))
            if fusionLength(candidate-measured)<3 { prior = candidate }
        }
        let fast = arStartGeneration == 1 && prior != nil &&
            preparedAt.map({ $0.timeIntervalSinceNow > -9 }) == true &&
            fusionPoses.allSatisfy { fusionLength($0.ar-latestPair.ar)<0.6 }
        guard sufficient || fallback || fast else {
            fusionState = "Старт GPS · \(inliers.count)/3 замера"
            return false
        }
        fusionOffset = measured
        if let prior = prior {
            fusionOffset += (prior-measured)*0.35
            logEvent("MAP prior samples=\(warmLocations.count) accelerated=\(fast && !sufficient && !fallback) elapsed=\(frame.timestamp-arRunAt)")
        }
        // A sparse map window cannot unlock fast start, CityLock or heading.
        if prior == nil, sufficient, accuracy > 10, arStartGeneration == 1,
           mapHistory.count >= 3, let firstMap = mapHistory.first, let lastMap = mapHistory.last,
           lastMap.timestamp.timeIntervalSince(firstMap.timestamp) >= 4,
           (-0.5...10).contains(-lastMap.timestamp.timeIntervalSinceNow),
           -firstMap.timestamp.timeIntervalSinceNow <= 22,
           frame.timestamp-latestPair.time <= 2, latestPair.time >= arRunAt,
           fusionPoses.allSatisfy({ fusionLength($0.ar-latestPair.ar) < 0.6 }),
           fusionMedian(mapHistory.map { $0.horizontalAccuracy }) <= accuracy {
            let history = mapHistory.map { latestPair.ar-fusionRotate(fusionGeo($0.coordinate),fusionYaw) }
            let center = SIMD2<Double>(fusionMedian(history.map { $0.x }),fusionMedian(history.map { $0.y }))
            let distance = fusionLength(center-measured)
            if distance < 3 {
                fusionOffset += (center-measured)*0.2
                logEvent("MAP corroborated samples=\(history.count) shift=\(distance*0.2)")
            }
        }
        mapHistory.removeAll()
        preparedAt = nil
        fusionOffsetGoal = fusionOffset
        gravityPositionReady = true
        gravityPositionProvisional = !sufficient || accuracy>12
        gravityPositionAccuracy = accuracy
        fusionResidual = fusionLength(latestPair.ar-fusionRotate(latestPair.geo,fusionYaw)-fusionOffset)
        fusionLastTarget = frame.timestamp
        fusionState = gravityPositionProvisional ? "GPS · предварительная привязка" : "GPS · начальная привязка"
        logEvent("GRAVITY position seed n=\(inliers.count) span=\(latestPair.time-first.time) reportedAcc=\(accuracy) spread=\(spread) provisional=\(gravityPositionProvisional) offset=\(fusionOffset)")
        return true
    }
    // Same physical device axis in AR and CoreMotion true-north frames.
    // Live magnetic refinement stops once a walking estimate is confirmed.
    // Pair CM measurements to an interpolated AR pose at the SAME timestamp.
    // No extrapolation across dropped frames, tracking pauses or world rebases.
    func updateGravityNorth(_ frame:ARFrame,normal:Bool) {
        guard gravityFusionTest,gravityOrientationHealthy else { return }
        northDiagFrameTime=frame.timestamp
        northDiag("AR")
        // The AR delegate and CM callback both run on main. A delayed callback
        // must not discard the latest sensor sample available from CoreMotion.
        // Use the identical timestamp/matrix checks for the polled sample.
        if let latest=motion.deviceMotion,latest.timestamp>(gravityMotionHistory.last?.t ?? 0) {
            appendGravityMotion(latest,source:"poll")
        }
        guard normal,!stablePaused else {
            northDiag(normal ? "AR_paused" : "AR_limited")
            gravityPoseHistory.removeAll();gravityNorthLatest=nil;gravityFusionSamples.removeAll()
            gravityHeadingGoal=nil
            return
        }
        let t=frame.camera.transform
        let matrix=simd_double3x3(columns:(SIMD3<Double>(Double(t.columns.0.x),Double(t.columns.0.y),Double(t.columns.0.z)),
            SIMD3<Double>(Double(t.columns.1.x),Double(t.columns.1.y),Double(t.columns.1.z)),
            SIMD3<Double>(Double(t.columns.2.x),Double(t.columns.2.y),Double(t.columns.2.z))))
        if frame.timestamp>(gravityPoseHistory.last?.t ?? 0) {
            gravityPoseHistory.append(.init(t:frame.timestamp,r:GravityOrientationMath.yawMatrix(-gravityFrameYaw)*matrix))
            gravityPoseHistory.removeAll{frame.timestamp-$0.t>0.6}
        }
        guard !gravityMotionHistory.isEmpty else { northDiag("no_CM");return }
        // Choose newest unused measurement that has a valid interpolation
        // bracket, not merely the newest measurement <= frame.timestamp.
        // Still no extrapolation, no widening of the synchronization window.
        var candidate:(NorthAudit.Motion,simd_double3x3)?
        var sawUnused=false
        var sawFresh=false
        for m in gravityMotionHistory.reversed() {
            if m.t>frame.timestamp { continue }
            if m.t<=gravityLastMatchedTime { break }
            sawUnused=true
            if frame.timestamp-m.t>0.15 { break }
            sawFresh=true
            if let camera=NorthAudit.pose(gravityPoseHistory,m.t) {
                candidate=(m,camera);break
            }
        }
        guard let (m,camera)=candidate else {
            northDiag(!sawUnused ? "no_new_pair" : !sawFresh ? "CM_stale" : "AR_bracket")
            return
        }
        gravityLastMatchedTime=m.t
        let device=camera*GravityOrientationMath.deviceToCamera
        let up=GravityOrientationMath.up
        let gravityError=simd_length(device.transpose*(-up)-m.g)
        let motionError=simd_length(m.g+m.r.columns.2)
        let alignment=device*m.r*GravityOrientationMath.earthToNWU
        let tiltError=simd_length(alignment.columns.1-up)
        let field=device*m.b
        let h=hypot(field.x,field.z)
        let declination=magneticModel().map{$0.declination*Double.pi/180}
        let rawYaw=declination.flatMap { d in h>=5 ? GravityOrientationMath.wrap(atan2(field.x,-field.z)-d) : nil }
        // Diagnostic alternative: level the measured CM gravity vector to AR
        // up by the shortest rotation. Do not use this as a trusted estimate
        // until real data verifies that the CM tilt is reliable.
        var leveledYaw:Double?
        let measuredUp=device*(-m.g)
        if let d=declination,simd_length(measuredUp)>0.8,gravityError<0.12 {
            let from=simd_normalize(measuredUp)
            let v=simd_cross(from,up)
            let c=simd_dot(from,up)
            if c>0.9 {
                let leveled=field+simd_cross(v,field)+simd_cross(v,simd_cross(v,field))/(1+c)
                if hypot(leveled.x,leveled.z)>=5 {
                    leveledYaw=GravityOrientationMath.wrap(atan2(leveled.x,-leveled.z)-d)
                }
            }
        }
        func deg(_ value:Double?)->String {
            value.map{String(format:"%.3f",$0*180/Double.pi)} ?? "nil"
        }
        let wmmReason=declination == nil ? "no_model" : gravityError>=0.035 ? "gravity_gate" : h<5 ? "weak_horizontal" : "eligible"
        northDiagDetail="pairAge=\(frame.timestamp-m.t) gravityError=\(gravityError) motionGravityError=\(motionError) tiltError=\(tiltError) fieldNorm_uT=\(simd_length(m.b)) horizontal_uT=\(h) CMaccuracy=\(m.accuracy) cmRate=\(simd_length(m.rate)) Ddeg=\(deg(declination)) rawWMMYawDeg=\(deg(rawYaw)) leveledWMMYawDeg=\(deg(leveledYaw)) WMMreason=\(wmmReason)"
        guard m.accuracy>=0 else { northDiag("reject_accuracy");gravityNorthLatest=nil;return }
        guard gravityError.isFinite,gravityError<0.12 else { northDiag("reject_AR_CM_gravity");gravityNorthLatest=nil;return }
        guard motionError<0.12 else { northDiag("reject_CM_matrix_gravity");gravityNorthLatest=nil;return }
        guard let result=GravityOrientationMath.alignment(camera:camera,motion:m.r,gravity:m.g,field:m.b,
                declination:declination) else {
            northDiag("reject_matrix_yaw");gravityNorthLatest=nil;return
        }
        northDiag("accepted")
        northDiag(result.wmm == nil ? "WMM_"+wmmReason : "WMM_accepted")
        northDiagDetail += " matrixYawDeg=\(deg(result.yaw)) trustedWMMYawDeg=\(deg(result.wmm))"
        tiltPair=(m.t,TiltPose(camera),result.yaw*180/Double.pi,(rawYaw ?? .nan)*180/Double.pi,
                  (leveledYaw ?? .nan)*180/Double.pi,m.accuracy)
        gravityNorthLatest=(m.t,result.yaw,result.wmm,m.accuracy,result.gravityError)
    }
    func freshGravityNorth(_ frame:ARFrame)->(time:Double,yaw:Double,wmm:Double?,accuracy:Int,error:Double)? {
        guard let n=gravityNorthLatest,abs(frame.timestamp-n.time)<=0.18 else { return nil }
        return n
    }
    func seedGravityFusion(_ frame:ARFrame) -> Bool {
        let seeded = gravityFusionSeed != nil
        guard gravityOrientationHealthy else { fusionState="Ошибка самопроверки матриц";return false }
        if seeded && gravityYawGPSLocked { return true }
        if gravityStartupAt==0 { gravityStartupAt=frame.timestamp }
        // A physical turn is handled by ARKit even when north updates are suspended.
        if stableTurnRate >= 65 {
            northDiag("seed_fast_turn")
            gravityHeadingGoal=nil
            gravityFusionSamples.removeAll()
            return seeded
        }
        guard let n=freshGravityNorth(frame) else {
            northDiag("seed_no_fresh_pair")
            if frame.timestamp-gravityHeadingEvidenceAt>0.5 {
                gravityHeadingGoal=nil;gravityFusionSamples.removeAll()
            }
            return seeded
        }
        if n.time-gravityFusionLastSample > 0.5 {
            gravityFusionSamples.removeAll()
            gravityHeadingGoal=nil
        }
        guard n.time-gravityFusionLastSample>=0.075 else { return seeded }
        gravityFusionLastSample=n.time
        gravityFusionSamples.append((time:n.time,yaw:n.yaw,accuracy:n.accuracy,wmm:n.wmm))
        let window:Double=seeded ? 3.2 : 1.8
        gravityFusionSamples=gravityFusionSamples.filter{n.time-$0.time<=window}
        let samples=gravityFusionSamples
        let angles=samples.map{$0.yaw}
        let mean=atan2(angles.reduce(0.0){$0+sin($1)},angles.reduce(0.0){$0+cos($1)})
        let spread=angles.map{abs(gravityAngle($0-mean))}.max() ?? .infinity
        let duration=n.time-(samples.first?.time ?? n.time)
        let calibrated=samples.filter{$0.accuracy>=1}.count
        let agreement=samples.filter{sample in
            guard let w=sample.wmm else { return false }
            return abs(gravityAngle(sample.yaw-w))<=12 * .pi/180
        }.count
        let corroborated=agreement*5>=samples.count*4
        let strong=samples.count>=8 && duration>=0.8 && spread<=5 * .pi/180 &&
            calibrated*5>=samples.count*4 && n.accuracy>=1
        if !seeded {
            let fallback=frame.timestamp-gravityStartupAt>=3 && samples.count>=5 &&
                duration>=0.35 && spread<=8 * .pi/180
            guard strong || fallback else { return false }
            gravityFusionSeed=mean;fusionYaw=mean;fusionYawGoal=mean
            gravitySeedAt=frame.timestamp;gravitySeedAccuracy=spread*180/Double.pi
            gravityFusionSamples.removeAll()
            orientationStatus=strong && corroborated ? "Gravity Fusion: начальный север" : "Gravity Fusion: предварительный север"
            logEvent("GRAVITY matrix seed yawDeg=\(mean*180/Double.pi) spreadDeg=\(gravitySeedAccuracy) cmFieldAccuracy=\(n.accuracy) wmmAgreement=\(agreement)/\(samples.count) provisional=\(!(strong && corroborated)) syncAge=\(frame.timestamp-n.time) gravityError=\(n.error)")
            return true
        }
        // CM field quality, synchronized stability and field agreement are
        // evidence of consistency only, not a certified absolute heading.
        // CLHeading.headingAccuracy no longer gates CM updates.
        let difference=gravityAngle(mean-fusionYaw)
        let medium=samples.filter{$0.accuracy>=2}.count
        let quality=northQuality(Int32(samples.count),duration,spread*180/Double.pi,
                                 Int32(calibrated),Int32(medium),Int32(n.accuracy),Int32(agreement))
        northDiag(quality>0 ? "refine_eligible" : !strong ? "refine_unstable" :
                    duration<2 ? "refine_short" : "refine_quality")
        if quality>0 {
            northDiag(quality==1 ? "north_CM_WMM" : "north_CM_tight")
            gravityHeadingEvidenceAt=frame.timestamp
            gravitySeedAccuracy=spread*180/Double.pi
            if abs(difference)>3 * .pi/180 {
                let previous=gravityHeadingGoal
                if previous == nil || abs(gravityAngle(mean-(previous ?? mean)))>2 * .pi/180 {
                    gravityHeadingGoal=fusionYaw+difference
                    gravityHeadingRefined=true
                    logEvent("GRAVITY matrix refinement fromDeg=\(fusionYaw*180/Double.pi) toDeg=\(mean*180/Double.pi) spreadDeg=\(gravitySeedAccuracy) wmmAgreement=\(agreement)/\(samples.count) path=\(quality) deltaDeg=\(difference*180/Double.pi)")
                }
            } else if let goal=gravityHeadingGoal,abs(gravityAngle(goal-mean))>2 * .pi/180 {
                gravityHeadingGoal=nil
            }
        } else if frame.timestamp-gravityHeadingEvidenceAt>0.5 || abs(gravityAngle(n.yaw-(gravityHeadingGoal ?? fusionYaw)))>8 * .pi/180 {
            gravityHeadingGoal=nil
        }
        return true
    }
    func fitWalkingNorth(_ now: TimeInterval) {
        let pairs = fusionPairs.filter { $0.time >= stableMinFixTime }
        let motions = pairs.map { $0.motion }
        let points = pairs.map {
            WalkPoint(t: $0.time, x: $0.geo.x, z: $0.geo.y, ax: $0.ar.x, az: $0.ar.y,
                      accuracy: $0.accuracy, lag: $0.poseLag)
        }
        let fit = points.withUnsafeBufferPointer {
            walkingNorth($0.baseAddress, Int32($0.count), now)
        }
        fusionFitSpan = fit.span
        fusionFitRMS = fit.rms
        fusionScaleDiagnostic = fit.scale
        logEvent("WALK span=\(fit.span) rms=\(fit.rms) scale=\(fit.scale) yawDeg=\(fit.yaw*180/Double.pi) accepted=\(fit.accepted)")
        let magnetic: Double = gravityNorthLatest.flatMap { n -> Double? in
            guard abs(n.time-now)<=0.18, n.accuracy>=1, n.error<0.035 else { return nil }
            return n.yaw
        } ?? Double.nan
        let decision = points.withUnsafeBufferPointer { p in
            motions.withUnsafeBufferPointer { m in
                walkCompare(p.baseAddress,m.baseAddress,Int32(p.count),now,fit,magnetic)
            }
        }
        let degrees = 180.0 / Double.pi
        let source = Int(decision.source)
        walkConflict = decision.conflict != 0
        logEvent("V9 compare time=\(now) gpsOK=\(fit.accepted) gpsDeg=\(fit.yaw*degrees) earlyOK=\(decision.earlyOK) earlyDeg=\(decision.earlyYaw*degrees) cmDeg=\(magnetic*degrees) courseOK=\(decision.courseOK) courseDeg=\(decision.courseYaw*degrees) blendDeg=\(decision.blendYaw*degrees) samples=\(decision.samples) spreadDeg=\(decision.spread*degrees) conflict=\(walkConflict) source=\(source) selectedDeg=\(decision.selectedYaw*degrees) shownDeg=\(fusionYaw*degrees)")
        // A/B modes share the first fixed transform. Only the automatic
        // display can use the correction. A manual sight keeps its own pose.
        if let blend = cityTransition, now >= blend.time+blend.duration { cityTransition = nil }
        if city.fixed != 0 && launchTurn.applied == 0 && cityTransition == nil, let origin = fusionOrigin {
            let applied = points.withUnsafeBufferPointer { buf in
                pivotVote(&launchTurn,city,buf.baseAddress,Int32(buf.count),now,decision,origin.latitude,origin.longitude)
            }
            if applied != 0 { obstruction.removeAll() }
            logEvent("PIVOT t=\(now) votes=\(launchTurn.count) support=\(launchTurn.support) applied=\(applied) deltaDeg=\(launchTurn.delta*degrees) duration=\(launchTurn.duration) visible=\(cityActive && showLaunchTurn)")
        }
        let time = source == 2 ? decision.lastTime : (pairs.last?.time ?? 0)
        let changed = walkVote(&consensus,decision,time,fusionYaw)
        // Re-evaluate the frozen display even when the internal goal did not change.
        if city.fixed != 0 && cityTransition == nil && launchTurn.recovered == 0 {
            let recovered = points.withUnsafeBufferPointer { buf in
                recoveryVote(&launchTurn,city,buf.baseAddress,Int32(buf.count),now,fit,decision,consensus)
            }
            if recovered != 0 { obstruction.removeAll() }
            logEvent("RECOVERY t=\(now) checks=\(launchTurn.checks) applied=\(recovered) support=\(launchTurn.support) deltaDeg=\(launchTurn.delta*degrees) duration=\(launchTurn.duration) visible=\(cityActive && showLaunchTurn)")
        }
        guard changed != 0 else { return }
        fusionYawGoal = consensus.goal
        gravityYawGPSLocked = true
        gravityHeadingGoal = nil
        fusionYawFitTime = now
        logEvent("WALK north targetDeg=\(fusionYawGoal*degrees) source=\(walkSource)")
    }
    func fusionFitYaw(_ frame:ARFrame) {
        guard frame.timestamp-fusionLastFit >= 3 else { return }
        fusionLastFit = frame.timestamp
        if gravityFusionTest { fitWalkingNorth(frame.timestamp); return }
        let a = fusionPairs.filter { $0.accuracy <= 12 && $0.poseLag <= 0.65 && frame.timestamp-$0.time <= 65 }
        guard a.count >= 12,let first = a.first,let last = a.last,
              last.time-first.time >= 12,frame.timestamp-last.time <= 5 else { return }
        let spanGeo = fusionLength(last.geo-first.geo),spanAR = fusionLength(last.ar-first.ar)
        fusionFitSpan = min(spanGeo,spanAR)
        guard fusionFitSpan >= 40 else { fusionVotes.removeAll();return }
        // Weighted 2-D similarity fit: geo -> AR. Scale is diagnostic only.
        let w = a.map{1/pow(max(4,$0.accuracy),2)}
        let total = w.reduce(0,+)
        var g = SIMD2<Double>(repeating:0),p = SIMD2<Double>(repeating:0)
        for i in a.indices { g += a[i].geo*w[i]; p += a[i].ar*w[i] }
        g /= total; p /= total
        var c = 0.0, s = 0.0, den = 0.0
        for i in a.indices {
            let x = a[i].geo-g,y = a[i].ar-p
            c += w[i]*(x.x*y.x+x.y*y.y)
            s += w[i]*(x.x*y.y-x.y*y.x)
            den += w[i]*(x.x*x.x+x.y*x.y)
        }
        guard den > 1 else { return }
        let fittedAngle = atan2(s,c),scale = hypot(c,s)/den
        let angle = fittedAngle
        var squared = 0.0
        for i in a.indices {
            let residual = a[i].ar-p-fusionRotate(a[i].geo-g,angle)*scale
            squared += w[i]*(residual.x*residual.x+residual.y*residual.y)
        }
        let rms = sqrt(squared/total)
        fusionScaleDiagnostic = scale; fusionFitRMS = rms
        logEvent("FUSION fit angle=\(angle*180/Double.pi) scaleARperGPS=\(scale) rms=\(rms) span=\(fusionFitSpan) samples=\(a.count)")
        let accuracy = fusionMedian(a.map{$0.accuracy})
        let yawAllowed = abs(angle) <= 55 * .pi/180
        guard scale >= 0.65,scale <= 1.5,rms <= max(4,accuracy*0.8),yawAllowed else {
            fusionVotes.removeAll(); return
        }
        if let prev = fusionVotes.last,abs(prev-angle)>6 * .pi/180 { fusionVotes.removeAll() }
        fusionVotes.append(angle); fusionVotes = Array(fusionVotes.suffix(3))
        guard fusionVotes.count == 3 else { return }
        let proposal = fusionMedian(fusionVotes)
        // Avoid chasing sub-degree variation and limit the correction speed below.
        if abs(proposal-fusionYawGoal)>2 * .pi/180 {
            fusionYawGoal = proposal
            logEvent("FUSION yaw accepted targetDeg=\(proposal*180/Double.pi)")
        }
        fusionYawFitTime = frame.timestamp
    }
    func fusionTranslationTarget(_ frame:ARFrame) {
        // Recent matched observations, not the live GPS coordinate vs. a newer AR pose.
        let a = fusionPairs.filter { frame.timestamp-$0.time <= 9 && $0.accuracy <= 25 && (!stableTest || $0.time >= stableMinFixTime) }
        guard a.count >= 3,let latest = a.last,frame.timestamp-latest.time <= 4 else {
            fusionOffsetGoal = fusionOffset
            fusionState = "ARKit · ожидание стабильного GPS"
            return
        }
        let best = a.map{$0.accuracy}.min() ?? 25
        let b = a.filter{$0.accuracy <= min(25,max(10,best*1.6))}
        guard b.count >= 3, let last = b.last, frame.timestamp-last.time <= 4 else {
            fusionOffsetGoal = fusionOffset
            return
        }
        let offsets = b.map{$0.ar-fusionRotate($0.geo,fusionYaw)}
        let median = SIMD2<Double>(fusionMedian(offsets.map{$0.x}),fusionMedian(offsets.map{$0.y}))
        var sum = SIMD2<Double>(repeating:0),total = 0.0
        var used = 0
        for i in b.indices where fusionLength(offsets[i]-median) <= max(5,b[i].accuracy*1.1) {
            let age = max(0,frame.timestamp-b[i].time)
            let weight = exp(-age/3.5)/pow(max(4,b[i].accuracy),2)
            sum += offsets[i]*weight;total += weight;used += 1
        }
        guard used >= 3,total>0 else { fusionOffsetGoal = fusionOffset;return }
        let candidate = sum/total
        if gravityFusionTest {
            // Keep the pivot fixed while north is changing. Historical GPS
            // offsets depend on yaw, so recompute after the turn settles.
            let pendingYaw = gravityYawGPSLocked ? fusionYawGoal : (gravityHeadingGoal ?? fusionYaw)
            let turningNorth = abs(gravityAngle(pendingYaw-fusionYaw)) > 2 * .pi/180
            let scatter = fusionMedian(offsets.map { fusionLength($0-median) })
            if turningNorth || scatter > max(3.0,min(6.0,best*0.45)) || used*2 <= b.count {
                fusionOffsetGoal = fusionOffset
                fusionState = turningNorth ? "Поворот вокруг камеры" : "GPS · разброс координат"
                return
            }
        }
        let error = fusionLength(candidate-fusionOffset)
        // GPS jitter near a stationary user should not make signs oscillate.
        let movement = fusionLength(last.ar-b[0].ar)
        if gravityFusionTest {
            let quality = fusionMedian(b.map{$0.accuracy})
            let spread = fusionMedian(offsets.map{fusionLength($0-median)})
            let span = last.time-b[0].time
            if stableStationary && city.fixed == 0 && gravityPositionProvisional {
                // One bounded adjustment per stop. A changing yaw invalidates AR offsets.
                if let target = stillTarget, abs(gravityAngle(target.yaw-fusionYaw)) > .pi/360 {
                    stillTarget = nil; stillSince = frame.timestamp
                }
                if stillTarget == nil {
                    let points = a.map { WalkPoint(t:$0.time,x:$0.geo.x,z:$0.geo.y,ax:$0.ar.x,az:$0.ar.y,accuracy:$0.accuracy,lag:$0.poseLag) }
                    var result = [Double](repeating:0,count:3)
                    let code = points.withUnsafeBufferPointer { buf in
                        stillCheck(buf.baseAddress,Int32(buf.count),frame.timestamp,stillSince,fusionYaw,gravityPositionAccuracy,&result)
                    }
                    var reason = [Int32(-1):"stale",-2:"samples",-3:"accuracy",-4:"scatter"][code] ?? "accepted"
                    if code == 1 {
                        let delta = SIMD2<Double>(result[0],result[1])-fusionOffset
                        let distance = fusionLength(delta)
                        if distance > 1.3 && distance <= 20 {
                            stillTarget = (fusionOffset+delta*min(1,5/distance),fusionYaw)
                            obstruction.removeAll()
                            logEvent("STILL provisional acc=\(result[2]) requested=\(distance) appliedLimit=5")
                        } else { reason = "distance" }
                    }
                    if reason != stillReason {
                        stillReason = reason
                        logEvent("STILL reason=\(reason)")
                    }
                }
                fusionOffsetGoal = stillTarget?.offset ?? fusionOffset
                fusionState = stillTarget == nil ? "Стоим · ожидание GPS" : "Стоим · предварительная привязка"
                return
            }
            let upgrade = used>=4 && span>=2.5 && quality<=15 &&
                quality<=gravityPositionAccuracy-max(2.5,gravityPositionAccuracy*0.2) &&
                spread<=max(2.5,quality*0.4)
            if upgrade {
                gravityPositionAccuracy = quality
                gravityPositionProvisional = quality>12
                gravityPositionUpgradeUntil = frame.timestamp+8
                logEvent("GRAVITY position upgrade acc=\(quality) spread=\(spread) delta=\(error)")
            }
            if stableStationary && frame.timestamp<gravityPositionUpgradeUntil &&
               used>=3 && spread<=max(3,quality*0.5) {
                fusionOffsetGoal = error>1.3 ? candidate : fusionOffset
                fusionState = String(format:"GPS · уточнение старта %.1f м",error)
                return
            }
        }
        let deadband = max(movement < 1.5 ? 3.0 : 1.3, min(5,best*0.25))
        if stableTest && stableStationary {
            // Only sustained, large location refinements may move the scene
            // while standing. Suppress small jitter and slow oscillations.
            let spread = fusionMedian(offsets.map{fusionLength($0-median)})
            let substantial = error > max(7,best*0.8) && used >= 5 &&
                last.time-b[0].time >= 4 && spread <= max(2.5,best*0.35)
            fusionOffsetGoal = substantial ? candidate : fusionOffset
            fusionState = substantial ? String(format:"Стоим · уточнение %.1f м",error) : "Стоим · фиксация сцены"
            return
        }
        fusionOffsetGoal = error > deadband ? candidate : fusionOffset
        fusionState = String(format:"GPS ±%.0f м · сдвиг %.1f м",best,error)
    }
    func stablePause(_ frame:ARFrame,reason:String) {
        stillTarget = nil; stillReason = ""; stillSince = frame.timestamp
        stableResumeAt = max(stableResumeAt,frame.timestamp+1.25)
        stableMinFixTime = frame.timestamp
        cityPause(&city); pivotPause(&launchTurn)
        stablePauseReason = reason
        walkPause(&consensus)
        walkConflict = false
        if !stablePaused {
            if pendingSight != nil || !sights.isEmpty { cancelSights();rebuildLabMenus() }
            stablePaused = true
            stablePauseCount += 1
            fusionPoses.removeAll();fusionVotes.removeAll()
            logEvent("STABLE pause reason=\(reason) turnDegS=\(stableTurnRate) count=\(stablePauseCount)")
        }
        fusionOffsetGoal = fusionOffset
        if !gravityYawGPSLocked { fusionYawGoal = fusionYaw }
        fusionYawFitTime = 0
        fusionState = reason+" · фиксация"
    }
    func stablePrepare(_ frame:ARFrame,raw:SIMD3<Double>) -> SIMD3<Double> {
        let t = frame.camera.transform
        let rotation = simd_quatf(simd_float3x3(columns:(
            SIMD3<Float>(t.columns.0.x,t.columns.0.y,t.columns.0.z),
            SIMD3<Float>(t.columns.1.x,t.columns.1.y,t.columns.1.z),
            SIMD3<Float>(t.columns.2.x,t.columns.2.y,t.columns.2.z))))
        let elapsed = frame.timestamp-stableRawTime
        var arRate = 0.0
        if let prior = stableRotationPrevious,elapsed > 0.005,elapsed <= 0.5 {
            let cosine = min(1.0,Double(abs(simd_dot(rotation.vector,prior.vector))))
            arRate = 2*acos(cosine)/elapsed
        }
        var gyroRate = 0.0
        if let m = motion.deviceMotion,abs(m.timestamp-frame.timestamp)<0.25 {
            let w = m.rotationRate
            gyroRate = sqrt(w.x*w.x+w.y*w.y+w.z*w.z)
        }
        if let g = motion.gyroData,abs(g.timestamp-frame.timestamp)<0.25 {
            let w = g.rotationRate
            gyroRate = max(gyroRate,sqrt(w.x*w.x+w.y*w.y+w.z*w.z))
        }
        stableTurnRate = max(arRate,gyroRate)*180/Double.pi
        // In the experimental local frame, ordinary rapid rotation is not a
        // tracking fault. Keep GPS/VIO pairing alive unless tracking is limited
        // or a discontinuity is detected. No ongoing compass alignment.
        let turning = stableTurnRate > 110
        var normal = false
        if case .normal = frame.camera.trackingState { normal = true }
        if let previous = stableRawPrevious,elapsed > 0,elapsed <= 2 {
            let delta = raw-previous
            let horizontal = hypot(delta.x,delta.z)
            let vertical = abs(delta.y)
            // Walking/running and arm motion must remain possible. Detect only
            // physically implausible steps; longer gaps are left for GPS recovery.
            let hLimit = max(turning ? 0.85 : 1.0,5.5*elapsed+0.25)
            let vLimit = max(0.65,3.0*elapsed+0.2)
            var compensatedRotation=false
            // Detect abrupt pure world-yaw jumps EVEN at the AR origin.
            // Subtract measured physical rotation first, then retain the
            // conservative rate bound as a second check against false rebases.
            if gravityFusionTest,normal,gravityLastNormal,elapsed<=0.075,elapsed>=0.005,
               let prior=stableRotationPrevious {
                let gyro=gravityGyroHistory.filter{$0.time>=stableRawTime-0.035 && $0.time<=frame.timestamp+0.035}
                if let first=gyro.first,let last=gyro.last,
                   let m=GravityOrientationMath.gyroResidual(previous:prior,current:rotation,
                       start:stableRawTime,end:frame.timestamp,samples:gyro),
                   let yaw=GravityOrientationMath.yaw(m),
                   abs(yaw)>8 * .pi/180 {
                    let bound=(gyro.map{$0.rate}.max() ?? .infinity)*(elapsed+0.02)
                    let gaps = zip(gyro.dropFirst(),gyro).map { $0.0.time-$0.1.time }
                    let tilt = simd_length(m.columns.1-GravityOrientationMath.up)
                    if walkRebase(elapsed,first.time-stableRawTime,last.time-stableRawTime,
                                  gaps.max() ?? .infinity,gyro.map{$0.rate}.max() ?? .infinity,yaw,tilt) != 0 {
                        stableShift=GravityOrientationMath.rebaseShift(previous:previous,current:raw,shift:stableShift,yaw:yaw)
                        gravityFrameYaw=gravityAngle(gravityFrameYaw+yaw)
                        gravityRebaseCount+=1;compensatedRotation=true
                        logEvent("GRAVITY matrix rebase n=\(gravityRebaseCount) yawDeg=\(yaw*180/Double.pi) frameYawDeg=\(gravityFrameYaw*180/Double.pi) displacement=\(horizontal) gyroBoundDeg=\(bound*180/Double.pi)")
                    }
                }
            }
            if compensatedRotation || horizontal>hLimit || vertical>vLimit {
                if !compensatedRotation { stableShift += delta }
                stableJumpCount += 1
                fusionPairs.removeAll();fusionPoses.removeAll();fusionVotes.removeAll()
                fusionFitSpan = 0;fusionFitRMS = nil;fusionScaleDiagnostic = nil
                stablePause(frame,reason:compensatedRotation ? "Поворот ARKit" : "Скачок ARKit")
                logEvent("STABLE jump n=\(stableJumpCount) rawDelta=\(delta) dt=\(elapsed) hLimit=\(hLimit) vLimit=\(vLimit) turnDegS=\(stableTurnRate) shift=\(stableShift) raw=\(raw) tracking=\(frame.camera.trackingState) compensatedRotation=\(compensatedRotation)")
                stableLastJumpLog = frame.timestamp
            }
        } else if stableRawPrevious != nil,elapsed > 2 {
            fusionPairs.removeAll();fusionPoses.removeAll();fusionVotes.removeAll()
            stablePause(frame,reason:"Перерыв трекинга")
            logEvent("STABLE frame gap=\(elapsed); GPS recovery without assuming zero physical movement")
        }
        // After reset, a notAvailable frame can still report the last pose of
        // the previous session. Only start measuring jumps at normal tracking.
        // Later interruptions within this session still need continuity.
        if !gravityFusionTest || normal || stableRawPrevious != nil {
            stableRawPrevious = raw;stableRawTime = frame.timestamp;stableRotationPrevious = rotation
        }
        if !normal { stablePause(frame,reason:"ARKit ограничен") }
        else if turning && !gravityFusionTest { stablePause(frame,reason:"Резкий поворот") }
        else if stablePaused && frame.timestamp >= stableResumeAt {
            stablePaused = false
            fusionPoses.removeAll()
            fusionLastFrame = 0
            fusionLastTarget = 0
            fusionState = "GPS · восстановление"
            logEvent("STABLE resume shift=\(stableShift) jumps=\(stableJumpCount)")
        }
        if gravityFusionTest {
            gravityLastNormal=normal
            updateGravityNorth(frame,normal:normal)
        }
        return gravityFusionTest ? gravityRawToContinuous(raw) : raw-stableShift
    }
    private var facadePoints:[String:CLLocationCoordinate2D] = [:]
    private var showFacades = true
    private func markerPoint(_ place:FieldPlace) -> CLLocationCoordinate2D {
        if gravityFusionTest && showFacades,let c = facadePoints[place._id] { return c }
        return CLLocationCoordinate2D(latitude:place.lat,longitude:place.lon)
    }
    private func editFacade(_ place:FieldPlace) {
        let picker = FacadePicker()
        picker.title = place.title
        picker.original = CLLocationCoordinate2D(latitude:place.lat,longitude:place.lon)
        picker.saved = facadePoints[place._id]
        picker.onSave = { [weak self] point in
            guard let self = self else { return }
            self.facadePoints[place._id] = point
            let key = "arFacade.v1."+place._id
            if let c = point {
                UserDefaults.standard.set([c.latitude,c.longitude],forKey:key)
                self.showFacades = true
            } else { UserDefaults.standard.removeObject(forKey:key) }
            self.obstruction.removeAll()
            self.labChanged("facade id=\(place._id) point=\(String(describing:point))")
        }
        let nav = UINavigationController(rootViewController:picker)
        nav.modalPresentationStyle = .pageSheet
        present(nav,animated:true)
    }
    func rebuildLabMenus() {
        let positionTitle = cityActive ? "Город" : labPositionNames[labPosition]
        labPositionButton.setTitle("Позиция: "+positionTitle+" ▾",for:.normal)
        labNorthButton.setTitle("Север: "+labNorthNames[labNorth]+" ▾",for:.normal)
        var positions:[UIAction] = (0...2).map { i in
            UIAction(title:self.labPositionNames[i],state:i == self.labPosition ? .on : .off) { [weak self] _ in
                guard let self = self else { return }
                if i == 2 && self.labManualPosition == nil { self.labEnterPosition();return }
                if i != self.labPosition {
                    self.labManualYaw = nil
                    if self.labNorth == 4 { self.labNorth = 0 }
                }
                self.labPosition = i;self.labChanged("position")
            }
        }
        positions.insert(UIAction(title:"Номера домов · OSM",state:showNumbers ? .on : .off) { [weak self] _ in
            guard let self=self else {return}
            self.showNumbers.toggle()
            self.clearNumbers()
            self.rebuildLabMenus()
        },at:0)
        positions.insert(UIAction(title:"Тестовые заведения",state:showShops ? .on : .off) { [weak self] _ in
            guard let self=self else {return}
            self.showShops.toggle()
            self.clearNumbers()
            self.rebuildLabMenus()
        },at:0)
        positions.append(UIAction(title:"Задать координаты вручную…"){ [weak self] _ in self?.labEnterPosition() })
        for enabled in [true,false] {
            let title = enabled ? "Город · автофиксация" : "Fusion · живое сравнение"
            positions.append(UIAction(title:title,state:labPosition == 0 && labNorth == 0 && cityEnabled == enabled ? .on : .off) { [weak self] _ in
                guard let self = self else { return }
                self.cityEnabled = enabled
                self.labPosition = 0
                self.labNorth = 0
                self.labChanged("city")
            })
        }
        positions.append(UIAction(title:"Поворот вокруг старта",state:showLaunchTurn ? .on : .off) { [weak self] _ in
            guard let self = self else { return }
            self.showLaunchTurn.toggle()
            self.obstruction.removeAll()
            self.labChanged("pivot enabled=\(self.showLaunchTurn)")
        })
        positions.append(UIAction(title:"Физические таблички",state:physicalSigns ? .on : .off) { [weak self] _ in
            guard let self = self else { return }
            self.physicalSigns.toggle()
            self.obstruction.removeAll()
            self.rebuildLabMenus()
            self.logEvent("STREET physical=\(self.physicalSigns)")
        })
        for place in fieldPlaces {
            positions.append(UIAction(title:"Фасад · "+place.title) { [weak self] _ in self?.editFacade(place) })
        }
        if !facadePoints.isEmpty {
            positions.append(UIAction(title:"Показывать точки фасадов",state:showFacades ? .on : .off) { [weak self] _ in
                guard let self = self else { return }
                self.showFacades.toggle()
                self.obstruction.removeAll()
                self.labChanged("facades=\(self.showFacades)")
            })
        }
        labPositionButton.menu = UIMenu(title:"Источник позиции",children:positions)
        var north:[UIAction] = (0...4).map { i in
            UIAction(title:self.labNorthNames[i],attributes:(i == 4 && self.labManualYaw == nil) ? .disabled : [],state:i == self.labNorth ? .on : .off) { [weak self] _ in
                guard let self = self else { return }
                self.labNorth = i;self.labChanged("north")
            }
        }
        if pendingSight == nil {
            north.append(UIAction(title:"Прицел → угол на карте"){ [weak self] _ in self?.takeSight(false) })
            north.append(UIAction(title:"Три ориентира · замер \(sights.count+1)/3"){ [weak self] _ in self?.takeSight(true) })
        }
        if pendingSight != nil || !sights.isEmpty {
            north.append(UIAction(title:"Отменить замеры"){ [weak self] _ in
                self?.cancelSights();self?.rebuildLabMenus()
            })
        }
        north.append(UIAction(title:"Прицел → КБ"){ [weak self] _ in self?.labAimNorth("6b2a5fc73a133954defb76e2") })
        north.append(UIAction(title:"Прицел → Ростикс"){ [weak self] _ in self?.labAimNorth("6b2a5e0c3a133954defb76e1") })
        north.append(UIAction(title:"Сброс сравнения (Fusion + Fusion)"){ [weak self] _ in
            guard let self = self else { return }
            self.labManualYaw = nil;self.labPosition = 0;self.labNorth = 0;self.labChanged("baseline")
        })
        labNorthButton.menu = UIMenu(title:"Источник севера",children:north)
    }
    func labChanged(_ reason:String) {
        endGuide()
        cancelSights()
        logEvent("LAB switch reason=\(reason) position=\(labPositionNames[labPosition]) north=\(labNorthNames[labNorth])")
        rebuildLabMenus();refresh()
        if let frame = validARFrame(),gravityFusionTest {
            let t = frame.camera.transform.columns.3
            renderStableFusion(frame,camera:gravityRawToContinuous(SIMD3<Double>(Double(t.x),Double(t.y),Double(t.z))))
            updateLabMap(frame,record:true)
        }
    }
    func labMessage(_ message:String) {
        let alert = UIAlertController(title:"Gravity Fusion Lab",message:message,preferredStyle:.alert)
        alert.addAction(UIAlertAction(title:"OK",style:.default))
        present(alert,animated:true)
    }
    func labCoordinate(_ geo:SIMD2<Double>) -> CLLocationCoordinate2D? {
        guard let origin = fusionOrigin else { return nil }
        let k = 111320*cos(origin.latitude * .pi/180)
        guard abs(k)>1 else { return nil }
        return CLLocationCoordinate2D(latitude:origin.latitude-geo.y/111132,longitude:origin.longitude+geo.x/k)
    }
    func labEnterPosition() {
        guard gravityFusionTest,gravityPositionReady,let frame = validARFrame() else { labMessage("Дождитесь начальной привязки GPS и AR.");return }
        let t = frame.camera.transform.columns.3
        let p = gravityRawToContinuous(SIMD3<Double>(Double(t.x),Double(t.y),Double(t.z)))
        let geo = fusionRotate(SIMD2<Double>(p.x,p.z)-fusionOffset,-fusionYaw)
        let initial = labManualPosition?.coordinate ?? labCoordinate(geo) ?? fix?.coordinate
        let alert = UIAlertController(title:"Ручная позиция телефона",message:"Введите точные координаты текущей физической точки. До подтверждения не перемещайтесь. Предзаполненные координаты — оценка, не эталон.",preferredStyle:.alert)
        alert.addTextField { field in
            field.placeholder = "Широта";field.keyboardType = .numbersAndPunctuation
            field.text = initial.map{String(format:"%.7f",$0.latitude)}
        }
        alert.addTextField { field in
            field.placeholder = "Долгота";field.keyboardType = .numbersAndPunctuation
            field.text = initial.map{String(format:"%.7f",$0.longitude)}
        }
        alert.addAction(UIAlertAction(title:"Отмена",style:.cancel))
        alert.addAction(UIAlertAction(title:"Зафиксировать",style:.default){ [weak self,weak alert] _ in
            guard let self = self,let fields = alert?.textFields,fields.count==2,
                  let a = self.number(fields[0]),let b = self.number(fields[1]),a.isFinite,b.isFinite,
                  CLLocationCoordinate2DIsValid(CLLocationCoordinate2D(latitude:a,longitude:b)),
                  let now = self.validARFrame(),self.gravityFusionTest,self.gravityPositionReady else {
                self?.logEvent("LAB manual position rejected: invalid coordinates or tracking")
                return
            }
            let t = now.camera.transform.columns.3
            let p = self.gravityRawToContinuous(SIMD3<Double>(Double(t.x),Double(t.y),Double(t.z)))
            self.labManualPosition = (CLLocationCoordinate2D(latitude:a,longitude:b),SIMD2<Double>(p.x,p.z))
            self.labMapReference = nil;self.labManualYaw = nil
            if self.labNorth == 4 { self.labNorth = 0 }
            self.labPosition = 2
            self.logEvent("LAB manual position lat=\(a) lon=\(b) ar=\(p)")
            self.labChanged("manual position")
        })
        present(alert,animated:true)
    }
    // Return the position reference in both coordinate systems, independently
    // of the chosen north source. Raw GPS is the last accepted time-matched fix.
    func labAnchor(_ camera:SIMD2<Double>) -> (geo:SIMD2<Double>,ar:SIMD2<Double>) {
        if cityActive && city.fixed != 0 {
            let pose = cityPose(validARFrame()?.timestamp ?? city.last)
            return (fusionRotate(camera-pose.1,-pose.0),camera)
        }
        if labPosition == 1,let pair = labLastGPS { return (pair.geo,pair.ar) }
        if labPosition == 2,let manual = labManualPosition { return (fusionGeo(manual.coordinate),manual.ar) }
        return (fusionRotate(camera-fusionOffset,-fusionYaw),camera)
    }
    func labTransform(_ frame:ARFrame,camera:SIMD2<Double>) -> (Double,SIMD2<Double>) {
        var yaw = fusionYaw
        var notes:[String] = []
        if labNorth == 1 { yaw = gravityFusionSeed ?? fusionYaw }
        if labNorth == 2 || labNorth == 3 {
            if stableTurnRate<65,let n=freshGravityNorth(frame),
               let value=labNorth==2 ? Optional(n.yaw) : n.wmm {
                labSensorYaw[labNorth]=value
                labSensorTime[labNorth]=n.time
            }
            if let value = labSensorYaw[labNorth] {
                yaw = value
                if frame.timestamp-(labSensorTime[labNorth] ?? 0)>1 { notes.append("север: старый замер") }
            } else { notes.append("север: нет замера → Fusion") }
        }
        if labNorth == 4,let value = labManualYaw { yaw = value }
        let anchor = labAnchor(camera)
        var offset = labPosition == 0 && yaw == fusionYaw ? fusionOffset : anchor.ar-fusionRotate(anchor.geo,yaw)
        // A manual sighting defines a fixed transform, not a pivot following the user.
        if labNorth == 4, let saved = aimOffset { offset = saved }
        if labPosition == 1 {
            if let pair = labLastGPS {
                if frame.timestamp-pair.time>5 { notes.append("GPS: старый замер") }
            } else { notes.append("GPS: нет замера → Fusion") }
        }
        if cityActive && city.fixed != 0 {
            (yaw,offset) = cityPose(frame.timestamp)
            notes.append(cityLabel)
        }
        if cityActive,let s=scan,let lock=s.locked,let from=s.transition {
            let u=max(0.0,min(1.0,(frame.timestamp-from.time)/1.5))
            let f=u*u*(3-2*u)
            yaw=from.yaw+gravityAngle(lock.yaw-from.yaw)*f
            offset=from.offset+(lock.offset-from.offset)*f
            notes=["OSM"]
        }
        labDisplayYaw = yaw;labDisplayOffset = offset
        labDisplayNote = notes.joined(separator:" · ")
        return (yaw,offset)
    }
    // Keep the coach separate from positioning. The user can ignore it,
    // dismiss it, or opt into exactly the same manual sight as the venue menu.
    private let guide = OrientationGuide(frame: .zero)
    private let halo = AimHalo(frame: .zero)
    private var guideClock: Timer?
    // Gravity is available even when the camera sees only a tabletop.
    private var faceUp: Bool {
        guard let sample = motion.deviceMotion,
              abs(ProcessInfo.processInfo.systemUptime-sample.timestamp) < 0.5 else { return false }
        return sample.gravity.z < -0.90
    }

    // Geographic preview only. Never manufacture an AR pose for a GPS fix.
    private var nearbyPreview: String {
        guard let f = fix, (-0.5...12).contains(-f.timestamp.timeIntervalSinceNow),
              f.horizontalAccuracy > 0, f.horizontalAccuracy <= 35 else {
            return "Ждём свежие координаты GPS"
        }
        var nearby: [(Double, String)] = []
        for place in fieldPlaces {
            let c = markerPoint(place)
            let d = f.distance(from: CLLocation(latitude: c.latitude, longitude: c.longitude))
            if d <= 200 {
                let name = place._id == "6b2a5fc73a133954defb76e2" ? "КБ" : place.title
                nearby.append((d, "\(name) ≈ \(Int(d.rounded())) м"))
            }
        }
        if nearby.isEmpty { return "В радиусе 200 м пока нет мест" }
        return nearby.sorted { $0.0 < $1.0 }.prefix(2).map { $0.1 }.joined(separator: " · ")
    }

    private var guideStart: TimeInterval = 0
    private var guideReady: TimeInterval?
    private var guideTarget: Venue?

    private func installGuide() {
        guide.onDismiss = { [weak self] in self?.endGuide() }
        guide.onSelect = { [weak self] in self?.acceptGuideTarget() }
        guide.translatesAutoresizingMaskIntoConstraints = false
        halo.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(guide)
        view.addSubview(halo)
        NSLayoutConstraint.activate([
            guide.topAnchor.constraint(equalTo: labMapBar.bottomAnchor, constant: 7),
            guide.leadingAnchor.constraint(equalTo: labMapBar.leadingAnchor),
            guide.trailingAnchor.constraint(equalTo: labMapBar.trailingAnchor),
            halo.centerXAnchor.constraint(equalTo: aim.centerXAnchor),
            halo.centerYAnchor.constraint(equalTo: aim.centerYAnchor),
            halo.widthAnchor.constraint(equalToConstant: 64),
            halo.heightAnchor.constraint(equalToConstant: 64)
        ])
    }

    private func endGuide() {
        houseWindow=nil
        if scan != nil || warmHouses != nil {
            warmHouses=nil
            logEvent("HOUSES end")
            scan=nil;testMenu()
            isoButton.isEnabled=true;refineButton.isEnabled=true
        }
        stopTilt("cancel")
        guideClock?.invalidate()
        guideClock = nil
        guideReady = nil
        guideTarget = nil
        guide.hide()
        halo.stop()
        locator.isHidden = gravityFusionTest && labMapMode.selectedSegmentIndex != 0
    }

    private func startGuide(afterClouds: Bool = false) {
        endGuide()
        guard gravityFusionTest, labMapMode.selectedSegmentIndex == 0 else { return }
        guideStart = ProcessInfo.processInfo.systemUptime
        locator.isHidden = true
        if afterClouds || faceUp { updateGuide() } else { guide.show(.opening) }
        guideClock = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] timer in
            guard let self = self else { timer.invalidate(); return }
            self.updateGuide()
        }
    }

    private func updateGuide() {
        let now = ProcessInfo.processInfo.systemUptime
        guard gravityFusionTest, cityActive, selectedVenue == nil, !arInterrupted,
              labMapMode.selectedSegmentIndex == 0, presentedViewController == nil else { endGuide(); return }
        if location.authorizationStatus == .denied || location.authorizationStatus == .restricted {
            guide.show(.denied)
            return
        }
        if faceUp {
            guideTarget = nil
            guideReady = nil
            guide.show(.lift(nearbyPreview))
            return
        }
        guard let frame = validARFrame(), now-frame.timestamp < 0.5,
              !stablePaused, gravityPositionReady else {
            guideTarget = nil
            if now-guideStart >= 2 {
                guide.show(.waiting(nearbyPreview))
            }
            return
        }
        if guideReady == nil {
            guideReady = now
            halo.pulse()
            // Only offer a separately marked, nearby reference. The centre
            // of a business on the map is not an entrance.
            if let f = fix {
                var best = Double.infinity
                for venue in venues {
                    // A marked point is at most 100 m from its catalogue centre.
                    let centre = CLLocation(latitude: venue.lat, longitude: venue.lon)
                    guard f.distance(from: centre) <= 220 else { continue }
                    if let d = guideRange(venue, from: f), d < best {
                        guideTarget = venue
                        best = d
                    }
                }
            }
        }
        if let venue = guideTarget, let f = fix, guideRange(venue, from: f) != nil {
            guard now-(guideReady ?? now) < 8 else { endGuide(); return }
            guide.show(.landmark(venue.title))
        } else {
            guideTarget = nil
            guard now-(guideReady ?? now) < 4 else { endGuide(); return }
            guide.show(.walk)
        }
    }

    private func guideRange(_ venue: Venue, from f: CLLocation) -> Double? {
        let (target, _, marked) = venue.destination
        let d = f.distance(from: CLLocation(latitude: target.latitude, longitude: target.longitude))
        return mapCanSuggestLandmark(marked ? 1 : 0, -f.timestamp.timeIntervalSinceNow,
                                     f.horizontalAccuracy, d) != 0 ? d : nil
    }

    private func acceptGuideTarget() {
        guard let target = guideTarget, let f = fix, let d = guideRange(target, from: f),
              cityActive, gravityPositionReady, !stablePaused, let frame = validARFrame(),
              ProcessInfo.processInfo.systemUptime-frame.timestamp < 0.5,
              venues.contains(where: { $0._id == target._id && $0.destination.2 &&
                  $0.destination.0.latitude == target.destination.0.latitude &&
                  $0.destination.0.longitude == target.destination.0.longitude }) else {
            endGuide()
            return
        }
        cancelSights()
        venueTriple = false
        showVenue(target, distance: d, allowTriple: false)
    }

    private func showVenue(_ v: Venue, distance: Double, allowTriple: Bool) {
        selectedVenue = v
        labMapMode.selectedSegmentIndex = 0
        labMapChanged()
        refineButton.isHidden = true
        venueHint.isHidden = false
        venueActions.isHidden = false
        venueHint.text = "\(v.title) · ~\(Int(distance)) м · наведите прицел на \(v.destination.1)"
        venueActions.arrangedSubviews[1].isHidden = venueTriple || !allowTriple
        halo.pulse()
    }

    private func showSightConfirmation() {
        endGuide()
        guard labMapMode.selectedSegmentIndex == 0 else { return }
        locator.isHidden = true
        guide.show(.applied)
        halo.pulse()
        guideClock = Timer.scheduledTimer(withTimeInterval: 2, repeats: false) { [weak self] _ in
            self?.endGuide()
        }
    }

    private struct Venue: Decodable {
        let _id:String, title:String, lat:Double, lon:Double
        var type:String?
        var enabled:Bool?
        struct Target:Decodable { let lat:Double,lon:Double; var hint:String? }
        var arLandmark:Target?
        var center:CLLocationCoordinate2D { CLLocationCoordinate2D(latitude:lat,longitude:lon) }
        var key:String { "landmark.v1."+_id }
        var destination:(CLLocationCoordinate2D,String,Bool) {
            var target = arLandmark
            if let pair = UserDefaults.standard.array(forKey:key) as? [Double],pair.count == 2 {
                target = Target(lat:pair[0],lon:pair[1],hint:"центр входа")
            }
            if let t = target {
                let c = CLLocationCoordinate2D(latitude:t.lat,longitude:t.lon)
                if CLLocationCoordinate2DIsValid(c), CLLocation(latitude:t.lat,longitude:t.lon).distance(from:CLLocation(latitude:lat,longitude:lon))<100 {
                    return (c,t.hint ?? "центр входа",true)
                }
            }
            return (center,"центр заведения · примерно по маркеру карты",false)
        }
    }
    private var venues:[Venue] = []
    private var selectedVenue:Venue?
    private var editingEntrance = false
    private var venueTriple = false
    private final class WarmHouses {
        var cloud=[SIMD3<Int>:SIMD3<Double>]()
        var last = -Double.infinity
        var first:Double?
        var jumps = -1,pauses = -1
        var sweep=FacadeSweep()
    }
    private var warmHouses:WarmHouses?
    private var houseWindow:HouseWindow?
    private func armHouseWindow() {
        let w=HouseWindow(ProcessInfo.processInfo.systemUptime)
        houseWindow=w
        // Frame delivery may stop altogether. Never cancel a later manual search.
        DispatchQueue.main.asyncAfter(deadline:.now()+30) { [weak self] in
            guard let self=self,self.houseWindow === w,self.scan?.locked == nil else {return}
            self.houseTimeout(w)
        }
    }
    private func houseTimeout(_ w:HouseWindow) {
        let reason=scan?.message ?? (w.recovering ? "tracking" : "preparation")
        logEvent("HOUSES fallback losses=\(w.losses) reason=\(reason)")
        endGuide()
        guide.show(.tilt("Остался Fusion","За 30 с дома не подтверждены. Сохраните «Экспорт лога»."))
    }
    // v10.10: user requested 100 m horizontal range and 30 m vertical height
    // relative to the camera. ARKit coordinates are metric, not screen perspective.
    // Keep 1x1x1 m voxel deduplication; retain the lower height and near-range gates.
    // The HOUSES range log separates newly allowed distant/high points from old coverage.
    // No plane extraction or heading/acceptance changes in this isolated experiment.
    private func collectHouses(_ frame:ARFrame,_ camera:SIMD3<Double>,_ points:inout [SIMD3<Int>:SIMD3<Double>]) {
        guard let cloud=frame.rawFeaturePoints else {return}
        for raw in cloud.points.prefix(900) {
            let v=gravityRawToContinuous(SIMD3<Double>(Double(raw.x),Double(raw.y),Double(raw.z)))
            let d=v-camera
            guard d.y > -0.5,d.y<=30,hypot(d.x,d.z)>3,hypot(d.x,d.z)<=100 else {continue}
            let key=SIMD3<Int>(Int(floor(v.x)),Int(floor(v.y)),Int(floor(v.z)))
            if points.count<1600 {points[key]=v}
        }
    }
    private func prepareHouses(_ frame:ARFrame) {
        guard let warm=warmHouses,let w=houseWindow else {return}
        let t=frame.timestamp
        guard t-warm.last>=0.2 else {return}
        warm.last=t
        guard cityActive,labMapMode.selectedSegmentIndex==0,!arInterrupted else {
            endGuide()
            startGuide()
            return
        }
        let bearing=localCameraBearing(frame)
        if warm.jumps != stableJumpCount || warm.pauses != stablePauseCount {
            warm.cloud.removeAll()
            warm.first=nil
            warm.sweep=FacadeSweep()
            warm.jumps=stableJumpCount;warm.pauses=stablePauseCount
        }
        guard case .normal=frame.camera.trackingState,!stablePaused,let yaw=bearing else {
            warm.sweep.record(nil)
            cloudTransition?.sweep(warm.sweep,level:bearing != nil,tracking:false)
            if cloudTransition?.active != true {
                guide.show(.tilt(w.recovering ? "Пауза · \(w.seconds(t)) с" : "Подготовка AR",bearing == nil ? "Поднимите камеру к домам" : "Держите телефон спокойно"))
            }
            return
        }
        if warm.first==nil {warm.first=t}
        warm.sweep.record(yaw)
        cloudTransition?.sweep(warm.sweep,level:true,tracking:true)
        if gravityPositionReady,gravityFusionSeed != nil,let gps=labLastGPS,t-gps.time<12,
           (!w.recovering || gps.time>=stableMinFixTime),let origin=fusionOrigin {
            let north=w.recovering ? fusionYaw : (labDisplayYaw ?? fusionYaw)
            let ref=gps.ar-fusionRotate(gps.geo,north)
            let s=HouseScan(t,stableJumpCount,stablePauseCount,ref,north)
            s.checked=max(t-4,warm.first ?? t)
            s.cloud=warm.cloud
            s.sweep=warm.sweep
            warmHouses=nil
            scan=s
            if w.recovering {
                w.resume()
                logEvent("HOUSES resume remaining=\(w.seconds(t)) losses=\(w.losses)")
            }
            logEvent("HOUSES start lat=\(origin.latitude) lon=\(origin.longitude) gps=\(gps.geo) acc=\(gps.accuracy) yaw=\(north) ref=\(ref) auto=1 prePoints=\(s.cloud.count) sweep=\(s.sweep.degrees) clouds=\(cloudTransition?.active == true)")
            return
        }
        let a=frame.camera.transform.columns.3
        collectHouses(frame,gravityRawToContinuous(SIMD3<Double>(Double(a.x),Double(a.y),Double(a.z))),&warm.cloud)
        if cloudTransition?.active != true {
            guide.show(.tilt("Ждём привязку · \(warm.cloud.count) точек",warm.sweep.progress<1 ? "Медленно проведите камерой слева направо" : "Держите фасады в кадре"))
        }
    }
    private final class HouseScan {
        var sweep=FacadeSweep()
        let start:Double
        let jumps:Int
        let pauses:Int
        let reference:SIMD2<Double>
        let north:Double
        var last = -Double.infinity
        var checked:Double
        var busy=false
        var cloud=[SIMD3<Int>:SIMD3<Double>]()
        var previous:(result:HouseResult,time:Double)?
        var locked:(yaw:Double,offset:SIMD2<Double>)?
        var transition:(time:Double,yaw:Double,offset:SIMD2<Double>)?
        var message="Снимите угол дома и соседний дом"
        init(_ t:Double,_ j:Int,_ p:Int,_ ref:SIMD2<Double>,_ y:Double){
            start=t;checked=t;jumps=j;pauses=p;reference=ref;north=y
        }
    }
    private var scan:HouseScan?
    private func testMenu() {
        tiltButton.setTitle("Тесты",for:.normal)
        tiltButton.menu=UIMenu(children:[
            UIAction(title:"Дома · GPS + OSM",image:UIImage(systemName:"building.2")) { [weak self] _ in self?.beginHouses() },
            UIAction(title:"Наклон") { [weak self] _ in self?.toggleTilt() }
        ])
        tiltButton.showsMenuAsPrimaryAction=true
    }
    @objc private func cancelTest() {
        if scan != nil || trial != nil || warmHouses != nil { endGuide() }
    }
    private func testControls() {
        tiltButton.showsMenuAsPrimaryAction=false
        tiltButton.menu=nil
        tiltButton.setTitle("Стоп",for:.normal)
        isoButton.isEnabled=false;refineButton.isEnabled=false
        locator.isHidden=true
        view.bringSubviewToFront(guide)
    }
    private func beginHouses() {
        guard gravityFusionTest,cityActive,labMapMode.selectedSegmentIndex==0,
              isoPanel.isHidden,selectedVenue==nil,gravityPositionReady,!stablePaused,
              let frame=validARFrame(),case .normal=frame.camera.trackingState,
              let gps=labLastGPS,frame.timestamp-gps.time<12,let origin=fusionOrigin else {
            labMessage("Выберите AR и режим «Город». Дождитесь GPS, баблов и стабильной камеры.")
            return
        }
        let north=labDisplayYaw ?? fusionYaw
        let ref=gps.ar-fusionRotate(gps.geo,north)
        endGuide()
        armHouseWindow()
        scan=HouseScan(frame.timestamp,stableJumpCount,stablePauseCount,ref,north)
        testControls()
        guide.show(.tilt("Дома · 30 с","Покажите угол дома и соседнее здание. Медленно пройдите несколько метров по тротуару."))
        logEvent("HOUSES start lat=\(origin.latitude) lon=\(origin.longitude) gps=\(gps.geo) acc=\(gps.accuracy) yaw=\(north) ref=\(ref)")
    }
    private func houseFrame(_ frame:ARFrame) {
        guard let w=houseWindow else {return}
        let t=frame.timestamp
        guard cityActive,labMapMode.selectedSegmentIndex==0,!arInterrupted else {endGuide();return}
        if scan?.locked == nil && w.seconds(ProcessInfo.processInfo.systemUptime)==0 {
            houseTimeout(w)
            return
        }
        prepareHouses(frame)
        guard let s=scan else {return}
        // Invalidate pending matches even on a single bad frame between samples.
        guard !stablePaused,s.jumps==stableJumpCount,s.pauses==stablePauseCount,
              case .normal=frame.camera.trackingState,let origin=fusionOrigin else {
            w.pause()
            logEvent("HOUSES pause remaining=\(w.seconds(t)) state=\(frame.camera.trackingState) paused=\(stablePaused) jumps=\(stableJumpCount) pauses=\(stablePauseCount) locked=\(s.locked != nil)")
            scan=nil
            if w.seconds(t)==0 {endGuide();return}
            warmHouses=WarmHouses()
            guide.show(.tilt("Пауза · \(w.seconds(t)) с","Держите дома в кадре. Поиск продолжится автоматически."))
            return
        }
        guard s.locked == nil,t-s.last>=0.2 else {return}
        s.last=t
        let elapsed=t-s.start
        let a=frame.camera.transform.columns.3
        let camera=gravityRawToContinuous(SIMD3<Double>(Double(a.x),Double(a.y),Double(a.z)))
        let center=SIMD2<Double>(camera.x,camera.z)
        let bearing=localCameraBearing(frame)
        s.sweep.record(bearing)
        cloudTransition?.sweep(s.sweep,level:bearing != nil,tracking:true)
        collectHouses(frame,camera,&s.cloud)
        let prompt=elapsed<6 && s.sweep.progress<1 ? "Медленно проведите камерой слева направо." : elapsed<15 ? "Пройдите 3–5 м вдоль тротуара, держите дома в кадре." : "Снова покажите оба фасада. Двигайте камеру плавно."
        guide.show(.tilt("Дома · \(w.seconds(t)) с · \(s.cloud.count) точек",prompt+" "+s.message))
        guard !s.busy,w.shouldCheck(t-s.checked,s.cloud.count) else {return}
        let pts=s.cloud.values.compactMap { v -> HousePoint? in
            let d=v-camera
            guard hypot(d.x,d.z)<=100,d.y > -0.5,d.y<=30 else {return nil}
            return HousePoint(x:d.x,z:d.z,h:d.y)
        }.sorted { ($0.x,$0.z,$0.h)<($1.x,$1.z,$1.h) }
        // An early attempt must not delay the normal check if filtering removed points.
        guard w.shouldCheck(t-s.checked,pts.count) else {return}
        s.checked=t
        let nearCount=pts.filter{hypot($0.x,$0.z)<=48}.count
        let farCount=pts.count-nearCount
        let highCount=pts.filter{$0.h>24}.count
        logEvent("HOUSES range near48=\(nearCount) far48to100=\(farCount) high24to30=\(highCount) maxRange=\(pts.map{hypot($0.x,$0.z)}.max() ?? 0) maxHeight=\(pts.map{$0.h}.max() ?? 0)")
        guard pts.count>=32 else {
            s.message="Мало точек."
            logEvent("HOUSES sparse n=\(pts.count) t=\(elapsed)")
            return
        }
        let n=min(256,pts.count)
        let sample=(0..<n).map { pts[$0*pts.count/n] }
        let geo=fusionRotate(center-s.reference,-s.north)
        let lat=origin.latitude-geo.y/111132
        let lon=origin.longitude+geo.x/(111320*cos(origin.latitude * .pi/180))
        let north=s.north
        s.cloud.removeAll(keepingCapacity:true)
        s.busy=true
        let values=sample.map { String(format:"%.2f,%.2f,%.2f",$0.x,$0.z,$0.h) }.joined(separator:";")
        logEvent("HOUSES batch t=\(elapsed) lat=\(lat) lon=\(lon) center=\(center) sweep=\(s.sweep.degrees) points=\(values)")
        DispatchQueue.global(qos:.userInitiated).async {
            let r=Novgorod.shared.match(sample,lat,lon,north)
            DispatchQueue.main.async { [weak self] in
                guard let self=self,self.scan === s,self.houseWindow === w else {return}
                guard w.seconds(ProcessInfo.processInfo.systemUptime)>0 else {self.houseTimeout(w);return}
                s.busy=false
                self.logEvent("HOUSES fit t=\(elapsed) score=\(r.score) other=\(r.other) hits=\(r.count)/\(n) ids=\(r.first),\(r.second) dx=\(r.dx) dz=\(r.dz) yaw=\(r.yaw) valid=\(r.valid)")
                guard r.valid != 0 else {
                    s.message=r.second==0 ? "Нужны разные стены." : "Неоднозначно."
                    s.previous=nil
                    return
                }
                let here=geo+SIMD2<Double>(r.dx,r.dz)
                let offset=center-self.fusionRotate(here,r.yaw)
                if let prev=s.previous,t-prev.time<9 {
                    let p=prev.result
                    let same=(r.first==p.first && r.second==p.second)||(r.first==p.second && r.second==p.first)
                    if same && hypot(r.dx-p.dx,r.dz-p.dz)<=3 && abs(r.yaw-p.yaw)<0.06,
                       let current=self.validARFrame(),case .normal=current.camera.trackingState,current.timestamp-t<1,
                       !self.stablePaused,self.stableJumpCount==s.jumps,self.stablePauseCount==s.pauses {
                        let oldY=self.labDisplayYaw ?? self.fusionYaw
                        let oldO=self.labDisplayOffset ?? self.fusionOffset
                        s.transition=(current.timestamp,oldY,oldO)
                        s.locked=(r.yaw,offset)
                        self.logEvent("HOUSES locked oldYaw=\(oldY) oldOffset=\(oldO) yaw=\(r.yaw) offset=\(offset)")
                        self.guide.show(.tilt("OSM · привязка тестовая","Проверьте КБ. Нажмите «Экспорт лога». «Стоп» вернёт Fusion."))
                        return
                    }
                }
                s.previous=(r,t)
                s.message="Проверяем совпадение."
            }
        }
    }
    private let tiltButton=UIButton(type:.system)
    private var trial:TiltTrial?
    private var trialGyro=TrialGyro()
    private var tiltLast = -Double.infinity
    private var tiltPair:(t:Double,pose:TiltPose,cm:Double,field:Double,leveled:Double,accuracy:Int)?
    private var tiltJumps=0
    @objc private func toggleTilt() {
        if trial != nil { endGuide(); return }
        guard gravityFusionTest,labPosition==0,labNorth==0,labMapMode.selectedSegmentIndex==0,
              isoPanel.isHidden,selectedVenue==nil else {
            labMessage("Выберите AR и Fusion. Закройте тест A–D и ручное уточнение.")
            return
        }
        endGuide()
        trial=TiltTrial()
        tiltJumps=stableJumpCount
        testControls()
        guide.show(.tilt("Тест наклона","Ждём привязку. Держите телефон вертикально."))
        logEvent("TILT begin generation=\(arStartGeneration)")
    }
    private func stopTilt(_ reason:String) {
        guard let state=trial else {return}
        logEvent("TILT end reason=\(reason) stage=\(state.stage)")
        trial=nil
        testMenu()
        isoButton.isEnabled=true;refineButton.isEnabled=true
    }
    private func tiltSample(_ frame:ARFrame) {
        let t=frame.timestamp
        guard trial != nil || t-arRunAt<90 else {return}
        let a=frame.camera.transform
        func col(_ v:SIMD4<Float>)->SIMD3<Double> {SIMD3(Double(v.x),Double(v.y),Double(v.z))}
        let mat=simd_double3x3(columns:(col(a.columns.0),col(a.columns.1),col(a.columns.2)))
        let camera=GravityOrientationMath.yawMatrix(-gravityFrameYaw)*mat
        let pose=TiltPose(camera)
        if case .normal=frame.camera.trackingState,!stablePaused {trialGyro.anchor(camera,at:t)}
        guard t-tiltLast>=0.095 else {return}
        tiltLast=t
        let deg=180/Double.pi
        let north=(labDisplayYaw ?? fusionYaw)*deg
        let stage=trial?.stage ?? "passive"
        let frozen=trial?.frozen ?? north
        var kb=Double.nan
        if let node=fieldNodes["6b2a5fc73a133954defb76e2"] {
            let d=node.simdPosition-SIMD3<Float>(a.columns.3.x,a.columns.3.y,a.columns.3.z)
            if let local=localCameraBearing(frame),let bearing=horizontalBearing(north:Double(-d.z),east:Double(d.x)) {
                kb=signedDegrees(bearing-local)
            }
        }
        func fmt(_ v:Double?)->String {
            guard let x=v,x.isFinite else {return "nil"}
            return String(format:"%.4f",x)
        }
        let pair=tiltPair
        let gp=trialGyro.pose
        var line="TILT sample stage=\(stage) t=\(fmt(t)) ar=\(fmt(pose.yaw)) pitch=\(fmt(pose.pitch)) roll=\(fmt(pose.roll))"
        line+=" x=\(a.columns.3.x) y=\(a.columns.3.y) z=\(a.columns.3.z) rate=\(fmt(stableTurnRate)) paused=\(stablePaused) jumps=\(stableJumpCount)"
        line+=" gyroSegment=\(trialGyro.segment) gyroAge=\(fmt(t-trialGyro.time)) gyroYaw=\(fmt(gp?.yaw)) gyroPitch=\(fmt(gp?.pitch)) gyroRoll=\(fmt(gp?.roll))"
        line+=" cl=\(fmt(heading?.trueHeading)) clAcc=\(fmt(heading?.headingAccuracy)) clAge=\(fmt(heading.map{ -$0.timestamp.timeIntervalSinceNow }))"
        line+=" pairAge=\(fmt(pair.map{t-$0.t})) pairAR=\(fmt(pair?.pose.yaw)) pairPitch=\(fmt(pair?.pose.pitch)) pairRoll=\(fmt(pair?.pose.roll))"
        line+=" cmYaw=\(fmt(pair?.cm)) fieldYaw=\(fmt(pair?.field)) leveledYaw=\(fmt(pair?.leveled)) accuracy=\(pair?.accuracy ?? -1)"
        line+=" ready=\(gravityPositionReady) fusion=\(fmt(fusionYaw*deg)) display=\(fmt(north)) shadow=\(fmt(frozen)) kb=\(fmt(kb)) shadowKB=\(fmt(TiltPose.wrap(kb+frozen-north)))"
        logEvent(line)
        guard var state=trial else {return}
        if tiltJumps != stableJumpCount {
            stopTilt("jump");guide.show(.tilt("Скачок ARKit","Нажмите «Наклон», чтобы повторить."));return
        }
        guard case .normal=frame.camera.trackingState,!stablePaused,gravityPositionReady,
              gravityFusionSeed != nil,labDisplayYaw != nil else {
            state.pause();trial=state
            guide.show(.tilt("Ждём привязку","Держите телефон вертикально. В кадре нужен ориентир."));return
        }
        let passed=state.advance(pose,time:t,rate:stableTurnRate,north:north)
        trial=state
        if passed {logEvent("TILT pass step=\(stage) t=\(t) ar=\(pose.yaw) pitch=\(pose.pitch) roll=\(pose.roll) north=\(north)")}
        if state.completed {
            stopTilt("complete")
            guide.show(.tilt("Тест завершён","Нажмите «Экспорт лога» внизу экрана."));return
        }
        let detail=state.hold>0 && state.index != 0 ? "Замрите ещё \(Int(ceil(state.duration-state.hold))) с" : state.instruction(pose)
        guide.show(.tilt(state.title,detail))
    }
    private let isoButton = UIButton(type:.system)
    // Read-only experiment. Never write into the production pose or facade pins.
    private let isoPanel = UIStackView()
    private let isoHint = UILabel()
    private let isoAction = UIButton(type:.system)
    private let isoOther = UIButton(type:.system)
    private var isoHome: CLLocationCoordinate2D?
    private var isoLandmark: CLLocationCoordinate2D?
    private var isoControl: CLLocationCoordinate2D?
    private var isoAnchor: (p:SIMD2<Double>, yaw:Double, jumps:Int, rebases:Int)?
    private var isoNumber = 0
    private var isoGood = 0
    private var isoLastShot = -Double.infinity
    private let isoExport = UIButton(type:.system)
    private func isoNewSeries() {
        isoGood = 0
        isoLastShot = -Double.infinity
        isoExport.isHidden = true
    }

    private func setupIsolation() {
        isoPanel.axis = .vertical
        isoHint.font = .systemFont(ofSize:13,weight:.medium)
        isoHint.numberOfLines = 0
        isoPanel.spacing = 4
        isoHint.textColor = .white
        isoPanel.addArrangedSubview(isoHint)
        let buttons = UIStackView(arrangedSubviews:[isoAction,isoOther])
        buttons.distribution = .fillEqually
        buttons.spacing = 4
        for b in [isoAction,isoOther] {
            b.tintColor = .white
            b.titleLabel?.font = .boldSystemFont(ofSize:15)
            b.backgroundColor = .systemBlue
            b.heightAnchor.constraint(equalToConstant:40).isActive = true
        }
        isoAction.addTarget(self,action:#selector(isoNext),for:.touchUpInside)
        isoOther.addTarget(self,action:#selector(isoChooseControl),for:.touchUpInside)
        isoPanel.addArrangedSubview(buttons)
        isoExport.tintColor = .black
        isoExport.backgroundColor = .systemMint
        isoExport.titleLabel?.font = .boldSystemFont(ofSize:15)
        let exportHeight = isoExport.heightAnchor.constraint(equalToConstant:40)
        exportHeight.priority = .defaultHigh
        exportHeight.isActive = true
        isoExport.addTarget(self,action:#selector(exportLog),for:.touchUpInside)
        isoExport.isHidden = true
        isoPanel.addArrangedSubview(isoExport)
        isoPanel.isHidden = true
        labMapBar.addArrangedSubview(isoPanel)
    }
    private func isoReset() {
        isoNewSeries()
        isoButton.setTitle("Тест A–D",for:.normal)
        isoPanel.isHidden = true
        isoHome = nil
        isoLandmark = nil
        isoControl = nil
        isoAnchor = nil
        refineButton.isEnabled = true
    }
    private func isoPrompt() {
        isoOther.isHidden = isoAnchor == nil
        isoOther.setTitle(isoControl == nil ? "Другая точка" : "Вернуть КБ",for:.normal)
        if isoHome == nil {
            isoHint.text = "1/5 · Нажмите «Моя точка». Отметьте своё окно и оставайтесь на месте."
            isoAction.setTitle("Моя точка",for:.normal)
        } else if isoLandmark == nil {
            isoHint.text = "2/5 · Окно отмечено. Нажмите «Выбрать ориентир» и отметьте видимый угол здания вдали от КБ."
            isoAction.setTitle("Выбрать ориентир",for:.normal)
        } else if isoAnchor == nil {
            isoHint.text = "3/5 · Наведите + на тот же угол в камере. Замрите и нажмите «Зафиксировать направление»."
            isoAction.setTitle("Зафиксировать направление",for:.normal)
        } else {
            isoHint.text = isoControl == nil ? "4/5 · Наведите + на реальное место КБ и нажмите «Замер КБ». Если входа не видно, нажмите «Другая точка»." : "4/5 · Наведите + на второй угол в камере и нажмите «Замер угла». Оставайтесь у окна."
            isoAction.setTitle(isoControl == nil ? "Замер КБ" : "Замер угла",for:.normal)
        }
    }
    @objc private func isoToggle() {
        if !isoPanel.isHidden {
            logEvent("ISO end")
            isoReset()
            return
        }
        guard gravityFusionTest,labPosition == 0,labNorth == 0,selectedVenue == nil,
              labMapMode.selectedSegmentIndex == 0 else {
            labMessage("Выберите AR и Fusion для позиции и севера. Закройте ручное уточнение.")
            return
        }
        endGuide()
        isoReset()
        isoButton.setTitle("Закрыть",for:.normal)
        refineButton.isEnabled = false
        isoPanel.isHidden = false
        isoPrompt()
        isoNext()
    }
    private var isoKB: FieldPlace? { fieldPlaces.first { $0._id == "6b2a5fc73a133954defb76e2" } }
    private func isoPin(_ step:Int) {
        guard let start = isoHome ?? fix?.coordinate ?? isoKB.map({ markerPoint($0) }) else { return }
        let picker = FacadePicker()
        picker.original = start
        picker.title = ["Камера","Ориентир","Контроль"][step]
        picker.instructions = [
            "1/5 · Увеличьте карту. Подведите своё окно под крест и нажмите «Сохранить». Метка GPS приблизительна.",
            "2/5 · Подведите под крест видимый угол здания в 20–500 м, вдали от КБ. Запомните угол и нажмите «Сохранить».",
            "4/5 · Подведите под крест второй видимый угол, минимум в 15 м от первого. Нажмите «Сохранить»."
        ][step]
        let generation = arStartGeneration
        picker.onSave = { [weak self] value in
            guard let self = self,let point = value,!self.isoPanel.isHidden,self.arStartGeneration == generation else { return }
            func distance(_ c:CLLocationCoordinate2D)->Double {
                CLLocation(latitude:c.latitude,longitude:c.longitude).distance(from: CLLocation(latitude:point.latitude,longitude:point.longitude))
            }
            if step == 0 {
                self.isoHome = point
            } else {
                guard let home = self.isoHome,distance(home)>=20,distance(home)<=500 else {
                    self.isoHint.text = "Нужна точка в 20–500 м от камеры. Повторите выбор."
                    return
                }
                if step == 1 {
                    guard let kb = self.isoKB,distance(self.markerPoint(kb))>=15 else {
                        self.isoHint.text = "Для ориентира выберите угол хотя бы в 15 м от КБ."
                        return
                    }
                    self.isoLandmark = point
                } else {
                    guard let reference = self.isoLandmark,distance(reference)>=15 else {
                        self.isoHint.text = "Контроль должен быть хотя бы в 15 м от ориентира."
                        return
                    }
                    self.isoNewSeries()
                    self.isoControl = point
                }
            }
            self.logEvent("ISO pin step=\(step) lat=\(point.latitude) lon=\(point.longitude)")
            self.isoPrompt()
        }
        present(UINavigationController(rootViewController:picker),animated:true)
    }
    @objc private func isoChooseControl() {
        if isoControl != nil { isoNewSeries(); isoControl = nil; isoPrompt() }
        else { isoPin(2) }
    }
    @objc private func isoNext() {
        if isoHome == nil { isoPin(0);return }
        if isoLandmark == nil { isoPin(1);return }
        guard let frame = validARFrame(),!stablePaused,
              ProcessInfo.processInfo.systemUptime-frame.timestamp < 0.5,
              stableTurnRate < 12,labMapMode.selectedSegmentIndex == 0,
              labPosition == 0,labNorth == 0,localCameraBearing(frame) != nil else {
            isoHint.text = "Нужен режим AR, обе настройки Fusion и стабильная камера. Повторите замер."
            return
        }
        if frame.timestamp-isoLastShot < 2 {
            isoHint.text = "Уже записано \(isoGood) из 3. Подождите две секунды, снова наведите + на ту же точку и повторите замер."
            return
        }
        isoMeasure(frame,capture:true)
    }
    private func isoMeasure(_ frame:ARFrame,capture:Bool) {
        guard !isoPanel.isHidden, let home = isoHome, let ref = isoLandmark,
              let local = localCameraBearing(frame),!stablePaused,case .normal = frame.camera.trackingState else { return }
        let t = frame.camera.transform.columns.3
        let c = gravityRawToContinuous(SIMD3<Double>(Double(t.x),Double(t.y),Double(t.z)))
        let camera = SIMD2<Double>(c.x,c.z)
        let aimAngle = local*Double.pi/180-gravityFrameYaw
        func geo(_ point:CLLocationCoordinate2D)->IsoPoint {
            isoGeo(home.latitude,home.longitude,point.latitude,point.longitude)
        }
        if isoAnchor == nil && capture {
            let y = isoReference(geo(ref),aimAngle)
            isoAnchor = (camera,y,stableJumpCount,gravityRebaseCount)
            logEvent("ISO reference yawDeg=\(y*180/Double.pi) ar=\(camera) frame=\(frame.timestamp)")
            isoPrompt()
            return
        }
        guard let anchor = isoAnchor,let kb = isoKB else {
            if capture { isoHint.text = "Дождитесь загрузки мест и повторите замер." }
            return
        }
        guard anchor.jumps == stableJumpCount,anchor.rebases == gravityRebaseCount else {
            logEvent("ISO invalidated tracking discontinuity")
            isoNewSeries()
            isoAnchor = nil
            isoPrompt()
            isoHint.text = "Скачок AR. Вернитесь в исходную точку и повторите направление."
            return
        }
        let target = isoControl ?? markerPoint(kb)
        let goal = geo(target)
        let step = camera-anchor.p
        let autoYaw:Double? = gravityFusionSeed == nil ? nil : fusionYaw
        let age = fix.map { -$0.timestamp.timeIntervalSinceNow } ?? -1
        var gps: IsoPoint?
        if let f = fix, f.horizontalAccuracy > 0,age >= -0.5,age <= 4,CLLocationCoordinate2DIsValid(f.coordinate) {
            gps = geo(f.coordinate)
        }
        func ray(_ position:IsoPoint?,_ yaw:Double?)->IsoRay? {
            guard let pos = position,let y = yaw else { return nil }
            let r = isoRay(goal,pos,y,aimAngle)
            return r.degrees.isFinite ? r : nil
        }
        let a = ray(gps,autoYaw)
        let b = ray(autoYaw.map { isoMoved(step.x,step.y,$0) },autoYaw)
        let cc = ray(gps,anchor.yaw)
        let d = ray(isoMoved(step.x,step.y,anchor.yaw),anchor.yaw)
        var live:IsoRay?
        if gravityPositionReady,let y = labDisplayYaw,let offset = labDisplayOffset {
            let delta = fusionRotate(fusionGeo(target),y)+offset-camera
            live = isoRay(IsoPoint(x:delta.x,z:delta.y),IsoPoint(x:0,z:0),0,aimAngle)
        }
        func text(_ r:IsoRay?)->String {
            guard let r = r else { return "—" }
            return String(format:"%+.1f°",r.degrees)
        }
        let summary = "A \(text(a))   B \(text(b))   C \(text(cc))   D \(text(d))"
        if capture { isoNumber += 1 }
        let kind = isoControl == nil ? "KB" : "corner"
        var record = "ISO \(capture ? "SHOT" : "trace") n=\(isoNumber) target=\(kind) frame=\(frame.timestamp) arDelta=\(step) local=\(aimAngle) reference=\(anchor.yaw)"
        record += " fusion=\(String(describing:autoYaw)) display=\(String(describing:labDisplayYaw)) gpsAge=\(age) acc=\(fix?.horizontalAccuracy ?? -1) city=\(city.fixed) pausedCount=\(stablePauseCount)"
        record += " goal=\(goal.x),\(goal.z) gps=\(String(describing:gps))"
        for (name,value) in [("A",a),("B",b),("C",cc),("D",d),("live",live)] {
            if let r = value { record += " \(name)=\(r.degrees),\(r.range)" }
            else { record += " \(name)=NA" }
        }
        logEvent(record)
        if capture {
            let label = isoControl == nil ? "КБ" : "Угол"
            let button = isoControl == nil ? "Замер КБ" : "Замер угла"
            isoExport.isHidden = false
            isoExport.setTitle("Экспорт лога",for:.normal)
            guard a != nil, b != nil, cc != nil, d != nil else {
                let reason = gps == nil ? "Ждём свежий GPS" : "Ждём направление"
                isoHint.text = "\(reason). Сохранены частичные данные.\n\(summary)\nНаведите + на ту же точку и повторите «\(button)»."
                logEvent("ISO progress partial good=\(isoGood)")
                return
            }
            isoLastShot = frame.timestamp
            isoGood = min(3,isoGood+1)
            logEvent("ISO progress target=\(kind) good=\(isoGood)/3")
            let result = "\(label) · \(isoGood)/3 · Привязка \(text(live)) · + вправо\n\(summary)\n"
            if isoGood < 3 {
                isoHint.text = result + "Слегка отведите телефон, снова наведите + на ту же точку и через 2 секунды нажмите «\(button)»."
            } else {
                isoHint.text = result + "5/5 · Готово. Нажмите «Экспорт лога» и сохраните файл. " + (isoControl == nil ? "Для дополнительной проверки можно выбрать «Другая точка»." : "")
            }
        }
    }

    private let refineButton = UIButton(type:.system)
    private let venueHint = UILabel()
    private let venueActions = UIStackView()
    private func loadVenues(_ generation:Int) {
        venues = fieldPlaces.map { Venue(_id:$0._id,title:$0.title,lat:$0.lat,lon:$0.lon) }
        URLSession.shared.dataTask(with:URL(string:"https://pullup.website/api/objects")!) { [weak self] data,response,_ in
            guard let data = data,(response as? HTTPURLResponse)?.statusCode == 200,
                  let rows = try? JSONSerialization.jsonObject(with:data) as? [[String:Any]] else { return }
            let valid = rows.compactMap { row -> Venue? in
                guard let bytes = try? JSONSerialization.data(withJSONObject:row),
                      let v = try? JSONDecoder().decode(Venue.self,from:bytes),
                      v.enabled != false, v.type == "business", CLLocationCoordinate2DIsValid(v.center),
                      !v.title.isEmpty, !v.title.lowercased().hasPrefix("тестов") else { return nil }
                return v
            }
            DispatchQueue.main.async {
                guard let self = self,self.fieldGeneration == generation,self.gravityFusionTest else { return }
                if !valid.isEmpty { self.venues = valid }
                self.logEvent("LANDMARK catalog=\(self.venues.count)")
            }
        }.resume()
    }
    private func closeVenue() {
        halo.stop()
        if editingEntrance {
            labMap.picking = false
            labMap.pickButton.isEnabled = true
            labMap.pickButton.setTitle("Моя точка",for:.normal)
        }
        editingEntrance = false
        selectedVenue = nil
        venueHint.isHidden = true
        venueActions.isHidden = true
        refineButton.isHidden = false
    }
    @objc private func stopVenue() {
        cancelSights()
        rebuildLabMenus()
    }
    @objc private func chooseVenue() {
        endGuide()
        guard gravityPositionReady,let frame = validARFrame() else { labMessage("Дождитесь определения положения.");return }
        if selectedVenue == nil { cancelSights();venueTriple = false }
        let t = frame.camera.transform.columns.3
        let raw = gravityRawToContinuous(SIMD3<Double>(Double(t.x),Double(t.y),Double(t.z)))
        let p = SIMD2<Double>(raw.x,raw.z)
        let transform = labTransform(frame,camera:p)
        let here = fusionRotate(p-transform.1,-transform.0)
        var options:[(Venue,Double)] = []
        for v in venues {
            let target = fusionGeo(v.destination.0)
            let distance = fusionLength(target-here)
            if distance>10 && distance<=500 && !sights.contains(where:{fusionLength($0.point-target)<8}) {
                options.append((v,distance))
            }
        }
        options.sort {
            if $0.0.destination.2 != $1.0.destination.2 { return $0.0.destination.2 }
            return $0.1 < $1.1
        }
        let title = sights.isEmpty ? "Выберите видимое заведение" : "Ориентир \(sights.count+1) из 3"
        let menu = UIAlertController(title:title,message:options.isEmpty ? "Нет подходящих заведений в 10–500 м. Используйте углы зданий в меню «Север»." : "Цельтесь в реальный объект. Приблизительная точка может дать ошибку.",preferredStyle:.alert)
        for (v,d) in options.prefix(12) {
            let label = "\(v.title) · ~\(Int(d)) м" + (v.destination.2 ? " · ориентир" : " · примерно")
            menu.addAction(UIAlertAction(title:label,style:.default){ [weak self] _ in
                guard let self = self else { return }
                self.showVenue(v, distance: d, allowTriple: options.count >= 3)
            })
        }
        if let v = selectedVenue, sights.isEmpty {
            menu.addAction(UIAlertAction(title:"Отметить вход · "+v.title,style:.default){ [weak self] _ in
                guard let self = self else { return }
                self.editingEntrance = true
                self.labMapMode.selectedSegmentIndex = 1
                self.labMapChanged()
                if !self.labMap.satellite { self.labMap.toggleBackground() }
                self.labMap.picking = true
                self.labMap.pickButton.isEnabled = false
                self.labMap.pickButton.setTitle("Выберите вход",for:.normal)
                self.venueActions.isHidden = true
                self.venueHint.text = "Коснитесь входа в "+v.title+" на карте. Для отмены нажмите AR."
            })
            if UserDefaults.standard.object(forKey:v.key) != nil {
                menu.addAction(UIAlertAction(title:"Сбросить местный вход",style:.destructive){ [weak self] _ in
                    UserDefaults.standard.removeObject(forKey:v.key)
                    self?.stopVenue()
                })
            }
        }
        menu.addAction(UIAlertAction(title:"Отмена",style:.cancel){ [weak self] _ in self?.stopVenue() })
        present(menu,animated:true)
    }
    @objc private func startTripleVenue() { venueTriple = true; captureVenue() }
    @objc private func captureVenue() {
        guard let v = selectedVenue,gravityPositionReady, let frame = validARFrame(),
              case .normal = frame.camera.trackingState,!stablePaused,stableTurnRate<20,
              let local = localCameraBearing(frame) else { labMessage("Удерживайте телефон неподвижно.");return }
        let t = frame.camera.transform.columns.3
        let raw = gravityRawToContinuous(SIMD3<Double>(Double(t.x),Double(t.y),Double(t.z)))
        let p = SIMD2<Double>(raw.x,raw.z)
        let target = fusionGeo(v.destination.0)
        let angle = local*Double.pi/180-gravityFrameYaw
        let transform = labTransform(frame,camera:p)
        let here = fusionRotate(p-transform.1,-transform.0)
        let delta = target-here
        guard fusionLength(delta)>10 else { labMessage("Подойдите к другому ориентиру или отойдите дальше.");return }
        logEvent("LANDMARK id=\(v._id) exactTarget=\(v.destination.2) triple=\(venueTriple) angle=\(angle) target=\(target)")
        if venueTriple {
            if let first = sights.first,fusionLength(p-first.ray.camera)>0.75 {
                stopVenue();labMessage("Повторите три замера с одного места.");return
            }
            let ray = Sight(camera:p,angle:angle,triple:true)
            if sights.count<2 { sights.append((ray,target));chooseVenue();return }
            closeVenue()
            finishSight(ray,target)
            return
        }
        let yaw = gravityAngle(angle-atan2(delta.x,-delta.y))
        let correction = gravityAngle(yaw-transform.0)*180/Double.pi
        guard abs(correction)<65 else { labMessage("Слишком большой поворот. Проверьте выбранное заведение.");return }
        guard let coordinate = labCoordinate(here) else { return }
        labManualPosition = (coordinate,p)
        labManualYaw = yaw
        aimOffset = p-fusionRotate(here,yaw)
        labPosition = 2
        labNorth = 4
        labMapReference = nil
        labChanged("venue id=\(v._id) correction=\(correction)")
        showSightConfirmation()
    }
    private struct Sight {
        let camera: SIMD2<Double>
        let angle: Double
        let triple: Bool
    }
    private var pendingSight: Sight?
    private var sights: [(ray:Sight,point:SIMD2<Double>)] = []
    private func cancelSights() {
        closeVenue()
        sights.removeAll()
        if pendingSight != nil {
            pendingSight = nil
            labMap.picking = false
            labMap.pickButton.isEnabled = true
            labMap.pickButton.setTitle("Моя точка",for:.normal)
        }
    }
    private func takeSight(_ triple:Bool) {
        if selectedVenue != nil { stopVenue() }
        guard gravityPositionReady,let frame = validARFrame(),case .normal = frame.camera.trackingState,
              !stablePaused,let local = localCameraBearing(frame) else {
            labMessage("Дождитесь устойчивого трекинга.");return
        }
        if !triple && labPosition != 2 {
            labMessage("Сначала отметьте себя на карте кнопкой «Моя точка».");return
        }
        let t = frame.camera.transform.columns.3
        let raw = gravityRawToContinuous(SIMD3<Double>(Double(t.x),Double(t.y),Double(t.z)))
        let camera = SIMD2<Double>(raw.x,raw.z)
        if !triple { cancelSights() }
        if let first = sights.first, fusionLength(camera-first.ray.camera)>0.75 {
            cancelSights();rebuildLabMenus();labMessage("Замеры сброшены. Поворачивайтесь на месте.");return
        }
        pendingSight = Sight(camera:camera,angle:local*Double.pi/180-gravityFrameYaw,triple:triple)
        labMapMode.selectedSegmentIndex = 1
        labMapChanged()
        if !labMap.satellite { labMap.toggleBackground() }
        labMap.picking = true
        labMap.pickButton.isEnabled = false
        labMap.pickButton.setTitle("Укажите ориентир",for:.normal)
        rebuildLabMenus()
    }
    private func finishSight(_ ray:Sight,_ point:SIMD2<Double>) {
        pendingSight = nil
        labMap.pickButton.isEnabled = true
        labMapMode.selectedSegmentIndex = 0
        labMapChanged()
        defer { rebuildLabMenus() }
        let position:SIMD2<Double>, camera:SIMD2<Double>, yaw:Double
        if ray.triple {
            sights.append((ray,point))
            if sights.count<3 {
                labMessage("Сохранено \(sights.count) из 3. Оставаясь на месте, наведитесь на другой ориентир. Точки должны окружать вас. Снова откройте «Север».");return
            }
            let a = sights[0], b = sights[1]
            sights.removeAll()
            let q = sightPose(a.point.x,a.point.y,a.ray.angle,b.point.x,b.point.y,b.ray.angle,point.x,point.y,ray.angle)
            camera = a.ray.camera
            position = SIMD2<Double>(q.x,q.z)
            yaw = q.yaw
            guard q.valid != 0, fusionLength(position-fusionRotate(camera-fusionOffset,-fusionYaw))<50 else {
                labMessage("Решение ненадёжно. Выберите три разнесённых ориентира в разных направлениях.");return
            }
        } else {
            guard labPosition == 2,let manual = labManualPosition else { return }
            position = fusionGeo(manual.coordinate)
            camera = manual.ar
            let v = point-position
            guard fusionLength(camera-ray.camera)<0.75,fusionLength(v)>10 else {
                labMessage("Отметьте себя заново и выберите ориентир дальше 10 м.");return
            }
            yaw = gravityAngle(ray.angle-atan2(v.x,-v.y))
        }
        guard let coordinate = labCoordinate(position) else { return }
        let shift = fusionLength(position-fusionRotate(camera-fusionOffset,-fusionYaw))
        let delta = gravityAngle(yaw-fusionYaw)*180/Double.pi
        let generation = arStartGeneration
        let alert = UIAlertController(title:"Ручная привязка",message:String(format:"Относительно Fusion %.1f м, поворот %+.1f°. Ошибка выбора точки может сместить всю сцену.",shift,delta),preferredStyle:.alert)
        alert.addAction(UIAlertAction(title:"Отмена",style:.cancel))
        alert.addAction(UIAlertAction(title:"Применить",style:.default){ [weak self] _ in
            guard let self = self,self.arStartGeneration == generation,self.gravityPositionReady else { return }
            self.labManualPosition = (coordinate,camera)
            self.labPosition = 2
            self.labManualYaw = yaw
            self.aimOffset = camera-self.fusionRotate(position,yaw)
            self.labNorth = 4
            self.labMapReference = nil
            self.labChanged("sight triple=\(ray.triple) shift=\(shift) delta=\(delta)")
        })
        present(alert,animated:true)
    }
    func labAimNorth(_ id:String) {
        guard gravityFusionTest,gravityPositionReady,let frame = validARFrame(),
              let local = localCameraBearing(frame),let place = fieldPlaces.first(where:{$0._id==id}) else {
            labMessage("Дождитесь привязки и наведите центр камеры на заведение.");return
        }
        let t = frame.camera.transform.columns.3
        let raw = gravityRawToContinuous(SIMD3<Double>(Double(t.x),Double(t.y),Double(t.z)))
        let p = SIMD2<Double>(raw.x,raw.z)
        let anchor = labAnchor(p)
        let v = fusionGeo(markerPoint(place))-anchor.geo
        let radius = fusionLength(v)
        guard radius>5 else { labMessage("Для замера азимута отойдите минимум на 5 м.");return }
        // Solve |p-anchorAR + range*ray| = |targetGeo-anchorGeo|.
        // This keeps the position reference fixed even after moving from it.
        let localAngle = local*Double.pi/180-gravityFrameYaw
        let ray = SIMD2<Double>(sin(localAngle),-cos(localAngle))
        let delta = p-anchor.ar
        let dot = simd_dot(delta,ray)
        let discriminant = dot*dot+radius*radius-simd_dot(delta,delta)
        guard discriminant>=0 else { labMessage("Луч не пересекает возможное положение цели. Уточните позицию.");return }
        if -dot-sqrt(discriminant)>0 {
            labMessage("Возможны две точки на луче. Обновите позицию перед наведением.")
            return
        }
        let range = -dot+sqrt(discriminant)
        guard range>5 else { labMessage("Цель слишком близко или позади. Уточните позицию.");return }
        let w = delta+range*ray
        let value = gravityAngle(atan2(w.y,w.x)-atan2(v.y,v.x))
        aimOffset = anchor.ar-fusionRotate(anchor.geo,value)
        labManualYaw = value;labNorth = 4
        if labPosition == 2,let manual = labManualPosition {
            let refOffset = manual.ar-fusionRotate(fusionGeo(manual.coordinate),value)
            labMapReference = (value,refOffset,"ручная позиция + "+place.title)
            logEvent("MAP reference source=manual target=\(id) lat=\(manual.coordinate.latitude) lon=\(manual.coordinate.longitude) yaw=\(value*180/Double.pi) offset=\(refOffset)")
        }
        logEvent("LAB manual north target=\(id) positionSource=\(labPositionNames[labPosition]) anchorGeo=\(anchor.geo) range=\(range) localDeg=\(local) yawDeg=\(value*180/Double.pi) deltaDeg=\(gravityAngle(value-fusionYaw)*180/Double.pi)")
        labChanged("aim")
    }
    @objc func labMapChanged() {
        endGuide()
        let mode = gravityFusionTest ? labMapMode.selectedSegmentIndex : 0
        if mode != 1 && editingEntrance { closeVenue() }
        if mode != 1 && pendingSight != nil { cancelSights();rebuildLabMenus() }
        labMap.isHidden = mode==0
        labMapFullBottom?.isActive = false
        labMapMiniHeight?.isActive = false
        if mode==1 { labMapFullBottom?.isActive = true }
        else { labMapMiniHeight?.isActive = true }
        locator.isHidden = mode != 0
        if gravityFusionTest { view.bringSubviewToFront(labMapBar) }
        aim.isHidden = commercialMode || photoMode || (fieldTest && !gravityFusionTest) || mode==1
        if gravityFusionTest {
            logEvent("MAP view mode=\(mode) generation=\(arStartGeneration) noReset=true")
            if let frame = validARFrame() { updateLabMap(frame,record:true) }
        }
    }
    func labMapPick(_ coordinate:CLLocationCoordinate2D) {
        guard gravityFusionTest,gravityPositionReady,CLLocationCoordinate2DIsValid(coordinate),
              let frame = validARFrame() else { labMessage("Сначала дождитесь готовой AR-привязки.");return }
        let t = frame.camera.transform.columns.3
        let p = gravityRawToContinuous(SIMD3<Double>(Double(t.x),Double(t.y),Double(t.z)))
        if editingEntrance,let v = selectedVenue {
            closeVenue()
            labMapMode.selectedSegmentIndex = 0
            labMapChanged()
            guard fusionLength(fusionGeo(coordinate)-fusionGeo(v.center))<100 else {
                labMessage("Вход дальше 100 м от заведения. Проверьте точку.");return
            }
            UserDefaults.standard.set([coordinate.latitude,coordinate.longitude],forKey:v.key)
            labMessage("Вход сохранён на этом телефоне. Нажмите «Уточнить положение» и выберите "+v.title+".")
            return
        }
        if let ray = pendingSight { finishSight(ray,fusionGeo(coordinate));return }
        let latlon = String(format:"%.7f, %.7f",coordinate.latitude,coordinate.longitude)
        // Capture at the tap, not after dismissing the confirmation dialog.
        let generation = arStartGeneration
        let alert = UIAlertController(title:"Позиция телефона",message:"\(latlon)\nЭто ваша фактическая точка в момент нажатия? Не используйте приблизительную GPS-точку как точный эталон.",preferredStyle:.alert)
        alert.addAction(UIAlertAction(title:"Отмена",style:.cancel))
        alert.addAction(UIAlertAction(title:"Зафиксировать",style:.default){ [weak self] _ in
            guard let self = self,self.gravityFusionTest,self.arStartGeneration==generation,self.gravityPositionReady,self.validARFrame() != nil else { return }
            self.labManualPosition = (coordinate,SIMD2<Double>(p.x,p.z))
            self.labMapReference = nil;self.labManualYaw = nil
            if self.labNorth == 4 { self.labNorth = 0 }
            self.labPosition = 2
            self.logEvent("LAB manual position source=map lat=\(coordinate.latitude) lon=\(coordinate.longitude) ar=\(p)")
            self.labChanged("map position")
        })
        present(alert,animated:true)
    }
    func updateLabMap(_ frame:ARFrame,record:Bool) {
        guard gravityFusionTest,gravityPositionReady,let origin = fusionOrigin,
              let displayYaw = labDisplayYaw,let displayOffset = labDisplayOffset else { return }
        guard case .normal = frame.camera.trackingState else { return }
        if labMapInitial == nil {
            labMapInitial = (fusionYaw,fusionOffset)
            logEvent("MAP reference source=initial-not-ground-truth yaw=\(fusionYaw*180/Double.pi) offset=\(fusionOffset)")
        }
        guard let initial = labMapInitial else { return }
        let ref = labMapReference ?? (yaw:initial.yaw,offset:initial.offset,source:"старт · не эталон")
        let manualReference = labMapReference != nil
        let t = frame.camera.transform
        let p = gravityRawToContinuous(SIMD3<Double>(Double(t.columns.3.x),Double(t.columns.3.y),Double(t.columns.3.z)))
        let camera = SIMD2<Double>(p.x,p.z)
        func geo(_ ar:SIMD2<Double>,_ yaw:Double,_ offset:SIMD2<Double>) -> SIMD2<Double> {
            fusionRotate(ar-offset,-yaw)
        }
        let refCamera = geo(camera,ref.yaw,ref.offset)
        let fusionCamera = geo(camera,fusionYaw,fusionOffset)
        let displayCamera = geo(camera,displayYaw,displayOffset)
        var dots:[LabMapCanvas.Dot] = []
        var links:[LabMapCanvas.Line] = []
        var rays:[LabMapCanvas.Ray] = []
        var entries:[String] = []
        var errors:[String] = []
        let gpsPoint = fix.map{fusionGeo($0.coordinate)}
        if let gps = gpsPoint,let f = fix {
            let valid = f.horizontalAccuracy.isFinite && f.horizontalAccuracy>0
            let age = Date().timeIntervalSince(f.timestamp)
            dots.append(.init(point:gps,label:age>5 ? "GPS стар." : "GPS",color:.systemBlue,radius:valid ? min(300,f.horizontalAccuracy) : 0))
            entries.append("gpsAcc=\(f.horizontalAccuracy) gpsAge=\(age)")
        }
        dots.append(.init(point:fusionCamera,label:"F",color:.systemPurple,radius:0))
        if fusionLength(displayCamera-fusionCamera)>0.3 {
            dots.append(.init(point:displayCamera,label:"Выбр.",color:.systemCyan,radius:0))
        }
        dots.append(.init(point:refCamera,label:manualReference ? "Эт." : "Старт",color:.white,radius:0))
        if let manual = labManualPosition {
            dots.append(.init(point:fusionGeo(manual.coordinate),label:"Моя точка",color:.systemPink,radius:0))
        }
        if !labMap.isHidden {
            for pin in housePins.values {
                let shop=showShops ? pin.building.demoShop : nil
                let prefix=showNumbers ? pin.building.caption : ""
                let label=shop.map{(prefix.isEmpty ? "" : prefix+" · ")+$0.name} ?? prefix
                dots.append(.init(point:fusionGeo(pin.building.coordinate),label:label,color:shop == nil ? .systemTeal : .systemOrange,radius:0))
            }
        }
        for place in fieldPlaces {
            let target = fusionGeo(markerPoint(place))
            let title = place._id=="6b2a5fc73a133954defb76e2" ? "КБ" : "Ростикс"
            dots.append(.init(point:target,label:title,color:.systemGreen,radius:0))
            if let node = fieldNodes[place._id] {
                let w = node.simdWorldPosition
                let c = gravityRawToContinuous(SIMD3<Double>(Double(w.x),Double(w.y),Double(w.z)))
                let ar = SIMD2<Double>(c.x,c.z)
                let actual = geo(ar,ref.yaw,ref.offset)
                let inverse = geo(ar,displayYaw,displayOffset)
                let discrepancy = fusionLength(actual-target)
                let roundTrip = fusionLength(inverse-target)
                dots.append(.init(point:actual,label:"AR "+title,color:.systemOrange,radius:0))
                links.append(.init(from:target,to:actual,color:.systemOrange))
                errors.append(String(format:"%@ Δ %.1fм",title,discrepancy))
                entries.append("\(title) target=\(target) nodeRaw=\(w) refGeo=\(actual) deltaM=\(discrepancy) inverseM=\(roundTrip) hidden=\(node.isHidden)")
            }
        }
        if let local = localCameraBearing(frame) {
            let localDegrees = local-gravityFrameYaw*180/Double.pi
            let refHeading = wrapDegrees(localDegrees-ref.yaw*180/Double.pi)
            let fusionHeading = wrapDegrees(localDegrees-fusionYaw*180/Double.pi)
            let selectedHeading = wrapDegrees(localDegrees-displayYaw*180/Double.pi)
            rays.append(.init(start:refCamera,degrees:refHeading,color:.white))
            rays.append(.init(start:fusionCamera,degrees:fusionHeading,color:.systemPurple))
            if abs(signedDegrees(selectedHeading-fusionHeading))>0.3 || fusionLength(displayCamera-fusionCamera)>0.3 {
                rays.append(.init(start:displayCamera,degrees:selectedHeading,color:.systemCyan))
            }
            let (cm,wmm) = northEstimates(frame)
            if let cm = cm { rays.append(.init(start:refCamera,degrees:cm,color:.systemYellow)) }
            if let wmm = wmm { rays.append(.init(start:refCamera,degrees:wmm,color:.systemPink)) }
            entries.append("headingRef=\(refHeading) headingFusion=\(fusionHeading) headingSelected=\(selectedHeading) CM=\(String(describing:cm)) WMM=\(String(describing:wmm))")
        }
        if record {
            logEvent("MAP sample reference=\(ref.source) generation=\(arStartGeneration) origin=\(origin.latitude),\(origin.longitude) refYaw=\(ref.yaw*180/Double.pi) refOffset=\(ref.offset) refCamera=\(refCamera) fusionCamera=\(fusionCamera) displayCamera=\(displayCamera) "+entries.joined(separator:" | "))
        }
        if !labMap.isHidden && (record || frame.timestamp-labMapLastFrame>=0.15) {
            labMapLastFrame = frame.timestamp
            labMap.update(origin:origin,dots:dots,links:links,rays:rays,
                          summary:"\(ref.source) | "+errors.joined(separator:" · "),
                          hint:manualReference ? "Δ относительно ручной привязки" : "Δ относительно старта, не ошибка в мире")
        }
    }
    func labVisibility(_ frame:ARFrame) -> String {
        fieldPlaces.compactMap { place -> String? in
            guard let node = fieldNodes[place._id] else { return nil }
            let t = frame.camera.transform
            let local = simd_inverse(t)*SIMD4<Float>(node.simdPosition.x,node.simdPosition.y,node.simdPosition.z,1)
            let projected = scene.projectPoint(node.worldPosition)
            let point = CGPoint(x:CGFloat(projected.x),y:CGFloat(projected.y))
            let visible = !node.isHidden && local.z<0 && projected.z>=0 && projected.z<=1 && scene.bounds.contains(point)
            let overlays: [UIView?] = [labMap,labMapBar,diagnosticPanel,guide]
            let covered = visible && overlays.compactMap { $0 }.contains { overlay in
                !overlay.isHidden && overlay.alpha > 0 && overlay.bounds.contains(overlay.convert(point,from:scene))
            }
            let d = node.simdPosition-SIMD3<Float>(t.columns.3.x,t.columns.3.y,t.columns.3.z)
            let label = place._id=="6b2a5fc73a133954defb76e2" ? "КБ" : "Ростикс"
            // True horizontal bearing difference, independent of portrait roll
            // and of the vertical elevation of the virtual sign.
            let bearing=horizontalBearing(north:Double(-d.z),east:Double(d.x))
            let angle=bearing.flatMap{b in localCameraBearing(frame).map{signedDegrees(b-$0)}}
            let angleText=angle.map{String(format:"%+.0f°",$0)} ?? "—"
            return String(format:"%@ %.0fм %@ %@",label,Double(hypot(d.x,d.z)),angleText,node.isHidden ? (simd_length(d)>200 ? "далеко" : "за зданием") : covered ? "под панелью" : visible ? "в кадре" : "вне кадра")
        }.joined(separator:" | ")
    }
    private var cityDB:Novgorod?
    private var showNumbers=true
    private var showShops=true
    private var housePins=[Int64:(building:CityBuilding,node:SCNNode,height:Double)]()
    private var lastPins = -Double.infinity
    private var pinCenter:SIMD2<Double>?
    private func clearNumbers() {
        for p in housePins.values {p.node.removeFromParentNode()}
        housePins.removeAll();pinCenter=nil;lastPins = -Double.infinity
    }
    private func makeNumber(_ b:CityBuilding)->SCNNode {
        let fmt=UIGraphicsImageRendererFormat()
        fmt.scale=1
        let image=UIGraphicsImageRenderer(size:CGSize(width:320,height:152),format:fmt).image { _ in
            UIColor(red:0.01,green:0.19,blue:0.24,alpha:0.94).setFill()
            let shape=UIBezierPath(roundedRect:CGRect(x:4,y:4,width:312,height:144),cornerRadius:32)
            shape.fill()
            UIColor(red:0.35,green:1,blue:0.88,alpha:1).setStroke()
            shape.lineWidth=5;shape.stroke()
            func line(_ value:String,_ top:CGFloat,_ size:CGFloat) {
                let font=UIFont.boldSystemFont(ofSize:size)
                let width=(value as NSString).size(withAttributes:[.font:font]).width
                let fitted=font.withSize(size*min(1,282/max(1,width)))
                let para=NSMutableParagraphStyle()
                para.alignment = .center
                (value as NSString).draw(in:CGRect(x:12,y:top,width:296,height:size*1.25),withAttributes:[.font:fitted,.foregroundColor:UIColor.white,.paragraphStyle:para])
            }
            line(b.caption,9,72)
            let street=b.street.replacingOccurrences(of:"улица",with:"").replacingOccurrences(of:"проспект",with:"пр.").trimmingCharacters(in:.whitespaces)
            line(street.isEmpty ? "ДОМ · OSM" : street,99,31)
        }
        let board=SCNPlane(width:3.2,height:1.52)
        let material=SCNMaterial()
        material.diffuse.contents=image;material.lightingModel = .constant
        material.isDoubleSided=true
        board.materials=[material]
        return SCNNode(geometry:board)
    }
    private func makeShop(_ shop:DemoShop)->SCNNode {
        let fmt=UIGraphicsImageRendererFormat()
        fmt.scale=1
        let image=UIGraphicsImageRenderer(size:CGSize(width:600,height:240),format:fmt).image { _ in
            let shape=UIBezierPath(roundedRect:CGRect(x:6,y:6,width:588,height:228),cornerRadius:82)
            UIColor(red:0.11,green:0.07,blue:0.18,alpha:0.97).setFill()
            shape.fill()
            let gold=UIColor(red:1,green:0.79,blue:0.37,alpha:1)
            gold.setStroke();shape.lineWidth=8;shape.stroke()
            func line(_ value:String,_ x:CGFloat,_ y:CGFloat,_ width:CGFloat,_ size:CGFloat,_ color:UIColor) {
                let font=UIFont.boldSystemFont(ofSize:size)
                let measured=(value as NSString).size(withAttributes:[.font:font]).width
                let fitted=font.withSize(size*min(1,width/max(1,measured)))
                (value as NSString).draw(at:CGPoint(x:x,y:y),withAttributes:[.font:fitted,.foregroundColor:color])
            }
            line(shop.icon,24,61,125,108,.white)
            line(shop.name,165,44,397,68,.white)
            line(shop.kind+" · ДЕМО",165,135,397,41,gold)
        }
        let board=SCNPlane(width:5.8,height:2.32)
        board.firstMaterial?.diffuse.contents=image
        board.firstMaterial?.lightingModel = .constant
        board.firstMaterial?.isDoubleSided=true
        let node=SCNNode(geometry:board)
        node.name="demo-"+shop.name
        return node
    }
    private func makePin(_ b:CityBuilding)->SCNNode {
        let root=SCNNode()
        let face=SCNBillboardConstraint();face.freeAxes = .Y
        root.constraints=[face];root.name="house-\(b.id)"
        let shop=showShops ? b.demoShop : nil
        if let shop=shop {root.addChildNode(makeShop(shop))}
        if showNumbers {
            let number=makeNumber(b)
            if shop != nil {number.position.y=2.12}
            root.addChildNode(number)
        }
        return root
    }
    private func drawNumbers(_ t:Double,_ camera:SIMD3<Double>,_ yaw:Double,_ offset:SIMD2<Double>) {
        guard showNumbers || showShops,let db=cityDB else {return}
        let here=fusionRotate(SIMD2<Double>(camera.x,camera.z)-offset,-yaw)
        if t-lastPins>1 && (pinCenter.map{fusionLength($0-here)>6} ?? true),let coord=labCoordinate(here) {
            lastPins=t;pinCenter=here
            let nearby=db.nearby(coord.latitude,coord.longitude,radius:180,labels:true)
            let shops=nearby.filter{showShops && $0.demoShop != nil}
            let others=nearby.filter{showNumbers && (!showShops || $0.demoShop == nil)}
            let list=shops+Array(others.prefix(max(0,24-shops.count)))
            logEvent("DEMO nearby="+shops.map{"\($0.id)=\($0.demoShop?.name ?? "")"}.joined(separator:";"))
            let keep=Set(list.map{$0.id})
            for key in Array(housePins.keys) where !keep.contains(key) {
                housePins.removeValue(forKey:key)?.node.removeFromParentNode()
            }
            for b in list where housePins[b.id]==nil {
                let node=makePin(b)
                scene.scene.rootNode.addChildNode(node)
                housePins[b.id]=(b,node,camera.y+4)
            }
            logEvent("NUMBERS nearby="+list.map{"\($0.id)=\($0.title)@\($0.lat),\($0.lon)"}.joined(separator:";"))
        }
        for item in housePins.values {
            let g=fusionGeo(item.building.coordinate)
            let pos=fusionRotate(g,yaw)+offset
            let v=gravityContinuousToRaw(SIMD3<Double>(pos.x,item.height,pos.y))
            item.node.simdPosition=SIMD3<Float>(Float(v.x),Float(v.y),Float(v.z))
            let distance=fusionLength(here-g)
            item.node.isHidden=distance>180 || distance<4
            item.node.simdScale=SIMD3<Float>(repeating:Float(max(0.35,min(5,distance*0.036))))
        }
    }
    func renderStableFusion(_ frame:ARFrame,camera:SIMD3<Double>) {
        guard fusionOrigin != nil,(!gravityFusionTest || (gravityPositionReady && gravityFusionSeed != nil)) else { return }
        let (displayYaw,displayOffset) = gravityFusionTest ? labTransform(frame,camera:SIMD2<Double>(camera.x,camera.z)) : (fusionYaw,fusionOffset)
        // Position both signs in one SceneKit transaction. Rotation of the
        // actual AR camera stays untouched. Render even while GPS is paused.
        SCNTransaction.begin()
        SCNTransaction.disableActions = true
        if gravityFusionTest {drawNumbers(frame.timestamp,camera,displayYaw,displayOffset)}
        for place in fieldPlaces {
            let marker = markerPoint(place)
            let horizontal = fusionRotate(fusionGeo(marker),displayYaw)+displayOffset
            let h = Float(max(3.0,min(12.0,place.height ?? 4.5)))-1.5
            if fieldNodes[place._id] == nil {
                // fieldBases stores the uncompensated, continuous height.
                fieldNode(place,position:SIMD3<Float>(Float(horizontal.x),Float(camera.y)+h,Float(horizontal.y)))
            }
            guard let node = fieldNodes[place._id],let base = fieldBases[place._id] else { continue }
            if gravityFusionTest {
                let p = gravityContinuousToRaw(SIMD3<Double>(horizontal.x,Double(base.y),horizontal.y))
                node.simdPosition = SIMD3<Float>(Float(p.x),Float(p.y),Float(p.z))
            } else {
                node.simdPosition = SIMD3<Float>(Float(horizontal.x+stableShift.x),base.y+Float(stableShift.y),Float(horizontal.y+stableShift.z))
            }
            let d = hypot(Float(horizontal.x-camera.x),Float(horizontal.y-camera.z))
            let physical = gravityFusionTest && physicalSigns
            let factor:Float = physical ? 1 : max(0.8,min(20,d*0.10))/2.4
            node.simdScale = SIMD3<Float>(repeating:factor)
            node.isHidden = d > 200
            if gravityFusionTest {
                node.childNode(withName:"stem",recursively:false)?.isHidden = !physical
                if physical {
                    if frame.timestamp - (obstruction[place._id]?.time ?? -1) > 0.25 {
                        let delta = fusionRotate(SIMD2<Double>(camera.x,camera.z)-horizontal,-displayYaw)
                        let blocked = streetBlocked(marker.latitude,marker.longitude,delta.x,delta.y) != 0
                        obstruction[place._id] = (frame.timestamp,blocked)
                    }
                    node.isHidden = node.isHidden || obstruction[place._id]?.blocked == true
                }
            }
        }
        SCNTransaction.commit()
    }
    // Heading can rotate the geographic frame around the camera, never move the observer.
    private func applyNorthCorrection(camera:SIMD2<Double>,dt:Double,walkingTarget:Bool,fresh:Bool,frame:ARFrame) {
        let magneticTarget = gravityFusionTest && !gravityYawGPSLocked ? gravityHeadingGoal : nil
        if dt>0 && (walkingTarget || magneticTarget != nil || (fresh && !stableStationary && frame.timestamp-fusionYawFitTime<=12)) {
            let target = magneticTarget ?? fusionYawGoal
            let difference = gravityFusionTest ? gravityAngle(target-fusionYaw) : target-fusionYaw
            let rate = 0.7
            let step = walkingTarget ? walkingStep(fusionYaw,target,dt) :
                magneticTarget != nil ? northStep(difference,dt) : max(-rate * .pi/180*dt,min(rate * .pi/180*dt,difference*dt/3))
            if abs(step)>0.000001 {
                let pivot = fusionRotate(camera-fusionOffset,-fusionYaw)
                fusionYaw += step
                fusionOffset = camera-fusionRotate(pivot,fusionYaw)
                // Do not chase an offset target computed at the previous yaw.
                fusionOffsetGoal = fusionOffset
                fusionLastTarget = 0
            }
            if let target = magneticTarget,abs(gravityAngle(target-fusionYaw))<0.25 * .pi/180 {
                gravityHeadingGoal = nil
                fusionYawGoal = fusionYaw
                logEvent("GRAVITY heading refinement complete yawDeg=\(fusionYaw*180/Double.pi)")
            }
        }
    }
    // GPS translation is independent of the heading controller.
    private func applyPositionCorrection(_ frame:ARFrame,dt:Double,fresh:Bool) {
        if frame.timestamp-fusionLastTarget>=0.25 {
            fusionLastTarget = frame.timestamp
            fusionTranslationTarget(frame)
        }
        if fresh,dt>0 {
            let delta = fusionOffsetGoal-fusionOffset
            let length = fusionLength(delta)
            if length>0.001 {
                let speed = stableStationary ? ((gravityFusionTest && frame.timestamp<gravityPositionUpgradeUntil) ? 0.85 : 0.45) : 3.0
                let amount = min(length,min(speed*dt,length*(1-exp(-dt/2.5))))
                fusionOffset += delta*(amount/length)
            }
        }
    }
    func updateStableFusion(_ frame:ARFrame) {
        let t = frame.camera.transform.columns.3
        let raw = SIMD3<Double>(Double(t.x),Double(t.y),Double(t.z))
        guard raw.x.isFinite,raw.y.isFinite,raw.z.isFinite else { return }
        let continuous = stablePrepare(frame,raw:raw)
        // Do not feed a rotation, limited tracking, or pre-jump sample into
        // GPS/AR fitting. The scene still follows legitimate camera rotations.
        guard case .normal = frame.camera.trackingState,!stablePaused else {
            fusionLastFrame = 0
            renderStableFusion(frame,camera:continuous)
            return
        }
        let camera = SIMD2<Double>(continuous.x,continuous.z)
        let dt = fusionLastFrame > 0 ? max(0,min(0.1,frame.timestamp-fusionLastFrame)) : 0
        fusionLastFrame = frame.timestamp
        fusionPoses.append(FusionPose(time:frame.timestamp,ar:camera))
        while let first = fusionPoses.first,frame.timestamp-first.time>6 { fusionPoses.removeFirst() }
        // Use compensated VIO, not GPS jitter, to decide that a person stopped.
        let recent = fusionPoses.filter{frame.timestamp-$0.time<=1.6}
        let wasStationary = stableStationary
        if let first = recent.first,frame.timestamp-first.time>=1.1 {
            let maxExcursion = recent.map{fusionLength($0.ar-camera)}.max() ?? 0
            stableStationary = maxExcursion < (wasStationary ? 0.85 : 0.5)
        }
        if wasStationary != stableStationary {
            fusionLastTarget = 0
            stillTarget = nil; stillReason = ""; stillSince = frame.timestamp
            logEvent("STABLE stationary=\(stableStationary)")
        }
        if gravityFusionTest {
            // Collect location while the heading window settles: no serial
            // waiting for two independent sensors.
            if faceUp && !gravityPositionReady {
                stableMinFixTime = frame.timestamp
                gravityFusionSamples.removeAll()
                fusionState = "Поднимите телефон"
                return
            }
            fusionAcceptFix(frame)
            if !seedGravityFusion(frame) {
                fusionState = "Начальный север · держите телефон спокойно"
                return
            }
            if !initializeGravityPosition(frame) {
                if fusionOrigin == nil { fusionState = "Старт GPS · ожидание координат" }
                return
            }
        } else {
            fusionAcceptFix(frame)
        }
        guard fusionOrigin != nil else { return }
        if !stableStationary {
            fusionFitYaw(frame)
        } else {
            fusionVotes.removeAll()
            pivotPause(&launchTurn)
            walkPause(&consensus)
            walkConflict = false
        }
        let fresh = fusionPairs.last.map{frame.timestamp-$0.time<=5 && $0.time>=stableMinFixTime} ?? false
        let walkingTarget = gravityFusionTest && gravityYawGPSLocked
        if !fresh {
            fusionOffsetGoal = fusionOffset
            if !walkingTarget { fusionYawGoal = fusionYaw }
            pivotPause(&launchTurn)
            walkPause(&consensus)
            fusionVotes.removeAll()
        }
        applyNorthCorrection(camera:camera,dt:dt,walkingTarget:walkingTarget,fresh:fresh,frame:frame)
        applyPositionCorrection(frame,dt:dt,fresh:fresh)
        if gravityFusionTest, city.fixed == 0, let latest = fusionPairs.last, latest.time > city.last,
           latest.time >= stableMinFixTime {
            let recent = fusionPairs.filter { $0.time >= stableMinFixTime && latest.time-$0.time <= 11 }.map {
                WalkPoint(t:$0.time,x:$0.geo.x,z:$0.geo.y,ax:$0.ar.x,az:$0.ar.y,accuracy:$0.accuracy,lag:$0.poseLag)
            }
            let turning = gravityYawGPSLocked && abs(gravityAngle(fusionYawGoal-fusionYaw)) > .pi/180
            let blocked: Int32 = walkConflict || turning ? 1 : 0
            let previous = (fusionYaw,fusionOffset)
            let changed = recent.withUnsafeBufferPointer { buf in
                cityObserve(&city,buf.baseAddress,Int32(buf.count),frame.timestamp,fusionYaw,0,blocked)
            }
            city.last = latest.time
            if changed != 0 {
                let turn = abs(gravityAngle(previous.0-city.yaw))
                let shift = fusionLength(previous.1-SIMD2<Double>(city.x,city.z))
                cityTransition = (frame.timestamp,min(8,max(1.5,max(shift/2,turn*25))),previous.0,previous.1)
                obstruction.removeAll()
            }
            logEvent("CITY fixed=\(city.fixed) pending=\(city.pending) changed=\(changed) updates=\(city.updates) yaw=\(city.yaw) x=\(city.x) z=\(city.z) acc=\(city.quality) live=\(fusionOffset)")
        }
        renderStableFusion(frame,camera:continuous)
    }
    func updateFusion(_ frame:ARFrame) {
        if stableTest { updateStableFusion(frame);return }
        guard case .normal = frame.camera.trackingState else {
            fusionState = "ARKit ограничен · коррекция пауза"
            fusionWasLimited = true
            fusionLastFrame = 0
            fusionPoses.removeAll()
            return
        }
        let t = frame.camera.transform.columns.3
        let camera = SIMD2<Double>(Double(t.x),Double(t.z))
        guard camera.x.isFinite,camera.y.isFinite else { return }
        let dt = fusionLastFrame > 0 ? max(0,min(0.1,frame.timestamp-fusionLastFrame)) : 0
        fusionLastFrame = frame.timestamp
        if let previous = fusionLastPose {
            let elapsed = frame.timestamp-fusionLastPoseTime
            if fusionWasLimited || (elapsed > 0 && elapsed < 0.25 && fusionLength(camera-previous)>3) {
                // A tracking discontinuity invalidates old timestamp pairs, not venue coordinates.
                fusionPairs.removeAll();fusionPoses.removeAll();fusionVotes.removeAll()
                fusionOffsetGoal = fusionOffset;fusionYawGoal = fusionYaw
                fusionLastFix = .distantPast
                logEvent("FUSION tracking resumed/discontinuity; clear fit window")
            }
        }
        fusionWasLimited = false
        fusionLastPose = camera;fusionLastPoseTime = frame.timestamp
        fusionPoses.append(FusionPose(time:frame.timestamp,ar:camera))
        while let first = fusionPoses.first,frame.timestamp-first.time>6 { fusionPoses.removeFirst() }
        fusionAcceptFix(frame)
        guard fusionOrigin != nil else { return }
        fusionFitYaw(frame)
        let fresh = fusionPairs.last.map{frame.timestamp-$0.time<=5} ?? false
        if !fresh { fusionOffsetGoal = fusionOffset;fusionYawGoal = fusionYaw;fusionVotes.removeAll() }
        if fresh,dt > 0,frame.timestamp-fusionYawFitTime <= 12 {
            let step = max(-0.7 * .pi/180*dt,min(0.7 * .pi/180*dt,(fusionYawGoal-fusionYaw)*dt/3))
            if abs(step)>0.000001 {
                let pivot = fusionRotate(camera-fusionOffset,-fusionYaw)
                fusionYaw += step
                fusionOffset = camera-fusionRotate(pivot,fusionYaw)
                // Recompute the translation goal for the new angle rather than applying a stale fit.
                fusionLastTarget = 0
            }
        }
        if frame.timestamp-fusionLastTarget >= 0.25 {
            fusionLastTarget = frame.timestamp
            fusionTranslationTarget(frame)
        }
        if fresh,dt>0 {
            let delta = fusionOffsetGoal-fusionOffset
            let length = fusionLength(delta)
            if length>0.001 {
                let amount = min(length,min(3.0*dt,length*(1-exp(-dt/2.5))))
                fusionOffset += delta*(amount/length)
            }
        }
        for place in fieldPlaces {
            let horizontal = fusionRotate(fusionGeo(CLLocationCoordinate2D(latitude:place.lat,longitude:place.lon)),fusionYaw)+fusionOffset
            let h = Float(max(3.0,min(12.0,place.height ?? 4.5)))-1.5
            if fieldNodes[place._id] == nil {
                fieldNode(place,position:SIMD3<Float>(Float(horizontal.x),t.y+h,Float(horizontal.y)))
            }
            guard let node = fieldNodes[place._id],let base = fieldBases[place._id] else { continue }
            node.simdPosition = SIMD3<Float>(Float(horizontal.x),base.y,Float(horizontal.y))
            let d = hypot(Float(horizontal.x-camera.x),Float(horizontal.y-camera.y))
            let factor = max(0.8,min(20,d*0.10))/2.4
            node.simdScale = SIMD3<Float>(repeating:factor)
            node.isHidden = d > 200
        }
    }
    func updateFieldTest(_ frame: ARFrame) {
        if fieldMapPending {
            if case .normal = frame.camera.trackingState {
                let anchors = frame.anchors.filter { ($0.name ?? "").hasPrefix("pullup-field-") }
                for place in fieldPlaces {
                    if let anchor = anchors.first(where: { $0.name == "pullup-field-"+place._id }) {
                        let p = anchor.transform.columns.3
                        fieldNode(place,position:SIMD3<Float>(p.x,p.y,p.z))
                    }
                }
                if !fieldNodes.isEmpty {
                    fieldMapPending = false
                    fieldMapMessage = String(format:"Восстановлено %.1f с",frame.timestamp-fieldMapStart)
                    logEvent("FIELD map restored seconds=\(frame.timestamp-fieldMapStart) nodes=\(fieldNodes.count)")
                }
            }
            if fieldMapPending,frame.timestamp-fieldMapStart > 15 {
                fieldMapPending = false
                fieldMapMessage = "Тайм-аут 15 с → GPS"
                logEvent("FIELD map timeout")
                reset()
            }
            if fieldMapPending { return }
        }
        guard case .normal = frame.camera.trackingState else { return }
        let c = frame.camera.transform.columns.3
        let camera = SIMD3<Float>(c.x,c.y,c.z)
        if let f = fix,abs(f.timestamp.timeIntervalSinceNow) <= 5,f.horizontalAccuracy > 0,f.horizontalAccuracy <= 100 {
            if frozenOrigin == nil {
                frozenOrigin = geoOrigin() ?? (f.coordinate.latitude+Double(camera.z)/111132,f.coordinate.longitude-Double(camera.x)/(111320*cos(f.coordinate.latitude * .pi/180)))
                logEvent("FIELD origin \(String(describing:frozenOrigin)) gpsAcc=\(f.horizontalAccuracy)")
            }
            if let origin = frozenOrigin {
                for place in fieldPlaces where fieldNodes[place._id] == nil {
                    let e = (place.lon-origin.1)*111320*cos(origin.0 * .pi/180)
                    let n = (place.lat-origin.0)*111132
                    let h = Float(max(3.0,min(12.0,place.height ?? 4.5)))-1.5
                    fieldNode(place,position:SIMD3<Float>(Float(e),camera.y+h,Float(-n)))
                }
            }
        }
        if hybridTest,frame.timestamp-fieldLastUpdate >= 0.12 {
            fieldLastUpdate = frame.timestamp
            updateFieldEvidence(frame,camera:camera)
            testFieldScene(frame)
        }
        for (id,node) in fieldNodes {
            guard let base = fieldBases[id] else { continue }
            var target = base+fieldCorrection
            if let evidence = fieldEvidence[id] {
                let w = evidence.weight
                target = target*(1-w)+evidence.position*w
            }
            if hybridTest { node.simdPosition += (target-node.simdPosition)*0.065 }
            let delta = node.simdPosition-camera
            let d = hypot(delta.x,delta.z)
            let factor = max(0.8,min(20,d*0.10))/2.4
            node.simdScale = SIMD3<Float>(repeating:factor)
            node.isHidden = d > 200
        }
    }
    func updateFieldEvidence(_ frame:ARFrame,camera:SIMD3<Float>) {
        for a in frame.anchors.compactMap({$0 as? ARImageAnchor}) where a.isTracked {
            guard let name = a.referenceImage.name,let ref = fieldRefs[name],let base = fieldBases[ref.place] else { continue }
            let t = a.transform
            let center = SIMD3<Float>(t.columns.3.x,t.columns.3.y,t.columns.3.z)
            let range = simd_distance(camera,center)
            guard range.isFinite,(1...100).contains(range),abs(t.columns.1.y)<0.35 else { continue }
            let tol = max(0.2,min(0.8,range*0.015))
            let old = fieldObservations[name]
            let obs:PhotoObservation
            if let old = old,old.id == a.identifier,frame.timestamp-old.last <= 0.5,simd_distance(old.center,center)<=tol {
                obs = PhotoObservation(id:old.id,start:old.start,last:frame.timestamp,center:old.center+(center-old.center)/Float(old.count+1),count:old.count+1)
            } else {
                obs = PhotoObservation(id:a.identifier,start:frame.timestamp,last:frame.timestamp,center:center,count:1)
                logEvent("FIELD candidate name=\(name) range=\(range)")
            }
            fieldObservations[name] = obs
            guard obs.count >= 6,frame.timestamp-obs.start >= 0.7 else { continue }
            var position = obs.center+SIMD3<Float>(0,Float(a.referenceImage.physicalSize.height)/2+1,0)
            if let offset = ref.offset {
                let x = SIMD3<Float>(t.columns.0.x,0,t.columns.0.z)
                if simd_length(x)>0.1 { position = obs.center+simd_normalize(x)*offset.x+SIMD3<Float>(0,offset.y,0) }
            }
            let weight:Float = ref.wide ? max(0.2,min(0.45,25/range)) : max(0.45,min(0.95,20/range))
            guard simd_distance(position,base)<40 else {
                if obs.count == 7 { logEvent("FIELD rejected correction name=\(name) delta=\(simd_distance(position,base))") }
                continue
            }
            if let prior = fieldEvidence[ref.place],prior.weight >= weight { continue }
            fieldEvidence[ref.place] = FieldEvidence(position:position,weight:weight,name:name)
            logEvent("FIELD evidence name=\(name) range=\(range) weight=\(weight) pos=\(position) base=\(base)")
            // One correspondence supports translation only, not a global yaw solution.
            var sum = SIMD3<Float>(repeating:0)
            var total:Float = 0
            for (id,e) in fieldEvidence {
                if let b = fieldBases[id] {
                    var shift = e.position-b
                    shift.y = 0
                    sum += shift*e.weight; total += e.weight
                }
            }
            if total>0 { fieldCorrection = sum/total*0.35 }
            logEvent("FIELD shared translation=\(fieldCorrection) evidence=\(fieldEvidence.count)")
        }
    }
    func testFieldScene(_ frame:ARFrame) {
        guard !fieldScenePrints.isEmpty,!fieldSceneBusy,frame.timestamp-fieldSceneLast>=1.5 else { return }
        fieldSceneLast = frame.timestamp; fieldSceneBusy = true
        let generation = fieldGeneration
        let refs = fieldScenePrints
        let buffer = frame.capturedImage
        fieldVisionQueue.async { [weak self] in
            let req = VNGenerateImageFeaturePrintRequest()
            req.imageCropAndScaleOption = .centerCrop
            try? VNImageRequestHandler(cvPixelBuffer:buffer,orientation:.right,options:[:]).perform([req])
            var results:[(String,Float)] = []
            if let current = req.results?.first as? VNFeaturePrintObservation {
                for (name,reference) in refs {
                    var distance:Float = 0
                    if (try? current.computeDistance(&distance,to:reference)) != nil { results.append((name,distance)) }
                }
            }
            let best = results.sorted{$0.1<$1.1}.prefix(3).map{String(format:"%@=%.3f",$0.0,$0.1)}.joined(separator:";")
            DispatchQueue.main.async {
                guard let self = self,self.fieldGeneration == generation else { return }
                self.fieldSceneBusy = false
                self.logEvent("FIELD scene distances "+best)
            }
        }
    }
    @objc func saveFieldMap() {
        guard fieldTest,!fieldMapPending,let frame = validARFrame(),!fieldNodes.isEmpty,
              frame.worldMappingStatus == .mapped || frame.worldMappingStatus == .extending else {
            fieldMapMessage = "Карта не готова: осмотрите окружение"; refresh();return
        }
        let positions = fieldNodes.mapValues{$0.simdPosition}
        let generation = fieldGeneration
        scene.session.getCurrentWorldMap { [weak self] map,error in
            DispatchQueue.main.async {
                guard let self = self,self.fieldTest,self.fieldGeneration == generation else { return }
                guard let map = map,error == nil else { self.fieldMapMessage = "Ошибка карты"; self.refresh();return }
                map.anchors.removeAll { ($0.name ?? "").hasPrefix("pullup-field-") }
                for (id,p) in positions {
                    var t = matrix_identity_float4x4
                    t.columns.3 = SIMD4<Float>(p.x,p.y,p.z,1)
                    map.anchors.append(ARAnchor(name:"pullup-field-"+id,transform:t))
                }
                do {
                    let data = try NSKeyedArchiver.archivedData(withRootObject:map,requiringSecureCoding:true)
                    try data.write(to:self.fieldMapURL,options:.atomic)
                    self.fieldMapMessage = "Сохранено \(data.count/1024) КБ"
                    self.logEvent("FIELD map saved bytes=\(data.count) nodes=\(positions.count)")
                } catch { self.fieldMapMessage = "Ошибка записи карты" }
                self.refresh()
            }
        }
    }
    @objc func restoreFieldMap() {
        guard fieldTest,!fieldPlaces.isEmpty,let data = try? Data(contentsOf:fieldMapURL),
              let map = try? NSKeyedUnarchiver.unarchivedObject(ofClass:ARWorldMap.self,from:data) else {
            fieldMapMessage = "Нет карты или заведений";refresh();return
        }
        clear(); frozenOrigin = nil
        let config = ARWorldTrackingConfiguration()
        config.worldAlignment = .gravityAndHeading
        if hybridTest {
            config.detectionImages = fieldImages
            config.maximumNumberOfTrackedImages = min(3,fieldImages.count)
            config.automaticImageScaleEstimationEnabled = false
        }
        config.initialWorldMap = map
        fieldMapPending = true
        fieldMapStart = ProcessInfo.processInfo.systemUptime
        arStartGeneration += 1; arStartPending = false; arInterrupted = false
        arRunAt = fieldMapStart
        fieldMapMessage = "Восстановление карты…"
        logEvent("FIELD map restore start")
        scene.session.run(config,options:[.resetTracking,.removeExistingAnchors])
        refresh()
    }

    @objc private func monumentImport() {
        guard rurikMode,!millMode else{return}
        let picker=UIDocumentPickerViewController(forOpeningContentTypes:[.json],asCopy:true)
        picker.delegate=self;picker.allowsMultipleSelection=false
        monumentPickerOpen=true
        present(picker,animated:true)
    }
    @objc private func millImport() {
        guard millMode else{return}
        let picker=UIDocumentPickerViewController(forOpeningContentTypes:[.json],asCopy:true)
        picker.delegate=self;picker.allowsMultipleSelection=false
        millPickerOpen=true
        present(picker,animated:true)
    }
    @objc private func millToggleDay() {
        guard millMode else{return}
        millExperience.toggleDayOnly();refresh()
    }
    @objc private func rurikCapture() {
        guard rurikMode,let frame=validARFrame() else { return }
        rurik.capture(frame:frame);refresh()
    }
    @objc private func rurikPreview() {
        guard rurikMode,let frame=validARFrame() else { return }
        rurik.show(frame:frame,scene:scene,source:"manual");refresh()
    }
    @objc private func rurikRepeat() {
        guard rurikMode else { return }
        rurik.reset();refresh()
    }
    func refresh() {
        if rurikMode {
            status.text = "PULLUP! v11.21 · "+(millMode ? "МЕЛЬНИЦА" : "РЮРИК")+"\n"+rurik.status+"\nAR: "+tracking
            return
        }
        if commercialMode {
            status.text="PULLUP! v11.21 · ЗОНЫ (ДЕМО)\n\(commercialZone?.id ?? "Ожидаем GPS") · баблы \(commercialNodes.count)\n\(commercialState)\nAR: \(tracking) · без геокоррекции"
            return
        }
        if fusionTest {
            let gps = fix.map { String(format:"±%.1f м",$0.horizontalAccuracy) } ?? "ожидание"
            let shown = gravityFusionTest ? (labDisplayYaw ?? fusionYaw) : fusionYaw
            let yaw = String(format:"%+.1f°",shown*180/Double.pi)
            let scale = fusionScaleDiagnostic.map{String(format:"%.2f",$0)} ?? "—"
            let name = gravityFusionTest ? "GRAVITY FUSION v10.12 · A–D" : stableTest ? "FUSION STABLE" : "GEO FUSION"
            let remaining = abs(gravityAngle(fusionYawGoal-fusionYaw))*180/Double.pi
            let walkState = remaining > 0.5 ? String(format:"поворот ещё %.1f°",remaining) : (walkSource == 2 ? "Course + AR" : "по пути GPS")
            let source = walkConflict ? "расхождение" : gravityYawGPSLocked ? walkState : (gravityHeadingGoal != nil ? "уточнение" : "компас")
            let position = gravityPositionReady ? String(format:"%@ ±%.0f м",gravityPositionProvisional ? "предв." : "старт",gravityPositionAccuracy) : "ожидание"
            let detail = gravityFusionTest ? "\nСкачки \(stableJumpCount) · развороты осей \(gravityRebaseCount)\nGPS: \(position) · фон: \(gravityFusionSeed == nil ? "ожидание" : source)" : stableTest ? "\nСкачки \(stableJumpCount) · поворот \(Int(stableTurnRate.rounded()))°/с" : ""
            let stateText = gravityFusionTest && gravityPositionReady ? cityLabel : fusionState
            status.text = "\(name) | домов \(housePins.count) | GPS \(gps)\n\(stateText)\nСевер Δ \(yaw) · масштаб AR/GPS \(scale)\nAR: \(tracking) · замеров \(fusionAccepted)"+detail
            return
        }
        if fieldTest {
            let gps = fix.map { String(format:"±%.1f м",$0.horizontalAccuracy) } ?? "ожидание"
            let mapping = scene.session.currentFrame.map { String(describing:$0.worldMappingStatus) } ?? "—"
            status.text = "\(hybridTest ? "МИКС" : "ГЕО") | \(fieldNodes.count)/\(fieldPlaces.count) | GPS \(gps)\n\(fieldMessage) · уточнено \(fieldEvidence.count)\nAR: \(tracking) | Map: \(mapping)\n\(fieldMapMessage) | опоры \(fieldImages.count)"
            return
        }
        if photoMode {
            status.text = String(format:"ФОТО AR | %.0f FPS | опор %d\n",fps,photoReferences.count)
                + "\(photoVenue) | \(photoState)\nОпоры: \(photoPackSource) · \(photoNetworkState)\nAR: \(tracking)\nМагнитометр: выключен\n"
                + (photoLocked ? "Опора: \(photoName) • позиция заморожена" : "Наведите камеру на фасад, слегка перемещайтесь")
            photoServerButton?.isEnabled = !photoServerBusy
            return
        }
        if gameWorldMode {
            let gps = fix.map { String(format:"%.6f %.6f ±%.1f м",$0.coordinate.latitude,$0.coordinate.longitude,$0.horizontalAccuracy) } ?? "ожидание"
            let bearing = validARFrame().flatMap { localCameraBearing($0) }
            let global = gameWorldLocked ? bearing.map { wrapDegrees($0-Double(geoYaw)*180/Double.pi) } : nil
            status.text = String(format:"GAME WORLD | %.0f FPS | объектов %d\n",fps,markers.count)
                + "AR: \(tracking)\nМир: \(gameWorldLocked ? "ЗАФИКСИРОВАН" : "ожидает синхронизации")\n"
                + "Камера: \(degreesText(global)) | локально \(degreesText(bearing))\n"
                + "GPS: \(gps)\nОпора: \(gameWorldReference)\nМагнитометр: выключен\n"
                + notice + "\n" + orientationStatus
            gameSyncButton?.isEnabled = !gameWorldLocked
            gameSyncButton?.alpha = gameWorldLocked ? 0.5 : 1
            return
        }
        auditBanner.text = auditStatus
        auditButton?.setTitle(auditActive ? "Идёт сбор данных" : (auditProcessing ? "Обработка данных" : "Запустить аудит №\(auditNumber+1) (18 с)"),for:.normal)
        status.text = String(format:"Камера %.0f FPS | объектов %d\nАзимут %+.1f° | GPS-сдвиг %.1f м | замеров %d\n",fps,markers.count,Double(geoYaw)*180/Double.pi,Double(hypot(geoOffset.x,geoOffset.z)),samples.count)+"AR: "+tracking+" | "+String(format:"%.0f м",markerDistance)+"\nGPS: "+(fix.map { String(format:"%.6f %.6f ±%.1fm",$0.coordinate.latitude,$0.coordinate.longitude,$0.horizontalAccuracy) } ?? "ожидание")+"\nКомпас: "+(heading.map { String(format:"%.1f° ±%.1f°",$0.trueHeading >= 0 ? $0.trueHeading : $0.magneticHeading,$0.headingAccuracy) } ?? "—")+" "+notice+"\n"+northStatus+"\n"+orientationStatus+"\n"+rawFitStatus+"\n"+auditStatus+(diagnostic.isEmpty ? "" : "\n"+diagnostic)
    }
}

final class AnchorRadar: UIView {
    struct Dot { let angle: CGFloat; let range: CGFloat; let index: Int; let selected: Bool }
    var points: [Dot] = [] { didSet { setNeedsDisplay() } }
    override init(frame: CGRect) { super.init(frame:frame); isOpaque = false; backgroundColor = .clear }
    required init?(coder: NSCoder) { super.init(coder:coder) }
    override func draw(_ rect: CGRect) {
        guard let ctx = UIGraphicsGetCurrentContext() else { return }
        let center = CGPoint(x:bounds.midX,y:bounds.midY), radius = min(bounds.width,bounds.height)/2-5
        ctx.setFillColor(UIColor.black.withAlphaComponent(0.75).cgColor)
        ctx.fillEllipse(in:CGRect(x:center.x-radius,y:center.y-radius,width:radius*2,height:radius*2))
        ctx.setStrokeColor(UIColor.white.withAlphaComponent(0.45).cgColor)
        ctx.setLineWidth(1)
        for f: CGFloat in [0.5,1] {
            let r = radius*f
            ctx.strokeEllipse(in:CGRect(x:center.x-r,y:center.y-r,width:r*2,height:r*2))
        }
        ctx.move(to:center); ctx.addLine(to:CGPoint(x:center.x,y:center.y-radius)); ctx.strokePath()
        UIColor.white.setFill()
        UIBezierPath(ovalIn:CGRect(x:center.x-2,y:center.y-2,width:4,height:4)).fill()
        let limit = max(30,points.map(\.range).max() ?? 30)
        for p in points {
            let r = min(radius-7,max(5,p.range/limit*(radius-7)))
            let x = center.x+sin(p.angle)*r,y = center.y-cos(p.angle)*r
            (p.selected ? UIColor.systemRed : UIColor.systemYellow).setFill()
            UIBezierPath(ovalIn:CGRect(x:x-4,y:y-4,width:8,height:8)).fill()
            ("\(p.index)" as NSString).draw(at:CGPoint(x:x+4,y:y-7),withAttributes:[.font:UIFont.systemFont(ofSize:9),.foregroundColor:UIColor.white])
        }
    }
}
// North-up offline metric chart. Satellite tiles are optional and are not
// needed for plotting; no fabricated building footprints are drawn.
final class LabMapCanvas: UIView {
    struct Dot { let point:SIMD2<Double>;let label:String;let color:UIColor;let radius:Double }
    struct Line { let from:SIMD2<Double>;let to:SIMD2<Double>;let color:UIColor }
    struct Ray { let start:SIMD2<Double>;let degrees:Double;let color:UIColor }
    var dots:[Dot] = []
    var links:[Line] = []
    var rays:[Ray] = []
    var gridCenter = SIMD2<Double>(repeating:0)
    var extent = SIMD2<Double>(repeating:240)
    var satellite = false
    var externalProject: ((SIMD2<Double>)->CGPoint)?
    var externalInverse: ((CGPoint)->SIMD2<Double>)?
    var onTap: ((SIMD2<Double>)->Void)?
    var scale:CGFloat {
        max(0.01,min(max(1,bounds.width-24)/CGFloat(max(1,extent.x)),max(1,bounds.height-24)/CGFloat(max(1,extent.y))))
    }
    func point(_ p:SIMD2<Double>) -> CGPoint {
        if satellite,let project = externalProject { return project(p) }
        return CGPoint(x:bounds.midX+CGFloat(p.x-gridCenter.x)*scale,y:bounds.midY+CGFloat(p.y-gridCenter.y)*scale)
    }
    func inverse(_ p:CGPoint) -> SIMD2<Double> {
        if satellite,let inv = externalInverse { return inv(p) }
        return gridCenter+SIMD2<Double>(Double((p.x-bounds.midX)/scale),Double((p.y-bounds.midY)/scale))
    }
    override init(frame:CGRect) {
        super.init(frame:frame)
        isOpaque = false
        backgroundColor = .clear
        contentMode = .redraw
        addGestureRecognizer(UITapGestureRecognizer(target:self,action:#selector(tapped(_:))))
    }
    required init?(coder:NSCoder) { fatalError("init(coder:) has not been implemented") }
    @objc func tapped(_ g:UITapGestureRecognizer) {
        guard g.state == .ended else { return }
        onTap?(inverse(g.location(in:self)))
    }
    override func draw(_ rect:CGRect) {
        guard let c = UIGraphicsGetCurrentContext(),bounds.width>1,bounds.height>1 else { return }
        c.saveGState();c.clip(to:bounds)
        if !satellite {
            UIColor(white:0.09,alpha:1).setFill();c.fill(bounds)
            let a = inverse(CGPoint(x:0,y:0))
            let b = inverse(CGPoint(x:bounds.width,y:bounds.height))
            let step:Double = scale*20>22 ? 20 : 50
            c.setStrokeColor(UIColor(white:0.25,alpha:0.8).cgColor)
            c.setLineWidth(0.5)
            let firstX = floor(a.x/step)*step
            let firstY = floor(a.y/step)*step
            for i in 0..<min(100,max(0,Int(ceil((b.x-firstX)/step))+1)) {
                let x = point(SIMD2<Double>(firstX+Double(i)*step,0)).x
                c.move(to:CGPoint(x:x,y:0));c.addLine(to:CGPoint(x:x,y:bounds.height))
            }
            for i in 0..<min(100,max(0,Int(ceil((b.y-firstY)/step))+1)) {
                let y = point(SIMD2<Double>(0,firstY+Double(i)*step)).y
                c.move(to:CGPoint(x:0,y:y));c.addLine(to:CGPoint(x:bounds.width,y:y))
            }
            c.strokePath()
        }
        for d in dots where d.radius>0 {
            let p = point(d.point),q = point(d.point+SIMD2<Double>(d.radius,0))
            let r = hypot(q.x-p.x,q.y-p.y)
            guard r.isFinite,r>0 else { continue }
            let circle = CGRect(x:p.x-r,y:p.y-r,width:2*r,height:2*r)
            c.setFillColor(d.color.withAlphaComponent(0.13).cgColor);c.fillEllipse(in:circle)
            c.setStrokeColor(d.color.withAlphaComponent(0.7).cgColor);c.setLineWidth(1);c.strokeEllipse(in:circle)
        }
        for r in rays {
            let a = r.degrees * .pi/180
            let end = r.start+SIMD2<Double>(sin(a)*95,-cos(a)*95)
            c.setStrokeColor(r.color.withAlphaComponent(0.9).cgColor);c.setLineWidth(1.6)
            c.move(to:point(r.start));c.addLine(to:point(end));c.strokePath()
        }
        c.setLineDash(phase:0,lengths:[4,3])
        for l in links {
            c.setStrokeColor(l.color.cgColor);c.setLineWidth(1.7)
            c.move(to:point(l.from));c.addLine(to:point(l.to));c.strokePath()
        }
        c.setLineDash(phase:0,lengths:[])
        var labels:[CGRect] = []
        for d in dots {
            let p = point(d.point)
            guard p.x.isFinite,p.y.isFinite,bounds.insetBy(dx:-10,dy:-10).contains(p) else { continue }
            let radius:CGFloat = d.label.hasPrefix("AR ") ? 4 : 5
            let circle = CGRect(x:p.x-radius,y:p.y-radius,width:radius*2,height:radius*2)
            c.setFillColor(d.color.cgColor);c.fillEllipse(in:circle)
            c.setStrokeColor(UIColor.black.cgColor);c.setLineWidth(1);c.strokeEllipse(in:circle)
            let attrs:[NSAttributedString.Key:Any] = [.font:UIFont.systemFont(ofSize:10,weight:.semibold),.foregroundColor:d.color]
            let text = d.label as NSString
            let size = text.size(withAttributes:attrs)
            var box = CGRect(x:p.x+7,y:p.y-8,width:size.width+4,height:size.height+2)
            for i in 0..<6 {
                if !labels.contains(where:{$0.intersects(box)}) { break }
                box.origin.y = p.y-8+CGFloat(i+1)*13
            }
            box.origin.x = min(max(2,box.origin.x),max(2,bounds.width-box.width-2))
            box.origin.y = min(max(2,box.origin.y),max(2,bounds.height-box.height-2))
            labels.append(box)
            c.setFillColor(UIColor.black.withAlphaComponent(0.78).cgColor);c.fill(box)
            text.draw(at:CGPoint(x:box.minX+2,y:box.minY+1),withAttributes:attrs)
        }
        let attrs:[NSAttributedString.Key:Any] = [.font:UIFont.monospacedSystemFont(ofSize:11,weight:.bold),.foregroundColor:UIColor.white]
        ("N ↑" as NSString).draw(at:CGPoint(x:bounds.width-36,y:6),withAttributes:attrs)
        let base = CGPoint(x:10,y:bounds.height-9)
        let originPoint = inverse(base)
        let end = point(originPoint+SIMD2<Double>(20,0))
        c.setStrokeColor(UIColor.white.cgColor);c.setLineWidth(2)
        c.move(to:base);c.addLine(to:CGPoint(x:end.x,y:base.y));c.strokePath()
        ("20 м" as NSString).draw(at:CGPoint(x:base.x,y:base.y-15),withAttributes:attrs)
        c.restoreGState()
    }
}
final class LabDiagnosticMap: UIView {
    let canvas = LabMapCanvas(frame:.zero)
    let plot = UIView()
    let summary = UILabel()
    let legend = UILabel()
    let backgroundButton = UIButton(type:.system)
    let pickButton = UIButton(type:.system)
    var map:MKMapView?
    var origin:CLLocationCoordinate2D?
    var centerReady = false
    var satellite = false
    var picking = false
    var lastSize = CGSize.zero
    var onPick:((CLLocationCoordinate2D)->Void)?
    var onSource:((Bool)->Void)?
    override init(frame:CGRect) {
        super.init(frame:frame)
        backgroundColor = UIColor(white:0.10,alpha:1)
        layer.cornerRadius = 9;clipsToBounds = true
        let stack = UIStackView();stack.axis = .vertical;stack.spacing = 2
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo:leadingAnchor,constant:3),stack.trailingAnchor.constraint(equalTo:trailingAnchor,constant:-3),stack.topAnchor.constraint(equalTo:topAnchor,constant:2),stack.bottomAnchor.constraint(equalTo:bottomAnchor,constant:-2)])
        summary.font = .systemFont(ofSize:11,weight:.semibold);summary.textColor = .white
        summary.numberOfLines = 2;summary.text = "Ожидание AR-привязки"
        summary.setContentCompressionResistancePriority(.required,for:.vertical)
        stack.addArrangedSubview(summary)
        stack.addArrangedSubview(plot)
        plot.clipsToBounds = true
        plot.addSubview(canvas)
        canvas.frame = plot.bounds;canvas.autoresizingMask = [.flexibleWidth,.flexibleHeight]
        canvas.onTap = { [weak self] p in
            guard let self = self,self.picking,let coordinate = self.coordinate(p) else { return }
            self.picking = false;self.pickButton.setTitle("Моя точка",for:.normal)
            self.onPick?(coordinate)
        }
        legend.numberOfLines = 2
        legend.font = .systemFont(ofSize:10);legend.textColor = .white
        let legendText = NSMutableAttributedString(string:"")
        for (i,pair) in [("GPS",UIColor.systemBlue),("Fusion",UIColor.systemPurple),("Выбр.",UIColor.systemCyan),("Сохр.",UIColor.systemGreen),("AR",UIColor.systemOrange),("CM",UIColor.systemYellow),("WMM",UIColor.systemPink),("Эт./старт",UIColor.white)].enumerated() {
            if i>0 { legendText.append(NSAttributedString(string:"  ")) }
            legendText.append(NSAttributedString(string:"● "+pair.0,attributes:[.foregroundColor:pair.1]))
        }
        legend.attributedText = legendText
        stack.addArrangedSubview(legend)
        backgroundButton.setTitle("Сетка / спутник",for:.normal);backgroundButton.tintColor = .white
        backgroundButton.addTarget(self,action:#selector(toggleBackground),for:.touchUpInside)
        pickButton.setTitle("Моя точка",for:.normal);pickButton.tintColor = .white
        pickButton.addTarget(self,action:#selector(togglePick),for:.touchUpInside)
        let row = UIStackView(arrangedSubviews:[backgroundButton,pickButton]);row.distribution = .fillEqually
        stack.addArrangedSubview(row)
    }
    required init?(coder:NSCoder) { fatalError("init(coder:) has not been implemented") }
    func coordinate(_ p:SIMD2<Double>) -> CLLocationCoordinate2D? {
        guard let o = origin else { return nil }
        let k = 111320*cos(o.latitude * .pi/180)
        guard abs(k)>1 else { return nil }
        return CLLocationCoordinate2D(latitude:o.latitude-p.y/111132,longitude:o.longitude+p.x/k)
    }
    func geo(_ c:CLLocationCoordinate2D) -> SIMD2<Double> {
        guard let o = origin else { return .zero }
        return SIMD2<Double>((c.longitude-o.longitude)*111320*cos(o.latitude * .pi/180),-(c.latitude-o.latitude)*111132)
    }
    func clearSnapshot() {
        origin=nil;centerReady=false;picking=false
        pickButton.setTitle("Моя точка",for:.normal)
        canvas.dots=[];canvas.links=[];canvas.rays=[]
        summary.text="Ожидание AR-привязки · новый кадр"
        canvas.setNeedsDisplay()
    }
    func update(origin:CLLocationCoordinate2D,dots:[LabMapCanvas.Dot],links:[LabMapCanvas.Line],rays:[LabMapCanvas.Ray],summary:String,hint:String) {
        self.origin = origin
        if !centerReady {
            let points = dots.map{$0.point}+[SIMD2<Double>(repeating:0)]
            let minX=points.map{$0.x}.min() ?? -100,maxX=points.map{$0.x}.max() ?? 100
            let minY=points.map{$0.y}.min() ?? -100,maxY=points.map{$0.y}.max() ?? 100
            canvas.gridCenter = SIMD2<Double>((minX+maxX)/2,(minY+maxY)/2)
            canvas.extent = SIMD2<Double>(max(180,maxX-minX+70),max(220,maxY-minY+70))
            centerReady=true
            updateRegion()
        }
        canvas.dots=dots;canvas.links=links;canvas.rays=rays
        self.summary.text=summary
        self.summary.accessibilityHint=hint
        canvas.setNeedsDisplay()
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        if lastSize != plot.bounds.size { lastSize=plot.bounds.size;updateRegion() }
    }
    func updateRegion() {
        guard satellite,let map=map,let c=coordinate(canvas.gridCenter),plot.bounds.width>1,plot.bounds.height>1 else { return }
        let scale = Double(canvas.scale)
        map.setRegion(MKCoordinateRegion(center:c,latitudinalMeters:Double(plot.bounds.height)/scale,longitudinalMeters:Double(plot.bounds.width)/scale),animated:false)
        canvas.setNeedsDisplay()
    }
    @objc func toggleBackground() {
        satellite.toggle()
        if satellite {
            if map==nil {
                let m=MKMapView(frame:plot.bounds);m.autoresizingMask=[.flexibleWidth,.flexibleHeight]
                m.mapType = .satellite;m.isRotateEnabled=false;m.isPitchEnabled=false
                m.isUserInteractionEnabled=false
                plot.insertSubview(m,belowSubview:canvas);map=m
            }
            map?.isHidden=false
            canvas.externalProject = { [weak self] p in
                guard let self=self,let map=self.map,let coordinate=self.coordinate(p) else { return .zero }
                return map.convert(coordinate,toPointTo:self.canvas)
            }
            canvas.externalInverse = { [weak self] p in
                guard let self=self,let map=self.map else { return .zero }
                return self.geo(map.convert(p,toCoordinateFrom:self.canvas))
            }
        } else {
            map?.removeFromSuperview();map=nil
            canvas.externalProject=nil;canvas.externalInverse=nil
        }
        canvas.satellite=satellite
        backgroundButton.setTitle(satellite ? "Спутник → сетка" : "Сетка → спутник",for:.normal)
        updateRegion();canvas.setNeedsDisplay();onSource?(satellite)
    }
    @objc func togglePick() {
        guard centerReady else { return }
        picking.toggle()
        pickButton.setTitle(picking ? "Нажми на свою точку" : "Моя точка",for:.normal)
    }
}
final class SurveyController: UIViewController, MKMapViewDelegate {
    let map = MKMapView()
    let info = UILabel()
    let mode = UISegmentedControl(items:["Камера","Объект"])
    let useOrigin = UISwitch()
    var initial: CLLocationCoordinate2D?
    var target: CLLocationCoordinate2D?
    var cameraHeight: Double = 1.5
    var objectHeight: Double = 18
    var onDone: ((CLLocationCoordinate2D,CLLocationCoordinate2D,Double,Bool)->Void)?
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        map.mapType = .satellite
        map.delegate = self
        map.translatesAutoresizingMaskIntoConstraints = false
        map.isPitchEnabled = false
        map.isRotateEnabled = false
        view.addSubview(map)
        let panel = UIStackView()
        panel.axis = .vertical
        panel.spacing = 8
        panel.translatesAutoresizingMaskIntoConstraints = false
        panel.isLayoutMarginsRelativeArrangement = true
        panel.layoutMargins = UIEdgeInsets(top:8,left:12,bottom:8,right:12)
        view.addSubview(panel)
        info.numberOfLines = 0
        info.font = .monospacedSystemFont(ofSize:13,weight:.medium)
        panel.addArrangedSubview(info)
        mode.selectedSegmentIndex = 0
        panel.addArrangedSubview(mode)
        let label = UILabel()
        label.text = "Использовать точку камеры вместо GPS"
        label.font = .systemFont(ofSize:13)
        label.numberOfLines = 0
        let row = UIStackView(arrangedSubviews:[label,useOrigin])
        row.alignment = .center
        panel.addArrangedSubview(row)
        let save = UIButton(type:.system)
        save.setTitle("Применить точки и дистанцию",for:.normal)
        save.addTarget(self,action:#selector(done),for:.touchUpInside)
        panel.addArrangedSubview(save)
        let close = UIButton(type:.system)
        close.setTitle("Отмена",for:.normal)
        close.addTarget(self,action:#selector(cancel),for:.touchUpInside)
        panel.addArrangedSubview(close)
        NSLayoutConstraint.activate([
            map.topAnchor.constraint(equalTo:view.safeAreaLayoutGuide.topAnchor),
            map.leadingAnchor.constraint(equalTo:view.leadingAnchor),
            map.trailingAnchor.constraint(equalTo:view.trailingAnchor),
            map.bottomAnchor.constraint(equalTo:panel.topAnchor),
            panel.leadingAnchor.constraint(equalTo:view.leadingAnchor),
            panel.trailingAnchor.constraint(equalTo:view.trailingAnchor),
            panel.bottomAnchor.constraint(equalTo:view.safeAreaLayoutGuide.bottomAnchor)
        ])
        let tap = UITapGestureRecognizer(target:self,action:#selector(pick(_:)))
        map.addGestureRecognizer(tap)
        if let center = initial ?? target {
            map.setRegion(MKCoordinateRegion(center:center,latitudinalMeters:250,longitudinalMeters:250),animated:false)
        }
        redraw()
    }
    @objc func pick(_ tap: UITapGestureRecognizer) {
        let p = map.convert(tap.location(in:map),toCoordinateFrom:map)
        if mode.selectedSegmentIndex == 0 { initial = p; mode.selectedSegmentIndex = 1 }
        else { target = p }
        redraw()
    }
    func distances() -> (Double,Double)? {
        guard let a = initial, let b = target else { return nil }
        let d = CLLocation(latitude:a.latitude,longitude:a.longitude).distance(from:CLLocation(latitude:b.latitude,longitude:b.longitude))
        return (d,hypot(d,objectHeight-cameraHeight))
    }
    func redraw() {
        map.removeAnnotations(map.annotations)
        map.removeOverlays(map.overlays)
        for (point,title) in [(initial,"Камера"),(target,"Объект")] {
            if let p = point {
                let a = MKPointAnnotation()
                a.coordinate = p
                a.title = title
                map.addAnnotation(a)
            }
        }
        if let a = initial, let b = target, let (d,r) = distances() {
            map.addOverlay(MKPolyline(coordinates:[a,b],count:2))
            info.text = String(format:"По земле: %.1f м | До бабла: %.1f м\nКамера %.6f, %.6f\nОбъект %.6f, %.6f",d,r,a.latitude,a.longitude,b.latitude,b.longitude)
        } else { info.text = "Выберите камеру и объект на спутниковой карте" }
    }
    func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
        let r = MKPolylineRenderer(overlay:overlay)
        r.strokeColor = .systemYellow
        r.lineWidth = 3
        return r
    }
    @objc func done() {
        guard let a = initial, let b = target, let (_,r) = distances(), r >= 1 else { return }
        dismiss(animated:true) { self.onDone?(a,b,r,self.useOrigin.isOn) }
    }
    @objc func cancel() { dismiss(animated:true) }
}

private final class FacadePicker: UIViewController {
    var instructions: String?
    var original = CLLocationCoordinate2D()
    var saved: CLLocationCoordinate2D?
    var onSave: ((CLLocationCoordinate2D?) -> Void)?
    private let map = MKMapView()
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem:.cancel,target:self,action:#selector(cancel))
        navigationItem.rightBarButtonItem = UIBarButtonItem(barButtonSystemItem:.save,target:self,action:#selector(save))
        let help = UILabel()
        help.numberOfLines = 0
        help.font = .preferredFont(forTextStyle:.subheadline)
        help.text = instructions ?? "Совместите крест с местом под центром вывески у стены. Исходная точка отмечена булавкой. Изменится только AR на этом телефоне."
        let reset = UIButton(type:.system)
        reset.setTitle("Удалить точку AR и вернуть исходную",for:.normal)
        reset.addTarget(self,action:#selector(clearPoint),for:.touchUpInside)
        reset.isHidden = saved == nil
        let mode = UISegmentedControl(items:["Карта","Спутник"])
        mode.selectedSegmentIndex = instructions == nil ? 0 : 1
        switchMap(mode)
        mode.addTarget(self,action:#selector(switchMap(_:)),for:.valueChanged)
        let stack = UIStackView(arrangedSubviews:[help,mode,map,reset])
        stack.axis = .vertical
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        let guide = view.safeAreaLayoutGuide
        let cross = UIImageView(image:UIImage(systemName:"plus.circle.fill"))
        cross.tintColor = .systemBlue
        cross.backgroundColor = .white
        cross.layer.cornerRadius = 14
        cross.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(cross)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo:guide.topAnchor,constant:8),
            stack.bottomAnchor.constraint(equalTo:guide.bottomAnchor,constant:-8),
            stack.leadingAnchor.constraint(equalTo:guide.leadingAnchor,constant:12),
            stack.trailingAnchor.constraint(equalTo:guide.trailingAnchor,constant:-12),
            cross.centerXAnchor.constraint(equalTo:map.centerXAnchor),
            cross.centerYAnchor.constraint(equalTo:map.centerYAnchor),
            cross.widthAnchor.constraint(equalToConstant:28),cross.heightAnchor.constraint(equalToConstant:28)
        ])
        map.isPitchEnabled = false
        map.isRotateEnabled = false
        let pin = MKPointAnnotation()
        pin.coordinate = original
        pin.title = instructions == nil ? "На карте" : "Исходная точка"
        map.addAnnotation(pin)
        let span = instructions == nil ? 85.0 : 180.0
        map.setRegion(MKCoordinateRegion(center:saved ?? original,latitudinalMeters:span,longitudinalMeters:span),animated:false)
    }
    @objc private func switchMap(_ sender:UISegmentedControl) {
        map.mapType = sender.selectedSegmentIndex == 0 ? .standard : .satellite
    }
    @objc private func cancel() { dismiss(animated:true) }
    @objc private func clearPoint() { onSave?(nil);cancel() }
    @objc private func save() {
        let point = map.convert(CGPoint(x:map.bounds.midX,y:map.bounds.midY),toCoordinateFrom:map)
        let base = CLLocation(latitude:original.latitude,longitude:original.longitude)
        guard CLLocationCoordinate2DIsValid(point),
              base.distance(from:CLLocation(latitude:point.latitude,longitude:point.longitude)) <= (instructions == nil ? 100 : 500) else {
            let alert = UIAlertController(title:"Проверьте точку",message:instructions == nil ? "Выберите фасад в пределах 100 м от заведения." : "Выберите точку в пределах 500 м.",preferredStyle:.alert)
            alert.addAction(UIAlertAction(title:"OK",style:.default))
            present(alert,animated:true)
            return
        }
        onSave?(point)
        cancel()
    }
}
