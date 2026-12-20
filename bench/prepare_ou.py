"""Pin Foul Play's four public OU data files before starting the local benchmark."""
from hashlib import sha256
import json
from pathlib import Path
import sys
from urllib.request import urlopen

FILES = [
    ("https://www.smogon.com/stats/2026-11/chaos/gen9ou-0.json",
     "3c355d9b6e6084b9df85f726b5a5b90044398f19eeec564e33d850a134105698", "smogon_stats_cache/gen9ou-0.json"),
    ("https://play.pokemonshowdown.com/data/sets/gen9ou.json",
     "7926ddd63d4e218c2d617d6f00914ce4cd7fb473970dd7f2c301fa84dc57f7c7", "pkmn_sets_cache/gen9ou/showdown_sets.json"),
    ("https://data.foulplay.cc/gen9ou/pokemon_full_sets.json",
     "2cded9baab788132beb45f1250df838c005013f939f6c5a04e7f74967413b0c7", "pkmn_sets_cache/gen9ou/pokemon_full_sets.json"),
    ("https://data.foulplay.cc/gen9ou/replay_moves.json",
     "5eec6edee0729dceb6df66ff1741a3c572d45fffb3f811e6e768eb5036b5d5d6", "pkmn_sets_cache/gen9ou/replay_moves.json"),
]


def prepare(repo, source=None):
    root = Path(repo) / "fp" / "data"
    if not (root / "sets" / "smogon.py").is_file():
        raise ValueError("Expected a separate Foul Play checkout")
    pending = []
    for url, expected, destination in FILES:
        if source:
            raw = (Path(source) / url.split("/")[-1]).read_bytes()
        else:
            with urlopen(url, timeout=90) as response:
                raw = response.read()
        if sha256(raw).hexdigest() != expected:
            raise ValueError(f"Changed or invalid data from {url}. Review before benchmarking.")
        contents = json.loads(raw)
        if destination.startswith("smogon_stats_cache/"):
            contents = contents["data"]
        out = root / destination
        if out.exists():
            if json.loads(out.read_text()) != contents:
                raise ValueError(f"Refusing to overwrite a different cache at {out}")
        else:
            pending.append((out, contents))
    for out, contents in pending:
        out.parent.mkdir(exist_ok=True, parents=True)
        with out.open("x") as stream:
            json.dump(contents, stream)
    print("Verified all four OU data files")


if __name__ == "__main__":
    prepare(*sys.argv[1:])
