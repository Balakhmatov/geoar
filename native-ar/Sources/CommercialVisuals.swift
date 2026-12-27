import UIKit
import SceneKit
import CoreFoundation
import simd

// v11.3: three native display formats. No generated image assets or video.
// Only descendants of the immutable world-position root may animate.
// Neon = round physical tube + transparent soft halo, never a filled sign.
enum CommercialFormat:Int,CaseIterable {
    case neon, billboard, spatial
    var title:String {
        switch self {case .neon:return "Неон";case .billboard:return "2,5D";case .spatial:return "3D"}
    }
}

enum CommercialVisuals {
    typealias P = SIMD2<Float>
    private struct Stroke {
        let points:[P]
        let color:UIColor
        var radius:Float = 0.028
    }
    private static let pink=UIColor(red:1,green:0.035,blue:0.48,alpha:1)
    private static let cyan=UIColor(red:0.04,green:0.83,blue:1,alpha:1)
    private static let gold=UIColor(red:1,green:0.67,blue:0.16,alpha:1)
    private static func curve(_ a:P,_ b:P,_ c:P,_ d:P)->[P] {
        (0...24).map { i in
            let t=Float(i)/24,u=1-t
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
        let sides=10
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
        let hot=UIColor(red:0.72+0.28*r,green:0.72+0.28*g,blue:0.72+0.28*b,alpha:1)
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
    private static func neonGroup(_ strokes:[Stroke])->SCNNode {
        let root=SCNNode()
        let w:CGFloat=5.2,h:CGFloat=4.8
        let pixels:CGFloat=200
        let format=UIGraphicsImageRendererFormat();format.opaque=false;format.scale=1
        let image=UIGraphicsImageRenderer(size:CGSize(width:w*pixels,height:h*pixels),format:format).image { ctx in
            let cg=ctx.cgContext
            cg.setLineCap(.round);cg.setLineJoin(.round)
            for s in strokes where s.points.count>=2 {
                let path=CGMutablePath()
                for (i,p) in s.points.enumerated() {
                    let q=CGPoint(x:(CGFloat(p.x)+w/2)*pixels,y:(h/2-CGFloat(p.y))*pixels)
                    if i==0 {path.move(to:q)} else {path.addLine(to:q)}
                }
                let glow:[(CGFloat,CGFloat,CGFloat)]=[(0.23,0.19,0.11),(0.14,0.10,0.24),(0.075,0.035,0.65)]
                for (width,blur,alpha) in glow {
                    cg.saveGState()
                    cg.setStrokeColor(s.color.withAlphaComponent(alpha).cgColor)
                    cg.setLineWidth(width*pixels)
                    cg.setShadow(offset:.zero,blur:blur*pixels,color:s.color.withAlphaComponent(alpha).cgColor)
                    cg.addPath(path);cg.strokePath();cg.restoreGState()
                }
            }
        }
        let halo=SCNPlane(width:w,height:h)
        let hm=SCNMaterial()
        hm.diffuse.contents=image
        hm.lightingModel = .constant
        hm.blendMode = .alpha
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
                strokes.append(Stroke(points:points,color:pink,radius:0.022))
            }
        }
        root.addChildNode(neonGroup(strokes))
        // Two slightly different actual tube paths alternate, like traditional
        // animated neon signs. Only the steam lights change, never the anchor.
        func steam(_ phase:Float)->SCNNode {
            let paths:[Stroke]=[-0.41,0.35].map { x in
                let xx=Float(x)
                return Stroke(points:curve(P(xx,0.85),P(xx-0.44+phase,1.18),P(xx+0.52+phase,1.49),P(xx+phase*0.35,1.84)),color:gold,radius:0.021)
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
    private static func gradient(_ cg:CGContext,_ colors:[UIColor],_ from:CGPoint,_ to:CGPoint) {
        guard let g=CGGradient(colorsSpace:CGColorSpaceCreateDeviceRGB(),colors:colors.map{$0.cgColor} as CFArray,locations:nil) else {return}
        cg.drawLinearGradient(g,start:from,end:to,options:[.drawsBeforeStartLocation,.drawsAfterEndLocation])
    }
    // 2.5D: procedural transparent product artwork with glass/metal highlights.
    // One front-facing plane; NOT a falsely-labelled 3D object.
    private static func perfume()->SCNNode {
        let format=UIGraphicsImageRendererFormat();format.opaque=false;format.scale=1
        let image=UIGraphicsImageRenderer(size:CGSize(width:640,height:800),format:format).image { ctx in
            let cg=ctx.cgContext
            func rounded(_ rect:CGRect,_ radius:CGFloat,_ colors:[UIColor]) {
                cg.saveGState()
                UIBezierPath(roundedRect:rect,cornerRadius:radius).addClip()
                gradient(cg,colors,CGPoint(x:rect.minX,y:rect.minY),CGPoint(x:rect.maxX,y:rect.midY))
                cg.restoreGState()
            }
            let body=CGRect(x:130,y:247,width:380,height:469)
            rounded(body,76,[UIColor(red:0.48,green:0.02,blue:0.22,alpha:0.94),
                UIColor(red:1,green:0.58,blue:0.77,alpha:0.98),UIColor(red:0.73,green:0.10,blue:0.38,alpha:0.98),
                UIColor(red:0.35,green:0.025,blue:0.18,alpha:0.96)])
            UIColor.white.withAlphaComponent(0.58).setStroke()
            let edge=UIBezierPath(roundedRect:body.insetBy(dx:9,dy:9),cornerRadius:66);edge.lineWidth=7;edge.stroke()
            rounded(CGRect(x:148,y:282,width:40,height:330),20,[UIColor.white.withAlphaComponent(0.75),UIColor.white.withAlphaComponent(0.03)])
            rounded(CGRect(x:192,y:680,width:250,height:19),9,[UIColor.white.withAlphaComponent(0.12),UIColor.white.withAlphaComponent(0.56)])
            rounded(CGRect(x:252,y:198,width:136,height:65),12,[.darkGray,.white,.gray])
            rounded(CGRect(x:226,y:78,width:188,height:147),23,[.black,UIColor(white:0.83,alpha:1),UIColor(white:0.2,alpha:1),UIColor(white:0.65,alpha:1),.black])
            for i in 0..<11 {
                UIColor.white.withAlphaComponent(0.15).setFill()
                UIBezierPath(roundedRect:CGRect(x:CGFloat(238+i*15),y:91,width:2,height:119),cornerRadius:1).fill()
            }
            let label=CGRect(x:182,y:415,width:276,height:167)
            UIColor(red:1,green:0.94,blue:0.91,alpha:0.96).setFill()
            UIBezierPath(roundedRect:label,cornerRadius:8).fill()
            let center=NSMutableParagraphStyle();center.alignment = .center
            let ink=UIColor(red:0.23,green:0.09,blue:0.17,alpha:1)
            ("LUMIÈRE" as NSString).draw(in:CGRect(x:182,y:449,width:276,height:50),withAttributes:[.font:UIFont(name:"Baskerville-SemiBold",size:37) ?? UIFont.boldSystemFont(ofSize:37),.foregroundColor:ink,.paragraphStyle:center])
            ("EAU DE PARFUM" as NSString).draw(in:CGRect(x:182,y:503,width:276,height:30),withAttributes:[.font:UIFont.systemFont(ofSize:18,weight:.medium),.foregroundColor:ink,.paragraphStyle:center])
        }
        let plane=SCNPlane(width:3.2,height:4)
        let material=SCNMaterial();material.diffuse.contents=image;material.lightingModel = .constant
        material.isDoubleSided=true
        plane.materials=[material]
        let root=SCNNode(geometry:plane)
        return root
    }
    private static func physical(_ color:UIColor,metal:CGFloat=0,rough:CGFloat=0.28)->SCNMaterial {
        let m=SCNMaterial();m.lightingModel = .physicallyBased
        m.diffuse.contents=color;m.metalness.contents=metal;m.roughness.contents=rough
        m.emission.contents=color.withAlphaComponent(0.12)
        return m
    }
    // Actual six-sided box, ribbons and solid 3D bow. It can be inspected
    // from every side. Slow spin is optional, does not move its world root.
    private static func gift()->SCNNode {
        let root=SCNNode()
        let red=physical(UIColor(red:0.84,green:0.075,blue:0.25,alpha:1),rough:0.32)
        let goldMat=physical(UIColor(red:1,green:0.68,blue:0.21,alpha:1),metal:0.62,rough:0.23)
        func box(_ w:CGFloat,_ h:CGFloat,_ l:CGFloat,_ r:CGFloat,_ p:SCNVector3,_ m:SCNMaterial) {
            let g=SCNBox(width:w,height:h,length:l,chamferRadius:r);g.materials=[m]
            let n=SCNNode(geometry:g);n.position=p;root.addChildNode(n)
        }
        box(2.15,1.85,2.15,0.09,SCNVector3(0,-0.12,0),red)
        box(2.31,0.34,2.31,0.06,SCNVector3(0,0.94,0),red)
        // Ribbon passes down all four sides and over the lid.
        for sign:Float in [-1,1] {
            box(0.34,1.84,0.035,0.012,SCNVector3(0,-0.12,sign*1.08),goldMat)
            box(0.035,1.84,0.34,0.012,SCNVector3(sign*1.08,-0.12,0),goldMat)
            box(0.34,0.34,0.035,0.012,SCNVector3(0,0.94,sign*1.16),goldMat)
            box(0.035,0.34,0.34,0.012,SCNVector3(sign*1.16,0.94,0),goldMat)
        }
        box(2.28,0.026,0.34,0.008,SCNVector3(0,1.12,0),goldMat)
        box(0.34,0.028,2.28,0.008,SCNVector3(0,1.13,0),goldMat)
        for sign:Float in [-1,1] {
            let g=SCNTorus(ringRadius:0.48,pipeRadius:0.115);g.materials=[goldMat]
            let n=SCNNode(geometry:g)
            n.position=SCNVector3(sign*0.43,1.42,0)
            n.eulerAngles=SCNVector3(Float.pi/2,0,sign*0.32)
            n.scale=SCNVector3(1.05,0.7,0.80)
            root.addChildNode(n)
        }
        let knot=SCNSphere(radius:0.18);knot.materials=[goldMat]
        let n=SCNNode(geometry:knot);n.position=SCNVector3(0,1.37,0);root.addChildNode(n)
        let action=SCNAction.rotateBy(x:0,y:CGFloat.pi*2,z:0,duration:12)
        action.timingMode = .linear
        root.runAction(.repeatForever(action))
        return root
    }
    static func make(_ format:CommercialFormat)->SCNNode {
        let visual:SCNNode
        switch format {
        case .neon:visual=neon()
        case .billboard:visual=perfume()
        case .spatial:visual=gift()
        }
        if format != .spatial {
            let face=SCNBillboardConstraint();face.freeAxes = .Y
            visual.constraints=[face]
        }
        return visual
    }
}
