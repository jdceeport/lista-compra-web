/* ===================== Cambios para la web (sustituyen a las funciones de arriba) ===================== */

/* ---------- Siempre Supabase, con una copia de los datos en memoria ---------- */
function dbActivo_() { return true; }
function dbRecargar_() {}                     // la copia en memoria se mantiene al día sola (tiempo real)
function dbGuardar_() {}                      // se guarda al terminar cada operación
function dbLock_() { return { waitLock: function () {}, tryLock: function () { return true; }, hasLock: function () { return true; }, releaseLock: function () {} }; }
function dbCarga_(nombres) { nombres.forEach(function (n) { dbStore_(n); }); }
function dbStore_(nombre) {
  if (!DB_[nombre]) {
    if (!DB_DEF_[nombre]) throw new Error('No conozco la pestaña «' + nombre + '»');
    if (FILAS_[nombre]) { dbMeter_(nombre, FILAS_[nombre]); delete FILAS_[nombre]; }
    else throw new Error('FALTA:' + nombre);
  }
  return DB_[nombre];
}
/* Prepara (sin enviar todavía) lo que ha cambiado: filas nuevas (al final), cambiadas y borradas */
function dbFlush_() {
  Object.keys(DB_).forEach(function (nombre) {
    var st = DB_[nombre], def = DB_DEF_[nombre], pk = def.pk, ahora = {}, nuevas = [], cambiadas = [], vistos = {};
    st.rows.forEach(function (fila, i) {
      var o = dbFilaABase_(nombre, st.cab, fila);
      if (!o) return;
      // la copia en memoria queda como si se hubiera vuelto a leer de Supabase (como hace la app de Apps Script en cada llamada)
      st.rows[i] = st.cab.map(function (c) { return dbACelda_(o[c]); });
      var k = o[pk];
      if (vistos[k]) return;                  // clave repetida: vale la primera
      vistos[k] = 1;
      var ser = JSON.stringify(o);
      ahora[k] = ser;
      if (st.orig[k] === undefined) nuevas.push(Object.assign(o, { pos: ++st.maxPos }));
      else if (st.orig[k] !== ser) cambiadas.push(o);
    });
    var borrar = Object.keys(st.orig).filter(function (k) { return ahora[k] === undefined; });
    if (nuevas.length) SALIDA_.push({ tabla: def.tabla, tipo: 'upsert', pk: pk, filas: nuevas });
    if (cambiadas.length) SALIDA_.push({ tabla: def.tabla, tipo: 'upsert', pk: pk, filas: cambiadas });
    if (borrar.length) SALIDA_.push({ tabla: def.tabla, tipo: 'borrar', pk: pk, claves: borrar });
    st.orig = ahora;
  });
}

/* ---------- La lista: la misma foto de siempre; «ver» = huella de los datos (si el móvil ya los tiene, no se mandan) ---------- */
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

/* ---------- Cargar de Supabase ---------- */
function token_() {
  return SB.auth.getSession().then(function (r) {
    var s = r && r.data && r.data.session;
    if (!s) throw new Error('Se ha cerrado la sesión: vuelve a entrar');
    return s.access_token;
  });
}
function rest_(metodo, ruta, cuerpo, extra) {
  return token_().then(function (tk) {
    var h = Object.assign({ apikey: CONF.key, Authorization: 'Bearer ' + tk }, extra || {});
    var o = { method: metodo, headers: h };
    if (cuerpo !== undefined) { h['Content-Type'] = 'application/json'; o.body = JSON.stringify(cuerpo); }
    return fetch(CONF.url + '/rest/v1/' + ruta, o);
  }).then(function (r) {
    if (r.status >= 300) return r.text().then(function (t) { throw new Error('Base de datos ' + r.status + ': ' + t.slice(0, 300)); });
    return r.status === 204 ? '' : r.text();
  });
}
function bajarTabla_(nombre) {
  var def = DB_DEF_[nombre];
  function trozo(desde) {
    return rest_('GET', def.tabla + '?select=*&order=' + def.orden, undefined, { 'Range-Unit': 'items', Range: desde + '-' + (desde + 999) })
      .then(function (t) { return JSON.parse(t || '[]'); });
  }
  function resto(desde, acum) { return trozo(desde).then(function (L) { acum = acum.concat(L); return L.length === 1000 ? resto(desde + 1000, acum) : acum; }); }
  return resto(0, []).then(function (L) { FILAS_[nombre] = L; delete DB_[nombre]; });
}
var TODAS_ = Object.keys(DB_DEF_);   // las 6 tablas compra_*
function cargar_(fresco) {
  var faltan = TODAS_.filter(function (n) { return fresco || (!DB_[n] && !FILAS_[n]); });
  return Promise.all(faltan.map(bajarTabla_));
}
function recargarTodo_() { DB_ = {}; FILAS_ = {}; SALIDA_ = []; VIEJO_ = false; return cargar_(true); }

