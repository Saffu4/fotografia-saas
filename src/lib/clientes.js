// Reglas de clientes (supabase/migracion_2026-12_paso16_cliente_mostrador.sql).
// Un "cliente de mostrador" (DOCUMENTO, DTF…) es un comodín: solo para
// trabajos que se pagan completos en caja. Los demás clientes necesitan su
// teléfono real.

export const soloDigitos = (t) => String(t ?? '').replace(/\D/g, '')

// Teléfono real: mínimo 7 números y no todo ceros.
export function telefonoValido(t) {
  const d = soloDigitos(t)
  return d.length >= 7 && !/^0+$/.test(d)
}

export const esMostrador = (c) => !!c?.es_mostrador

export const AVISO_MOSTRADOR = 'Cliente de mostrador: solo para trabajos que se pagan completos hoy en caja. Si el cliente deja saldo, regístralo con su nombre y teléfono.'
