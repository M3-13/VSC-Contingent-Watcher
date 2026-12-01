# Changelog

## 0.5.0

**Prüfen mit einem stärkeren Modell**
- `/verify` im Chat lässt die letzte Antwort des Agents (inklusive Aktionen, bearbeiteter Dateien und Git-Diff) von einem stärkeren Modell kritisch prüfen: Urteil zuerst (✅/⚠️/❌), dann kurze Befunde, in deiner Sprache, rein lesend
- Auch als Befehl, als Schaltfläche im Dashboard und als **Prüfen** bei jeder fertigen btw-Antwort
- Ergebnis als markierte Prüfkarte im btw-Fenster, mit dem verwendeten Modell im Kopf; das Modell steht schon in der Bestätigung (stärkere Modelle verbrauchen mehr AI-Credits)
- Neue Einstellung `contingentWatcher.verify.models` (Standard: Claude Opus, GPT-5, Claude Sonnet, Gemini Pro); ohne verfügbares Modell prüft das Chat-Modell und die Karte sagt das

**Modell-Listen**
- Statt Checkliste aller Modelle: nur die gewählten Modelle, hinzufügen aus den verfügbaren Copilot-Modellen, entfernen mit ×, sortieren per Drag & Drop oder mit den Pfeil-Schaltflächen (auch per Tastatur)
- Nicht verfügbare Einträge bleiben sichtbar markiert und lassen sich entfernen
- Im btw-Fenster führt „Modelle für Auto…“ direkt zur Liste im Dashboard (und schaltet btw dafür auf Auto)

## 0.4.1

**btw**
- `/btw` im Chat funktioniert im Copilot-Harness (Standard in aktuellem VS Code): als Skill statt Prompt-Datei, die laut VS Code nur noch im veralteten Local-Harness läuft
- btw erkennt `/btw` auch in Copilot-Harness-Sessions (`~/.copilot/session-state`) und öffnet das btw-Fenster selbst, auch wenn das Modell das Tool nicht aufruft; Kontext und Chat-Modell kommen ebenfalls von dort
- Klare Bestätigungsfrage für das btw-Tool („Immer erlauben“ genügt einmal)

## 0.4.0

**Zuverlässigkeit**
- Auto-Refresh hängt nicht mehr an offenen Benachrichtigungen (Ursache für stundenalte Daten); Schutzschaltung nach 45 s
- Kein Flackern und keine Unschärfe mehr beim Ansichtswechsel (Ansicht bleibt erhalten, scharfe Darstellung bei 125/150 % Skalierung)

**Credits**
- Nutzungsbasierte Abrechnung (`token_based_billing`) wird erkannt: überall Credits, Verbrauch exakt aus `credits_used`
- Klare Meldung, wenn Billing-Daten bei Firmenlizenzen nicht verfügbar sind

**Budget & Streak**
- Österreichische Feiertage (ein-/ausschaltbar, für jedes Jahr berechnet) zählen als freie Tage
- Streak: Gespartes darf später verbraucht werden, läuft über Monate weiter, Bestwert, animiertes Symbol in 5 Stufen
- Übersicht: Kachel „Tagesbudget“ entfällt, Reset-Zeile nennt die verbleibenden Arbeitstage; Status mit Icons statt Punkten

**Verlauf**
- Einfaches Tracking nach Vorbild WakaTime: Heute, 7-Tage-Balken, „Diese Woche“ pro Branch, Tracking pausierbar (Tickets, Jira-Link und Aufgaben entfernt)
- Verbrauchsbericht wie `/usage`: Top-Sessions und Verbrauch pro Modell für Heute, 7 Tage oder Monat

**btw**
- Modus „Auto“ (günstigstes verfügbares Modell, nie Premium) neben „wie im Chat“; gilt an jedem Einstiegspunkt, die Modelle dafür werden aus den verfügbaren Copilot-Modellen ausgewählt
- btw-Fenster neben dem Editor, als eigenes Fenster oder als Inline-Popup im Editor (Strg+Alt+Umschalt+I)
- `/btw` im Chat öffnet zuverlässig das btw-Fenster (auch ohne Tool-Aufruf des Modells, über den lokalen Chat-Verlauf), der Agent arbeitet danach weiter

## 0.3.0

- btw-Fenster (Strg+Alt+Umschalt+B): eine Nebenfrage neben dem Chat, im Extension-Design, ohne Session-Wechsel; Kontext aus Session (inkl. Agent-Aktionen), Git-Diff, bearbeiteten Dateien und Editor; Modell der Session
- `/btw` zusätzlich als Slash-Befehl im Chat (Steering, VS Code ≥ 1.110)
- Verlauf: Arbeit endet mit eigenem Commit (auch auf main), Tickets (PROJ-123, #45, AB#12) bündeln Commits, manuelle Aufgaben, optionaler Ticket-Link
- Übersicht: Widget folgt dem gewählten Stil (Tachometer, Batterie, Ring, Balken); darunter nur „Monat vergangen“
- Zuverlässiger Auto-Refresh, Animation beim manuellen Refresh

## 0.2.0

- Arbeitstage frei wählbar (z. B. Teilzeit Mo/Di/Do): Budget, Tempo, Prognose und Streak rechnen nur mit diesen Tagen
- Einheitliche Benennung: Credits oder Requests je nach Abrechnung, sonst neutral „Kontingent“

- `@btw` im Copilot-Chat: Nebenfragen mit dem gewählten Chat-Modell und Chat-Kontext
- AI-Credits werden bevorzugt angezeigt (einstellbar), Verbrauch pro Modell in Credits
- Bedarf (geschätzt): was der Monat bei deinem Tempo gebraucht hätte
- Streak endet, wenn das Kontingent leer ist
- Geführte Anmeldung für GitHub Enterprise (GHE.com, Enterprise Server)

- btw: `@btw` im Chat, Antwort in einem Fenster daneben, mit Kontext der Haupt-Session; Chat-Modell oder Gratis-Modell
- Copilot-Optionen im Dashboard: Eagerness, Vorschläge pro Sprache, Snooze
- Eigene Statusleisten-Farbe bleibt auch bei Warnungen sichtbar

- Dashboard mit 4 Tabs: Übersicht, Verlauf, Tipps, Einstellungen
- Hinweis, wenn Kontingent am Monatsende ungenutzt verfallen würde
- Verlauf: aktive Zeit und Verbrauch pro Git-Branch, Monatsrückblick, Verbrauch pro Modell (optional mit Token)
- Akzentfarbe, Statusleisten-Icon (Tachometer, Batterie, Ring, Balken) und -Farbe einstellbar

## 0.1.0

- Initial release.
- Copilot quota in the status bar (remaining, used, percent or daily budget).
- Daily budget and pace forecast, optionally excluding weekends and with a reserve.
- Threshold and pace warnings, snooze for 24 hours.
- Saving tips and a getting-started walkthrough.
- English and German localization.
