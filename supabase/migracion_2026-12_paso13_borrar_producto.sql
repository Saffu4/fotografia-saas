-- ============================================================
-- Migración diciembre 2026 — Paso 13: el administrador puede borrar productos
-- Pegar en Supabase → SQL Editor → Run. Se puede correr más de una vez.
--
--  * Solo el administrador.
--  * Se borra el producto con su historial de entradas y conteos.
--  * Si el producto ya se usó en algún pedido, NO se borra (se perdería lo
--    que llevó ese pedido): se desactiva y deja de aparecer.
-- ============================================================

create or replace function public.borrar_producto(p_id uuid)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  p public.productos%rowtype;
begin
  if public.mi_rol() is distinct from 'admin' then
    raise exception 'Solo el administrador puede borrar productos.' using errcode = '42501';
  end if;
  select * into p from public.productos where id = p_id for update;
  if not found then
    raise exception 'El producto no existe.' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.inventario_movimientos where producto_id = p_id and order_id is not null) then
    update public.productos set activo = false where id = p_id;
    return 'desactivado';
  end if;
  delete from public.inventario_movimientos where producto_id = p_id;
  delete from public.productos where id = p_id;
  return 'borrado';
end $$;
revoke all on function public.borrar_producto(uuid) from public, anon;
grant execute on function public.borrar_producto(uuid) to authenticated;
