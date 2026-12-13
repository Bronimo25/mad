-- Madplan-appen (mad.bronimo.dk): retter, ugens plan og familiens mål/smag.
-- Samme login som dashboardet: kun brugere i allowed_users.

create table if not exists public.meal_recipes (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  emoji text not null default '🍽️',
  servings int not null default 4 check (servings between 1 and 20),
  minutes int check (minutes between 1 and 600),
  kcal int check (kcal between 0 and 5000),          -- pr. voksenportion
  protein numeric(5,1) check (protein between 0 and 500), -- gram pr. voksenportion
  veg numeric(3,1) check (veg between 0 and 20),     -- portioner grønt pr. voksenportion
  ingredients jsonb not null default '[]',           -- [{ name, qty, unit, category }] til hele retten (servings)
  steps jsonb not null default '[]',                 -- ["Trin 1", …]
  tags text[] not null default '{}',
  favorite boolean not null default false,
  source text not null default 'claude' check (source in ('claude', 'manual')),
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.meal_plan (
  day date primary key,
  recipe_id uuid not null references public.meal_recipes(id) on delete cascade,
  status text not null default 'forslag' check (status in ('forslag', 'godkendt')),
  calendar_uid text,       -- begivenheden i iCloud-kalenderen "Madplan"
  note text,               -- Claudes begrundelse
  updated_by text,
  updated_at timestamptz not null default now()
);

-- Én række med familiens mål, smag og indstillinger (redigeres under Familie i appen)
create table if not exists public.meal_prefs (
  id int primary key default 1 check (id = 1),
  data jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
insert into public.meal_prefs (id, data) values (1, '{
  "servings": 4,
  "people": [
    {"name": "Rune", "adult": true, "kcal": null, "protein": null},
    {"name": "Lærke", "adult": true, "kcal": null, "protein": null},
    {"name": "Filippa", "adult": false},
    {"name": "William", "adult": false}
  ],
  "likes": "", "dislikes": "", "allergies": "", "wishes": "Fredag må gerne være hyggemad.",
  "pantry": "salt, peber, olie, smør, mel, sukker, hvidløg, bouillon, krydderier",
  "list": "Indkøb", "calendar": "Madplan"
}') on conflict (id) do nothing;

create index if not exists meal_plan_recipe_idx on public.meal_plan (recipe_id);

alter table public.meal_recipes enable row level security;
alter table public.meal_plan enable row level security;
alter table public.meal_prefs enable row level security;
create policy "allowed users all meal_recipes" on public.meal_recipes for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all meal_plan" on public.meal_plan for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
create policy "allowed users all meal_prefs" on public.meal_prefs for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());

alter publication supabase_realtime add table public.meal_plan, public.meal_recipes, public.meal_prefs;
