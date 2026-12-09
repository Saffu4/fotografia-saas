-- ============================================================
-- Migración diciembre 2026 — Paso 8: "Enviar a caja" y borrado de cuentas
-- Pegar en Supabase → SQL Editor → Run. Se puede correr más de una vez.
-- No borra ningún dato.
-- ============================================================

begin;

-- 1) "Enviar a caja": cuándo un empleado u operador mandó el cliente a pagar.
--    Caja recibe el aviso emergente al instante (Realtime de orders, paso 4).
alter table public.orders add column if not exists enviado_a_caja timestamptz;

-- La hora la pone la base (no el reloj de cada equipo).
create or replace function public.orders_hora_envio_caja()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.enviado_a_caja is distinct from old.enviado_a_caja and new.enviado_a_caja is not null then
    new.enviado_a_caja := now();
  end if;
  return new;
end $$;
revoke all on function public.orders_hora_envio_caja() from public, anon, authenticated;

drop trigger if exists orders_d_envio_caja on public.orders;
create trigger orders_d_envio_caja
  before update on public.orders
  for each row execute function public.orders_hora_envio_caja();

create index if not exists orders_envio_caja_idx on public.orders (enviado_a_caja);

-- 2) Borrar una cuenta conserva sus clientes y pedidos: solo queda vacío
--    quién los creó (aplicado el 9 de diciembre al borrar dos cuentas).
alter table public.clients drop constraint if exists clients_user_id_fkey;
alter table public.clients add constraint clients_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete set null;
alter table public.orders drop constraint if exists orders_user_id_fkey;
alter table public.orders add constraint orders_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete set null;

commit;
