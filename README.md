# Panel de Administración — versión Supabase

Réplica funcional del panel (Clientes, Pedidos, Agenda, Buzón Interno) conectada
a una base de datos real en **Supabase**, con autenticación y seguridad por fila
(RLS) para que sea multi-usuario/multi-negocio si lo necesitas.

## 1. Crear el proyecto en Supabase

1. Entra a https://supabase.com y crea un proyecto (o usa uno existente).
2. Ve a **SQL Editor** → pega todo el contenido de `supabase/schema.sql` → **Run**.
   Esto crea las tablas `clients`, `orders`, `order_observations`, `payments`,
   `sessions`, `company_suggestions`, sus índices y las
   reglas de acceso (RLS).
3. Ve a **Authentication → Providers** y confirma que "Email" esté activo.
4. Crea al menos un usuario en **Authentication → Users → Add user** (o activa
   el registro público si prefieres que la gente se registre sola).
5. Ve a **Project Settings → API** y copia:
   - `Project URL`
   - `anon public` key

## 2. Configurar el proyecto local

```bash
cp .env.example .env
```

Abre `.env` y pega tus credenciales:

```
VITE_SUPABASE_URL=https://tu-proyecto.supabase.co
VITE_SUPABASE_ANON_KEY=tu-anon-key
```

En Vercel, añade las mismas variables en **Project Settings → Environment
Variables** y selecciona al menos el entorno **Production**. Después de
guardarlas, vuelve a desplegar el proyecto para que Vite las incluya en el
build.

## 3. Instalar y correr

```bash
npm install
npm run dev
```

Abre http://localhost:5173 — te pedirá iniciar sesión con el usuario que
creaste en el paso 1.4.

## 4. Compilar para producción

```bash
npm run build
```

Esto genera la carpeta `dist/`, lista para subir a Vercel, Netlify, o
cualquier hosting estático.

## Estructura

```
src/
  lib/
    supabaseClient.js   → cliente de Supabase (lee las variables VITE_*)
    useAuth.js          → sesión del usuario
    rol.js              → rol de la cuenta (empleado, operador, caja, admin)
    admin.js            → correo del dueño (respaldo si no hay roles)
    constantes.js       → estados, paleta de colores y listas de respaldo
    opciones.js         → carga tipos de trabajo y trabajadores desde la base
    pedidos.js          → saldo, número de pedido, eliminar abono
    datos.js            → traer muchas filas, búsqueda de clientes sin tildes
    utilidades.js       → dinero ("50.000"), WhatsApp, CSV, búsqueda
  components/
    Layout, Sidebar, Modal, Avisos (avisos y confirmaciones), CampoDinero,
    ClientePicker, ClienteHistorialModal, PedidoFormModal,
    PedidoDetalleModal, SesionFormModal, ComprobanteCitaModal,
    AvisoPedidosNuevos (aviso emergente para caja)
  pages/
    Login, Restablecer, Caja, Clientes, Pedidos, Agenda, Reportes,
    Configuracion, BuzonInterno
supabase/
  schema.sql            → esquema completo igual a producción
  migracion_*.sql       → cambios aplicados a la base real (ver abajo)
```

Los tipos de trabajo (con su color) y los trabajadores se cambian desde la
web, en **Configuración** (solo admin). Los estados del pedido, en
`src/lib/constantes.js`.

## Qué hace cada módulo

- **Clientes**: buscar (sin importar tildes), crear, editar, eliminar e
  historial de cada cliente (pedidos, saldo y citas). Avisa si el cliente ya
  existe.
- **Pedidos**: filtros por estado y tipo, número automático, abono inicial,
  abonos y eliminación de abonos (el saldo lo recalcula la aplicación),
  estado que se guarda al elegirlo, observaciones e impresión del recibo.
- **Agenda**: calendario mensual con color por categoría, aviso de cita doble
  o en fecha pasada, comprobante de la cita y envío por WhatsApp.
- **Reportes** (solo el dueño): cartera, ventas por mes y por tipo,
  recordatorio de cobro por WhatsApp y respaldo CSV de todas las tablas.
- **Buzón Interno**: notas compartidas del equipo.

