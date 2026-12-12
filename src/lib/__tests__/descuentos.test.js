import { describe, it, expect, vi } from 'vitest'
vi.mock('../supabaseClient', () => ({ supabase: {} }))
import { descuentoSugerido, motivoDeTipo, formatoPct, validarDescuento, valorNormal, tieneDescuento } from '../descuentos'
import { htmlRecibo } from '../recibo'

describe('descuentos', () => {
  it('sugerido según el % del tipo de cliente', () => {
    expect(descuentoSugerido(85000, 10)).toBe(8500)
    expect(descuentoSugerido(33333, 15)).toBe(5000)
    expect(descuentoSugerido(100000, 0)).toBe(0)
    expect(descuentoSugerido(0, 10)).toBe(0)
    expect(descuentoSugerido(50000, 150)).toBe(50000)
  })
  it('motivo y porcentaje legibles', () => {
    expect(motivoDeTipo({ nombre: 'Mayorista / revendedor', descuento_pct: '10.00' })).toBe('Mayorista / revendedor 10%')
    expect(motivoDeTipo({ nombre: 'Cliente frecuente', descuento_pct: 0 })).toBe('Cliente frecuente')
    expect(formatoPct('7.50')).toBe('7,5%')
  })
  it('valida como la base de datos', () => {
    expect(validarDescuento({ subtotal: 100000, descuento: 0, motivo: '' })).toBe('')
    expect(validarDescuento({ subtotal: 100000, descuento: 10000, motivo: '' })).toMatch(/motivo/)
    expect(validarDescuento({ subtotal: 100000, descuento: 120000, motivo: 'x' })).toMatch(/no puede ser mayor/)
    expect(validarDescuento({ subtotal: 100000, descuento: 50000, motivo: 'x', abonado: 60000 })).toMatch(/por debajo de lo ya abonado/)
    expect(validarDescuento({ subtotal: 100000, descuento: 40000, motivo: 'x', abonado: 60000 })).toBe('')
  })
  it('valor normal de pedidos nuevos y viejos', () => {
    expect(valorNormal({ subtotal: 100000, descuento: 10000, total: 90000 })).toBe(100000)
    expect(valorNormal({ subtotal: null, descuento: 0, total: 70000 })).toBe(70000)
    expect(valorNormal({ total: 70000 })).toBe(70000)
    expect(tieneDescuento({ descuento: '0.00' })).toBe(false)
    expect(tieneDescuento({ descuento: '5000.00' })).toBe(true)
  })
  it('el recibo muestra valor normal y descuento solo si hay descuento', () => {
    const base = { order_number: '1', date: '2026-12-12', total: 90000, advance: 0, balance: 90000 }
    const con = htmlRecibo({ order: { ...base, subtotal: 100000, descuento: 10000, descuento_motivo: 'Mayorista <10%>' }, client: {}, payments: [] }, {})
    expect(con).toContain('Valor normal')
    expect(con).toContain('−$10.000')
    expect(con).toContain('Mayorista &lt;10%&gt;')
    const sin = htmlRecibo({ order: { ...base, descuento: 0 }, client: {}, payments: [] }, {})
    expect(sin).not.toContain('Valor normal')
  })
})
