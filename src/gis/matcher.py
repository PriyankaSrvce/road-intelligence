"""UrbanRoadAI – GIS utilities: GPX/TXT GPS parsing and GPS-to-segment matching.

Provides:
  parse_gpx()       – extract timestamped GPS points from a .gpx file
  parse_txt_gps()   – extract GPS points from .txt logs (CSV/TSV, NMEA, key-value/JSON)
  parse_gps_file()  – auto-dispatch .gpx or .txt GPS tracks
  match_to_segment() – assign a GPS point to the nearest road segment
  haversine()       – distance between two lat/lon points

Coordinate system: EPSG:4326 (WGS 84).
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import math
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path


# ---------------------------------------------------------------------------
# Data structures
# ---------------------------------------------------------------------------

@dataclass
class GpsPoint:
    lat: float
    lon: float
    timestamp: datetime | None = None
    elevation: float | None = None


@dataclass
class MatchResult:
    segment_id: str
    distance_m: float
    confidence: str       # 'high', 'medium', 'low', 'unmatched'


# ---------------------------------------------------------------------------
# GPX parsing
# ---------------------------------------------------------------------------

_GPX_NS = {"gpx": "http://www.topografix.com/GPX/1/1"}


def parse_gpx(gpx_path: str | Path) -> list[GpsPoint]:
    """Parse a GPX file and return a list of GpsPoint objects.

    Supports GPX 1.1 <trkpt> elements.  Falls back to namespace-less
    parsing if the default namespace doesn't match.
    """
    tree = ET.parse(str(gpx_path))
    root = tree.getroot()

    # Try with namespace first, then without.
    points: list[GpsPoint] = []
    trkpts = root.findall(".//gpx:trkpt", _GPX_NS)
    if not trkpts:
        trkpts = root.findall(".//{http://www.topografix.com/GPX/1/1}trkpt")
    if not trkpts:
        # Namespace-less fallback.
        trkpts = root.findall(".//trkpt")

    for pt in trkpts:
        lat = float(pt.attrib["lat"])
        lon = float(pt.attrib["lon"])

        ts = None
        time_el = (pt.find("gpx:time", _GPX_NS)
                   or pt.find("{http://www.topografix.com/GPX/1/1}time")
                   or pt.find("time"))
        if time_el is not None and time_el.text:
            try:
                ts = datetime.fromisoformat(time_el.text.replace("Z", "+00:00"))
            except ValueError:
                pass

        ele = None
        ele_el = (pt.find("gpx:ele", _GPX_NS)
                  or pt.find("{http://www.topografix.com/GPX/1/1}ele")
                  or pt.find("ele"))
        if ele_el is not None and ele_el.text:
            try:
                ele = float(ele_el.text)
            except ValueError:
                pass

        points.append(GpsPoint(lat=lat, lon=lon, timestamp=ts, elevation=ele))

    return points


def _parse_timestamp_token(raw: str | None, fallback_date: dt.date | None = None) -> datetime | None:
    """Parse ISO-8601, 'YYYY-MM-DD HH:MM:SS', Unix epoch s/ms, or HH:MM:SS tokens."""
    if raw is None:
        return None
    val = str(raw).strip()
    if not val:
        return None
    # Unix epoch seconds or milliseconds
    if re.fullmatch(r"\d{10}(?:\.\d+)?", val):
        return datetime.fromtimestamp(float(val), tz=dt.timezone.utc)
    if re.fullmatch(r"\d{13}", val):
        return datetime.fromtimestamp(float(val) / 1000.0, tz=dt.timezone.utc)
    norm = val.replace("Z", "+00:00").replace("/", "-")
    for candidate in (norm, norm.replace(" ", "T", 1)):
        try:
            parsed = datetime.fromisoformat(candidate)
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=dt.timezone.utc)
            return parsed
        except ValueError:
            pass
    for fmt in ("%Y-%m-%d %H:%M:%S.%f", "%Y-%m-%d %H:%M:%S", "%d-%m-%Y %H:%M:%S"):
        try:
            return datetime.strptime(val, fmt).replace(tzinfo=dt.timezone.utc)
        except ValueError:
            pass
    m_time = re.fullmatch(r"(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?", val)
    if m_time and fallback_date is not None:
        hh, mm, ss = int(m_time.group(1)), int(m_time.group(2)), int(m_time.group(3))
        us = int((m_time.group(4) or "0")[:6].ljust(6, "0"))
        return datetime(fallback_date.year, fallback_date.month, fallback_date.day, hh, mm, ss, us, tzinfo=dt.timezone.utc)
    return None


def _nmea_coord_to_deg(coord: str, hemi: str) -> float | None:
    """Convert NMEA ddmm.mmmm or dddmm.mmmm + N/S/E/W hemisphere to signed degrees."""
    if not coord or not hemi:
        return None
    try:
        raw = float(coord)
    except ValueError:
        return None
    deg = int(raw // 100)
    minutes = raw - deg * 100
    dec = deg + minutes / 60.0
    if hemi.upper() in ("S", "W"):
        dec = -dec
    return round(dec, 7)


def _valid_lat_lon(lat: float | None, lon: float | None) -> bool:
    return (
        lat is not None
        and lon is not None
        and not math.isnan(lat)
        and not math.isnan(lon)
        and -90.0 <= lat <= 90.0
        and -180.0 <= lon <= 180.0
        and not (lat == 0.0 and lon == 0.0)
    )


def parse_txt_gps(txt_path: str | Path) -> list[GpsPoint]:
    """Parse GPS trackpoints from .txt logs without fabricating coordinates.

    Supports:
      - NMEA 0183 sentences ($GPRMC, $GNRMC, $GPGGA, $GNGGA)
      - JSON-lines objects with lat/lon keys
      - Delimited logs (CSV/TSV/semicolon/space) with headers or numeric columns
      - Key=value lines (e.g. 'time=... lat=... lon=...')
    """
    path = Path(txt_path)
    lines = [
        ln.strip()
        for ln in path.read_text(encoding="utf-8-sig", errors="replace").splitlines()
        if ln.strip() and not ln.strip().startswith("#")
    ]
    if not lines:
        return []

    points: list[GpsPoint] = []
    # 1. NMEA sentences
    if any(ln.startswith(("$GPRMC", "$GNRMC", "$GPGGA", "$GNGGA")) for ln in lines[:10]):
        last_date: dt.date | None = None
        for ln in lines:
            core = ln.split("*")[0]
            parts = core.split(",")
            tag = parts[0].upper()
            if tag in ("$GPRMC", "$GNRMC") and len(parts) >= 10:
                if parts[2].upper() != "A":
                    continue
                lat = _nmea_coord_to_deg(parts[3], parts[4])
                lon = _nmea_coord_to_deg(parts[5], parts[6])
                if len(parts[9]) == 6 and parts[9].isdigit():
                    last_date = dt.date(2000 + int(parts[9][4:6]), int(parts[9][2:4]), int(parts[9][0:2]))
                ts = None
                if len(parts[1]) >= 6 and last_date is not None:
                    hh, mm, ss = int(parts[1][0:2]), int(parts[1][2:4]), int(parts[1][4:6])
                    ts = datetime(last_date.year, last_date.month, last_date.day, hh, mm, ss, tzinfo=dt.timezone.utc)
                if _valid_lat_lon(lat, lon):
                    points.append(GpsPoint(lat=lat, lon=lon, timestamp=ts))
            elif tag in ("$GPGGA", "$GNGGA") and len(parts) >= 10:
                if parts[6] in ("0", ""):
                    continue
                lat = _nmea_coord_to_deg(parts[2], parts[3])
                lon = _nmea_coord_to_deg(parts[4], parts[5])
                ele = float(parts[9]) if parts[9] else None
                ts = None
                if len(parts[1]) >= 6 and last_date is not None:
                    hh, mm, ss = int(parts[1][0:2]), int(parts[1][2:4]), int(parts[1][4:6])
                    ts = datetime(last_date.year, last_date.month, last_date.day, hh, mm, ss, tzinfo=dt.timezone.utc)
                if _valid_lat_lon(lat, lon):
                    points.append(GpsPoint(lat=lat, lon=lon, timestamp=ts, elevation=ele))
        return points

    # 2. Try CSV/TSV with DictReader when first line has recognizable headers
    first_lower = lines[0].lower()
    if any(k in first_lower for k in ("lat", "latitude")) and any(
        k in first_lower for k in ("lon", "lng", "longitude")
    ) and not lines[0].lstrip().startswith("{") and "=" not in lines[0]:
        delim = "\t" if "\t" in lines[0] else (";" if ";" in lines[0] else ",")
        if delim not in lines[0]:
            # Whitespace-delimited header
            rows = [re.split(r"\s+", ln) for ln in lines]
            headers = [h.strip().lower() for h in rows[0]]
            dict_rows = [dict(zip(headers, r)) for r in rows[1:]]
        else:
            reader = csv.DictReader(lines, delimiter=delim)
            dict_rows = [{k.strip().lower(): (v.strip() if v else "") for k, v in r.items() if k} for r in reader]

        for r in dict_rows:
            lat_s = r.get("lat") or r.get("latitude")
            lon_s = r.get("lon") or r.get("lng") or r.get("longitude")
            ts_s = (
                r.get("date time")
                or r.get("timestamp")
                or r.get("time")
                or r.get("utc_time")
                or r.get("datetime")
                or r.get("date_time")
            )
            ele_s = (
                r.get("ele")
                or r.get("elevation")
                or r.get("alt")
                or r.get("altitude")
                or r.get("altitude(m)")
            )
            try:
                lat = float(lat_s) if lat_s else None
                lon = float(lon_s) if lon_s else None
                ele = float(ele_s) if ele_s else None
            except ValueError:
                continue
            if _valid_lat_lon(lat, lon):
                points.append(GpsPoint(lat=round(lat, 7), lon=round(lon, 7), timestamp=_parse_timestamp_token(ts_s), elevation=ele))
        return points

    # 3. Line-by-line JSON, key=value, or headerless numeric columns
    for ln in lines:
        if ln.startswith("{"):
            try:
                obj = json.loads(ln)
                lat = obj.get("lat") or obj.get("latitude")
                lon = obj.get("lon") or obj.get("lng") or obj.get("longitude")
                lat_f = float(lat) if lat is not None else None
                lon_f = float(lon) if lon is not None else None
                ts = _parse_timestamp_token(obj.get("timestamp") or obj.get("time") or obj.get("utc_time"))
                if _valid_lat_lon(lat_f, lon_f):
                    points.append(GpsPoint(lat=round(lat_f, 7), lon=round(lon_f, 7), timestamp=ts))
                continue
            except (ValueError, json.JSONDecodeError):
                pass

        kv = {
            k.lower(): v
            for k, v in re.findall(r"(lat|latitude|lon|lng|longitude|time|timestamp|utc_time)\s*[=:]\s*([^\s,;]+)", ln, flags=re.IGNORECASE)
        }
        if kv:
            try:
                lat = float(kv.get("lat") or kv.get("latitude") or "nan")
                lon = float(kv.get("lon") or kv.get("lng") or kv.get("longitude") or "nan")
            except ValueError:
                lat, lon = None, None
            if _valid_lat_lon(lat, lon):
                ts = _parse_timestamp_token(kv.get("timestamp") or kv.get("time") or kv.get("utc_time"))
                points.append(GpsPoint(lat=round(lat, 7), lon=round(lon, 7), timestamp=ts))
            continue

        # Headerless CSV / TSV / space columns: [timestamp?, lat, lon, ...]
        cols = [c.strip() for c in re.split(r"[\t,;]+|\s+", ln) if c.strip()]
        if len(cols) >= 2:
            ts = _parse_timestamp_token(cols[0])
            start_idx = 1 if (ts is not None and len(cols) >= 3) else 0
            try:
                lat = float(cols[start_idx])
                lon = float(cols[start_idx + 1])
            except (ValueError, IndexError):
                # Also try combined "YYYY-MM-DD HH:MM:SS, lat, lon" when space split
                ts = _parse_timestamp_token(f"{cols[0]} {cols[1]}") if len(cols) >= 4 else None
                try:
                    lat = float(cols[2]) if ts is not None else float("nan")
                    lon = float(cols[3]) if ts is not None else float("nan")
                except (ValueError, IndexError):
                    continue
            if _valid_lat_lon(lat, lon):
                points.append(GpsPoint(lat=round(lat, 7), lon=round(lon, 7), timestamp=ts))

    return points


def parse_gps_file(gps_path: str | Path) -> list[GpsPoint]:
    """Parse either a .gpx track or a .txt GPS log file."""
    p = Path(gps_path)
    ext = p.suffix.lower()
    if ext == ".gpx":
        return parse_gpx(p)
    if ext == ".txt":
        return parse_txt_gps(p)
    raise ValueError(f"Unsupported GPS file extension '{ext}'. Use .gpx or .txt.")


# ---------------------------------------------------------------------------
# Haversine distance
# ---------------------------------------------------------------------------

_R_EARTH_M = 6_371_000  # mean Earth radius in metres


def haversine(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Return the distance in metres between two points (WGS 84)."""
    φ1, φ2 = math.radians(lat1), math.radians(lat2)
    Δφ = math.radians(lat2 - lat1)
    Δλ = math.radians(lon2 - lon1)
    a = math.sin(Δφ / 2) ** 2 + math.cos(φ1) * math.cos(φ2) * math.sin(Δλ / 2) ** 2
    return _R_EARTH_M * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


