import { supabase } from './supabaseClient'

// Recalcula abonado y saldo de un pedido a partir de la tabla de pagos.
// Con migracion_2026-12_paso3 la base de datos ya lo hace sola (trigger);
// esto queda para bases que todavía no tienen ese paso.
export async function recalcularSaldo(orderId) {
  const [{ data: order, error: e1 }, { data: pagos, error: e2 }] = await Promise.all([
    supabase.from('orders').select('total').eq('id', orderId).single(),
    supabase.from('payments').select('amount').eq('order_id', orderId),
  ])
  if (e1 || e2) return { error: e1 ?? e2 }

  const advance = (pagos ?? []).reduce((s, p) => s + Number(p.amount || 0), 0)
  const balance = Math.max(0, Number(order.total || 0) - advance)
  return supabase.from('orders').update({ advance, balance }).eq('id', orderId)
}

// Siguiente número de pedido (00001, 00002...), solo para mostrarlo en el
// formulario. Con migracion_2026-12_paso3 el número definitivo lo asigna la
// base de datos al guardar. Si ese paso no está, se calcula aquí con el mayor
// número existente.
export async function siguienteNumeroPedido() {
  const { data: n, error } = await supabase.rpc('siguiente_numero_pedido')
  if (!error && n) return n
  const { data } = await supabase
    .from('orders')
    .select('order_number')
    .order('order_number', { ascending: false })
    .limit(50)
  const mayor = Math.max(0, ...(data ?? []).map((o) => parseInt(o.order_number, 10)).filter(Number.isFinite))
  return String(mayor + 1).padStart(5, '0')
}

// Elimina un abono y recalcula el saldo del pedido.
export async function eliminarAbono(pago) {
  const { error } = await supabase.from('payments').delete().eq('id', pago.id)
  if (error) return { error }
  return recalcularSaldo(pago.order_id)
}

// Fecha real del pago a partir de un <input type="date"> ("2026-11-15").
// Hoy → null (la base pone la hora actual). Otro día → ese día a mediodía
// (hora local), para que no cambie de fecha por la zona horaria.
// Devuelve undefined si la fecha no sirve (vacía o en el futuro).
export function fechaDePagoISO(valor, hoy = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor ?? '')
  if (!m) return undefined
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)
  if (Number.isNaN(d.getTime())) return undefined
  const fin = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate(), 23, 59, 59)
  if (d > fin) return undefined
  if (d.toDateString() === hoy.toDateString()) return null
  return d.toISOString()
}

// Fecha de un abono para mostrar ("15/11/2026") y, si se digitó otro día,
// cuándo se registró.
export function diasEntre(a, b) {
  const d = (x) => { const t = new Date(x); return new Date(t.getFullYear(), t.getMonth(), t.getDate()) }
  return Math.round((d(b) - d(a)) / 86400000)
}

// Empleados y operador avisan a caja que un cliente va a pagar: caja recibe
// el aviso emergente con ese pedido (migracion_2026-12_paso8_enviar_a_caja.sql).
export async function enviarACaja(orderId) {
  return supabase.from('orders').update({ enviado_a_caja: new Date().toISOString() }).eq('id', orderId)
}

// "hace 5 min", "hace 2 h"
export function haceCuanto(iso, ahora = new Date()) {
  const min = Math.max(0, Math.round((ahora - new Date(iso)) / 60000))
  if (min < 1) return 'hace un momento'
  if (min < 60) return `hace ${min} min`
  const h = Math.round(min / 60)
  return h < 24 ? `hace ${h} h` : new Date(iso).toLocaleDateString('es-CO')
}
