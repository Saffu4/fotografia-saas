-- ============================================================
-- Migración diciembre 2026 — Paso 10: Inventario (mugs, cajas, insumos)
-- Pegar en Supabase → SQL Editor → Run. Se puede correr más de una vez.
-- No cambia ni borra datos existentes: solo crea tablas nuevas.
--
-- Cómo funciona:
--  * productos: lo que se tiene en bodega (existencia, mínimo, costo promedio).
--  * inventario_movimientos: cada entrada, salida, ajuste o devolución.
--    La existencia SOLO cambia con un movimiento (nadie la edita a mano),
--    así siempre se sabe quién movió qué y cuándo.
--  * Caja y administrador: crean productos, registran entradas (con costo),
--    ajustes por conteo y devoluciones.
--  * Todo el personal: registra salidas (al crear un pedido).
--  * Nunca queda existencia negativa: si no hay, la salida se rechaza.
-- ============================================================

begin;

do $$
begin
  if to_regprocedure('public.puede_cobrar()') is null then
    raise exception 'Primero corre migracion_2026-12_paso4_caja.sql (paso 4).';
  end if;
end $$;

-- ---------- 1) Productos ----------
create table if not exists public.productos (
  id          uuid primary key default gen_random_uuid(),
  nombre      text not null check (length(btrim(nombre)) between 1 and 60),
  unidad      text not null default 'unidad' check (length(btrim(unidad)) between 1 and 20),
  existencia  integer not null default 0 check (existencia >= 0),
  minimo      integer not null default 0 check (minimo >= 0),
  costo       numeric(12,2) not null default 0 check (costo >= 0),  -- costo promedio por unidad
  activo      boolean not null default true,
  creado_por  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists productos_nombre_unico on public.productos (lower(btrim(nombre)));

-- ---------- 2) Movimientos ----------
-- cantidad lleva signo: entrada y devolución suman (+), salida resta (−),
-- ajuste puede ir en cualquier sentido (conteo físico).
create table if not exists public.inventario_movimientos (
  id                 uuid primary key default gen_random_uuid(),
  producto_id        uuid not null references public.productos(id) on delete restrict,
  tipo               text not null check (tipo in ('entrada', 'salida', 'ajuste', 'devolucion')),
  cantidad           integer not null check (cantidad <> 0),
  costo_unitario     numeric(12,2) check (costo_unitario >= 0),
  order_id           uuid references public.orders(id) on delete set null,
  nota               text check (length(nota) <= 300),
  existencia_despues integer,
  registrado_por     uuid default auth.uid() references auth.users(id) on delete set null,
  created_at         timestamptz not null default now(),
  constraint inventario_signo_valido check (
       (tipo = 'entrada'    and cantidad > 0)
    or (tipo = 'devolucion' and cantidad > 0)
    or (tipo = 'salida'     and cantidad < 0)
    or  tipo = 'ajuste')
);
create index if not exists inventario_mov_producto_idx on public.inventario_movimientos (producto_id, created_at desc);
create index if not exists inventario_mov_pedido_idx   on public.inventario_movimientos (order_id) where order_id is not null;

-- ---------- 3) Cada movimiento actualiza la existencia ----------
create or replace function public.inventario_aplicar_movimiento()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  p public.productos%rowtype;
  nueva integer;
