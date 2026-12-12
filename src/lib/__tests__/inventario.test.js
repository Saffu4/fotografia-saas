import { describe, it, expect, vi } from 'vitest'
vi.mock('../supabaseClient', () => ({ supabase: {} }))
import { prepararSalidas, usoPorProducto, estaBajo, cantidadConUnidad, mensajeInventario, faltaMigracion } from '../inventario'

const productos = [
  { id: 'mug', nombre: 'Mug blanco', existencia: 6 },
  { id: 'caja', nombre: 'Caja para mug', existencia: 2 },
]

describe('inventario: salidas del pedido', () => {
  it('suma el mismo producto elegido dos veces', () => {
    const r = prepararSalidas([{ producto_id: 'mug', cantidad: 2 }, { producto_id: 'mug', cantidad: '3' }, { producto_id: 'caja', cantidad: 1 }], productos)
    expect(r.error).toBeNull()
    expect(r.items).toEqual([{ producto_id: 'mug', cantidad: 5, nombre: 'Mug blanco' }, { producto_id: 'caja', cantidad: 1, nombre: 'Caja para mug' }])
  })
  it('bloquea si no alcanza (aunque sea sumando)', () => {
    const r = prepararSalidas([{ producto_id: 'caja', cantidad: 2 }, { producto_id: 'caja', cantidad: 1 }], productos)
    expect(r.items).toEqual([])
    expect(r.error).toMatch(/quedan 2, pediste 3/)
  })
  it('ignora cantidades vacías o negativas y productos que ya no están', () => {
    expect(prepararSalidas([{ producto_id: 'mug', cantidad: 0 }, { producto_id: 'mug', cantidad: -4 }, { producto_id: '', cantidad: 3 }], productos).items).toEqual([])
    expect(prepararSalidas([{ producto_id: 'otro', cantidad: 1 }], productos).error).toMatch(/ya no está/)
    expect(prepararSalidas(undefined, productos)).toEqual({ items: [], error: null })
  })
})

describe('inventario: uso por pedido', () => {
  it('resta devoluciones y oculta lo devuelto completo', () => {
    const movs = [
      { producto_id: 'mug', tipo: 'salida', cantidad: -3, productos: { nombre: 'Mug blanco', unidad: 'unidad' } },
      { producto_id: 'mug', tipo: 'devolucion', cantidad: 1 },
      { producto_id: 'caja', tipo: 'salida', cantidad: -1, productos: { nombre: 'Caja para mug' } },
      { producto_id: 'caja', tipo: 'devolucion', cantidad: 1 },
      { producto_id: 'mug', tipo: 'entrada', cantidad: 50 },
    ]
    expect(usoPorProducto(movs)).toEqual([{ producto_id: 'mug', nombre: 'Mug blanco', unidad: 'unidad', cantidad: 2 }])
  })
})

describe('inventario: avisos y textos', () => {
  it('por acabarse según el mínimo; sin mínimo, solo agotado', () => {
    expect(estaBajo({ existencia: 10, minimo: 10 })).toBe(true)
    expect(estaBajo({ existencia: 11, minimo: 10 })).toBe(false)
    expect(estaBajo({ existencia: 0, minimo: 0 })).toBe(true)
    expect(estaBajo({ existencia: 3, minimo: 0 })).toBe(false)
  })
  it('unidades en plural', () => {
    expect(cantidadConUnidad(1, 'caja')).toBe('1 caja')
    expect(cantidadConUnidad(4, 'caja')).toBe('4 cajas')
    expect(cantidadConUnidad(0, 'unidad')).toBe('0 unidades')
    expect(cantidadConUnidad(2, '')).toBe('2 unidades')
  })
  it('mensajes de error y migración faltante', () => {
    expect(mensajeInventario({ code: '23505' })).toMatch(/Ya existe/)
    expect(mensajeInventario({ code: '23514', message: 'No hay suficiente "Mug": quedan 1, se pidieron 2.' })).toMatch(/quedan 1/)
    expect(faltaMigracion({ code: 'PGRST205' })).toBe(true)
    expect(faltaMigracion({ code: '23514' })).toBe(false)
    expect(faltaMigracion(null)).toBe(false)
  })
})
