"""Build the Li'an underlay from an OSM map.json extract (requires Shapely 2)."""
import json
import sys
from pathlib import Path

from shapely import get_parts
from shapely.geometry import box, LineString, Point, Polygon
from shapely.ops import polygonize, unary_union

BOUNDS = (109.986, 18.382, 110.028, 18.413)
OUTPUT = Path(__file__).resolve().parents[1] / "campus-data/lingshui.json"


def build(elements):
    frame = box(*BOUNDS)
    nodes = {e["id"]: (e["lon"], e["lat"]) for e in elements if e["type"] == "node"}
    layers = {key: [] for key in ("land", "wood", "water", "campus", "area", "green", "road", "building")}
    edges = [frame.boundary]

    def append(kind, shape, name=""):
        for part in get_parts(shape.intersection(frame)):
            if part.is_empty or part.geom_type not in ("LineString", "Polygon"):
                continue
            line = part.exterior if part.geom_type == "Polygon" else part
            points = [[round(y, 6), round(x, 6)] for x, y in line.coords]
            layers[kind].append([kind, name, points])

    append("land", frame)
    for way in elements:
        if way["type"] != "way":
            continue
        tags = way.get("tags", {})
        points = [nodes[i] for i in way["nodes"]]
        if tags.get("natural") == "coastline":
            edges.append(LineString(points).intersection(frame))
        elif "highway" in tags:
            append("road", LineString(points), tags.get("name", ""))
        elif points[0] == points[-1]:
            if "building" in tags:
                kind = "building"
            elif way["id"] == 1125998151:
                kind = "campus"
            elif "leisure" in tags:
                kind = "green"
            elif tags.get("natural") in ("wood", "water"):
                kind = tags["natural"]
            elif "landuse" in tags or "amenity" in tags:
                kind = "area"
            else:
                continue
            append(kind, Polygon(points).buffer(0), "" if kind == "campus" else tags.get("name", ""))

    # Within this coastal window, the connected land around the stadium is
    # bounded by three stretches of coast. Clip the bays at the frame edges.
    stadium = Point(110.01342, 18.40139)
    regions = list(polygonize(unary_union(edges)))
    if len(regions) != 4 or not any(p.contains(stadium) for p in regions):
        raise ValueError("Review coastline topology before replacing the campus map")
    for part in regions:
        if not part.contains(stadium):
            append("water", part)
    return [row for layer in layers.values() for row in layer]


if __name__ == "__main__":
    rows = build(json.loads(Path(sys.argv[1]).read_text(encoding="utf8"))["elements"])
    lines = [json.dumps(row, ensure_ascii=False, separators=(",", ":")) for row in rows]
    OUTPUT.write_text("[\n" + ",\n".join(lines) + "\n]\n", encoding="utf8")