# ---------------------------------------------------------------------------
# Segment matching
# ---------------------------------------------------------------------------

def _parse_linestring_wkt(wkt: str) -> list[tuple[float, float]]:
    """Extract [(lon, lat), ...] from a WKT LINESTRING."""
    wkt = wkt.strip()
    if wkt.upper().startswith("LINESTRING"):
        wkt = wkt[wkt.index("(") + 1 : wkt.rindex(")")]
    coords = []
    for pair in wkt.split(","):
        parts = pair.strip().split()
        coords.append((float(parts[0]), float(parts[1])))   # lon, lat
    return coords


def _point_to_line_distance(lat: float, lon: float,
                            line: list[tuple[float, float]]) -> float:
    """Minimum haversine distance from a point to a polyline (metres)."""
    best = float("inf")
    for llon, llat in line:
        d = haversine(lat, lon, llat, llon)
        if d < best:
            best = d
    return best


def match_to_segment(
    lat: float,
    lon: float,
    segments: list[dict],
    max_distance_m: float = 50.0,
) -> MatchResult:
    """Find the nearest road segment for a GPS point.

    Parameters
    ----------
    lat, lon : float
        WGS 84 coordinates of the GPS point.
    segments : list[dict]
        Each dict must have 'segment_id' and either 'geom_wkt' (SQLite mode)
        or 'geom' (PostGIS GeoJSON mode).
    max_distance_m : float
        Maximum acceptable distance for a match.

    Returns
    -------
    MatchResult with the nearest segment_id, distance, and confidence.
    """
    best_id = None
    best_dist = float("inf")

    for seg in segments:
        wkt = seg.get("geom_wkt") or seg.get("geom", "")
        if not wkt or not isinstance(wkt, str):
            continue
        try:
            line = _parse_linestring_wkt(wkt)
        except (ValueError, IndexError):
            continue
        d = _point_to_line_distance(lat, lon, line)
        if d < best_dist:
            best_dist = d
            best_id = seg["segment_id"]

    if best_id is None or best_dist > max_distance_m:
        return MatchResult(
            segment_id="UNMATCHED",
            distance_m=best_dist if best_id else -1,
            confidence="unmatched",
        )

    if best_dist <= 15:
        conf = "high"
    elif best_dist <= 30:
        conf = "medium"
    else:
        conf = "low"

    return MatchResult(segment_id=best_id, distance_m=round(best_dist, 1), confidence=conf)

