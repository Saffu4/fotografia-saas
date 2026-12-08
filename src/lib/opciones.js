import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { aplicarOpciones } from './constantes'

// Carga las listas configurables (tabla opciones) una vez por sesión y las
// aplica a src/lib/constantes.js. Si la tabla no existe todavía (paso 5 sin
// correr) o falla la conexión, se quedan los valores de respaldo del código.

let cache = { userId: null, promesa: null }

export function cargarOpciones(userId, forzar = false) {
  if (!userId) return Promise.resolve(false)
  if (forzar || cache.userId !== userId || !cache.promesa) {
    const promesa = supabase
      .from('opciones')
      .select('tipo, nombre, color, solo, orden, activo')
      .order('orden')
      .order('nombre')
      .then(({ data, error }) => {
        if (error) return false
        aplicarOpciones(data)
        return true
      })
      .catch(() => false)
    cache = { userId, promesa }
  }
  return cache.promesa
}

// true cuando ya se intentó cargar (con éxito o no) para este usuario.
export function useOpcionesListas(userId) {
  const [listoPara, setListoPara] = useState(null) // id de la cuenta ya cargada
  useEffect(() => {
    if (!userId) return
    let vigente = true
    const listo = () => vigente && setListoPara(userId)
    const espera = setTimeout(listo, 4000) // nunca bloquear la app
    cargarOpciones(userId).finally(() => { clearTimeout(espera); listo() })
    return () => { vigente = false; clearTimeout(espera) }
  }, [userId])
  return Boolean(userId) && listoPara === userId
}
