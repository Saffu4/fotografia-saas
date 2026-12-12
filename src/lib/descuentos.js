import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { pesos } from './utilidades'

// Tipos de cliente y descuentos (supabase/migracion_2026-12_paso11_descuentos.sql).
// Si la migración no está, todo sigue como antes: sin tipos ni descuentos.

const SIN_TABLA = ['PGRST205', '42P01']

let cache = null // promesa: { tipos, activo }

export function cargarTiposCliente({ refrescar = false } = {}) {
  if (!cache || refrescar) {
    cache = supabase.from('tipos_cliente').select('id, nombre, descuento_pct, activo, orden').order('orden').order('nombre')
      .then(({ data, error }) => {
        if (error && !SIN_TABLA.includes(error.code)) { cache = null; return { tipos: [], activo: false } } // red: reintenta luego
        return { tipos: data ?? [], activo: !error }
      })
  }
  return cache
}

// Hook: { tipos, activo, cargando, tipoDe(id) }
export function useTiposCliente() {
  const [estado, setEstado] = useState({ tipos: [], activo: false, cargando: true })
  useEffect(() => {
    let vigente = true
    cargarTiposCliente().then((r) => vigente && setEstado({ ...r, cargando: false }))
    return () => { vigente = false }
  }, [])
  return { ...estado, tipoDe: (id) => estado.tipos.find((t) => t.id === id) ?? null }
}

// Descuento sugerido en pesos para un tipo de cliente (redondeado al peso).
export function descuentoSugerido(subtotal, pct) {
  const s = Number(subtotal) || 0
  const p = Number(pct) || 0
  if (s <= 0 || p <= 0) return 0
  return Math.round((s * Math.min(p, 100)) / 100)
}

export const motivoDeTipo = (tipo) => tipo ? `${tipo.nombre}${Number(tipo.descuento_pct) > 0 ? ` ${formatoPct(tipo.descuento_pct)}` : ''}` : ''

export function formatoPct(pct) {
  const n = Number(pct) || 0
  return `${Number.isInteger(n) ? n : n.toLocaleString('es-CO', { maximumFractionDigits: 2 })}%`
}

// Valida lo que caja escribe. Devuelve un mensaje de error o ''.
export function validarDescuento({ subtotal, descuento, motivo, abonado = 0 }) {
  const s = Number(subtotal) || 0
  const d = Number(descuento) || 0
  if (d < 0) return 'El descuento no puede ser negativo.'
  if (d === 0) return ''
  if (d > s) return `El descuento (${pesos(d)}) no puede ser mayor que el valor del pedido (${pesos(s)}).`
  if (!String(motivo ?? '').trim()) return 'Escribe el motivo del descuento.'
  if (s - d < (Number(abonado) || 0)) return `Con ese descuento el total (${pesos(s - d)}) queda por debajo de lo ya abonado (${pesos(abonado)}).`
  return ''
}

// Valor normal de un pedido (los viejos no tienen subtotal).
export const valorNormal = (order) => order?.subtotal != null ? Number(order.subtotal) : Number(order?.total || 0) + Number(order?.descuento || 0)
export const tieneDescuento = (order) => Number(order?.descuento || 0) > 0
