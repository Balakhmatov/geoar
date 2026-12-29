import UIKit
import SceneKit
import CoreFoundation
import CoreImage
import simd

// v11.4: native neon plus imported, textured USDZ geometry. No flat product icon.
// Only descendants of the immutable world-position root may animate.
// Neon = round physical tube + transparent soft halo, never a filled sign.
enum CommercialFormat:Int,CaseIterable {
    case neon, billboard, spatial, matryoshka, cake
    var title:String {
        switch self {case .neon:return "Неон";case .billboard:return "2,5D";case .spatial:return "3D";case .matryoshka:return "Матрёшка";case .cake:return "Торт"}
    }
}

enum CommercialVisuals {
    typealias P = SIMD2<Float>
    private struct Stroke {
        let points:[P]
        let color:UIColor
        var radius:Float = 0.036
    }
    private static let pink=UIColor(red:1,green:0.035,blue:0.48,alpha:1)
    private static let cyan=UIColor(red:0.04,green:0.83,blue:1,alpha:1)
    private static let gold=UIColor(red:1,green:0.67,blue:0.16,alpha:1)
    private static func curve(_ a:P,_ b:P,_ c:P,_ d:P)->[P] {
        (0...48).map { i in
            let t=Float(i)/48,u=1-t
            return a*(u*u*u)+b*(3*u*u*t)+c*(3*u*t*t)+d*(t*t*t)
        }
    }
    private static func chain(_ curves:[[P]])->[P] {
        var result=[P]()
        for c in curves {result.append(contentsOf:result.isEmpty ? c : Array(c.dropFirst()))}
        return result
    }
    private static func ellipse(_ x:Float,_ y:Float,_ rx:Float,_ ry:Float)->[P] {
        (0...64).map {i in
            let t=Float(i)*2*Float.pi/64
            return P(x+rx*cos(t),y+ry*sin(t))
        }
    }
    // Sweep a circular cross section down the actual centreline in XY.
    // 10-sided tube, one mesh per stroke; no disconnected cylinder seams.
    private static func tube(_ s:Stroke)->SCNNode {
        let p=s.points
        guard p.count>=2 else {return SCNNode()}
        let sides=16
        var vertices=[SCNVector3](),normals=[SCNVector3](),indices=[Int32]()
        for i in p.indices {
            let prev=p[max(0,i-1)],next=p[min(p.count-1,i+1)]
            var tangent=next-prev
            if simd_length(tangent)<0.00001 {tangent=P(1,0)}
            tangent=simd_normalize(tangent)
            let perpendicular=P(-tangent.y,tangent.x)
            for k in 0..<sides {
                let t=Float(k)*2*Float.pi/Float(sides)
                let n=SIMD3<Float>(perpendicular.x*cos(t),perpendicular.y*cos(t),sin(t))
                vertices.append(SCNVector3(p[i].x+n.x*s.radius,p[i].y+n.y*s.radius,n.z*s.radius))
                normals.append(SCNVector3(n.x,n.y,n.z))
            }
        }
        for i in 0..<(p.count-1) {for k in 0..<sides {
            let a=Int32(i*sides+k),b=Int32(i*sides+(k+1)%sides)
            let c=a+Int32(sides),d=b+Int32(sides)
            indices += [a,b,c,b,d,c]
        }}
        let geometry=SCNGeometry(sources:[SCNGeometrySource(vertices:vertices),SCNGeometrySource(normals:normals)],
            elements:[SCNGeometryElement(indices:indices,primitiveType:.triangles)])
        let material=SCNMaterial()
        var r:CGFloat=1,g:CGFloat=1,b:CGFloat=1,a:CGFloat=1
        s.color.getRed(&r,green:&g,blue:&b,alpha:&a)
        let hot=UIColor(red:0.52+0.48*r,green:0.52+0.48*g,blue:0.52+0.48*b,alpha:1)
        material.diffuse.contents=hot
        material.emission.contents=hot
        material.lightingModel = .constant
        material.isDoubleSided=true
        geometry.materials=[material]
        let node=SCNNode(geometry:geometry)
        node.renderingOrder=3
        // Smooth round tips, as on a bent neon rod.
        if simd_distance(p[0],p[p.count-1])>0.0001 {
            for endpoint in [p[0],p[p.count-1]] {
                let cap=SCNSphere(radius:CGFloat(s.radius));cap.segmentCount=10;cap.materials=[material]
                let tip=SCNNode(geometry:cap);tip.position=SCNVector3(endpoint.x,endpoint.y,0)
                node.addChildNode(tip)
            }
        }
        return node
    }
    // Render only the soft halo around the same centreline. Alpha is zero
    // everywhere outside the glow; the camera remains visible through the sign.
    // It is generated once from paths, not a per-frame video/texture update.
    private static let neonBlurContext=CIContext(options:[.cacheIntermediates:false])
    private static func neonGroup(_ strokes:[Stroke])->SCNNode {
        let root=SCNNode()
        let w:CGFloat=7.6,h:CGFloat=7.4
        let pixels:CGFloat=240
        let format=UIGraphicsImageRendererFormat();format.opaque=false;format.scale=1
        let textureSize=CGSize(width:w*pixels,height:h*pixels)
        // v11.10: rasterize each color's centreline once, then convolve it
        // with Gaussian kernels. No unblurred strokes in the halo texture:
        // the ONLY sharp contour is the separate physical tube mesh.
        // Narrow and wide components overlap continuously, not as bands.
        let image=UIGraphicsImageRenderer(size:textureSize,format:format).image { output in
            for color in [cyan,pink,gold] {
                let paths=strokes.filter { $0.color.isEqual(color) && $0.points.count>=2 }
                guard !paths.isEmpty else {continue}
                let mask=UIGraphicsImageRenderer(size:textureSize,format:format).image { ctx in
                    let cg=ctx.cgContext
                    cg.setLineCap(.round);cg.setLineJoin(.round)
                    cg.setStrokeColor(color.cgColor)
                    cg.setLineWidth(0.20*pixels)
                    for s in paths {
                        let path=CGMutablePath()
                        for (i,p) in s.points.enumerated() {
                            let q=CGPoint(x:(CGFloat(p.x)+w/2)*pixels,y:(h/2-CGFloat(p.y))*pixels)
                            if i==0 {path.move(to:q)} else {path.addLine(to:q)}
                        }
                        cg.addPath(path);cg.strokePath()
                    }
                }
                guard let cgMask=mask.cgImage else {continue}
                let input=CIImage(cgImage:cgMask)
                // Broad haze, then local luminous falloff. Both are entirely
                // blurred, including their edges; no raw mask is composited.
                for (radius,opacity) in [(CGFloat(0.36),CGFloat(0.90)),(CGFloat(0.095),CGFloat(0.94))] {
                    let blurred=input.applyingFilter("CIGaussianBlur",parameters:[kCIInputRadiusKey:radius*pixels]).cropped(to:input.extent)
                    guard let cg=neonBlurContext.createCGImage(blurred,from:input.extent) else {continue}
                    UIImage(cgImage:cg).draw(in:CGRect(origin:.zero,size:textureSize),blendMode:.normal,alpha:opacity)
                }
            }
        }
        let halo=SCNPlane(width:w,height:h)
        let hm=SCNMaterial()
        hm.diffuse.contents=image
        hm.lightingModel = .constant
        hm.blendMode = .alpha
        hm.diffuse.minificationFilter = .linear
        hm.diffuse.magnificationFilter = .linear
        hm.diffuse.mipFilter = .linear
        hm.writesToDepthBuffer=false
        hm.isDoubleSided=true
        halo.materials=[hm]
        let plane=SCNNode(geometry:halo);plane.position.z = -0.035;plane.renderingOrder=2
        root.addChildNode(plane)
        let solid=SCNNode()
        for s in strokes {solid.addChildNode(tube(s))}
        let mesh=solid.flattenedClone();mesh.renderingOrder=3
        root.addChildNode(mesh)
        return root
    }
    private static func glyph(_ letter:Character)->[[P]] {
        switch letter {
        case "C":return [curve(P(0.82,1),P(-0.2,1.35),P(-0.2,-0.35),P(0.82,0))]
        case "A":return [[P(0,0),P(0.42,1),P(0.84,0)],[P(0.17,0.39),P(0.67,0.39)]]
        case "F":return [[P(0,0),P(0,1),P(0.78,1)],[P(0,0.53),P(0.63,0.53)]]
        default:return [[P(0.78,1),P(0,1),P(0,0),P(0.78,0)],[P(0,0.53),P(0.64,0.53)]]
        }
    }
    private static func neon()->SCNNode {
        let root=SCNNode()
        // Coffee cup, separate saucer and two animated steam paths.
        // Deliberately no outline plaque, no chains and no coloured fill.
        let cup=chain([
            curve(P(-0.96,0.50),P(-0.89,-0.12),P(-0.78,-0.42),P(-0.36,-0.47)),
            curve(P(-0.36,-0.47),P(-0.04,-0.53),P(0.24,-0.51),P(0.45,-0.44)),
            curve(P(0.45,-0.44),P(0.83,-0.33),P(0.91,0.02),P(0.96,0.50))
        ])
        let handle=curve(P(0.92,0.36),P(1.70,0.73),P(1.68,-0.40),P(0.77,-0.18))
        let saucer=curve(P(-1.4,-0.56),P(-0.87,-0.96),P(0.89,-0.96),P(1.4,-0.56))
        var strokes=[Stroke(points:cup,color:cyan),Stroke(points:ellipse(0,0.50,0.96,0.23),color:cyan),
                     Stroke(points:handle,color:cyan),Stroke(points:saucer,color:pink)]
        for (i,letter) in "CAFE".enumerated() {
            for path in glyph(letter) {
                let points=path.map { P(-1.54+Float(i)*0.84+$0.x*0.70,-1.62+$0.y*0.62) }
                strokes.append(Stroke(points:points,color:pink,radius:0.032))
            }
        }
        root.addChildNode(neonGroup(strokes))
        // Two slightly different actual tube paths alternate, like traditional
        // animated neon signs. Only the steam lights change, never the anchor.
        func steam(_ phase:Float)->SCNNode {
            let paths:[Stroke]=[-0.41,0.35].map { x in
                let xx=Float(x)
                return Stroke(points:curve(P(xx,0.85),P(xx-0.44+phase,1.18),P(xx+0.52+phase,1.49),P(xx+phase*0.35,1.84)),color:gold,radius:0.030)
            }
            return neonGroup(paths)
        }
        let first=steam(-0.12),second=steam(0.12)
        second.opacity=0
        root.addChildNode(first);root.addChildNode(second)
        first.runAction(.repeatForever(.sequence([.wait(duration:0.65),.fadeOpacity(to:0.12,duration:0.23),.wait(duration:0.65),.fadeIn(duration:0.23)])))
        second.runAction(.repeatForever(.sequence([.wait(duration:0.65),.fadeIn(duration:0.23),.wait(duration:0.65),.fadeOut(duration:0.23)])))
        return root
    }
    // The same genuine model is used in 2.5D and 3D. In 2.5D its front
    // faces the viewer, in 3D it has a fixed orientation and can be orbited.
    // Normalize to unit longest extent; app controls real AR size separately.
    // A missing model is reported, not disguised as a low-quality icon.
    // v11.7: actual photogrammetry scan, not procedural food geometry.
    // Nodef Open Pipeline, Public Domain USDZ, orange_1.usdz, public domain.
    // https://github.com/Misfits-Rebels-Outcasts/Public-Domain-USDZ
    // Source revision 2b41a86e79c902e014ee58a8d704423ed295cd9e.
    // Preserve original textures and mesh for the visual lab; same asset for 2.5D and 3D.
    private static var imported:SCNNode?
    private static var bundleChecked=false
    private static var bundled:SCNNode?
    private static func normalizedModel(_ url:URL)->SCNNode? {
        guard let source=try? SCNScene(url:url,options:nil) else {return nil}
        let content=SCNNode()
        for child in source.rootNode.childNodes {content.addChildNode(child.clone())}
        var geometryCount=0
        content.enumerateChildNodes { node,_ in
            node.removeAllActions();node.removeAllAnimations()
            node.camera=nil;node.light=nil
            if node.geometry != nil {geometryCount += 1}
        }
        let bounds=content.boundingBox
        let min=SIMD3<Float>(bounds.min.x,bounds.min.y,bounds.min.z)
        let max=SIMD3<Float>(bounds.max.x,bounds.max.y,bounds.max.z)
        let extent=max-min
        let longest=Swift.max(extent.x,Swift.max(extent.y,extent.z))
        guard geometryCount>0,longest.isFinite,longest>0.00001,
              [min.x,min.y,min.z,max.x,max.y,max.z].allSatisfy({$0.isFinite}) else {return nil}
        let center=(min+max)*0.5
        content.simdScale=SIMD3<Float>(repeating:1/longest)
        content.simdPosition = -center/longest
        let unit=SCNNode();unit.addChildNode(content)
        return unit
    }
    static func importUSDZ(_ url:URL)->Bool {
        guard let node=normalizedModel(url) else {return false}
        imported=node
        return true
    }
    private static var cakeModel:SCNNode?
    private static let cakeKey="pullupCakeUSDZv4"
    static func importCake(_ url:URL)->Bool {
        guard let node=normalizedModel(url) else {return false}
        cakeModel=node
        UserDefaults.standard.set(url.lastPathComponent,forKey:cakeKey)
        return true
    }
    private static func cakeSource()->SCNNode? {
        if let n=cakeModel {return n}
        if let name=UserDefaults.standard.string(forKey:cakeKey),
           let folder=FileManager.default.urls(for:.documentDirectory,in:.userDomainMask).first,
           let n=normalizedModel(folder.appendingPathComponent(name)) {
            cakeModel=n;return n
        }
        if let url=Bundle.main.url(forResource:"PullUp_Cake",withExtension:"usdz"),let n=normalizedModel(url) {
            cakeModel=n;return n
        }
        return nil
    }
    static var modelSource:String {
        if imported != nil {return "imported"}
        if !bundleChecked {
            bundleChecked=true
            if let url=Bundle.main.url(forResource:"OrangeScanDemo",withExtension:"usdz") {bundled=normalizedModel(url)}
        }
        return bundled==nil ? "missing" : "bundled-orange-scan"
    }
    // Camera-facing soft bloom behind the model. Independent of plane detection.
    private static let productHalo:UIImage = {
        let f=UIGraphicsImageRendererFormat();f.scale=1;f.opaque=false
        return UIGraphicsImageRenderer(size:CGSize(width:512,height:512),format:f).image {ctx in
            let c=UIColor.white
            let colors=[c.withAlphaComponent(0.96).cgColor,c.withAlphaComponent(0.78).cgColor,c.withAlphaComponent(0.24).cgColor,c.withAlphaComponent(0).cgColor]
            if let g=CGGradient(colorsSpace:CGColorSpaceCreateDeviceRGB(),colors:colors as CFArray,locations:[0,0.36,0.70,1]) {
                ctx.cgContext.drawRadialGradient(g,startCenter:CGPoint(x:256,y:256),startRadius:0,endCenter:CGPoint(x:256,y:256),endRadius:252,options:[.drawsAfterEndLocation])
            }
        }
    }()
    private static func productGlow()->SCNNode {
        let plane=SCNPlane(width:2.55,height:2.55)
        let m=SCNMaterial()
        m.diffuse.contents=productHalo;m.lightingModel = .constant
        m.blendMode = .alpha;m.writesToDepthBuffer=false;m.isDoubleSided=true
        plane.materials=[m]
        let n=SCNNode(geometry:plane);n.name="commercial-product-glow"
        n.renderingOrder = 6
        let face=SCNBillboardConstraint();face.freeAxes = .all
        n.constraints=[face]
        return n
    }
    // Optional soft, camera-facing environmental-looking aura. Unlike text
    // halos it is deliberately radial; no changes to the physical material.
    static func setObjectGlow(_ visual:SCNNode,enabled:Bool,night:Bool,matryoshka:Bool,color:UIColor=UIColor(red:1,green:0.55,blue:0.10,alpha:1),cake:Bool=false) {
        if matryoshka {
            visual.childNode(withName:"commercial-product-glow",recursively:false)?.removeFromParentNode()
            MatryoshkaVisual.setObjectGlow(visual,enabled:enabled,night:night,color:color)
            return
        }
        var node=visual.childNode(withName:"commercial-product-glow",recursively:false)
        if enabled && node==nil {
            let n=productGlow()
            visual.addChildNode(n);node=n
        }
        guard let n=node else {return}
        n.isHidden = !enabled
        n.opacity=night ? 1.0 : 0.68
        n.scale=cake ? SCNVector3(0.73,0.58,1) : SCNVector3(0.88,0.88,1)
        n.geometry?.firstMaterial?.multiply.contents=color
        n.categoryBitMask=1<<6
        n.castsShadow=false
        n.geometry?.firstMaterial?.readsFromDepthBuffer=true
    }
    // Keep the sign, AR feed and optional outer halo outside the filtered subtree.
    static func setCakeSoftLight(_ visual:SCNNode,enabled:Bool) {
        guard let body=visual.childNode(withName:"cake-body",recursively:false) else {return}
        let fillMask=1<<8
        visual.childNode(withName:"cake-soft-fill",recursively:false)?.removeFromParentNode()
        body.enumerateChildNodes { node,_ in
            guard let geometry=node.geometry else {return}
            node.categoryBitMask = enabled ? node.categoryBitMask | fillMask : node.categoryBitMask & ~fillMask
            for material in geometry.materials where material.normal.contents != nil {
                let sponge = node.name == "Chiffon" || geometry.name == "Chiffon"
                material.normal.intensity = enabled ? (sponge ? 0.62 : 0.86) : 1
            }
        }
        guard enabled else {body.filters=nil;return}

        let fill=SCNLight()
        fill.type = .ambient
        fill.categoryBitMask=fillMask
        fill.color=UIColor(red:1,green:0.87,blue:0.72,alpha:1)
        fill.intensity=105
        let lamp=SCNNode()
        lamp.name="cake-soft-fill"
        lamp.light=fill
        visual.addChildNode(lamp)

        let color=CIFilter(name:"CIColorControls",parameters:[
            kCIInputSaturationKey:1.10,kCIInputContrastKey:0.985
        ])
        let glow=CIFilter(name:"CIBloom",parameters:[
            kCIInputRadiusKey:5.0,kCIInputIntensityKey:0.14
        ])
        body.filters=[color,glow].compactMap{$0}
    }
    static func make(_ format:CommercialFormat)->SCNNode? {
        if format == .matryoshka {return MatryoshkaVisual.make()}
        let visual=SCNNode()
        if format == .cake {
            guard let source=cakeSource() else {return nil}
            let body=SCNNode();body.name="cake-body"
            let wobble=SCNNode();wobble.name="cake-wobble"
            let cake=source.clone()
            cake.enumerateChildNodes { node,_ in
                guard let original=node.geometry,let geo=original.copy() as? SCNGeometry else {return}
                geo.materials=original.materials.map { originalMaterial in
                    guard let m=originalMaterial.copy() as? SCNMaterial else {return originalMaterial}
                    m.lightingModel = .physicallyBased
                    // Preserve authored textures and roughness; highlights come from lights.
                    m.emission.contents=UIColor.black
                    return m
                }
                node.geometry=geo
                node.categoryBitMask=(1<<6)|(1<<7)
                node.castsShadow=true
            }
            wobble.addChildNode(cake);body.addChildNode(wobble);visual.addChildNode(body)
            MatryoshkaVisual.attachCakeSign(visual)
            return visual
        }
        if format == .neon {
            let sign=neon()
            sign.simdScale=SIMD3<Float>(repeating:1/3.5)
            visual.addChildNode(sign)
        } else {
            _=modelSource
            guard let model=imported ?? bundled else {return nil}
            let copy=model.clone()
            let isOrange = imported == nil
            // v11.6: preserve texture and geometry. Increase chroma BEFORE
            // lighting, rather than boosting several lights until whites clip.
            // Copy shared materials so the cached source stays unmodified.
            copy.enumerateChildNodes { node,_ in
                guard let original=node.geometry,let geo=original.copy() as? SCNGeometry else {return}
                geo.materials=original.materials.map { originalMaterial in
                    guard let m=originalMaterial.copy() as? SCNMaterial else {return originalMaterial}
                    var shaders=m.shaderModifiers ?? [:]
                    if shaders[.surface]==nil {
                        shaders[.surface] = """
                        #pragma body
                        float3 pullupRGB = _surface.diffuse.rgb;
                        float pullupLuma = dot(pullupRGB, float3(0.2126, 0.7152, 0.0722));
                        float3 pullupColor = clamp(mix(float3(pullupLuma), pullupRGB, \(isOrange ? "1.48" : "1.18")), float3(0.0), float3(1.0));
                        pullupColor = clamp(pullupColor * \(isOrange ? "float3(1.20, 1.07, 0.91)" : "float3(1.07)"), float3(0.0), float3(1.0));
                        _surface.diffuse.rgb = pullupColor;
                        _surface.emission.rgb += pullupColor * \(isOrange ? "0.13" : "0.075");
                        """
                        m.shaderModifiers=shaders
                    }
                    return m
                }
                node.geometry=geo
            }
            visual.addChildNode(copy)
        }
        if format != .spatial {
            let face=SCNBillboardConstraint();face.freeAxes = .Y
            visual.constraints=[face]
        }
        return visual
    }
}
