<p align="center">
  <img src="docs/images/banner.png" width="1280" alt="Copilot Contingent Watcher – Behalte dein Copilot-Kontingent im Blick und komm damit bis zum Monatsende aus.">
</p>

<p align="center">
  <em>Keep an eye on your GitHub Copilot quota (AI credits, or premium requests on legacy plans) and make it last until the end of the month.</em>
</p>

<p align="center">
  <a href="https://github.com/M3-13/VSC-Contingent-Watcher/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/M3-13/VSC-Contingent-Watcher/ci.yml?branch=main&label=CI" alt="CI-Status"></a>
  <a href="https://github.com/M3-13/VSC-Contingent-Watcher/releases/latest"><img src="https://img.shields.io/github/v/release/M3-13/VSC-Contingent-Watcher?label=Release" alt="Neueste Version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/M3-13/VSC-Contingent-Watcher?label=Lizenz" alt="Lizenz: MIT"></a>
  <img src="https://img.shields.io/badge/VS%20Code-%E2%89%A5%201.110-007ACC?logo=visualstudiocode&logoColor=white" alt="VS Code 1.110 oder neuer">
</p>

<p align="center">
  <img src="docs/images/hero.png" width="900" alt="VS Code mit dem Copilot-Contingent-Dashboard in der Seitenleiste und dem Kontingent in der Statusleiste samt Tooltip">
</p>

**Copilot Contingent Watcher** zeigt deine GitHub-Copilot-AI-Credits direkt in der Statusleiste, rechnet ein Tagesbudget bis zum Reset aus und warnt dich, bevor es eng wird. Ein Dashboard in der Seitenleiste zeigt Tempo, Prognose, Verlauf und Spartipps. Mit **btw** stellst du eine kurze Nebenfrage, ohne deinen Chat zu unterbrechen.

## Inhalt

