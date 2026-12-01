# Copilot Contingent Watcher

VS-Code-Erweiterung, die dein GitHub-Copilot-Kontingent (Premium-Anfragen oder AI Credits) in der Statusleiste anzeigt, ein Tagesbudget berechnet und rechtzeitig warnt.

## Was es macht

- Zeigt verbleibendes Kontingent, Verbrauch, Prozent oder Tagesbudget in der Statusleiste. Das Icon zeigt den Füllstand.
- **Dashboard** (Klick auf die Statusleiste oder das Icon in der Activity Bar) mit 4 Tabs:
  - **Übersicht:** Tachometer mit Reset-Datum und verbleibenden Arbeitstagen, Heute (mit Tagesbudget), Tempo, Puffer, Prognose, Serie, Tagesdiagramm und ein Hinweis gegen Verfall
  - **Verlauf:** woran du gearbeitet hast und wie lange, automatisch wie bei WakaTime (aktive Zeit und Verbrauch pro Repository, Branch und Tag; main/master pro Tag, Feature-Branches über die Woche; dazu deine letzten Commit-Nachrichten; pausierbar), Monatsrückblick und **Verbrauch** wie `/usage` in Claude Code: welche Chat-Sessions und Modelle heute, in 7 Tagen oder im Monat wie viel gekostet haben
  - **Tipps:** Spartipps passend zur aktuellen Lage
  - **Einstellungen:** Anzeige, Warnungen, Budget, Akzentfarbe, Statusleisten-Icon und -Farbe, Copilot-Schalter
- **btw – Nebenfrage wie in Claude Code:** `Strg+Alt+Umschalt+B` / `Cmd+Alt+Shift+B` öffnet das eigene btw-Fenster (neben dem Editor oder als eigenes Fenster), auch während der Agent arbeitet. Eine Frage, eine Antwort, sofort. btw kennt den Kontext deiner laufenden Chat-Sitzung (aus dem lokalen Chat-Speicher von VS Code: letzte Runden inklusive dem, was der Agent getan hat), die nicht committeten Git-Änderungen, die zuletzt bearbeiteten Dateien und deinen Editor. Modell: **wie im Chat** oder **Auto** (das günstigste verfügbare aus deiner Liste, nie ein Premium-Modell) – umschaltbar im Fenster oder in den Einstellungen. Im Chat landet nichts, keine neue Sitzung, und `Esc` bringt dich zurück in den Chat. Auch aus dem Chat heraus: `/btw deine Frage` (VS Code ≥ 1.110, auch während der Agent arbeitet) leitet die Frage über das Tool `#btw` ins btw-Fenster; der Agent beantwortet sie nicht selbst und arbeitet danach weiter.
- **Credits statt Requests:** Meldet GitHub AI-Credits (nutzungsbasierte Abrechnung), zeigt die Extension Credits an. Das ist einstellbar über `contingentWatcher.unit`.
- **Bedarf (geschätzt):** wie viel dein Monat bei deinem Tempo gebraucht hätte, auch wenn das Kontingent schon leer ist, und wie viel pro Tag gereicht hätte.
- **Hinweis gegen Verfall:** In der letzten Monatswoche meldet die Extension, wenn ein Teil des Kontingents voraussichtlich ungenutzt verfällt.
- Berechnet ein **Tagesbudget** bis zum Reset, verteilt auf **deine Arbeitstage** (z. B. nur Mo, Di, Do bei Teilzeit) ohne **österreichische Feiertage** (abschaltbar) und optional mit Reserve.
- **Serie:** zählt die Arbeitstage, an denen dein Gesamtverbrauch im Plan lag (Gespartes später aufbrauchen ist erlaubt), auch über Monatsgrenzen hinweg.
- Prognostiziert dein Tempo und zeigt, an welchem Tag das Kontingent bei gleichem Verbrauch leer wäre.
- Warnt bei Schwellenwerten (z. B. 50/75/90/100 %) und bei zu hohem Tempo.
- Gibt Spartipps und bringt eine Walkthrough für den Einstieg mit.
- Deutsch und Englisch.

## Wie es funktioniert

- Nutzt die bestehende GitHub-Anmeldung von VS Code. Es gibt keinen eigenen Login und es wird **kein Token gespeichert**.
- Liest den undokumentierten Endpunkt `api.github.com/copilot_internal/user`.
- Alle Daten bleiben lokal; es gibt keine Telemetrie und keinen weiteren Server.

## Einstellungen

