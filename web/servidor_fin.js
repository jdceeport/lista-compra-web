/* ===================== Cambios para la web (sustituyen a las funciones de arriba) =====================
 *
 *  Cómo funciona (rápido y sin pisarse):
 *  1. Los datos viven en memoria y en una copia guardada en el dispositivo (IndexedDB «lista-compra»): la app abre al momento, también sin conexión.
 *  2. Cada operación se aplica AL INSTANTE en memoria y se apunta como «lote» (qué se hizo + qué columnas han cambiado). La red va por detrás.
 *  3. «motor_» habla con Supabase de una en una: compra_guardar (envía los lotes; cada uno se aplica una sola vez, aunque se corte la conexión)
 *     y compra_sync (trae solo las tablas que han cambiado).
 *  4. Tiempo real: lo que cambia otro entra solo. Lo que aún no se ha enviado se mantiene encima (encima_).
 *  5. Al volver de un corte se traen los datos frescos y las operaciones pendientes se repiten encima (rebase): así «añadir leche» suma, no pisa.
 */

/* ---------- Los datos, en memoria ---------- */
function dbActivo_() { return true; }
function dbRecargar_() {}
function dbGuardar_() {}
function dbLock_() { return { waitLock: function () {}, tryLock: function () { return true; }, hasLock: function () { return true; }, releaseLock: function () {} }; }
function dbCarga_(nombres) { nombres.forEach(function (n) { dbStore_(n); }); }
function dbStore_(nombre) {
  if (!DB_[nombre]) throw new Error(DB_DEF_[nombre] ? 'Los datos aún no han llegado' : 'No conozco la pestaña «' + nombre + '»');
  return DB_[nombre];
}
var TODAS_ = Object.keys(DB_DEF_);                                 // las 6 tablas compra_*
var ESCRIBE_ = ['Listas', 'Tiendas', 'Marcas', 'Productos'];       // las que cambia la app (las listas, antes que sus productos)
var HOJA_DE_ = {}; TODAS_.forEach(function (n) { HOJA_DE_[DB_DEF_[n].tabla] = n; });

var VER_ = {};          // tabla → huella que dio Supabase (solo mientras lo que hay en memoria sea exactamente eso)
var PEND_ = [];         // lotes sin enviar (o enviados y aún sin respuesta), en orden
var RECIENTES_ = [];    // lotes recién guardados: { cambios, t } (por si llega tarde un aviso anterior a ellos)
var BORRA_ = [];        // lotes ya guardados que hay que quitar del dispositivo
var TOCADAS_ = {};      // tablas que hay que volver a guardar en el dispositivo
var UID_ = '';          // la cuenta que ha entrado

/* La hora y los identificadores de una operación se apuntan: si hay que repetirla encima de datos nuevos, salen los mismos */
var LOTE_ = null, ALIAS_ = {};      // ALIAS_: id que di yo sin conexión → id del mismo producto que ya había añadido otro
function ahoraMs_() { return LOTE_ ? LOTE_.hora : Date.now(); }
function hoyStr_() { return Utilities.formatDate(new Date(ahoraMs_()), 'Europe/Madrid', 'yyyy-MM-dd'); }
function nuevoId_(clave) {
  if (LOTE_ && LOTE_.ids[clave]) return LOTE_.ids[clave];
  var id = 'p' + Utilities.getUuid().replace(/-/g, '').slice(0, 7);
  if (LOTE_) LOTE_.ids[clave] = id;
  return id;
}
function mismoId_(clave, id) { var mio = LOTE_ && LOTE_.ids[clave]; if (mio && mio !== id) ALIAS_[mio] = id; }
function conAlias_(lote) {
  if (lote.fn !== 'apply') return;
  var a = function (id) { return ALIAS_[id] || id; };
  (lote.args[0] || []).forEach(function (o) { if (o.id) o.id = a(o.id); if (o.ids) o.ids = o.ids.map(a); });
}

