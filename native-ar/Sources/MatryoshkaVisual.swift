import UIKit
import SceneKit
import CoreFoundation
import simd

// Native lathe mesh reconstructed from the four generated product views.
// The image is a local bundle resource; no network or paid generator needed.
enum MatryoshkaVisual {
    private static let rows:[Float] = [88,128,168,208,248,288,328,368,408,448,488,528,568,608,648,688,728,768,772]
    private static let bounds:[[(Float,Float)]] = [
        [(169,273),(114,328),(91,350),(81,359),(80,360),(83,358),(79,362),(65,376),(49,392),(40,400),(36,403),(37,402),(42,396),(51,386),(64,373),(79,357),(70,365),(108,327),(127,303)],
        [(614,714),(559,770),(537,793),(528,802),(526,803),(528,801),(524,804),(511,818),(495,833),(485,842),(482,845),(483,844),(488,838),(497,829),(510,815),(525,800),(515,809),(544,770),(574,744)],
        [(1078,1165),(1020,1224),(995,1246),(984,1256),(979,1256),(983,1252),(983,1253),(971,1264),(955,1277),(945,1284),(940,1287),(940,1286),(945,1281),(957,1273),(970,1259),(978,1242),(970,1249),(994,1221),(1014,1201)],
        [(1503,1607),(1449,1661),(1427,1683),(1418,1692),(1417,1693),(1419,1691),(1415,1694),(1402,1708),(1386,1723),(1377,1732),(1373,1735),(1374,1734),(1380,1728),(1389,1719),(1401,1706),(1416,1690),(1406,1699),(1427,1670),(1442,1653)]
    ]
    private static let angles:[Float] = [0,-0.65,1.34,Float.pi]
    private static func edges(_ view:Int,_ y:Float)->(Float,Float) {
        let i=rows.firstIndex(where:{$0>=y}) ?? rows.count-1
        if i==0 {return bounds[view][0]}
        let t=max(0,min(1,(y-rows[i-1])/(rows[i]-rows[i-1])))
        let a=bounds[view][i-1],b=bounds[view][i]
        return (a.0+(b.0-a.0)*t,a.1+(b.1-a.1)*t)
    }
    private static let legacyAtlas:UIImage? = {
        guard let source=UIImage(named:"MatryoshkaViews")?.cgImage else {return nil}
        let w=1024,h=512,sw=source.width,sh=source.height
        guard sw>0,sh>0 else {return nil}
        let cs=CGColorSpaceCreateDeviceRGB()
        let info=CGBitmapInfo.byteOrder32Big.union(CGBitmapInfo(rawValue:CGImageAlphaInfo.premultipliedLast.rawValue))
        var out=[UInt8](repeating:255,count:w*h*4)
        var row=[UInt8](repeating:0,count:sw*4)
        // Precompute the angular blend: near-frontal reference dominates.
        let rays:[[(Float,Float)]]=(0..<w).map { x in
            let a=(Float(x)/Float(w-1)*2-1)*Float.pi
            return angles.map {v in
                let d=a-v,c=cos(d)
                return (sin(d),c>0 ? pow(c,9) : 0)
            }
        }
        for y in 0..<h {
            let fy=88+Float(y)/Float(h-1)*684
            let sy=min(sh-1,max(0,Int((fy/887*Float(sh)).rounded())))
            guard let slice=source.cropping(to:CGRect(x:0,y:sy,width:sw,height:1)) else {return nil}
            let success=row.withUnsafeMutableBytes {p -> Bool in
                guard let c=CGContext(data:p.baseAddress,width:sw,height:1,bitsPerComponent:8,bytesPerRow:sw*4,space:cs,bitmapInfo:info.rawValue) else {return false}
                c.draw(slice,in:CGRect(x:0,y:0,width:sw,height:1))
                return true
            }
            guard success else {return nil}
            let e=(0..<4).map{edges($0,fy)}
            for x in 0..<w {
                var rgb=SIMD3<Float>(repeating:0),sum:Float=0
                for j in 0..<4 {
                    let (p,weight)=rays[x][j]
                    guard weight>0.00001 else {continue}
                    let (lo,hi)=e[j]
                    let sx=min(sw-1,max(0,Int(((lo+hi)*0.5+(hi-lo)*0.465*p)/1774*Float(sw))))
                    let k=sx*4
                    rgb += SIMD3<Float>(Float(row[k]),Float(row[k+1]),Float(row[k+2]))*weight
                    sum += weight
                }
                let k=(y*w+x)*4
                if sum>0 {
                    rgb /= sum
                    out[k]=UInt8(max(0,min(255,rgb.x)))
                    out[k+1]=UInt8(max(0,min(255,rgb.y)))
                    out[k+2]=UInt8(max(0,min(255,rgb.z)))
                } else {out[k]=140;out[k+1]=12;out[k+2]=17}
            }
        }
        guard let provider=CGDataProvider(data:Data(out) as CFData),
              let image=CGImage(width:w,height:h,bitsPerComponent:8,bitsPerPixel:32,bytesPerRow:w*4,space:cs,bitmapInfo:info,provider:provider,decode:nil,shouldInterpolate:true,intent:.defaultIntent) else {return nil}
        return UIImage(cgImage:image)
    }()
    // Imported albedo is a 2:1 equirectangular strip, top at row zero.
    // The old four-view sheet remains a fallback until a matte atlas is imported.
    private static var loadedAtlas:UIImage?
    private static var didLoadAtlas=false
    private static var cachedMeshes:[SCNGeometry]?
    private static var atlasURL:URL? {
        FileManager.default.urls(for:.documentDirectory,in:.userDomainMask).first?.appendingPathComponent("MatryoshkaAlbedo.png")
    }
    private static var activeAtlas:UIImage? {
        if !didLoadAtlas {
            didLoadAtlas=true
            if let url=atlasURL {loadedAtlas=UIImage(contentsOfFile:url.path)}
            if loadedAtlas==nil {loadedAtlas=UIImage(named:"MatryoshkaAlbedo")}
        }
        return loadedAtlas ?? legacyAtlas
    }
    static var usingMatteAtlas:Bool {_ = activeAtlas;return loadedAtlas != nil}
    static func importAtlas(_ url:URL)->Bool {
        let access=url.startAccessingSecurityScopedResource()
        defer {if access {url.stopAccessingSecurityScopedResource()}}
        guard let data=try? Data(contentsOf:url),data.count<=20_000_000,
              let image=UIImage(data:data),let cg=image.cgImage,
              cg.width>=512,cg.height>=256,abs(Float(cg.width)/Float(cg.height)-2)<0.05,
              let dest=atlasURL else {return false}
        do {try data.write(to:dest,options:.atomic)} catch {return false}
        loadedAtlas=image;didLoadAtlas=true;cachedMeshes=nil
        return true
    }

