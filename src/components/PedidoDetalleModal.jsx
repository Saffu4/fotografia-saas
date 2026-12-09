import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import Modal from './Modal'
import CampoDinero from './CampoDinero'
import { ESTADOS_PEDIDO, categoriaDe, fechaLocalInput } from '../lib/constantes'
import { recalcularSaldo, eliminarAbono, fechaDePagoISO, diasEntre, enviarACaja } from '../lib/pedidos'
import { pesos, aPesosNumero, enlaceWhatsApp, telefonoWhatsApp } from '../lib/utilidades'
import { avisar, confirmar } from './Avisos'
import { useRol } from '../lib/rol'
// Escapa texto antes de meterlo en el HTML del recibo impreso.
const esc = (v) => String(v ?? '—').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

const TABS = ['Detalles Generales', 'Abonos / Pagos', 'Observaciones']

export default function PedidoDetalleModal({ orderId, onClose, onChanged, tabInicial }) {
  const { puedeCobrar } = useRol()
  const [tab, setTab] = useState(tabInicial ?? TABS[0])
  const [ultimoAbono, setUltimoAbono] = useState(null) // para ofrecer el recibo justo después de cobrar
  const [order, setOrder] = useState(null)
  const [client, setClient] = useState(null)
  const [payments, setPayments] = useState([])
  const [notes, setNotes] = useState([])
  const [status, setStatus] = useState('')
  const [newPayment, setNewPayment] = useState('')
  // Fecha real del pago: hoy por defecto; una pasada para abonos que estaban en papel.
  const [fechaPago, setFechaPago] = useState(() => fechaLocalInput(new Date()))
  const [editandoFecha, setEditandoFecha] = useState(null) // { id, valor }
  const [newNote, setNewNote] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  // Las tres consultas van en paralelo (antes eran cuatro, una tras otra).
  async function loadAll() {
    const [{ data: o }, { data: p }, { data: n }] = await Promise.all([
      supabase.from('orders').select('*, clients(*)').eq('id', orderId).single(),
      supabase.from('payments').select('*').eq('order_id', orderId).order('payment_date', { ascending: false }),
      supabase.from('order_observations').select('*').eq('order_id', orderId).order('created_at', { ascending: false }),
    ])
    setOrder(o)
    setClient(o?.clients ?? null)
    setStatus(o?.status ?? '')
    setPayments(p ?? [])
    setNotes(n ?? [])
    setLoading(false)
  }

  useEffect(() => { loadAll() }, [orderId])

  const [estadoGuardado, setEstadoGuardado] = useState(false)

  // El estado se guarda apenas se elige (antes había que presionar
  // "Actualizar Estado" y, si se cerraba la ventana, el cambio se perdía).
  async function cambiarEstado(nuevo) {
    const anterior = status
    if (nuevo === 'Cancelado' && !puedeCobrar) {
      return avisar('Solo caja o el administrador pueden cancelar pedidos.', 'error')
    }
    if (nuevo === 'Entregado' && Number(order.balance) > 0 && !puedeCobrar) {
      return avisar(`Este pedido tiene saldo pendiente de ${pesos(order.balance)}. El cliente debe pagar en caja antes de entregarlo.`, 'error')
    }
    if (nuevo === 'Entregado' && Number(order.balance) > 0 && !(await confirmar(
      `Este pedido todavía debe ${pesos(order.balance)}.\n¿Marcarlo como Entregado de todas formas?`,
      { titulo: 'Entregar con saldo pendiente', aceptar: 'Sí, entregar' }
    ))) return
    setStatus(nuevo)
    setEstadoGuardado(false)
    const { error } = await supabase.from('orders').update({ status: nuevo }).eq('id', orderId)
    if (error) { setStatus(anterior); return avisar('No se pudo cambiar el estado: ' + error.message, 'error') }
    setOrder((o) => ({ ...o, status: nuevo }))
    setEstadoGuardado(true)
    setTimeout(() => setEstadoGuardado(false), 2500)
    onChanged()
  }

  async function handleAddPayment(e) {
    e.preventDefault()
    const amount = aPesosNumero(newPayment)
    if (!amount || amount <= 0 || saving) return
    const fecha = fechaDePagoISO(fechaPago)
    if (fecha === undefined) return avisar('La fecha del pago no puede ser futura.', 'error')
    const saldo = Number(order.balance || 0)
    if (amount > saldo && !(await confirmar(`El abono (${pesos(amount)}) es mayor que el saldo pendiente (${pesos(saldo)}).\n¿Registrarlo de todas formas?`, { titulo: 'Abono mayor que el saldo', aceptar: 'Registrar' }))) return
    setSaving(true)
    const { error } = await supabase.from('payments').insert({ order_id: orderId, amount, ...(fecha ? { payment_date: fecha } : {}) })
    if (error) { setSaving(false); return avisar('Error: ' + error.message, 'error') }
    const { error: errSaldo } = await recalcularSaldo(orderId)
    if (errSaldo) avisar('El abono se guardó, pero no se pudo actualizar el saldo: ' + errSaldo.message, 'error')
    setNewPayment('')
    setFechaPago(fechaLocalInput(new Date()))
    avisar(fecha ? `Abono de ${pesos(amount)} registrado con fecha ${new Date(fecha).toLocaleDateString('es-CO')}` : `Abono de ${pesos(amount)} registrado`)
    setUltimoAbono(amount)
    await loadAll()
    setSaving(false)
    onChanged()
  }

  async function guardarFecha(p) {
    const fecha = fechaDePagoISO(editandoFecha.valor)
    if (fecha === undefined) return avisar('La fecha del pago no puede ser futura.', 'error')
    setSaving(true)
    const { error } = await supabase.from('payments')
      .update({ payment_date: fecha ?? new Date().toISOString() }).eq('id', p.id)
    setSaving(false)
    if (error) return avisar('Error: ' + error.message, 'error')
    setEditandoFecha(null)
    avisar('Fecha del abono corregida')
    await loadAll()
    onChanged()
  }

  async function handleDeletePayment(p) {
    if (!(await confirmar(`¿Eliminar el abono de ${pesos(p.amount)} del ${new Date(p.payment_date).toLocaleDateString('es-CO')}?`, { peligro: true, aceptar: 'Eliminar' }))) return
    setSaving(true)
    const { error } = await eliminarAbono(p)
    if (error) avisar('Error: ' + error.message, 'error')
    else { avisar('Abono eliminado'); setUltimoAbono(null) }
    await loadAll()
    setSaving(false)
    onChanged()
  }

  async function handleAddNote(e) {
    e.preventDefault()
    if (!newNote.trim()) return
    const { error } = await supabase.from('order_observations').insert({
      order_id: orderId, content: newNote.trim(),
    })
    if (error) return avisar('Error: ' + error.message, 'error')
    setNewNote('')
    avisar('Nota agregada')
    await loadAll()
  }

  function handlePrint() {
    // El logo vive en /public/logo.png. Usamos la URL absoluta porque la
    // ventana de impresión es un documento nuevo y en blanco: una ruta
    // relativa como "logo.png" no resolvería a nada.
    const logoUrl = `${window.location.origin}/logo.jpg`
    const companyName = import.meta.env.VITE_COMPANY_NAME || 'Mi Empresa'

    const win = window.open('', '_blank')
    win.document.write(`
      <html><head><title>Recibo de Pedido #${esc(order.order_number)}</title>
      <style>
        @page{size:80mm auto; margin:8mm 5mm}
        *{box-sizing:border-box}
        body{font-family:Arial,sans-serif; width:70mm; margin:0 auto; color:#111; font-size:12px; line-height:1.4}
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
        <img src="${logoUrl}" onerror="this.style.display='none'" />
        <div>
          <div class="company">${esc(companyName)}</div>
          <h2>RECIBO DE CAJA</h2>
          <div class="muted">Pedido #${esc(order.order_number)} — ${esc(order.date)}</div>
        </div>
      </div>
      <table>
        <tr><td class="label">Cliente</td><td>${esc(client?.name)}</td></tr>
        <tr><td class="label">Teléfono</td><td>${esc(client?.phone)}</td></tr>
        <tr><td class="label">Tipo de trabajo</td><td>${esc(order.work_type)}</td></tr>
        <tr><td class="label">Responsable</td><td>${esc(order.responsible)}</td></tr>
        <tr><td class="label">Total</td><td>$${Number(order.total).toLocaleString('es-CO')}</td></tr>
        <tr><td class="label">Abonado</td><td>$${Number(order.advance).toLocaleString('es-CO')}</td></tr>
        ${payments.map((p) => `<tr><td class="label">Abono ${esc(new Date(p.payment_date).toLocaleDateString('es-CO'))}</td><td>$${Number(p.amount).toLocaleString('es-CO')}</td></tr>`).join('')}
        <tr class="total"><td class="label">Saldo Pendiente</td><td>$${Number(order.balance).toLocaleString('es-CO')}</td></tr>
      </table>
      ${order.observations ? `
        <div class="descripcion">
          <strong>Descripción del trabajo:</strong><br/>
          ${esc(order.observations)}
        </div>
      ` : ''}
      </body></html>
    `)
    win.document.close()
    win.onload = () => win.print()
  }

  const empresa = import.meta.env.VITE_COMPANY_NAME || 'el estudio'

  function textoRecibo() {
    const lineas = [
      `*${empresa}* — Pedido #${order.order_number}`,
      `Cliente: ${client?.name ?? ''}`,
      order.work_type && `Trabajo: ${order.work_type}`,
      `Estado: ${order.status}`,
      '',
      `Total: ${pesos(order.total)}`,
      ...payments.slice().reverse().map((p) => `Abono ${new Date(p.payment_date).toLocaleDateString('es-CO')}: ${pesos(p.amount)}`),
      `*Saldo pendiente: ${pesos(order.balance)}*`,
      order.photos_url && `\nTus fotos: ${order.photos_url}`,
    ]
    return lineas.filter((l) => l !== undefined && l !== null && l !== false).join('\n')
  }

  // Enlace de las fotos (columna photos_url; requiere migracion_2026-11_fotos.sql)
  const [enlace, setEnlace] = useState('')
  const [faltaColumna, setFaltaColumna] = useState(false)
  useEffect(() => { setEnlace(order?.photos_url ?? '') }, [order?.photos_url])
  const tieneColumna = order && 'photos_url' in order

  async function guardarEnlace(e) {
    e.preventDefault()
    const url = enlace.trim()
    if (url && !/^https?:\/\//i.test(url)) return avisar('El enlace debe empezar por https://', 'error')
    const { error } = await supabase.from('orders').update({ photos_url: url || null }).eq('id', orderId)
    if (error) {
      if (/photos_url|column/i.test(error.message)) setFaltaColumna(true)
      return avisar('No se pudo guardar el enlace: ' + error.message, 'error')
    }
    setOrder((o) => ({ ...o, photos_url: url || null }))
    avisar(url ? 'Enlace guardado' : 'Enlace quitado')
  }

  if (loading || !order) {
    return (
      <Modal title="Detalles del Pedido" onClose={onClose} wide>
        <div className="text-center text-slate-400 py-10">Cargando...</div>
      </Modal>
    )
  }

  return (
    <Modal title={`Detalles del Pedido #${order.order_number} — ${client?.name ?? ''}`} onClose={onClose} wide>
      <div className="flex justify-end gap-2 -mt-2 mb-3">
        <a
          href={enlaceWhatsApp(client?.phone, textoRecibo())} target="_blank" rel="noreferrer"
          className="text-sm px-3 py-1.5 rounded-lg bg-green-600 hover:bg-green-500 text-white"
        >
          {telefonoWhatsApp(client?.phone) ? 'Enviar recibo por WhatsApp' : 'Recibo por WhatsApp'}
        </a>
        <button onClick={handlePrint} className="text-sm px-3 py-1.5 rounded-lg border border-panel-border text-slate-300 hover:bg-white/5">
          🖨️ Imprimir
        </button>
      </div>

      <div className="flex gap-2 mb-5 border-b border-panel-border overflow-x-auto whitespace-nowrap">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px ${
              tab === t ? 'border-panel-orange text-panel-orange' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === 'Detalles Generales' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-sm">
          <div className="space-y-2">
            <div>
              <div className="text-slate-400">Información del Cliente</div>
              <div className="font-medium">{client?.name ?? '—'}</div>
              <div className="text-slate-300">{client?.phone ?? '—'}</div>
            </div>
            <div>
              <div className="text-slate-400 mt-3">Detalles del Trabajo</div>
              <div className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 rounded-full ${categoriaDe(order.work_type).dot}`} />
                {order.work_type || '—'} &middot; {order.date}
              </div>
            </div>
            <div>
              <div className="text-slate-400 mt-3">Responsable</div>
              <div>{order.responsible ?? '—'}</div>
            </div>
            <form onSubmit={guardarEnlace} className="pt-3">
              <label className="block text-slate-400 mb-1">Enlace de las fotos (Drive, WeTransfer…)</label>
              {tieneColumna && !faltaColumna ? (
                <>
                  <div className="flex gap-2">
                    <input
                      type="url" inputMode="url" placeholder="https://..."
                      value={enlace} onChange={(e) => setEnlace(e.target.value)}
                      className="min-w-0 flex-1 px-3 py-2 rounded-lg bg-panel-bg border border-panel-border"
                    />
                    <button className="px-3 py-2 rounded-lg border border-panel-border text-sm hover:bg-white/5">Guardar</button>
                  </div>
                  {order.photos_url && (
                    <div className="mt-2 flex flex-wrap gap-3 text-xs">
                      <a href={order.photos_url} target="_blank" rel="noreferrer" className="text-panel-orange hover:underline">Abrir enlace</a>
                      <a
                        href={enlaceWhatsApp(client?.phone, `Hola ${client?.name?.split(' ')[0] ?? ''}, tus fotos de ${empresa} ya están listas: ${order.photos_url}`)}
                        target="_blank" rel="noreferrer" className="text-green-400 hover:underline"
                      >
                        Enviar fotos por WhatsApp
                      </a>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs text-slate-500">Para activarlo hay que correr <code>migracion_2026-11_fotos.sql</code> en Supabase.</p>
              )}
            </form>
          </div>
          <div className="space-y-3">
            <div>
              <label className="block text-slate-400 mb-1">Estado Actual</label>
              <select
                value={status}
                onChange={(e) => cambiarEstado(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-panel-bg border border-panel-border"
              >
                {ESTADOS_PEDIDO.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <div className={`mt-1 h-4 text-xs text-green-400 transition-opacity ${estadoGuardado ? 'opacity-100' : 'opacity-0'}`}>
                ✓ Estado actualizado
              </div>
            </div>
            <div className="pt-2 space-y-1">
              <div className="flex justify-between"><span className="text-slate-400">Total</span><span className="font-bold">${Number(order.total).toLocaleString('es-CO')}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Abonado</span><span>${Number(order.advance).toLocaleString('es-CO')}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Saldo Pendiente</span><span className="font-bold">${Number(order.balance).toLocaleString('es-CO')}</span></div>
            </div>
          </div>
        </div>
      )}

      {tab === 'Abonos / Pagos' && (
        <div>
          {ultimoAbono !== null && (
            <div className="mb-4 rounded-lg border border-green-500/40 bg-green-500/10 p-3 text-sm">
              <div className="font-medium text-green-300">
                ✓ Abono de {pesos(ultimoAbono)} registrado · Saldo {Number(order.balance) > 0 ? pesos(order.balance) : 'pagado'}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <a
                  href={enlaceWhatsApp(client?.phone, textoRecibo())} target="_blank" rel="noreferrer"
                  className="px-3 py-2 rounded-lg bg-green-600 hover:bg-green-500 text-white font-medium"
                >
                  📲 Enviar recibo por WhatsApp
                </a>
                <button type="button" onClick={handlePrint} className="px-3 py-2 rounded-lg border border-panel-border text-slate-300 hover:bg-white/5">
                  🖨️ Imprimir recibo
                </button>
              </div>
              {!telefonoWhatsApp(client?.phone) && (
                <p className="mt-2 text-xs text-amber-300">El cliente no tiene un celular válido: WhatsApp se abrirá para que elijas el contacto.</p>
              )}
            </div>
          )}
          {!puedeCobrar ? (
            <div className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
              💵 Los abonos se registran en <b>caja</b>.
              {Number(order.balance) > 0 ? ` El cliente debe pagar ${pesos(order.balance)} allá.` : ' Este pedido ya está pagado.'}
              {Number(order.balance) > 0 && order.status !== 'Cancelado' && (
                <button
                  type="button" disabled={saving}
                  onClick={async () => {
                    setSaving(true)
                    const { error } = await enviarACaja(order.id)
                    setSaving(false)
                    if (error) return avisar('No se pudo avisar a caja: ' + error.message, 'error')
                    avisar(`Caja ya recibió el pedido #${order.order_number}. El cliente puede pasar a pagar.`)
                    onChanged()
                  }}
                  className="mt-2 block w-full sm:w-auto px-4 py-2 rounded-lg bg-red-500/15 border border-red-500/40 text-red-200 font-medium hover:bg-red-500/25 disabled:opacity-50"
                >
                  ➡️ Enviar a caja
                </button>
              )}
            </div>
          ) : (
          <>
          <form onSubmit={handleAddPayment} className="flex flex-wrap gap-2 mb-4">
            <CampoDinero
              placeholder="Monto del abono" mostrarAyuda
              value={newPayment}
              onChange={setNewPayment}
              className="py-2 rounded-lg bg-panel-bg border border-panel-border"
            />
            <label className="self-start flex items-center gap-2 text-xs text-slate-400">
              Fecha del pago
              <input
                type="date" required
                max={fechaLocalInput(new Date())}
                value={fechaPago}
                onChange={(e) => setFechaPago(e.target.value)}
                className="px-2 py-2 rounded-lg bg-panel-bg border border-panel-border text-sm text-slate-200"
              />
            </label>
            <button disabled={saving} className="self-start px-4 py-2 rounded-lg bg-panel-orange font-medium hover:bg-orange-600 disabled:opacity-50">Registrar</button>
          </form>
          {fechaPago !== fechaLocalInput(new Date()) && (
            <p className="-mt-2 mb-4 text-xs text-amber-300">
              Abono atrasado: contará en la caja y los reportes del {fechaPago.split('-').reverse().join('/')}, no en los de hoy.
            </p>
          )}
          {Number(order.balance) > 0 && (
            <button
              type="button" onClick={() => setNewPayment(Number(order.balance))}
              className="-mt-2 mb-4 text-xs text-panel-orange hover:underline"
            >
              Pagar saldo completo ({pesos(order.balance)})
            </button>
          )}
          </>
          )}
          <ul className="divide-y divide-panel-border/60 text-sm">
            {payments.length === 0 && <li className="py-3 text-slate-500">Sin abonos registrados.</li>}
            {payments.map((p) => (
              <li key={p.id} className="py-2 flex items-center gap-3">
                {editandoFecha?.id === p.id ? (
                  <span className="flex-1 flex items-center gap-2">
                    <input
                      type="date" autoFocus
                      max={fechaLocalInput(new Date())}
                      value={editandoFecha.valor}
                      onChange={(e) => setEditandoFecha({ id: p.id, valor: e.target.value })}
                      className="px-2 py-1 rounded-lg bg-panel-bg border border-panel-border text-sm"
                    />
                    <button type="button" disabled={saving} onClick={() => guardarFecha(p)} className="text-xs text-panel-orange hover:underline">Guardar</button>
                    <button type="button" onClick={() => setEditandoFecha(null)} className="text-xs text-slate-400 hover:underline">Cancelar</button>
                  </span>
                ) : (
                  <span className="flex-1">
                    {new Date(p.payment_date).toLocaleDateString('es-CO')}
                    {p.created_at && diasEntre(p.payment_date, p.created_at) > 0 && (
                      <span className="ml-2 text-xs text-slate-500">digitado el {new Date(p.created_at).toLocaleDateString('es-CO')}</span>
                    )}
                    {puedeCobrar && (
                      <button
                        type="button" onClick={() => setEditandoFecha({ id: p.id, valor: fechaLocalInput(new Date(p.payment_date)) })}
                        title="Corregir la fecha del pago" aria-label="Corregir la fecha del pago"
                        className="ml-2 text-xs text-slate-500 hover:text-panel-orange"
                      >
                        ✏️
                      </button>
                    )}
                  </span>
                )}
                <span className="font-medium">{pesos(p.amount)}</span>
                {puedeCobrar && <button
                  type="button" disabled={saving} onClick={() => handleDeletePayment(p)}
                  title="Eliminar abono" aria-label="Eliminar abono"
                  className="h-8 w-8 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10 disabled:opacity-40"
                >
                  ✕
                </button>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === 'Observaciones' && (
        <div>
          {order.observations && (
            <div className="mb-4 p-3 rounded-lg bg-panel-bg border border-panel-border text-sm">
              <div className="text-slate-400 mb-1">Observaciones originales</div>
              {order.observations}
            </div>
          )}
          <form onSubmit={handleAddNote} className="flex gap-2 mb-4">
            <input
              placeholder="Agregar una nota..."
              value={newNote}
              onChange={(e) => setNewNote(e.target.value)}
              className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-panel-bg border border-panel-border"
            />
            <button className="px-4 py-2 rounded-lg bg-panel-orange font-medium hover:bg-orange-600">Agregar</button>
          </form>
          <ul className="divide-y divide-panel-border/60 text-sm">
            {notes.length === 0 && <li className="py-3 text-slate-500">Sin notas adicionales.</li>}
            {notes.map((n) => (
              <li key={n.id} className="py-2">
                <div className="text-slate-400 text-xs">{new Date(n.created_at).toLocaleString('es-CO')}</div>
                {n.content}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  )
}
