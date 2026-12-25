/* =====================================================================
 *  🛒 Lista de la compra · Nivel 2 — «el servidor dentro de la página»
 *
 *  Aquí corre en el navegador el MISMO código que la app de Apps Script (ListaDB.gs, Código.gs, PreciosMotor.gs
 *  y TiendasMotor.gs), pero en vez de pedir cada cosa a Google trabaja con una copia de los datos en memoria y
 *  guarda en Supabase solo lo que cambia. Quien entra lo decide Supabase (la familia, con mt_es_familia()).
 *  Este archivo lo genera build.js: no lo edites a mano.
 * ===================================================================== */
var SERVIDOR = (function () {

var CONF = { url: '', key: '' };
var SB = null;                 // cliente de supabase-js (sesión, tiempo real, archivos y funciones)

/* ---------------- Lo justo de Apps Script para que el código funcione aquí ---------------- */
var FMT_ = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
var Utilities = {
  formatDate: function (d, tz, fmt) {
    var p = {}; FMT_.formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    return fmt.replace(/'T'/g, 'T').replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
  },
  getUuid: function () { return (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function () { return Math.floor(Math.random() * 16).toString(16); }); },
  sleep: function () {}
};
var LockService = { getScriptLock: function () { return { waitLock: function () {}, tryLock: function () { return true; }, releaseLock: function () {}, hasLock: function () { return true; } }; } };
var CACHE_ = {};
var CacheService = { getScriptCache: function () { return {
  get: function (k) { return CACHE_[k] || null; }, put: function (k, v) { CACHE_[k] = v; }, remove: function (k) { delete CACHE_[k]; } }; } };
var PropertiesService = { getScriptProperties: function () { return {
  getProperty: function (k) { return k === 'USAR_SUPABASE' ? 'si' : null; }, setProperty: function () {}, deleteProperty: function () {} }; } };
var SpreadsheetApp = { getActive: function () { throw new Error('En la web no hay hojas de Google'); }, flush: function () {} };
var Session = { getScriptTimeZone: function () { return 'Europe/Madrid'; }, getActiveUser: function () { return { getEmail: function () { return ''; } }; } };
var UrlFetchApp = { fetch: function () { throw new Error('En la web esto lo hace Supabase'); }, fetchAll: function () { throw new Error('En la web esto lo hace Supabase'); } };
var HtmlService = {}, DriveApp = {};

/* ===================== ListaDB.gs, Código.gs, PreciosMotor.gs y TiendasMotor.gs (tal cual) ===================== */

/**
 * 🗄️ ListaDB.gs — la Lista de la compra con sus datos en Supabase (tablas compra_*).
 *
 * Este archivo «se hace pasar» por la hoja: libro_() devuelve la hoja de siempre o, con Supabase activo,
 * unas pestañas de mentira que leen y escriben en las tablas. Así el resto del código sigue igual.
 *
 * Activar / desactivar: Propiedades del script › USAR_SUPABASE = si   (vacío = la hoja, como antes)
 * Necesita también:      SUPABASE_URL  y  SUPABASE_KEY (la clave secreta del proyecto «mis-tareas»).
 *
 * Cómo funciona: al coger el bloqueo se traen las tablas frescas; al soltarlo se guarda en Supabase solo lo que ha cambiado.
 * Todo se guarda como texto; al leerlo, lo que parece un número vuelve como número, igual que hace la hoja.
 */
const DB_DEF_ = {};
const LISTA_DEF_ = {
  Productos: { pk: 'id', cols: ['id', 'lista', 'nombre', 'categoria', 'estado', 'cantidad', 'nota', 'veces', 'actualizado', 'por', 'supermercado', 'foto',
    'prioridad', 'congelado', 'bolsa', 'cajon', 'quien', 'cuando', 'stock', 'minimo', 'ideal', 'nivel', 'reponer'],
    ignora: (o) => !o.nombre },                                     // la app se salta las filas sin nombre
  Listas: { pk: 'id', cols: ['id', 'nombre', 'orden'], ignora: (o) => !o.id && !o.nombre },
  Precios: { pk: 'id', cols: ['id', 'fecha', 'super', 'tienda', 'texto_ticket', 'producto', 'marca', 'formato', 'cantidad', 'precio_ud', 'importe',
    'medida', 'unidad', 'precio_medida', 'ticket', 'nota'], ignora: (o) => !o.producto || !o.super },
  Tickets: { pk: 'id', cols: ['id', 'fecha', 'super', 'tienda', 'ticket', 'total', 'articulos', 'pago', 'descuentos', 'origen', 'nota'],
    ignora: (o) => !o.super || !o.total },
  Tiendas: { pk: 'id', cols: ['id', 'nombre', 'cadena', 'tipo', 'alias', 'dentro_de', 'direccion', 'poblacion', 'horario', 'telefono', 'que_compro',
    'valoracion', 'notas', 'habitual', 'maps'], ignora: (o) => !o.nombre },
  Marcas: { pk: 'producto', cols: ['producto', 'marca', 'nota'], ignora: () => true }   // sin producto la app no la usa
};
Object.keys(LISTA_DEF_).forEach(n => {
  const d = LISTA_DEF_[n];
  DB_DEF_[n] = { tabla: 'compra_' + n.toLowerCase(), pk: d.pk, cols: d.cols, ignora: d.ignora, orden: 'pos.asc.nullslast,' + d.pk + '.asc' };
});
const DB_TZ_ = 'Europe/Madrid';
const DB_PROP_ = 'USAR_SUPABASE';
let DB_ = {};            // pestañas cargadas en esta ejecución: { nombre: { cab, rows, orig, maxPos } }
let DB_ON_ = null;

/* ¿Usa la Lista Supabase? (se mira una vez por ejecución) */
function dbActivo_() {
  if (DB_ON_ === null) {
    try { DB_ON_ = String(PropertiesService.getScriptProperties().getProperty(DB_PROP_) || '').trim().toLowerCase() === 'si'; }
    catch (e) { DB_ON_ = false; }
  }
  return DB_ON_;
}

/* El «libro»: la hoja de siempre o, con Supabase, las tablas compra_* con forma de pestañas */
function libro_() {
  if (!dbActivo_()) return SpreadsheetApp.getActive();
  return {
    getId: () => 'supabase',
    getSheetByName: n => DB_DEF_[n] ? dbHoja_(n) : null,
    insertSheet: n => { if (!DB_DEF_[n]) throw new Error('No hay tabla en Supabase para «' + n + '»'); return dbHoja_(n); }
  };
}

/* ---------- conexión ---------- */
function dbConf_() {
  const p = PropertiesService.getScriptProperties();
  const url = String(p.getProperty('SUPABASE_URL') || '').trim().replace(/\/+$/, '');
  const key = String(p.getProperty('SUPABASE_KEY') || '').trim();
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/i.test(url) || !key) throw new Error('Supabase no está configurado: faltan SUPABASE_URL o SUPABASE_KEY en Propiedades del script');
  return { url: url, key: key };
}
function dbPet_(metodo, ruta, cuerpo, extra) {
  const c = dbConf_();
  const h = { apikey: c.key };
  if (/^eyJ/.test(c.key)) h.Authorization = 'Bearer ' + c.key;
  Object.assign(h, extra || {});
  const o = { url: c.url + '/rest/v1/' + ruta, method: metodo, muteHttpExceptions: true, headers: h };
  if (cuerpo !== undefined) { o.contentType = 'application/json'; o.payload = JSON.stringify(cuerpo); }
  return o;
}
function dbComprueba_(r, que) {
  const code = r.getResponseCode();
  if (code >= 300) throw new Error('Base de datos (' + que + '): ' + code + ' ' + r.getContentText().slice(0, 300));
  return r;
}

/* ---------- de la base de datos a «celdas» (como las devolvería la hoja) y al revés ---------- */
function dbACelda_(v) {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /^-?\d+(\.\d+)?$/.test(s) && String(Number(s)) === s ? Number(s) : s;   // «1.50» o «007» siguen siendo texto, como en la hoja
}
function dbABase_(v) {
  if (v === '' || v === null || v === undefined) return null;
  if (Object.prototype.toString.call(v) === '[object Date]') {
    const hora = Utilities.formatDate(v, DB_TZ_, 'HH:mm:ss');
    return Utilities.formatDate(v, DB_TZ_, 'yyyy-MM-dd') + (hora === '00:00:00' ? '' : ' ' + hora);
  }
  if (typeof v === 'string' && v.charAt(0) === "'") return v.slice(1) === '' ? null : v.slice(1);   // ' delante = «texto tal cual» en la hoja
  return String(v);
}
/* Una fila de «celdas» → objeto para la base de datos (null si la fila está vacía o le falta la clave) */
function dbFilaABase_(nombre, cab, fila) {
  const def = DB_DEF_[nombre], o = {};
  let algo = false;
  cab.forEach((c, i) => { const v = fila[i]; if (v !== '' && v !== null && v !== undefined) algo = true; o[c] = dbABase_(v); });
  if (!algo) return null;
  if (o[def.pk] === null || String(o[def.pk]).trim() === '') return null;
  o[def.pk] = String(o[def.pk]).trim();
  return o;
}

/* ---------- cargar ---------- */
function dbPeticionCarga_(nombre, desde) {
  const def = DB_DEF_[nombre];
  return dbPet_('GET', def.tabla + '?select=*&order=' + def.orden, undefined, { 'Range-Unit': 'items', Range: desde + '-' + (desde + 999) });
}
function dbMeter_(nombre, filasBase) {
  const def = DB_DEF_[nombre], cab = def.cols.slice();
  const st = { cab: cab, rows: [], orig: {}, maxPos: 1 };
  (filasBase || []).forEach(r => {
    const fila = cab.map(c => dbACelda_(r[c]));
    st.rows.push(fila);
    if (Number(r.pos) > st.maxPos) st.maxPos = Number(r.pos);
    const o = dbFilaABase_(nombre, cab, fila);
    if (o) st.orig[o[def.pk]] = JSON.stringify(o);
  });
  DB_[nombre] = st;
}
/* Trae de Supabase las tablas que falten (todas a la vez, en paralelo) */
function dbCarga_(nombres) {
  let pend = nombres.filter(n => !DB_[n] && DB_DEF_[n]).map(n => ({ n: n, desde: 0, filas: [] }));
  while (pend.length) {
    const rs = UrlFetchApp.fetchAll(pend.map(p => dbPeticionCarga_(p.n, p.desde)));
    const sigue = [];
    rs.forEach((r, i) => {
      const p = pend[i];
      dbComprueba_(r, 'leer ' + p.n);
      const L = JSON.parse(r.getContentText() || '[]');
      p.filas = p.filas.concat(L);
      if (L.length === 1000) { p.desde += 1000; sigue.push(p); } else dbMeter_(p.n, p.filas);
    });
    pend = sigue;
  }
}
function dbStore_(nombre) {
  if (!DB_[nombre]) dbCarga_(Object.keys(DB_DEF_));   // la primera vez se trae todo de una vez (6 tablas en paralelo)
  if (!DB_[nombre]) throw new Error('No conozco la pestaña «' + nombre + '»');
  return DB_[nombre];
}
/* Olvida lo cargado (la siguiente lectura vuelve a traerlo fresco de Supabase). Antes guarda lo pendiente. */
function dbRecargar_() { if (!dbActivo_()) return; dbFlush_(); DB_ = {}; }
/* Guarda lo pendiente (para las funciones que escriben sin bloqueo, como la importación de tickets) */
function dbGuardar_() { if (dbActivo_()) dbFlush_(); }

/* ---------- guardar: solo lo que ha cambiado ---------- */
function dbFlush_() {
  Object.keys(DB_).forEach(nombre => {
    const st = DB_[nombre], def = DB_DEF_[nombre], pk = def.pk;
    const ahora = {}, cambiadas = [], nuevas = [], vistos = {};
    st.rows.forEach(fila => {
      const o = dbFilaABase_(nombre, st.cab, fila);
      if (!o) return;
      const k = o[pk];
      if (vistos[k]) return;            // clave repetida: vale la primera
      vistos[k] = 1;
      const ser = JSON.stringify(o);
      ahora[k] = ser;
      if (st.orig[k] === undefined) nuevas.push(Object.assign(o, { pos: ++st.maxPos }));   // las nuevas van al final, como en la hoja
      else if (st.orig[k] !== ser) cambiadas.push(o);
    });
    const borrar = Object.keys(st.orig).filter(k => ahora[k] === undefined);
    [nuevas, cambiadas].forEach(L => {
      for (let i = 0; i < L.length; i += 500) {
        const p = dbPet_('POST', def.tabla + '?on_conflict=' + pk, L.slice(i, i + 500), { Prefer: 'resolution=merge-duplicates,return=minimal' });
        dbComprueba_(UrlFetchApp.fetch(p.url, p), 'guardar ' + nombre);
      }
    });
    for (let i = 0; i < borrar.length; i += 50) {
      const lista = borrar.slice(i, i + 50).map(v => '"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"').join(',');
      const p = dbPet_('DELETE', def.tabla + '?' + pk + '=in.' + encodeURIComponent('(' + lista + ')'), undefined, { Prefer: 'return=minimal' });
      dbComprueba_(UrlFetchApp.fetch(p.url, p), 'borrar ' + nombre);
    }
    st.orig = ahora;
  });
}

/* Lo que se escribe en una celda, como lo guardaría la hoja: un ' delante significa «texto tal cual» y no se guarda */
function dbEscrito_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string' && v.charAt(0) === "'") return v.slice(1);
  return v;
}
/* Lo que se ve en la celda (getDisplayValues): la hoja está en español, así que los decimales van con coma */
function dbMostrado_(v) {
  if (v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, DB_TZ_, 'yyyy-MM-dd');
  if (typeof v === 'number') return String(v).replace('.', ',');
  return String(v);
}
/* ---------- la «pestaña» y sus «rangos» (lo justo que usa el código) ---------- */
function dbUltima_(st) { let n = st.rows.length; while (n > 0 && st.rows[n - 1].every(v => v === '' || v === null || v === undefined)) n--; return n; }
function dbHoja_(nombre) {
  const S = () => dbStore_(nombre);
  const asegura = (fila) => { const st = S(); while (st.rows.length < fila - 1) st.rows.push(st.cab.map(() => '')); };
  const hoja = {
    __db: true,
    getName: () => nombre,
    getLastRow: () => dbUltima_(S()) + 1,
    getLastColumn: () => S().cab.length,
    getMaxRows: () => S().rows.length + 1000,
    getMaxColumns: () => S().cab.length,
    getDataRange: () => dbRango_(nombre, 1, 1, dbUltima_(S()) + 1, S().cab.length, asegura),
    getRange: (f, c, nf, nc) => {
      if (typeof f === 'string') return dbRango_(nombre, 1, 1, 1, 1, asegura);   // notación A1: solo se usa para formatos
      return dbRango_(nombre, f, c, nf || 1, nc || 1, asegura);
    },
    appendRow: (vals) => { const st = S(), n = dbUltima_(st); asegura(n + 2); st.rows[n] = st.cab.map((_, i) => dbEscrito_(vals[i])); return hoja; },
    deleteRow: (f) => { if (f >= 2) S().rows.splice(f - 2, 1); return hoja; },
    deleteRows: (f, n) => { if (f >= 2) S().rows.splice(f - 2, n); return hoja; },
    setFrozenRows: () => hoja, insertColumnsAfter: () => hoja, setTabColor: () => hoja
  };
  return hoja;
}
function dbRango_(nombre, f, c, nf, nc, asegura) {
  const S = () => dbStore_(nombre);
  const celda = (r, k) => {
    const st = S();
    if (r === 1) return st.cab[k - 1] === undefined ? '' : st.cab[k - 1];
    const fila = st.rows[r - 2];
    return fila && fila[k - 1] !== undefined ? fila[k - 1] : '';
  };
  const pon = (r, k, v) => {
    if (r < 2) return;                       // la cabecera no se toca
    const st = S();
    if (k > st.cab.length) return;           // columnas que la base de datos no tiene
    asegura(r);
    st.rows[r - 2][k - 1] = dbEscrito_(v);
  };
  const tabla = (fn) => { const out = []; for (let i = 0; i < nf; i++) { const fila = []; for (let j = 0; j < nc; j++) fila.push(fn(celda(f + i, c + j))); out.push(fila); } return out; };
  const rango = {
    getValues: () => tabla(x => x),
    getDisplayValues: () => tabla(dbMostrado_),
    getValue: () => celda(f, c),
    setValues: (vals) => { vals.forEach((fila, i) => fila.forEach((v, j) => pon(f + i, c + j, v))); return rango; },
    setValue: (v) => { for (let i = 0; i < nf; i++) for (let j = 0; j < nc; j++) pon(f + i, c + j, v); return rango; },
    clearContent: () => { for (let i = 0; i < nf; i++) for (let j = 0; j < nc; j++) if (f + i >= 2 && f + i - 2 < S().rows.length) pon(f + i, c + j, ''); return rango; },
    getRow: () => f, getColumn: () => c, getNumRows: () => nf, getNumColumns: () => nc
  };
  // formatos, colores, negritas…: no significan nada en la base de datos
  return new Proxy(rango, { get(t, k) { if (k in t) return t[k]; return function () { return rango; }; } });
}