    // Radius samples from the matte silhouette. Cubic interpolation of r^2
    // gives a rounded cap (r ~ sqrt(t)) rather than an angular cone.
    private static let profile:[(Float,Float)] = [
        (0,0),(0.03125,0.1094),(0.0625,0.1437),(0.09375,0.1651),
        (0.125,0.1791),(0.15625,0.1875),(0.1875,0.1909),(0.21875,0.1898),
        (0.25,0.1875),(0.28125,0.1875),(0.3125,0.1909),(0.34375,0.1993),
        (0.375,0.2115),(0.40625,0.2251),(0.4375,0.2366),(0.46875,0.245),
        (0.5,0.2487),(0.53125,0.2502),(0.5625,0.2506),(0.59375,0.2483),
        (0.625,0.2447),(0.65625,0.2399),(0.6875,0.2343),(0.71875,0.2281),
        (0.75,0.2211),(0.78125,0.2126),(0.8125,0.2038),(0.84375,0.1942),
        (0.875,0.1842),(0.90625,0.175),(0.9375,0.1905),(0.96875,0.1853),
        (0.985,0.167),(0.995,0.125),(1,0)
    ]
    private static let squared=profile.map{($0.0,$0.1*$0.1)}
    private static let derivatives:[Float] = {
        let p=squared
        let d=(0..<(p.count-1)).map{(p[$0+1].1-p[$0].1)/(p[$0+1].0-p[$0].0)}
        return p.indices.map{i in
            if i==0 {return d[0]}
            if i==p.count-1 {return d[d.count-1]}
            let a=d[i-1],b=d[i]
            return a*b<=0 ? 0 : 2*a*b/(a+b)
        }
    }()
    private static func radius(_ t:Float)->Float {
        let p=squared
        if t<=0 || t>=1 {return 0}
        let j=p.firstIndex(where:{$0.0>=t}) ?? p.count-1
        let i=max(0,j-1),h=p[j].0-p[i].0,u=(t-p[i].0)/h
        let u2=u*u,u3=u2*u
        // Explicit terms: a leading '+' without whitespace on the next line
        // can be parsed as unary plus, dropping the second half of the spline.
        let leftValue = (2*u3-3*u2+1)*p[i].1
        let leftTangent = (u3-2*u2+u)*h*derivatives[i]
        let rightValue = (-2*u3+3*u2)*p[j].1
        let rightTangent = (u3-u2)*h*derivatives[j]
        let v = leftValue + leftTangent + rightValue + rightTangent
        // Monotone cubic must stay between its control radii.
        return sqrt(max(0,min(max(p[i].1,p[j].1),max(min(p[i].1,p[j].1),v))))
    }
    // Check the actual spline (not the reference image) before making faces.
    // Reject pinched interior rings, invalid values and any discontinuity.
    private static let profileHealthy:Bool = {
        var previous:Float=0
        for i in 0...4096 {
            let t=Float(i)/4096
            let r=radius(t)
            guard r.isFinite,r>=0,r<=0.26,abs(r-previous)<0.04 else {return false}
            if i>0 && i<4096 && r<=0 {return false}
            previous=r
        }
        for (t,r) in profile {
            guard abs(radius(t)-r)<0.0001 else {return false}
            if t>0 && t<1 {
                guard abs(radius(t-0.00001)-radius(t+0.00001))<0.003 else {return false}
            }
        }
        return true
    }()
    // Both halves share the same exact seam ring, material and UV coordinates.
    // The inside has a wooden lip and a dark recessed cap, not a second texture.
    private static let seam:Float=0.59
    private static let seamY:Float=0.5-seam
    private static func meshes()->[SCNGeometry]? {
        if let g=cachedMeshes {return g}
        guard profileHealthy,let texture=activeAtlas else {return nil}
        let m=SCNMaterial()
        m.diffuse.contents=texture
        m.diffuse.wrapS = .repeat;m.diffuse.wrapT = .clamp
        m.diffuse.minificationFilter = .linear;m.diffuse.magnificationFilter = .linear;m.diffuse.mipFilter = .linear
        m.lightingModel = .physicallyBased
        m.roughness.contents=0.46;m.metalness.contents=0.0;m.emission.contents=UIColor.black
        let wood=SCNMaterial()
        wood.lightingModel = .physicallyBased
        wood.diffuse.contents=UIColor(red:0.60,green:0.32,blue:0.13,alpha:1)
        wood.roughness.contents=0.82
        let inside=SCNMaterial()
        inside.lightingModel = .physicallyBased
        inside.diffuse.contents=UIColor(red:0.18,green:0.075,blue:0.035,alpha:1)
        inside.roughness.contents=0.93
        let sides=128
        let all=(0...192).map{(1-cos(Float($0)/192*Float.pi))*0.5}
        let top=all.filter{$0<seam}+[seam]
        let bottom=[seam]+all.filter{$0>seam}
        func half(_ times:[Float],upper:Bool)->SCNGeometry {
            var vertices=[SCNVector3](),normals=[SCNVector3](),uv=[CGPoint]()
            var outer=[Int32](),lip=[Int32](),cap=[Int32]()
            for t in times {
                let r=radius(t)
                let lo=max(0,t-0.00015),hi=min(1,t+0.00015)
                let slope=(radius(hi)-radius(lo))/max(0.000001,hi-lo)
                for j in 0...sides {
                    let u=Float(j)/Float(sides),a=(u*2-1)*Float.pi
                    let n:SIMD3<Float>
                    if t==0 {n=SIMD3<Float>(0,1,0)}
                    else if t==1 {n=SIMD3<Float>(0,-1,0)}
                    else {n=simd_normalize(SIMD3<Float>(sin(a),slope,cos(a)))}
                    vertices.append(SCNVector3(r*sin(a),0.5-t-seamY,r*cos(a)))
                    normals.append(SCNVector3(n.x,n.y,n.z))
                    uv.append(CGPoint(x:CGFloat(u),y:CGFloat(t)))
                }
            }
            for i in 0..<(times.count-1) {for j in 0..<sides {
                let a=Int32(i*(sides+1)+j),b=a+1,c=a+Int32(sides+1),d=c+1
                // Skip degenerate triangles at the two poles.
                if times[i] != 0 {outer += [a,c,b]}
                if times[i+1] != 1 {outer += [b,c,d]}
            }}
            let r=radius(seam),inner=r-0.018
            let ny:Float=upper ? -1 : 1
            let start=Int32(vertices.count)
            func ring(_ rr:Float,_ y:Float) {
                for j in 0...sides {
                    let a=Float(j)/Float(sides)*2*Float.pi
                    vertices.append(SCNVector3(rr*sin(a),y,rr*cos(a)))
                    normals.append(SCNVector3(0,ny,0));uv.append(.zero)
                }
            }
            ring(r,0);ring(inner,0)
            for j in 0..<sides {
                let a=start+Int32(j),b=a+1,c=a+Int32(sides+1),d=c+1
                lip += upper ? [a,c,b,b,c,d] : [a,b,c,b,d,c]
            }
            let disk=Int32(vertices.count)
            let depth:Float=upper ? 0.045 : -0.045
            ring(inner,depth)
            // Inner wall joins the wooden lip to the recessed disk.
            let wall=Int32(vertices.count)
            for yy in [Float(0),depth] {
                for j in 0...sides {
                    let a=Float(j)/Float(sides)*2*Float.pi
                    vertices.append(SCNVector3(inner*sin(a),yy,inner*cos(a)))
                    normals.append(SCNVector3(-sin(a),0,-cos(a)));uv.append(.zero)
                }
            }
            for j in 0..<sides {
                let a=wall+Int32(j),b=a+1,c=a+Int32(sides+1),d=c+1
                cap += upper ? [a,c,b,b,c,d] : [a,b,c,b,d,c]
            }
            let center=Int32(vertices.count)
            vertices.append(SCNVector3(0,depth,0));normals.append(SCNVector3(0,ny,0));uv.append(.zero)
            for j in 0..<sides {
                let a=disk+Int32(j),b=a+1
                cap += upper ? [center,b,a] : [center,a,b]
            }
            let g=SCNGeometry(sources:[SCNGeometrySource(vertices:vertices),SCNGeometrySource(normals:normals),SCNGeometrySource(textureCoordinates:uv)],elements:[SCNGeometryElement(indices:outer,primitiveType:.triangles),SCNGeometryElement(indices:lip,primitiveType:.triangles),SCNGeometryElement(indices:cap,primitiveType:.triangles)])
            g.materials=[m,wood,inside]
            return g
        }
        let g=[half(top,upper:true),half(bottom,upper:false)]
        cachedMeshes=g
        return g
    }

