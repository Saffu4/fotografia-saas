import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import Modal from './Modal'
import CampoDinero from './CampoDinero'
import { ESTADOS_PEDIDO, categoriaDe, fechaLocalInput } from '../lib/constantes'
import { recalcularSaldo, eliminarAbono, fechaDePagoISO, diasEntre, enviarACaja } from '../lib/pedidos'
import { pesos, aPesosNumero, enlaceWhatsApp, telefonoWhatsApp } from '../lib/utilidades'
import { avisar, confirmar } from './Avisos'
import { htmlRecibo, generarReciboPdf, nombreArchivoRecibo, descargar } from '../lib/recibo'
import { useRol } from '../lib/rol'
import UsoInventarioPedido from './UsoInventarioPedido'
import { usoDePedido, devolverUso, textoUso, mensajeInventario } from '../lib/inventario'
import { useTiposCliente, valorNormal, tieneDescuento, formatoPct } from '../lib/descuentos'
import DescuentoPedido from './DescuentoPedido'
import TipoClienteBadge from './TipoClienteBadge'
import MedioPago from './MedioPago'
import { medioActivo, datosMedio, textoMedio, MEDIOS } from '../lib/pagos'
// Escapa texto antes de meterlo en el HTML del recibo impreso.

const TABS = ['Detalles Generales', 'Abonos / Pagos', 'Observaciones']

