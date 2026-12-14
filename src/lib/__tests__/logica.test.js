import { describe, it, expect } from 'vitest'
import { categoriaDe, nombreCanonico, opcionesCategoria, categoriasPara, fechaLocalInput, horaLocalInput } from '../constantes'
import { limpiarBusqueda, telefonoWhatsApp, enlaceWhatsApp, aCSV, pesos } from '../utilidades'

describe('categorías', () => {
  it('reconoce nombres escritos a mano', () => {
    expect(categoriaDe('judith').nombre).toBe('Yudith')
    expect(categoriaDe(' graduandos ').nombre).toBe('Graduandos')
    expect(categoriaDe('MARQUETERIA').nombre).toBe('Marquetería')
    expect(categoriaDe('otra cosa').nombre).toBe('')
  })
  it('Marquetería solo en pedidos y Sonido solo en agenda', () => {
    const pedidos = categoriasPara('pedidos').map((c) => c.nombre)
    const agenda = categoriasPara('agenda').map((c) => c.nombre)
    expect(pedidos).toContain('Marquetería')
    expect(pedidos).not.toContain('Sonido')
    expect(agenda).toContain('Sonido')
    expect(agenda).not.toContain('Marquetería')
  })
  it('no pierde un valor viejo al editar', () => {
    expect(nombreCanonico('judith')).toBe('Yudith')
    expect(opcionesCategoria('Bodas', 'pedidos')).toContain('Bodas')
  })
})

describe('fechas locales', () => {
  it('usa la hora local, no UTC', () => {
    const d = new Date(2026, 10, 11, 21, 5) // 9:05 p. m. local
    expect(fechaLocalInput(d)).toBe('2026-11-11')
    expect(horaLocalInput(d)).toBe('21:05')
  })
})

describe('búsqueda', () => {
  it('quita caracteres que rompen el filtro', () => {
    expect(limpiarBusqueda('Pérez, Ana (mamá)')).toBe('Pérez Ana mamá')
    expect(limpiarBusqueda('  50%*  ')).toBe('50')
  })
})

describe('WhatsApp', () => {
  it('formatea celulares colombianos', () => {
    expect(telefonoWhatsApp('300 111 2233')).toBe('573001112233')
    expect(telefonoWhatsApp('+57 300-111-2233')).toBe('573001112233')
    expect(telefonoWhatsApp('6012345')).toBeNull()
  })
  it('arma el enlace con el mensaje', () => {
    expect(enlaceWhatsApp('3001112233', 'Hola Ana')).toBe('https://wa.me/573001112233?text=Hola%20Ana')
    expect(enlaceWhatsApp('', 'Hola')).toBe('https://wa.me/?text=Hola')
  })
})

describe('CSV y dinero', () => {
  it('escapa comas y comillas', () => {
    expect(aCSV([{ a: 'x,y', b: 'di "hola"' }])).toBe('a,b\n"x,y","di ""hola"""')
  })
  it('formatea pesos', () => {
    expect(pesos(1234567)).toMatch(/^\$1.234.567$/)
  })
})

import { esCorreoAdmin } from '../admin'
describe('acceso a Reportes', () => {
  it('solo el correo del dueño', async () => {
    expect(await esCorreoAdmin('Lithostus@gmail.com')).toBe(true)
    expect(await esCorreoAdmin(' lithostus@gmail.com ')).toBe(true)
    expect(await esCorreoAdmin('empleado@gmail.com')).toBe(false)
    expect(await esCorreoAdmin('')).toBe(false)
  })
})

import { aPesosNumero } from '../utilidades'
import { nombreResponsable, opcionesResponsable } from '../constantes'
describe('dinero escrito como en Colombia', () => {
  it('"50.000" son cincuenta mil, no cincuenta', () => {
    expect(aPesosNumero('50.000')).toBe(50000)
    expect(aPesosNumero('$ 1.250.000')).toBe(1250000)
    expect(aPesosNumero('50000')).toBe(50000)
    expect(aPesosNumero(250000)).toBe(250000)
    expect(aPesosNumero('250000.00')).toBe(250000)
    expect(aPesosNumero('')).toBe(0)
  })
})
describe('responsables', () => {
  it('unifica mayúsculas y conserva nombres viejos', () => {
    expect(nombreResponsable('maye ')).toBe('Maye')
    expect(opcionesResponsable('Mayerly')).toContain('Mayerly')
  })
})

