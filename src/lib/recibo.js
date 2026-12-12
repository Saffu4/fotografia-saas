// Recibo de caja: el mismo diseño para imprimir (ventana de impresión) y
// para el PDF que se envía por WhatsApp.

const esc = (s) => String(s ?? '—').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const plata = (n) => '$' + Number(n || 0).toLocaleString('es-CO')

export const EMPRESA = import.meta.env.VITE_COMPANY_NAME || 'Mi Empresa'

// Abonos sin repetir: con un pago, solo esa línea; con varios, cada uno y
// luego el total abonado; sin pagos, "Abonado $0".
function filasAbonos(order, payments) {
  const lista = (payments ?? []).slice().sort((a, b) => new Date(a.payment_date) - new Date(b.payment_date))
  const fila = (label, valor) => `<tr><td class="label">${label}</td><td>${plata(valor)}</td></tr>`
  if (lista.length === 0) return fila('Abonado', order.advance)
  const medio = (p) => p.medio ? ` · ${esc(p.medio === 'efectivo' ? 'Efectivo' : p.medio_detalle ? `Transf. ${p.medio_detalle}` : 'Transferencia')}` : ''
  const abonos = lista.map((p) => fila(`Abono ${esc(new Date(p.payment_date).toLocaleDateString('es-CO'))}${medio(p)}`, p.amount)).join('')
  return lista.length === 1 ? abonos : abonos + fila('Total abonado', order.advance)
}

// Valor normal y descuento (solo si el pedido tiene descuento).
function filasDescuento(order) {
  const d = Number(order.descuento || 0)
  if (!(d > 0)) return ''
  const normal = order.subtotal != null ? Number(order.subtotal) : Number(order.total || 0) + d
  const motivo = order.descuento_motivo ? ` (${esc(order.descuento_motivo)})` : ''
  return `<tr><td class="label">Valor normal</td><td>${plata(normal)}</td></tr>`
    + `<tr><td class="label">Descuento${motivo}</td><td>−${plata(d)}</td></tr>`
}

// Documento HTML completo del recibo (80 mm de ancho).
export function htmlRecibo({ order, client, payments }, { logoUrl, paraPdf = false } = {}) {
  return `
  <html><head><meta charset="utf-8"><title>Recibo de Pedido #${esc(order.order_number)}</title>
  <style>
    @page{size:80mm auto; margin:8mm 5mm}
    *{box-sizing:border-box}
    body{font-family:Arial,sans-serif; width:70mm; margin:0 auto; color:#111; font-size:12px; line-height:1.4; background:#fff${paraPdf ? '; padding:6mm 0' : ''}}
    .header{text-align:center; padding-bottom:12px; border-bottom:1px dashed #999}
    .header img{display:block; width:52mm; height:30mm; margin:0 auto 9px; object-fit:contain}
    .header .company{font-weight:bold; font-size:16px; letter-spacing:.3px}
    h2{margin:3px 0; font-size:15px; letter-spacing:1.4px}
    .muted{color:#555; font-size:11px}
    table{width:100%; border-collapse:collapse; margin-top:12px}
    tr{display:block; padding:5px 0; border-bottom:1px dotted #ccc}
    td{display:block; padding:0; vertical-align:top}
    td.label{color:#666; width:auto; font-size:10px; text-transform:uppercase; letter-spacing:.5px}
    td:not(.label){font-weight:600; font-size:13px; overflow-wrap:anywhere}
    .total{display:flex; justify-content:space-between; align-items:end; border-top:2px solid #111; border-bottom:0; margin-top:5px; padding:10px 0 0; font-weight:bold; font-size:14px}
    .total td{display:block}
    .total td.label{color:#111; font-size:11px}
    .total td:not(.label){font-size:16px}
    .descripcion{margin-top:14px; padding:9px 0; border-top:1px dashed #999; border-bottom:1px dashed #999; white-space:pre-wrap; overflow-wrap:anywhere}
    .descripcion strong{display:block; margin-bottom:4px; font-size:10px; text-transform:uppercase; letter-spacing:.5px}
  </style></head><body>
  <div class="header">
    <img src="${String(logoUrl ?? '').replace(/"/g, '%22')}" onerror="this.style.display='none'" />
    <div>
      <div class="company">${esc(EMPRESA)}</div>
      <h2>RECIBO DE CAJA</h2>
      <div class="muted">Pedido #${esc(order.order_number)} — ${esc(order.date)}</div>
    </div>
  </div>
  <table>
    <tr><td class="label">Cliente</td><td>${esc(client?.name)}</td></tr>
    <tr><td class="label">Teléfono</td><td>${esc(client?.phone)}</td></tr>
    <tr><td class="label">Tipo de trabajo</td><td>${esc(order.work_type)}</td></tr>
    <tr><td class="label">Responsable</td><td>${esc(order.responsible)}</td></tr>
    ${filasDescuento(order)}
    <tr><td class="label">Total</td><td>${plata(order.total)}</td></tr>
    ${filasAbonos(order, payments)}
    <tr class="total"><td class="label">Saldo Pendiente</td><td>${plata(order.balance)}</td></tr>
  </table>
  ${order.observations ? `<div class="descripcion"><strong>Descripción del trabajo:</strong>${esc(String(order.observations).trim())}</div>` : ''}
  </body></html>`
}

