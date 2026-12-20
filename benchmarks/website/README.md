# Website coverage

These are local integration checks of Battle Studio on December 20, 2026. They measure whether a player can process the requests and finish the game. Only [separate paired matches](../stage-6/) measure strength. No account or connection to Showdown was involved.

**All 349 formats listed by the installed simulator completed local matches.** This covers 52 built-in team generators and 297 formats with player-supplied teams. The [regression check](../../test/format-coverage.test.ts) compares both reports with the installed list so an added or removed format requires attention.

## Player requests

The [local harness](../../scripts/check-layouts.mjs) sends each player's own current request and visible events to a separate companion session. The tactical configuration plays all seats so we can exercise the rules without needing weights or a native build. Showdown resolves every order. The first complete sweep after correcting for extra move slots and Random Roulette covered **63 formats and 630 matches**.

| Team source | Formats | Games | Turns | Orders | Team previews | Replacements | Returned for correction |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [All built-in team generators](generated.json) | 52 | 520 | 13,223 | 31,741 | 320 | 4,111 | 14 |
| [Validator-approved teams](supplied.json) | 11 | 110 | 1,668 | 4,961 | 240 | 1,101 | 0 |

All 14 corrections were switches that the request initially allowed. The simulator then revealed a trapping effect, sent a new request and accepted a different choice. We include both attempts in the order count. No invalid choice ended a game. In earlier runs we found that ChatBats, Touhoumons and Halloween games can expose extra moves during battle. The adapter now considers the full current list. Random Roulette requires the generation in the battle log and can produce different battles on repetition.

### All supplied-team formats

The [full run](constructed.json) completed **1,485 games** across 225 singles, 67 doubles, four triples and one free-for-all format. The companion controlled every seat through its website decision path. Five seeds per format gave 52,518 orders over 20,217 turns, including 2,490 preview choices and 9,473 replacements. One switch in Gen 3 ADV 200 prompted a new request. The bot changed its order and finished the game. A [separate test](../../test/format-coverage.test.ts) reproduces that correction on seed 4808202.

The [team generator](../../test/format-teams.ts) selects attack-heavy sets that fit the format’s restrictions, validates the team with Showdown, packs it, unpacks it and repeats validation. It includes National Cup level limits, a Cross Evolution nickname and a shared type, letter or color for rules that require one. Each game tests individual battle requests. It excludes tournament management and switching games in a best-of-three series. Items, status moves and unusual rules need further testing with other teams.

```sh
node scripts/check-layouts.mjs --supplied --seed 4808201 --repeats 5
```

### Remembering corrections

The companion now keeps a confirmed trap while the field stays the same. It clears that information when combatants, abilities, types or other trapping conditions change. A [repeat of all 520 games](trap-memory.json) completed 31,885 orders with 10 returned for correction. In the two Hackmons Cup fixtures with the same trapped player across several turns, this reduced six rejections to two. The first rejection in each was necessary to discover the restriction from the player view. Random Roulette makes the overall turn totals variable.

After `npm ci && npm run build` in the repository root, run these commands offline.

```sh
node scripts/check-layouts.mjs --seed 419521 --repeats 10
node scripts/check-layouts.mjs --seed 4281 --repeats 10 \
  gen9ou gen9ubers gen9doublesou gen9vgc2024regg gen9freeforall gen9triples \
  gen6battlespottriples gen9customgame gen9doublescustomgame gen6triplescustomgame gen5triplescustomgame
```

## Browser checks

In [14 additional games](clients.json), the current client in Chrome and classic client in Edge accepted all **254 orders**, including 106 with explicit targets. These tested official client code with an in-memory battle connection and a packaged Mac helper. They include a P3 Multi seat, a P4 Free-For-All seat, triples, VGC previews, doubles and 12-member custom teams with nine moves each. The multi and free-for-all checks each used one of the clients. See the [offline client setup and 13 preset checks](../../docs/website.md#verify-without-contacting-the-website). Use `--format gen9multirandombattle --seat p3` or `--format gen9freeforallrandombattle --seat p4` for four-seat examples.

### Other generated teams

We ran the same 40 additional formats using each client. This covers all 52 built-in generators when combined with the 12 generated practice presets. The other preset is OU. Both rows use the official client code loaded locally, with a disposable browser profile and a separate local referee.

| Client | Player seat | Games | Turns | Orders | Replacements | Tera | Explicit targets | Corrections |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Current, Chrome for Testing 161](current.json) | P1 | 40 | 804 | 966 | 160 | 17 | 56 | 0 |
| [Classic, Edge 159](classic.json) | P2 | 40 | 768 | 886 | 123 | 16 | 48 | 0 |

The [browser harness](../../scripts/check-showdown.mjs) now records the selected player's corrected orders separately from corrections to other players. The test requires a changed decision after a rejected order. No games in the table needed one. For a reproducible trap example, see the [separate correction test](../../test/website.test.ts).

### Supplied teams through both clients

The packaged Mac helper and extension completed **594 local games** through [the official client at 68f2552](https://github.com/smogon/pokemon-showdown-client/tree/68f2552964a316ce16430ac6c39ab2f594211016). One game per supplied-team format ran in each client. The selected seats submitted **10,415 orders**, including 735 with explicit targets. The [report test](../../test/format-coverage.test.ts) checks both lists against the installed simulator, including all 297 unique format IDs and each row's browser, seat and order counts.

| Client | Player seat | Games | Turns | Orders | Replacements | Tera | Explicit targets | Corrections |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Current, Chrome for Testing 161](supplied-current.json) | P1 | 297 | 4,024 | 5,385 | 1,113 | 41 | 365 | 0 |
| [Classic, Edge 159](supplied-classic.json) | P2 | 297 | 4,012 | 5,030 | 775 | 53 | 370 | 0 |

The original test decoded only one lead in Doubles Custom Game and Champions Doubles Custom Game. Both clients had submitted the complete preview order. We [fixed the local referee](../../scripts/check-showdown.mjs) to retain every lead in an extended preview, [tested that rule](../../test/client-order.test.ts) and reran those two formats in both browsers. The table includes one successful run per format and client. The extension and playing algorithms stayed the same.

To reproduce a case, follow the [offline setup](../../docs/website.md#verify-without-contacting-the-website) and use the format ID from either report. The two runs use the same fixture seed and opposite seats. Browser scheduling and time-limited decisions can vary.

```sh
node scripts/check-browser.mjs --app "$APP" --browser "$CHROME" --client "$CLIENT" \
  --showdown new --seat p1 --format gen9doublescustomgame --supplied --seed 4808201
node scripts/check-browser.mjs --app "$APP" --browser "$EDGE" --client "$CLIENT" \
  --showdown old --seat p2 --format gen9doublescustomgame --supplied --seed 4808201
```

The website uses changing client code and server rules. Passing these checks cannot establish compatibility with every combination of room, mechanic and browser.
