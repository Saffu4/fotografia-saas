import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import CampoDinero from './CampoDinero'
import { avisar } from './Avisos'
import { pesos, aPesosNumero } from '../lib/utilidades'

// Configuración (admin): la base fija de sencillo que queda en el cajón.
// La usa el cuadre de caja (paso 15).
export default function BaseCajaConfig() {
  const [base, setBase] = useState(null) // null = cargando; false = sin migración
  const [valor, setValor] = useState('')
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    supabase.from('ajustes').select('valor').eq('clave', 'base_caja').maybeSingle().then(({ data, error }) => {
      if (error) return setBase(false)
      const n = Number(data?.valor ?? 0)
      setBase(n); setValor(n || '')
    })
  }, [])

  async function guardar(e) {
    e.preventDefault()
    const n = aPesosNumero(valor)
    if (n < 0) return
    setGuardando(true)
    const { error } = await supabase.from('ajustes').upsert({ clave: 'base_caja', valor: n, updated_at: new Date().toISOString() })
    setGuardando(false)
    if (error) return avisar('No se guardó: ' + error.message, 'error')
    setBase(n)
    avisar(`Base de caja: ${pesos(n)}`)
  }

  if (base === false) return null
  return (
    <section className="bg-panel-card border border-panel-border rounded-xl p-4 sm:p-6">
      <h2 className="font-semibold text-lg">Base de caja inicial</h2>
      <p className="text-sm text-slate-400 mb-4">La base de cada día es lo que quedó en el cajón en el cierre anterior. Este valor solo se usa si todavía no hay ningún cierre antes de ese día.</p>
      <form onSubmit={guardar} className="flex gap-2 items-center">
        <div className="w-48">
          <CampoDinero value={valor} onChange={setValor} className="py-2 rounded-lg bg-panel-bg border border-panel-border outline-none focus:border-panel-orange" />
        </div>
        <button disabled={guardando || base === null || aPesosNumero(valor) === base} className="px-4 py-2 rounded-lg bg-panel-orange font-medium hover:bg-orange-600 disabled:opacity-50">Guardar</button>
      </form>
    </section>
  )
}