/* Bloqueo que, con Supabase, trae los datos frescos al cogerlo y guarda los cambios al soltarlo */
function dbLock_() {
  const l = LockService.getScriptLock();
  if (!dbActivo_()) return l;
  return {
    waitLock: ms => { l.waitLock(ms); dbRecargar_(); },
    tryLock: ms => { const ok = l.tryLock(ms); if (ok) dbRecargar_(); return ok; },
    hasLock: () => l.hasLock(),
    releaseLock: () => { try { dbFlush_(); } finally { l.releaseLock(); } }
  };
}

/* ▶ Ejecutar a mano para comprobar: carga todo de Supabase y dice cuántas filas hay de cada cosa */
function probarBaseDatos() {
  if (!dbActivo_()) { console.log('USAR_SUPABASE no está en «si»: la app usa la hoja'); return; }
  const t0 = Date.now();
  dbCarga_(Object.keys(DB_DEF_));
  const txt = '🗄️ Supabase cargado en ' + (Date.now() - t0) + ' ms\n' + Object.keys(DB_DEF_).map(n => '  ' + n + ': ' + dbUltima_(DB_[n]) + ' filas').join('\n');
  console.log(txt);
  return txt;
}

/**
 * Lista de la compra — motor (Google Apps Script)
 * Los datos viven en esta misma hoja de cálculo:
 *  - Pestaña "Productos": id | lista | nombre | categoria | estado | cantidad | nota | veces | actualizado | por | supermercado | foto | prioridad | congelado | bolsa | cajon | quien | cuando
 *  - Pestaña "Listas": id | nombre | orden
 *  - Pestaña "Precios": líneas de los tickets (la usa PreciosMotor.gs)
 *  - Pestaña "Tiendas": los sitios donde compras, con dirección, alias, valoración… (la usa TiendasMotor.gs)
 * estado: "lista" (pendiente), "tachado" (en el carro) o "historial" (no está en la lista).
 * prioridad: "urgente" (punto rojo), "normal" (ámbar) o "sinprisa" (verde). Vacío = normal
 *            (y urgente si el producto está en la categoría "AA lo más urgente").
 * congelado: fecha (aaaa-mm-dd) en que se metió en el congelador. Solo la usan los productos de la lista del congelador;
 *            se pone sola con el día de hoy al añadir algo a esa lista y se puede cambiar en la ficha.
 * bolsa: número de la etiqueta de la bolsa (1, 2, 3…). Al meter algo en el congelador se le da el primer número libre;
 *        al sacarlo (pasa a «historial») el número queda libre otra vez.
 * cajon: cajón del congelador (Pescado, Carne, Verduras…). Se queda guardado para la próxima vez.
 * quien: quién lo apuntó en la lista (JD, Toñi, Alba, Sofía… o Claude). Se pone al añadirlo o al volver a pedirlo
 *        cuando ya estaba tachado o en el historial; si alguien lo pide otra vez mientras sigue pendiente, se queda el primero.
 * cuando: momento en que lo apuntó (milisegundos).
 * 🛡️ Stock de seguridad (solo en la lista de la Despensa):
 *   stock  = cuántos hay en casa · minimo = stock de seguridad · ideal = cuántos quieres tener después de comprar
 *   nivel  = semáforo puesto a mano: "poco" (🟠 queda poco) o "nada" (🔴 se acabó); vacío = se calcula con los números
 *   Cuando stock <= minimo (o se marca 🟠/🔴) el producto entra solo en la lista de la compra, en la tienda donde sale más barato,
 *   con la cantidad que falta hasta «ideal». En la lista de la compra queda reponer = id del producto de la Despensa.
 *   Al tacharlo en la lista de la compra, se suma lo comprado al stock de la Despensa (y se resta si se destacha).
 * por: quién hizo el último cambio (tachar, editar…).
 */

