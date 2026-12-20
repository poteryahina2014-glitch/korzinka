-- Корзинка: новогодняя страничка (подарки, меню, продукты). Только новая таблица, старые данные не меняются.
-- Запуск: node "1. Общее\База\baza.mjs" "Purchases\supabase\003_novyi_god.sql". Можно запускать повторно.

create table if not exists k_ny (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  year int not null,                         -- какой год встречаем
  kind text not null check (kind in ('person','dish','prod')),
  name text not null,
  emoji text not null default '',            -- значок человека
  section text not null default '',          -- раздел меню у блюда; у продукта — 'home' (есть дома) или 'sent' (уже в Корзинке)
  list jsonb not null default '[]',          -- человек: подарки [{n, s}] (s: 0 идея, 1 куплено, 2 упаковано); блюдо: продукты ["Яйца", …]
  ord bigint not null default 0,             -- порядок: когда добавили (мс)
  created_at timestamptz not null default now()
);

alter table k_ny enable row level security;
drop policy if exists own on k_ny;
create policy own on k_ny for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on k_ny to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'k_ny') then
    alter publication supabase_realtime add table k_ny;
  end if;
end $$;
