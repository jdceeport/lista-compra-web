// Construye la web de la Lista de la compra (nivel 2) a partir del código de Apps Script (carpeta ../lista-compra)
//   node build.js [carpeta de la Lista]
// Genera index.html, servidor.js y arranque.js. Si algo del original ha cambiado y no encaja, para con un aviso.
'use strict';
// Las librerías (supabase.js) se sirven desde este repo, no desde cdn.jsdelivr.net:
// algunos operadores españoles bloquean jsDelivr y la web no abría. Su huella SRI está en las etiquetas <script>.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const B = __dirname;
const SRC = path.resolve(process.argv[2] || path.join(B, '..', 'lista-compra'));
const lee = (...p) => fs.readFileSync(path.join(...p), 'utf8').replace(/\r\n/g, '\n');
const escribe = (f, s) => fs.writeFileSync(path.join(B, f), s, 'utf8');

function rep(s, a, b, n = 1) {
  const c = s.split(a).length - 1;
  if (c !== n) { console.error('No encuentro (' + c + ' veces, esperaba ' + n + '): ' + JSON.stringify(a.slice(0, 90))); process.exit(1); }
  return s.split(a).join(b);
}

// 1) El «servidor»: el mismo código de Apps Script, dentro de la página (sin la importación de tickets ni la migración)
const servidor = lee(B, 'web', 'servidor_ini.js') + '\n' + ['ListaDB.js', 'Código.js', 'PreciosMotor.js', 'TiendasMotor.js'].map(f => lee(SRC, f)).join('\n') +
  '\n' + lee(B, 'web', 'servidor_fin.js');
const arranque = lee(B, 'web', 'arranque.js');
escribe('servidor.js', servidor);
escribe('arranque.js', arranque);
const v = crypto.createHash('md5').update(servidor + arranque).digest('hex').slice(0, 8);
const BUILD = String(Math.floor(Date.now() / 1000));

// 2) La página: como doGet de Código.gs, Index con Precios, Fotos y Tiendas metidos antes de </body>
let h = lee(SRC, 'Index.html');
const extra = ['Precios', 'Fotos', 'Tiendas'].map(n => lee(SRC, n + '.html')).join('');
const i = h.lastIndexOf('</body>');
if (i < 0) { console.error('Index.html no tiene </body>'); process.exit(1); }
h = h.slice(0, i) + extra + h.slice(i);
if (/<\?/.test(h)) { console.error('Queda una etiqueta <? ?> de Apps Script sin resolver'); process.exit(1); }
h = rep(h, '<base target="_top">\n<meta charset="utf-8">', `<meta charset="utf-8">
<title>Lista de la compra</title>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1">
<meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes">
<meta name="theme-color" content="#2f7d3a">
<link rel="icon" href="icon.svg"><link rel="apple-touch-icon" href="icon.svg"><link rel="manifest" href="manifest.json">
<style>
.entrada{position:fixed;inset:0;z-index:300;background:#f4f6f1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.entrada h1{margin:0;font-size:24px;color:#1d2a1f}.entrada p{margin:0;color:#6b776d;max-width:340px;line-height:1.5}
.entrada .google{display:flex;align-items:center;gap:10px;background:#fff;border:1px solid #e3e8e0;border-radius:12px;padding:12px 20px;font-weight:600;font-size:15px;box-shadow:0 2px 8px #0001;cursor:pointer;color:#1d2a1f}
#redbar{display:none;background:#fff4d6;color:#6b4e00;font-size:13px;line-height:1.35;padding:6px 12px;text-align:center;cursor:pointer}#redbar.on{display:block}
.entrada .sec{background:none;border:1px solid #e3e8e0;border-radius:10px;padding:8px 14px;cursor:pointer}
</style>
<script src="supabase.js" integrity="sha384-52qrr4g2otI6DO3GY9aVkrMvpcIQmZsUFXzMF3SqV/x7cWDxfdXmNBaNj1lio1MV"></script>
<script src="servidor.js?v=${v}"></script>
<script src="arranque.js?v=${v}"></script>`);
h = rep(h, '</head>\n<body>', '</head>\n<body>\n<div class="entrada" id="entrada"><div style="font-size:54px">🛒</div><h1>Lista de la compra</h1><p>Cargando…</p></div>');
// En la web los cambios llegan solos (tiempo real): ni se pregunta cada 8 segundos ni se recargan los precios cada 5 minutos
h = rep(h, "setInterval(refresh,8000);\n", '');
h = rep(h, "  setInterval(()=>{if(!document.hidden)prCargar()},300000);\n", '');
h = rep(h, "toast('No se pudo guardar. Reintentando…');queue=ops.concat(queue);setTimeout(flush,3000)})", "console.error(err);toast('⚠️ No se ha podido hacer ese cambio');VER='';refresh();flush()})");
h = rep(h, "function syncMark(){$('sync').textContent=(pending||queue.length)?'⟳':''}", 'function syncMark(){}');   // lo pinta arranque.js, solo si tarda
// GitHub guarda la página en caché unos minutos: si hay una versión más nueva, se recarga sola (una vez)
h = h.replace('<head>', '<head>\n<script>/*build:' + BUILD + '*/(function(){try{var B="' + BUILD + '";' +
  'if("serviceWorker" in navigator)return;' +          // con service worker (sw.js) lo hace él
  'fetch(location.pathname,{cache:"no-cache"}).then(function(r){return r.text()}).then(function(t){' +
  'var m=t.match(/\\/\\*build:(\\d+)\\*\\//);if(m&&m[1]!==B&&sessionStorage.getItem("lc_rec")!==m[1]){sessionStorage.setItem("lc_rec",m[1]);location.reload()}' +
  '}).catch(function(){})}catch(e){}})();</script>');
escribe('index.html', h);
console.log('OK index.html ' + Math.round(h.length / 1024) + ' KB · servidor.js ' + Math.round(servidor.length / 1024) + ' KB');