const HOJA_PRODUCTOS = 'Productos';
const HOJA_LISTAS = 'Listas';
const COLS = ['id', 'lista', 'nombre', 'categoria', 'estado', 'cantidad', 'nota', 'veces', 'actualizado', 'por', 'supermercado', 'foto', 'prioridad', 'congelado', 'bolsa', 'cajon', 'quien', 'cuando', 'stock', 'minimo', 'ideal', 'nivel', 'reponer'];
const PRIORIDADES = ['urgente', 'normal', 'sinprisa'];
// Tiendas que se reconocen al escribir "leche de cabra del mercadona". Se suman las que ya haya en la hoja.
const SUPERS = ['Mercadona', 'Aldi', 'Supercor', 'Family Cash', 'Coalimar', 'Supercosto', 'Lidl', 'Carrefour', 'Consum'];
const CATS = ['AA lo más urgente', 'Frutas y verduras', 'Carnicería', 'Pescadería', 'Charcutería y quesos', 'Lácteos', 'Panadería', 'Abarrotes', 'Congelados', 'Bebidas', 'Limpieza', 'Higiene', 'Hogar', 'Sin categoría'];

function doGet() {
  // Index + el comparador de precios (Precios.html se engancha solo a la app)
  const html = HtmlService.createHtmlOutputFromFile('Index').getContent();
  let extra = HtmlService.createHtmlOutputFromFile('Precios').getContent();
  try { extra += HtmlService.createHtmlOutputFromFile('Fotos').getContent(); } catch (e) { }   // fotos de los productos
  try { extra += HtmlService.createHtmlOutputFromFile('Tiendas').getContent(); } catch (e) { } // 🏪 tiendas donde compras
  const i = html.lastIndexOf('</body>');
  return HtmlService.createHtmlOutput(i >= 0 ? html.slice(0, i) + extra + html.slice(i) : html + extra)
    .setTitle('Lista de la compra')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1')
    .addMetaTag('mobile-web-app-capable', 'yes')
    .addMetaTag('apple-mobile-web-app-capable', 'yes');
}

