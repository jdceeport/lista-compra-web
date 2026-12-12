/* Prueba: la web (servidor dentro de la página) debe dar lo mismo que la app de Apps Script.
 *   node pruebas/probar-web.js        (usa el simulador de ../lista-compra/pruebas) */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const SIM = path.join(__dirname, '..', '..', 'lista-compra', 'pruebas');
const { Supabase, esquemaCompra, crearApp } = require(path.join(SIM, 'simulador.js'));
const { hojasDePrueba } = require(path.join(SIM, 'datos.js'));

const PROPS = { SUPABASE_URL: 'https://abcdef.supabase.co', SUPABASE_KEY: 'clave-secreta' };
let ok = 0;
const paso = async (txt, fn) => { await fn(); ok++; console.log('✅ ' + txt); };
const limpio = x => { const o = JSON.parse(JSON.stringify(x === undefined ? null : x)); if (o && typeof o === 'object') delete o.ver; return o; };

function crearWeb(supa) {
  const subidos = [], canales = [];
  let reloj = 0, uuid = 0;
  // mismo reloj y mismos uuid que el simulador de Apps Script, para poder comparar
  class FDate extends Date { constructor(...a) { if (a.length) super(...a); else super(reloj); } static now() { return (reloj += 1000); } }
  const fijarReloj = t => { reloj = t; uuid = (t / 1000) % 100000; };
  const fetchSim = (url, o) => {
    const h = Object.assign({}, o.headers);
    if (h.Authorization !== 'Bearer tk') return Promise.resolve({ status: 401, text: () => Promise.resolve('sin sesión') });
    h.apikey = 'clave-secreta';                       // el simulador comprueba la clave; aquí da igual cuál
    const r = supa.fetch(url, { method: o.method, headers: h, payload: o.body });
    return Promise.resolve({ status: r.getResponseCode(), text: () => Promise.resolve(r.getContentText()) });
  };
  const SB = {
    auth: { getSession: () => Promise.resolve({ data: { session: { access_token: 'tk' } } }) },
    channel: () => { const c = { on: (a, b, f) => { canales.push(f); return c; }, subscribe: () => c }; return c; },
    storage: { from: b => ({
      upload: (ruta) => { subidos.push(b + '/' + ruta); return Promise.resolve({ data: {}, error: null }); },
      getPublicUrl: (ruta) => ({ data: { publicUrl: 'https://abcdef.supabase.co/storage/v1/object/public/' + b + '/' + ruta } }) }) },
    functions: { invoke: (n, o) => Promise.resolve({ data: { resultado: 'https://img/' + encodeURIComponent(o.body.url) } }) }
  };
  const ctx = vm.createContext({ fetch: fetchSim, console, JSON, Math, Date: FDate, Object, Array, String, Number, RegExp, Error, Proxy, Intl, Promise,
    parseFloat, isNaN, Map, Set, encodeURIComponent, setTimeout, clearTimeout, atob: s => Buffer.from(s, 'base64').toString('binary'),
    Blob: class { constructor(p) { this.p = p; } }, Uint8Array,
    crypto: { randomUUID: () => { uuid++; return ('a' + ('00000' + uuid.toString(16)).slice(-6) + '0') + '-0000-4000-8000-000000000000'; } } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'servidor.js'), 'utf8') + '\n;this.SERVIDOR = SERVIDOR;', ctx, { filename: 'servidor.js' });
  ctx.SERVIDOR.iniciar({ url: 'https://abcdef.supabase.co', key: 'pub' }, SB, () => {});
  const llamar = (fn, ...args) => ctx.SERVIDOR.llamar(fn, JSON.parse(JSON.stringify(args)));
  return { llamar, subidos, ctx, fijarReloj };
}