| Einstellung | Standard | Beschreibung |
| --- | --- | --- |
| `contingentWatcher.auth.provider` | `auto` | Anmeldung: `auto`, `github` oder `github-enterprise` (GHE.com / Enterprise Server). |
| `contingentWatcher.auth.apiUrl` | leer | Optionale API-Basis-URL, z. B. `https://api.firma.ghe.com`. |
| `contingentWatcher.refreshIntervalMinutes` | `10` | Aktualisierungsintervall in Minuten (2 bis 120). |
| `contingentWatcher.statusBar.display` | `remaining` | Anzeige: `remaining`, `used`, `percent` oder `dailyBudget`. |
| `contingentWatcher.statusBar.alignment` | `right` | Seite der Statusleiste: `left` oder `right`. |
| `contingentWatcher.warnings.enabled` | `true` | Benachrichtigungen ein/aus. |
| `contingentWatcher.warnings.thresholds` | `[50, 75, 90, 100]` | Prozentwerte, bei denen gewarnt wird. |
| `contingentWatcher.warnings.paceWarning` | `true` | Warnung, wenn das Kontingent vor dem Reset leer wäre. |
| `contingentWatcher.budget.workDays` | `mon…fri` | Deine Arbeitstage, z. B. `["mon","tue","thu"]`. Das Kontingent wird nur auf diese Tage verteilt. |
| `contingentWatcher.budget.holidays` | `AT` | Feiertage als freie Tage: `AT` (Österreich, für jedes Jahr berechnet) oder `none`. |
| `contingentWatcher.budget.reserve` | `0` | Reserve, die nicht ins Tagesbudget eingeht. |
| `contingentWatcher.tips.enabled` | `true` | Spartipp im Tooltip anzeigen. |
| `contingentWatcher.appearance.accentColor` | `auto` | Akzentfarbe des Tachometers (`teal`, `violet`, `blue`, `green`, `orange`, `pink` oder `#hex`). |
| `contingentWatcher.statusBar.icon` | `gauge` | Icon-Stil: `gauge`, `battery`, `ring`, `bars`, `none`. |
| `contingentWatcher.statusBar.color` | `auto` | Farbe des Statusleisten-Eintrags (Vorlage oder `#hex`). |
| `contingentWatcher.warnings.surplusHint` | `true` | Hinweis, wenn Kontingent ungenutzt verfallen würde. |
| `contingentWatcher.activity.enabled` | `true` | Aktive Zeit und Verbrauch pro Repository, Branch und Tag aufzeichnen (nur lokal, 5 Minuten Leerlauf-Grenze). |
| `contingentWatcher.activity.paused` | `false` | Aufzeichnung vorübergehend pausieren. |
| `contingentWatcher.usageReport.enabled` | `true` | Verbrauch pro Chat-Session und Modell aufzeichnen (nur lokal, ohne Prompts). |
| `contingentWatcher.unit` | `auto` | Anzeige: `auto` (Credits, wenn vorhanden), `credits` oder `requests`. |
| `contingentWatcher.btw.includeChat` | `true` | btw darf die aktuelle Chat-Sitzung lesen (lokaler Chat-Speicher von VS Code). |
| `contingentWatcher.btw.model` | `chat` | Modell für btw: `chat` (wie die Chat-Sitzung) oder `auto` (günstigstes aus `btw.cheapModels`). |
| `contingentWatcher.btw.cheapModels` | `gpt-5-mini, gpt-4.1, gpt-4o-mini, gpt-4o, claude-haiku, gemini-flash` | Günstige Modelle für `auto`, in dieser Reihenfolge (Präfix-Treffer). |
| `contingentWatcher.btw.openIn` | `side` | btw-Fenster neben dem Editor (`side`) oder als eigenes Fenster (`window`). |

## Befehle

| Befehl | Beschreibung |
| --- | --- |
| `Copilot Contingent: Kontingent aktualisieren` | Daten sofort neu laden. |
| `Copilot Contingent: Kontingent-Details anzeigen` | Übersicht mit Schnellaktionen. |
| `Copilot Contingent: Spartipps anzeigen` | Liste der Spartipps. |
| `Copilot Contingent: Einstellungen öffnen` | Öffnet die Einstellungen der Erweiterung. |
| `Copilot Contingent: Mit GitHub anmelden` | Anmeldung anstoßen. |
| `Copilot Contingent: Warnungen für 24 Stunden stummschalten` | Snooze. |
| `Copilot Contingent: Aktivitätsaufzeichnung pausieren/fortsetzen` | Verlauf pausieren oder fortsetzen. |

