import { describe, it, expect } from 'vitest'
import { aplicarOpciones, categoriaDe, categoriasPara, opcionesCategoria, nombreResponsable, opcionesResponsable, RESPONSABLES } from '../constantes'
import { permisosDe } from '../rol'

describe('listas configurables desde la web', () => {
  it('sin filas conserva los valores de respaldo', () => {
    aplicarOpciones([])
    expect(categoriaDe('judith').nombre).toBe('Yudith')
    expect(RESPONSABLES).toContain('Maye')
  })

  it('reemplaza las listas con lo que viene de la base', () => {
    aplicarOpciones([
      { tipo: 'categoria', nombre: 'Fotoshow', color: 'orange', solo: null, activo: true },
      { tipo: 'categoria', nombre: 'Impresión y corte', color: 'teal', solo: 'pedidos', activo: true },
      { tipo: 'categoria', nombre: 'Yudith', color: 'pink', solo: null, activo: false },
      { tipo: 'responsable', nombre: 'Maye', activo: true },
      { tipo: 'responsable', nombre: 'Laura', activo: true },
      { tipo: 'responsable', nombre: 'Gustavo', activo: false },
    ])
    expect(categoriasPara('pedidos').map((c) => c.nombre)).toEqual(['Fotoshow', 'Impresión y corte'])
    expect(categoriasPara('agenda').map((c) => c.nombre)).toEqual(['Fotoshow'])
    expect(categoriaDe('impresion y corte').dot).toBe('bg-teal-400')
    // Oculta: no se ofrece, pero los registros viejos conservan nombre y color.
    expect(opcionesCategoria('', 'pedidos')).not.toContain('Yudith')
    expect(categoriaDe('judith').nombre).toBe('Yudith')
    expect(categoriaDe('judith').dot).toBe('bg-pink-500')
    expect(opcionesResponsable('')).toEqual(['Maye', 'Laura'])
    expect(nombreResponsable('gustavo')).toBe('Gustavo')
    expect(opcionesResponsable('gustavo')).toContain('Gustavo')
  })

  it('un color desconocido usa gris', () => {
    aplicarOpciones([{ tipo: 'categoria', nombre: 'Rara', color: 'morado-raro', activo: true }])
    expect(categoriaDe('rara').dot).toBe('bg-slate-400')
  })
})

describe('permisos por rol', () => {
  it('solo caja y admin cobran; sin roles instalados, como antes', () => {
    expect(permisosDe('empleado').puedeCobrar).toBe(false)
    expect(permisosDe('operador').puedeCobrar).toBe(false)
    expect(permisosDe('caja').puedeCobrar).toBe(true)
    expect(permisosDe('admin')).toMatchObject({ puedeCobrar: true, esAdmin: true })
    expect(permisosDe(null)).toMatchObject({ puedeCobrar: true, esAdmin: false })
  })
})
