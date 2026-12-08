import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useAuth } from './useAuth'
import { esCorreoAdmin } from './admin'

// Rol de la cuenta conectada: 'empleado', 'operador', 'caja', 'admin' o null.
// Viene de la tabla perfiles (supabase/migracion_2026-12_roles.sql). Si esa
// migración todavía no está o la cuenta no tiene rol, se usa null y la app
// se comporta como antes (todos cobran), salvo el correo del dueño, que
// sigue siendo admin.

let cache = { userId: null, promesa: null }

// Códigos de "la función no existe" (migración de roles sin correr).
const NO_INSTALADO = ['PGRST202', '42883']

async function cargarRol(user) {
  const { data, error } = await supabase.rpc('mi_rol')
  if (!error && data) return data
  if (await esCorreoAdmin(user.email)) return 'admin'
  if (error && !NO_INSTALADO.includes(error.code)) throw error // falla de red: no se guarda en caché
  return null
}

export function obtenerRol(user) {
  if (!user) return Promise.resolve(null)
  if (cache.userId !== user.id || !cache.promesa) {
    const promesa = cargarRol(user).catch(async () => {
      cache = { userId: null, promesa: null } // se reintenta la próxima vez
      return (await esCorreoAdmin(user.email)) ? 'admin' : null
    })
    cache = { userId: user.id, promesa }
  }
  return cache.promesa
}

// Permisos que se derivan del rol. La base de datos aplica las mismas reglas
// (migracion_2026-12_paso4_caja.sql); esto solo ajusta lo que se muestra.
export function permisosDe(rol) {
  const sinRoles = rol === null // migración de roles sin aplicar: como antes
  return {
    rol,
    esAdmin: rol === 'admin',
    esCaja: rol === 'caja',
    esOperador: rol === 'operador',
    puedeCobrar: sinRoles || rol === 'caja' || rol === 'admin',
  }
}

export function useRol() {
  const { user, loading } = useAuth()
  const [estado, setEstado] = useState({ ...permisosDe(null), puedeCobrar: false, cargando: true })

  useEffect(() => {
    if (loading) return
    let vigente = true
    setEstado((e) => ({ ...e, puedeCobrar: false, esAdmin: false, esCaja: false, cargando: true }))
    obtenerRol(user).then((rol) => vigente && setEstado({ ...permisosDe(rol), cargando: false }))
    return () => { vigente = false }
  }, [user?.id, loading])

  return estado
}

export const NOMBRE_ROL = { empleado: 'Empleado', operador: 'Impresión y corte', caja: 'Caja', admin: 'Administrador' }