/* ---------- utilidades ---------- */
function norm_(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim(); }
/* clave = lista|nombre: la web la usa para que, al repetir una operación hecha sin conexión, cada producto conserve su id */
function nuevoId_(clave) { return 'p' + Utilities.getUuid().replace(/-/g, '').slice(0, 7); }
function mismoId_(clave, id) { }                 // (web) ese producto ya existía con este id
function ahoraMs_() { return Date.now(); }       // (web) la hora en que se hizo la operación
const claveId_ = (lista, nombre) => lista + '|' + norm_(nombre);
function quien_() {
  try { return Session.getActiveUser().getEmail() || ''; } catch (e) { return ''; }
}
function hojas_() {
  const ss = libro_();
  return { it: ss.getSheetByName(HOJA_PRODUCTOS), li: ss.getSheetByName(HOJA_LISTAS) };
}
function conBloqueo_(fn) {
  const lock = dbLock_();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}
function leerListas_(sh) {
  const n = sh.getLastRow() - 1;
  if (n < 1) return [{ id: 'super', nombre: 'Lista Super', orden: 0 }];
  return sh.getRange(2, 1, n, 3).getValues()
    .filter(r => String(r[0]).trim() || String(r[1]).trim())
    .map((r, i) => ({ fila: i + 2, id: String(r[0]).trim() || slug_(r[1]), nombre: String(r[1] || r[0]), orden: Number(r[2]) || 0 }))
    .sort((a, b) => a.orden - b.orden);
}
function hoyStr_() { return Utilities.formatDate(new Date(), 'Europe/Madrid', 'yyyy-MM-dd'); }
function fechaStr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Europe/Madrid', 'yyyy-MM-dd');
  const s = String(v || '').trim(), m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}
/* ¿Es la lista del congelador? (por su id o por su nombre) */
function esCongelador_(listaId, listas) {
  if (norm_(listaId).indexOf('congel') >= 0) return true;
  const l = (listas || []).find(x => x.id === listaId);
  return !!(l && norm_(l.nombre).indexOf('congel') >= 0);
}
/* cajón por defecto según la categoría del producto */
const CAJON_DE = { 'Pescadería': 'Pescado', 'Carnicería': 'Carne', 'Frutas y verduras': 'Verduras', 'Panadería': 'Pan y masas', 'Charcutería y quesos': 'Otros', 'Lácteos': 'Otros' };
/* primer número de bolsa libre en el congelador */
function bolsaLibre_(items, lista, menos) {
  const usados = {};
  items.forEach(x => { if (x.lista === lista && x.estado !== 'historial' && x.bolsa && x !== menos) usados[x.bolsa] = 1; });
  let n = 1; while (usados[n]) n++;
  return n;
}
/* 🛡️ ¿Es la lista de la Despensa? Y la lista donde se apunta lo que hay que comprar */
function esDespensa_(listaId, listas) {
  const l = (listas || []).find(x => x.id === listaId);
  return norm_(listaId + ' ' + (l ? l.nombre : '')).indexOf('despensa') >= 0;
}
function listaCompra_(listas) {
  const l = listas.find(x => x.id === 'super') || listas.find(x => /super|compra/.test(norm_(x.nombre + ' ' + x.id)))
    || listas.find(x => !esDespensa_(x.id, listas) && !esCongelador_(x.id, listas)) || listas[0];
  return l ? l.id : 'super';
}
const numStk_ = v => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? '' : Math.max(0, Math.round(Number(v) * 100) / 100);
/* ¿hay que reponerlo? (semáforo puesto a mano o por debajo/en el mínimo) */
function faltaStock_(d) {
  if (d.nivel === 'poco' || d.nivel === 'nada') return true;
  return d.minimo !== '' && d.stock !== '' && d.stock <= d.minimo;
}
/* cuántos comprar: hasta la cantidad ideal (o uno más que el mínimo) */
function cuantosReponer_(d) {
  if (d.stock === '') return 1;
  const obj = d.ideal !== '' ? d.ideal : (d.minimo !== '' ? d.minimo + 1 : d.stock + 1);
  return Math.max(1, Math.ceil(obj - d.stock));
}
function slug_(s) { return norm_(s).replace(/[^a-z0-9]+/g, '') || ('l' + Date.now().toString(36)); }

/** Asegura que la hoja tenga las columnas "foto" y "prioridad" (las añade si faltan) */
let COLS_OK_ = null, HUBO_CAMBIOS_ = false, RAW_ = null;
function asegurarColumnas_(sh) {
  const kc = 'cols_ok_' + COLS.length;
  if (COLS_OK_ === null) { try { COLS_OK_ = CacheService.getScriptCache().get(kc) === '1'; } catch (e) { COLS_OK_ = false; } }
  if (COLS_OK_) return;
  asegurarColumnas2_(sh);
  try { CacheService.getScriptCache().put(kc, '1', 21600); COLS_OK_ = true; } catch (e) {}
}
function asegurarColumnas2_(sh) {
  if (sh.getMaxColumns() < COLS.length) sh.insertColumnsAfter(sh.getMaxColumns(), COLS.length - sh.getMaxColumns());
  const cab = sh.getRange(1, 1, 1, COLS.length).getValues()[0];
  let cambia = false;
  for (let i = 11; i < COLS.length; i++) { if (String(cab[i]) !== COLS[i]) { cab[i] = COLS[i]; cambia = true; } }
  if (cambia) sh.getRange(1, 1, 1, COLS.length).setValues([cab]);
}

/** Lee productos y repara filas escritas a mano (o por Claude) sin id, con la lista por nombre, etc. */
function leerProductos_(sh, listas, sinEscribir) {
  asegurarColumnas_(sh);
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  const rango = sh.getRange(2, 1, n, COLS.length);
  const v = rango.getValues();
  const porNombre = {};
  listas.forEach(l => { porNombre[norm_(l.nombre)] = l.id; porNombre[norm_(l.id)] = l.id; });
  let cambios = false;
  const items = [];
  v.forEach((r, i) => {
    const nombre = String(r[2]).trim();
    if (!nombre) return;
    let id = String(r[0]).trim();
    if (!id) { id = nuevoId_(claveId_(r[1], nombre)); r[0] = id; cambios = true; }
    let lista = porNombre[norm_(r[1])] || 'super';
    if (r[1] !== lista) { r[1] = lista; cambios = true; }
    let estado = norm_(r[4]);
    if (['lista', 'tachado', 'historial'].indexOf(estado) < 0) estado = 'lista';
    if (r[4] !== estado) { r[4] = estado; cambios = true; }
    const cat = CATS.indexOf(String(r[3])) >= 0 ? String(r[3]) : 'Sin categoría';
    if (r[3] !== cat) { r[3] = cat; cambios = true; }
    if (!r[5]) { r[5] = 1; cambios = true; }
    if (!r[7]) { r[7] = 1; cambios = true; }
    if (!r[8]) { r[8] = Date.now(); cambios = true; }
    const pri = norm_(r[12]).replace(/\s+/g, '');
    items.push({
      fila: i + 2, id: id, lista: lista, nombre: nombre, categoria: cat, estado: estado,
      cantidad: Number(r[5]) || 1, nota: String(r[6] || ''), veces: Number(r[7]) || 1,
      actualizado: r[8] instanceof Date ? r[8].getTime() : (Number(r[8]) || 0), por: String(r[9] || ''),
      supermercado: String(r[10] || '').trim(), foto: String(r[11] || '').trim(),
      prioridad: PRIORIDADES.indexOf(pri) >= 0 ? pri : '',
      congelado: fechaStr_(r[13]),
      bolsa: Number(r[14]) || '', cajon: String(r[15] || '').trim(),
      quien: String(r[16] || '').trim(), cuando: r[17] instanceof Date ? r[17].getTime() : (Number(r[17]) || 0),
      stock: numStk_(r[18]), minimo: numStk_(r[19]), ideal: numStk_(r[20]),
      nivel: ['poco', 'nada'].indexOf(norm_(r[21])) >= 0 ? norm_(r[21]) : '', reponer: String(r[22] || '').trim()
    });
  });
  HUBO_CAMBIOS_ = cambios;
  RAW_ = v;
  if (cambios && !sinEscribir) rango.setValues(v);
  return items;
}
function aFila_(it) { return [it.id, it.lista, it.nombre, it.categoria, it.estado, it.cantidad, it.nota, it.veces, it.actualizado, it.por, it.supermercado || '', it.foto || '', it.prioridad || '', it.congelado || '', it.bolsa || '', it.cajon || '', it.quien || '', it.cuando || '',
  it.stock === undefined ? '' : it.stock, it.minimo === undefined ? '' : it.minimo, it.ideal === undefined ? '' : it.ideal, it.nivel || '', it.reponer || '']; }