begin
  -- Quién y cuándo los pone la base, no el equipo.
  if auth.uid() is not null then new.registrado_por := auth.uid(); end if;
  new.created_at := now();

  if new.tipo <> 'salida' and auth.uid() is not null and not public.puede_cobrar() then
    raise exception 'Solo caja o el administrador pueden registrar entradas, ajustes o devoluciones.'
      using errcode = '42501';
  end if;
  if new.tipo = 'entrada' and new.costo_unitario is null then
    raise exception 'La entrada necesita el costo por unidad.' using errcode = '23514';
  end if;

  -- Bloquea el producto mientras se actualiza (dos salidas al tiempo no
  -- pueden dejarlo en negativo).
  select * into p from public.productos where id = new.producto_id for update;
  if not found then
    raise exception 'El producto no existe.' using errcode = '23503';
  end if;
  if new.tipo = 'salida' and not p.activo then
    raise exception 'El producto "%" está desactivado.', p.nombre using errcode = '23514';
  end if;

  -- Una devolución de un pedido no puede pasar de lo que ese pedido usó
  -- (evita devolver dos veces por un doble clic).
  if new.tipo = 'devolucion' and new.order_id is not null then
    if new.cantidad > (select coalesce(-sum(cantidad), 0) from public.inventario_movimientos
                       where order_id = new.order_id and producto_id = new.producto_id
                         and tipo in ('salida', 'devolucion')) then
      raise exception 'Ese pedido no tiene tantos "%" por devolver.', p.nombre using errcode = '23514';
    end if;
  end if;

  nueva := p.existencia + new.cantidad;
  if nueva < 0 then
    raise exception 'No hay suficiente "%": quedan %, se pidieron %.', p.nombre, p.existencia, abs(new.cantidad)
      using errcode = '23514';
  end if;

  update public.productos set
    existencia = nueva,
    -- Costo promedio: solo cambia con las entradas.
    costo = case
      when new.tipo = 'entrada' and nueva > 0
        then round((p.existencia * p.costo + new.cantidad * new.costo_unitario) / nueva, 2)
      else p.costo end,
    updated_at = now()
  where id = p.id;

  new.existencia_despues := nueva;
  return new;
end $$;
revoke all on function public.inventario_aplicar_movimiento() from public, anon, authenticated;

drop trigger if exists inventario_movimientos_aplicar on public.inventario_movimientos;
create trigger inventario_movimientos_aplicar
  before insert on public.inventario_movimientos
  for each row execute function public.inventario_aplicar_movimiento();

-- Al editar un producto se actualiza la fecha.
create or replace function public.productos_tocar()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.productos_tocar() from public, anon, authenticated;
drop trigger if exists productos_actualizado on public.productos;
create trigger productos_actualizado
  before update on public.productos
  for each row execute function public.productos_tocar();

-- ---------- 4) Permisos ----------
alter table public.productos              enable row level security;
alter table public.inventario_movimientos enable row level security;

drop policy if exists productos_ver    on public.productos;
drop policy if exists productos_crear  on public.productos;
drop policy if exists productos_editar on public.productos;
create policy productos_ver    on public.productos for select using (public.es_personal());
create policy productos_crear  on public.productos for insert with check (public.puede_cobrar());
create policy productos_editar on public.productos for update using (public.puede_cobrar()) with check (public.puede_cobrar());
-- Sin borrar: un producto que ya no se usa se desactiva (conserva su historial).

drop policy if exists inventario_mov_ver   on public.inventario_movimientos;
drop policy if exists inventario_mov_crear on public.inventario_movimientos;
create policy inventario_mov_ver   on public.inventario_movimientos for select using (public.es_personal());
create policy inventario_mov_crear on public.inventario_movimientos for insert with check (public.es_personal());
-- Sin editar ni borrar movimientos: un error se corrige con un ajuste o una devolución.

-- La existencia no se escribe a mano: solo la cambia el trigger de movimientos.
revoke all on public.productos from anon, authenticated;
grant select on public.productos to authenticated;
grant insert (nombre, unidad, minimo, costo, activo) on public.productos to authenticated;
grant update (nombre, unidad, minimo, costo, activo) on public.productos to authenticated;

revoke all on public.inventario_movimientos from anon, authenticated;
grant select on public.inventario_movimientos to authenticated;
grant insert (producto_id, tipo, cantidad, costo_unitario, order_id, nota) on public.inventario_movimientos to authenticated;

-- ---------- 5) Aviso al instante de existencias bajas ----------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'productos') then
    alter publication supabase_realtime add table public.productos;
  end if;
end $$;

commit;

-- Verificación (opcional): debe mostrar las dos tablas con RLS activo.
-- select relname, relrowsecurity from pg_class where relname in ('productos', 'inventario_movimientos');