var VIGILA_ = ['cantidad', 'stock', 'estado', 'veces'];
/* Lo que ha cambiado desde la última vez: [{t, n:[filas nuevas]}, {t, k:[claves], v:{columnas}}, {t, b:[claves borradas]}] */
function dbFlush_() {
  var cambios = [];
  ESCRIBE_.forEach(function (nombre) {
    var st = DB_[nombre]; if (!st) return;
    var def = DB_DEF_[nombre], pk = def.pk, ahora = {}, nuevas = [], grupos = {}, vistos = {}, antes = cambios.length;
    st.rows.forEach(function (fila, i) {
      var o = dbFilaABase_(nombre, st.cab, fila);
      if (!o) return;
      // la copia en memoria queda como si se hubiera vuelto a leer de Supabase
      st.rows[i] = st.cab.map(function (c) { return dbACelda_(o[c]); });
      var k = o[pk];
      if (vistos[k]) return;                  // clave repetida: vale la primera
      vistos[k] = 1;
      var ser = JSON.stringify(o), era = st.orig[k];
      ahora[k] = ser;
      if (era === undefined) nuevas.push(Object.assign(o, { pos: ++st.maxPos }));
      else if (era !== ser) {
        // solo las columnas que han cambiado: así no se pisa lo que otro haya cambiado en el mismo producto
        // (y de lo que se suma o depende de cómo estaba se manda también «a», lo de antes: si ya no es eso, hay choque y se repite la operación)
        var e = JSON.parse(era), v = {}, a = {};
        st.cab.forEach(function (c) { if (e[c] !== o[c]) { v[c] = o[c]; if (nombre === 'Productos' && VIGILA_.indexOf(c) >= 0) a[c] = e[c]; } });
        var g = JSON.stringify([v, a]);
        (grupos[g] = grupos[g] || { t: def.tabla, k: [], v: v, a: a }).k.push(k);
      }
    });
    var borrar = Object.keys(st.orig).filter(function (k) { return ahora[k] === undefined; });
    if (nuevas.length) cambios.push({ t: def.tabla, n: nuevas, u: 1 });
    Object.keys(grupos).forEach(function (g) { cambios.push(grupos[g]); });
    if (borrar.length) cambios.push({ t: def.tabla, b: borrar });
    st.orig = ahora;
    if (cambios.length > antes) { delete VER_[def.tabla]; TOCADAS_[nombre] = 1; }
  });
  return cambios;
}
/* Por si una operación falla a mitad: se deja todo como estaba */
function dbFoto_() { return ESCRIBE_.map(function (n) { var st = DB_[n]; return st && { n: n, rows: st.rows.map(function (r) { return r.slice(); }), maxPos: st.maxPos }; }); }
function dbVuelve_(f) { f.forEach(function (x) { if (x) { DB_[x.n].rows = x.rows; DB_[x.n].maxPos = x.maxPos; } }); }

function busca_(st, pk, k) { var c = st.cab.indexOf(pk); for (var i = 0; i < st.rows.length; i++) if (String(st.rows[i][c]).trim() === k) return i; return -1; }
/* Pone una fila (objeto) en memoria. Devuelve false si ya estaba igual */
function ponFila_(nombre, row) {
  var st = DB_[nombre], pk = DB_DEF_[nombre].pk;
  if (Number(row.pos) > st.maxPos) st.maxPos = Number(row.pos);
  var i = busca_(st, pk, String(row[pk] == null ? '' : row[pk]).trim()), prev = i >= 0 ? st.rows[i] : null;
  // ⚠️ El tiempo real no manda las columnas largas que no han cambiado (notas de más de ~2 KB): se conserva la que ya había
  var fila = st.cab.map(function (col, n) { return (prev && !(col in row)) ? prev[n] : dbACelda_(row[col]); });
  var o = dbFilaABase_(nombre, st.cab, fila); if (!o) return false;
  var k = o[pk], ser = JSON.stringify(o);
  if (st.orig[k] === ser) return false;
  if (i >= 0) st.rows[i] = fila; else st.rows.push(fila);
  st.orig[k] = ser; TOCADAS_[nombre] = 1;
  return true;
}
function quitaFila_(nombre, k) {
  var st = DB_[nombre], i = busca_(st, DB_DEF_[nombre].pk, k);
  if (i < 0) return false;
  st.rows.splice(i, 1); delete st.orig[k]; TOCADAS_[nombre] = 1;
  return true;
}
/* Pone en memoria los cambios de un lote ya calculado (al abrir la app con cosas sin enviar) */
function ponCambios_(cambios) {
  cambios.forEach(function (c) {
    var nombre = HOJA_DE_[c.t], pk = DB_DEF_[nombre].pk;
    if (c.n) c.n.forEach(function (r) { ponFila_(nombre, r); });
    else if (c.v) c.k.forEach(function (k) { if (busca_(DB_[nombre], pk, k) >= 0) { var r = Object.assign({}, c.v); r[pk] = k; ponFila_(nombre, r); } });
    else if (c.b) c.b.forEach(function (k) { quitaFila_(nombre, k); });
  });
}