function limpiar_(it) { const o = Object.assign({}, it); delete o.fila; return o; }
function foto_(sinEscribir) {
  const h = hojas_();
  const listas = leerListas_(h.li);
  const items = leerProductos_(h.it, listas, sinEscribir);
  return snapDe_(listas, items);
}
function snapDe_(listas, items) {
  // tiendas: primero las de la pestaña "Tiendas" (por cadena), luego las de siempre y las que ya haya en los productos
  let tiendas = [], alias = {};
  try { tiendas = leerTiendas_(); alias = aliasTiendas_(tiendas); } catch (e) { }
  const supers = [];
  const meter = s => { s = String(s || '').trim(); if (s && !supers.some(x => norm_(x) === norm_(s))) supers.push(s); };
  tiendas.forEach(t => meter(t.etiqueta));
  SUPERS.forEach(meter);
  items.forEach(it => meter(it.supermercado));
  return {
    listas: listas.map(l => ({ id: l.id, nombre: l.nombre, orden: l.orden })), items: items.map(limpiar_), cats: CATS, supers: supers,
    tiendas: tiendas.map(limpiarTienda_), alias: alias
  };
}

/* ---------- API para la app ---------- */
/* Rendimiento: la app pregunta cada pocos segundos. Si no ha cambiado nada (misma «versión») se contesta al instante,
 * sin leer la hoja ni coger el bloqueo. La versión caduca al minuto, así lo que se escriba a mano en la hoja también llega. */
function nuevaVer_() { const v = Utilities.getUuid().slice(0, 8); try { CacheService.getScriptCache().put('ver', v, 60); } catch (e) {} return v; }
function getData(ver) {
  let v = null; try { v = CacheService.getScriptCache().get('ver'); } catch (e) {}
  if (ver && v && ver === v) return { igual: true, ver: v };
  let snap = foto_(true);                                   // lectura sin bloqueo
  if (HUBO_CAMBIOS_) { snap = conBloqueo_(function () { return foto_(); }); v = null; }   // filas escritas a mano: se arreglan con bloqueo
  snap.ver = v || nuevaVer_();
  return snap;
}

/**
 * ops: lista de operaciones, se aplican en orden:
 * {op:'add', lista, nombre}
 * {op:'set', id, campos:{nombre,categoria,estado,cantidad,nota,lista,supermercado,foto,prioridad}}
 * {op:'del', id}
 * {op:'limpiarTachados', lista, ids}  (ids: los que se veían tachados; sin ids, todos)
 * {op:'addLista', nombre} | {op:'renLista', id, nombre} | {op:'delLista', id}
 * persona: quién está usando la app (lo elige cada uno en su móvil). Si no llega, la cuenta de Google.
 */