/* ---------- Guardar en Supabase lo preparado por dbFlush_ ---------- */
function enviar_() {
  var lista = SALIDA_; SALIDA_ = [];
  var p = Promise.resolve();
  lista.forEach(function (x) {
    if (x.tipo === 'upsert') {
      for (var i = 0; i < x.filas.length; i += 500) (function (trozo) {
        p = p.then(function () { return rest_('POST', x.tabla + '?on_conflict=' + x.pk, trozo, { Prefer: 'resolution=merge-duplicates,return=minimal' }); });
      })(x.filas.slice(i, i + 500));
    } else {
      for (var j = 0; j < x.claves.length; j += 50) (function (trozo) {
        var l = trozo.map(function (v) { return '"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; }).join(',');
        p = p.then(function () { return rest_('DELETE', x.tabla + '?' + x.pk + '=in.' + encodeURIComponent('(' + l + ')'), undefined, { Prefer: 'return=minimal' }); });
      })(x.claves.slice(j, j + 50));
    }
  });
  return p;
}

/* ---------- Las funciones que llama la página (las mismas que usaba con Apps Script) ---------- */
var PERMITIDAS_ = ['getData', 'apply', 'preciosData', 'preciosMarca', 'tiendasData', 'tiendaGuardar', 'tiendaBorrar', 'subirFotoProducto', 'fotoProductoDeUrl'];
var API_ = {};
PERMITIDAS_.forEach(function (fn) { API_[fn] = eval(fn); });

var COLA_ = Promise.resolve();
function enFila_(f) { var p = COLA_.then(f); COLA_ = p.catch(function () {}); return p; }

function ejecutar_(fn, args, reintento) {
  var f = API_[fn];
  if (!f) return Promise.reject(new Error('La web no sabe hacer «' + fn + '»'));
  var antes = VIEJO_ ? recargarTodo_() : Promise.resolve();
  return antes.then(function () { return cargar_(false); }).then(function () {
    var r, error = null;
    try { r = f.apply(null, args); } catch (e) { error = e; }
    if (error && /^FALTA:/.test(error.message) && !reintento) { SALIDA_ = []; VIEJO_ = true; return ejecutar_(fn, args, true); }
    var asincrono = r && typeof r.then === 'function';
    return (asincrono ? r : Promise.resolve(r)).then(function (x) { r = x; }, function (e) { error = error || e; }).then(function () {
      if (error) {
        // como en la app de Apps Script con Supabase: si algo falla a mitad, no se guarda nada
        SALIDA_ = []; VIEJO_ = true;
        throw error;
      }
      dbFlush_();
      return enviar_().then(function () { return r; }, function (e) {
        VIEJO_ = true;
        throw new Error('No se ha podido guardar: ' + (e && e.message ? e.message : e));
      });
    });
  });
}

/* ---------- Tiempo real: lo que guarda otro de casa (o Claude, o Cooking) entra solo ---------- */
var TABLA_A_HOJA_ = {};
function aplicarCambio_(tabla, ev) {
  var nombre = TABLA_A_HOJA_[tabla]; if (!nombre) return false;
  var st = DB_[nombre];
  if (!st) { if (FILAS_[nombre]) { dbStore_(nombre); st = DB_[nombre]; } else return false; }
  var def = DB_DEF_[nombre], pk = def.pk, c = st.cab.indexOf(pk);
  var busca = function (k) { for (var i = 0; i < st.rows.length; i++) if (String(st.rows[i][c]).trim() === k) return i; return -1; };
  if (ev.eventType === 'DELETE') {
    var kd = String((ev.old || {})[pk]); var id = busca(kd);
    if (id < 0) return false;
    st.rows.splice(id, 1); delete st.orig[kd]; return true;
  }
  var row = ev.new || {};
  if (Number(row.pos) > st.maxPos) st.maxPos = Number(row.pos);
  // ⚠️ Supabase no manda las columnas largas que no han cambiado (p. ej. notas de más de ~2 KB):
  // si una columna no viene en el aviso, se conserva la que ya teníamos (si no, la nota se quedaría vacía)
  var i0 = busca(String(row[pk] == null ? '' : row[pk]).trim()), prev = i0 >= 0 ? st.rows[i0] : null;
  var fila = st.cab.map(function (col, n) { return (prev && !(col in row)) ? prev[n] : dbACelda_(row[col]); });
  var o = dbFilaABase_(nombre, st.cab, fila); if (!o) return false;
  var k = o[pk], ser = JSON.stringify(o);
  if (st.orig[k] === ser) return false;      // es lo que acabamos de guardar nosotros
  var i = busca(k);
  if (i >= 0) st.rows[i] = fila; else st.rows.push(fila);
  st.orig[k] = ser;
  return true;
}
var CAMBIO_T_ = null;
function escuchar_() {
  TODAS_.forEach(function (n) { TABLA_A_HOJA_[DB_DEF_[n].tabla] = n; });
  var canal = SB.channel('lista-compra');
  Object.keys(TABLA_A_HOJA_).forEach(function (t) {
    canal.on('postgres_changes', { event: '*', schema: 'public', table: t }, function (ev) {
      enFila_(function () {
        if (aplicarCambio_(t, ev) && AL_CAMBIAR_) { clearTimeout(CAMBIO_T_); CAMBIO_T_ = setTimeout(AL_CAMBIAR_, 400); }
      });
    });
  });
  canal.subscribe(function (estado) { if (estado === 'CHANNEL_ERROR' || estado === 'TIMED_OUT') VIEJO_ = true; });
}

return {
  iniciar: function (conf, sb, alCambiar) { Object.assign(CONF, conf); SB = sb; AL_CAMBIAR_ = alCambiar; VIEJO_ = true; escuchar_(); },
  llamar: function (fn, args) { return enFila_(function () { return ejecutar_(fn, args || [], false); }); },
  viejo: function () { VIEJO_ = true; },
  _prueba: { aplicarCambio: aplicarCambio_, DB: function () { return DB_; } }
};
})();
