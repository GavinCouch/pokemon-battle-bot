import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { FORMAT, REVISION } from '../data';
import { formats, root, verifyEngine, limits, presets, defaultStrength, engineMode, type Bundle, type Factory } from './engine';
import { Room, token } from './room';
import { receipt } from '../freshness';

const verified = join(root, '.showdown/verified.json');
const dataStatus = receipt(existsSync(verified) ? readFileSync(verified, 'utf8') : '');

const pages: Record<string, string> = {
  '/': 'text/html', '/studio.css': 'text/css', '/studio.js': 'text/javascript',
};
const safe = (error: unknown) => String((error as Error)?.message ?? error).slice(0, 320);
const send = (ws: WebSocket, payload: object) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
};

class Tab {
  readonly id = token();
  readonly rooms = new Map<string, Room>();
  private active?: Room;
  private socket?: WebSocket;
  private binding = '';

  constructor(private readonly factory: Factory, private readonly title: string,
    private readonly bundle?: Bundle) {}

  get connected() { return !!this.socket; }

  attach(ws: WebSocket, lost: () => void) {
    assert(!this.socket, 'This tab is already connected');
    this.socket = ws;
    this.binding = token();
    ws.once('close', () => {
      if (this.socket !== ws) return;
      this.socket = undefined;
      this.binding = '';
      this.active?.setVisible(false);
      lost();
    });
    const tuning = presets.map(level => ({ level, ...limits(level) }));
    send(ws, { op: 'ready', tab: this.id, binding: this.binding,
      formats: formats.map(f => ({ ...f, engine: engineMode(this.bundle, f.format) })), tuning, defaultStrength,
      engine: this.title, revision: REVISION, dataStatus });
    if (!this.active) this.create(FORMAT, 'p1', defaultStrength);
    else this.select(this.active);
  }

  private publish = () => {
    if (!this.socket || !this.active) return;
    const rooms = [...this.rooms.values()].map(r => ({ room: r.id, format: r.format, seat: r.seat }));
    send(this.socket, { op: 'state', ...this.active.snapshot(), rooms });
  };

  private create(format: string, seat: any, strength: any, selectedTeam?: unknown) {
    assert(this.rooms.size < 6, 'Close a battle before starting another');
    const room = new Room(format, seat, strength, this.factory, this.publish, undefined, selectedTeam);
    this.rooms.set(room.id, room);
    this.select(room);
  }

  private select(room: Room) {
    assert(room, 'No such room');
    this.active?.setVisible(false);
    this.active = room;
    room.setVisible(true);
    this.publish();
  }

  async page(message: any) {
    assert(this.active && this.socket, 'No active room');
    switch (message.op) {
    case 'new':
      return this.create(message.format, message.seat, message.strength, message.selectedTeam);
    case 'select':
      return this.select(this.rooms.get(message.room)!);
    case 'close': {
      const room = this.rooms.get(message.room);
      assert(room, 'Unknown room');
      this.rooms.delete(room.id);
      room.close();
      if (this.active !== room) return this.publish();
      if (!this.rooms.size) return this.create(FORMAT, 'p1', defaultStrength);
      return this.select(this.rooms.values().next().value!);
    }
    case 'choose':
      assert(message.room === this.active.id, 'Room changed');
      return this.active.choose(message.request, message.action, message.permit);
    default:
      throw Error('Unknown page action');
    }
  }

  async control(call: any) {
    const room = this.active;
    assert(this.socket && this.binding && this.binding === call.binding &&
      room && room.id === call.room && room.seat === call.seat, 'Select the current room again');
    switch (call.op) {
    case 'claim':
      return { key: room.claim(call.request, call.proof) };
    case 'pause':
      assert(typeof call.key === 'string');
      room.pause(call.key);
      return {};
    case 'release':
      assert(typeof call.key === 'string');
      room.release(call.key);
      return {};
    case 'suggest':
      return room.suggest(call.key, call.request, call.proof, call.strength, call.execute === true);
    default:
      throw Error('Unsupported controller command');
    }
  }

  close() {
    this.socket?.terminate();
    this.socket = undefined;
    for (const room of this.rooms.values()) room.close();
    this.rooms.clear();
  }
}

export class Profile {
  readonly ticket = token();
  private tabs = new Map<string, Tab>();
  private timeout?: NodeJS.Timeout;

  constructor(readonly server: LocalServer, private readonly idle: () => void) {
    this.expire();
  }

  private expire() {
    if ([...this.tabs.values()].some(tab => tab.connected)) return;
    clearTimeout(this.timeout);
    this.timeout = setTimeout(this.idle, 30_000);
    this.timeout.unref();
  }

  attach(ws: WebSocket, id: string) {
    let tab = this.tabs.get(id);
    if (!tab || tab.connected) {
      if (this.tabs.size >= 10) {
        const removed = [...this.tabs.values()].find(t => !t.connected);
        assert(removed, 'Too many open local tabs');
        removed.close();
        this.tabs.delete(removed.id);
      }
      tab = new Tab(this.server.factory, this.server.title, this.server.bundle);
      this.tabs.set(tab.id, tab);
    }
    clearTimeout(this.timeout);
    tab.attach(ws, () => this.expire());
    return tab;
  }

