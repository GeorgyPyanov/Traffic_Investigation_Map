from __future__ import annotations

from collections import deque
from dataclasses import asdict, dataclass
import logging
from pathlib import Path
from threading import Lock
from typing import Any

from flask import Flask, jsonify, request, send_from_directory


ROOT = Path(__file__).resolve().parent
MAX_PACKAGES = 5000

app = Flask(__name__, static_folder=None)
logging.getLogger("werkzeug").setLevel(logging.WARNING)
packages: deque["TrafficPackage"] = deque(maxlen=MAX_PACKAGES)
packages_lock = Lock()


@dataclass
class TrafficPackage:
    ip_address: str
    latitude: float
    longitude: float
    timestamp: int
    suspicious: bool


def parse_package(payload: dict[str, Any]) -> TrafficPackage:
    required = ["ip_address", "latitude", "longitude", "timestamp", "suspicious"]
    missing = [field for field in required if field not in payload]
    if missing:
        raise ValueError(f"Missing fields: {', '.join(missing)}")

    latitude = float(payload["latitude"])
    longitude = float(payload["longitude"])
    if not -90 <= latitude <= 90:
        raise ValueError("latitude must be between -90 and 90")
    if not -180 <= longitude <= 180:
        raise ValueError("longitude must be between -180 and 180")

    return TrafficPackage(
        ip_address=str(payload["ip_address"]),
        latitude=latitude,
        longitude=longitude,
        timestamp=int(float(payload["timestamp"])),
        suspicious=bool(int(float(payload["suspicious"]))),
    )


@app.get("/")
def index():
    return send_from_directory(ROOT, "index.html")


@app.get("/<path:filename>")
def assets(filename: str):
    allowed = {"app.js", "styles.css", "ip_addresses.csv", "world.geojson"}
    if filename not in allowed:
        return jsonify({"error": "Not found"}), 404
    return send_from_directory(ROOT, filename)


@app.get("/vendor/<path:filename>")
def vendor_assets(filename: str):
    allowed = {"three.module.js", "OrbitControls.js"}
    if filename not in allowed:
        return jsonify({"error": "Not found"}), 404
    return send_from_directory(ROOT / "vendor", filename)


@app.route("/api/package", methods=["GET", "POST"])
def receive_package():
    try:
        if request.method == "GET":
            payload = {
                "ip_address": request.args.get("ip_address"),
                "latitude": request.args.get("latitude"),
                "longitude": request.args.get("longitude"),
                "timestamp": request.args.get("timestamp"),
                "suspicious": request.args.get("suspicious", "0"),
            }
        else:
            payload = request.get_json(force=True)
        traffic_package = parse_package(payload)
    except (TypeError, ValueError) as error:
        return jsonify({"error": str(error)}), 400

    with packages_lock:
        packages.append(traffic_package)
        count = len(packages)

    if count % 100 == 0:
        print(f"received {count} packages", flush=True)

    return jsonify({"status": "accepted", "stored": count}), 201


@app.get("/api/packages")
def get_packages():
    try:
        after = int(request.args.get("after", "-1"))
        limit = min(int(request.args.get("limit", "1200")), MAX_PACKAGES)
    except ValueError:
        return jsonify({"error": "after and limit must be integers"}), 400

    with packages_lock:
        snapshot = list(packages)

    start = max(after + 1, max(0, len(snapshot) - limit))
    selected = snapshot[start:]
    return jsonify(
        {
            "offset": start,
            "total": len(snapshot),
            "packages": [asdict(package) for package in selected],
        }
    )


@app.get("/api/stats")
def stats():
    with packages_lock:
        snapshot = list(packages)

    suspicious = sum(1 for package in snapshot if package.suspicious)
    unique_ips = len({package.ip_address for package in snapshot})
    return jsonify(
        {
            "stored": len(snapshot),
            "suspicious": suspicious,
            "unique_ips": unique_ips,
            "capacity": MAX_PACKAGES,
        }
    )


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
