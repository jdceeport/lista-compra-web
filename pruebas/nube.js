/* Una «nube» y varios dispositivos de mentira, con reloj simulado: para probar la sincronización sin tocar datos reales. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { esquemaCompra } = require(path.join(__dirname, '..', '..', 'lista-compra', 'pruebas', 'simulador.js'));
const CODIGO = new vm.Script(fs.readFileSync(path.join(__dirname, '..', 'servidor.js'), 'utf8') + '\n;this.SERVIDOR = SERVIDOR;', { filename: 'servidor.js' });
const clon = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x));
const ORDEN = ['compra_listas', 'compra_productos', 'compra_tiendas', 'compra_marcas', 'compra_tickets', 'compra_precios'];

class Mundo {
  constructor(semilla) { this.t = Date.UTC(2026, 11, 25, 10); this.cola = []; this.n = 0; this.s = semilla || 1; this.E = esquemaCompra(); this.T = {}; ORDEN.forEach(k => { this.T[k] = []; }); this.lotes = new Set(); this.apps = []; this.peticiones = 0; this.choques = 0; }
  azar() { this.s = (this.s * 1103515245 + 12345) % 2147483648; return this.s / 2147483648; }
  entre(a, b) { return a + Math.floor(this.azar() * (b - a + 1)); }
  tras(ms, f, dueno) { const x = { t: this.t + Math.max(0, ms || 0), n: ++this.n, f, dueno }; this.cola.push(x); return x.n; }
  async respira() { for (let i = 0; i < 2; i++) await new Promise(setImmediate); }
  /* deja pasar ms de reloj simulado */
  async pasa(ms) {
    const fin = this.t + ms; await this.respira();
    for (;;) {
      let m = null; for (const x of this.cola) if (x.t <= fin && (!m || x.t < m.t || (x.t === m.t && x.n < m.n))) m = x;
      if (!m) break;
      this.cola.splice(this.cola.indexOf(m), 1); this.t = Math.max(this.t, m.t);
      if (!m.dueno || m.dueno.viva) m.f();
      await this.respira();
    }
    this.t = fin;
  }
  huella(t) { const pk = this.E[t].pk; return JSON.stringify(this.T[t].slice().sort((a, b) => a[pk] < b[pk] ? -1 : 1)); }
  aviso(tabla, tipo, fila) {
    this.apps.forEach(a => a.canales.forEach(c => { if (!c.vivo || !a.red()) return;
      const ev = { eventType: tipo, commit_timestamp: new Date(this.t).toISOString(), new: tipo === 'DELETE' ? {} : clon(fila), old: tipo === 'DELETE' ? { [this.E[tabla].pk]: fila[this.E[tabla].pk] } : {} };
      c.sale = Math.max(c.sale || 0, this.t + this.entre(30, 400)); this.tras(c.sale - this.t, () => { if (c.vivo && a.red()) (c.f[tabla] || []).forEach(f => f(ev)); }, a); }));
  }
  pon(tabla, fila) { const pk = this.E[tabla].pk, L = this.T[tabla], i = L.findIndex(x => x[pk] === fila[pk]); const base = {}; Object.keys(this.E[tabla].cols).forEach(c => { base[c] = null; });
    if (i >= 0) L[i] = Object.assign({}, L[i], fila); else L.push(Object.assign(base, fila)); this.aviso(tabla, i >= 0 ? 'UPDATE' : 'INSERT', i >= 0 ? L[i] : L[L.length - 1]); }
  quita(tabla, k) { const pk = this.E[tabla].pk, i = this.T[tabla].findIndex(x => x[pk] === k); if (i >= 0) { const [f] = this.T[tabla].splice(i, 1); this.aviso(tabla, 'DELETE', f); } }
  /* las dos funciones de la base de datos */
  rpc(fn, b) {
    this.peticiones++;
    if (fn === 'compra_sync') { const ver = {}, datos = {};
      ORDEN.forEach(t => { ver[t] = this.huella(t); if (ver[t] !== (b.p_ver || {})[t]) datos[t] = clon(this.T[t]).sort((x, y) => (x.pos || 1e12) - (y.pos || 1e12)).map(r => { Object.keys(r).forEach(k => { if (r[k] === null) delete r[k]; }); return r; }); });
      return { s: 200, b: { familia: 'Juan Diego', hora: new Date(this.t).toISOString(), ver, datos, lotes: b.p_lotes.filter(x => this.lotes.has(x)) } }; }
    const antes = clon(this.T), hechos = [], avisos = [], real = this.aviso; this.aviso = (...a) => avisos.push(clon(a));
    try {
      for (const l of b.p_lotes) { if (this.lotes.has(l.id) || hechos.includes(l.id)) continue; hechos.push(l.id);
        for (const c of l.c) { const pk = this.E[c.t].pk, L = () => this.T[c.t];
          if (c.n) { if (c.u && c.t === 'compra_productos' && c.n.some(x => L().some(p => p.lista === x.lista && p.nombre.toLowerCase().trim() === x.nombre.toLowerCase().trim() && p.id !== x.id))) throw 'choque'; c.n.forEach(r => this.pon(c.t, r)); }
          else if (c.v) c.k.forEach(k => { const f = L().find(x => x[pk] === k); if (!f) return; if (c.a && Object.keys(c.a).some(x => (f[x] || null) !== (c.a[x] || null))) throw 'choque'; this.pon(c.t, Object.assign({ [pk]: k }, c.v)); });
          else if (c.b) c.b.forEach(k => this.quita(c.t, k)); } }
    } catch (e) { this.aviso = real; this.T = antes; if (e !== 'choque') throw e; this.choques++; return { s: 409, b: { message: 'choque' } }; }
    this.aviso = real; hechos.forEach(x => this.lotes.add(x)); avisos.forEach(a => this.aviso(...a));
    return { s: 200, b: { hora: new Date(this.t).toISOString() } };
  }
}
/* IndexedDB mínimo: vive en el dispositivo, no en la app abierta */
function crearIDB(disco, M, app) {
  return { open: () => { const r = {}; M.tras(1, () => { r.result = { createObjectStore: n => { disco[n] = disco[n] || {}; }, transaction: () => {
    const tx = { objectStore: n => ({ put: (v, k) => { const c = clon(v); ops.push(() => { disco[n][k] = c; }); }, delete: k => ops.push(() => { delete disco[n][k]; }), clear: () => ops.push(() => { disco[n] = {}; }),
      get: k => { const q = {}; lee.push(() => q.onsuccess({ target: { result: clon(disco[n][k]) } })); return q; }, getAll: () => { const q = {}; lee.push(() => q.onsuccess({ target: { result: clon(Object.keys(disco[n]).sort().map(k => disco[n][k])) } })); return q; } }) }, ops = [], lee = [];
    M.tras(2, () => { ops.forEach(f => f()); lee.forEach(f => f()); if (tx.oncomplete) tx.oncomplete(); }, app); return tx; } };
    if (!disco.tablas) r.onupgradeneeded(); r.onsuccess(); }, app); return r; } };
}
class App {
  /* red: 'bien' | 'corte' | 'pierde' (llega, pero la respuesta se pierde) */
  constructor(M, disp) {
    this.M = M; this.disp = disp; this.viva = true; this.canales = []; this.avisos = 0; this.fallos = 0; this.errores = [];
    disp.disco = disp.disco || {}; M.apps.push(this);
    const app = this;
    class FDate extends Date { constructor(...a) { if (a.length) super(...a); else super(M.t + (disp.desfase || 0)); } static now() { return M.t + (disp.desfase || 0); } }
    const SB = { auth: { getSession: () => Promise.resolve({ data: { session: { access_token: 'tk' } } }), refreshSession: () => Promise.resolve() },
      removeChannel: c => { c.vivo = false; app.canales = app.canales.filter(x => x !== c); },
      channel: () => { const c = { f: {}, on: (tipo, o, f) => { if (tipo === 'system') c.sis = f; else (c.f[o.table] = c.f[o.table] || []).push(f); return c; },
        subscribe: f => { app.canales.push(c); const intenta = () => { if (!app.canales.includes(c)) return; if (!app.red()) { f('TIMED_OUT'); M.tras(4000, intenta, app); return; } c.vivo = true; f('SUBSCRIBED'); if (c.sis) c.sis({ extension: 'postgres_changes', status: 'ok' }); }; c.cae = () => { if (c.vivo) { c.vivo = false; f('CHANNEL_ERROR'); M.tras(4000, intenta, app); } }; M.tras(M.entre(50, 300), intenta, app); return c; } }; return c; } };
    const fetchSim = (url, o) => new Promise((ok, ko) => { const fn = url.split('/').pop(), cuerpo = JSON.parse(o.body), ida = M.entre(20, 250);
      if (!app.red()) { M.tras(ida, () => ko(new TypeError('Failed to fetch'))); return; }
      M.tras(ida, () => { if (disp.red === 'corte') return ko(new TypeError('Failed to fetch')); const r = M.rpc(fn, cuerpo);   // aunque la app ya se haya cerrado, lo enviado llega
        M.tras(M.entre(20, 250), () => { if (disp.red !== 'bien') return ko(new TypeError('Failed to fetch')); ok({ status: r.s, text: () => Promise.resolve(JSON.stringify(r.b)) }); }, app); }); });
    const ctx = vm.createContext({ fetch: fetchSim, console: { log() {}, error: e => app.errores.push(e) }, JSON, Math, Date: FDate, Object, Array, String, Number, RegExp, Error, Proxy, Intl, Promise, parseFloat, isNaN, Map, Set, Infinity,
      setTimeout: (f, ms) => M.tras(ms, f, app), clearTimeout: n => { M.cola = M.cola.filter(x => x.n !== n); }, setInterval: (f, ms) => { const v = () => { f(); M.tras(ms, v, app); }; M.tras(ms, v, app); },
      crypto: { randomUUID: () => Array.from({ length: 32 }, () => '0123456789abcdef'[M.entre(0, 15)]).join('') }, indexedDB: crearIDB(disp.disco, M, app) });
    CODIGO.runInContext(ctx); this.S = ctx.SERVIDOR;
    this.lista = false;
    this.S.iniciar({ url: 'https://x', key: 'k' }, SB, { cambio: () => { app.avisos++; }, estado() {}, fallo: () => { app.fallos++; }, lista: () => { app.lista = true; } });
    this.entrar = this.S.abrirCopia('yo').then(hay => { if (hay) app.lista = true; app.conCopia = hay; app.S.conectar('yo'); });
  }
  red() { return this.disp.red === 'bien'; }
  hacer(ops, quien) { return this.S.llamar('apply', [clon(ops), quien || this.disp.nombre]); }
  tabla(n) { const st = this.S._prueba.DB()[n], pk = n === 'Marcas' ? 0 : 0, o = {}; st.rows.forEach(r => { o[r[pk]] = r.map(x => String(x)); }); return o; }
  cierra() { this.viva = false; this.canales = []; this.M.apps = this.M.apps.filter(a => a !== this); }
}
module.exports = { Mundo, App, clon, ORDEN };