function apply(ops, persona) {
  let snap = null;
  conBloqueo_(function () {
    const h = hojas_();
    let listas = leerListas_(h.li);
    const items = leerProductos_(h.it, listas);
    const yo = String(persona || '').trim() || quien_();
    const ahora = ahoraMs_();
    const sucios = {}; // id -> item a reescribir
    const borrar = []; // filas a borrar
    const porId = {};
    items.forEach(it => { porId[it.id] = it; });
    const ultima0 = h.it.getLastRow();
    const raw = RAW_;
    let siguienteFila = ultima0 + 1;

    function buscar(lista, nombre) {
      const k = norm_(nombre);
      return items.find(it => it.lista === lista && norm_(it.nombre) === k && borrar.indexOf(it.fila) < 0);
    }
    function tocar(it) { it.actualizado = ahora; it.por = yo; sucios[it.id] = it; }
    function apuntar(it) { it.quien = yo; it.cuando = ahora; }   // lo ha pedido esta persona
    const stockTocado = {};   // 🛡️ productos de la Despensa cuyo stock ha cambiado: se revisan al final
    const supRep = {};        // tienda más barata de cada uno (la calcula la app con el comparador de precios)
    /* producto de la Despensa que corresponde a uno de la lista de la compra (por el enlace o por el nombre) */
    function deDespensa(it) {
      if (esDespensa_(it.lista, listas)) return null;
      let d = it.reponer ? porId[it.reponer] : null;
      if (!d || !esDespensa_(d.lista, listas)) d = items.find(x => esDespensa_(x.lista, listas) && norm_(x.nombre) === norm_(it.nombre) && borrar.indexOf(x.fila) < 0);
      return d && (d.stock !== '' || d.minimo !== '' || d.nivel) ? d : null;
    }

    (ops || []).forEach(function (o) {
      if (o.op === 'add') {
        const nombre = String(o.nombre || '').trim();
        if (!nombre) return;
        const lista = o.lista || 'super';
        const sup = String(o.supermercado || '').trim();
        const it = buscar(lista, nombre);
        const cong = esCongelador_(lista, listas) ? (fechaStr_(o.congelado) || hoyStr_()) : '';
        if (it) {
          mismoId_(claveId_(lista, nombre), it.id);
          if (it.estado === 'lista' && !sup) it.cantidad = (it.cantidad || 1) + 1;
          else if (it.estado !== 'lista') { it.estado = 'lista'; it.cantidad = 1; it.veces = (it.veces || 0) + 1; if (cong) it.congelado = cong; apuntar(it); }
          if (!it.quien) apuntar(it);
          if (cong && !it.congelado) it.congelado = cong;
          if (cong && !it.bolsa) it.bolsa = bolsaLibre_(items, lista, it);
          if (cong && !it.cajon) it.cajon = CAJON_DE[it.categoria] || '';
          if (sup) it.supermercado = sup;
          tocar(it);
        } else {
          const otro = items.find(x => norm_(x.nombre) === norm_(nombre));
          const nuevo = { fila: siguienteFila++, id: nuevoId_(claveId_(lista, nombre)), lista: lista, nombre: nombre, categoria: otro ? otro.categoria : 'Sin categoría', estado: 'lista', cantidad: 1, nota: '', veces: 1, actualizado: ahora, por: yo, supermercado: sup, foto: otro ? otro.foto : '', prioridad: '', congelado: cong, bolsa: '', cajon: '', quien: yo, cuando: ahora };
          if (cong) { nuevo.bolsa = bolsaLibre_(items, lista); nuevo.cajon = (otro && otro.cajon) || CAJON_DE[nuevo.categoria] || ''; }
          items.push(nuevo); porId[nuevo.id] = nuevo; sucios[nuevo.id] = nuevo;
        }
      } else if (o.op === 'set') {
        const it = porId[o.id]; if (!it) return;
        const c = Object.assign({}, o.campos), antes = it.estado;
        if (o.sumar !== undefined && it.stock !== '') c.stock = it.stock + (Number(o.sumar) || 0);   // «−» y «+» de la Despensa: suman, no pisan lo que haya puesto otro
        ['nombre', 'categoria', 'estado', 'nota', 'lista', 'supermercado', 'foto'].forEach(k => { if (c[k] !== undefined) it[k] = String(c[k]); });
        if (c.prioridad !== undefined) it.prioridad = PRIORIDADES.indexOf(String(c.prioridad)) >= 0 ? String(c.prioridad) : '';
        if (c.cantidad !== undefined) it.cantidad = Math.max(1, Number(c.cantidad) || 1);
        if (c.estado === 'lista' && c.sumarVez) it.veces = (it.veces || 0) + 1;
        if (c.congelado !== undefined) it.congelado = fechaStr_(c.congelado);
        if (c.cajon !== undefined) it.cajon = String(c.cajon).trim();
        if (c.bolsa !== undefined) it.bolsa = Number(c.bolsa) || '';
        // 🛡️ stock de la Despensa
        ['stock', 'minimo', 'ideal'].forEach(k => { if (c[k] !== undefined) it[k] = numStk_(c[k]); });
        if (c.nivel !== undefined) it.nivel = ['poco', 'nada'].indexOf(String(c.nivel)) >= 0 ? String(c.nivel) : '';
        if (esDespensa_(it.lista, listas) && ['stock', 'minimo', 'ideal', 'nivel'].some(k => c[k] !== undefined)) {
          stockTocado[it.id] = it; if (o.supRep !== undefined) supRep[it.id] = String(o.supRep || '');
        }
        // 🛒 comprado: al tacharlo en la lista de la compra se suma a la Despensa (y se resta si se destacha)
        if (c.estado !== undefined && antes !== it.estado && (antes === 'tachado' || it.estado === 'tachado')) {
          const d = deDespensa(it);
          if (d) {
            const n = Number(it.cantidad) || 1;
            if (it.estado === 'tachado') { if (d.stock !== '') d.stock = Math.round((d.stock + n) * 100) / 100; d.nivel = ''; }
            else if (antes === 'tachado' && d.stock !== '') d.stock = Math.max(0, Math.round((d.stock - n) * 100) / 100);
            tocar(d);
          }
        }
        if (esCongelador_(it.lista, listas)) {
          if (it.estado === 'historial') it.bolsa = '';                                   // sacado: el número queda libre
          else if (!it.bolsa && c.bolsa === undefined) it.bolsa = bolsaLibre_(items, it.lista, it);
          if (!it.cajon && c.cajon === undefined) it.cajon = CAJON_DE[it.categoria] || '';
        } else if (c.lista !== undefined) it.bolsa = '';
        if (it.estado === 'lista' && antes !== 'lista') apuntar(it);   // vuelto a pedir (estaba tachado o en el historial)
        else if (c.lista !== undefined && esCongelador_(it.lista, listas) && !it.congelado) it.congelado = hoyStr_();   // movido al congelador
        tocar(it);
      } else if (o.op === 'del') {
        const it = porId[o.id]; if (!it) return;
        borrar.push(it.fila); delete sucios[it.id];
      } else if (o.op === 'limpiarTachados') {
        items.forEach(it => { if (it.lista === o.lista && it.estado === 'tachado' && (!o.ids || o.ids.indexOf(it.id) >= 0)) { it.estado = 'historial'; it.cantidad = 1; it.bolsa = ''; tocar(it); } });
      } else if (o.op === 'addLista') {
        const nombre = String(o.nombre || '').trim(); if (!nombre) return;
        if (listas.some(l => norm_(l.nombre) === norm_(nombre))) return;
        let id = slug_(nombre);
        if (id === 'super' || listas.some(l => l.id === id)) id = 'l' + Date.now().toString(36);
        const orden = Math.max.apply(null, [0].concat(listas.map(l => l.orden))) + 1;
        h.li.appendRow([id, nombre, orden]);
        listas = leerListas_(h.li);
      } else if (o.op === 'renLista') {
        const l = listas.find(x => x.id === o.id);
        if (!l || !String(o.nombre || '').trim()) return;
        h.li.getRange(l.fila, 2).setValue(String(o.nombre).trim());
        listas = leerListas_(h.li);
      } else if (o.op === 'delLista') {
        if (listas.length <= 1) return;
        const l = listas.find(x => x.id === o.id); if (!l) return;
        items.forEach(it => { if (it.lista === l.id) { borrar.push(it.fila); delete sucios[it.id]; } });
        h.li.deleteRow(l.fila);
        listas = leerListas_(h.li);
      }
    });

    // 🛡️ reponer: lo que ha bajado del mínimo entra en la lista de la compra; lo que vuelve a haber sale de ella
    const destino = listaCompra_(listas);
    Object.keys(stockTocado).forEach(id => {
      const d = stockTocado[id];
      if (borrar.indexOf(d.fila) >= 0 || d.estado === 'historial') return;
      let it = items.find(x => x.lista === destino && borrar.indexOf(x.fila) < 0 && (x.reponer === d.id || norm_(x.nombre) === norm_(d.nombre)));
      if (faltaStock_(d)) {
        const n = cuantosReponer_(d), sup = supRep[d.id] || '';
        if (it) {
          mismoId_(claveId_(destino, d.nombre), it.id);
          if (it.estado !== 'lista') { it.estado = 'lista'; it.cantidad = n; it.veces = (it.veces || 0) + 1; apuntar(it); if (sup) it.supermercado = sup; }
          else if ((it.cantidad || 1) < n && it.reponer === d.id) it.cantidad = n;
          it.reponer = d.id; if (!it.supermercado && sup) it.supermercado = sup;
          tocar(it);
        } else {
          it = { fila: siguienteFila++, id: nuevoId_(claveId_(destino, d.nombre)), lista: destino, nombre: d.nombre, categoria: d.categoria, estado: 'lista', cantidad: n, nota: '', veces: 1, actualizado: ahora, por: yo,
            supermercado: sup, foto: d.foto || '', prioridad: '', congelado: '', bolsa: '', cajon: '', quien: yo, cuando: ahora, stock: '', minimo: '', ideal: '', nivel: '', reponer: d.id };
          items.push(it); porId[it.id] = it; sucios[it.id] = it;
        }
      } else if (it && it.estado === 'lista' && it.reponer === d.id) {
        it.estado = 'historial'; it.cantidad = 1; tocar(it);   // ya hay otra vez: no hace falta comprarlo
      }
    });

    // escribir cambios (las filas nuevas se añaden al final)
    const nuevos = [], viejos = [];
    Object.keys(sucios).forEach(id => { const it = sucios[id]; if (it.fila > ultima0) nuevos.push(it); else viejos.push(it); });
    if (viejos.length > 2 && raw) {
      // muchas filas: un solo bloque de la hoja en vez de una escritura por fila
      const porFila = {}; let min = 1e9, max = 0;
      viejos.forEach(it => { porFila[it.fila] = it; if (it.fila < min) min = it.fila; if (it.fila > max) max = it.fila; });
      const bloque = [];
      for (let f = min; f <= max; f++) bloque.push(porFila[f] ? aFila_(porFila[f]) : raw[f - 2].slice());
      h.it.getRange(min, 1, bloque.length, COLS.length).setValues(bloque);
    } else viejos.forEach(it => h.it.getRange(it.fila, 1, 1, COLS.length).setValues([aFila_(it)]));
    if (nuevos.length) {
      nuevos.sort((a, b) => a.fila - b.fila);
      h.it.getRange(ultima0 + 1, 1, nuevos.length, COLS.length).setValues(nuevos.map(aFila_));
    }
    // borrar de abajo arriba (los tramos seguidos de una vez)
    const filasBorrar = borrar.filter(f => f <= ultima0).sort((a, b) => b - a).filter((f, i, arr) => arr.indexOf(f) === i);
    for (let k = 0; k < filasBorrar.length;) {
      let j = k; while (j + 1 < filasBorrar.length && filasBorrar[j + 1] === filasBorrar[j] - 1) j++;
      h.it.deleteRows(filasBorrar[j], j - k + 1);
      k = j + 1;
    }
    SpreadsheetApp.flush();
    snap = snapDe_(listas, items.filter(it => borrar.indexOf(it.fila) < 0));   // la respuesta sale de lo que acabamos de escribir
  });
  snap.ver = nuevaVer_();
  return snap;
}