    private static let localMask=1<<7
    private static let goldColor=UIColor(red:1,green:0.72,blue:0.26,alpha:1)
    private static func metal(_ color:UIColor,roughness:CGFloat=0.32)->SCNMaterial {
        let m=SCNMaterial()
        m.lightingModel = .physicallyBased
        m.diffuse.contents=color
        m.metalness.contents=0.72
        m.roughness.contents=roughness
        return m
    }
    private static func plaquePath()->UIBezierPath {
        let p=UIBezierPath()
        p.move(to:CGPoint(x:-0.64,y:0))
        p.addQuadCurve(to:CGPoint(x:-0.56,y:0.13),controlPoint:CGPoint(x:-0.64,y:0.12))
        p.addQuadCurve(to:CGPoint(x:-0.28,y:0.15),controlPoint:CGPoint(x:-0.48,y:0.21))
        p.addQuadCurve(to:CGPoint(x:0,y:0.21),controlPoint:CGPoint(x:-0.12,y:0.13))
        p.addQuadCurve(to:CGPoint(x:0.28,y:0.15),controlPoint:CGPoint(x:0.12,y:0.13))
        p.addQuadCurve(to:CGPoint(x:0.56,y:0.13),controlPoint:CGPoint(x:0.48,y:0.21))
        p.addQuadCurve(to:CGPoint(x:0.64,y:0),controlPoint:CGPoint(x:0.64,y:0.12))
        p.addQuadCurve(to:CGPoint(x:0.56,y:-0.13),controlPoint:CGPoint(x:0.64,y:-0.12))
        p.addQuadCurve(to:CGPoint(x:0.28,y:-0.15),controlPoint:CGPoint(x:0.48,y:-0.21))
        p.addQuadCurve(to:CGPoint(x:0,y:-0.21),controlPoint:CGPoint(x:0.12,y:-0.13))
        p.addQuadCurve(to:CGPoint(x:-0.28,y:-0.15),controlPoint:CGPoint(x:-0.12,y:-0.13))
        p.addQuadCurve(to:CGPoint(x:-0.56,y:-0.13),controlPoint:CGPoint(x:-0.48,y:-0.21))
        p.addQuadCurve(to:CGPoint(x:-0.64,y:0),controlPoint:CGPoint(x:-0.64,y:-0.12))
        p.close()
        return p
    }
    private static func plaque()->SCNNode {
        let root=SCNNode();root.name="matryoshka-sign-base"
        let rim=SCNShape(path:plaquePath(),extrusionDepth:0.045)
        rim.chamferRadius=0.009
        rim.materials=[metal(goldColor)]
        let rimNode=SCNNode(geometry:rim);rimNode.name="gold-rim";root.addChildNode(rimNode)
        let face=SCNShape(path:plaquePath(),extrusionDepth:0.034)
        face.chamferRadius=0.006
        let red=SCNMaterial();red.lightingModel = .physicallyBased
        red.diffuse.contents=UIColor(red:0.55,green:0.022,blue:0.035,alpha:1)
        red.roughness.contents=0.43;red.metalness.contents=0.04
        face.materials=[red]
        let n=SCNNode(geometry:face);n.scale=SCNVector3(0.955,0.94,1);n.position.z=0.019
        root.addChildNode(n)
        root.scale=SCNVector3(1,1.28,1)
        return root
    }
    private static func word(_ value:String,name:String,y:Float,maxW:Float,maxH:Float,offer:Bool)->SCNNode {
        let group=SCNNode();group.name=name;group.position=SCNVector3(0,y,0.045)
        let font=offer ? UIFont.systemFont(ofSize:80,weight:.heavy) : (UIFont(name:"Georgia-Bold",size:80) ?? UIFont.systemFont(ofSize:80,weight:.heavy))
        guard !value.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else {return group}
        let str=value
        let geo=SCNText(string:str,extrusionDepth:5.0);geo.font=font
        geo.chamferRadius=1.5;geo.flatness=0.25
        let m=metal(offer ? UIColor(red:1,green:0.83,blue:0.41,alpha:1) : goldColor,roughness:0.26)
        m.emission.contents=UIColor.black;geo.materials=[m]
        let letters=SCNNode(geometry:geo);letters.name="letters"
        let b=geo.boundingBox
        let width=max(0.001,b.max.x-b.min.x),height=max(0.001,b.max.y-b.min.y)
        let s=min(maxW/width,maxH/height)
        letters.scale=SCNVector3(s,s,s)
        letters.position=SCNVector3(-(b.min.x+b.max.x)*s/2,-(b.min.y+b.max.y)*s/2,-b.min.z*s+0.003)
        group.addChildNode(letters)
        return group
    }
    static func configure(_ visual:SCNNode,title:String,offer:String,titleGlow:Bool,offerGlow:Bool,shadow:Bool,rimGlow:Bool=false,signOffset:Float=0,rebuildText:Bool=false) {
        guard let sign=visual.childNode(withName:"matryoshka-sign",recursively:false) else {return}
        if rebuildText {
            for name in ["title","offer"] {sign.childNode(withName:name,recursively:false)?.removeFromParentNode()}
            sign.addChildNode(word(String(title.prefix(35)),name:"title",y:0.075,maxW:1.00,maxH:0.135,offer:false))
            sign.addChildNode(word(String(offer.prefix(45)),name:"offer",y:-0.071,maxW:0.91,maxH:0.085,offer:true))
        }
        sign.enumerateChildNodes {n,_ in n.categoryBitMask=(1<<6)|localMask;n.castsShadow=false}
        for (name,on) in [("title",titleGlow),("offer",offerGlow)] {
            if let group=sign.childNode(withName:name,recursively:false) {
                let m=group.childNode(withName:"letters",recursively:false)?.geometry?.firstMaterial
                m?.emission.contents=on ? goldColor : UIColor.black
                m?.emission.intensity=on ? 0.92 : 0
            }
        }
        let rim=sign.childNode(withName:"gold-rim",recursively:true)?.geometry?.firstMaterial
        rim?.emission.contents=rimGlow ? goldColor : UIColor.black
        rim?.emission.intensity=rimGlow ? 0.72 : 0
        if visual.action(forKey:"matryoshka-transition")==nil {
            sign.position.y = isOpen(visual) ? 0.20+signOffset : -0.82+signOffset
        }
        if let light=visual.childNode(withName:"matryoshka-top-light",recursively:false)?.light {
            light.castsShadow=shadow
        }
    }
    private static func isOpen(_ visual:SCNNode)->Bool {
        visual.childNode(withName:"matryoshka-open-state",recursively:false) != nil
    }
    private static func setOpen(_ visual:SCNNode,_ opened:Bool) {
        visual.childNode(withName:"matryoshka-open-state",recursively:false)?.removeFromParentNode()
        if opened {let n=SCNNode();n.name="matryoshka-open-state";visual.addChildNode(n)}
    }
    private static func parts(_ visual:SCNNode)->(SCNNode,SCNNode,SCNNode,SCNNode)? {
        guard let body=visual.childNode(withName:"matryoshka-body",recursively:false),
              let wobble=body.childNode(withName:"matryoshka-wobble",recursively:false),
              let top=wobble.childNode(withName:"matryoshka-top",recursively:false),
              let sign=visual.childNode(withName:"matryoshka-sign",recursively:false) else {return nil}
        return (body,wobble,top,sign)
    }
    private static func stopIdle(_ wobble:SCNNode,_ top:SCNNode) {
        wobble.removeAction(forKey:"matryoshka-idle");top.removeAction(forKey:"matryoshka-peek")
        wobble.position=SCNVector3Zero;wobble.eulerAngles=SCNVector3Zero
    }
    private static func eased(_ action:SCNAction)->SCNAction {action.timingMode = .easeInEaseOut;return action}
    static func updateIdle(_ visual:SCNNode,enabled:Bool,interactive:Bool,signOffset:Float) {
        guard let (_,wobble,top,sign)=parts(visual),visual.action(forKey:"matryoshka-transition")==nil else {return}
        if isOpen(visual) && interactive {return}
        if isOpen(visual) {setOpen(visual,false)}
        stopIdle(wobble,top)
        top.removeAllActions();top.position=SCNVector3(0,seamY,0);top.eulerAngles=SCNVector3Zero
        top.opacity=1;top.isHidden=false
        sign.removeAllActions();sign.position=SCNVector3(0,-0.82+signOffset,0)
        sign.scale=SCNVector3(1,1,1);sign.opacity=interactive ? 0 : 1;sign.isHidden=interactive
        guard enabled else {return}
        let rocking:[SCNAction]=[
            .wait(duration:1.6),
            eased(.rotateTo(x:0.025,y:0,z:0.042,duration:0.12)),
            eased(.rotateTo(x:-0.018,y:0,z:-0.04,duration:0.12)),
            eased(.rotateTo(x:0.018,y:0,z:0.028,duration:0.13)),
            eased(.rotateTo(x:0,y:0,z:0,duration:0.18)),
            .wait(duration:1.2)]
        wobble.runAction(.repeatForever(.sequence(rocking)),forKey:"matryoshka-idle")
        if interactive {
            let peek:[SCNAction]=[
                .wait(duration:1.9),
                eased(.move(to:SCNVector3(0,seamY+0.026,0),duration:0.13)),
                eased(.move(to:SCNVector3(0,seamY,0),duration:0.18)),
                eased(.move(to:SCNVector3(0,seamY+0.041,0),duration:0.16)),
                eased(.move(to:SCNVector3(0,seamY,0),duration:0.23)),
                .wait(duration:0.75)]
            top.runAction(.repeatForever(.sequence(peek)),forKey:"matryoshka-peek")
        }
    }
    // Spin runs on the body container, while the sign remains in world-facing
    // visual coordinates. Opening is mutually exclusive with idle and spin.
    @discardableResult static func toggleOpen(_ visual:SCNNode,idle:Bool,spin:Bool,signOffset:Float)->Bool {
        guard let (body,wobble,top,sign)=parts(visual),visual.action(forKey:"matryoshka-transition")==nil else {return false}
        let closing=isOpen(visual)
        let previousTop=top.presentation.position
        stopIdle(wobble,top);top.removeAllActions();sign.removeAllActions()
        let currentYaw=body.presentation.eulerAngles.y
        body.removeAction(forKey:"commercial-spin");body.eulerAngles.y=currentYaw
        let actions:[SCNAction]
        if !closing {
            setOpen(visual,true)
            top.position=previousTop;top.eulerAngles=SCNVector3Zero
            sign.isHidden=false;sign.opacity=0
            sign.position=SCNVector3(0,seamY-0.06,0.12);sign.scale=SCNVector3(0.18,0.18,0.18)
            actions=[
                .run{_ in
                    top.runAction(.sequence([
                        eased(.move(to:SCNVector3(0,seamY+0.26,0),duration:0.23)),
                        .group([eased(.move(to:SCNVector3(0.44,seamY+0.65,-0.16),duration:0.48)),
                                eased(.rotateTo(x:0.18,y:0.38,z:-0.65,duration:0.48))])]))
                },
                .wait(duration:0.28),
                .run{_ in
                    sign.runAction(.group([
                        eased(.move(to:SCNVector3(0,0.20+signOffset,0.34),duration:0.46)),
                        .sequence([.scale(to:1.07,duration:0.36),eased(.scale(to:1,duration:0.14))]),
                        .fadeIn(duration:0.28)]))
                },
                .wait(duration:0.53)]
        } else {
            actions=[
                .run{_ in
                    sign.runAction(.group([eased(.move(to:SCNVector3(0,seamY-0.06,0.12),duration:0.28)),.scale(to:0.18,duration:0.28),.fadeOut(duration:0.25)]))
                    top.runAction(.sequence([
                        .group([eased(.move(to:SCNVector3(0,seamY+0.23,0),duration:0.36)),eased(.rotateTo(x:0,y:0,z:0,duration:0.36))]),
                        eased(.move(to:SCNVector3(0,seamY,0),duration:0.20))]))
                },
                .wait(duration:0.62),
                .run{_ in
                    setOpen(visual,false);sign.isHidden=true
                }]
        }
        visual.runAction(.sequence(actions+[.run{_ in
            // The final action key may still exist during the callback.
            DispatchQueue.main.async {
                visual.removeAction(forKey:"matryoshka-transition")
                if closing {
                    updateIdle(visual,enabled:idle,interactive:true,signOffset:signOffset)
                    updateSpin(visual,enabled:spin)
                }
            }
        }]),forKey:"matryoshka-transition")
        return true
    }
    static func updateSpin(_ visual:SCNNode,enabled:Bool) {
        guard let (body,_,_,_)=parts(visual) else {return}
        let angle=body.presentation.eulerAngles.y
        if body.action(forKey:"commercial-spin") != nil {body.removeAction(forKey:"commercial-spin");body.eulerAngles.y=angle}
        guard enabled,!isOpen(visual),visual.action(forKey:"matryoshka-transition")==nil else {return}
        let action=SCNAction.rotateBy(x:0,y:2*CGFloat.pi,z:0,duration:12);action.timingMode = .linear
        body.runAction(.repeatForever(action),forKey:"commercial-spin")
    }
    static func make()->SCNNode? {
        guard let geo=meshes(),geo.count==2 else {return nil}
        let visual=SCNNode()
        let body=SCNNode();body.name="matryoshka-body"
        let wobble=SCNNode();wobble.name="matryoshka-wobble";body.addChildNode(wobble)
        for (i,name) in ["matryoshka-top","matryoshka-bottom"].enumerated() {
            let n=SCNNode(geometry:geo[i]);n.name=name;n.position.y=seamY
            n.categoryBitMask=(1<<6)|localMask;n.castsShadow=true;wobble.addChildNode(n)
        }
        visual.addChildNode(body)
        let sign=SCNNode();sign.name="matryoshka-sign";sign.position.y = -0.82
        sign.addChildNode(plaque());visual.addChildNode(sign)
        let light=SCNLight();light.type = .directional
        light.color=UIColor(white:1,alpha:1);light.intensity=360
        light.categoryBitMask=localMask;light.castsShadow=false
        light.shadowMode = .forward;light.shadowRadius=5;light.shadowSampleCount=16
        light.shadowMapSize=CGSize(width:1024,height:1024)
        light.shadowColor=UIColor.black.withAlphaComponent(0.5)
        let lamp=SCNNode();lamp.name="matryoshka-top-light";lamp.light=light
        lamp.position=SCNVector3(0.12,1.5,0.22);visual.addChildNode(lamp)
        lamp.look(at:SCNVector3(0,-0.75,0.02))
        configure(visual,title:"Сувениры",offer:"Подарки со скидкой −20%",titleGlow:false,offerGlow:false,shadow:false,rebuildText:true)
        return visual
    }
}