import { diasSinEntregar } from '../constantes'
describe('pedidos atrasados', () => {
  it('cuenta días solo si no se ha entregado', () => {
    const hoy = new Date(2026, 10, 20)
    expect(diasSinEntregar({ status: 'Pendiente', date: '2026-11-01' }, hoy)).toBe(19)
    expect(diasSinEntregar({ status: 'Entregado', date: '2026-11-01' }, hoy)).toBeNull()
    expect(diasSinEntregar({ status: 'En edición', date: '2026-11-20' }, hoy)).toBe(0)
  })
})

import { fechaDePagoISO, diasEntre } from '../pedidos'

describe('fecha del pago (abonos que estaban en papel)', () => {
  const hoy = new Date(2026, 11, 8, 18, 30) // 8 dic 2026, 6:30 p. m.
  it('hoy usa la hora actual de la base', () => {
    expect(fechaDePagoISO('2026-12-08', hoy)).toBeNull()
  })
  it('un día pasado queda ese día, a mediodía local', () => {
    const iso = fechaDePagoISO('2026-11-15', hoy)
    const d = new Date(iso)
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 10, 15, 12])
  })
  it('rechaza fechas futuras o vacías', () => {
    expect(fechaDePagoISO('2026-12-09', hoy)).toBeUndefined()
    expect(fechaDePagoISO('', hoy)).toBeUndefined()
    expect(fechaDePagoISO('15/11/2026', hoy)).toBeUndefined()
  })
  it('cuenta los días entre el pago y el registro', () => {
    expect(diasEntre('2026-11-15T17:00:00Z', '2026-12-08T23:00:00Z')).toBeGreaterThanOrEqual(23)
    expect(diasEntre('2026-12-08T15:00:00Z', '2026-12-08T20:00:00Z')).toBe(0)
  })
})

import { nombreArchivoRecibo, htmlRecibo } from '../recibo'

describe('recibo en PDF', () => {
  it('nombre de archivo sin tildes ni símbolos', () => {
    expect(nombreArchivoRecibo({ order_number: '00044' }, { name: 'Andrés Rojas & Cía.' })).toBe('Recibo 00044 - Andres Rojas Cia.pdf')
    expect(nombreArchivoRecibo({ order_number: '00045' }, null)).toBe('Recibo 00045.pdf')
  })
  it('el recibo escapa el HTML de los datos', () => {
    const h = htmlRecibo({ order: { order_number: '1', date: '2026-12-10', total: 1, advance: 0, balance: 1, observations: '<b>x</b>' }, client: { name: '<script>' }, payments: [] }, { logoUrl: '/logo.jpg' })
    expect(h).not.toContain('<script>')
    expect(h).toContain('&lt;b&gt;x&lt;/b&gt;')
  })
})

describe('abonos en el recibo sin repetir', () => {
  const order = { order_number: '1', date: '2026-12-10', total: 85000, advance: 40000, balance: 45000 }
  const cuenta = (h, txt) => h.split(txt).length - 1
  it('un pago: una sola línea, sin "Abonado"', () => {
    const h = htmlRecibo({ order, client: {}, payments: [{ payment_date: '2026-12-10T17:00:00Z', amount: 40000 }] }, {})
    expect(cuenta(h, '$40.000')).toBe(1)
    expect(h).not.toContain('>Abonado<')
    expect(h).not.toContain('Total abonado')
  })
  it('varios pagos: cada uno y el total abonado', () => {
    const h = htmlRecibo({ order: { ...order, advance: 60000 }, client: {}, payments: [{ payment_date: '2026-12-01T17:00:00Z', amount: 20000 }, { payment_date: '2026-12-10T17:00:00Z', amount: 40000 }] }, {})
    expect(h).toContain('Total abonado')
    expect(h.indexOf('$20.000')).toBeLessThan(h.indexOf('$40.000'))
  })
  it('sin pagos: Abonado $0', () => {
    const h = htmlRecibo({ order: { ...order, advance: 0, balance: 85000 }, client: {}, payments: [] }, {})
    expect(h).toContain('>Abonado<')
  })
})

import { telefonoValido, esMostrador } from '../clientes'
describe('clientes: teléfono real y mostrador', () => {
  it('teléfono válido', () => {
    expect(telefonoValido('3001234567')).toBe(true)
    expect(telefonoValido('300 123 4567')).toBe(true)
    expect(telefonoValido('8851234')).toBe(true)
    expect(telefonoValido('000000')).toBe(false)
    expect(telefonoValido('0000000000')).toBe(false)
    expect(telefonoValido('56789')).toBe(false)
    expect(telefonoValido('')).toBe(false)
    expect(telefonoValido(null)).toBe(false)
  })
  it('mostrador', () => {
    expect(esMostrador({ es_mostrador: true })).toBe(true)
    expect(esMostrador({})).toBe(false)
    expect(esMostrador(null)).toBe(false)
  })
})