- **Caja / Entregas**: caja ve lo pendiente por cobrar, cobra, envía el
  recibo por WhatsApp y recibe un aviso por cada pedido nuevo. Empleados y el
  operador de impresión y corte ven si cada pedido está PAGADO o DEBE.
- **Configuración** (solo admin): tipos de trabajo y trabajadores.

## Roles y reglas

| | Empleado | Operador | Caja | Admin |
|---|:-:|:-:|:-:|:-:|
| Crear pedidos (total > $0) | ✅ | ✅ | ✅ | ✅ |
| Cambiar el total después | ❌ | ❌ | ✅ | ✅ |
| Registrar / borrar abonos | ❌ | ❌ | ✅ | ✅ |
| Entregar un pedido que debe | ❌ | ❌ | ✅ | ✅ |
| Eliminar pedidos | ❌ | ❌ | ✅ | ✅ |
| Reportes y Configuración | ❌ | ❌ | ❌ | ✅ |

Las reglas están en la base de datos (no solo en la pantalla). Los roles se
asignan en el SQL Editor (ver `migracion_2026-12_roles.sql`). Una cuenta sin
rol no ve datos.

## Notas de seguridad

- En Supabase → Authentication → Sign In / Providers, desactiva
  "Allow new users to sign up": las cuentas las crea el admin en
  Authentication → Users → Add user.
- Para que funcione "Olvidé mi contraseña", agrega
  `https://<tu-dominio>/restablecer` en Supabase → Authentication →
  URL Configuration → Redirect URLs.

## Pruebas

```bash
npm test
```

## Migraciones aplicadas en producción

Correr en Supabase → SQL Editor, en este orden (todas se pueden repetir sin
duplicar datos):

1. `supabase/migracion_2026-11_abonos.sql` — convierte abonos escritos a mano en pagos.
2. `supabase/migracion_2026-11_seguridad.sql` — reglas del Buzón, categorías
   unificadas, número de pedido único e índices.
3. `supabase/migracion_2026-11_busqueda.sql` — búsqueda de clientes sin tildes.
4. `supabase/migracion_2026-11_fotos.sql` — enlace de las fotos en cada pedido.
5. `supabase/migracion_2026-12_roles.sql` — roles; luego asignarlos a cada cuenta.
6. `supabase/migracion_2026-12_paso3_datos_compartidos.sql` — datos compartidos
   entre cuentas con rol, saldo y número de pedido calculados por la base.
7. `supabase/migracion_2026-12_paso4_caja.sql` — reglas de caja y entregas.
8. `supabase/migracion_2026-12_paso5_opciones.sql` — listas editables en
   Configuración.
9. `supabase/migracion_2026-12_paso6_impreso.sql` — estado "Impreso" y regla
   de estados válidos.
10. `supabase/migracion_2026-12_paso7_fecha_pago.sql` — fecha real del pago
    (abonos atrasados) y fecha de digitación protegida.
11. `supabase/migracion_2026-12_paso8_enviar_a_caja.sql` — botón "Enviar a caja".
12. `supabase/migracion_2026-12_paso10_inventario.sql` — inventario (productos,
    entradas con costo, descuento al crear pedidos, avisos de existencias bajas).
13. `supabase/migracion_2026-12_paso11_descuentos.sql` — tipos de cliente y
    descuentos (valor normal, descuento con motivo y total calculado).
14. `supabase/migracion_2026-12_paso12_medio_pago.sql` — medio de pago de cada
    abono (efectivo / transferencia y por dónde).
15. `supabase/migracion_2026-12_paso13_borrar_producto.sql` — el administrador
    puede borrar productos (si ya se usaron en pedidos, se desactivan).
16. `supabase/migracion_2026-12_paso14_corte_laser.sql` — corte láser: materiales
    en láminas descontados por área (cm²) y tarifa estándar por material.
17. `supabase/migracion_2026-12_paso15_cuadre_caja.sql` — cuadre de caja diario:
    base fija, salidas de efectivo, transferencias verificadas, cierre que
    bloquea el día (solo el administrador lo reabre) y exportar a Excel.
18. `supabase/migracion_2026-12_paso16_cliente_mostrador.sql` — cliente de mostrador
    (comodín) solo si paga completo; teléfono real en clientes nuevos.

Para una base nueva: `schema.sql` y después todas las migraciones en orden.
