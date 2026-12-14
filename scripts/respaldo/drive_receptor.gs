/**
 * Receptor de respaldos de Fotoshow para Google Drive (Apps Script).
 *
 * Se pega en https://script.google.com con la cuenta de Gmail donde deben
 * quedar las copias. Guarda cada respaldo en
 *   Mi unidad / Respaldos Fotoshow / AAAA-MM-DD /
 * y manda a la papelera las carpetas más viejas que las últimas 12.
 *
 * Instalación (una sola vez):
 *   1. Ejecutar la función "configurar" y aceptar los permisos.
 *      En el registro de ejecución aparece la CLAVE: va al secreto
 *      DRIVE_CLAVE en GitHub.
 *   2. Implementar > Nueva implementación > Aplicación web.
 *      Ejecutar como: Yo. Quién tiene acceso: Cualquier persona.
 *      La URL que termina en /exec va al secreto DRIVE_URL en GitHub.
 *
 * Sin la clave, la URL no acepta nada: responde {"ok":false}.
 */

var NOMBRE_CARPETA = 'Respaldos Fotoshow';

function configurar() {
  var props = PropertiesService.getScriptProperties();
  var carpeta = carpetaRaiz_();
  if (!props.getProperty('CLAVE')) {
    props.setProperty('CLAVE', Utilities.getUuid() + Utilities.getUuid().replace(/-/g, ''));
  }
  Logger.log('Carpeta de respaldos: ' + carpeta.getUrl());
  Logger.log('CLAVE (cópiala al secreto DRIVE_CLAVE de GitHub): ' + props.getProperty('CLAVE'));
}

function doPost(e) {
  try {
    var datos = JSON.parse(e.postData.contents);
    var clave = PropertiesService.getScriptProperties().getProperty('CLAVE');
    if (!clave || datos.clave !== clave) return json_({ ok: false, error: 'clave inválida' });

    if (datos.accion === 'subir') return json_(subir_(datos));
    if (datos.accion === 'limpiar') return json_(limpiar_(Number(datos.guardar) || 12));
    return json_({ ok: false, error: 'acción desconocida' });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function subir_(datos) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datos.carpeta || '')) return { ok: false, error: 'carpeta inválida' };
  if (!/^[\w.\-]{1,100}$/.test(datos.nombre || '')) return { ok: false, error: 'nombre inválido' };
  var raiz = carpetaRaiz_();
  var semana = hija_(raiz, datos.carpeta);
  // Si se vuelve a correr el mismo día, se reemplaza el archivo.
  var previos = semana.getFilesByName(datos.nombre);
  while (previos.hasNext()) previos.next().setTrashed(true);
  var bytes = Utilities.base64Decode(datos.base64);
  var archivo = semana.createFile(Utilities.newBlob(bytes, 'application/octet-stream', datos.nombre));
  return { ok: true, url: archivo.getUrl(), bytes: bytes.length };
}

function limpiar_(guardar) {
  var raiz = carpetaRaiz_();
  var it = raiz.getFolders();
  var semanas = [];
  while (it.hasNext()) {
    var f = it.next();
    if (/^\d{4}-\d{2}-\d{2}$/.test(f.getName())) semanas.push(f);
  }
  semanas.sort(function (a, b) { return a.getName() < b.getName() ? 1 : -1; });
  var borradas = 0;
  for (var i = Math.max(guardar, 1); i < semanas.length; i++) {
    semanas[i].setTrashed(true);  // queda 30 días en la papelera
    borradas++;
  }
  return { ok: true, quedan: semanas.length - borradas, borradas: borradas };
}

function carpetaRaiz_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('CARPETA_ID');
  if (id) {
    try {
      var f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (err) { /* se borró: se crea de nuevo */ }
  }
  var nueva = DriveApp.createFolder(NOMBRE_CARPETA);
  props.setProperty('CARPETA_ID', nueva.getId());
  return nueva;
}

function hija_(padre, nombre) {
  var it = padre.getFoldersByName(nombre);
  return it.hasNext() ? it.next() : padre.createFolder(nombre);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
