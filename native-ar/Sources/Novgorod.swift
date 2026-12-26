import Foundation
import CoreLocation

// Offline database derived from © OpenStreetMap contributors (ODbL 1.0).
// An address pin is a test point in the footprint, not an entrance.
struct CityBuilding: Decodable {
    let id: Int64
    let lat,lon: Double
    let number,street: String
    let edges: [Double]
    var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude:lat,longitude:lon) }
    var caption:String {
        if number.hasPrefix("·") { return "OSM "+String(number.dropFirst()) }
        return number
    }
    var title:String { street.isEmpty ? caption : street+" "+caption }
}

final class Novgorod {
    static let shared = Novgorod()
    private var grid = [Int:[Int]]()
    private let buildings:[CityBuilding]
    var count:Int { buildings.count }
    private static func cell(_ lat:Double,_ lon:Double)->(Int,Int) {
        (Int(floor(lat*500)),Int(floor(lon*250)))
    }
    init(resource:URL? = Bundle.main.url(forResource:"Novgorod",withExtension:"json")){
        guard let url=resource,
              let data=try? Data(contentsOf:url,options:.mappedIfSafe),
              let list=try? JSONDecoder().decode([CityBuilding].self,from:data) else {
            buildings=[]
            return
        }
        buildings=list
        for (i,b) in list.enumerated() {
            var south=b.lat,north=b.lat,west=b.lon,east=b.lon
            for j in stride(from:0,to:b.edges.count,by:2) {
                south=min(south,b.edges[j]);north=max(north,b.edges[j])
                west=min(west,b.edges[j+1]);east=max(east,b.edges[j+1])
            }
            let a=Self.cell(south,west),z=Self.cell(north,east)
            for x in a.0...z.0 {
                for y in a.1...z.1 {grid[x*100000+y,default:[]].append(i)}
            }
        }
    }
    func nearby(_ lat:Double,_ lon:Double,radius:Double,labels:Bool)->[CityBuilding] {
        let a=Self.cell(lat-radius/111000,lon-radius/57000)
        let z=Self.cell(lat+radius/111000,lon+radius/57000)
        var indices=Set<Int>()
        for x in a.0...z.0 {
            for y in a.1...z.1 {
                if let group=grid[x*100000+y] {indices.formUnion(group)}
            }
        }
        if !labels {return indices.sorted().map{buildings[$0]}}
        var result=[(Double,Int)]()
        for i in indices {
            let b=buildings[i]
            if b.number.isEmpty {continue}
            let d=hypot((b.lat-lat)*111132,(b.lon-lon)*58100)
            if d<=radius {result.append((d,i))}
        }
        return result.sorted{$0.0<$1.0}.map{buildings[$0.1]}
    }
    func match(_ pts:[HousePoint],_ lat:Double,_ lon:Double,_ yaw:Double)->HouseResult {
        var walls=[HouseEdge]()
        // v10.10: 100 m observed points + 50 m translation search + 10 m margin.
        // The map extent must cover the entire HouseFit search, not just GPS radius.
        for b in nearby(lat,lon,radius:160,labels:false) {
            let e=b.edges
            for j in stride(from:0,to:e.count,by:4) {
                walls.append(HouseEdge(a:e[j],b:e[j+1],c:e[j+2],d:e[j+3],id:b.id))
            }
        }
        return pts.withUnsafeBufferPointer { p in
            walls.withUnsafeBufferPointer { w in
                houseSearch(p.baseAddress,Int32(p.count),lat,lon,yaw,w.baseAddress,Int32(w.count))
            }
        }
    }
}
