import { describe, it, expect, vi } from 'vitest'
vi.mock('../supabaseClient', () => ({ supabase: {} }))
import { hoyBogota, rangoDia, sumarDias, esperado, filasContables, csvContable } from '../cuadre'

describe('cuadre de caja', () => {
  it('días en hora de Colombia', () => {
    expect(hoyBogota(new Date('2026-12-15T03:00:00Z'))).toBe('2026-12-14') // 10 p. m. del 14 en Bogotá
    expect(hoyBogota(new Date('2026-12-15T06:00:00Z'))).toBe('2026-12-15')
    expect(rangoDia('2026-12-14')).toEqual({ desde: '2026-12-14T05:00:00.000Z', hasta: '2026-12-15T05:00:00.000Z' })
    expect(rangoDia('2026-12-01', 31).hasta).toBe('2027-01-01T05:00:00.000Z')
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01')
    expect(sumarDias('2026-03-01', -1)).toBe('2026-02-28')
  })
  it('esperado = base + efectivo − salidas', () => {
    expect(esperado({ base: 100000, efectivo_cobrado: '70000.00', salidas: '15000.00' })).toBe(155000)
    expect(esperado(null)).toBe(0)
  })
  it('exporta ingresos y egresos para Excel (CSV con ; y BOM)', () => {
    const filas = filasContables(
      [{ amount: '50000.00', payment_date: '2026-12-14T15:00:00Z', medio: 'transferencia', medio_detalle: 'Nequi', orders: { order_number: '01030', clients: { name: 'Ana; "la del colegio"' } } }],
      [{ fecha: '2026-12-14T14:00:00Z', tipo: 'gasto', monto: '15000.50', concepto: 'Domicilio' }],
    )
    expect(filas.map((f) => f.tipo)).toEqual(['Egreso', 'Ingreso'])
    const csv = csvContable(filas)
    expect(csv.startsWith('﻿Fecha;Tipo;Categoría;Concepto;Medio;Ingreso;Egreso')).toBe(true)
    expect(csv).toContain('14/12/2026;Egreso;Gasto del local;Domicilio;Efectivo;;15000,5')
    expect(csv).toContain('Ingreso;Abono pedido;"Pedido #01030 - Ana; ""la del colegio""";Transferencia Nequi;50000;')
    expect(csv.trim().endsWith(';;;TOTAL;;50000;15000,5')).toBe(true)
  })
})