/* ---------- fotos de los productos (en Drive) ---------- */
function carpetaFotos_() {
  const p = PropertiesService.getScriptProperties(), id = p.getProperty('CARPETA_FOTOS');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { } }
  const f = DriveApp.createFolder('Lista de la compra - Fotos');
  p.setProperty('CARPETA_FOTOS', f.getId());
  return f;
}
function guardarFoto_(blob) {
  const f = carpetaFotos_().createFile(blob);
  try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) { }
  return 'https://lh3.googleusercontent.com/d/' + f.getId();
}
/** Sube la foto de un producto (base64) y devuelve su enlace */
function subirFotoProducto(nombre, base64, mime) {
  return guardarFoto_(Utilities.newBlob(Utilities.base64Decode(base64), mime || 'image/jpeg', (nombre || 'producto') + '.jpg'));
}
/** Trae la foto de un producto desde un enlace: imagen directa o la foto de la página (Mercadona, Amazon…) */
function fotoProductoDeUrl(nombre, u) {
  u = String(u || '').trim(); if (!/^https?:/i.test(u)) u = 'https://' + u;
  if (/googleusercontent\.com\/d\//.test(u)) return u.replace(/=w\d+.*$/, '');
  const op = { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131 Safari/537.36' } };
  let r = UrlFetchApp.fetch(u, op), ct = String(r.getHeaders()['Content-Type'] || r.getHeaders()['content-type'] || '');
  if (!/image/i.test(ct)) {
    const html = r.getContentText();
    const m = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*content=["']([^"']+)["']/i) ||
              html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i);
    if (!m) throw new Error('No he encontrado ninguna foto en esa página');
    r = UrlFetchApp.fetch(m[1].replace(/&amp;/g, '&'), op);
    ct = String(r.getHeaders()['Content-Type'] || r.getHeaders()['content-type'] || '');
    if (!/image/i.test(ct)) throw new Error('No he podido descargar la foto de esa página');
  }
  return guardarFoto_(r.getBlob().setName((nombre || 'producto') + '.' + ((ct.split('/')[1] || 'jpg').split(';')[0])));
}

/**
 * Lista de la compra — comparador de precios (servidor)
 * Pestaña "Precios": una fila por línea de ticket. La rellena Claude a partir de las fotos / PDF de los tickets.
 * id | fecha | super | tienda | texto_ticket | producto | marca | formato | cantidad | precio_ud | importe | medida | unidad | precio_medida | ticket | nota
 *  - producto: nombre genérico, el mismo que en la lista ("leche", "yogur griego"...)
 *  - medida + unidad: tamaño del envase (0,75 kg, 9 L, 40 ud) -> precio_medida = €/kg, €/L o €/ud
 * Pestaña "Tickets": id | fecha | super | tienda | ticket | total | ... (para el gasto por tienda del ranking)
 * Los nombres de las tiendas se pasan por la pestaña "Tiendas" (alias), así "Supercosto (Cash Costto)" cuenta como "Supercosto".
 * Las marcas fijas ("solo quiero Pascual") se guardan en las propiedades del script.
 */
const HOJA_PRECIOS = 'Precios';
const HOJA_TICKETS = 'Tickets';
const COLS_PRECIOS = ['id', 'fecha', 'super', 'tienda', 'texto_ticket', 'producto', 'marca', 'formato', 'cantidad', 'precio_ud', 'importe', 'medida', 'unidad', 'precio_medida', 'ticket', 'nota'];

function hojaPrecios_() {
  const ss = libro_();
  let sh = ss.getSheetByName(HOJA_PRECIOS);
  if (!sh) { sh = ss.insertSheet(HOJA_PRECIOS); sh.getRange(1, 1, 1, COLS_PRECIOS.length).setValues([COLS_PRECIOS]); sh.setFrozenRows(1); }
  return sh;
}
function numP_(v) {
  if (v === '' || v === null || v === undefined) return '';
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
  return isNaN(n) ? '' : n;
}
function fechaP_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Europe/Madrid', 'yyyy-MM-dd');
  const s = String(v || '').trim();
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return s.slice(0, 10);
}
/* ---------- Marcas preferidas: pestaña "Marcas" (producto | marca | nota) ----------
 * Las puedes poner tú desde la app (⭐ Marca) o Claude escribiendo en la hoja.
 * Si no hay marca para un producto, la app compara cualquier marca. */
const HOJA_MARCAS = 'Marcas';
function normM_(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); }
function hojaMarcas_() {
  const ss = libro_();
  let sh = ss.getSheetByName(HOJA_MARCAS);
  if (!sh) {
    sh = ss.insertSheet(HOJA_MARCAS);
    sh.getRange(1, 1, 1, 3).setValues([['producto', 'marca', 'nota']]).setFontWeight('bold'); sh.setFrozenRows(1);
    /* trae las marcas que ya tenías guardadas dentro de la app */
    let viejas = {};
    try { viejas = JSON.parse(PropertiesService.getScriptProperties().getProperty('marcas_fijas') || '{}'); } catch (e) { }
    const filas = Object.keys(viejas).map(k => [k, viejas[k], 'desde la app']);
    if (filas.length) sh.getRange(2, 1, filas.length, 3).setValues(filas);
  }
  return sh;
}
function marcasFijas_() {
  const sh = hojaMarcas_(), n = sh.getLastRow() - 1, m = {};
  if (n > 0) sh.getRange(2, 1, n, 2).getValues().forEach(r => { const k = normM_(r[0]), v = String(r[1] || '').trim(); if (k && v) m[k] = v; });
  return m;
}

/** Totales de los tickets (para el gasto por tienda del ranking y las compras de cada tienda)
 *  ticket = número del ticket: es el mismo que la columna «ticket» de Precios, así se sabe qué artículos lleva */
function ticketsData_(alias) {
  const sh = libro_().getSheetByName(HOJA_TICKETS);
  if (!sh) return [];
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  const nc = Math.max(6, Math.min(8, sh.getLastColumn()));
  return sh.getRange(2, 1, n, nc).getValues()
    .map(r => ({ id: String(r[0] || '').trim(), fecha: fechaP_(r[1]), super: canonP_(r[2], alias), tienda: String(r[3] || '').trim(),
      ticket: String(r[4] || '').trim(), total: numP_(r[5]), articulos: numP_(r[6]), pago: String(r[7] || '').trim() }))
    .filter(t => t.super && t.total !== '');
}
/** Nombre oficial de la tienda según la pestaña "Tiendas" (si existe TiendasMotor.gs) */
function canonP_(s, alias) {
  s = String(s || '').trim();
  try { return alias ? canonTienda_(s, alias) : s; } catch (e) { return s; }
}

