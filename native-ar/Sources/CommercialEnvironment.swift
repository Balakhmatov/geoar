import UIKit
import ARKit
import SceneKit
import CoreFoundation
import simd

// v11.6 environmental art lab. No change to geo placement or tracking.
// Depth-only detected planes approximate occlusion on non-LiDAR phones.
// Spill is a clipped transparent radial patch on the actual plane polygon,
// NOT a claim of full scene reconstruction or physical relighting.
final class CommercialEnvironment {
    private let root=SCNNode()
    private let ambient=SCNLight(),key=SCNLight(),fill=SCNLight()
    private(set) var diagnostics="H=0 V=0 mask=0 spill=0 shadow=0"
    private var planes:[UUID:SCNNode]=[:]
    private var lastUpdate:TimeInterval=0
    private var night=false
    private let mask=1<<6
    private weak var activeScene:SCNScene?
    private var originalEnvironment:Any?
    private var originalIntensity:CGFloat=1
    // A soft studio-sky probe keeps PBR textured materials readable even
    // when the real camera exposure or AR light estimate is low.
    private lazy var daySky=makeSky(night:false)
    private lazy var nightSky=makeSky(night:true)
    private func makeSky(night:Bool)->UIImage {
        let f=UIGraphicsImageRendererFormat();f.scale=1;f.opaque=true
        return UIGraphicsImageRenderer(size:CGSize(width:512,height:256),format:f).image { ctx in
            let colors:[UIColor] = night
              ? [UIColor(red:0.72,green:0.78,blue:0.93,alpha:1),UIColor(white:0.58,alpha:1),UIColor(red:0.43,green:0.39,blue:0.37,alpha:1)]
              : [UIColor(red:0.96,green:0.98,blue:1,alpha:1),UIColor(white:0.87,alpha:1),UIColor(white:0.63,alpha:1)]
            if let g=CGGradient(colorsSpace:CGColorSpaceCreateDeviceRGB(),colors:colors.map{$0.cgColor} as CFArray,locations:[0,0.55,1]) {
                ctx.cgContext.drawLinearGradient(g,start:.zero,end:CGPoint(x:0,y:256),options:[.drawsBeforeStartLocation,.drawsAfterEndLocation])
            }
        }
    }
    func attach(to scene:SCNScene) {
        guard root.parent==nil else {return}
        root.name="commercial-environment"
        activeScene=scene
        originalEnvironment=scene.lightingEnvironment.contents
        originalIntensity=scene.lightingEnvironment.intensity
        scene.rootNode.addChildNode(root)
        for (light,type,angles) in [(ambient,SCNLight.LightType.ambient,SCNVector3Zero),(key,.directional,SCNVector3(-0.75,-0.5,0)),(fill,.directional,SCNVector3(-0.15,2.1,0))] {
            light.type=type;light.categoryBitMask=mask
            let node=SCNNode();node.light=light;node.eulerAngles=angles;root.addChildNode(node)
        }
        setNight(night)
    }
    func reset() {
        for node in planes.values {node.removeFromParentNode()}
        planes.removeAll();lastUpdate=0;diagnostics="H=0 V=0 mask=0 spill=0 shadow=0"
        if let scene=activeScene {
            scene.lightingEnvironment.contents=originalEnvironment
            scene.lightingEnvironment.intensity=originalIntensity
        }
        activeScene=nil;originalEnvironment=nil
        root.removeFromParentNode()
        root.childNodes.forEach{$0.removeFromParentNode()}
    }
    func setNight(_ value:Bool) {
        night=value
        if let scene=activeScene {
            scene.lightingEnvironment.contents=value ? nightSky : daySky
            scene.lightingEnvironment.intensity=value ? 0.62 : 0.72
        }
        ambient.color=UIColor(white:1,alpha:1);ambient.intensity=value ? 410 : 390
        key.color=value ? UIColor(red:0.84,green:0.9,blue:1,alpha:1) : UIColor(white:1,alpha:1)
        key.intensity=value ? 540 : 680
        fill.color=value ? UIColor(red:1,green:0.86,blue:0.74,alpha:1) : UIColor(white:1,alpha:1)
        fill.intensity=value ? 230 : 200
    }
    func markVisual(_ node:SCNNode) {
        node.categoryBitMask=mask
        node.enumerateChildNodes {child,_ in child.categoryBitMask=self.mask | (child.categoryBitMask & (1<<7))}
    }
    private func planeMesh(_ anchor:ARPlaneAnchor,uv:[CGPoint]?=nil)->SCNGeometry? {
        let vertices=anchor.geometry.vertices
        let indices=anchor.geometry.triangleIndices
        guard vertices.count>=3,indices.count>=3 else {return nil}
        var sources=[SCNGeometrySource(vertices:vertices.map{SCNVector3($0.x,$0.y,$0.z)})]
        if let uv=uv,uv.count==vertices.count {sources.append(SCNGeometrySource(textureCoordinates:uv))}
        return SCNGeometry(sources:sources,elements:[SCNGeometryElement(indices:indices,primitiveType:.triangles)])
    }
    // v11.6: lights for product shading and light patches on the CAMERA
    // image are independent. Never illuminate the emitting ad with its own
    // spill light. Use detected polygons only; no invented depth for trees.
    func update(frame:ARFrame,ad:SCNNode?,size:Float,neon:Bool,occlusion:Bool,spill:Bool,shadow:Bool,debug:Bool) {
        guard frame.timestamp-lastUpdate>=0.15 else {return}
        lastUpdate=frame.timestamp
        guard case .normal=frame.camera.trackingState else {
            planes.values.forEach{$0.isHidden=true}
            diagnostics="tracking limited";return
        }
        let visible=ad != nil && ad?.isHidden==false && ad?.childNodes.isEmpty==false
        let origin=ad?.simdWorldPosition ?? .zero
        let t=frame.camera.transform
        let camera=SIMD3<Float>(t.columns.3.x,t.columns.3.y,t.columns.3.z)
        let all=frame.anchors.compactMap{$0 as? ARPlaneAnchor}
        let candidates=all.filter { a in
            let p=a.transform*SIMD4<Float>(a.center.x,a.center.y,a.center.z,1)
            return simd_distance(SIMD3<Float>(p.x,p.y,p.z),camera)<18
        }.sorted { a,b in
            let pa=a.transform.columns.3,pb=b.transform.columns.3
            return simd_distance(SIMD3<Float>(pa.x,pa.y,pa.z),camera)<simd_distance(SIMD3<Float>(pb.x,pb.y,pb.z),camera)
        }
        let nearby=Array(candidates.prefix(12))
        let active=Set(nearby.map{$0.identifier})
        for id in Array(planes.keys) where !active.contains(id) {
            planes.removeValue(forKey:id)?.removeFromParentNode()
        }
        // Select the nearest plausible horizontal receiver below the model.
        // This is a soft grounding shadow, not a directional ray-traced shadow.
        var shadowID:UUID?,shadowGap=Float.greatestFiniteMagnitude
        if shadow,visible,!neon {
            for a in nearby where a.alignment == .horizontal {
                let local=simd_inverse(a.transform)*SIMD4<Float>(origin.x,origin.y,origin.z,1)
                guard local.y>0.02,local.y<5,local.y<shadowGap,
                      overlaps(a,x:local.x,z:local.z,radius:max(0.3,size*0.65)) else {continue}
                shadowGap=local.y;shadowID=a.identifier
            }
        }
        var masks=0,patches=0,shadows=0
        for a in nearby {
            let group:SCNNode
            if let old=planes[a.identifier] {group=old}
            else {group=SCNNode();root.addChildNode(group);planes[a.identifier]=group}
            group.simdTransform=a.transform;group.isHidden=false
            group.childNodes.forEach{$0.removeFromParentNode()}
            let camLocal=simd_inverse(a.transform)*SIMD4<Float>(camera.x,camera.y,camera.z,1)
            let side:Float=camLocal.y>=0 ? 1 : -1
            if occlusion,let mesh=planeMesh(a) {
                let m=SCNMaterial();m.colorBufferWriteMask=[]
                m.lightingModel = .constant
                m.writesToDepthBuffer=true;m.readsFromDepthBuffer=true;m.isDoubleSided=true
                mesh.materials=[m]
                let n=SCNNode(geometry:mesh);n.renderingOrder = -30
                group.addChildNode(n);masks += 1
            }
            if debug,let mesh=planeMesh(a) {
                let m=SCNMaterial()
                m.diffuse.contents=(a.alignment == .vertical ? UIColor.systemCyan : UIColor.systemGreen).withAlphaComponent(0.25)
                m.lightingModel = .constant;m.blendMode = .alpha
                m.writesToDepthBuffer=false;m.readsFromDepthBuffer=true;m.isDoubleSided=true
                mesh.materials=[m]
                let n=SCNNode(geometry:mesh);n.position.y=side*0.012;n.renderingOrder = -27
                group.addChildNode(n)
            }
            guard visible else {continue}
            let local=simd_inverse(a.transform)*SIMD4<Float>(origin.x,origin.y,origin.z,1)
            // Offset receiver decals toward the CAMERA, not toward the ad.
            // Prevent the depth-only plane from masking its own light patch.
            if shadowID==a.identifier {
                let radius=max(0.3,min(3.0,size*0.58+shadowGap*0.16))
                let opacity=max(0.12,0.50-shadowGap*0.065)
                if let n=patch(a,x:local.x,z:local.z,radius:radius,image:shadowHalo,alpha:opacity,side:side,order:-25) {
                    group.addChildNode(n);shadows += 1
                }
            }
            guard spill else {continue}
            let radius=max(2.2,min(12.0,size*(neon ? 4.0 : 3.2)))
            let distance=abs(local.y)
            // No glow through the back of a wall. Source and camera must be
            // on the same side. Check projected footprint before making a patch.
            guard distance<radius,local.y*camLocal.y>=0 else {continue}
            let spread=sqrt(max(0.01,radius*radius-distance*distance))
            guard overlaps(a,x:local.x,z:local.z,radius:spread) else {continue}
            let strength:Float=(night ? 0.92 : 0.48)*(neon ? 1 : 0.82)
            let opacity=strength*pow(max(0,1-distance/radius),0.9)
            if let n=patch(a,x:local.x,z:local.z,radius:spread,image:coloredHalo(neon:neon),alpha:opacity,side:side,order:-24) {
                group.addChildNode(n);patches += 1
            }
        }
        let horizontal=all.filter{$0.alignment == .horizontal}.count
        let vertical=all.filter{$0.alignment == .vertical}.count
        diagnostics="H=\(horizontal) V=\(vertical) mask=\(masks) spill=\(patches) shadow=\(shadows)"
    }
    private func overlaps(_ a:ARPlaneAnchor,x:Float,z:Float,radius:Float)->Bool {
        let v=a.geometry.vertices
        guard let loX=v.map({$0.x}).min(),let hiX=v.map({$0.x}).max(),
              let loZ=v.map({$0.z}).min(),let hiZ=v.map({$0.z}).max() else {return false}
        let dx=max(loX-x,max(0,x-hiX)),dz=max(loZ-z,max(0,z-hiZ))
        return dx*dx+dz*dz<=radius*radius
    }
    private func patch(_ a:ARPlaneAnchor,x:Float,z:Float,radius:Float,image:UIImage,alpha:Float,side:Float,order:Int)->SCNNode? {
        let uv=a.geometry.vertices.map { p in
            CGPoint(x:CGFloat(0.5+(p.x-x)/(2*radius)),y:CGFloat(0.5+(p.z-z)/(2*radius)))
        }
        guard let mesh=planeMesh(a,uv:uv) else {return nil}
        let m=SCNMaterial()
        m.diffuse.contents=image
        m.diffuse.wrapS = .clamp;m.diffuse.wrapT = .clamp
        m.lightingModel = .constant;m.blendMode = .alpha
        m.writesToDepthBuffer=false;m.readsFromDepthBuffer=true;m.isDoubleSided=true
        mesh.materials=[m]
        let n=SCNNode(geometry:mesh)
        n.position.y=side*0.016;n.renderingOrder=order;n.opacity=CGFloat(alpha)
        return n
    }
    private lazy var shadowHalo=makeColoredHalo(.black)
    private lazy var pinkHalo=makeColoredHalo(UIColor(red:1,green:0.10,blue:0.48,alpha:1))
    private lazy var warmHalo=makeColoredHalo(UIColor(red:1,green:0.49,blue:0.12,alpha:1))
    private func coloredHalo(neon:Bool)->UIImage {neon ? pinkHalo : warmHalo}
    private func makeColoredHalo(_ color:UIColor)->UIImage {
        let f=UIGraphicsImageRendererFormat();f.scale=1;f.opaque=false
        return UIGraphicsImageRenderer(size:CGSize(width:128,height:128),format:f).image {ctx in
            let colors=[color.withAlphaComponent(0.90).cgColor,color.withAlphaComponent(0.38).cgColor,color.withAlphaComponent(0).cgColor]
            if let g=CGGradient(colorsSpace:CGColorSpaceCreateDeviceRGB(),colors:colors as CFArray,locations:[0,0.42,1]) {
                ctx.cgContext.drawRadialGradient(g,startCenter:CGPoint(x:64,y:64),startRadius:0,endCenter:CGPoint(x:64,y:64),endRadius:62,options:[.drawsAfterEndLocation])
            }
        }
    }
}
