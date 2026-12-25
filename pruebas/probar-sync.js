/* Sincronización: varios móviles, cortes, cierres y choques.   node pruebas/probar-sync.js [partidas] [semilla inicial] */
'use strict';
const assert = require('assert');
const { Mundo, App, clon } = require('./nube.js');
let ok = 0, mal = 0;
const caso = async (txt, f) => { try { await f(); ok++; console.log('✅ ' + txt); } catch (e) { mal++; console.log('❌ ' + txt + '\n   ' + (e.stack || e).toString().split('\n').slice(0, 6).join('\n   ')); } };
const P = (id, nombre, m) => Object.assign({ id, lista: 'super', nombre, categoria: 'Abarrotes', estado: 'lista', cantidad: '1', veces: '1', actualizado: '1796886060000', pos: 10 }, m);
function mundo(semilla) {
  const M = new Mundo(semilla);
  [['super', 'Lista Super', '0'], ['despensa', 'Despensa', '1'], ['congelador', 'Congelador', '2']].forEach(([id, nombre, orden], i) => M.pon('compra_listas', { id, nombre, orden, pos: i + 2 }));
  [P('p1', 'pan'), P('p2', 'leche', { pos: 11 }), P('p3', 'contador', { pos: 12 }), P('p4', 'huevos', { pos: 13, estado: 'tachado' }), P('d1', 'arroz', { lista: 'despensa', stock: '100', pos: 14 }), P('d2', 'aceite', { lista: 'despensa', stock: '3', minimo: '2', ideal: '6', pos: 15 })].forEach(p => M.pon('compra_productos', p));
  M.pon('compra_precios', { id: 'x1', fecha: '2026-12-01', super: 'Aldi', producto: 'pan', precio_ud: '1.2', pos: 1 });
  M.pon('compra_tiendas', { id: 'aldi', nombre: 'Aldi', pos: 1 });
  return M;
}
const nuevo = async (M, nombre, red) => { const d = { nombre, red: red || 'bien', desfase: M.entre(-90000, 90000) }; const a = new App(M, d); await M.pasa(1500); return a; };
const nube = (M, id) => M.T.compra_productos.find(x => x.id === id);
const porNombre = (M, n) => M.T.compra_productos.filter(x => x.nombre === n);
function iguales(M, apps) {
  const base = {}; M.T.compra_productos.forEach(r => { base[r.id] = r; });
  apps.forEach(a => { const t = a.tabla('Productos'), cab = a.S._prueba.DB().Productos.cab, x = {}; Object.keys(t).forEach(k => { x[k] = {}; cab.forEach((c, i) => { x[k][c] = t[k][i]; }); });
    const y = {}; Object.keys(base).forEach(k => { y[k] = {}; cab.forEach(c => { y[k][c] = base[k][c] === null || base[k][c] === undefined ? '' : String(base[k][c]); }); });
    assert.deepStrictEqual(x, y, a.disp.nombre + ' no ve lo mismo que la nube'); assert.strictEqual(a.S.estado().pendientes, 0); assert.strictEqual(a.errores.length, 0, String(a.errores[0] && a.errores[0].stack)); assert.strictEqual(a.fallos, 0); });
}
(async () => {
  const N = Number(process.argv[2] || 150), S0 = Number(process.argv[3] || 1);
  if (S0 === 1) {
  await caso('el cambio se ve al instante, sin esperar a la red, y llega a los demás', async () => {
    const M = mundo(3), a = await nuevo(M, 'JD'), b = await nuevo(M, 'Toñi'), t = M.t;
    const r = await a.hacer([{ op: 'set', id: 'p1', campos: { estado: 'tachado' } }]);
    assert.strictEqual(M.t, t); assert.strictEqual(r.items.find(x => x.id === 'p1').estado, 'tachado'); assert.strictEqual(nube(M, 'p1').estado, 'lista');
    await M.pasa(1200); assert.strictEqual(nube(M, 'p1').estado, 'tachado'); assert.ok(b.avisos >= 1); iguales(M, [a, b]);
  });
  await caso('dos personas cambian cosas distintas del mismo producto a la vez: se quedan las dos', async () => {
    const M = mundo(4), a = await nuevo(M, 'JD'), b = await nuevo(M, 'Alba');
    a.hacer([{ op: 'set', id: 'p1', campos: { nota: 'integral' } }]); b.hacer([{ op: 'set', id: 'p1', campos: { supermercado: 'Aldi' } }]);
    await M.pasa(3000); assert.strictEqual(nube(M, 'p1').nota, 'integral'); assert.strictEqual(nube(M, 'p1').supermercado, 'Aldi'); iguales(M, [a, b]);
  });
  await caso('dos suman a la vez el mismo producto: cuenta las dos veces', async () => {
    const M = mundo(5), a = await nuevo(M, 'JD'), b = await nuevo(M, 'Alba');
    a.hacer([{ op: 'add', lista: 'super', nombre: 'contador' }]); b.hacer([{ op: 'add', lista: 'super', nombre: 'contador' }]);
    await M.pasa(5000); assert.strictEqual(nube(M, 'p3').cantidad, '3'); iguales(M, [a, b]);
  });
  await caso('dos añaden a la vez el mismo producto nuevo: no sale repetido', async () => {
    const M = mundo(6), a = await nuevo(M, 'JD'), b = await nuevo(M, 'Alba');
    a.hacer([{ op: 'add', lista: 'super', nombre: 'nata' }]); b.hacer([{ op: 'add', lista: 'super', nombre: 'Nata' }]);
    await M.pasa(5000); const L = M.T.compra_productos.filter(x => /nata/i.test(x.nombre)); assert.strictEqual(L.length, 1); assert.strictEqual(L[0].cantidad, '2'); iguales(M, [a, b]);
  });
  await caso('dos tachan a la vez lo que viene de la Despensa: el stock se suma una sola vez', async () => {
    const M = mundo(7); M.pon('compra_productos', P('p9', 'aceite', { reponer: 'd2', cantidad: '3' })); const a = await nuevo(M, 'JD'), b = await nuevo(M, 'Alba');
    a.hacer([{ op: 'set', id: 'p9', campos: { estado: 'tachado' } }]); b.hacer([{ op: 'set', id: 'p9', campos: { estado: 'tachado' } }]);
    await M.pasa(5000); assert.strictEqual(nube(M, 'd2').stock, '6'); iguales(M, [a, b]);
  });
  await caso('sin conexión se trabaja, se cierra y se abre: todo sigue y se envía una vez', async () => {
    const M = mundo(8), d = { nombre: 'JD', red: 'bien' }; let a = new App(M, d); await M.pasa(2000); d.red = 'corte';
    a.hacer([{ op: 'add', lista: 'super', nombre: 'pilas' }]); a.hacer([{ op: 'add', lista: 'super', nombre: 'contador' }]); await M.pasa(5); a.hacer([{ op: 'set', id: 'p2', campos: { estado: 'tachado' } }]); await M.pasa(5000);
    assert.strictEqual(porNombre(M, 'pilas').length, 0); a.cierra();
    a = new App(M, d); await M.pasa(100); assert.ok(a.lista); const r = await a.S.llamar('getData', []); assert.ok(r.items.some(x => x.nombre === 'pilas')); assert.strictEqual(r.items.find(x => x.id === 'p2').estado, 'tachado'); assert.strictEqual(a.S.estado().pendientes, 3);
    d.red = 'bien'; await M.pasa(15000); assert.strictEqual(porNombre(M, 'pilas').length, 1); assert.strictEqual(nube(M, 'p3').cantidad, '2'); iguales(M, [a]);
  });
  await caso('se cierra la app justo después de tocar (sin conexión): no se pierde', async () => {
    const M = mundo(9), d = { nombre: 'JD', red: 'bien' }; let a = new App(M, d); await M.pasa(2000); d.red = 'corte'; a.hacer([{ op: 'add', lista: 'super', nombre: 'sal' }]); await M.pasa(4); a.cierra();
    d.red = 'bien'; a = new App(M, d); await M.pasa(3000); assert.strictEqual(porNombre(M, 'sal').length, 1); iguales(M, [a]);
  });
  await caso('la respuesta se pierde por el camino: no se apunta dos veces', async () => {
    const M = mundo(10), d = { nombre: 'JD', red: 'bien' }, a = new App(M, d); await M.pasa(2000); d.red = 'pierde'; a.red = () => true;
    a.hacer([{ op: 'add', lista: 'super', nombre: 'contador' }]); await M.pasa(6000); assert.strictEqual(nube(M, 'p3').cantidad, '2'); d.red = 'bien'; await M.pasa(20000); assert.strictEqual(nube(M, 'p3').cantidad, '2'); iguales(M, [a]);
  });
  await caso('añado leche sin conexión y la tacho; en casa ya la habían añadido: se tacha la suya', async () => {
    const M = mundo(11), a = await nuevo(M, 'JD'), b = await nuevo(M, 'Toñi'); a.disp.red = 'corte'; b.hacer([{ op: 'add', lista: 'super', nombre: 'nata' }]);
    const r = await a.hacer([{ op: 'add', lista: 'super', nombre: 'miel' }, { op: 'add', lista: 'super', nombre: 'nata' }]); const id = n => r.items.find(x => x.nombre === n).id;
    a.hacer([{ op: 'set', id: id('nata'), campos: { estado: 'tachado' } }]); a.hacer([{ op: 'set', id: id('miel'), campos: { nota: 'de romero' } }]);
    await M.pasa(3000); a.disp.red = 'bien'; await M.pasa(20000); const n = porNombre(M, 'nata'); assert.strictEqual(n.length, 1); assert.strictEqual(n[0].estado, 'tachado'); assert.strictEqual(porNombre(M, 'miel')[0].nota, 'de romero');
    await a.hacer([{ op: 'set', id: id('nata'), campos: { nota: 'con el id viejo' } }]); await M.pasa(3000); assert.strictEqual(porNombre(M, 'nata')[0].nota, 'con el id viejo'); iguales(M, [a, b]);
  });
  await caso('«Quitar tachados» solo quita los que se veían', async () => {
    const M = mundo(12), a = await nuevo(M, 'JD'), b = await nuevo(M, 'Toñi'); a.disp.red = 'corte'; a.hacer([{ op: 'limpiarTachados', lista: 'super', ids: ['p4'] }]); b.hacer([{ op: 'set', id: 'p1', campos: { estado: 'tachado' } }]);
    await M.pasa(3000); a.disp.red = 'bien'; await M.pasa(20000); assert.strictEqual(nube(M, 'p4').estado, 'historial'); assert.strictEqual(nube(M, 'p1').estado, 'tachado'); iguales(M, [a, b]);
  });
  await caso('el tiempo real se cae sin avisar: la comprobación de cada minuto lo recupera', async () => {
    const M = mundo(13), a = await nuevo(M, 'JD'); a.canales.forEach(c => { c.vivo = false; }); M.pon('compra_productos', P('k1', 'de Cooking')); await M.pasa(70000); iguales(M, [a]);
  });
  await caso('al volver a la pantalla se pone al día en el acto', async () => {
    const M = mundo(14), a = await nuevo(M, 'JD'); a.canales.forEach(c => { c.vivo = false; }); M.pon('compra_productos', P('k1', 'de Cooking')); await M.pasa(3000); a.S.volver(60000); await M.pasa(600); iguales(M, [a]);
  });
  await caso('en reposo casi no gasta: una petición por minuto y sin volver a bajar nada', async () => {
    const M = mundo(15), a = await nuevo(M, 'JD'); await M.pasa(5000); const n = M.peticiones; let bajado = 0; const rpc = M.rpc.bind(M); M.rpc = (f, b) => { const r = rpc(f, b); if (f === 'compra_sync') bajado += Object.keys(r.b.datos).length; return r; };
    await M.pasa(600000); assert.ok(M.peticiones - n <= 11, M.peticiones - n + ' peticiones'); assert.strictEqual(bajado, 0); assert.strictEqual(a.avisos <= 1, true);
  });
  await caso('la base de datos rechaza un cambio: se avisa, se quita y lo demás se guarda', async () => {
    const M = mundo(16), a = await nuevo(M, 'JD'), rpc = M.rpc.bind(M); M.rpc = (f, b) => f === 'compra_guardar' && JSON.stringify(b).includes('veneno') ? { s: 400, b: { message: 'no' } } : rpc(f, b);
    a.hacer([{ op: 'set', id: 'p1', campos: { nota: 'veneno' } }]); a.hacer([{ op: 'set', id: 'p2', campos: { nota: 'bien' } }]); await M.pasa(6000);
    assert.strictEqual(nube(M, 'p2').nota, 'bien'); assert.strictEqual(a.fallos, 1); a.fallos = 0; iguales(M, [a]);
  });
  await caso('lista nueva con productos: los demás no los mandan a «Super»', async () => {
    const M = mundo(17), a = await nuevo(M, 'JD'), b = await nuevo(M, 'Toñi'); const get = b.S.llamar; setTimeout;
    a.hacer([{ op: 'addLista', nombre: 'Farmacia' }]); a.hacer([{ op: 'add', lista: 'farmacia', nombre: 'tiritas' }]);
    for (let i = 0; i < 40; i++) { await M.pasa(50); await b.S.llamar('getData', ['']); } await M.pasa(3000); assert.strictEqual(porNombre(M, 'tiritas')[0].lista, 'farmacia'); iguales(M, [a, b]);
  });
  }
  /* partidas al azar: 3 móviles, cortes, respuestas perdidas, cierres… Al final todos iguales y las cuentas exactas */
  let peores = 0, choques = 0;
  await caso(N + ' partidas al azar (desde la ' + S0 + ')', async () => {
    for (let g = S0; g < S0 + N; g++) {
      const M = mundo(g * 7919 + 1), D = ['JD', 'Toñi', 'Alba'].map(nombre => ({ nombre, red: 'bien', desfase: M.entre(-60000, 60000) })); let A = D.map(d => new App(M, d)); await M.pasa(2000);
      let sumas = 0, stock = 100; const unicos = [];
      try {
        for (let p = 0; p < 40; p++) {
          const i = M.entre(0, 2), a = A[i], q = M.azar();
          if (!a.lista) { await M.pasa(500); continue; }
          if (q < 0.18) { sumas++; a.hacer([{ op: 'add', lista: 'super', nombre: 'contador' }]); }
          else if (q < 0.33) { const d = M.azar() < 0.5 ? -1 : 1, st = Number(a.tabla('Productos').d1[18]); stock += d; a.hacer([{ op: 'set', id: 'd1', campos: { stock: Math.max(0, st + d), nivel: '' }, sumar: d }]); }
          else if (q < 0.45) { const n = 'cosa ' + g + '-' + p; unicos.push(n); a.hacer([{ op: 'add', lista: 'super', nombre: n }]); }
          else if (q < 0.55) { a.hacer([{ op: 'add', lista: 'super', nombre: 'común ' + M.entre(1, 3) }]); }
          else if (q < 0.68) { const L = Object.values(a.tabla('Productos')).filter(r => r[1] === 'super' && r[2] !== 'contador'); const r = L[M.entre(0, L.length - 1)]; a.hacer([{ op: 'set', id: r[0], campos: M.azar() < 0.6 ? { estado: r[4] === 'lista' ? 'tachado' : 'lista' } : { nota: 'n' + p } }]); }
          else if (q < 0.72) { const ids = Object.values(a.tabla('Productos')).filter(r => r[1] === 'super' && r[4] === 'tachado').map(r => r[0]); a.hacer([{ op: 'limpiarTachados', lista: 'super', ids }]); }
          else if (q < 0.82) { D[i].red = ['bien', 'corte', 'pierde'][M.entre(0, 2)]; if (D[i].red !== 'bien') a.canales.forEach(c => c.cae && c.cae()); }
          else if (q < 0.88) { await M.pasa(M.entre(3, 400)); a.cierra(); await M.pasa(M.entre(0, 300)); A[i] = new App(M, D[i]); }
          else if (q < 0.92) M.pon('compra_productos', P('ext' + g + '-' + p, 'externo ' + p, { categoria: null, pos: null }));
          else if (q < 0.95) a.canales.forEach(c => { c.vivo = false; });
          await M.pasa(M.azar() < 0.5 ? M.entre(0, 60) : M.entre(100, 2500));
        }
        D.forEach(d => { d.red = 'bien'; }); A.forEach(a => a.S.volver(60000)); await M.pasa(90000);
        iguales(M, A);
        assert.strictEqual(nube(M, 'p3').cantidad, String(1 + sumas), 'sumas'); assert.strictEqual(nube(M, 'd1').stock, String(stock), 'stock');
        unicos.forEach(n => assert.strictEqual(porNombre(M, n).length, 1, n)); [1, 2, 3].forEach(n => assert.ok(porNombre(M, 'común ' + n).length <= 1, 'común repetido'));
      } catch (e) { e.message = 'partida ' + g + ': ' + e.message; peores++; if (peores > 2) throw e; console.log(e.stack.split('\n').slice(0, 5).join('\n')); }
      choques += M.choques;
    }
    assert.strictEqual(peores, 0);
  });
  console.log(ok + ' bien, ' + mal + ' mal · choques resueltos: ' + choques); process.exit(mal ? 1 : 0);
})();
