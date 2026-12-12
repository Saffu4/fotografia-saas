import { supabase } from './supabaseClient'
import { pesos } from './utilidades'

// Medio de pago de cada abono (supabase/migracion_2026-12_paso12_medio_pago.sql).
// Si la migración no está, no se pide ni se muestra nada.

export const MEDIOS = {
  efectivo: { nombre: 'Efectivo', icono: '💵' },
  transferencia: { nombre: 'Transferencia', icono: '🏦' },
}
// Atajos para decir por dónde llegó la transferencia (se puede escribir otro).
export const CUENTAS_TRANSFERENCIA = ['Nequi', 'Daviplata', 'Bancolombia', 'BBVA', 'QR']

let hayMedio = null // promesa<boolean>
export function medioActivo() {
  if (!hayMedio) {
    hayMedio = supabase.from('payments').select('medio').limit(1).then(({ error }) => {
      if (error && !['42703', 'PGRST204'].includes(error.code)) { hayMedio = null; return false } // red: reintenta luego
      return !error
    })
  }
  return hayMedio
}

// "Efectivo", "Transferencia (Nequi)", "Sin medio"
export function textoMedio(p) {
  if (!p?.medio) return ''
  const m = MEDIOS[p.medio]?.nombre ?? p.medio
  return p.medio_detalle ? `${m} (${p.medio_detalle})` : m
}

// Datos a guardar: { medio, medio_detalle } o un error si falta elegir.
export function datosMedio(eleccion) {
  if (!eleccion?.medio || !MEDIOS[eleccion.medio]) return { error: 'Elige cómo pagó: efectivo o transferencia.' }
  const detalle = eleccion.medio === 'transferencia' ? String(eleccion.detalle ?? '').trim().slice(0, 40) : ''
  return { datos: { medio: eleccion.medio, medio_detalle: detalle || null } }
}

// Suma por medio: { efectivo, transferencia, sinMedio, porCuenta: { Nequi: n, … } }
export function sumarPorMedio(pagos) {
  const r = { efectivo: 0, transferencia: 0, sinMedio: 0, porCuenta: {} }
  for (const p of pagos ?? []) {
    const n = Number(p.amount) || 0
    if (p.medio === 'efectivo') r.efectivo += n
    else if (p.medio === 'transferencia') {
      r.transferencia += n
      const k = p.medio_detalle || 'Sin detalle'
      r.porCuenta[k] = (r.porCuenta[k] ?? 0) + n
    } else r.sinMedio += n
  }
  return r
}

export const resumenPorMedio = (s) => [
  s.efectivo ? `💵 Efectivo ${pesos(s.efectivo)}` : '',
  s.transferencia ? `🏦 Transferencia ${pesos(s.transferencia)}` : '',
  s.sinMedio ? `Sin marcar ${pesos(s.sinMedio)}` : '',
].filter(Boolean).join(' · ')
