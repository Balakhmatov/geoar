# Novgorod offline buildings

© OpenStreetMap contributors, [ODbL 1.0](https://www.openstreetmap.org/copyright).
The derived database is available as [Novgorod.json](../../Resources/Novgorod.json) under ODbL 1.0.
The regional extract from [OSM France](https://download.openstreetmap.fr/extracts/russia/northwestern_federal_district/novgorod_oblast.osm.pbf) was dated 2026-12-25, MD5 998060820011778a89a71b608d967410.
Save a regional extract as vn.osm.pbf in a temporary working directory. With Python packages osmium and shapely, run areas.py then package.py areas.ndjson /path/to/Resources/Novgorod.json.
Coordinates are degrees north and east. Each group of four edge values encodes one segment. Negative IDs represent relations. The display point lies inside the footprint and has no entrance semantics. An address or fallback label is only attached to the first part. A middle dot in place of a number denotes a short OSM suffix. Test pins stay on device.
