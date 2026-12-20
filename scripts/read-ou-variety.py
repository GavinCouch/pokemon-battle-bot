"""Read team text from the pinned research dataset without extracting files."""
import hashlib
import json
from pathlib import Path
import re
import sys
import tarfile

SHA = "160111d92244cb729f17c06cd860a8a31bbe7e62928ab1b4bff71d7f2b7d2607"


def read(path):
    with Path(path).open("rb") as data:
        if hashlib.file_digest(data, "sha256").hexdigest() != SHA:
            raise ValueError("Expected Metamon hl_05_26/gen9ou.tar.gz at bff785c")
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
