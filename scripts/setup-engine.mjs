// Optional native accelerator for hypothetical positions and training.
// The Showdown match runner never depends on this engine for a result.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const rev = 'bd86e0728a719207e564e6a3e05baf08c35d5f27';
const checksum = '4ca75d57cf3c7cfb2d767bf0bde76ad382bbbcd3ff50d1d1973d4c82695dba9f';
const helper = readFileSync('engine/restore.rs', 'utf8');
const queue = readFileSync('engine/queue.rs', 'utf8');
const sha256 = data => createHash('sha256').update(data).digest('hex');
// Showdown's clearVolatile drops Illusion on exit. The accelerator also
// calls its reset on entry, where a fresh disguise must be left alone.
const exit = '        mon.clear_volatile_state();\n        // Off the field,';
const reset = exit.replace('\n', '\n        mon.illusion = None;\n');
// Both Zoroark forms always have a gender in a real reveal. An inferred
// identity may have no gender yet. Let its later reveal reuse the same row.
const known = '        m.gender_known = true;';
const provisional = '        m.gender_known = d.gender != Gender::Genderless || ' +
  '!matches!(d.species, species::ZOROARK | species::ZOROARK_HISUI);';
// Add [Gen 9 Champions] OU as a plain Format preset reusing Pikapro's
// built-in Champions dex, Stat Points, Level 50 and Mega Evolution mechanics.
const bssAnchor = '    pub const fn champions_bss() -> Format {\n' +
  '        Format {\n' +
  '            id: "championsbss",\n' +
  '            game_type: GameType::Singles,\n' +
  '            team_preview: TeamPreview::Pick(3),\n' +
  '            ..Format::champions_vgc()\n' +
  '        }\n' +
  '    }';
const championsOuPreset = bssAnchor + '\n\n' +
  '    /// Smogon\'s Gen 9 Champions OverUsed (`[Gen 9 Champions] OU`).\n' +
  '    pub const fn gen9_champions_ou() -> Format {\n' +
  '        Format {\n' +
  '            id: "gen9championsou",\n' +
  '            game_type: GameType::Singles,\n' +
  '            team_preview: TeamPreview::All,\n' +
  '            endless_battle_clause: true,\n' +
  '            regulation: None,\n' +
  '            ..Format::champions_vgc()\n' +
  '        }\n' +
  '    }';
const presetsOld = '        static PRESETS: [Format; 8] = [\n' +
  '            Format::gen9_singles(),\n' +
  '            Format::gen9_doubles(),\n' +
  '            Format::gen9_vgc(),\n' +
  '            Format::gen9_ou(),\n' +
  '            Format::gen9_random_battle(),\n' +
  '            Format::gen9_random_doubles_battle(),\n' +
  '            Format::champions_vgc(),\n' +
  '            Format::champions_bss(),\n' +
  '        ];';
const presetsNew = presetsOld
  .replace('[Format; 8]', '[Format; 9]')
  .replace('Format::champions_bss(),', 'Format::champions_bss(),\n            Format::gen9_champions_ou(),');
const channelOu = '        "gen9ou" => validated(percent(Format::gen9_ou())),';
const channelChampionsOu = channelOu + '\n        "gen9championsou" => percent(Format::gen9_champions_ou()),';
const logOuAnchor = '            "gen9ou" => {';
const logChampionsOu = '            "gen9championsou" => {\n' +
  '                info.tier = "[Gen 9 Champions] OU".into();\n' +
  '                info.rules = [\n' +
  '                    "Endless Battle Clause: Forcing endless battles is banned",\n' +
  '                    "Species Clause: Limit one of each Pokemon",\n' +
  '                    "Item Clause: Limit 1 of each item",\n' +
  '                    "Sleep Moves Clause: Sleep-inducing moves are banned",\n' +
  '                    "OHKO Clause: OHKO moves are banned",\n' +
  '                    "Evasion Clause: Evasion abilities, items, and moves are banned",\n' +
  '                    "Evasion Abilities Clause: Evasion abilities are banned",\n' +
  '                    "Evasion Items Clause: Evasion items are banned",\n' +
  '                    "Evasion Moves Clause: Evasion moves are banned",\n' +
  '                ]\n' +
  '                .map(String::from)\n' +
  '                .to_vec();\n' +
  '            }\n' + logOuAnchor;
const stamp = rev + ':' + sha256(helper + queue + reset + provisional +
  championsOuPreset + presetsNew + channelChampionsOu + logChampionsOu);
if (existsSync('.pikapro/version') && readFileSync('.pikapro/version', 'utf8') === stamp) process.exit(0);
const temp = '.pikapro-' + process.pid;
mkdirSync(temp);
try {
  const url = 'https://codeload.github.com/spedr/pikapro-engine/tar.gz/' + rev;
  const archive = process.argv[2] ? readFileSync(process.argv[2]) :
    execFileSync('curl', ['-fsSL', '--retry', '3', url], { maxBuffer: 40 * 1024 * 1024 });
  if (sha256(archive) !== checksum) throw Error('Unexpected pikapro archive');
  execFileSync('tar', ['-xzf', '-', '-C', temp, '--strip-components=1'], { input: archive });
  appendFileSync(temp + '/crates/pikapro/src/battle.rs', '\n' + helper);
  const resolution = temp + '/crates/pikapro/src/resolve/mod.rs';
  const source = readFileSync(resolution, 'utf8');
  if (source.split(exit).length !== 2) throw Error('Expected exactly one switch-out reset');
  writeFileSync(resolution, source.replace(exit, reset) + '\n' + queue);
  const formatFile = temp + '/crates/pikapro/src/format.rs';
  const formatSrc = readFileSync(formatFile, 'utf8');
  if (formatSrc.split(bssAnchor).length !== 2 || formatSrc.split(presetsOld).length !== 2) {
    throw Error('Expected exactly one champions_bss preset and PRESETS table');
  }
  writeFileSync(formatFile, formatSrc.replace(bssAnchor, championsOuPreset).replace(presetsOld, presetsNew));
  const parser = temp + '/crates/pikapro-protocol/src/channel/mod.rs';
  const channel = readFileSync(parser, 'utf8');
  if (channel.split(known).length !== 2 || channel.split(channelOu).length !== 2) {
    throw Error('Expected exactly one gender update and gen9ou channel mapping');
  }
  writeFileSync(parser, channel.replace(known, provisional).replace(channelOu, channelChampionsOu));
  const logFile = temp + '/crates/pikapro-protocol/src/log.rs';
  const logSrc = readFileSync(logFile, 'utf8');
  if (logSrc.split(logOuAnchor).length !== 2) throw Error('Expected exactly one gen9ou log header');
  writeFileSync(logFile, logSrc.replace(logOuAnchor, logChampionsOu));
  writeFileSync(temp + '/version', stamp);
  if (existsSync('.pikapro') && !existsSync('.pikapro/version')) throw Error('Unrecognized .pikapro directory');
  rmSync('.pikapro', { recursive: true, force: true });
  renameSync(temp, '.pikapro');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