/* ---------- La lista: la misma foto de siempre; «ver» = huella de los datos (si la página ya los tiene, no se repinta) ---------- */
function huella_(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + s.length.toString(36); }
function getData(ver) {
  var snap = foto_(), id = huella_(JSON.stringify(snap));
  if (ver && ver === id) return { igual: true, ver: id };
  snap.ver = id;
  return snap;
}
function nuevaVer_() { return ''; }           // la próxima getData dirá si hay algo nuevo

/* ---------- 📷 Fotos de los productos: al cajón público «compra-fotos» de Supabase ---------- */
var BUCKET_ = 'compra-fotos';
function bytes_(base64) {
  var bin = atob(String(base64 || '')), n = bin.length, u8 = new Uint8Array(n);
  for (var i = 0; i < n; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}
function subirFotoProducto(nombre, base64, mime) {
  mime = mime || 'image/jpeg';
  var ext = (mime.split('/')[1] || 'jpg').replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '');
  var ruta = 'productos/' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7) + '.' + ext;
  return SB.storage.from(BUCKET_).upload(ruta, new Blob([bytes_(base64)], { type: mime }), { contentType: mime, upsert: false }).then(function (r) {
    if (r && r.error) throw new Error('No se ha podido subir la foto: ' + r.error.message);
    return SB.storage.from(BUCKET_).getPublicUrl(ruta).data.publicUrl;
  });
}
/* Foto desde un enlace (imagen o página de una tienda): la trae la función «conocimientos» de Supabase */
function fotoProductoDeUrl(nombre, u) {
  u = String(u || '').trim(); if (!/^https?:/i.test(u)) u = 'https://' + u;
  if (/googleusercontent\.com\/d\//.test(u)) return u.replace(/=w\d+.*$/, '');
  return SB.functions.invoke('conocimientos', { body: { accion: 'imagen', url: u } }).then(function (r) {
    if (r.error) {
      var ctx = r.error.context;
      if (ctx && typeof ctx.json === 'function') return ctx.json().then(function (j) { throw new Error((j && j.error) || r.error.message); }, function () { throw new Error(r.error.message); });
      throw new Error(r.error.message || String(r.error));
    }
    if (r.data && r.data.error) throw new Error(r.data.error);
    if (!r.data || !r.data.resultado) throw new Error('No he encontrado ninguna foto en esa página');
    return r.data.resultado;
  });
}

/* ---------- La copia en el dispositivo (IndexedDB) ---------- */
var IDB_ = null;
function idb_() {
  if (IDB_) return IDB_;
  IDB_ = new Promise(function (ok) {
    if (typeof indexedDB === 'undefined') return ok(null);
    try {
      var r = indexedDB.open('lista-compra', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('tablas'); r.result.createObjectStore('pend'); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = r.onblocked = function () { ok(null); };      // sin copia: la app funciona igual, pero solo con conexión
    } catch (e) { ok(null); }
  });
  return IDB_;
}
function transaccion_(almacenes, modo, f) {
  return idb_().then(function (db) {
    if (!db) return null;
    return new Promise(function (ok) {
      try {
        var tx = db.transaction(almacenes, modo), sal = f(tx);
        tx.oncomplete = function () { ok(sal || true); };
        tx.onerror = tx.onabort = function () { ok(null); };
      } catch (e) { ok(null); }
    });
  });
}
function guardaPend_(lotes) {
  return transaccion_(['pend'], 'readwrite', function (tx) { lotes.forEach(function (l) { tx.objectStore('pend').put(l, l.id); }); });
}
var COPIA_T_ = null;
function guardaCopia_() { if (!COPIA_T_) COPIA_T_ = setTimeout(guardaCopiaYa_, 300); }
function guardaCopiaYa_() {
  clearTimeout(COPIA_T_); COPIA_T_ = null;
  var tablas = Object.keys(TOCADAS_), fuera = BORRA_; TOCADAS_ = {}; BORRA_ = [];
  if (!UID_ || (!tablas.length && !fuera.length)) return Promise.resolve();
  // las tablas y los lotes ya guardados, a la vez: nunca se quita un lote sin que la copia ya lo lleve dentro
  return transaccion_(['tablas', 'pend'], 'readwrite', function (tx) {
    tablas.forEach(function (n) { var st = DB_[n]; if (st) tx.objectStore('tablas').put({ uid: UID_, cab: st.cab, rows: st.rows, maxPos: st.maxPos, ver: VER_[DB_DEF_[n].tabla] || '' }, n); });
    fuera.forEach(function (id) { tx.objectStore('pend').delete(id); });
  });
}
/* Abre con lo guardado en el dispositivo. Devuelve true si estaba todo */
function abreCopia_(uid) {
  UID_ = uid;
  var T = {}, L = null;
  return transaccion_(['tablas', 'pend'], 'readonly', function (tx) {
    TODAS_.forEach(function (n) { tx.objectStore('tablas').get(n).onsuccess = function (e) { T[n] = e.target.result; }; });
    tx.objectStore('pend').getAll().onsuccess = function (e) { L = e.target.result; };
  }).then(function (bien) {
    if (!bien) return false;
    var hay = PEND_.map(function (l) { return l.id; });
    PEND_ = (L || []).filter(function (l) { return l.uid === uid && hay.indexOf(l.id) < 0; }).concat(PEND_)
      .sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    var completa = TODAS_.every(function (n) { return T[n] && T[n].uid === uid && JSON.stringify(T[n].cab) === JSON.stringify(DB_DEF_[n].cols); });
    if (!completa || CARGADA_) return CARGADA_;
    TODAS_.forEach(function (n) {
      var st = { cab: T[n].cab, rows: T[n].rows, orig: {}, maxPos: T[n].maxPos }, pk = DB_DEF_[n].pk;
      st.rows.forEach(function (f) { var o = dbFilaABase_(n, st.cab, f); if (o) st.orig[o[pk]] = JSON.stringify(o); });
      DB_[n] = st; if (T[n].ver) VER_[DB_DEF_[n].tabla] = T[n].ver;
    });
    PEND_.forEach(function (l) { ponCambios_(l.cambios); l.cambios.forEach(function (c) { delete VER_[c.t]; }); });
    CARGADA_ = true;
    return true;
  });
}
function olvida_() {
  DB_ = {}; VER_ = {}; TOCADAS_ = {}; PEND_ = []; CARGADA_ = CONECTADA_ = false; UID_ = '';     // lo pendiente se queda guardado: se enviará si vuelve a entrar la misma cuenta
  if (CANAL_) { CANAL_N_++; try { SB.removeChannel(CANAL_); } catch (e) {} CANAL_ = null; }
  return transaccion_(['tablas'], 'readwrite', function (tx) { tx.objectStore('tablas').clear(); });
}

/* ---------- Hablar con Supabase ---------- */
function errRed_(txt) { var e = new Error(txt); e.red = true; return e; }     // fallo pasajero: se guarda y se reintenta
function conTope_(p, ms, txt) { return new Promise(function (ok, ko) { var t = setTimeout(function () { ko(errRed_(txt)); }, ms); p.then(function (x) { clearTimeout(t); ok(x); }, function (e) { clearTimeout(t); ko(e); }); }); }
function token_() {
  return conTope_(SB.auth.getSession(), 12000, 'La conexión no responde').then(function (r) {
    var s = r && r.data && r.data.session;
    if (!s) throw errRed_('Sin sesión');
    return s.access_token;
  }, function (e) { throw errRed_(e && e.message); });
}
function rpc_(fn, cuerpo, repetida) {
  return token_().then(function (tk) {
    var txt = JSON.stringify(cuerpo), ctl = typeof AbortController === 'undefined' ? null : new AbortController();
    var o = { method: 'POST', headers: { apikey: CONF.key, Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json' }, body: txt };
    if (ctl) o.signal = ctl.signal;
    if (fn === 'compra_guardar' && txt.length < 15000) o.keepalive = true;      // termina de enviarse aunque se cierre la app
    var p = fetch(CONF.url + '/rest/v1/rpc/' + fn, o).then(function (r) { return r.text().then(function (t) { return { s: r.status, t: t }; }); });
    return conTope_(p, 15000, 'La conexión no responde').catch(function (e) { if (ctl) try { ctl.abort(); } catch (x) {} throw errRed_(e && e.message); });
  }).then(function (r) {
    if (r.s < 300) return JSON.parse(r.t || 'null');
    if (r.s === 401 && !repetida) return SB.auth.refreshSession().catch(function () {}).then(function () { return rpc_(fn, cuerpo, true); });
    var e = new Error('Base de datos ' + r.s + ': ' + r.t.slice(0, 300));
    e.choque = r.s === 409 && /choque/.test(r.t);
    e.red = r.s === 401 || r.s === 404 || r.s === 408 || r.s === 429 || r.s >= 500;
    throw e;
  });
}

var CARGADA_ = false, CONECTADA_ = false, OCUPADO_ = false, SINC_ = false, SOLO_ = false, TAPADO_ = false, SIN_RED_ = false, FALLOS_ = 0, REINTENTO_T_ = null;
var DURANTE_ = null;    // avisos de tiempo real que llegan mientras se baja la foto de los datos
var SNAP_T_ = 0;        // de cuándo es la última foto

function motor_() {
  if (OCUPADO_ || !CONECTADA_) return;
  if (!SINC_ && !PEND_.length) return avisaEstado_();
  OCUPADO_ = true; clearTimeout(REINTENTO_T_); avisaEstado_();
  (SINC_ || !CARGADA_ ? sincroniza_() : envia_()).then(function () {
    OCUPADO_ = false; SIN_RED_ = false; FALLOS_ = 0; motor_();
  }, function (e) {
    OCUPADO_ = false; DURANTE_ = null;
    if (e && e.sinAcceso) { CONECTADA_ = false; if (AVISOS_.sinAcceso) AVISOS_.sinAcceso(); return; }
    if (!e || !e.red) console.error(e);
    SIN_RED_ = true; SINC_ = true;            // al volver, primero lo fresco y encima lo pendiente
    REINTENTO_T_ = setTimeout(motor_, [1500, 3000, 6000, 12000][Math.min(FALLOS_++, 3)]);
    avisaEstado_();
  });
}
function sincroniza_() {
  SINC_ = false; DURANTE_ = [];
  return rpc_('compra_sync', { p_ver: VER_, p_lotes: PEND_.map(function (l) { return l.id; }) }).then(function (r) {
    if (!r || !r.familia) { var e = new Error('Sin acceso'); e.sinAcceso = true; throw e; }
    var evs = DURANTE_, hechos = {}, cambiadas = []; DURANTE_ = null;
    // si mientras tanto se ha tocado algo de una tabla que no viene, se pide otra vez (ya la pedirá entera)
    if (CARGADA_ && PEND_.some(function (l) { return l.cambios.some(function (c) { return !r.datos[c.t]; }); })) { SINC_ = true; return; }
    r.lotes.forEach(function (id) { hechos[id] = 1; });
    Object.keys(r.datos).forEach(function (t) {
      var n = HOJA_DE_[t]; dbMeter_(n, r.datos[t]); VER_[t] = r.ver[t]; TOCADAS_[n] = 1; cambiadas.push(n);
    });
    CARGADA_ = true; RECIENTES_ = []; SNAP_T_ = Date.parse(r.hora) || 0; FAMILIA_ = r.familia;
    // lo pendiente, otra vez encima de los datos frescos
    var quedan = [];
    PEND_.forEach(function (l) {
      if (hechos[l.id]) { BORRA_.push(l.id); return; }
      try { corre_(l); } catch (e) { l.cambios = []; }
      if (l.cambios.length) quedan.push(l); else BORRA_.push(l.id);
    });
    PEND_ = quedan;
    if (quedan.length) guardaPend_(quedan);
    evs.forEach(function (x) { aplicarCambio_(x[0], x[1]); });
    guardaCopia_();
    cambiadas.forEach(cambiado_);
    if (AVISOS_.lista) { var f = AVISOS_.lista; AVISOS_.lista = null; f(FAMILIA_); }
  });
}
function envia_() {
  var L = PEND_.slice(0, SOLO_ ? 1 : 100);
  var quita = function () { PEND_ = PEND_.filter(function (l) { return L.indexOf(l) < 0; }); L.forEach(function (l) { BORRA_.push(l.id); }); guardaCopia_(); };
  return rpc_('compra_guardar', { p_lotes: L.map(function (l) { return { id: l.id, c: (l.choques || 0) < 5 ? l.cambios : l.cambios.map(function (c) { c = Object.assign({}, c); delete c.a; delete c.u; return c; }) }; }) }).then(function (r) {
    var t = Date.parse(r.hora) || Date.now();
    RECIENTES_ = RECIENTES_.filter(function (x) { return x.t > t - 60000; });
    L.forEach(function (l) { RECIENTES_.push({ cambios: l.cambios, t: t }); });
    quita();
    if (!PEND_.length) SOLO_ = false;
    if (TAPADO_) { TAPADO_ = false; SINC_ = true; }
  }, function (e) {
    if (e.red) throw e;
    if (e.choque) { L.forEach(function (l) { l.choques = (l.choques || 0) + 1; }); SINC_ = true; return; }   // otro ha tocado lo mismo a la vez: lo fresco y encima lo mío
    if (L.length > 1) { SOLO_ = true; return; }         // la base de datos rechaza algo: se envían de uno en uno
    quita(); VER_ = {}; SINC_ = true;                   // el rechazado no se guarda: se vuelve a lo que hay en Supabase
    if (AVISOS_.fallo) AVISOS_.fallo(e);
  });
}
function pideSync_() { SINC_ = true; motor_(); }

function estado_() { return { pendientes: PEND_.length, sinRed: SIN_RED_, vivo: VIVO_ }; }
function avisaEstado_() { if (AVISOS_.estado) AVISOS_.estado(estado_()); }

/* ---------- Las funciones que llama la página (las mismas que usaba con Apps Script) ---------- */
var LEEN_ = ['preciosData', 'tiendasData'], CAMBIAN_ = ['getData', 'apply', 'preciosMarca', 'tiendaGuardar', 'tiendaBorrar'], DE_RED_ = ['subirFotoProducto', 'fotoProductoDeUrl'];
var API_ = {};
LEEN_.concat(CAMBIAN_, DE_RED_).forEach(function (fn) { API_[fn] = eval(fn); });

var LOTE_N_ = 0;
function idLote_(hora) { return hora.toString(36) + ('000' + (LOTE_N_++ % 46656).toString(36)).slice(-3) + '-' + Math.random().toString(36).slice(2, 8); }
/* Hace una operación en memoria y apunta en el lote qué ha cambiado */
function corre_(lote) {
  var previo = lote.fn === 'getData' ? null : dbFoto_(), r;
  conAlias_(lote); LOTE_ = lote;
  try { r = API_[lote.fn].apply(null, JSON.parse(JSON.stringify(lote.args))); lote.cambios = dbFlush_(); }
  catch (e) { if (previo) dbVuelve_(previo); throw e; }
  finally { LOTE_ = null; }
  return r;
}
function llamar_(fn, args) {
  if (!API_[fn]) throw new Error('La web no sabe hacer «' + fn + '»');
  if (CAMBIAN_.indexOf(fn) < 0) return API_[fn].apply(null, args);
  var lote = { hora: Date.now(), fn: fn, args: args, ids: {}, uid: UID_, cambios: [] }, r = corre_(lote);
  if (lote.cambios.length) {
    lote.id = idLote_(lote.hora);
    PEND_.push(lote); guardaPend_([lote]); guardaCopia_(); motor_();
  }
  return r;
}

/* ---------- Tiempo real: lo que guarda otro de casa (o Claude, o Cooking) entra solo ---------- */
/* Lo mío que aún no se ha guardado (o se guardó después de este aviso) se queda encima. null = lo he borrado yo */
function encima_(t, k, row, commit) {
  var L = RECIENTES_.filter(function (x) { return x.t > commit; }).concat(PEND_), o = row;
  for (var i = 0; i < L.length; i++) for (var j = 0; j < L[i].cambios.length; j++) {
    var c = L[i].cambios[j], v = null;
    if (c.t !== t) continue;
    if (c.b) { if (c.b.indexOf(k) >= 0) return null; }
    else if (c.v) { if (c.k.indexOf(k) >= 0) v = c.v; }
    else if (c.n) { var pk = DB_DEF_[HOJA_DE_[t]].pk; v = c.n.filter(function (x) { return x[pk] === k; })[0]; }
    if (v) {
      if (L[i].id && Object.keys(v).some(function (x) { return x in row && String(row[x] == null ? '' : row[x]) !== String(v[x] == null ? '' : v[x]); })) TAPADO_ = true;
      o = Object.assign({}, o, v);
    }
  }
  return o;
}
function aplicarCambio_(tabla, ev) {
  var nombre = HOJA_DE_[tabla]; if (!nombre || !DB_[nombre]) return false;
  var pk = DB_DEF_[nombre].pk, commit = Date.parse(ev.commit_timestamp || '') || Infinity;
  if (commit < SNAP_T_ - 500) return false;              // ya venía en la última foto
  delete VER_[tabla];
  if (ev.eventType === 'DELETE') return quitaFila_(nombre, String((ev.old || {})[pk]));
  var row = ev.new || {}, k = String(row[pk] == null ? '' : row[pk]).trim();
  row = encima_(tabla, k, row, commit);
  return row ? ponFila_(nombre, row) : false;
}
var CAMBIO_T_ = null, CAMBIOS_ = {};
function cambiado_(nombre) {
  CAMBIOS_[nombre] = 1;
  if (!CAMBIO_T_) CAMBIO_T_ = setTimeout(function () { var c = CAMBIOS_; CAMBIO_T_ = null; CAMBIOS_ = {}; if (AVISOS_.cambio) AVISOS_.cambio(c); }, 20);   // varios avisos seguidos: se pinta una vez
}
var CANAL_ = null, CANAL_N_ = 0, VIVO_ = false;
function escuchar_() {
  var viejo = CANAL_, n = ++CANAL_N_; VIVO_ = false;
  if (viejo) try { SB.removeChannel(viejo); } catch (e) {}
  var canal = CANAL_ = SB.channel('lista-compra-' + n + '-' + Math.random().toString(36).slice(2, 7));
  Object.keys(HOJA_DE_).forEach(function (t) {
    canal.on('postgres_changes', { event: '*', schema: 'public', table: t }, function (ev) {
      if (n !== CANAL_N_) return;
      if (DURANTE_) DURANTE_.push([t, ev]);
      if (aplicarCambio_(t, ev)) { cambiado_(HOJA_DE_[t]); guardaCopia_(); }
    });
  });
  // «system» avisa de cuándo empiezan de verdad a llegar los cambios: entonces se pide lo que haya podido escaparse
  canal.on('system', {}, function (m) { if (n === CANAL_N_ && m && m.extension === 'postgres_changes' && m.status === 'ok') { VIVO_ = true; pideSync_(); } });
  canal.subscribe(function (estado) {
    if (n !== CANAL_N_) return;
    if (estado === 'SUBSCRIBED') setTimeout(function () { if (n === CANAL_N_ && !VIVO_) { VIVO_ = true; pideSync_(); } }, 3000);
    else { VIVO_ = false; avisaEstado_(); }
  });
}
/* Red de seguridad: cada minuto se comprueba que no falte nada (o cada 8 s si el tiempo real está caído) */
function vigila_() {
  var ult = Date.now();
  setInterval(function () {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (Date.now() - ult < (VIVO_ ? 60000 : 8000)) return;
    ult = Date.now(); if (!SIN_RED_) pideSync_();
  }, 4000);
}

var AVISOS_ = {}, FAMILIA_ = '';
return {
  /* avisos: { cambio(tablas), estado(e), fallo(error), lista(familia), sinAcceso() } */
  iniciar: function (conf, sb, avisos) { Object.assign(CONF, conf); SB = sb; AVISOS_ = avisos || {}; },
  abrirCopia: abreCopia_,
  conectar: function (uid) { UID_ = uid; if (CONECTADA_) return; CONECTADA_ = true; pideSync_(); escuchar_(); vigila_(); },
  /* la app vuelve a la pantalla o vuelve la conexión: lo fresco ya, y el tiempo real de nuevo si ha podido morir */
  volver: function (msFuera) { if (!CONECTADA_) return; FALLOS_ = 0; if (msFuera > 20000 || !VIVO_) escuchar_(); pideSync_(); },
  llamar: function (fn, args) { try { return Promise.resolve(llamar_(fn, args || [])); } catch (e) { return Promise.reject(e); } },
  estado: estado_, olvidar: olvida_, guardaYa: guardaCopiaYa_,
  _prueba: { aplicarCambio: aplicarCambio_, DB: function () { return DB_; }, PEND: function () { return PEND_; }, sync: pideSync_ }
};
})();