## Verbrauch pro Session und Modell

Die Karte *Verbrauch* im Verlauf zeigt für heute, 7 Tage oder den Monat die Gesamtmenge, die teuersten Chat-Sessions und den Verbrauch pro Modell.

- **Woher die Zahlen kommen:** Steigt der Verbrauch zwischen zwei Abrufen um Δ, wird Δ auf die Copilot-Chat-Anfragen verteilt, die in diesem Zeitraum fertig wurden (aus dem lokalen Chat-Speicher von VS Code, alle Workspaces). Bei Credits nach Größe der Anfrage (Prompt, Antwort, Tool-Ausgaben), bei Premium-Requests nach dem Modell-Multiplikator. Gab es keine Chat-Anfrage, landet Δ unter *Außerhalb des Chats* (Vervollständigungen, Hintergrund-Agents, andere Computer).
- **Genau ist** die Summe (sie kommt von GitHub). **Geschätzt** ist die Verteilung auf Sessions und Modelle.
- **Gespeichert** werden nur Session-ID, ein kurzer Titel (max. 60 Zeichen), Modell, Datum und Menge, 90 Tage lang. Nie Prompts oder Antworten. Abschaltbar mit `contingentWatcher.usageReport.enabled`.

**Offizielle Zahlen pro Modell (optional):** Mit einem *fine-grained* GitHub-Token mit der Account-Berechtigung **Plan (read)** zeigt die Ansicht *Monat* unter *Nach Modell* die Zahlen der GitHub-Abrechnung. Du richtest ihn in den Einstellungen des Dashboards oder über den Befehl *Verbrauch pro Modell einrichten* ein. Der Token liegt sicher im SecretStorage von VS Code.

## Enterprise-Accounts & Fehlersuche

- **Copilot Business/Enterprise auf github.com:** Hier ist nichts einzustellen. Es wird der normale GitHub-Login genutzt.
- **GHE.com (`firma.ghe.com`) oder GitHub Enterprise Server:** In VS Code `github-enterprise.uri` setzen, z. B. `https://firma.ghe.com`. Die Extension erkennt das automatisch und nutzt den Anbieter `github-enterprise`.
- **403 / SSO:** Deine Organisation verlangt evtl. eine SAML-SSO-Freigabe für den VS-Code-Login, oder sie blockiert den Endpunkt.
- **Log:** Über *Copilot Contingent: Log anzeigen* siehst du, welcher Anbieter und welche URL genutzt wurden und welchen HTTP-Status die Abfrage hatte. Tokens werden nie geloggt.

## Spartipps

Seit Mitte 2026 rechnen viele Pläne Copilot nutzungsbasiert ab, in AI-Credits nach Tokens. Der größte Kostentreiber ist deshalb die Kontextgröße.

- **Neuer Chat pro Aufgabe:** Lange Verläufe werden bei jeder Anfrage mitgeschickt.
- **Gezielter Kontext:** Häng `#file` oder `#selection` an statt `#codebase`, und füge aus Logs nur die relevanten Zeilen ein.
- **Weniger Tools:** Aktiviere nur die Tools und MCP-Server, die die Aufgabe braucht.
- **Passendes Modell:** Nimm das günstigste Modell, das reicht, oder *Auto*. Starke Reasoning-Modelle sind für schwere Probleme da.
- **Instructions und Prompt-Dateien:** Projektregeln gehören in `.github/copilot-instructions.md`, wiederkehrende Aufgaben in `.prompt.md`-Dateien.
- **Kostenlos:** Inline-Vorschläge und Next Edit Suggestions verbrauchen kein Kontingent.

Im Dashboard zeigt der Tab *Tipps* immer nur die Tipps, die gerade zu deiner Lage passen. Es sind rund 40, je nach Status, Zeitpunkt im Monat und drohendem Verfall.

## Entwicklung

```bash
npm install
npm test          # kompiliert und führt die Tests aus
# F5 in VS Code startet den Extension Development Host
npx vsce package  # erzeugt die .vsix
```

## Hinweise

- Der Endpunkt `copilot_internal/user` ist **nicht dokumentiert** und kann sich jederzeit ändern oder wegfallen.
- GitHub hat 2026 für viele Pläne auf nutzungsbasierte AI Credits umgestellt. Die Erweiterung ist einheitenunabhängig und zeigt je nach Plan Anfragen oder Credits.
- Kein offizielles GitHub-Produkt.

## Lizenz

MIT, siehe [LICENSE](LICENSE).
