# Lista de la compra (nivel 2)

> ⚠️ **Esta web es la app que se usa: https://jdceeport.github.io/lista-compra-web/**
> La **aplicación web de Apps Script de la Lista de la compra ya no se usa** (hay que archivar su implementación).
> La carpeta `lista-compra` (el código de Apps Script) sigue siendo **la fuente**: la web se genera desde ella con `node build.js`.
> Por eso **no hay que pegar esos archivos en Apps Script**: después de cambiar algo, hay que regenerar y publicar esta web.
> **No borrar el proyecto de Apps Script**: su activador sigue importando cada noche los tickets digitales de Mercadona (la web no sabe hacerlo).

Web de la Lista de la compra que habla directamente con Supabase (proyecto «mis-tareas», tablas compra_*), sin pasar por Apps Script.
Entran Juan Diego, Toñi, Alba y Sofía con su cuenta de Google (lo decide Supabase con `mt_es_familia()`).

- `index.html`, `servidor.js` y `arranque.js` se generan con `node build.js <carpeta de lista-compra>` a partir del código de Apps Script.
- Lo propio de la web está en `web/`: `servidor_ini.js` y `servidor_fin.js` (el «servidor» dentro de la página) y `arranque.js` (entrar con Google).
- Fotos nuevas de productos: cajón público `compra-fotos` de Supabase Storage. Las antiguas siguen en Drive.
- Los tickets digitales de Mercadona los sigue importando cada noche la app de Apps Script (con USAR_SUPABASE = si escribe en Supabase).
- Pruebas: `node pruebas/probar-web.js` (comparan la web con la app de Apps Script).
