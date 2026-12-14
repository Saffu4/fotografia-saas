import { describe, it, expect, vi } from 'vitest'
vi.mock('../supabaseClient', () => ({ supabase: {} }))
import { esPorArea, aLaminas, aCm2, formatoArea, precioLinea, descripcionLinea, redondearPrecio, ejemploTarifa } from '../laser'
import { prepararSalidas, formatoUso } from '../inventario'
import { resumenLaser } from '../../components/CorteLaser'

const acr4 = { id: 'a4', nombre: 'Acrílico transparente 4 mm', por_area: true, lamina_ancho: '120.00', lamina_alto: '240.00', existencia: 57600, precio_cm2: '12', corte_pieza: '3000', corte_cm2: '4.5', activo: true }

describe('corte láser', () => {
  it('convierte láminas y cm²', () => {
    expect(esPorArea(acr4)).toBe(true)
    expect(esPorArea({ por_area: true, lamina_ancho: null, lamina_alto: 240 })).toBe(false)
    expect(aLaminas(57600, acr4)).toBe(2)
    expect(aLaminas(55800, acr4)).toBe(1.94)
    expect(aCm2(0.5, acr4)).toBe(14400)
    expect(formatoArea(55800, acr4)).toBe('1,94 láminas (55.800 cm²)')
    expect(formatoArea(1800, acr4)).toBe('1.800 cm²')
  })
  it('precio estándar: piezas × (área × (material + corte/cm²) + corte por pieza), redondeado a $100', () => {
    const r = precioLinea(acr4, { ancho: 30, alto: 20, piezas: 3 })
    expect(r.areaTotal).toBe(1800)
    expect(r.material).toBe(21600)
    expect(r.corte).toBe(3 * 3000 + 1800 * 4.5)
    expect(r.total).toBe(redondearPrecio(21600 + 17100))
    expect(r.total).toBe(38700)
    expect(redondearPrecio(38701)).toBe(38800)
    expect(precioLinea(acr4, { ancho: 30, alto: 0, piezas: 1 })).toBeNull()
    expect(precioLinea(acr4, { ancho: 250, alto: 10, piezas: 1 }).noCabe).toBe(true)
    expect(precioLinea(acr4, { ancho: 230, alto: 110, piezas: 1 }).noCabe).toBe(false)
    expect(precioLinea({ ...acr4, precio_cm2: 0, corte_pieza: 0, corte_cm2: 0 }, { ancho: 10, alto: 10, piezas: 1 }).sinTarifa).toBe(true)
    expect(ejemploTarifa({ precio_cm2: 10, corte_pieza: 0, corte_cm2: 0 }).total).toBe(6000)
  })
  it('descripción y resumen para el pedido', () => {
    expect(descripcionLinea(acr4, { ancho: 30, alto: 20.5, piezas: 2 })).toBe('2 pzs 30×20,5 cm Acrílico transparente 4 mm')
    const r = resumenLaser([{ producto_id: 'a4', ancho: 30, alto: 20, piezas: 3 }, { producto_id: '', ancho: 1, alto: 1, piezas: 1 }], [acr4])
    expect(r.total).toBe(38700)
    expect(r.items).toEqual([{ producto_id: 'a4', cantidad: 1800 }])
    expect(r.descripcion).toBe('Corte láser: 3 pzs 30×20 cm Acrílico transparente 4 mm')
  })
  it('el inventario bloquea si no alcanza el acrílico, con mensaje en láminas', () => {
    const r = prepararSalidas([{ producto_id: 'a4', cantidad: 60000 }], [acr4])
    expect(r.error).toMatch(/quedan 2 láminas \(57.600 cm²\), se necesitan 2,08 láminas/)
    expect(prepararSalidas([{ producto_id: 'a4', cantidad: 1800 }], [acr4]).items[0].cantidad).toBe(1800)
    expect(formatoUso({ nombre: 'Acrílico 4 mm', cantidad: 1800, por_area: true, lamina_ancho: 120, lamina_alto: 240 })).toBe('Acrílico 4 mm: 1.800 cm²')
    expect(formatoUso({ nombre: 'Mug', cantidad: 2 })).toBe('Mug × 2')
  })
})
