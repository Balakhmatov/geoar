import UIKit
import SceneKit
import CoreFoundation
import CoreText
import CoreImage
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
        var last=CGPoint(x:-0.64,y:0)
        p.move(to:last)
        func quad(_ x:CGFloat,_ y:CGFloat,_ cx:CGFloat,_ cy:CGFloat) {
            let from=last
            for i in 1...12 {
                let t=CGFloat(i)/12,u=1-t
                let xx=u*u*from.x+2*u*t*cx+t*t*x
                let yy=u*u*from.y+2*u*t*cy+t*t*y
                p.addLine(to:CGPoint(x:xx,y:yy))
            }
            last=CGPoint(x:x,y:y)
        }
        quad(-0.56,0.13,-0.64,0.12)
        quad(-0.28,0.15,-0.48,0.21)
        quad(0,0.21,-0.12,0.13)
        quad(0.28,0.15,0.12,0.13)
        quad(0.56,0.13,0.48,0.21)
        quad(0.64,0,0.64,0.12)
        quad(0.56,-0.13,0.64,-0.12)
        quad(0.28,-0.15,0.48,-0.21)
        quad(0,-0.21,0.12,-0.13)
        quad(-0.28,-0.15,-0.12,-0.13)
        quad(-0.56,-0.13,-0.48,-0.21)
        quad(-0.64,0,-0.64,-0.12)
        p.close()
        p.flatness=0.004
        return p
    }
    // Real alpha falloff around each glyph/outline. Never a rectangular
    // emissive sprite: the source is transparent and all pixels are blurred.
    private static let fxCI=CIContext(options:[.cacheIntermediates:false])
    private static func canvas(_ size:CGSize,_ draw:(CGContext)->Void)->UIImage {
        let f=UIGraphicsImageRendererFormat();f.scale=1;f.opaque=false
        return UIGraphicsImageRenderer(size:size,format:f).image{draw($0.cgContext)}
    }
    private static func blurred(_ mask:UIImage,pad:CGFloat,wide:Bool=false)->UIImage? {
        guard let cg=mask.cgImage else {return nil}
        let input=CIImage(cgImage:cg)
        let size=mask.size
        let format=UIGraphicsImageRendererFormat();format.scale=1;format.opaque=false
        let layers:[(CGFloat,CGFloat)]=wide ? [(pad*0.42,0.92),(pad*0.20,0.76),(pad*0.075,0.44)] : [(pad*0.34,0.85),(pad*0.12,0.96)]
        let rendered=layers.compactMap{ pair -> (UIImage,CGFloat)? in
            let filtered=input.applyingFilter("CIGaussianBlur",parameters:[kCIInputRadiusKey:pair.0]).cropped(to:input.extent)
            guard let result=fxCI.createCGImage(filtered,from:input.extent) else {return nil}
            return (UIImage(cgImage:result),pair.1)
        }
        guard !rendered.isEmpty else {return nil}
        return UIGraphicsImageRenderer(size:size,format:format).image { _ in
            for (img,a) in rendered {img.draw(in:CGRect(origin:.zero,size:size),blendMode:.normal,alpha:a)}
        }
    }
    private static func glowPlane(_ img:UIImage,width:CGFloat,height:CGFloat,name:String)->SCNNode {
        let plane=SCNPlane(width:width,height:height)
        let m=SCNMaterial()
        m.diffuse.contents=img;m.lightingModel = .constant
        m.blendMode = .alpha;m.writesToDepthBuffer=false;m.readsFromDepthBuffer=true
        m.diffuse.minificationFilter = .linear;m.diffuse.magnificationFilter = .linear;m.diffuse.mipFilter = .linear
        plane.materials=[m]
        let node=SCNNode(geometry:plane);node.name=name;node.renderingOrder=8
        node.castsShadow=false;node.isHidden=true
        return node
    }
    private static func textGlow(_ text:String,font:UIFont,width:Float,height:Float,offer:Bool)->SCNNode? {
        let ctFont=CTFontCreateWithName(font.fontName as CFString,font.pointSize,nil)
        let attr=NSAttributedString(string:text,attributes:[
            NSAttributedString.Key(kCTFontAttributeName as String):ctFont,
            NSAttributedString.Key(kCTForegroundColorAttributeName as String):UIColor(white:1,alpha:0.95).cgColor
        ])
        let line=CTLineCreateWithAttributedString(attr)
        let bounds=CTLineGetBoundsWithOptions(line,.useGlyphPathBounds)
        guard bounds.width>0,bounds.height>0,width>0,height>0 else {return nil}
        let px:CGFloat=920
        let padding:CGFloat=offer ? 55 : 72
        let w=CGFloat(width)*px,h=CGFloat(height)*px
        let size=CGSize(width:ceil(w+2*padding),height:ceil(h+2*padding))
        let mask=canvas(size){ctx in
            ctx.translateBy(x:padding,y:size.height-padding)
            ctx.scaleBy(x:w/bounds.width,y:-h/bounds.height)
            ctx.translateBy(x:-bounds.minX,y:-bounds.minY)
            ctx.textMatrix = .identity;ctx.textPosition = .zero
            CTLineDraw(line,ctx)
        }
        guard let img=blurred(mask,pad:padding,wide:true) else {return nil}
        return glowPlane(img,width:size.width/px,height:size.height/px,name:"glyph-halo")
    }
    // Blur a FILLED silhouette, behind the actual opaque rim. Depth testing
    // removes the interior; the exterior is soft light, not a second outline.
    private static let rimHaloImage:UIImage? = {
        let px:CGFloat=700,padding:CGFloat=196
        let box=plaquePath().bounds
        let size=CGSize(width:ceil(box.width*px+2*padding),height:ceil(box.height*px+2*padding))
        let mask=canvas(size){ctx in
            ctx.translateBy(x:size.width/2,y:size.height/2)
            ctx.scaleBy(x:px,y:-px)
            ctx.addPath(plaquePath().cgPath)
            ctx.setFillColor(UIColor(white:1,alpha:0.96).cgColor)
            ctx.fillPath()
        }
        return blurred(mask,pad:padding,wide:true)
    }()
    private static func rimGlow()->SCNNode? {
        guard let img=rimHaloImage else {return nil}
        let n=glowPlane(img,width:img.size.width/700,height:img.size.height/700,name:"rim-halo")
        n.position.z = -0.035
        n.renderingOrder=7
        return n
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
        if let halo=rimGlow() {root.addChildNode(halo)}
        root.scale=SCNVector3(1,1.28,1)
        return root
    }
    private static var glyphImages:[String:UIImage]=[:]
    private static func glyphHalo(_ value:String,font:UIFont,width:Float,height:Float,offer:Bool)->SCNNode? {
        let key="\(font.fontName)|\(value)|\(Int(width*10000))|\(Int(height*10000))|\(offer)"
        if let img=glyphImages[key] {
            return glowPlane(img,width:img.size.width/920,height:img.size.height/920,name:"glyph-halo")
        }
        guard let halo=textGlow(value,font:font,width:width,height:height,offer:offer) else {return nil}
        if let img=halo.geometry?.firstMaterial?.diffuse.contents as? UIImage {
            if glyphImages.count>=240 {glyphImages.removeAll(keepingCapacity:true)}
            glyphImages[key]=img
        }
        return halo
    }
    private static func word(_ value:String,name:String,y:Float,maxW:Float,maxH:Float,offer:Bool)->SCNNode {
        let group=SCNNode();group.name=name;group.position=SCNVector3(0,y,0.045)
        let font=offer ? UIFont.systemFont(ofSize:80,weight:.heavy) : (UIFont(name:"Georgia-Bold",size:80) ?? UIFont.systemFont(ofSize:80,weight:.heavy))
        guard !value.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else {return group}
        let ctFont=CTFontCreateWithName(font.fontName as CFString,font.pointSize,nil)
        let line=CTLineCreateWithAttributedString(NSAttributedString(string:value,attributes:[NSAttributedString.Key(kCTFontAttributeName as String):ctFont]))
        var records:[(String,SCNText,Float,SCNVector3,SCNVector3)]=[]
        var offset=0
        var minX=Float.greatestFiniteMagnitude,maxX = -Float.greatestFiniteMagnitude
        var minY=Float.greatestFiniteMagnitude,maxY = -Float.greatestFiniteMagnitude
        for char in value {
            let str=String(char)
            let x=Float(CTLineGetOffsetForStringIndex(line,offset,nil))
            offset += str.utf16.count
            if char.isWhitespace {continue}
            let geo=SCNText(string:str,extrusionDepth:4.0)
            geo.font=font;geo.chamferRadius=1.1;geo.flatness=0.30
            let b=geo.boundingBox
            guard b.max.x>b.min.x,b.max.y>b.min.y else {continue}
            minX=min(minX,x+b.min.x);maxX=max(maxX,x+b.max.x)
            minY=min(minY,b.min.y);maxY=max(maxY,b.max.y)
            records.append((str,geo,x,b.min,b.max))
        }
        guard !records.isEmpty,maxX>minX,maxY>minY else {return group}
        let scale=min(maxW/(maxX-minX),maxH/(maxY-minY))
        let midX=(minX+maxX)/2,midY=(minY+maxY)/2
        for (index,record) in records.enumerated() {
            let (str,geo,x,lo,hi)=record
            let cx=(lo.x+hi.x)/2,cy=(lo.y+hi.y)/2
            let glyph=SCNNode();glyph.name="glyph-\(index)"
            glyph.position=SCNVector3((x+cx-midX)*scale,(cy-midY)*scale,0)
            let m=metal(offer ? UIColor(red:1,green:0.83,blue:0.41,alpha:1) : goldColor,roughness:0.26)
            m.emission.contents=UIColor.black;geo.materials=[m]
            let letters=SCNNode(geometry:geo);letters.name="letters"
            letters.scale=SCNVector3(scale,scale,scale)
            letters.position=SCNVector3(-cx*scale,-cy*scale,-lo.z*scale+0.003)
            glyph.addChildNode(letters)
            if let halo=glyphHalo(str,font:font,width:(hi.x-lo.x)*scale,height:(hi.y-lo.y)*scale,offer:offer) {
                halo.position.z=(hi.z-lo.z)*scale+0.006
                glyph.addChildNode(halo)
            }
            group.addChildNode(glyph)
        }
        return group
    }
    // Pulse nodes individually. The same geometry and halo scale together
    // about the letter centre; advance width and overall sign stay fixed.
    private static func animateGlyph(_ node:SCNNode,glow:Bool,night:Bool,mode:Int,delay:TimeInterval,cycle:TimeInterval,color:UIColor) {
        node.removeAction(forKey:"letter-pulse")
        node.scale=SCNVector3(1,1,1)
        let m=node.childNode(withName:"letters",recursively:false)?.geometry?.firstMaterial
        let halo=node.childNode(withName:"glyph-halo",recursively:false)
        let base:CGFloat=night ? 0.48 : 0.26
        let opacity:CGFloat=night ? 0.90 : 0.62
        m?.emission.contents=glow ? color : UIColor.black
        halo?.geometry?.firstMaterial?.multiply.contents=color
        m?.emission.intensity=glow ? base : 0
        halo?.isHidden = !glow
        halo?.opacity=opacity
        guard mode>0 else {return}
        let duration:TimeInterval=mode==1 ? 1.75 : 0.46
        let pulse=SCNAction.customAction(duration:duration){ n,elapsed in
            let phase=min(1,max(0,elapsed/CGFloat(duration)))
            let energy=sin(phase*CGFloat.pi)
            let scale=Float(1+energy*(mode==1 ? 0.055 : 0.13))
            n.scale=SCNVector3(scale,scale,scale)
            m?.emission.intensity=glow ? base+energy*(night ? 0.83 : 0.48) : 0
            halo?.opacity=min(1,opacity+energy*0.32)
        }
        let wait=max(0.12,cycle-delay-duration)
        let seq=SCNAction.sequence([.wait(duration:delay),pulse,.wait(duration:wait)])
        node.runAction(.repeatForever(seq),forKey:"letter-pulse")
    }
    static func configure(_ visual:SCNNode,title:String,offer:String,titleGlow:Bool,offerGlow:Bool,shadow:Bool,rimGlow:Bool=false,signOffset:Float=0,rebuildText:Bool=false,night:Bool=false,pulseMode:Int=0,titleColor:UIColor=UIColor(red:1,green:0.72,blue:0.20,alpha:1),offerColor:UIColor=UIColor(red:1,green:0.72,blue:0.20,alpha:1),rimColor:UIColor=UIColor(red:1,green:0.64,blue:0.12,alpha:1),cake:Bool=false) {
        guard let sign=visual.childNode(withName:"matryoshka-sign",recursively:false) else {return}
        if rebuildText {
            for name in ["title","offer"] {sign.childNode(withName:name,recursively:false)?.removeFromParentNode()}
            sign.addChildNode(word(String(title.prefix(35)),name:"title",y:0.075,maxW:1.00,maxH:0.135,offer:false))
            sign.addChildNode(word(String(offer.prefix(45)),name:"offer",y:-0.071,maxW:0.91,maxH:0.085,offer:true))
        }
        sign.enumerateChildNodes {n,_ in n.categoryBitMask=(1<<6)|localMask;n.castsShadow=false}
        for (name,on) in [("title",titleGlow),("offer",offerGlow)] {
            if let group=sign.childNode(withName:name,recursively:false) {
                let glyphs=group.childNodes
                let step:TimeInterval=name=="title" ? 0.105 : 0.045
                let cycle:TimeInterval=pulseMode==1 ? 3.1 : max(2.6,Double(glyphs.count)*step+0.9)
                for (i,glyph) in glyphs.enumerated() {
                    let delay=pulseMode==2 ? Double(i)*step : 0
                    animateGlyph(glyph,glow:on,night:night,mode:pulseMode,delay:delay,cycle:cycle,color:name=="title" ? titleColor : offerColor)
                }
            }
        }
        let rim=sign.childNode(withName:"gold-rim",recursively:true)?.geometry?.firstMaterial
        rim?.emission.contents=rimGlow ? rimColor : UIColor.black
        rim?.emission.intensity=rimGlow ? (night ? 0.42 : 0.22) : 0
        if let halo=sign.childNode(withName:"rim-halo",recursively:true) {
            halo.isHidden = !rimGlow;halo.opacity=night ? 1 : 0.65
            halo.geometry?.firstMaterial?.multiply.contents=rimColor
        }
        if cake {
            if visual.action(forKey:"cake-transition")==nil {
                sign.position.y = sign.isHidden ? 0.10 : (visual.childNode(withName:"cake-open-state",recursively:false) != nil ? 0.66+signOffset : -0.57+signOffset)
            }
        } else if visual.action(forKey:"matryoshka-transition")==nil {
            sign.position.y = isOpen(visual) ? 0.40+signOffset : -0.82+signOffset
        }
        if let light=visual.childNode(withName:"matryoshka-top-light",recursively:false)?.light {
            light.castsShadow=shadow
        }
    }
    private static func silhouetteHalo(_ upper:Bool)->UIImage? {
        let lo:Float=upper ? 0 : seam,hi:Float=upper ? seam : 1
        let px:CGFloat=700,pad:CGFloat=190
        let halfW:CGFloat=0.265
        let size=CGSize(width:ceil(2*halfW*px+2*pad),height:ceil(CGFloat(hi-lo)*px+2*pad))
        let mask=canvas(size){ctx in
            let p=CGMutablePath()
            for i in 0...128 {
                let t=lo+(hi-lo)*Float(i)/128
                let v=CGPoint(x:size.width/2+CGFloat(radius(t))*px,y:pad+CGFloat(t-lo)*px)
                if i==0 {p.move(to:v)} else {p.addLine(to:v)}
            }
            for i in (0...128).reversed() {
                let t=lo+(hi-lo)*Float(i)/128
                p.addLine(to:CGPoint(x:size.width/2-CGFloat(radius(t))*px,y:pad+CGFloat(t-lo)*px))
            }
            p.closeSubpath();ctx.addPath(p)
            ctx.setFillColor(UIColor(white:1,alpha:0.98).cgColor);ctx.fillPath()
        }
        return blurred(mask,pad:pad,wide:true)
    }
    private static let upperAura=silhouetteHalo(true)
    private static let lowerAura=silhouetteHalo(false)
    static func setObjectGlow(_ visual:SCNNode,enabled:Bool,night:Bool,color:UIColor=UIColor(red:1,green:0.55,blue:0.10,alpha:1)) {
        for (name,upper) in [("matryoshka-top",true),("matryoshka-bottom",false)] {
            guard let part=visual.childNode(withName:name,recursively:true) else {continue}
            var halo=part.childNode(withName:"matryoshka-object-halo",recursively:false)
            if enabled && halo==nil,let img=upper ? upperAura : lowerAura {
                let n=glowPlane(img,width:img.size.width/700,height:img.size.height/700,name:"matryoshka-object-halo")
                let lo:Float=upper ? 0 : seam,hi:Float=upper ? seam : 1
                n.position=SCNVector3(0,0.5-(lo+hi)/2-seamY,0)
                n.renderingOrder=6;n.categoryBitMask=(1<<6)|localMask
                let facing=SCNBillboardConstraint();facing.freeAxes = .Y;n.constraints=[facing]
                n.geometry?.firstMaterial?.isDoubleSided=true
                part.addChildNode(n);halo=n
            }
            halo?.isHidden = !enabled
            halo?.opacity=night ? 1 : 0.68
            halo?.geometry?.firstMaterial?.multiply.contents=color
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
    // Alternating tilt + lift, keeping the base near its resting point.
    private static func rock(_ angle:Float,_ hop:Float,_ duration:TimeInterval)->SCNAction {
        let x=0.34*sin(angle)
        let lift=max(0,0.18*abs(sin(angle))-0.5*(1-cos(angle)))+hop
        return .group([eased(.move(to:SCNVector3(x,lift,0),duration:duration)),
                       eased(.rotateTo(x:0,y:0,z:CGFloat(angle),duration:duration))])
    }
    private static func peek(_ height:Float,_ tilt:Float,_ duration:TimeInterval)->SCNAction {
        .group([eased(.move(to:SCNVector3(0,seamY+height,0),duration:duration)),
                eased(.rotateTo(x:0,y:0,z:CGFloat(tilt),duration:duration))])
    }
    static func updateIdle(_ visual:SCNNode,enabled:Bool,interactive:Bool,signOffset:Float) {
        guard let (_,wobble,top,sign)=parts(visual),visual.action(forKey:"matryoshka-transition")==nil else {return}
        if isOpen(visual) && interactive {return}
        if isOpen(visual) {setOpen(visual,false)}
        stopIdle(wobble,top)
        top.removeAllActions();top.position=SCNVector3(0,seamY,0);top.eulerAngles=SCNVector3Zero
        top.scale=SCNVector3(1,1,1);top.opacity=1;top.isHidden=false
        sign.removeAllActions();sign.position=SCNVector3(0,-0.82+signOffset,0)
        sign.scale=SCNVector3(1,1,1);sign.opacity=interactive ? 0 : 1;sign.isHidden=interactive
        guard enabled else {return}
        let rocking:[SCNAction]=[
            .wait(duration:1.55),rock(0.13,0.018,0.16),rock(-0.15,0.025,0.17),
            rock(0.09,0.012,0.15),rock(0,0,0.20),.wait(duration:1.35)]
        wobble.runAction(.repeatForever(.sequence(rocking)),forKey:"matryoshka-idle")
        if interactive {
            let little:[SCNAction]=[
                .wait(duration:1.55),peek(0.019,0.035,0.16),peek(0.035,-0.045,0.17),
                peek(0.022,0.02,0.15),peek(0,0,0.20),.wait(duration:1.35)]
            top.runAction(.repeatForever(.sequence(little)),forKey:"matryoshka-peek")
        }
    }
    // Small emissive, camera-facing stars with soft edges. No physics or
    // allocation per frame. Effects remain in local anchor coordinates.
    private static let starImage:UIImage = {
        canvas(CGSize(width:128,height:128)){ctx in
            let color=UIColor(red:1,green:0.69,blue:0.14,alpha:1)
            let colors=[color.withAlphaComponent(0.8).cgColor,color.withAlphaComponent(0.25).cgColor,color.withAlphaComponent(0).cgColor]
            if let g=CGGradient(colorsSpace:CGColorSpaceCreateDeviceRGB(),colors:colors as CFArray,locations:[0,0.35,1]) {
                ctx.drawRadialGradient(g,startCenter:CGPoint(x:64,y:64),startRadius:0,endCenter:CGPoint(x:64,y:64),endRadius:62,options:[.drawsAfterEndLocation])
            }
            let p=CGMutablePath()
            for j in 0..<8 {
                let a=CGFloat(j)*CGFloat.pi/4-CGFloat.pi/2,r:CGFloat=j%2==0 ? 34 : 6
                let v=CGPoint(x:64+r*cos(a),y:64+r*sin(a))
                if j==0 {p.move(to:v)} else {p.addLine(to:v)}
            }
            p.closeSubpath();ctx.addPath(p);ctx.setFillColor(UIColor(red:1,green:0.96,blue:0.77,alpha:1).cgColor);ctx.fillPath()
        }
    }()
    private static let magicImage:UIImage = {
        canvas(CGSize(width:256,height:256)){ctx in
            let c=UIColor(red:1,green:0.68,blue:0.16,alpha:1)
            let colors=[UIColor(white:1,alpha:0.9).cgColor,c.withAlphaComponent(0.65).cgColor,c.withAlphaComponent(0.17).cgColor,c.withAlphaComponent(0).cgColor]
            if let g=CGGradient(colorsSpace:CGColorSpaceCreateDeviceRGB(),colors:colors as CFArray,locations:[0,0.20,0.51,1]){
                ctx.drawRadialGradient(g,startCenter:CGPoint(x:128,y:128),startRadius:0,endCenter:CGPoint(x:128,y:128),endRadius:127,options:[.drawsAfterEndLocation])
            }
        }
    }()
    private static func sparkNode(_ image:UIImage,_ size:CGFloat)->SCNNode {
        let n=glowPlane(image,width:size,height:size,name:"magic-spark")
        n.isHidden=false;n.renderingOrder=10
        n.geometry?.firstMaterial?.isDoubleSided=true
        let facing=SCNBillboardConstraint();facing.freeAxes = .all;n.constraints=[facing]
        return n
    }
    private static func burst(_ visual:SCNNode,origin:Float=seamY) {
        visual.childNode(withName:"matryoshka-magic",recursively:false)?.removeFromParentNode()
        let root=SCNNode();root.name="matryoshka-magic";root.position=SCNVector3(0,origin,0)
        visual.addChildNode(root)
        let flash=sparkNode(magicImage,0.74);flash.scale=SCNVector3(0.2,0.2,0.2)
        flash.opacity=0;root.addChildNode(flash)
        flash.runAction(.sequence([.group([.fadeIn(duration:0.11),.scale(to:0.95,duration:0.18)]),
            .group([.fadeOut(duration:0.55),.scale(to:1.65,duration:0.55)]),.removeFromParentNode()]))
        for i in 0..<26 {
            let a=Float(i)*2.399963,reach:Float=0.34+Float(i%5)*0.092
            let n=sparkNode(starImage,CGFloat(0.055+Float(i%4)*0.024))
            n.opacity=0;n.scale=SCNVector3(0.25,0.25,0.25);root.addChildNode(n)
            let peak=SCNVector3(cos(a)*reach,0.28+Float(i%7)*0.105,sin(a)*reach*0.68)
            let end=SCNVector3(peak.x*1.35,peak.y-0.18,peak.z*1.35)
            let delay=Double(i%6)*0.025
            let fly=0.40+Double(i%4)*0.07
            n.runAction(.sequence([.wait(duration:delay),
                .group([.fadeIn(duration:0.09),.scale(to:1,duration:0.15),eased(.move(to:peak,duration:fly))]),
                .group([.fadeOut(duration:0.55),.scale(to:0.25,duration:0.55),eased(.move(to:end,duration:0.55))]),
                .removeFromParentNode()]))
        }
        root.runAction(.sequence([.wait(duration:1.45),.removeFromParentNode()]))
    }
    // Staged anticipation, launch, growth and settling. The sign physically
    // starts INSIDE the bottom shell, and stays small until it clears the rim.
    @discardableResult static func toggleOpen(_ visual:SCNNode,idle:Bool,spin:Bool,signOffset:Float,magic:Bool=true)->Bool {
        guard let (body,wobble,top,sign)=parts(visual),visual.action(forKey:"matryoshka-transition")==nil else {return false}
        let closing=isOpen(visual)
        stopIdle(wobble,top);top.removeAllActions();sign.removeAllActions()
        let currentYaw=body.presentation.eulerAngles.y
        body.removeAction(forKey:"commercial-spin");body.eulerAngles.y=currentYaw
        let actions:[SCNAction]
        if !closing {
            setOpen(visual,true)
            top.position=SCNVector3(0,seamY,0);top.eulerAngles=SCNVector3Zero
            top.isHidden=false;top.opacity=1;top.scale=SCNVector3(1,1,1)
            sign.isHidden=true;sign.opacity=0
            sign.position=SCNVector3(0,seamY-0.14,0);sign.scale=SCNVector3(0.08,0.08,0.08)
            actions=[
                .run{_ in
                    wobble.runAction(.sequence([
                        rock(0.20,0.035,0.16),rock(-0.23,0.045,0.17),
                        rock(0.32,0.075,0.19),rock(-0.36,0.095,0.20),
                        rock(0,0.055,0.16),rock(0,0,0.13)]))
                    top.runAction(.sequence([
                        peek(0.025,0.035,0.16),peek(0.04,-0.05,0.17),
                        peek(0.06,0.075,0.19),peek(0.09,-0.09,0.20),
                        peek(0.04,0,0.16),peek(0,0,0.13)]))
                },
                .wait(duration:1.02),
                .run{_ in
                    top.runAction(.sequence([
                        eased(.move(to:SCNVector3(0,seamY+0.25,0),duration:0.15)),
                        .group([eased(.move(to:SCNVector3(0.92,seamY+1.15,-0.38),duration:0.52)),
                                .rotateBy(x:0.55,y:0.8,z:-2.3,duration:0.52),
                                .sequence([.wait(duration:0.18),.fadeOut(duration:0.34)])]),
                        .run{n in n.isHidden=true}]))
                    if magic {burst(visual)}
                },
                .wait(duration:0.15),
                .run{_ in
                    sign.isHidden=false
                    sign.runAction(.sequence([
                        .group([eased(.move(to:SCNVector3(0,seamY+0.11,0),duration:0.20)),.scale(to:0.24,duration:0.20),.fadeIn(duration:0.12)]),
                        .group([eased(.move(to:SCNVector3(0,0.48+signOffset,0.20),duration:0.32)),.scale(to:0.99,duration:0.32)]),
                        .group([eased(.move(to:SCNVector3(0,0.37+signOffset,0.15),duration:0.16)),eased(.scale(to:0.82,duration:0.16))]),
                        .group([eased(.move(to:SCNVector3(0,0.40+signOffset,0.16),duration:0.18)),eased(.scale(to:0.86,duration:0.18))])]))
                },
                .wait(duration:0.90)]
        } else {
            visual.childNode(withName:"matryoshka-magic",recursively:false)?.removeFromParentNode()
            actions=[
                .run{_ in
                    sign.runAction(.sequence([
                        .group([eased(.move(to:SCNVector3(0,seamY+0.10,0),duration:0.26)),.scale(to:0.24,duration:0.26)]),
                        .group([eased(.move(to:SCNVector3(0,seamY-0.14,0),duration:0.18)),.scale(to:0.08,duration:0.18),.fadeOut(duration:0.18)])]))
                },
                .wait(duration:0.32),
                .run{_ in
                    top.isHidden=false
                    top.runAction(.sequence([
                        .group([eased(.move(to:SCNVector3(0,seamY+0.23,0),duration:0.38)),eased(.rotateTo(x:0,y:0,z:0,duration:0.38)),.fadeIn(duration:0.22)]),
                        eased(.move(to:SCNVector3(0,seamY,0),duration:0.20))]))
                },
                .wait(duration:0.63),
                .run{_ in setOpen(visual,false);sign.isHidden=true}]
        }
        visual.runAction(.sequence(actions+[.run{_ in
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
    static func attachCakeSign(_ visual:SCNNode) {
        let sign=SCNNode();sign.name="matryoshka-sign";sign.position.y = -0.57
        sign.addChildNode(plaque());visual.addChildNode(sign)
        // The cake keeps the material colors from its photographic textures.
        let light=SCNLight();light.type = .directional
        light.color=UIColor(white:1,alpha:1);light.intensity=360
        light.categoryBitMask=localMask;light.castsShadow=false
        let lamp=SCNNode();lamp.name="matryoshka-top-light";lamp.light=light
        lamp.position=SCNVector3(0.12,1.5,0.22);visual.addChildNode(lamp)
        lamp.look(at:SCNVector3(0,-0.57,0.02))
    }
    static func updateCakeIdle(_ visual:SCNNode,enabled:Bool,interactive:Bool,offset:Float) {
        guard visual.action(forKey:"cake-transition")==nil,
              let body=visual.childNode(withName:"cake-body",recursively:false),
              let sign=visual.childNode(withName:"matryoshka-sign",recursively:false) else {return}
        let opened=visual.childNode(withName:"cake-open-state",recursively:false) != nil
        if !interactive {
            visual.childNode(withName:"cake-open-state",recursively:false)?.removeFromParentNode()
            sign.isHidden=false;sign.opacity=1;sign.position=SCNVector3(0,-0.57+offset,0.12)
            sign.scale=SCNVector3(0.83,0.83,0.83)
        } else if !opened {
            sign.isHidden=true;sign.opacity=0
        }
        let wobble=body.childNode(withName:"cake-wobble",recursively:false) ?? body
        wobble.removeAction(forKey:"cake-idle")
        wobble.position=SCNVector3Zero;wobble.eulerAngles=SCNVector3Zero
        guard enabled else {return}
        let a=SCNAction.sequence([.wait(duration:1.6),rock(0.07,0.018,0.20),rock(-0.08,0.023,0.22),rock(0,0,0.23),.wait(duration:1.6)])
        wobble.runAction(.repeatForever(a),forKey:"cake-idle")
    }
    @discardableResult static func toggleCake(_ visual:SCNNode,offset:Float,magic:Bool)->Bool {
        guard visual.action(forKey:"cake-transition")==nil,
              let sign=visual.childNode(withName:"matryoshka-sign",recursively:false) else {return false}
        let state=visual.childNode(withName:"cake-open-state",recursively:false)
        if let state=state {
            sign.runAction(.group([eased(.move(to:SCNVector3(0,0.10,0.05),duration:0.38)),.scale(to:0.08,duration:0.38),.fadeOut(duration:0.32)]))
            visual.runAction(.sequence([.wait(duration:0.40),.run{_ in sign.isHidden=true;state.removeFromParentNode()}]),forKey:"cake-transition")
        } else {
            let state=SCNNode();state.name="cake-open-state";visual.addChildNode(state)
            sign.isHidden=false;sign.opacity=0;sign.position=SCNVector3(0,0.10,0.02);sign.scale=SCNVector3(0.08,0.08,0.08)
            if magic {burst(visual,origin:0.15)}
            sign.runAction(.sequence([
                .group([eased(.move(to:SCNVector3(0,0.48+offset,0.14),duration:0.27)),.scale(to:0.48,duration:0.27),.fadeIn(duration:0.17)]),
                .group([eased(.move(to:SCNVector3(0,0.74+offset,0.20),duration:0.26)),.scale(to:0.96,duration:0.26)]),
                .group([eased(.move(to:SCNVector3(0,0.66+offset,0.16),duration:0.23)),eased(.scale(to:0.86,duration:0.23))])]))
            visual.runAction(.wait(duration:0.78),forKey:"cake-transition")
        }
        return true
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