(async () => {
  // Mundo A: la app de Apps Script con la hoja. Mundo W: hoja migrada a Supabase y la web encima.
  const A = crearApp(hojasDePrueba(), new Supabase(esquemaCompra()), Object.assign({}, PROPS));
  const supa = new Supabase(esquemaCompra());
  const M = crearApp(hojasDePrueba(), supa, Object.assign({}, PROPS));
  M.llamar('migrarListaASupabase');
  const W = crearWeb(supa);
  const todo = async (app) => app === A
    ? { data: limpio(A.llamar('getData', '')), precios: limpio(A.llamar('preciosData')), tiendas: limpio(A.llamar('tiendasData')) }
    : { data: limpio(await W.llamar('getData', '')), precios: limpio(await W.llamar('preciosData')), tiendas: limpio(await W.llamar('tiendasData')) };

  await paso('la web carga exactamente lo mismo que la app de Apps Script', async () => {
    assert.deepStrictEqual(await todo(W), await todo(A));
  });
  await paso('getData: si el móvil ya tiene los datos, responde «igual»', async () => {
    const d = await W.llamar('getData', '');
    assert.deepStrictEqual(limpio(await W.llamar('getData', d.ver)), { igual: true });
  });

  const ops = [
    ['apply', [{ op: 'add', lista: 'super', nombre: 'Yogur griego' }, { op: 'add', lista: 'super', nombre: 'aceite' }], 'Alba'],
    ['apply', [{ op: 'add', lista: 'super', nombre: 'bastoncillos oídos' }], 'Sofía'],
    ['apply', [{ op: 'set', id: 'p5dea56f', campos: { estado: 'lista', sumarVez: true, prioridad: 'normal', nota: 'Con "comillas"' } }], 'Toñi'],
    ['apply', [{ op: 'add', lista: 'congelador', nombre: 'Lubina' }], 'JD'],
    ['apply', [{ op: 'set', id: 'pd000001', campos: { stock: 1 }, supRep: 'Mercadona' }], 'JD'],
    ['apply', [{ op: 'set', id: 'p3951c4e', campos: { estado: 'tachado' } }], 'JD'],
    ['apply', [{ op: 'limpiarTachados', lista: 'super' }], 'JD'],
    ['apply', [{ op: 'del', id: 'p0388c68' }], 'JD'],
    ['apply', [{ op: 'addLista', nombre: 'Farmacia' }, { op: 'add', lista: 'farmacia', nombre: 'Ibuprofeno' }], 'JD'],
    ['apply', [{ op: 'renLista', id: 'frigorifico', nombre: 'Nevera' }], 'JD'],
    ['apply', [{ op: 'delLista', id: 'farmacia' }], 'JD'],
    ['apply', [{ op: 'set', id: 'pc000001', campos: { estado: 'historial' } }], 'JD'],
    ['apply', [{ op: 'set', id: 'pd000002', campos: { foto: 'https://x/leche.jpg', nombre: 'leche entera' } }], 'Toñi'],
    ['preciosMarca', 'Arroz', 'SOS'],
    ['preciosMarca', 'leche', ''],
    ['tiendaGuardar', { nombre: 'Aldi Molina', cadena: 'Aldi', tipo: 'Supermercado', valoracion: 3, habitual: true }],
    ['tiendaGuardar', { id: 'supercosto', nombre: 'Supercosto', telefono: '968111222', valoracion: 5 }],
    ['tiendaBorrar', 'merc-picos']
  ];
  let hora = 0;
  for (const [fn, ...args] of ops) {
    await paso('mismo resultado que Apps Script: ' + fn + ' ' + JSON.stringify(args).slice(0, 55), async () => {
      const t = Date.UTC(2026, 11, 12, 12) + (++hora) * 3600000; A.fijarReloj(t); W.fijarReloj(t);
      const ra = limpio(A.llamar(fn, ...args)), rw = limpio(await W.llamar(fn, ...args));
      assert.deepStrictEqual(rw, ra);
      assert.deepStrictEqual(await todo(W), await todo(A));
    });
  }
  await paso('lo guardado está de verdad en Supabase: otra web que entra ve lo mismo', async () => {
    const W2 = crearWeb(supa);
    assert.deepStrictEqual(await todo(W2), await todo(A));
    assert.ok(supa.t.compra_productos.some(x => x.nombre === 'Yogur griego' && x.quien === 'Alba'));
    assert.ok(!supa.t.compra_productos.some(x => x.id === 'p0388c68'));
  });
  await paso('la app de Apps Script con Supabase también ve lo que guarda la web', async () => {
    const props = Object.assign({ USAR_SUPABASE: 'si' }, PROPS);
    const B = crearApp(hojasDePrueba(), supa, props);
    assert.deepStrictEqual(limpio(B.llamar('getData', '')), (await todo(A)).data);
  });
  await paso('foto de un producto: va al cajón «compra-fotos»', async () => {
    const url = await W.llamar('subirFotoProducto', 'pan', Buffer.from('jpg').toString('base64'), 'image/jpeg');
    assert.match(W.subidos[0], /^compra-fotos\/productos\/.+\.jpg$/);
    assert.match(url, /storage\/v1\/object\/public\/compra-fotos\/productos\//);
  });
  await paso('foto desde un enlace (la trae la función de Supabase); las de Drive se quedan como están', async () => {
    assert.strictEqual(await W.llamar('fotoProductoDeUrl', 'pan', 'www.mercadona.es/pan'), 'https://img/' + encodeURIComponent('https://www.mercadona.es/pan'));
    assert.strictEqual(await W.llamar('fotoProductoDeUrl', 'pan', 'https://lh3.googleusercontent.com/d/ABC=w400'), 'https://lh3.googleusercontent.com/d/ABC');
  });
  await paso('si algo falla a mitad, no se guarda nada', async () => {
    const antes = JSON.stringify(supa.t);
    await assert.rejects(W.llamar('importarTicketsMercadona'), /La web no sabe/);
    await assert.rejects(W.llamar('tiendaGuardar', { nombre: '' }), /necesita un nombre/);
    assert.strictEqual(JSON.stringify(supa.t), antes);
  });
  await paso('lo que añade otro (por ejemplo Cooking) entra en tiempo real', async () => {
    const fila = { id: 'pcook01', lista: 'super', nombre: 'nata', categoria: null, estado: 'lista', cantidad: '1', nota: 'Receta: Carbonara', veces: '1',
      actualizado: '1797091201000', por: 'Alba', supermercado: null, foto: null, prioridad: null, congelado: null, bolsa: null, cajon: null, quien: 'Alba',
      cuando: '1797091201000', stock: null, minimo: null, ideal: null, nivel: null, reponer: null, pos: 99 };
    supa.t.compra_productos.push(fila);
    assert.ok(W.ctx.SERVIDOR._prueba.aplicarCambio('compra_productos', { eventType: 'INSERT', new: fila }));
    let d = await W.llamar('getData', '');
    const n = d.items.find(x => x.id === 'pcook01');
    assert.strictEqual(n.categoria, 'Sin categoría'); assert.strictEqual(n.quien, 'Alba');
    assert.strictEqual(supa.t.compra_productos.find(x => x.id === 'pcook01').categoria, 'Sin categoría');   // la app la arregla, como con la hoja
    W.ctx.SERVIDOR._prueba.aplicarCambio('compra_productos', { eventType: 'DELETE', old: { id: 'pcook01' } });
    d = await W.llamar('getData', '');
    assert.ok(!d.items.some(x => x.id === 'pcook01'));
  });
  console.log('\n' + ok + ' pruebas de la web superadas');
})().catch(e => { console.error('❌', e); process.exit(1); });
