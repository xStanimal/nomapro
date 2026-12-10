# Teacher’s Pet (früher NotenManager Pro)

Web-App für Lehrkräfte (Repo `teachers-pet`, interne Schlüssel heißen weiter `notenmanager_*` und bleiben so): Noten verwalten, Wochenplanung (Stundenplan, Unterrichtsstunden,
Material) und KI-generierte Arbeitsblätter. Reines HTML/CSS/JS ohne Build-Schritt,
Daten in `localStorage`, optionaler Cloud-Sync über Supabase. UI-Sprache: Deutsch.

## Aufbau

- `index.html` – Grundgerüst mit zwei Haupt-Tabs (📊 Notenrechner, 📅 Wochen- & KI-Planer)
  und allen Modals (`.modal-backdrop`). Lädt per CDN: supabase-js, pdf.js, mammoth.
  Handler laufen über `onclick="…"`, Funktionen in `app.js` müssen also global bleiben.
- `style.css` – Layout, Notentabelle, Planer, A4-Editor (`.a4-sheet`, `.ws-block`),
  Druckregeln (`@page`, `@media print`), `.print-measure` zur Seitenschätzung.
- `app.js` – gesamte Logik in `/* ==== */`-Abschnitten.
- `figures.js` – Grafik-Kern im Arbeitsblatt (Diagramm, Klima, Zeitstrahl, Schaubild,
  Koordinatensystem, Zahlenstrahl), Bearbeiten-Dialog. Wird vor `app.js` geladen.
- `figures-subjects.js` – Fachgrafiken: Karte, Strukturformel, Schaltplan, Skizzenbibliothek
  (`FIG_SKETCHES`), freie KI-Skizze. Wird nach `figures.js` geladen.
- `vendor/` – lokal statt CDN, nachgeladen bei Bedarf: `mapdata.js` (Natural Earth, gemeinfrei,
  vereinfacht), `smiles-drawer.min.js` (MIT, Lizenz daneben).

## Wichtige Funktionen in app.js

- Zustand: globales `state` (courses, timetable, lessons); `loadLocalState`,
  `saveLocalOnly`, `commitChange` (speichert lokal + plant Cloud-Push), `renderAll`.
- Krypto: `deriveAesKey`, `encryptStateObject`, `decryptStateObject`.
- Sync: `initSupabase`, `syncOnStartupOrResume`, `pushStateToCloud`, `submitUnlockKey`,
  `forcePushToCloud`/`forcePullFromCloud`, `cloudLogin`/`cloudSignUp`/`cloudLogout`.
- Noten: `parseGradeValue`, `computeStudentResults`, `renderGrades`, `handleGradeInput`,
  Kurs-/Kategorie-/Leistungs-/Schüler-Modals (`saveCourse`, `saveAssessment`, …).
- Planer: `renderPlanner`, `applyTimetableToWeek`, `openLessonModal`, `saveLesson`,
  `handleMaterialUpload` (PDF/DOCX/Bild), Mitarbeit (`pushLessonParticipationToGrades`),
  Epochalnoten (`computeEpochalSuggestions`, `transferEpochalToGrades`).
- KI: `buildAiPromptPayload`, `geminiFetch`, `runAiGeneration`, `parseAiJson`,
  `sanitizeAiHtml`, `renderGeneratedSheetInEditor`, `estimateWorksheetPages`,
  `extractTextFromImageViaGemini`.
- Arbeitsblatt-Editor: `addWorksheetBlock`, `toggleSolutionsView`, `setPointsVisible`,
  `recalcWorksheetPoints`, `saveWorksheetToLesson`, `exportWorksheetDoc`.
- Backup: `exportJSONBackup`, `importJSONBackup`, Snapshots, `exportCourseCSV`.

## Supabase-Sync mit E2E-Verschlüsselung (nie brechen!)

- Tabelle `notenmanager_data` (`user_id`, `data`, `updated_at`), Upsert pro Nutzer.
- In der Cloud liegt **ausschließlich** ein verschlüsselter Umschlag
  `{ e2e: true, v: 1, updatedAt, salt, iv, ciphertext }`.
- AES-256-GCM, Schlüssel per PBKDF2 (SHA-256, 150 000 Iterationen) aus dem Master-Key;
  pro Push zufälliges Salt (16 B) und IV (12 B).
- Der Master-Key verlässt nie den Browser. Niemals Klartext-Schülerdaten an Supabase
  senden, Verschlüsselung abschwächen (Iterationen, Algorithmus, IV-Wiederverwendung)
  oder umgehen. Formatänderungen nur mit neuer Version `v`, alte bleiben entschlüsselbar.

## KI (Gemini-API)

- Endpoint `generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`,
  API-Key im Header (nicht in der URL), Key nur lokal in `localStorage`.
- Standardmodell: `gemini-4-hydrogen` (`AI_DEFAULT_MODEL`); Auswahl in `AI_MODEL_OPTIONS`.
- Arbeitsblätter kommen als JSON (`AI_WORKSHEET_SCHEMA`); KI-HTML immer via `sanitizeAiHtml`.

## Grafiken (figures.js)

- Die KI liefert pro Aufgabe optional `figure: { kind, size, caption, specJson }`, nie SVG.
  Die App zeichnet daraus SVG (nur `createElementNS` + `textContent`, kein innerHTML mit KI-Daten).
- Typen in `FIGURE_KINDS`; Prompt-Beschreibung in `FIGURE_PROMPT_PARTS` (Schema-Enum
  `AI_FIGURE_SCHEMA` liest die Typen automatisch) – bei neuem Typ Renderer + Beschreibung pflegen.
- Große Daten nachladen: Renderer werfen `figNeedAsset(kind)`; vor dem Zeichnen eines KI-Blatts
  `ensureFigureAssets`, damit die Seitenschätzung stimmt.
- `freesketch` (KI-SVG) wird nie übernommen, sondern per Allowlist neu aufgebaut
  (`renderFreeSketchFigure`, keine href/style/url()/Skripte) und als „bitte prüfen“ markiert.
- Nach dem Generieren bessert `repairProblemFigures` fehlerhafte/überlappende Grafiken einmal
  per KI nach; „🔄 KI“ an jeder Grafik ruft `regenerateFigureWithAi`.
- Seitenschätzung simuliert Seitenumbrüche (`simulatePageBreaks`), weil Blöcke nicht trennbar sind.
- Daten liegen in `<figure class="ws-figure" data-figure="…">`; beim Laden gespeicherter Blätter
  wird mit `rerenderAllFigures` neu gezeichnet (gespeichertes SVG wird verworfen).
- Lückenbeschriftungen: `.fig-stu` (nur Schülerblatt), `.fig-sol` (nur Lösung).
- SVG-Breite 700 Einheiten = 186 mm; Größenstufen begrenzen die Höhe (`FIGURE_SIZES`).
- Standard S/W-tauglich, `.ws-color` am `#printArea` schaltet Farbe ein.
- Formeln nur über `compileMathExpr` (eigener Parser, kein eval).

## Druck: Arbeitsblätter auf A4

- Arbeitsblätter müssen sauber auf A4 drucken: `@page { size: A4; margin: 12mm }`,
  im Druck nur `#aiAssistantModal` sichtbar, `.no-print` ausgeblendet.
- Aufgabenblöcke nicht trennen (`break-inside: avoid`), Überschriften nicht allein am
  Seitenende, keine Leerseiten (`display:none` statt `visibility`).
- Satzbreite 186 mm (`.print-measure`) muss zu den Rändern passen; nach Änderungen
  am Editor oder CSS die Druckvorschau prüfen.