- [Highlights](#highlights)
- [Installation](#installation)
- [Schnellstart](#schnellstart)
- [Funktionen](#funktionen)
- [Einstellungen](#einstellungen)
- [Befehle](#befehle)
- [Datenschutz](#datenschutz)
- [FAQ & Fehlerbehebung](#faq--fehlerbehebung)
- [Entwicklung](#entwicklung)
- [Changelog & Lizenz](#changelog--lizenz)

## Highlights

- 📊 **Statusleiste:** verbleibend, verbraucht, Prozent oder Tagesbudget, mit Füllstands-Icon (Tachometer, Batterie, Ring oder Balken)
- 🎯 **Tagesbudget:** verteilt auf deine Arbeitstage, ohne Feiertage und mit optionaler Reserve
- 📈 **Prognose:** Tempo, Puffer, geschätzter Bedarf und der Tag, an dem das Kontingent bei gleichem Tempo leer wäre
- 🔥 **Serie:** zählt die Tage im Plan, über Monate hinweg, mit einem Symbol in fünf Stufen
- 🕒 **Verlauf:** aktive Zeit und Verbrauch pro Repository und Branch, dazu ein Verbrauchsbericht pro Chat-Session und Modell
- 💬 **btw:** eine Nebenfrage neben dem Chat, auch während der Agent arbeitet
- ✅ **Prüfen:** die letzte Antwort des Agents mit `/verify` von einem stärkeren Modell gegenprüfen lassen
- 🔔 **Warnungen:** bei Schwellenwerten, zu hohem Tempo und bevor Kontingent ungenutzt verfällt
- 💳 **AI-Credits:** erkennt die nutzungsbasierte Abrechnung automatisch; ältere Pläne mit Premium-Anfragen funktionieren weiterhin
- 🔒 **Lokal:** nutzt die GitHub-Anmeldung von VS Code, speichert keinen Token und sendet keine Telemetrie
- 🌍 Deutsch und Englisch

## Installation

Die Erweiterung wird als VSIX über die GitHub-Releases verteilt.

1. Lade die neueste `copilot-contingent-watcher-<version>.vsix` unter [Releases](https://github.com/M3-13/VSC-Contingent-Watcher/releases/latest) herunter.
2. Öffne in VS Code die Befehlspalette (`Strg+Umschalt+P` / `Cmd+Shift+P`) und wähle **Extensions: Install from VSIX…**
3. Wähle die heruntergeladene Datei aus.

Alternativ im Terminal:

```bash
code --install-extension copilot-contingent-watcher-<version>.vsix
```

> [!NOTE]
> Voraussetzung ist **VS Code 1.110** oder neuer und ein GitHub-Account mit Copilot.

## Schnellstart

1. **Anmelden:** Die Erweiterung nutzt deine GitHub-Anmeldung in VS Code. Bist du noch nicht angemeldet, klick in der Statusleiste auf *Anmelden* oder führe **Copilot Contingent: Mit GitHub anmelden** aus.
   - **Firmenkonto (GHE.com oder GitHub Enterprise Server):** Die Anmeldung fragt nach, wo sich deine Firma anmeldet (z. B. `firma.ghe.com`), und richtet den Anbieter `github-enterprise` ein. Copilot Business/Enterprise auf github.com braucht keine Einstellung.
2. **Statusleiste:** Rechts unten erscheint dein Kontingent. Der Tooltip zeigt Verbrauch, Monatsfortschritt, Tagesbudget, Tempo und den Reset-Termin.
3. **Dashboard:** Ein Klick auf die Statusleiste oder das Symbol in der Activity Bar öffnet das Dashboard mit den Tabs *Übersicht*, *Verlauf*, *Tipps* und *Einstellungen*.

Eine geführte Einführung findest du unter *Hilfe › Erste Schritte* (Walkthrough „Copilot Contingent“).

## Funktionen

<p align="center">
  <img src="docs/images/overview.png" width="200" alt="Übersicht im Dashboard: Tachometer mit 9.740 von 21.900 Credits, Status Im Plan, Kacheln für Heute, Tempo, Puffer, Bedarf und Serie sowie das Tagesdiagramm">&nbsp;
  <img src="docs/images/history.png" width="200" alt="Verlauf: aktive Zeit heute, Balken der letzten 7 Tage, Diese Woche pro Branch, Monatsrückblick und Verbrauch pro Session und Modell">&nbsp;
  <img src="docs/images/tips.png" width="200" alt="Tipps-Tab: Spartipps passend zur aktuellen Lage und die Karte Nebenfragen mit btw">&nbsp;
  <img src="docs/images/settings.png" width="200" alt="Einstellungen im Dashboard: Anzeige, Widget-Stil, Farben, Arbeitstage und Feiertage">
</p>
<p align="center"><sub>Übersicht · Verlauf · Tipps · Einstellungen</sub></p>

### Übersicht und Serie

Die Übersicht beantwortet eine Frage: **Komme ich bis zum Reset aus?**

- **Widget** mit dem verbleibenden Kontingent, dem Plan-Marker („so viel sollte heute noch übrig sein“), dem Status (*Im Plan*, *Schneller als geplant*, *Reicht nicht bis zum Reset*, *Kontingent aufgebraucht*) und dem Reset mit den verbleibenden Arbeitstagen
- **Heute:** Verbrauch seit Mitternacht im Verhältnis zum Tagesbudget
- **Tempo:** dein Verbrauch pro Arbeitstag im Vergleich zum Plan
- **Puffer:** wie weit du vor oder hinter dem Plan liegst, in Credits und Tagen
- **Bedarf (geschätzt):** wie viel dein Monat bei deinem Tempo braucht, auch wenn das Kontingent schon leer ist, und wie viel pro Tag gereicht hätte
- **Serie:** Arbeitstage in Folge, an denen dein Gesamtverbrauch im Plan lag. Gespartes darf später verbraucht werden, die Serie läuft über Monatsgrenzen weiter
- **Verbrauch pro Tag:** Balken für jeden Tag des Zyklus mit Plan-Linie, freien Tagen und Feiertagen

Das Widget folgt dem Icon-Stil der Statusleiste:

<p align="center">
  <img src="docs/images/widget-styles.png" width="900" alt="Die vier Widget-Stile Tachometer, Batterie, Ring und Balken">
</p>

Das Symbol der Serie entwickelt sich in fünf Stufen und ist dezent animiert (aus bei „Bewegung reduzieren“):

<p align="center">
  <img src="docs/images/streak.gif" width="700" alt="Animierte Streak-Symbole der Stufen eins bis fünf und die Animation beim Stufenaufstieg">
</p>

### Verlauf und Verbrauchsbericht

- **Aktivität** nach dem Vorbild von WakaTime: aktive Editor-Zeit und Verbrauch heute, die letzten 7 Tage als Balken und *Diese Woche* pro Repository und Branch, mit den letzten Commit-Nachrichten. Pausierbar und nur lokal gespeichert
- **Monatsrückblick:** die letzten Zyklen mit Verbrauch, Spitzentag und Schnitt pro aktivem Tag
- **Verbrauch** wie `/usage` in Claude Code: welche Chat-Sessions und Modelle heute, in 7 Tagen oder im Monat wie viel gekostet haben

So entstehen die Zahlen im Verbrauchsbericht: Steigt dein Verbrauch zwischen zwei Abrufen, wird der Anstieg auf die Copilot-Chat-Anfragen verteilt, die in diesem Zeitraum fertig wurden (aus dem lokalen Chat-Speicher von VS Code). Bei AI-Credits nach Größe der Anfrage (Prompt, Antwort, Tool-Ausgaben), bei älteren Plänen mit Premium-Anfragen nach dem Modell-Multiplikator. Was keiner Chat-Anfrage zugeordnet werden kann, steht unter *Außerhalb des Chats*. Die Summe ist exakt, die Verteilung geschätzt.

**Offizielle Zahlen pro Modell (optional):** Mit einem *fine-grained* GitHub-Token mit der Account-Berechtigung **Plan (read)** zeigt die Ansicht *Monat* die Zahlen der GitHub-Abrechnung. Einrichten über die Einstellungen im Dashboard oder **Copilot Contingent: Verbrauch pro Modell einrichten**. Der Token liegt im SecretStorage von VS Code.

### Tipps

Der Tab *Tipps* zeigt nur die Tipps, die gerade zu deiner Lage passen: je nach Status, Zeitpunkt im Monat und drohendem Verfall. Ein paar Beispiele:

- **Neuer Chat pro Aufgabe:** Lange Verläufe werden bei jeder Anfrage mitgeschickt.
- **Gezielter Kontext:** `#file` oder `#selection` statt `#codebase`, aus Logs nur die relevanten Zeilen.
- **Passendes Modell:** das günstigste, das reicht, oder *Auto*. Starke Reasoning-Modelle für schwere Probleme.
- **Kostenlos:** Inline-Vorschläge und Next Edit Suggestions verbrauchen kein Kontingent.

### btw – Nebenfragen

<img src="docs/images/btw.png" width="360" align="right" alt="btw-Fenster mit einer Nebenfrage zur laufenden Agent-Sitzung und der Antwort mit Codeblock">

Eine Frage, eine Antwort, sofort, auch während der Agent arbeitet. Wie `/btw` in Claude Code.

- **Öffnen:** `Strg+Alt+Umschalt+B` / `Cmd+Alt+Shift+B` oder **Copilot Contingent: Nebenfrage stellen (btw)**. Das Fenster öffnet sich neben dem Editor, als eigenes Fenster oder als Inline-Popup im Editor (`Strg+Alt+Umschalt+I`).
- **Aus dem Chat:** `/btw deine Frage` leitet die Frage ins btw-Fenster, im Copilot- und im Local-Harness. Der Agent beantwortet sie nicht selbst und arbeitet danach weiter. Bei der ersten Nachfrage von VS Code **Immer erlauben** wählen.
- **Kontext:** die laufende Chat-Sitzung (letzte Runden inklusive der Agent-Aktionen), nicht committete Git-Änderungen, zuletzt bearbeitete Dateien und dein Editor.
- **Modell:** *wie im Chat* oder *Auto* (das günstigste verfügbare aus deiner Liste, nie ein Premium-Modell). Die Liste für *Auto* pflegst du im Dashboard: Modelle aus den verfügbaren Copilot-Modellen hinzufügen, mit × entfernen und per Drag & Drop oder mit den Pfeilen sortieren.
- In deinem Chat landet nichts, es entsteht keine neue Sitzung. `Esc` bringt dich zurück.

<br clear="right">

#### Prüfen mit einem stärkeren Modell (Verify)

Hat der Agent etwas ausgearbeitet oder eine Frage beantwortet, kann ein **stärkeres Modell** das Ergebnis kritisch gegenprüfen: Stimmt es, fehlen Randfälle, gibt es Bugs oder Risiken, und beantwortet es überhaupt die Frage? Die Prüfung beginnt mit einem kurzen Urteil (✅ sieht korrekt aus / ⚠️ Probleme gefunden / ❌ falsch) und listet danach die Befunde, in deiner VS-Code-Sprache. Sie ist rein lesend: keine Tools, keine Änderungen.

- **Aus dem Chat:** `/verify` prüft die letzte Antwort der laufenden Chat-Sitzung, inklusive der Agent-Aktionen, der bearbeiteten Dateien und des Git-Diffs. Optional mit Schwerpunkt: `/verify Thread-Sicherheit`. Alternativ der Befehl **Copilot Contingent: Letzte Chat-Antwort mit stärkerem Modell prüfen** oder die Schaltfläche im Dashboard.
- **Im btw-Fenster:** jede fertige Antwort hat die Schaltfläche **Prüfen**.
- **Ergebnis:** eine als *Prüfung* markierte Karte im btw-Fenster, mit dem verwendeten Modell im Kopf und der geprüften Antwort zum Aufklappen.
- **Modell:** das erste verfügbare aus `contingentWatcher.verify.models` (Standard: Claude Opus, GPT-5, Claude Sonnet, Gemini Pro; kleinere Varianten wie mini, flash oder haiku zählen nicht). Die Liste pflegst du im Dashboard unter *Prüfen* genauso wie die btw-Liste. Ist keines verfügbar, prüft das Modell des Chats, und die Karte sagt das.
- **Kosten:** Stärkere Modelle verbrauchen mehr AI-Credits. Das Modell steht deshalb schon in der Bestätigung von VS Code und im Kopf der Karte.

### Warnungen und Verfall-Hinweis

- **Schwellenwerte:** Benachrichtigung bei 50, 75, 90 und 100 % (einstellbar), jeweils einmal pro Zyklus
- **Tempo:** einmalige Warnung, wenn das Kontingent bei deinem Tempo vor dem Reset leer wäre
- **Verfall:** In der letzten Monatswoche meldet sich die Erweiterung, wenn ein Teil des Kontingents voraussichtlich ungenutzt verfällt. Ein guter Moment für größere Aufgaben
- **Stummschalten:** 24 Stunden Ruhe über das Dashboard oder **Copilot Contingent: Warnungen für 24 Stunden stummschalten**

### Arbeitstage und Feiertage

Das Kontingent wird nur auf **deine Arbeitstage** verteilt. Wer zum Beispiel in Teilzeit nur Montag, Dienstag und Donnerstag arbeitet, bekommt ein entsprechend höheres Tagesbudget. **Österreichische Feiertage** zählen standardmäßig als freie Tage und werden für jedes Jahr berechnet (abschaltbar). Tagesbudget, Tempo, Prognose und Serie rechnen nur mit diesen Tagen.

## Einstellungen

Alle Einstellungen findest du auch im Tab *Einstellungen* des Dashboards.

<details>
<summary><strong>Alle Einstellungen anzeigen</strong></summary>

| Einstellung | Standard | Beschreibung |
| --- | --- | --- |
| `contingentWatcher.auth.provider` | `auto` | Anmeldung: `auto`, `github` oder `github-enterprise`. `auto` folgt Copilot und `github-enterprise.uri`. |
| `contingentWatcher.auth.apiUrl` | leer | Optionale API-Basis-URL, z. B. `https://api.firma.ghe.com`. Leer = automatisch. |
| `contingentWatcher.refreshIntervalMinutes` | `10` | Aktualisierungsintervall in Minuten (2 bis 120). Zusätzlich beim Zurückkehren ins Fenster. |
| `contingentWatcher.unit` | `auto` | Angezeigtes Kontingent: `auto` (AI-Credits, wenn GitHub sie meldet), `credits` oder `requests` (ältere Pläne). |
| `contingentWatcher.statusBar.display` | `remaining` | Anzeige: `remaining`, `used`, `percent` oder `dailyBudget`. |
| `contingentWatcher.statusBar.icon` | `gauge` | Icon- und Widget-Stil: `gauge`, `battery`, `ring`, `bars` oder `none`. |
| `contingentWatcher.statusBar.color` | `auto` | Farbe des Eintrags: `auto`, eine Vorlage oder `#hex`. |
| `contingentWatcher.statusBar.alignment` | `right` | Seite der Statusleiste: `left` oder `right` (Neuladen nötig). |
| `contingentWatcher.appearance.accentColor` | `auto` | Akzentfarbe im Dashboard: `auto`, `teal`, `violet`, `blue`, `green`, `orange`, `pink` oder `#hex`. |
| `contingentWatcher.budget.workDays` | `["mon","tue","wed","thu","fri"]` | Deine Arbeitstage. Das Kontingent wird nur auf diese Tage verteilt. |
| `contingentWatcher.budget.holidays` | `AT` | Feiertage als freie Tage: `AT` (Österreich) oder `none`. |
| `contingentWatcher.budget.reserve` | `0` | Reserve, die nicht ins Tagesbudget eingeht. |
| `contingentWatcher.warnings.enabled` | `true` | Benachrichtigungen ein oder aus. |
| `contingentWatcher.warnings.thresholds` | `[50, 75, 90, 100]` | Prozentwerte, bei denen gewarnt wird. |
| `contingentWatcher.warnings.paceWarning` | `true` | Warnung, wenn das Kontingent vor dem Reset leer wäre. |
| `contingentWatcher.warnings.surplusHint` | `true` | Hinweis, wenn Kontingent ungenutzt verfallen würde. |
| `contingentWatcher.tips.enabled` | `true` | Spartipp im Tooltip der Statusleiste. |
| `contingentWatcher.activity.enabled` | `true` | Aktive Zeit und Verbrauch pro Repository, Branch und Tag aufzeichnen (nur lokal). |
| `contingentWatcher.activity.paused` | `false` | Aufzeichnung vorübergehend pausieren. |
| `contingentWatcher.usageReport.enabled` | `true` | Verbrauch pro Chat-Session und Modell aufzeichnen (nur lokal, ohne Prompts). |
| `contingentWatcher.btw.model` | `chat` | Modell für btw: `chat` (wie die Chat-Sitzung) oder `auto` (günstigstes aus `btw.cheapModels`). |
| `contingentWatcher.btw.cheapModels` | `gpt-5-mini`, `gpt-4.1`, `gpt-4o-mini`, `gpt-4o`, `claude-haiku`, `gemini-flash` | Günstige Modelle für `auto`, in dieser Reihenfolge. Im Dashboard: aus den verfügbaren Copilot-Modellen hinzufügen, entfernen und sortieren. |
| `contingentWatcher.btw.openIn` | `side` | btw-Fenster neben dem Editor (`side`), als eigenes Fenster (`window`) oder als Inline-Popup im Editor (`inline`). |
| `contingentWatcher.btw.includeChat` | `true` | btw darf die aktuelle Chat-Sitzung lesen (lokaler Chat-Speicher von VS Code). |
| `contingentWatcher.verify.models` | `claude-opus`, `gpt-5`, `claude-sonnet`, `gemini-pro` | Starke Modelle für *Prüfen* (`/verify`), stärkstes zuerst; das erste verfügbare prüft. Präfix-Vergleich ohne kleinere Varianten (mini, flash, haiku); bei mehreren Treffern die neueste Version. Im Dashboard wie die btw-Liste bearbeitbar. |

</details>

## Befehle

| Befehl | Beschreibung |
| --- | --- |
| **Copilot Contingent: Kontingent aktualisieren** | Daten sofort neu laden |
| **Copilot Contingent: Kontingent-Details anzeigen** | Dashboard öffnen |
| **Copilot Contingent: Spartipps anzeigen** | Dashboard mit den Spartipps öffnen |
| **Copilot Contingent: Einstellungen öffnen** | Einstellungen der Erweiterung |
| **Copilot Contingent: Mit GitHub anmelden** | Anmeldung starten (auch Enterprise) |
| **Copilot Contingent: Warnungen für 24 Stunden stummschalten** | Ruhe für einen Tag |
| **Copilot Contingent: Aktivitätsaufzeichnung pausieren/fortsetzen** | Verlauf pausieren oder fortsetzen |
| **Copilot Contingent: Verbrauch pro Modell einrichten (GitHub-Token)** | Optionaler Token für die offiziellen Zahlen pro Modell |
| **Copilot Contingent: Nebenfrage stellen (btw)** | btw-Fenster öffnen (`Strg+Alt+Umschalt+B`) |
| **Copilot Contingent: Nebenfrage inline stellen (btw)** | btw als Popup an der Cursorposition (`Strg+Alt+Umschalt+I`) |
| **Copilot Contingent: Letzte Chat-Antwort mit stärkerem Modell prüfen** | Die letzte Antwort der Chat-Sitzung von einem stärkeren Modell prüfen lassen (wie `/verify`), Ergebnis im btw-Fenster |
| **Copilot Contingent: Log anzeigen** | Anbieter, URL und HTTP-Status der Abfragen |

## Datenschutz

- **Anmeldung:** Es wird die bestehende GitHub-Anmeldung von VS Code genutzt. Die Erweiterung speichert **keinen Token**. Ausnahme ist der optionale Token für die Zahlen pro Modell, den du selbst einträgst; er liegt im SecretStorage von VS Code.
- **Was gelesen wird:**
  - dein Kontingent über den Endpunkt `copilot_internal/user` deiner GitHub-API (github.com, GHE.com oder Enterprise Server)
  - optional die Abrechnung pro Modell über die GitHub-Billing-API (nur mit eigenem Token)
  - für btw, Prüfen und den Verbrauchsbericht der **lokale Chat-Speicher von VS Code**
- **Was gespeichert wird (nur lokal):** der Verlauf deines Kontingents, die aktive Zeit pro Repository und Branch und für den Verbrauchsbericht Session-ID, ein kurzer Titel (max. 60 Zeichen), Modell, Datum und Menge für 90 Tage. **Nie Prompts oder Antworten.**
- **Keine Telemetrie** und kein eigener Server.
- **Abschalten:** `contingentWatcher.activity.enabled`, `contingentWatcher.usageReport.enabled` und `contingentWatcher.btw.includeChat`. Der Verlauf lässt sich im Dashboard löschen.

## FAQ & Fehlerbehebung

<details>
<summary><strong>Ich habe ein Firmenkonto. Was muss ich einstellen?</strong></summary>

- **Copilot Business/Enterprise auf github.com:** nichts. Es wird der normale GitHub-Login genutzt.
- **GHE.com (`firma.ghe.com`) oder GitHub Enterprise Server:** Führe **Copilot Contingent: Mit GitHub anmelden** aus und gib die Adresse deiner Firma an. Alternativ setzt du in VS Code `github-enterprise.uri` (z. B. `https://firma.ghe.com`); `auth.provider: auto` erkennt das.
- **403 / SSO:** Deine Organisation verlangt eventuell eine SAML-SSO-Freigabe für den VS-Code-Login oder blockiert den Endpunkt. Das Log zeigt Anbieter, URL und HTTP-Status.

</details>

<details>
<summary><strong>AI-Credits oder Premium-Anfragen – was wird angezeigt?</strong></summary>

Seit 2026 rechnet Copilot nutzungsbasiert in **AI-Credits** ab (`token_based_billing`). Meldet GitHub Credits, zeigt die Erweiterung überall Credits und rechnet den Verbrauch exakt aus den gemeldeten Werten. Nur ältere Pläne ohne Credits zeigen Premium-Anfragen. Mit `contingentWatcher.unit` legst du die Einheit fest (`credits` oder `requests`).

</details>

<details>
<summary><strong>„Verbrauch pro Modell“ meldet 403 oder „nicht verfügbar“.</strong></summary>

Bei Copilot-Lizenzen, die über deine Firma abgerechnet werden, sehen nur die Admins der Organisation die Abrechnung pro Modell. Der Verbrauchsbericht im Verlauf funktioniert trotzdem, denn er schätzt die Verteilung lokal.

</details>

<details>
<summary><strong>Windows Defender meldet die VSIX oder die Erweiterung.</strong></summary>

Das ist ein Fehlalarm. Melde die Datei bitte über [aka.ms/wdsi](https://aka.ms/wdsi) als „incorrectly detected“, damit Microsoft die Signatur korrigiert. Die Quellen und der Build liegen offen in diesem Repository.

</details>

<details>
<summary><strong>Der Text im Dashboard wirkt unscharf.</strong></summary>

Bei Windows-Skalierung mit Bruchteilen (125 %, 150 %) kann Text in Webviews weich wirken. Ab Version 0.4.0 rendert das Dashboard ohne Transformationen auf Text. Hilft das nicht, prüfe `window.zoomLevel` (ganze Stufen sind am schärfsten) und starte VS Code nach einer Änderung der Skalierung neu.

</details>

<details>
<summary><strong>Die Zahlen sind nicht aktuell.</strong></summary>

Das Kontingent wird alle 10 Minuten (einstellbar) und beim Zurückkehren ins Fenster neu geladen. Ein Klick auf ⟳ im Dashboard oder **Copilot Contingent: Kontingent aktualisieren** lädt sofort. Schlägt ein Abruf fehl, zeigt das Dashboard die letzten Daten mit dem Hinweis *Offline*.

</details>

> [!IMPORTANT]
> Der Endpunkt `copilot_internal/user` ist **nicht dokumentiert** und kann sich jederzeit ändern. Dies ist kein offizielles GitHub-Produkt.

## Entwicklung

```bash
npm install
npm test           # kompiliert und führt die Tests aus (Webview-Tests brauchen Playwright)
# F5 in VS Code startet den Extension Development Host
npx vsce package   # erzeugt die .vsix
```

Die Bilder in diesem README entstehen mit Playwright aus dem echten Dashboard:

```bash
npm run compile && node docs/images/src/screens.js
```

## Changelog & Lizenz

- Änderungen: [CHANGELOG.md](CHANGELOG.md)
- Lizenz: MIT, siehe [LICENSE](LICENSE)
