import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../lib/useAuth'
import Modal from './Modal'
import ClientePicker from './ClientePicker'
import CampoDinero from './CampoDinero'
import { ESTADOS_PEDIDO, opcionesCategoria, nombreCanonico, fechaLocalInput, opcionesResponsable, nombreResponsable } from '../lib/constantes'
import { recalcularSaldo, siguienteNumeroPedido } from '../lib/pedidos'
import { aPesosNumero, pesos } from '../lib/utilidades'
import { avisar, confirmar } from './Avisos'
import { useRol } from '../lib/rol'
import ProductosDelPedido from './ProductosDelPedido'
import CorteLaser, { resumenLaser } from './CorteLaser'
import { prepararSalidas, descontarParaPedido, mensajeInventario, usoDePedido, devolverUso, textoUso } from '../lib/inventario'
import { useTiposCliente, descuentoSugerido, motivoDeTipo, validarDescuento, valorNormal, formatoPct, tieneDescuento } from '../lib/descuentos'
import TipoClienteBadge from './TipoClienteBadge'
import { AVISO_MOSTRADOR } from '../lib/clientes'
import MedioPago from './MedioPago'
import { medioActivo, datosMedio } from '../lib/pagos'

export default function PedidoFormModal({ order, inicial, onClose, onSaved }) {
  const { user } = useAuth()
  // Empleados y operador no cobran: el abono se registra en caja. Al editar
  // pueden subir el total (el cliente agregó trabajos), pero no bajarlo
  // (paso 17; la base de datos también lo exige).
  const { puedeCobrar, esOperador } = useRol()
  const [saving, setSaving] = useState(false)
  // Productos del inventario que se usan en este pedido (se descuentan al guardar).
  const [inventario, setInventario] = useState({ productos: [], elegidos: [] })
  // Corte láser (paso 14): líneas de la calculadora. Gustavo (operador) la usa
  // al crear el pedido; caja y el administrador también al editar.
  const [laser, setLaser] = useState([])
  const verLaser = (esOperador || puedeCobrar) && (!order || puedeCobrar)
  // Descuentos (paso 11): solo caja y el administrador los aplican.
  const tiposCliente = useTiposCliente()
  const conDescuento = tiposCliente.activo && puedeCobrar
  const [tipoClienteId, setTipoClienteId] = useState(null)
  // Medio de pago del abono inicial (paso 12).
  const [hayMedio, setHayMedio] = useState(false)
  const [medio, setMedio] = useState({ medio: '', detalle: '' })
  useEffect(() => { medioActivo().then(setHayMedio) }, [])
  const [form, setForm] = useState({
    order_number: '',
    client_id: '',
    date: fechaLocalInput(new Date()),
    work_type: '',
    total: '',
    descuento: '',
    descuento_motivo: '',
    advance: '',
    responsible: '',
    status: 'Pendiente',
    observations: '',
    ...(order ? {} : inicial ?? {}), // datos que vienen de una cita
  })

  useEffect(() => {
    if (order) {
      setForm({
        order_number: order.order_number,
        client_id: order.client_id ?? '',
        date: order.date,
        work_type: nombreCanonico(order.work_type),
        // Quien no cobra edita el total a pagar (no maneja descuentos).
        total: puedeCobrar ? valorNormal(order) : Number(order.total || 0),
        descuento: Number(order.descuento || 0) || '',
        descuento_motivo: order.descuento_motivo ?? '',
        advance: order.advance ?? 0,
        responsible: nombreResponsable(order.responsible),
        status: order.status ?? 'Pendiente',
        observations: order.observations ?? '',
      })
    } else {
      siguienteNumeroPedido().then((n) => setForm((f) => ({ ...f, order_number: n })))
    }
  }, [order, puedeCobrar])

  // Tipo del cliente elegido (Mayorista, Colegio…) para sugerir su descuento.
  useEffect(() => {
    if (!tiposCliente.activo || !form.client_id) return setTipoClienteId(null)
    let vigente = true
    supabase.from('clients').select('tipo_cliente_id').eq('id', form.client_id).single()
      .then(({ data }) => vigente && setTipoClienteId(data?.tipo_cliente_id ?? null))
    return () => { vigente = false }
  }, [form.client_id, tiposCliente.activo])
  const tipoCliente = tiposCliente.tipoDe(tipoClienteId)
  // ¿Es un cliente de mostrador (comodín)? (paso 16; sin esa migración, no).
  const [clienteMostrador, setClienteMostrador] = useState(false)
  useEffect(() => {
    if (!form.client_id) return setClienteMostrador(false)
    let vigente = true
    supabase.from('clients').select('es_mostrador').eq('id', form.client_id).single()
      .then(({ data, error }) => vigente && setClienteMostrador(!error && !!data?.es_mostrador))
    return () => { vigente = false }
  }, [form.client_id])
  const descuento = conDescuento ? aPesosNumero(form.descuento) : 0
  const sugerido = tipoCliente ? descuentoSugerido(aPesosNumero(form.total), tipoCliente.descuento_pct) : 0

  // Al editar, el abonado sale de la tabla de pagos (no se edita aquí).
  const abonado = order ? Number(order.advance || 0) : aPesosNumero(form.advance)
  const aPagar = Math.max(0, aPesosNumero(form.total) - descuento)
  const balance = Math.max(0, aPagar - abonado)

  async function handleSubmit(e) {
    e.preventDefault()
    if (!form.client_id) return avisar('Elige un cliente.', 'error')
    // Solo al crear hay abono inicial. Al editar, form.advance es lo ya abonado
    // (no es un pago nuevo) y no debe pedir medio de pago.
    const abonoInicial = !order && puedeCobrar ? aPesosNumero(form.advance) : 0
    if (!order && aPesosNumero(form.total) <= 0) {
      return avisar('Escribe el total del pedido (mayor que $0).', 'error')
    }
    if (order && !puedeCobrar && aPesosNumero(form.total) < Number(order.total || 0)) {
      return avisar(`Solo caja o el administrador pueden bajar el total (está en ${pesos(order.total)}). Puedes subirlo si el cliente agrega trabajos.`, 'error')
    }
    if (conDescuento) {
      const errDesc = validarDescuento({ subtotal: aPesosNumero(form.total), descuento, motivo: form.descuento_motivo, abonado: order ? abonado : 0 })
      if (errDesc) return avisar(errDesc, 'error')
    }
    const conMedio = hayMedio && abonoInicial > 0 ? datosMedio(medio) : { datos: {} }
    if (conMedio.error) return avisar(conMedio.error, 'error')
    if (!order && abonoInicial > aPagar) {
      return avisar('El abono inicial no puede ser mayor que el total.', 'error')
    }
    if (!puedeCobrar && form.status === 'Cancelado' && (order?.status ?? '') !== 'Cancelado') {
      return avisar('Solo caja o el administrador pueden cancelar pedidos.', 'error')
    }
    const entregaConSaldo = form.status === 'Entregado' && order?.status !== 'Entregado' && balance > 0
    if (entregaConSaldo && !puedeCobrar) {
      return avisar(`Este pedido tiene saldo pendiente de ${pesos(balance)}. El cliente debe pagar en caja antes de entregarlo.`, 'error')
    }
    if (order && entregaConSaldo && !(await confirmar(
      `Este pedido todavía debe ${pesos(balance)}.\n¿Guardarlo como Entregado de todas formas?`,
      { titulo: 'Entregar con saldo pendiente', aceptar: 'Sí, guardar' }
    ))) return
    const corte = resumenLaser(laser, inventario.productos)
    const salidas = prepararSalidas([...inventario.elegidos, ...corte.items], inventario.productos)
    if (salidas.error) return avisar(salidas.error, 'error')
    setSaving(true)

    const payload = {
      order_number: form.order_number,
      client_id: form.client_id || null,
      date: form.date,
      work_type: form.work_type,
      total: aPesosNumero(form.total),
      responsible: form.responsible,
      status: form.status,
      // Lo calculado en corte láser queda escrito en las observaciones.
      observations: corte.descripcion && !form.observations.includes(corte.descripcion)
        ? [form.observations.trim(), corte.descripcion].filter(Boolean).join('\n')
        : form.observations,
    }
    // Con descuentos activos, caja envía el valor normal y el descuento; la
    // base calcula el total (valor normal − descuento).
    if (conDescuento) {
      payload.subtotal = aPesosNumero(form.total)
      payload.descuento = descuento
      payload.descuento_motivo = descuento > 0 ? form.descuento_motivo.trim() : null
      payload.total = aPagar
    }
    // Quien no cobra solo envía el total si lo cambió (sin el paso 17 la base
    // no le deja cambiarlo, y así no falla al editar otros datos).
    if (order && !puedeCobrar && aPesosNumero(form.total) === Number(order.total || 0)) delete payload.total

    // El abono NO se guarda directo en orders.advance: se registra como un
    // pago en la tabla payments. Antes se guardaba directo y, al registrar el
    // siguiente abono, el trigger recalculaba advance = suma de pagos y el
    // abono inicial desaparecía.
    let error
    let orderId = order?.id
    if (order) {
      ;({ error } = await supabase.from('orders').update(payload).eq('id', order.id))
    } else {
      // Si otra persona tomó el mismo número al mismo tiempo, se intenta con
      // el siguiente (la base rechaza números repetidos con el código 23505).
      let created
      let numero = payload.order_number
      for (let intento = 0; intento < 5; intento++) {
        ;({ data: created, error } = await supabase
          .from('orders')
          .insert({ ...payload, order_number: numero, advance: 0, balance: payload.total, user_id: user.id })
          .select('id, order_number')
          .single())
        if (error?.code !== '23505') break
        numero = await siguienteNumeroPedido()
      }
      orderId = created?.id
      if (created?.order_number) payload.order_number = created.order_number // el que asignó la base
    }

    // Lo usado del inventario se descuenta apenas el pedido existe. Si no
    // alcanza (otra persona lo usó al mismo tiempo), el pedido queda guardado
    // y se avisa para corregirlo.
    let avisoInventario = ''
    if (!error && orderId && salidas.items.length) {
      const { error: errInv } = await descontarParaPedido(orderId, salidas.items)
      if (errInv) avisoInventario = `No se descontó del inventario: ${mensajeInventario(errInv)} Revísalo en Inventario.`
      // Ya se intentó: si el formulario sigue abierto y se guarda otra vez,
      // no se descuenta dos veces.
      setInventario((i) => ({ ...i, elegidos: [] }))
      setLaser([])
    }

    if (!order) {
      // Si el pedido ya se creó pero el abono falla, NO se deja el formulario
      // abierto: volver a guardar crearía un pedido repetido.
      if (!error && abonoInicial > 0) {
        const { error: errAbono } = await supabase.from('payments').insert({ order_id: orderId, amount: abonoInicial, ...conMedio.datos })
        if (errAbono) {
          setSaving(false)
          avisar(`Pedido #${payload.order_number} creado, pero el abono no se registró (${errAbono.message}). Regístralo en Caja.${avisoInventario ? ' ' + avisoInventario : ''}`, 'error')
          onSaved({ id: orderId, nuevo: true })
          return
        }
      }
    }

    if (!error && orderId) ({ error } = await recalcularSaldo(orderId))

    setSaving(false)
    if (error) {
      avisar('Error al guardar el pedido: ' + error.message, 'error')
      return
    }
    if (order && form.status === 'Cancelado' && order.status !== 'Cancelado') {
      const uso = await usoDePedido(orderId)
      if (uso.length && await confirmar(`Este pedido usó: ${textoUso(uso)}.\n¿Devolverlos al inventario? (Si ya se gastaron o dañaron, elige Cancelar y quedan descontados).`,
        { titulo: 'Productos del inventario', aceptar: 'Sí, devolver' })) {
        const r = await devolverUso(orderId, uso)
        if (r.error) avisoInventario = 'No se devolvieron al inventario: ' + mensajeInventario(r.error)
      }
    }
    if (avisoInventario) avisar(`Pedido #${payload.order_number} guardado. ${avisoInventario}`, 'error')
    else avisar(order ? 'Pedido actualizado'
      : puedeCobrar ? `Pedido #${payload.order_number} creado`
      : `Pedido #${payload.order_number} creado. El cliente debe pasar a caja a pagar.`)
    onSaved({ id: orderId, nuevo: !order })
  }

  return (
    <Modal title={order ? 'Editar Pedido' : 'Agregar Nuevo Pedido'} onClose={onClose} wide>
      <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="col-span-full flex items-center justify-between text-sm text-slate-400">
          <span>Pedido <b className="text-slate-200">#{form.order_number || '…'}</b></span>
          <span className="text-xs">El número se asigna solo</span>
        </div>

        <div className="col-span-full">
          <label className="block text-sm mb-1 text-slate-300">Cliente *</label>
          <ClientePicker required value={form.client_id} onChange={(id) => setForm((f) => ({ ...f, client_id: id }))} />
          {clienteMostrador && (
            <p className="mt-1.5 rounded-md bg-amber-500/10 border border-amber-500/30 px-2.5 py-1.5 text-xs text-amber-200">🧾 {AVISO_MOSTRADOR}</p>
          )}
          {tipoCliente && (
            <div className="mt-1.5 text-xs text-slate-400">
              <TipoClienteBadge tipo={tipoCliente} />
              {!conDescuento && Number(tipoCliente.descuento_pct) > 0 && <span className="ml-2">Escribe el valor normal: caja aplica el descuento al cobrar.</span>}
            </div>
          )}
        </div>

        <div>
          <label className="block text-sm mb-1 text-slate-300">Tipo de trabajo *</label>
          <select
            required
            value={form.work_type}
            onChange={(e) => setForm({ ...form, work_type: e.target.value })}
            className="w-full px-3 py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange"
          >
            <option value="">Elige el tipo...</option>
            {opcionesCategoria(form.work_type, 'pedidos').map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-sm mb-1 text-slate-300">Fecha *</label>
          <input
            type="date" required
            value={form.date}
            onChange={(e) => setForm({ ...form, date: e.target.value })}
            className="w-full px-3 py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange"
          />
        </div>

        <div>
          <label className="block text-sm mb-1 text-slate-300">{conDescuento ? 'Valor normal *' : 'Total *'}</label>
          <CampoDinero
            required
            value={form.total}
            onChange={(v) => setForm((f) => ({ ...f, total: v }))}
            className="py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange"
          />
          {order && !puedeCobrar && (
            <p className="mt-1 text-xs text-slate-500">
              {aPesosNumero(form.total) > Number(order.total || 0)
                ? `Sube ${pesos(aPesosNumero(form.total) - Number(order.total || 0))}: el cliente paga la diferencia en caja.`
                : 'Si el cliente agrega trabajos, sube el total. Para bajarlo, caja.'}
              {tieneDescuento(order) && <span className="ml-1 text-violet-300">(ya tiene descuento de {pesos(order.descuento)})</span>}
            </p>
          )}
        </div>
        <div>
          <label className="block text-sm mb-1 text-slate-300">{order ? 'Abonado' : puedeCobrar ? 'Abono inicial' : 'Abono'}</label>
          {!order && !puedeCobrar ? (
            <p className="px-3 py-2 text-sm text-amber-300">💵 El cliente paga en caja.</p>
          ) : order ? (
            <>
              <div className="px-3 py-2 text-slate-200">{pesos(abonado)}</div>
              <p className="text-xs text-slate-500">Los abonos se agregan en 👁️ Ver → Abonos / Pagos.</p>
            </>
          ) : (
            <CampoDinero
              value={form.advance}
              onChange={(v) => setForm((f) => ({ ...f, advance: v }))}
              className="py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange"
            />
          )}
        </div>
        {!order && puedeCobrar && hayMedio && aPesosNumero(form.advance) > 0 && (
          <div className="col-span-full">
            <label className="block text-sm mb-1 text-slate-300">¿Cómo pagó el abono? *</label>
            <MedioPago valor={medio} onChange={setMedio} />
          </div>
        )}

        {conDescuento && (
          <div className="col-span-full rounded-lg border border-violet-500/30 bg-violet-500/5 p-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-violet-200">🏷️ Descuento</span>
              <div className="w-36">
                <CampoDinero
                  value={form.descuento}
                  onChange={(v) => setForm((f) => ({ ...f, descuento: v }))}
                  className="py-1.5 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-violet-400"
                />
              </div>
              {sugerido > 0 && descuento !== sugerido && (
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, descuento: sugerido, descuento_motivo: f.descuento_motivo.trim() ? f.descuento_motivo : motivoDeTipo(tipoCliente) }))}
                  className="px-2.5 py-1 rounded-md bg-violet-600/30 text-violet-100 text-xs hover:bg-violet-600/40"
                >
                  Aplicar {formatoPct(tipoCliente.descuento_pct)} de {tipoCliente.nombre} ({pesos(sugerido)})
                </button>
              )}
              {descuento > 0 && <span className="text-slate-300">Total a pagar: <b>{pesos(aPagar)}</b></span>}
            </div>
            {descuento > 0 && (
              <input
                maxLength={120} required
                placeholder="Motivo del descuento (ej. Mayorista 10%, convenio colegio…)"
                value={form.descuento_motivo}
                onChange={(e) => setForm({ ...form, descuento_motivo: e.target.value })}
                className="w-full px-3 py-1.5 rounded-lg bg-panel-bg border border-panel-border text-sm outline-none focus:border-violet-400"
              />
            )}
          </div>
        )}

        <div className="col-span-full flex items-center justify-between rounded-lg bg-panel-bg/60 border border-panel-border px-4 py-3 text-sm">
          <span className="text-slate-400">Saldo pendiente</span>
          <span className={`text-lg font-bold ${balance > 0 ? 'text-amber-400' : 'text-green-400'}`}>{pesos(balance)}</span>
        </div>

        <div>
          <label className="block text-sm mb-1 text-slate-300">Responsable *</label>
          <select
            required
            value={form.responsible}
            onChange={(e) => setForm({ ...form, responsible: e.target.value })}
            className="w-full px-3 py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange"
          >
            <option value="">Elige quién lo atiende...</option>
            {opcionesResponsable(form.responsible).map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-sm mb-1 text-slate-300">Estado *</label>
          <select
            value={form.status}
            onChange={(e) => setForm({ ...form, status: e.target.value })}
            className="w-full px-3 py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange"
          >
            {ESTADOS_PEDIDO.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>

        {verLaser && (
          <CorteLaser
            productos={inventario.productos}
            lineas={laser}
            onChange={setLaser}
            onTotal={(t) => setForm((f) => ({ ...f, total: t }))}
          />
        )}

        <ProductosDelPedido orderId={order?.id} valor={inventario} onChange={setInventario} />

        <div className="col-span-full">
          <label className="block text-sm mb-1 text-slate-300">Observaciones</label>
          <textarea
            rows={3}
            placeholder="Detalles adicionales del pedido..."
            value={form.observations}
            onChange={(e) => setForm({ ...form, observations: e.target.value })}
            className="w-full px-3 py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange"
          />
        </div>

        <div className="col-span-full flex justify-end gap-3 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-panel-border text-slate-300 hover:bg-white/5">
            Cancelar
          </button>
          <button disabled={saving} className="px-4 py-2 rounded-lg bg-panel-orange font-medium hover:bg-orange-600 disabled:opacity-50">
            {saving ? 'Guardando...' : order ? 'Guardar cambios' : 'Crear pedido'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
