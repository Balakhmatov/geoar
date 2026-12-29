import UIKit
import ARKit
import SceneKit
import Vision
import CoreImage
import ImageIO
import AVFoundation
import simd

// Experimental scene recognition, deliberately independent of commercial placement.
// A feature-print match is evidence of appearance, not a 3D monument pose.
final class RurikExperience {
    private let isMill:Bool
    private let queue = DispatchQueue(label:"pullup.rurik.vision",qos:.userInitiated)
    private var dayReferences = [VNFeaturePrintObservation]()
    private var dayOnly = true
    private var loadingDay = false
    private var importingDay = false
    private struct DayPack:Decodable {
        struct Reference:Decodable { let name:String; let jpeg:Data }
        let version:Int
        let target:String
        let references:[Reference]
    }
    init(isMill:Bool=false) {
        self.isMill=isMill
        status=isMill ? "Мельница · импортируйте дневные опоры" : "Наведите на памятник"
    }
    private var dayURL:URL { folder.appendingPathComponent("day.json") }
    private var activeReferences:[VNFeaturePrintObservation] {
        isMill ? dayReferences + (dayOnly ? [] : references) : references
    }
    private var targetName:String { isMill ? "Мельницу" : "памятник" }
    private static func dayFeatures(_ data:Data)->[VNFeaturePrintObservation]? {
        guard data.count<=20_000_000,let pack=try? JSONDecoder().decode(DayPack.self,from:data),
              pack.version==1,pack.target=="melnitsa",(1...20).contains(pack.references.count) else{return nil}
        var result=[VNFeaturePrintObservation]()
        for ref in pack.references {
            guard ref.jpeg.count<=2_000_000,let image=Self.image(ref.jpeg),let fp=Self.feature(image) else{return nil}
            result.append(fp)
        }
        return result
    }
    func importDayPack(_ data:Data,completion:@escaping(Bool)->Void) {
        guard isMill,!importingDay,!loadingDay else {completion(false);return}
        reset();importingDay=true;status="Импорт дневных опор…"
        queue.async { [weak self] in
            guard let self=self else{return}
            let prints=Self.dayFeatures(data)
            var saved=false
            if prints != nil {
                do {
                    try FileManager.default.createDirectory(at:self.folder,withIntermediateDirectories:true)
                    try data.write(to:self.dayURL,options:.atomic);saved=true
                } catch {}
            }
            DispatchQueue.main.async {
                self.importingDay=false
                if saved,let prints=prints {
                    self.reset();self.dayReferences=prints;self.dayOnly=true
                    self.setReadyStatus();completion(true)
                } else {self.status="Ошибка импорта дневных опор";completion(false)}
            }
        }
    }
    func toggleDayOnly() {
        guard isMill,!importingDay,!loadingDay else{return}
        reset();dayOnly.toggle();setReadyStatus()
    }
    private let ci = CIContext()
    private var references = [VNFeaturePrintObservation]()
    private var loaded = false
    private var generation = 0
    private var busy = false
    private var last:TimeInterval = 0
    private var hits = 0
    private var root:SCNNode?
    private var localCount = 0
    private let speaker = AVSpeechSynthesizer()
    private var player:AVAudioPlayer?
    private let threshold:Float = 8.0 // Revision 1, provisional; tune on night footage.
    private(set) var status = "Наведите на памятник"
    private var folder:URL {
        FileManager.default.urls(for:.documentDirectory,in:.userDomainMask)[0].appendingPathComponent(isMill ? "MelnitsaReferences" : "RurikReferences",isDirectory:true)
    }

