-- Работа Корзинки без интернета (карточка «Работа без интернета», 22.12.2026). Имеющиеся данные не меняет: новый столбец
-- updated_at (у старых строк пустой) и триггер, который его ведёт. Приложение работает и без этого файла.
-- updated_at — когда строку правили: при споре «телефон без связи / ПК» побеждает более новая правка.
-- Функция общая — для Где что лежит и Питомцев взять её же, только повесить триггеры на свои таблицы.

alter table k_groups add column if not exists updated_at timestamptz;
alter table k_stores add column if not exists updated_at timestamptz;
alter table k_items add column if not exists updated_at timestamptz;
alter table k_ny add column if not exists updated_at timestamptz;

-- Время отложенной правки приходит с устройства в самом updated_at; из будущего — обрезается до «сейчас», назад не идёт.
create or replace function offline_touch() returns trigger language plpgsql set search_path = public as $$
begin
  if (to_jsonb(new) - 'updated_at') is distinct from (to_jsonb(old) - 'updated_at') then
    new.updated_at := greatest(old.updated_at, least(case when new.updated_at is distinct from old.updated_at then new.updated_at else now() end, now()));
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end $$;

drop trigger if exists zz_touch on k_groups; -- имя на zz: после остальных триггеров
create trigger zz_touch before update on k_groups for each row execute function offline_touch();
drop trigger if exists zz_touch on k_stores;
create trigger zz_touch before update on k_stores for each row execute function offline_touch();
drop trigger if exists zz_touch on k_items;
create trigger zz_touch before update on k_items for each row execute function offline_touch();
drop trigger if exists zz_touch on k_ny;
create trigger zz_touch before update on k_ny for each row execute function offline_touch();
