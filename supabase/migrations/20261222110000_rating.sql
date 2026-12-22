-- Tommel op/ned pr. ret: 1 = kunne lide, -1 = ikke igen, null = ikke bedømt. Claude bruger det i forslagene.
alter table public.meal_recipes add column if not exists rating smallint check (rating in (-1, 1));
-- Antal portioner kommer nu fra retten selv (Claude regner det ud fra de voksnes mål og børnene)
update public.meal_prefs set data = data - 'servings' where id = 1;
