"""Receive export.py output in a new, private directory outside the repository."""
import hashlib
import json
from pathlib import Path
import sys

root = Path(sys.argv[1])
root.mkdir(mode=0o700, exist_ok=False)
files = {}
while True:
    header = sys.stdin.buffer.readline()
    if not header:
        raise EOFError("Source stopped before completing the export")
    size, path = header.decode().strip().split(" ", 1)
    if size == "0" and path == "COMPLETE":
        break
    data = sys.stdin.buffer.read(int(size))
    if len(data) != int(size) or path in files:
        raise ValueError(path)
    key = hashlib.sha256(data).hexdigest()
    (root / key).write_bytes(data)
    files[path] = key
    if len(files) % 25 == 0:
        print(len(files), path, flush=True, file=sys.stderr)
(root / "manifest.json").write_text(json.dumps(files, sort_keys=True))