    private static func request() -> VNGenerateImageFeaturePrintRequest {
        let r = VNGenerateImageFeaturePrintRequest()
        r.revision = 1
        r.imageCropAndScaleOption = .centerCrop
        return r
    }
    private static func feature(_ image:CGImage) -> VNFeaturePrintObservation? {
        let r=request()
        try? VNImageRequestHandler(cgImage:image,options:[:]).perform([r])
        return r.results?.first as? VNFeaturePrintObservation
    }
    private static func feature(_ buffer:CVPixelBuffer) -> VNFeaturePrintObservation? {
        let r=request()
        try? VNImageRequestHandler(cvPixelBuffer:buffer,orientation:.right,options:[:]).perform([r])
        return r.results?.first as? VNFeaturePrintObservation
    }
    private static func image(_ data:Data) -> CGImage? {
        guard let src=CGImageSourceCreateWithData(data as CFData,nil) else {return nil}
        return CGImageSourceCreateThumbnailAtIndex(src,0,[
            kCGImageSourceCreateThumbnailFromImageAlways:true,
            kCGImageSourceCreateThumbnailWithTransform:true,
            kCGImageSourceThumbnailMaxPixelSize:1024
        ] as CFDictionary)
    }
    func loadReferences() {
        guard !loaded else {return}
        loaded=true
        try? FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true)
        let local = (try? FileManager.default.contentsOfDirectory(at:folder,includingPropertiesForKeys:nil)) ?? []
        let files = local.filter{$0.pathExtension.lowercased()=="jpg"}.prefix(20)
        localCount=files.count
        status="Загрузка опор…"
        queue.async { [weak self] in
            var result=[VNFeaturePrintObservation]()
            for url in files {
                if let data=try? Data(contentsOf:url),let img=Self.image(data),let fp=Self.feature(img){result.append(fp)}
            }
            DispatchQueue.main.async {
                guard let self=self else{return}
                self.references.append(contentsOf:result)
                self.setReadyStatus()
            }
        }
        if isMill {
            loadingDay=true
            let url=dayURL
            queue.async { [weak self] in
                let result=(try? Data(contentsOf:url)).flatMap{Self.dayFeatures($0)} ?? []
                DispatchQueue.main.async {
                    guard let self=self else{return}
                    self.loadingDay=false
                    self.dayReferences=result
                    self.setReadyStatus()
                }
            }
            return
        }
        // Licensed Commons starter photos. Network failure never blocks the field test.
        let names = [
            "Veliky Novgorod. Monument Millennium of Russia P7211122 2645.jpg",
            "Памятник \"Тысячелетие России.\".jpg",
            "Памятник «Тысячелетие России» (Великий Новгород).jpg"
        ]
        for name in names {
            let encoded=name.replacingOccurrences(of:" ",with:"_").addingPercentEncoding(withAllowedCharacters:.urlPathAllowed)
            guard let encoded=encoded,let url=URL(string:"https://commons.wikimedia.org/wiki/Special:FilePath/"+encoded+"?width=960") else {continue}
            var request=URLRequest(url:url,timeoutInterval:15)
            request.setValue("PullUpAR field test/11.8 (website.pullup.artest)",forHTTPHeaderField:"User-Agent")
            URLSession.shared.dataTask(with:request) { [weak self] data,_,_ in
                guard let self=self,let data=data,data.count<12_000_000 else{return}
                self.queue.async {
                    guard let image=Self.image(data),let fp=Self.feature(image) else{return}
                    DispatchQueue.main.async { self.references.append(fp);self.setReadyStatus() }
                }
            }.resume()
        }
    }
    private func setReadyStatus() {
        guard root == nil else{return}
        if isMill {
            if importingDay || loadingDay {status="Загрузка дневных опор…";return}
            let mode=dayOnly ? "только день" : "день + ночь"
            status=dayReferences.isEmpty ? "Мельница · импортируйте дневной JSON" : "Мельница · день: \(dayReferences.count), ночь: \(references.count) · \(mode)"
            return
        }
        status=references.isEmpty ? "Нет опор · наведите на памятник и нажмите Фотоопора +" : "Опор: \(references.count) · наведите на памятник"
    }
    func capture(frame:ARFrame) {
        guard localCount<20 else {status="Лимит: 20 ночных опор";return}
        guard !busy,!loadingDay,!importingDay else {status="Обработка кадра · попробуйте ещё раз";return}
        let input=CIImage(cvPixelBuffer:frame.capturedImage).oriented(.right)
        guard let cg=ci.createCGImage(input,from:input.extent) else{return}
        let size=CGSize(width:512,height:512*CGFloat(cg.height)/CGFloat(cg.width))
        let scaled=UIGraphicsImageRenderer(size:size).image{_ in UIImage(cgImage:cg).draw(in:CGRect(origin:.zero,size:size))}
        guard let data=scaled.jpegData(compressionQuality:0.87),let img=scaled.cgImage else{return}
        let file=folder.appendingPathComponent(UUID().uuidString+".jpg")
        do {
            try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true)
            try data.write(to:file,options:.atomic)
        } catch {status="Не удалось сохранить фотоопору";return}
        localCount += 1
        let token=generation
        busy=true
        status="Сохранено ночных опор: \(localCount)"
        queue.async { [weak self] in
            let fp=Self.feature(img)
            DispatchQueue.main.async {
                guard let self=self else{return}
                if let fp=fp {self.references.append(fp)}
                guard self.generation==token else{return}
                self.busy=false;self.hits=0;self.last=frame.timestamp+1.0;self.setReadyStatus()
            }
        }
    }
    func reset() {
        generation += 1
        root?.removeFromParentNode();root=nil
        player?.stop();player=nil
        speaker.stopSpeaking(at:.immediate)
        busy=false;hits=0;last=0
        setReadyStatus()
    }
    func update(frame:ARFrame,scene:ARSCNView,log:@escaping(String)->Void) {
        guard case .normal=frame.camera.trackingState else {
            root?.isHidden=true;hits=0;return
        }
        root?.isHidden=false
        guard root==nil,!activeReferences.isEmpty,!busy,!loadingDay,!importingDay,frame.timestamp-last>=0.35 else{return}
        last=frame.timestamp;busy=true
        let refs=activeReferences,token=generation,buffer=frame.capturedImage,pose=frame.camera.transform
        let mode=isMill ? (dayOnly ? "day" : "day+night") : "monument"
        queue.async { [weak self,weak scene] in
            var best=Float.infinity
            if let fp=Self.feature(buffer) {
                for ref in refs {
                    var d:Float=0
                    if (try? fp.computeDistance(&d,to:ref)) != nil {best=min(best,d)}
                }
            }
            DispatchQueue.main.async {
                guard let self=self,let scene=scene,self.generation==token else{return}
                self.busy=false
                guard self.root==nil,let current=scene.session.currentFrame,case .normal=current.camera.trackingState else {self.hits=0;return}
                let delta=simd_distance(pose.columns.2,current.camera.transform.columns.2)
                guard delta<0.25,current.timestamp-frame.timestamp<1.5 else{self.hits=0;return}
                self.hits=best<=self.threshold ? self.hits+1:0
                self.status=String(format:"%@ · опор: %d · дистанция %.2f / %.1f · %d/2",mode,refs.count,best,self.threshold,self.hits)
                log("\(self.isMill ? "MELNITSA" : "RURIK") mode=\(mode) refs=\(refs.count) score=\(best) hits=\(self.hits) arLight=\(current.lightEstimate?.ambientIntensity ?? -1)")
                if self.hits>=2 {self.show(frame:current,scene:scene,source:"vision")}
            }
        }
    }
    func show(frame:ARFrame,scene:ARSCNView,source:String) {
        guard root==nil,case .normal=frame.camera.trackingState else{return}
        guard let url=Bundle.main.url(forResource:"RurikHologram",withExtension:"png"),
              let image=UIImage(contentsOfFile:url.path) else {status="Ошибка: нет RurikHologram.png";return}
        let t=frame.camera.transform
        let cam=SIMD3<Float>(t.columns.3.x,t.columns.3.y,t.columns.3.z)
        let forward=SIMD3<Float>(-t.columns.2.x,0,-t.columns.2.z)
        guard simd_length(forward)>0.1 else{return}
        // Fixed local world position, 5 m ahead. This is not a surveyed monument anchor.
        let anchor=SCNNode()
        anchor.name="rurik-hologram"
        anchor.simdPosition=cam+simd_normalize(forward)*5+SIMD3<Float>(0,0.12,0)
        let height:CGFloat=3.25
        let plane=SCNPlane(width:height*image.size.width/image.size.height,height:height)
        let material=SCNMaterial()
        material.diffuse.contents=image
        material.lightingModel = .constant
        material.isDoubleSided=true
        material.blendMode = .alpha
        material.transparencyMode = .aOne
        material.writesToDepthBuffer=false
        plane.materials=[material]
        let visual=SCNNode(geometry:plane)
        let billboard=SCNBillboardConstraint();billboard.freeAxes = .Y
        visual.constraints=[billboard]
        anchor.addChildNode(visual)
        scene.scene.rootNode.addChildNode(anchor)
        root=anchor
        anchor.opacity=0
        visual.scale=SCNVector3(0.82,0.82,0.82)
        let fade=SCNAction.fadeOpacity(to:0.88,duration:0.8)
        fade.timingMode = .easeOut
        let grow=SCNAction.scale(to:1,duration:0.8)
        grow.timingMode = .easeOut
        anchor.runAction(fade);visual.runAction(grow)
        status=isMill ? (source=="vision" ? "Мельница · распознано Vision" : "Мельница · ручной показ") : (source=="vision" ? "Рюрик · распознан памятник" : "Рюрик · ручной показ")
        narrate()
    }
    private func narrate() {
        try? AVAudioSession.sharedInstance().setCategory(.playback,mode:.spokenAudio,options:[.duckOthers])
        try? AVAudioSession.sharedInstance().setActive(true)
        if !isMill,let url=Bundle.main.url(forResource:"RurikNarration",withExtension:"mp3"),
           let audio=try? AVAudioPlayer(contentsOf:url) {
            player=audio;audio.play();return
        }
        let speech=AVSpeechUtterance(string:isMill ? "Вы нашли Мельницу! Здесь продают свежие пирожки, хлеб и выпечку. Добро пожаловать в PullUp!" : "Перед вами Рюрик. Согласно летописному преданию, в восемьсот шестьдесят втором году варяжского князя призвали на Русь. Спустя тысячу лет, в тысяча восемьсот шестьдесят втором году, в Великом Новгороде открыли этот памятник. Фигура Рюрика символизирует начало российской государственности.")
        speech.voice=AVSpeechSynthesisVoice(language:"ru-RU")
        speech.rate=AVSpeechUtteranceDefaultSpeechRate*0.9
        speaker.speak(speech)
    }
}