// Nombre del archivo: "Recibo 00123 - Sofia Leon.pdf" (solo letras, números y espacios).
export function nombreArchivoRecibo(order, client) {
  const nombre = String(client?.name ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40)
  return `Recibo ${order.order_number}${nombre ? ' - ' + nombre : ''}.pdf`
}

// Genera el PDF del recibo (mismo diseño que el impreso) y devuelve un Blob.
// Las librerías se cargan solo cuando se usan, para no hacer más lenta la app.
export async function generarReciboPdf(datos, { logoUrl }) {
  const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')])

  // El recibo se dibuja en un iframe oculto, con su propio documento.
  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  // Alto mínimo: así el documento mide exactamente lo que mide el recibo.
  Object.assign(iframe.style, { position: 'fixed', left: '-10000px', top: '0', width: '80mm', height: '10px', border: '0', background: '#fff' })
  document.body.appendChild(iframe)
  try {
    const doc = iframe.contentDocument
    doc.open()
    doc.write(htmlRecibo(datos, { logoUrl, paraPdf: true }))
    doc.close()
    // Esperar al logo (o a que falle) antes de "fotografiar" el recibo.
    await Promise.all([...doc.images].map((img) => (img.complete ? null : new Promise((r) => { img.onload = r; img.onerror = r }))))
    await new Promise((r) => setTimeout(r, 50))

    // Se captura con espacio de sobra y luego se recorta el blanco del final,
    // así nunca se corta el recibo ni queda una hoja larga en blanco.
    const body = doc.body
    const escala = 3
    const ancho = Math.ceil(body.getBoundingClientRect().width)
    const alto = Math.ceil(Math.max(doc.documentElement.scrollHeight, body.scrollHeight)) + 400
    const captura = await html2canvas(body, {
      scale: escala, backgroundColor: '#ffffff', useCORS: true,
      width: ancho, height: alto, windowWidth: ancho, windowHeight: alto,
    })
    const canvas = recortarBlancoFinal(captura, 12 * escala)
    // Página de 80 mm (rollo de recibo): el recibo ocupa 70 mm con 5 mm de margen.
    const anchoMm = 80, margen = 5, anchoRecibo = anchoMm - margen * 2
    const altoRecibo = (canvas.height / canvas.width) * anchoRecibo
    const pdf = new jsPDF({ unit: 'mm', format: [anchoMm, Math.max(60, altoRecibo)], compress: true })
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', margen, 0, anchoRecibo, altoRecibo)
    pdf.setProperties({ title: `Recibo pedido ${datos.order.order_number}`, author: EMPRESA })
    return pdf.output('blob')
  } finally {
    iframe.remove()
  }
}

// Quita las filas blancas del final de un canvas, dejando un margen.
function recortarBlancoFinal(canvas, margen) {
  const ctx = canvas.getContext('2d')
  const { width, height } = canvas
  const datos = ctx.getImageData(0, 0, width, height).data
  let ultimaFila = 0
  for (let y = height - 1; y >= 0 && !ultimaFila; y--) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 4
      if (datos[i] < 235 || datos[i + 1] < 235 || datos[i + 2] < 235) { ultimaFila = y; break }
    }
  }
  const nuevoAlto = Math.min(height, ultimaFila + margen)
  const salida = document.createElement('canvas')
  salida.width = width
  salida.height = nuevoAlto
  const c2 = salida.getContext('2d')
  c2.fillStyle = '#ffffff'
  c2.fillRect(0, 0, width, nuevoAlto)
  c2.drawImage(canvas, 0, 0)
  return salida
}

// Descarga un Blob con el nombre dado.
export function descargar(blob, nombre) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nombre
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
