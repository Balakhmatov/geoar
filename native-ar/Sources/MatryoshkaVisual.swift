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
    private static let atlas:UIImage? = {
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
    private static func radius(_ y:Float)->Float {
        if y<=78 {return 0}
        if y<88 {return sqrt(max(0,(y-78)/10))*0.075}
        if y>=776 {return 0}
        if y>768 {
            let t=(y-768)/8
            return 0.156*(1-t)
        }
        let e=edges(0,y)
        return (e.1-e.0)*0.5/698
    }
    private static let mesh:SCNGeometry? = {
        guard let texture=atlas else {return nil}
        let rings=112,sides=96
        var vertices=[SCNVector3](),normals=[SCNVector3](),uv=[CGPoint](),indices=[Int32]()
        for i in 0...rings {
            let y=78+Float(i)/Float(rings)*698
            let r=radius(y)
            let slope=(radius(min(776,y+0.5))-radius(max(78,y-0.5)))*698
            for j in 0...sides {
                let u=Float(j)/Float(sides),a=(u*2-1)*Float.pi
                let n=simd_normalize(SIMD3<Float>(sin(a),slope,cos(a)))
                vertices.append(SCNVector3(r*sin(a),0.5-(y-78)/698,r*cos(a)))
                normals.append(SCNVector3(n.x,n.y,n.z))
                uv.append(CGPoint(x:CGFloat(u),y:CGFloat(1-max(0,min(1,(y-88)/684)))))
            }
        }
        for i in 0..<rings {for j in 0..<sides {
            let a=Int32(i*(sides+1)+j),b=a+1,c=a+Int32(sides+1),d=c+1
            indices += [a,c,b,b,c,d]
        }}
        let g=SCNGeometry(sources:[SCNGeometrySource(vertices:vertices),SCNGeometrySource(normals:normals),SCNGeometrySource(textureCoordinates:uv)],elements:[SCNGeometryElement(indices:indices,primitiveType:.triangles)])
        let m=SCNMaterial()
        m.diffuse.contents=texture
        m.diffuse.wrapS = .repeat
        m.diffuse.minificationFilter = .linear;m.diffuse.magnificationFilter = .linear;m.diffuse.mipFilter = .linear
        m.lightingModel = .physicallyBased
        m.roughness.contents=0.36;m.metalness.contents=0.0
        m.emission.contents=texture;m.emission.intensity=0.13
        g.materials=[m]
        return g
    }()
    static func make()->SCNNode? {
        guard let mesh=mesh else {return nil}
        let visual=SCNNode()
        let body=SCNNode(geometry:mesh);body.name="matryoshka-body"
        visual.addChildNode(body)
        let f=UIGraphicsImageRendererFormat();f.scale=1;f.opaque=false
        let image=UIGraphicsImageRenderer(size:CGSize(width:1024,height:256),format:f).image { _ in
            let text="СУВЕНИРЫ −20%" as NSString
            let font=UIFont.systemFont(ofSize:94,weight:.heavy)
            let para=NSMutableParagraphStyle();para.alignment = .center
            let shadow=NSShadow();shadow.shadowColor=UIColor.black.withAlphaComponent(0.9);shadow.shadowBlurRadius=12;shadow.shadowOffset=CGSize(width:0,height:3)
            let attr:[NSAttributedString.Key:Any]=[.font:font,.foregroundColor:UIColor(red:1,green:0.83,blue:0.40,alpha:1),.paragraphStyle:para,.shadow:shadow]
            text.draw(in:CGRect(x:0,y:72,width:1024,height:150),withAttributes:attr)
        }
        let plane=SCNPlane(width:0.91,height:0.2275)
        let m=SCNMaterial();m.diffuse.contents=image;m.lightingModel = .constant;m.blendMode = .alpha;m.writesToDepthBuffer=false;m.isDoubleSided=true
        plane.materials=[m]
        let label=SCNNode(geometry:plane);label.name="matryoshka-demo-offer";label.position.y = -0.65
        let facing=SCNBillboardConstraint();facing.freeAxes = .Y;label.constraints=[facing]
        visual.addChildNode(label)
        return visual
    }
}