/** Todo lo que necesita la pantalla de precios */
function preciosData() {
  const sh = hojaPrecios_();
  const n = sh.getLastRow() - 1;
  const filas = [];
  let alias = null;
  try { alias = aliasTiendas_(); } catch (e) { }   // "Carnes del Bierzo (en Supercosto)" -> "Carnes del Bierzo"
  if (n > 0) {
    sh.getRange(2, 1, n, COLS_PRECIOS.length).getValues().forEach(r => {
      const producto = String(r[5] || '').trim(), sup = canonP_(r[2], alias);
      if (!producto || !sup) return;
      const precio = numP_(r[9]) !== '' ? numP_(r[9]) : (numP_(r[10]) !== '' && numP_(r[8]) ? numP_(r[10]) / numP_(r[8]) : '');
      if (precio === '') return;
      let pm = numP_(r[13]);
      const medida = numP_(r[11]), unidad = String(r[12] || '').trim().toLowerCase();
      if (pm === '' && medida && unidad) pm = Math.round(precio / medida * 100) / 100;
      filas.push({
        id: String(r[0] || ''), fecha: fechaP_(r[1]), super: sup, tienda: String(r[3] || ''), texto: String(r[4] || ''),
        producto: producto, marca: String(r[6] || '').trim(), formato: String(r[7] || ''),
        precio: Math.round(precio * 100) / 100, medida: medida, unidad: unidad, pm: pm,
        cantidad: numP_(r[8]), importe: numP_(r[10]), ticket: String(r[14] || '').trim()
      });
    });
  }
  let tickets = [];
  try { tickets = ticketsData_(alias); } catch (e) { }
  return { filas: filas, marcas: marcasFijas_(), tickets: tickets };
}

/** Marca fija para un producto ("" = cualquier marca). Se guarda en la pestaña "Marcas". */
function preciosMarca(producto, marca) {
  const k = normM_(producto);
  if (!k) return marcasFijas_();
  const lock = dbLock_(); lock.waitLock(20000);
  try {
    const sh = hojaMarcas_(), n = sh.getLastRow() - 1;
    const v = n > 0 ? sh.getRange(2, 1, n, 1).getValues() : [];
    let fila = 0; for (let i = 0; i < v.length; i++) if (normM_(v[i][0]) === k) { fila = i + 2; break; }
    marca = String(marca || '').trim();
    if (marca) { if (fila) sh.getRange(fila, 2).setValue(marca); else sh.appendRow([String(producto).trim(), marca, 'desde la app']); }
    else if (fila) sh.deleteRow(fila);
  } finally { lock.releaseLock(); }
  return marcasFijas_();
}

/**
 * Lista de la compra — tiendas donde compras (servidor)
 * Pestaña "Tiendas":
 * id | nombre | cadena | tipo | alias | dentro_de | direccion | poblacion | horario | telefono | que_compro | valoracion | notas | habitual | maps
 *  - cadena: "Mercadona", "Aldi"… (vacía si es una tienda suelta). Los precios se comparan por cadena,
 *            así que todos los Mercadonas cuentan como «Mercadona».
 *  - alias: otros nombres separados por comas ("agropapas", "fulgencio", "cash costto"…). Sirven para
 *           escribir «patatas de agropapas» en la lista y para que los nombres raros de tickets y cuentas cuenten como la misma tienda.
 *  - dentro_de: id de la tienda que la contiene (Carnes del Bierzo -> Supercosto)
 *  - direccion: tal como sale en los tickets ("Av. Picos de Europa 61"); así cada ticket se asocia solo a su tienda.
 *  - valoracion: 1 a 5 estrellas
 *  - habitual: "x" en la tienda a la que vas normalmente de esa cadena (la que sale en «Por tienda»)
 *  - maps: enlace de Google Maps (opcional; si está vacío se busca por nombre y dirección)
 */
const HOJA_TIENDAS = 'Tiendas';
const COLS_TIENDAS = ['id', 'nombre', 'cadena', 'tipo', 'alias', 'dentro_de', 'direccion', 'poblacion', 'horario', 'telefono', 'que_compro', 'valoracion', 'notas', 'habitual', 'maps'];
const TIPOS_TIENDA = ['Supermercado', 'Carnicería', 'Frutería / verdulería', 'Pescadería', 'Panadería', 'Mercado', 'Otra'];

function normT_(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim(); }

function hojaTiendas_() {
  const ss = libro_();
  let sh = ss.getSheetByName(HOJA_TIENDAS);
  if (!sh) {
    sh = ss.insertSheet(HOJA_TIENDAS);
    sh.getRange(1, 1, 1, COLS_TIENDAS.length).setValues([COLS_TIENDAS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** Todas las tiendas de la pestaña */
function leerTiendas_() {
  const sh = libro_().getSheetByName(HOJA_TIENDAS);
  if (!sh) return [];
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, COLS_TIENDAS.length).getValues()
    .map((r, i) => {
      const o = { fila: i + 2 };
      COLS_TIENDAS.forEach((c, k) => { o[c] = String(r[k] === null || r[k] === undefined ? '' : r[k]).trim(); });
      o.valoracion = Math.max(0, Math.min(5, Number(o.valoracion) || 0));
      o.habitual = !!o.habitual;
      o.etiqueta = o.cadena || o.nombre;          // el nombre con el que va en la lista y en el comparador
      return o;
    })
    .filter(t => t.nombre);
}

/** alias (normalizado) -> etiqueta. Incluye nombre, cadena y alias de cada tienda. */
function aliasTiendas_(tiendas) {
  const m = {};
  (tiendas || leerTiendas_()).forEach(t => {
    [t.nombre, t.cadena].concat(String(t.alias || '').split(',')).forEach(a => {
      const k = normT_(a);
      if (k && !m[k]) m[k] = t.etiqueta;
    });
  });
  return m;
}

/** Pone el nombre "oficial" a una tienda escrita de cualquier forma ("Supercosto (Cash Costto)" -> "Supercosto") */
function canonTienda_(nombre, alias) {
  const s = String(nombre || '').trim();
  if (!s) return s;
  return (alias || aliasTiendas_())[normT_(s)] || s;
}

function limpiarTienda_(t) { const o = Object.assign({}, t); delete o.fila; return o; }

/** Lo que necesita la pantalla de tiendas */
function tiendasData() {
  return { tiendas: leerTiendas_().map(limpiarTienda_), tipos: TIPOS_TIENDA };
}

/** Crea o cambia una tienda. Devuelve la lista actualizada. */
function tiendaGuardar(t) {
  t = t || {};
  const nombre = String(t.nombre || '').trim();
  if (!nombre) throw new Error('La tienda necesita un nombre');
  const lock = dbLock_(); lock.waitLock(20000);
  try {
    const sh = hojaTiendas_();
    const todas = leerTiendas_();
    let actual = t.id ? todas.find(x => x.id === t.id) : null;
    let id = actual ? actual.id : (String(t.id || '').trim() || normT_(nombre).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || ('t' + Date.now().toString(36)));
    if (!actual && todas.some(x => x.id === id)) id += '-' + Date.now().toString(36).slice(-4);
    const fila = COLS_TIENDAS.map(c => {
      if (c === 'id') return id;
      if (c === 'nombre') return nombre;
      if (c === 'valoracion') { const v = Number(t.valoracion) || 0; return v ? Math.max(1, Math.min(5, v)) : ''; }
      if (c === 'habitual') return t.habitual ? 'x' : '';
      return t[c] === undefined ? (actual ? actual[c] : '') : String(t[c]).trim();
    });
    // solo una tienda habitual por cadena
    const cad = normT_(fila[2]);
    if (t.habitual && cad) {
      todas.forEach(x => { if (x.id !== id && normT_(x.cadena) === cad && x.habitual) sh.getRange(x.fila, COLS_TIENDAS.indexOf('habitual') + 1).setValue(''); });
    }
    if (actual) sh.getRange(actual.fila, 1, 1, COLS_TIENDAS.length).setValues([fila]);
    else sh.appendRow(fila);
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  try { nuevaVer_(); } catch (e) { }   // que la lista también se entere
  return tiendasData();
}

/** Borra una tienda de la pestaña (no toca precios ni tickets) */
function tiendaBorrar(id) {
  const lock = dbLock_(); lock.waitLock(20000);
  try {
    const t = leerTiendas_().find(x => x.id === id);
    if (t) hojaTiendas_().deleteRow(t.fila);
  } finally { lock.releaseLock(); }
  try { nuevaVer_(); } catch (e) { }
  return tiendasData();
}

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
      var r = indexedDB.open('lista-prueba', 1);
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
