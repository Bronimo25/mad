# Mad

Familiens madplan på **mad.bronimo.dk**. Statisk HTML/CSS/JS (PWA) uden build, hostet på GitHub Pages, ligesom træningsappen.

- **I aften**: dagens ret øverst med kogevisning (skærmen holdes tændt), "Spist" til madloggen og 👍/👎.
- **Uge**: Claude foreslår aftensmad ud fra jeres mål, smag, kalender og de seneste ugers retter. ⟳ bytter én ret, og "Godkend" lægger retterne i iCloud-kalenderen *Madplan*, som Home Dashboard allerede viser.
- **Retter**: alle retter med næring, ingredienser og fremgangsmåde. ★ favoritter bliver foreslået igen. Egne retter tilføjes fra tekst, link eller foto og kan rettes. Retter, I selv har skrevet i iCloud-kalenderen, vises i ugen.
- **Familie**: kcal- og proteinmål for de voksne, hvad børnene kan lide, allergier og basisvarer.
- **Indkøb**: ingredienser til én ret eller hele ugen lægges på indkøbslisten (samme `shopping_items` som Dosmor og dashboardet).

## Opsætning

- Supabase-projektet er det samme som dashboardet (budgetoverblik). Login: kun brugere i `allowed_users`.
- Kør migrationerne i `supabase/migrations/` i rækkefølge, før edge-funktionen og hjemmesiden opdateres.
- Deploy edge-funktionen `supabase/functions/madplan` (verify_jwt). Den bruger secret `ANTHROPIC_API_KEY`, som stemmeassistenten allerede har sat, og kalder dashboardets `kalender`-funktion med brugerens eget login.
- GitHub Pages fra `main`, custom domain `mad.bronimo.dk` (DNS: CNAME `mad` → `bronimo25.github.io`).

## Test

`cd tests && npm install && node --test`

Skrifttyper og supabase-js ligger i `fonts/` og `vendor/` med fast version. Opdateres i hånden (index.html og sw.js).

Hemmeligheder må ikke ligge i repoet, da det er offentligt.
