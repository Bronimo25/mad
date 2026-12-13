-- Madlog for de voksne: hvad man har spist, med Claudes skøn over kcal, protein og grønt
create table if not exists public.food_log (
  id uuid primary key default gen_random_uuid(),
  person text not null,                       -- navn fra meal_prefs.data.people (voksne)
  day date not null,
  meal text not null default 'snack' check (meal in ('morgenmad','frokost','aftensmad','snack')),
  title text not null,
  emoji text not null default '🍽️',
  kcal integer not null default 0,
  protein numeric not null default 0,
  veg numeric not null default 0,             -- portioner grønt (à ca. 100 g)
  items jsonb not null default '[]',          -- [{name, amount, kcal, protein}]
  source text not null default 'tekst' check (source in ('tekst','tale','foto','madplan')),
  note text,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists food_log_person_day on public.food_log (person, day);

alter table public.food_log enable row level security;
create policy "allowed users all food_log" on public.food_log for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
alter publication supabase_realtime add table public.food_log;
