import UIKit
import ARKit
import SceneKit
import simd

// v11.5 environmental art lab. No change to geo placement or tracking.
// Depth-only detected planes approximate occlusion on non-LiDAR phones.
// Spill is a clipped transparent radial patch on the actual plane polygon,
// NOT a claim of full scene reconstruction or physical relighting.
final class CommercialEnvironment {
    private let root=SCNNode()
    private let ambient=SCNLight(),key=SCNLight(),fill=SCNLight(),point=SCNLight()
    private let pointNode=SCNNode()
    private var planes:[UUID:SCNNode]=[:]
    private var lastUpdate:TimeInterval=0
    private var night=false
    private let mask=1<<6
    private lazy var halo:UIImage = {
        let f=UIGraphicsImageRendererFormat();f.scale=1;f.opaque=false
        return UIGraphicsImageRenderer(size:CGSize(width:128,height:128),format:f).image { ctx in
            let colors=[UIColor(white:1,alpha:0.72).cgColor,UIColor(white:1,alpha:0.25).cgColor,UIColor(white:1,alpha:0).cgColor]
            if let g=CGGradient(colorsSpace:CGColorSpaceCreateDeviceRGB(),colors:colors as CFArray,locations:[0,0.42,1]) {
                ctx.cgContext.drawRadialGradient(g,startCenter:CGPoint(x:64,y:64),startRadius:0,endCenter:CGPoint(x:64,y:64),endRadius:62,options:[.drawsAfterEndLocation])
            }
        }
    }()
    func attach(to scene:SCNScene) {
        guard root.parent==nil else {return}
        root.name="commercial-environment"
        scene.rootNode.addChildNode(root)
        for (light,type,angles) in [(ambient,SCNLight.LightType.ambient,SCNVector3Zero),(key,.directional,SCNVector3(-0.75,-0.5,0)),(fill,.directional,SCNVector3(-0.15,2.1,0))] {
            light.type=type;light.categoryBitMask=mask
            let node=SCNNode();node.light=light;node.eulerAngles=angles;root.addChildNode(node)
        }
        point.type = .omni;point.categoryBitMask=mask
        point.attenuationStartDistance=0.5;point.attenuationEndDistance=12
        pointNode.light=point;root.addChildNode(pointNode)
        setNight(night)
    }
    func reset() {
        for node in planes.values {node.removeFromParentNode()}
        planes.removeAll();lastUpdate=0
        root.removeFromParentNode()
        root.childNodes.forEach{$0.removeFromParentNode()}
    }
    func setNight(_ value:Bool) {
        night=value
        ambient.color=UIColor(white:1,alpha:1);ambient.intensity=value ? 700 : 1150
        key.color=value ? UIColor(red:0.84,green:0.9,blue:1,alpha:1) : UIColor(white:1,alpha:1)
        key.intensity=value ? 1150 : 1550
        fill.color=value ? UIColor(red:1,green:0.86,blue:0.74,alpha:1) : UIColor(white:1,alpha:1)
        fill.intensity=value ? 650 : 850
    }
    func markVisual(_ node:SCNNode) {
        node.categoryBitMask=mask
        node.enumerateChildNodes {child,_ in child.categoryBitMask=self.mask}
    }
    private func planeMesh(_ anchor:ARPlaneAnchor,uv:[CGPoint]?=nil)->SCNGeometry? {
        let vertices=anchor.geometry.vertices
        let indices=anchor.geometry.triangleIndices
        guard vertices.count>=3,indices.count>=3 else {return nil}
        var sources=[SCNGeometrySource(vertices:vertices.map{SCNVector3($0.x,$0.y,$0.z)})]
        if let uv=uv,uv.count==vertices.count {sources.append(SCNGeometrySource(textureCoordinates:uv))}
        return SCNGeometry(sources:sources,elements:[SCNGeometryElement(indices:indices,primitiveType:.triangles)])
    }
    func update(frame:ARFrame,ad:SCNNode?,size:Float,neon:Bool,occlusion:Bool,spill:Bool) {
        guard frame.timestamp-lastUpdate>=0.20 else {return}
        lastUpdate=frame.timestamp
        guard case .normal=frame.camera.trackingState else {
            planes.values.forEach{$0.isHidden=true};point.intensity=0;return
        }
        let visible=ad != nil && ad?.isHidden==false && ad?.childNodes.isEmpty==false
        let origin=ad?.simdWorldPosition ?? .zero
        let color=neon ? UIColor(red:1,green:0.10,blue:0.48,alpha:1) : UIColor(red:1,green:0.78,blue:0.48,alpha:1)
        point.color=color;point.intensity=visible && spill ? (night ? 900 : 350) : 0
        pointNode.simdPosition=origin+SIMD3<Float>(0,size*0.25,size*0.35)
        let t=frame.camera.transform
        let camera=SIMD3<Float>(t.columns.3.x,t.columns.3.y,t.columns.3.z)
        let candidates=frame.anchors.compactMap{$0 as? ARPlaneAnchor}.filter { a in
            let p=a.transform*SIMD4<Float>(a.center.x,a.center.y,a.center.z,1)
            return simd_distance(SIMD3<Float>(p.x,p.y,p.z),camera)<18
        }.sorted { a,b in
            let pa=a.transform.columns.3,pb=b.transform.columns.3
            return simd_distance(SIMD3<Float>(pa.x,pa.y,pa.z),camera)<simd_distance(SIMD3<Float>(pb.x,pb.y,pb.z),camera)
        }
        let active=Set(candidates.prefix(12).map{$0.identifier})
        for id in Array(planes.keys) where !active.contains(id) {
            planes.removeValue(forKey:id)?.removeFromParentNode()
        }
        for a in candidates.prefix(12) {
            let group:SCNNode
            if let old=planes[a.identifier] {group=old}
            else {group=SCNNode();root.addChildNode(group);planes[a.identifier]=group}
            group.simdTransform=a.transform;group.isHidden=false
            group.childNodes.forEach{$0.removeFromParentNode()}
            if occlusion,let mesh=planeMesh(a) {
                let m=SCNMaterial();m.colorBufferWriteMask=[]
                m.writesToDepthBuffer=true;m.readsFromDepthBuffer=true;m.isDoubleSided=true
                mesh.materials=[m]
                let n=SCNNode(geometry:mesh);n.renderingOrder = -20
                group.addChildNode(n)
            }
            guard visible,spill else {continue}
            let local=simd_inverse(a.transform)*SIMD4<Float>(origin.x,origin.y,origin.z,1)
            let radius=max(1.0,min(8.0,size*1.7))
            let distance=abs(local.y)
            guard distance<radius else {continue}
            let spread=sqrt(max(0.01,radius*radius-distance*distance))
            let uv=a.geometry.vertices.map { p in
                CGPoint(x:CGFloat(0.5+(p.x-local.x)/(2*spread)),y:CGFloat(0.5+(p.z-local.z)/(2*spread)))
            }
            guard let mesh=planeMesh(a,uv:uv) else {continue}
            let m=SCNMaterial();m.diffuse.contents=halo
            m.diffuse.wrapS = .clamp;m.diffuse.wrapT = .clamp
            m.lightingModel = .constant;m.blendMode = .add
            m.writesToDepthBuffer=false;m.readsFromDepthBuffer=true;m.isDoubleSided=true
            // Multiply RGB with a colour using diffuse intensity's texture
            // tint via emission isn't reliable across SceneKit render paths;
            // use a colour-specific RGBA image generated once below instead.
            m.diffuse.contents=coloredHalo(neon:neon)
            mesh.materials=[m]
            let n=SCNNode(geometry:mesh)
            n.position.y=local.y>=0 ? 0.008 : -0.008
            n.renderingOrder = -19
            n.opacity=CGFloat((night ? 0.75 : 0.28)*pow(max(0,1-distance/radius),1.5))
            group.addChildNode(n)
        }
    }
    private lazy var pinkHalo=makeColoredHalo(UIColor(red:1,green:0.10,blue:0.48,alpha:1))
    private lazy var warmHalo=makeColoredHalo(UIColor(red:1,green:0.78,blue:0.48,alpha:1))
    private func coloredHalo(neon:Bool)->UIImage {neon ? pinkHalo : warmHalo}
    private func makeColoredHalo(_ color:UIColor)->UIImage {
        let f=UIGraphicsImageRendererFormat();f.scale=1;f.opaque=false
        return UIGraphicsImageRenderer(size:CGSize(width:128,height:128),format:f).image {ctx in
            let colors=[color.withAlphaComponent(0.8).cgColor,color.withAlphaComponent(0.30).cgColor,color.withAlphaComponent(0).cgColor]
            if let g=CGGradient(colorsSpace:CGColorSpaceCreateDeviceRGB(),colors:colors as CFArray,locations:[0,0.42,1]) {
                ctx.cgContext.drawRadialGradient(g,startCenter:CGPoint(x:64,y:64),startRadius:0,endCenter:CGPoint(x:64,y:64),endRadius:62,options:[.drawsAfterEndLocation])
            }
        }
    }
}
