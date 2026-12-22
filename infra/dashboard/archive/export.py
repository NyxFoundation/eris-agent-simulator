"""Stream only anonymous audience responses from the running dashboard to stdout."""
import gzip
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import zlib

BASE = "http://127.0.0.1:5174/runs/"


def fetch(path, optional=False):
    try:
        with urllib.request.urlopen(BASE + path, timeout=180) as response:
            if response.status != 200 or response.url != BASE + path:
                raise ValueError(path)
            if response.headers.get_content_type() not in ("application/json", "text/plain"):
                raise ValueError("Unexpected response for " + path)
            compressor = zlib.compressobj(5, zlib.DEFLATED, 31)
            chunks = []
            while data := response.read(256 * 1024):
                chunks.append(compressor.compress(data))
            chunks.append(compressor.flush())
            return b"".join(chunks)
    except urllib.error.HTTPError as error:
        if optional and error.code == 404:
            return None
        raise


def send(path, data):
    if data is not None:
        sys.stdout.buffer.write(f"{len(data)} {path}\n".encode() + data)
        sys.stdout.buffer.flush()


def snapshot():
    mode = fetch("mode.json")
    if json.loads(gzip.decompress(mode)) != {"audience": True, "standings": True}:
        raise ValueError("Expected the public standings view")
    index = fetch("index.json")
    entries = json.loads(gzip.decompress(index))
    if not entries or any(item.get("live") for item in entries):
        raise ValueError("Expected finished runs")
    send("mode.json", mode)
    send("index.json", index)
    send("manifest.json", fetch("manifest.json", optional=True))
    for entry in entries:
        run = entry["id"]
        if not all(re.fullmatch(r"[a-zA-Z0-9_-]+", part) for part in run.split("/")):
            raise ValueError("Unexpected run identifier")
        base = urllib.parse.quote(run, safe="") + "/"
        if entry.get("kind") == "matrix":
            files = ["matrix.json", "standings.json"]
        else:
            files = ["summary.json", "manifest.json", "intervals.jsonl", "epochs.jsonl",
                     "market.json", "market.jsonl", "tail/events.jsonl?offset=0&limit=131072",
                     "events.jsonl", "blocks.csv"]
        for name in files:
            required = name in ("matrix.json", "summary.json", "events.jsonl", "blocks.csv") or name.startswith("tail/")
            send(base + name, fetch(base + name, optional=not required))
    if mode != fetch("mode.json") or index != fetch("index.json"):
        raise ValueError("Source changed during export")
    print("0 COMPLETE", flush=True)


if __name__ == "__main__":
    snapshot()