export default function PedidoDetalleModal({ orderId, onClose, onChanged, tabInicial }) {
  const { puedeCobrar } = useRol()
  const tiposCliente = useTiposCliente() // descuentos por tipo de cliente (paso 11)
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
  const [editandoMonto, setEditandoMonto] = useState(null) // { id, valor }
  // Medio de pago del abono (paso 12). Sin la migración no se pide.
  const [hayMedio, setHayMedio] = useState(false)
  const [medio, setMedio] = useState({ medio: '', detalle: '' })
  useEffect(() => { medioActivo().then(setHayMedio) }, [])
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
  // Al cancelar: si el pedido usó productos del inventario, pregunta si
  // vuelven a la bodega (si ya se gastaron, se dejan descontados).
  const [versionUso, setVersionUso] = useState(0)
  async function ofrecerDevolucion() {
    const uso = await usoDePedido(orderId)
    if (!uso.length) return
    if (!(await confirmar(`Este pedido usó: ${textoUso(uso)}.\n¿Devolverlos al inventario? (Si ya se gastaron o dañaron, elige Cancelar y quedan descontados).`,
      { titulo: 'Productos del inventario', aceptar: 'Sí, devolver' }))) return
    const { error } = await devolverUso(orderId, uso)
    if (error) return avisar('No se devolvieron al inventario: ' + mensajeInventario(error), 'error')
    avisar('Productos devueltos al inventario')
    setVersionUso((v) => v + 1)
  }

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
    if (nuevo === 'Cancelado' && anterior !== 'Cancelado') await ofrecerDevolucion()
    onChanged()
  }

  async function handleAddPayment(e) {
    e.preventDefault()
    const amount = aPesosNumero(newPayment)
    if (!amount || amount <= 0 || saving) return
    const fecha = fechaDePagoISO(fechaPago)
    if (fecha === undefined) return avisar('La fecha del pago no puede ser futura.', 'error')
    const conMedio = hayMedio ? datosMedio(medio) : { datos: {} }
    if (conMedio.error) return avisar(conMedio.error, 'error')
    const saldo = Number(order.balance || 0)
    if (amount > saldo && !(await confirmar(`El abono (${pesos(amount)}) es mayor que el saldo pendiente (${pesos(saldo)}).\n¿Registrarlo de todas formas?`, { titulo: 'Abono mayor que el saldo', aceptar: 'Registrar' }))) return
    setSaving(true)
    const { error } = await supabase.from('payments').insert({ order_id: orderId, amount, ...conMedio.datos, ...(fecha ? { payment_date: fecha } : {}) })
    if (error) { setSaving(false); return avisar('Error: ' + error.message, 'error') }
    const { error: errSaldo } = await recalcularSaldo(orderId)
    if (errSaldo) avisar('El abono se guardó, pero no se pudo actualizar el saldo: ' + errSaldo.message, 'error')
    setNewPayment('')
    setMedio({ medio: '', detalle: '' })
    setFechaPago(fechaLocalInput(new Date()))
    const comoPago = conMedio.datos.medio ? ` en ${textoMedio(conMedio.datos).toLowerCase()}` : ''
    avisar(fecha ? `Abono de ${pesos(amount)}${comoPago} registrado con fecha ${new Date(fecha).toLocaleDateString('es-CO')}` : `Abono de ${pesos(amount)}${comoPago} registrado`)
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

  // Corregir el valor de un abono (también de un día con la caja cerrada:
  // la base lo anota en el cuadre de ese día).
  async function guardarMonto(p) {
    const amount = aPesosNumero(editandoMonto.valor)
    if (!(amount > 0)) return avisar('El abono debe ser mayor que $0.', 'error')
    if (amount === Number(p.amount)) return setEditandoMonto(null)
    setSaving(true)
    const { error } = await supabase.from('payments').update({ amount }).eq('id', p.id)
    if (error) { setSaving(false); return avisar('Error: ' + error.message, 'error') }
    const { error: errSaldo } = await recalcularSaldo(orderId)
    setSaving(false)
    if (errSaldo) avisar('El abono se corrigió, pero no se pudo actualizar el saldo: ' + errSaldo.message, 'error')
    else avisar(`Abono corregido: ${pesos(p.amount)} → ${pesos(amount)}`)
    setEditandoMonto(null)
    setUltimoAbono(null)
    await loadAll()
    onChanged()
  }

  // Corregir el medio de un abono ya registrado (o marcarlo en los viejos).
  async function cambiarMedio(p, nuevo) {
    if (!nuevo || nuevo === p.medio) return
    setSaving(true)
    const { error } = await supabase.from('payments').update({ medio: nuevo }).eq('id', p.id)
    setSaving(false)
    if (error) return avisar('Error: ' + error.message, 'error')
    avisar(`Abono marcado como ${MEDIOS[nuevo].nombre.toLowerCase()}`)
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

  // El logo vive en /public. URL absoluta: la ventana de impresión y el PDF
  // son documentos nuevos y en blanco.
  const logoUrl = `${window.location.origin}/logo.jpg`

  function handlePrint() {
    const win = window.open('', '_blank')
    win.document.write(htmlRecibo({ order, client, payments }, { logoUrl }))
    win.document.close()
    win.onload = () => win.print()
  }

  // Recibo en PDF por WhatsApp (computador): descarga el PDF y abre el chat
  // del cliente con un mensaje corto; caja arrastra el PDF al chat.
  // En celular, si el navegador lo permite, se comparte el PDF directo.
  const [generandoPdf, setGenerandoPdf] = useState(false)
  async function enviarReciboPdf() {
    if (generandoPdf) return
    const mensaje = `Hola ${client?.name?.split(' ')[0] ?? ''}, te enviamos el recibo de tu pedido #${order.order_number} de ${empresa}. ` +
      (Number(order.balance) > 0 ? `Saldo pendiente: ${pesos(order.balance)}.` : 'Tu pedido está pagado. ¡Gracias!')
    const esCelular = window.matchMedia?.('(pointer: coarse)').matches
    // La ventana del chat se abre ya (en el clic) para que el navegador no la bloquee.
    const chat = esCelular ? null : window.open('', '_blank')
    setGenerandoPdf(true)
    try {
      const blob = await generarReciboPdf({ order, client, payments }, { logoUrl })
      const nombre = nombreArchivoRecibo(order, client)
      const archivo = new File([blob], nombre, { type: 'application/pdf' })
      if (esCelular && navigator.canShare?.({ files: [archivo] })) {
        try {
          await navigator.share({ files: [archivo], text: mensaje })
          return
        } catch (e) {
          if (e?.name === 'AbortError') return // cerró el menú de compartir
        }
      }
      descargar(blob, nombre)
      const url = enlaceWhatsApp(client?.phone, mensaje)
      if (chat) chat.location.href = url
      else window.open(url, '_blank')
      avisar(`Recibo descargado: "${nombre}". Arrástralo al chat de WhatsApp que se abrió.`)
    } catch (e) {
      chat?.close()
      avisar('No se pudo crear el PDF: ' + (e?.message ?? e), 'error')
    } finally {
      setGenerandoPdf(false)
    }
  }

  const empresa = import.meta.env.VITE_COMPANY_NAME || 'el estudio'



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
        <button
          type="button" onClick={enviarReciboPdf} disabled={generandoPdf}
          title="Descarga el recibo en PDF y abre el chat de WhatsApp del cliente"
          className="text-sm px-3 py-1.5 rounded-lg bg-green-600 hover:bg-green-500 text-white disabled:opacity-60"
        >
          {generandoPdf ? 'Creando PDF…' : '📄 Enviar recibo PDF'}
        </button>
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
              <div className="font-medium">{client?.name ?? '—'} <TipoClienteBadge tipo={tiposCliente.tipoDe(client?.tipo_cliente_id)} />{client?.es_mostrador && <span className="ml-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-200">🧾 Mostrador</span>}</div>
              {client?.es_mostrador && Number(order.balance) > 0 && order.status !== 'Cancelado' && (
                <p className="mt-1 text-xs text-amber-300">Cliente de mostrador con saldo: cóbralo completo hoy o cambia el cliente por el real (✏️ Editar).</p>
              )}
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
            <UsoInventarioPedido key={versionUso} orderId={orderId} puedeDevolver={puedeCobrar} />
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
              {tieneDescuento(order) && (
                <>
                  <div className="flex justify-between"><span className="text-slate-400">Valor normal</span><span>{pesos(valorNormal(order))}</span></div>
                  <div className="flex justify-between gap-2"><span className="text-violet-300">Descuento <span className="text-xs text-slate-400">({order.descuento_motivo})</span></span><span className="text-violet-300 whitespace-nowrap">−{pesos(order.descuento)}</span></div>
                </>
              )}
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
                <button
                  type="button" onClick={enviarReciboPdf} disabled={generandoPdf}
                  className="px-3 py-2 rounded-lg bg-green-600 hover:bg-green-500 text-white font-medium disabled:opacity-60"
                >
                  {generandoPdf ? 'Creando PDF…' : '📄 Enviar recibo PDF por WhatsApp'}
                </button>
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
              {(() => {
                const t = tiposCliente.tipoDe(client?.tipo_cliente_id)
                return t && Number(t.descuento_pct) > 0 && !tieneDescuento(order)
                  ? ` Cliente ${t.nombre}: caja aplica el ${formatoPct(t.descuento_pct)} de descuento al cobrar.` : ''
              })()}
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
          {tiposCliente.activo && order.status !== 'Cancelado' && (
            <DescuentoPedido
              key={`${order.descuento}-${order.total}-${order.advance}`}
              order={order}
              tipo={tiposCliente.tipoDe(client?.tipo_cliente_id)}
              onSaved={async () => { await loadAll(); onChanged() }}
            />
          )}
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
            {hayMedio && (
              <div className="w-full">
                <MedioPago valor={medio} onChange={setMedio} />
              </div>
            )}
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
                {hayMedio && (puedeCobrar ? (
                  <select
                    value={p.medio ?? ''} disabled={saving}
                    onChange={(e) => cambiarMedio(p, e.target.value)}
                    aria-label="Medio de pago del abono" title={textoMedio(p) || 'Sin medio registrado'}
                    className={`px-1.5 py-1 rounded-md bg-panel-bg border text-xs ${p.medio ? 'border-panel-border text-slate-300' : 'border-amber-500/50 text-amber-300'}`}
                  >
                    <option value="" disabled>Sin medio</option>
                    {Object.entries(MEDIOS).map(([k, m]) => <option key={k} value={k}>{m.icono} {k === p.medio ? textoMedio(p) : m.nombre}</option>)}
                  </select>
                ) : p.medio ? <span className="text-xs text-slate-400">{MEDIOS[p.medio]?.icono} {textoMedio(p)}</span> : null)}
                {editandoMonto?.id === p.id ? (
                  <span className="flex items-center gap-1.5">
                    <span className="w-28">
                      <CampoDinero
                        value={editandoMonto.valor}
                        onChange={(v) => setEditandoMonto({ id: p.id, valor: v })}
                        className="py-1 rounded-md bg-panel-bg border border-panel-border text-sm outline-none focus:border-panel-orange"
                      />
                    </span>
                    <button type="button" disabled={saving} onClick={() => guardarMonto(p)} className="text-xs text-panel-orange hover:underline">Guardar</button>
                    <button type="button" onClick={() => setEditandoMonto(null)} className="text-xs text-slate-400 hover:underline">Cancelar</button>
                  </span>
                ) : puedeCobrar ? (
                  <button
                    type="button" onClick={() => setEditandoMonto({ id: p.id, valor: Number(p.amount) })}
                    title="Corregir el valor del abono" aria-label={`Corregir el valor del abono de ${pesos(p.amount)}`}
                    className="font-medium hover:text-panel-orange hover:underline decoration-dotted"
                  >
                    {pesos(p.amount)}
                  </button>
                ) : <span className="font-medium">{pesos(p.amount)}</span>}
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
