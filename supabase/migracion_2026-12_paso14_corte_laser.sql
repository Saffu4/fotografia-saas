-- ============================================================
-- Migración diciembre 2026 — Paso 14: Corte láser (materiales por área)
-- Pegar en Supabase → SQL Editor → Run. Se puede correr más de una vez.
-- Requiere el paso 10 (inventario). No cambia productos que ya existen.
--
-- Cómo funciona:
--  * Un producto "por área" (acrílico, MDF…) se compra en láminas
--    (ej. 120 × 240 cm) pero su existencia se lleva en cm²: al cortar
--    una pieza de 30 × 20 se descuentan 600 cm², no una lámina entera.
--  * Cada material tiene su tarifa estándar:
--      precio_cm2   → venta del material por cm²
--      corte_pieza  → valor fijo del corte por cada pieza
--      corte_cm2    → valor del corte por cm² de la pieza
--    Precio = piezas × (área × (precio_cm2 + corte_cm2) + corte_pieza)
--  * El costo promedio se guarda con 4 decimales (el costo por cm² es
--    un número pequeño, ej. $3,30).
--  * Se crean los acrílicos transparentes de 2, 4, 6 y 9 mm (lámina
--    120 × 240, sin existencia ni precios: caja registra la entrada y el
--    administrador pone las tarifas).
-- ============================================================

begin;

do $$
begin
  if to_regclass('public.productos') is null then
    raise exception 'Primero corre migracion_2026-12_paso10_inventario.sql (paso 10).';
  end if;
end $$;

-- ---------- 1) Materiales por área y tarifas ----------
alter table public.productos add column if not exists por_area     boolean not null default false;
alter table public.productos add column if not exists lamina_ancho numeric(7,2);
alter table public.productos add column if not exists lamina_alto  numeric(7,2);
alter table public.productos add column if not exists precio_cm2   numeric(12,4) not null default 0;
alter table public.productos add column if not exists corte_pieza  numeric(12,2) not null default 0;
alter table public.productos add column if not exists corte_cm2    numeric(12,4) not null default 0;

alter table public.productos drop constraint if exists productos_area_valida;
alter table public.productos add constraint productos_area_valida check (
  (not por_area) or (coalesce(lamina_ancho, 0) > 0 and coalesce(lamina_alto, 0) > 0));
alter table public.productos drop constraint if exists productos_tarifas_validas;
alter table public.productos add constraint productos_tarifas_validas check (
  precio_cm2 >= 0 and corte_pieza >= 0 and corte_cm2 >= 0);

-- Costo con más decimales (por cm²).
alter table public.productos alter column costo type numeric(14,4);
alter table public.inventario_movimientos alter column costo_unitario type numeric(14,4);

-- Un producto que ya tiene movimientos no puede cambiar entre "por unidad"
-- y "por área" (su existencia quedaría en otra medida).
create or replace function public.productos_control_area()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.por_area is distinct from old.por_area
     and exists (select 1 from public.inventario_movimientos where producto_id = old.id) then
    raise exception 'No se puede cambiar "%" entre unidades y área porque ya tiene movimientos. Crea un producto nuevo.', old.nombre
      using errcode = '23514';
  end if;
  if old.por_area and (new.lamina_ancho is distinct from old.lamina_ancho or new.lamina_alto is distinct from old.lamina_alto)
     and exists (select 1 from public.inventario_movimientos where producto_id = old.id) then
    raise exception 'No se puede cambiar el tamaño de lámina de "%" porque ya tiene movimientos.', old.nombre
      using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.productos_control_area() from public, anon, authenticated;
drop trigger if exists productos_area_control on public.productos;
create trigger productos_area_control
  before update on public.productos
  for each row execute function public.productos_control_area();

-- Las columnas nuevas se pueden escribir (caja / admin, por las políticas del paso 10).
grant insert (por_area, lamina_ancho, lamina_alto, precio_cm2, corte_pieza, corte_cm2) on public.productos to authenticated;
grant update (por_area, lamina_ancho, lamina_alto, precio_cm2, corte_pieza, corte_cm2) on public.productos to authenticated;

-- ---------- 2) Movimiento: mensaje en cm² para materiales por área ----------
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
    if p.por_area then
      raise exception 'No hay suficiente "%": quedan % cm² (% láminas), se pidieron % cm².', p.nombre,
        p.existencia, round(p.existencia / (p.lamina_ancho * p.lamina_alto), 2), abs(new.cantidad)
        using errcode = '23514';
    end if;
    raise exception 'No hay suficiente "%": quedan %, se pidieron %.', p.nombre, p.existencia, abs(new.cantidad)
      using errcode = '23514';
  end if;

  update public.productos set
    existencia = nueva,
    -- Costo promedio: solo cambia con las entradas.
    costo = case
      when new.tipo = 'entrada' and nueva > 0
        then round((p.existencia * p.costo + new.cantidad * new.costo_unitario) / nueva, 4)
      else p.costo end,
    updated_at = now()
  where id = p.id;

  new.existencia_despues := nueva;
  return new;
end $$;
revoke all on function public.inventario_aplicar_movimiento() from public, anon, authenticated;

-- ---------- 3) Los acrílicos transparentes ----------
insert into public.productos (nombre, unidad, por_area, lamina_ancho, lamina_alto, minimo)
select v.nombre, 'lámina', true, 120, 240, 0
from (values ('Acrílico transparente 2 mm'), ('Acrílico transparente 4 mm'),
             ('Acrílico transparente 6 mm'), ('Acrílico transparente 9 mm')) as v(nombre)
where not exists (select 1 from public.productos p where lower(btrim(p.nombre)) = lower(v.nombre));

commit;

-- Verificación (opcional):
-- select nombre, por_area, lamina_ancho, lamina_alto, existencia from public.productos order by nombre;
