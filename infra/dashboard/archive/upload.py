"""Publish a complete audience export to R2. No source files or credentials go into Git."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

here = Path(__file__).resolve().parent
config = json.loads((here / "wrangler.jsonc").read_text())
bucket = config["r2_buckets"][0]["bucket_name"]


def publish(root):
    if not os.getenv("CLOUDFLARE_ACCOUNT_ID"):
        raise ValueError("Set CLOUDFLARE_ACCOUNT_ID to the destination account")
    manifest = root / "manifest.json"
    paths = json.loads(manifest.read_text())
    if not {"mode.json", "index.json"} <= paths.keys():
        raise ValueError("Incomplete export")
    keys = set(paths.values())
    snapshot = hashlib.sha256(manifest.read_bytes()).hexdigest()
    for key in keys:
        if not re.fullmatch("[0-9a-f]{64}", key):
            raise ValueError("Invalid object identifier")
        if hashlib.sha256((root / key).read_bytes()).hexdigest() != key:
            raise ValueError(f"Corrupt export object {key}")
    for key in [*sorted(keys), snapshot]:
        path = manifest if key == snapshot else root / key
        subprocess.run(
            [str(here / "node_modules/.bin/cf"), "r2", "objects", "put",
             "v1/" + key, "--bucket-name", bucket, "--file", str(path)],
            check=True, stdout=subprocess.DEVNULL,
        )
    print(f"Verified local files and uploaded {len(keys)} objects. SNAPSHOT={snapshot}")


if __name__ == "__main__":
    publish(Path(sys.argv[1]).resolve())
