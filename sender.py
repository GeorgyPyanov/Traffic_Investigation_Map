from __future__ import annotations

import argparse
import csv
import time
from pathlib import Path

import requests


def to_payload(row: dict[str, str]) -> dict[str, object]:
    return {
        "ip_address": row["ip address"],
        "latitude": float(row["Latitude"]),
        "longitude": float(row["Longitude"]),
        "timestamp": int(float(row["Timestamp"])),
        "suspicious": int(float(row["suspicious"])),
    }


def send_csv(
    csv_path: Path,
    server_url: str,
    speed: float,
    max_wait: float,
    limit: int | None,
) -> None:
    endpoint = server_url.rstrip("/") + "/api/package"
    sent = 0
    previous_timestamp: int | None = None

    with csv_path.open(newline="", encoding="utf-8") as file:
        for row in csv.DictReader(file):
            if limit is not None and sent >= limit:
                break

            payload = to_payload(row)
            timestamp = int(payload["timestamp"])
            if previous_timestamp is not None:
                wait = max(0, timestamp - previous_timestamp) / speed
                time.sleep(min(wait, max_wait))
            previous_timestamp = timestamp

            for attempt in range(1, 11):
                try:
                    response = requests.post(endpoint, json=payload, timeout=10)
                    response.raise_for_status()
                    break
                except requests.RequestException:
                    if attempt == 10:
                        raise
                    time.sleep(1)

            sent += 1

            if sent % 100 == 0:
                print(f"sent {sent} packages", flush=True)

    print(f"finished: sent {sent} packages to {endpoint}", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--csv", default="ip_addresses.csv", type=Path)
    parser.add_argument("--server", default="http://127.0.0.1:5000")
    parser.add_argument(
        "--speed",
        default=60.0,
        type=float
    )
    parser.add_argument(
        "--max-wait",
        default=1.0,
        type=float,
    )
    parser.add_argument("--limit", default=None, type=int)
    args = parser.parse_args()

    send_csv(args.csv, args.server, args.speed, args.max_wait, args.limit)


if __name__ == "__main__":
    main()
