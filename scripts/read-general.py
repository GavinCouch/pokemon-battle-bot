"""Read team text from the pinned research dataset without extracting files."""
import hashlib
import json
from pathlib import Path
import re
import sys
import tarfile

SHA = "aa2dc6cd8341ef1eb45bd4d4efd8663a3d99efb113d07531ee80095b80ff547d"


def read(path):
    with Path(path).open("rb") as data:
        if hashlib.file_digest(data, "sha256").hexdigest() != SHA:
            raise ValueError("Expected Metamon gl_05_26/gen9ou.tar.gz at bff785c")
        data.seek(0)
        seen = set()
        with tarfile.open(fileobj=data, mode="r|gz") as tar:
            for entry in tar:
                if entry.isdir() or entry.name == "gen9ou/index.csv":
                    continue
                if (not entry.isfile() or entry.size > 16_384 or entry.name in seen
                        or not re.fullmatch(r"gen9ou/team_\d+\.gen9ou_team", entry.name)):
                    raise ValueError("Unexpected team entry")
                seen.add(entry.name)
                print(json.dumps(tar.extractfile(entry).read().decode("utf-8")))


if __name__ == "__main__":
    read(sys.argv[1])
