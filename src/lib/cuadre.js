import { supabase } from './supabaseClient'

// Cuadre de caja (supabase/migracion_2026-12_paso15_cuadre_caja.sql).
// Los días son en hora de Colombia (UTC−5, sin horario de verano).

export const TIPOS_SALIDA = {
  gasto: { nombre: 'Gasto del local', icono: '🧾' },
  proveedor: { nombre: 'Pago a proveedor', icono: '📦' },
  retiro: { nombre: 'Retiro del dueño', icono: '🏦' },
}

// "2026-12-14" de hoy en Colombia.
export function hoyBogota(ahora = new Date()) {
  return new Date(ahora.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 10)
}
// Rango [inicio, fin) en UTC de un día (o de varios) de Colombia.
export function rangoDia(fecha, dias = 1) {
  const inicio = new Date(`${fecha}T00:00:00-05:00`)
  const fin = new Date(inicio.getTime() + dias * 86400000)
  return { desde: inicio.toISOString(), hasta: fin.toISOString() }
}
export function sumarDias(fecha, n) {
  const d = new Date(`${fecha}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
export const fechaLarga = (fecha) => {
  const t = new Date(`${fecha}T12:00:00Z`).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  return t.charAt(0).toUpperCase() + t.slice(1)
}

const SIN_MIGRACION = ['PGRST202', '42883', 'PGRST205', '42P01']
export const faltaCuadre = (error) => !!error && SIN_MIGRACION.includes(error.code)

// Todo lo de un día: resumen, cierre (si lo hay), abonos y salidas.
export async function cargarDia(fecha) {
  const { desde, hasta } = rangoDia(fecha)
  const [res, cierre, pagos, salidas, cambios] = await Promise.all([
    supabase.rpc('resumen_caja', { p_fecha: fecha }),
    supabase.from('cierres_caja').select('*').eq('fecha', fecha).maybeSingle(),
    supabase.from('payments')
      .select('id, amount, payment_date, created_at, medio, medio_detalle, verificado_en, orders(order_number, clients(name))')
      .gte('payment_date', desde).lt('payment_date', hasta).order('payment_date'),
    supabase.from('caja_salidas').select('id, fecha, tipo, monto, concepto').gte('fecha', desde).lt('fecha', hasta).order('fecha'),
    // Paso 17: abonos arreglados después de cerrar. Si falta la migración, no hay lista.
    supabase.from('caja_cambios_cerrado').select('*').eq('fecha', fecha).order('hecho_en'),
  ])
  const error = res.error || cierre.error || pagos.error || salidas.error
  return {
    error,
    sinMigracion: faltaCuadre(res.error),
    resumen: res.data ?? null,
    cierre: cierre.data ?? null,
    pagos: pagos.data ?? [],
    salidas: salidas.data ?? [],
    cambios: cambios.error ? [] : cambios.data ?? [],
  }
}

// Cambios hechos a un día cerrado después de su último cierre (si se reabrió
// y se volvió a cerrar, los anteriores ya quedaron dentro del nuevo cierre).
export function cambiosDespuesDelCierre(cambios, cierre) {
  if (!cierre) return []
  const desde = new Date(cierre.cerrado_en).getTime()
  return (cambios ?? []).filter((c) => new Date(c.hecho_en).getTime() > desde)
}

export const efectoEfectivo = (cambios) => (cambios ?? []).reduce((t, c) => t + Number(c.efecto_efectivo || 0), 0)

// Efectivo que debería haber en el cajón.
export function esperado(resumen) {
  if (!resumen) return 0
  return Number(resumen.base || 0) + Number(resumen.efectivo_cobrado || 0) - Number(resumen.salidas || 0)
}

export async function historialCierres(limite = 31) {
  const { data, error } = await supabase.from('cierres_caja').select('*').order('fecha', { ascending: false }).limit(limite)
  return { cierres: data ?? [], error }
}

// ---------- Exportar a Excel (CSV con ; y BOM, como lo abre Excel en Colombia) ----------
const celda = (v) => {
  if (v == null) return ''
  if (typeof v === 'number') return String(Math.round(v * 100) / 100).replace('.', ',')
  const s = String(v)
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
export const fechaCO = (iso) => new Date(iso).toLocaleDateString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric' })

// filas: Fecha;Tipo;Categoría;Concepto;Medio;Ingreso;Egreso
export function filasContables(pagos, salidas) {
  const filas = []
  for (const p of pagos) {
    const cliente = p.orders?.clients?.name ? ` - ${p.orders.clients.name}` : ''
    const medio = p.medio === 'efectivo' ? 'Efectivo' : p.medio === 'transferencia' ? `Transferencia${p.medio_detalle ? ` ${p.medio_detalle}` : ''}` : 'Sin medio'
    filas.push({ orden: p.payment_date, fecha: fechaCO(p.payment_date), tipo: 'Ingreso', categoria: 'Abono pedido', concepto: `Pedido #${p.orders?.order_number ?? '—'}${cliente}`, medio, ingreso: Number(p.amount), egreso: null })
  }
  for (const s of salidas) {
    filas.push({ orden: s.fecha, fecha: fechaCO(s.fecha), tipo: 'Egreso', categoria: TIPOS_SALIDA[s.tipo]?.nombre ?? s.tipo, concepto: s.concepto, medio: 'Efectivo', ingreso: null, egreso: Number(s.monto) })
  }
  return filas.sort((a, b) => new Date(a.orden) - new Date(b.orden))
}

export function csvContable(filas) {
  const enc = ['Fecha', 'Tipo', 'Categoría', 'Concepto', 'Medio', 'Ingreso', 'Egreso']
  const lineas = [enc.join(';'), ...filas.map((f) => [f.fecha, f.tipo, f.categoria, f.concepto, f.medio, f.ingreso, f.egreso].map(celda).join(';'))]
  const ingresos = filas.reduce((s, f) => s + (f.ingreso || 0), 0)
  const egresos = filas.reduce((s, f) => s + (f.egreso || 0), 0)
  lineas.push(['', '', '', 'TOTAL', '', ingresos, egresos].map(celda).join(';'))
  return '﻿' + lineas.join('\r\n')
}

// Abonos y salidas de un rango de días (para exportar el mes).
export async function movimientosRango(desdeFecha, dias) {
  const { desde, hasta } = rangoDia(desdeFecha, dias)
  const [pagos, salidas] = await Promise.all([
    supabase.from('payments').select('amount, payment_date, medio, medio_detalle, orders(order_number, clients(name))')
      .gte('payment_date', desde).lt('payment_date', hasta).order('payment_date').limit(5000),
    supabase.from('caja_salidas').select('fecha, tipo, monto, concepto').gte('fecha', desde).lt('fecha', hasta).order('fecha').limit(5000),
  ])
  return { error: pagos.error || salidas.error, pagos: pagos.data ?? [], salidas: salidas.data ?? [] }
}

export function descargarTexto(texto, nombre) {
  const url = URL.createObjectURL(new Blob([texto], { type: 'text/csv;charset=utf-8' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: nombre })
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
