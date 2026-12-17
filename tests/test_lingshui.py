import json
import unittest
from pathlib import Path

from shapely.geometry import Point, Polygon, box


class LingshuiUnderlayTests(unittest.TestCase):
    def test_west_campus_and_stadium_are_on_land(self):
        path = Path(__file__).resolve().parents[1] / "campus-data/lingshui.json"
        rows = json.loads(path.read_text(encoding="utf8"))
        frame = next(Polygon(points) for kind, _, points in rows if kind == "land")
        water = [Polygon(points) for kind, _, points in rows if kind == "water"]
        # Visible extent around the west campus at zoom 16, in [lat, lon] order.
        self.assertTrue(frame.contains(box(18.386, 109.990, 18.402, 110.017)))
        self.assertTrue(any(p.contains(Point(18.400, 110.000)) for p in water))
        landmarks = {name: Polygon(points) for kind, name, points in rows if name and kind != "road"}
        for name in ("体育场", "北京邮电大学玛丽女王海南学院", "电子科技大学格拉斯哥海南学院"):
            area = landmarks[name]
            self.assertTrue(frame.contains(area))
            self.assertFalse(any(p.intersects(area) for p in water))
        self.assertTrue(landmarks["体育场"].contains(Point(18.40139, 110.01342)))
