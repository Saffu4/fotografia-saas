import { describe, it, expect, vi } from 'vitest'
vi.mock('../supabaseClient', () => ({ supabase: {} }))
import { datosMedio, textoMedio, sumarPorMedio, resumenPorMedio } from '../pagos'
import { htmlRecibo } from '../recibo'

describe('medio de pago', () => {
  it('exige elegir efectivo o transferencia', () => {
    expect(datosMedio({ medio: '' }).error).toMatch(/efectivo o transferencia/)
    expect(datosMedio({ medio: 'tarjeta' }).error).toBeTruthy()
    expect(datosMedio({ medio: 'efectivo', detalle: 'Nequi' }).datos).toEqual({ medio: 'efectivo', medio_detalle: null })
    expect(datosMedio({ medio: 'transferencia', detalle: '  Nequi ' }).datos).toEqual({ medio: 'transferencia', medio_detalle: 'Nequi' })
    expect(datosMedio({ medio: 'transferencia', detalle: '' }).datos).toEqual({ medio: 'transferencia', medio_detalle: null })
  })
  it('texto legible', () => {
    expect(textoMedio({ medio: 'transferencia', medio_detalle: 'Bancolombia' })).toBe('Transferencia (Bancolombia)')
    expect(textoMedio({ medio: 'efectivo' })).toBe('Efectivo')
    expect(textoMedio({})).toBe('')
  })
  it('suma la caja del día por medio y por cuenta', () => {
    const s = sumarPorMedio([
      { amount: 20000, medio: 'efectivo' }, { amount: '30000.00', medio: 'transferencia', medio_detalle: 'Nequi' },
      { amount: 10000, medio: 'transferencia', medio_detalle: 'Nequi' }, { amount: 5000, medio: 'transferencia' }, { amount: 7000 },
    ])
    expect(s).toEqual({ efectivo: 20000, transferencia: 45000, sinMedio: 7000, porCuenta: { Nequi: 40000, 'Sin detalle': 5000 } })
    expect(resumenPorMedio(s)).toBe('💵 Efectivo $20.000 · 🏦 Transferencia $45.000 · Sin marcar $7.000')
  })
  it('el recibo dice cómo pagó cada abono', () => {
    const h = htmlRecibo({ order: { order_number: '1', date: '2026-12-12', total: 50000, advance: 50000, balance: 0 }, client: {},
      payments: [{ payment_date: '2026-12-10T15:00:00Z', amount: 20000, medio: 'efectivo' }, { payment_date: '2026-12-12T15:00:00Z', amount: 30000, medio: 'transferencia', medio_detalle: 'Nequi' }] }, {})
    expect(h).toContain('· Efectivo')
    expect(h).toContain('· Transf. Nequi')
  })
})