  async handle(call: any) {
    if (call.op === 'start') {
      return { url: this.server.origin + '/', ticket: this.ticket, revision: REVISION,
        server: 'ready', engine: 'ready', name: this.server.title };
    }
    const tab = this.tabs.get(call.tab);
    assert(tab, 'Unknown tab in this browser session');
    return tab.control(call);
  }

  close() {
    clearTimeout(this.timeout);
    this.server.profiles.delete(this.ticket);
    for (const tab of this.tabs.values()) tab.close();
    this.tabs.clear();
  }
}

async function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      assert(address && typeof address !== 'string' && address.address === '127.0.0.1');
      resolve(address.port);
    });
  });
}

export class LocalServer {
  readonly profiles = new Map<string, Profile>();
  private readonly websocket = new WebSocketServer({ noServer: true, maxPayload: 32768, perMessageDeflate: false });
  private readonly server: Server;
  origin = '';

  constructor(readonly factory: Factory, readonly title: string, readonly bundle?: Bundle) {
    const assets = new Map(Object.keys(pages).map(path => [path, readFileSync(join(root, 'client',
      path === '/' ? 'index.html' : path.slice(1)))]));
    this.server = createServer((req, res) => {
      const url = req.url ?? '';
      if (req.method !== 'GET' || !assets.has(url) || 'http://' + req.headers.host !== this.origin ||
          (req.headers.origin && req.headers.origin !== this.origin)) {
        res.writeHead(403).end();
        return;
      }
      res.writeHead(200, {
        'content-type': pages[url] + '; charset=utf-8', 'cache-control': 'no-store',
        'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:;" +
          " connect-src " + this.origin.replace('http:', 'ws:') + "; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
        'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin',
      });
      res.end(assets.get(url));
    });
    this.server.on('upgrade', (req, socket, head) => {
      if (req.url !== '/battle' || 'http://' + req.headers.host !== this.origin ||
          req.headers.origin !== this.origin || req.socket.remoteAddress !== '127.0.0.1') {
        socket.destroy();
        return;
      }
      this.websocket.handleUpgrade(req, socket, head, ws => {
        const auth = setTimeout(() => ws.terminate(), 4000);
        ws.once('close', () => clearTimeout(auth));
        ws.on('error', () => ws.terminate());
        let tab: Tab | undefined;
        ws.on('message', (bytes, binary) => {
          try {
            assert(!binary);
            const message = JSON.parse(bytes.toString());
            if (!tab) {
              const profile = this.profiles.get(message.ticket);
              assert(message.op === 'open' && profile, 'Invalid session');
              clearTimeout(auth);
              tab = profile.attach(ws, message.tab);
            } else {
              tab.page(message).catch(e => send(ws, { op: 'error', error: safe(e) }));
            }
          } catch {
            ws.close(1008, 'Invalid local session');
          }
        });
      });
    });
  }

  open(idle: () => void) {
    const profile = new Profile(this, idle);
    this.profiles.set(profile.ticket, profile);
    return profile;
  }

  async start(port = 0) {
    try {
      await verifyEngine(this.factory);
    } catch (error) {
      throw Error('Engine check failed. ' + safe(error));
    }
    try {
      let actual: number;
      try {
        actual = await listen(this.server, port);
      } catch (error) {
        if (!port || (error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
        actual = await listen(this.server, 0);
      }
      this.origin = 'http://127.0.0.1:' + actual;
      await this.probe();
    } catch (error) {
      this.close();
      throw Error('Showdown connection failed. ' + safe(error));
    }
  }

  // Test the same authenticated WebSocket and live Showdown battle path
  // that the browser will use before returning a launch ticket.
  private async probe() {
    const profile = this.open(() => {});
    const ws = new WebSocket(this.origin.replace('http:', 'ws:') + '/battle', { origin: this.origin });
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Startup timed out')), 8000);
        ws.once('close', () => { clearTimeout(timer); reject(Error('Startup connection lost')); });
        ws.on('error', reject);
        ws.once('open', () => send(ws, { op: 'open', ticket: profile.ticket }));
        ws.on('message', bytes => {
          try {
            const state = JSON.parse(bytes.toString());
            if (state.op === 'state') {
              assert.equal(state.revision, REVISION);
              assert(state.view.request.side.id === 'p1' && state.legal.length);
              clearTimeout(timer);
              resolve();
            }
          } catch (error) { reject(error); }
        });
      });
    } finally {
      ws.terminate();
      profile.close();
    }
  }

  close() {
    for (const profile of this.profiles.values()) profile.close();
    for (const ws of this.websocket.clients) ws.terminate();
    this.websocket.close();
    this.server.close();
    this.server.closeAllConnections();
  }
}
