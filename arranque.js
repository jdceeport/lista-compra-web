// ===================== 🛒 Lista de la compra (nivel 2): entrar con Google y hablar directamente con Supabase =====================
// Pueden entrar Juan Diego, Toñi, Alba y Sofía: lo decide la base de datos con mt_familia().
var SB_URL = 'https://dpfmkwdoyoqyiiuvbubk.supabase.co';
var SB_KEY = 'sb_publishable_PXryF7wUWI9ppgXf6J8GCA_9AecWnkW';   // clave pública: está pensada para ir en la web (los datos los protege Supabase)
var SBC = supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce', storageKey: 'lista-auth' } });
var ICONO_G = '<svg viewBox="0 0 48 48" width="20" height="20"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
// El nombre que da Supabase → la persona de la Lista (JD, Toñi, Alba, Sofía)
var PERSONA_DE = { 'Juan Diego': 'JD', 'Toñi': 'Toñi', 'Alba': 'Alba', 'Sofía': 'Sofía' };
function $w(id) { return document.getElementById(id); }
function escW(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

/* google.script.run de mentira: las llamadas de la página esperan a que hayas entrado y van al «servidor» de la página */
var ABRIR_ = null, LISTO_ = new Promise(function (r) { ABRIR_ = r; });
function corredor_(ok, ko) {
  return new Proxy({}, { get: function (_, k) {
    if (k === 'withSuccessHandler') return function (f) { return corredor_(f, ko); };
    if (k === 'withFailureHandler') return function (f) { return corredor_(ok, f); };
    if (k === 'withUserObject') return function () { return corredor_(ok, ko); };
    return function () {
      var args = Array.prototype.slice.call(arguments);
      LISTO_.then(function () { return SERVIDOR.llamar(k, JSON.parse(JSON.stringify(args))); })
        .then(function (r) { if (ok) ok(r); }, function (e) { if (ko) ko(e); else console.error(e); });
    };
  } });
}
var google = { script: { run: corredor_() } };

function pantallaEntrar() {
  var e = $w('entrada'); e.style.display = '';
  e.innerHTML = '<div style="font-size:54px">🛒</div><h1>Lista de la compra</h1><p>Entra con tu cuenta de Google.</p>' +
    '<button class="google" id="bG">' + ICONO_G + 'Entrar con Google</button>';
  $w('bG').onclick = function () {
    SBC.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } });
  };
}
function pantallaSinAcceso(email) {
  var e = $w('entrada'); e.style.display = '';
  e.innerHTML = '<div style="font-size:54px">🔒</div><h1>Sin acceso</h1><p>La cuenta <b>' + escW(email) + '</b> no puede entrar en la Lista de la compra. Pídele a Juan Diego que la añada.</p>' +
    '<button class="sec" id="bS">Entrar con otra cuenta</button>';
  $w('bS').onclick = function () { SBC.auth.signOut().then(function () { location.href = location.origin + location.pathname; }); };
}
/* Algo ha cambiado fuera (otro de casa, Claude, Cooking…): la lista se pide otra vez (si no estás guardando algo) */
function refrescoDeFuera() { if (typeof refresh === 'function') refresh(); }

// Arranca cuando la página ya está montada (los scripts de la página ya han corrido y han dejado sus llamadas en espera)
document.addEventListener('DOMContentLoaded', function arrancarWeb() {
  SERVIDOR.iniciar({ url: SB_URL, key: SB_KEY }, SBC, refrescoDeFuera);
  SBC.auth.getSession().then(function (r) {
    var s = r.data && r.data.session;
    if (!s) { pantallaEntrar(); return; }
    SBC.rpc('mt_familia').then(function (x) {
      var nombre = x && !x.error ? x.data : null;
      if (!nombre) { pantallaSinAcceso(s.user && s.user.email); return; }
      // La primera vez, «¿quién eres?» ya viene contestado por la cuenta con la que has entrado
      try {
        if (!localStorage.getItem('lc_yo') && PERSONA_DE[nombre]) {
          localStorage.setItem('lc_yo', PERSONA_DE[nombre]); YO = PERSONA_DE[nombre];
          if ($w('wmask')) $w('wmask').classList.remove('on');
          if (typeof pintaYo === 'function') pintaYo();
        }
      } catch (e) {}
      $w('entrada').style.display = 'none';
      if (location.search) history.replaceState(null, '', location.pathname);
      ABRIR_();
    });
  });
  SBC.auth.onAuthStateChange(function (ev) { if (ev === 'SIGNED_OUT') pantallaEntrar(); });
  var oculta = 0;   // si la página ha estado un buen rato en segundo plano, se lee todo fresco al volver
  document.addEventListener('visibilitychange', function () { if (document.hidden) oculta = Date.now(); else if (oculta && Date.now() - oculta > 5 * 60000) { SERVIDOR.viejo(); refrescoDeFuera(); } });
});
