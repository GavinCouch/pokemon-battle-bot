"""A trusted offline competitor exchanges one JSON object per line."""

import contextlib
import json
import random
import re
import sys
import traceback


def serve(factory):
    replies = sys.stdout
    with contextlib.redirect_stdout(sys.stderr):
        player = None
        for line in sys.stdin:
            message = json.loads(line)
            try:
                if message["op"] == "start":
                    random.seed(message["seed"])
                    player = factory(message)
                    result = {"ready": True}
                elif message["op"] == "decide":
                    result = player.decide(message)
                    if result["action"] not in message["legal"]:
                        raise ValueError(f"Rejected {result} from {message['legal']}")
                else:
                    raise ValueError("Unknown request")
            except Exception:
                result = {"error": traceback.format_exc()}
            print(json.dumps({"id": message["id"], **result}), file=replies, flush=True)


def key(value):
    return re.sub(r"[^a-z0-9]", "", value.lower())


def choice(command, request):
    """Translate a Showdown order to a slot without changing its intent."""
    command = command.removeprefix("/choose ").removeprefix("/")
    kind, _, content = command.partition(" ")
    if kind == "switch":
        for i, mon in enumerate(request["side"]["pokemon"], 1):
            if key(mon["ident"].split(": ", 1)[1]) == key(content):
                return f"switch {i}"
        # Some clients send the full forme while Showdown displays its base name.
        matches = [i for i, mon in enumerate(request["side"]["pokemon"], 1)
                   if key(mon["details"].split(",", 1)[0]) == key(content)]
        if len(matches) == 1:
            return f"switch {matches[0]}"
    if kind == "move":
        name, space, suffix = content.partition(" ")
        for i, move in enumerate(request["active"][0]["moves"], 1):
            if key(move["id"]) == key(name):
                return f"move {i}{space}{suffix}"
    if kind == "team" and content.isdigit():
        return "team " + content
    return command

def project(command, request, legal):
    """Keep the chosen move if a copied forme cannot use the proposed Tera."""
    action = choice(command, request)
    if action in legal:
        return {"action": action}
    plain = action.removesuffix(" terastallize")
    if plain in legal:
        return {"action": plain, "fallback": True,
                "reason": "Kept the move without unavailable Terastallization"}
    raise ValueError((command, legal, request))
