import { supabase } from './supabaseClient'

// Inventario (supabase/migracion_2026-12_paso10_inventario.sql).
// La existencia SOLO cambia con movimientos: entrada, salida, ajuste o
// devolución. La base rechaza dejar algo en negativo y revisa quién puede
// hacer cada cosa; aquí solo se ajusta lo que se muestra.

// Códigos de "la tabla no existe" (migración sin correr): se esconde el inventario.
const SIN_TABLA = ['PGRST205', '42P01', 'PGRST200']
export const faltaMigracion = (error) => !!error && SIN_TABLA.includes(error.code)

export const TIPOS_MOVIMIENTO = {
  entrada: { nombre: 'Entrada', color: 'text-green-400' },
  salida: { nombre: 'Salida', color: 'text-amber-300' },
  ajuste: { nombre: 'Ajuste por conteo', color: 'text-sky-300' },
  devolucion: { nombre: 'Devolución', color: 'text-violet-300' },
}

export async function listarProductos({ soloActivos = false } = {}) {
  let q = supabase.from('productos').select('id, nombre, unidad, existencia, minimo, costo, activo, updated_at').order('nombre')
  if (soloActivos) q = q.eq('activo', true)
  const { data, error } = await q
  return { productos: data ?? [], error, sinInventario: faltaMigracion(error) }
}

// ¿Está por acabarse? (el mínimo 0 significa "no avisar").
export const estaBajo = (p) => p.minimo > 0 ? p.existencia <= p.minimo : p.existencia === 0

// Junta los productos elegidos (el mismo producto dos veces se suma) y
// revisa que alcance. Devuelve { items, error }.
export function prepararSalidas(elegidos, productos) {
  const porId = new Map()
  for (const e of elegidos ?? []) {
    const cantidad = Math.trunc(Number(e.cantidad))
    if (!e.producto_id || !(cantidad > 0)) continue
    porId.set(e.producto_id, (porId.get(e.producto_id) ?? 0) + cantidad)
  }
  const items = []
  for (const [producto_id, cantidad] of porId) {
    const p = productos.find((x) => x.id === producto_id)
    if (!p) return { items: [], error: 'Uno de los productos ya no está disponible. Vuelve a elegirlo.' }
    if (cantidad > p.existencia) {
      return { items: [], error: `No hay suficiente "${p.nombre}": quedan ${p.existencia}, pediste ${cantidad}.` }
    }
    items.push({ producto_id, cantidad, nombre: p.nombre })
  }
  return { items, error: null }
}

// Descuenta del inventario lo usado en un pedido (una sola operación: o se
// descuenta todo, o nada).
export async function descontarParaPedido(orderId, items) {
  if (!items.length) return { error: null }
  const filas = items.map((i) => ({ producto_id: i.producto_id, tipo: 'salida', cantidad: -i.cantidad, order_id: orderId }))
  const { error } = await supabase.from('inventario_movimientos').insert(filas)
  return { error }
}

export async function registrarMovimiento({ producto_id, tipo, cantidad, costo_unitario = null, order_id = null, nota = null }) {
  const { data, error } = await supabase
    .from('inventario_movimientos')
    .insert({ producto_id, tipo, cantidad, costo_unitario, order_id, nota: nota?.trim() || null })
    .select('existencia_despues')
    .single()
  return { data, error }
}

// Lo que se usó en un pedido, neto por producto (salidas menos devoluciones).
export function usoPorProducto(movimientos) {
  const porId = new Map()
  for (const m of movimientos ?? []) {
    if (m.tipo !== 'salida' && m.tipo !== 'devolucion') continue
    const actual = porId.get(m.producto_id) ?? { producto_id: m.producto_id, nombre: m.productos?.nombre ?? 'Producto', unidad: m.productos?.unidad ?? '', cantidad: 0 }
    actual.cantidad += -m.cantidad // salida (−) cuenta como usado; devolución (+) lo resta
    porId.set(m.producto_id, actual)
  }
  return [...porId.values()].filter((u) => u.cantidad > 0)
}

export async function movimientosDePedido(orderId) {
  const { data, error } = await supabase
    .from('inventario_movimientos')
    .select('id, producto_id, tipo, cantidad, created_at, productos(nombre, unidad)')
    .eq('order_id', orderId)
    .order('created_at')
  return { movimientos: data ?? [], error, sinInventario: faltaMigracion(error) }
}

// Mensaje claro para mostrar (los de la base ya vienen en español).
export function mensajeInventario(error) {
  if (!error) return ''
  if (error.code === '23505') return 'Ya existe un producto con ese nombre (revisa también los desactivados).'
  if (error.code === '42501' && !/caja/i.test(error.message)) return 'Tu cuenta no tiene permiso para esto.'
  return error.message
}

// "12 unidades", "1 caja"
export function cantidadConUnidad(n, unidad) {
  const u = (unidad || 'unidad').trim()
  if (Math.abs(n) === 1) return `${n} ${u}`
  const plural = /[aeiouáéíóú]$/i.test(u) ? `${u}s` : `${u}es`
  return `${n} ${plural}`
}

// Devuelve al inventario todo lo que usó un pedido (al cancelarlo o
// eliminarlo, si los productos no se gastaron). `uso` sale de usoPorProducto.
// Con conPedido=false (pedido ya eliminado) los movimientos quedan sin pedido.
export async function devolverUso(orderId, uso, { conPedido = true, nota = 'Devuelto al cancelar el pedido' } = {}) {
  if (!uso?.length) return { error: null }
  const filas = uso.map((u) => ({
    producto_id: u.producto_id, tipo: 'devolucion', cantidad: u.cantidad,
    order_id: conPedido ? orderId : null, nota,
  }))
  const { error } = await supabase.from('inventario_movimientos').insert(filas)
  return { error }
}

export const textoUso = (uso) => uso.map((u) => `${u.nombre} × ${u.cantidad}`).join(', ')

// Lo que usó un pedido (vacío si el inventario no está activado).
export async function usoDePedido(orderId) {
  const r = await movimientosDePedido(orderId)
  return r.error ? [] : usoPorProducto(r.movimientos)
}
