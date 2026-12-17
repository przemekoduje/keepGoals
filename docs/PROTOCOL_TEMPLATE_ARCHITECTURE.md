# KeepGoals — Architektura powtarzalnych protokołów budowlanych i pracy z załącznikami

> Zapis ustaleń projektowych z dnia 17.12.2026 do dalszej pracy na kolejnym stanowisku.

---

## 1. Problem z obecnym generowaniem protokołów
Obecnie `POST /api/v1/notes/{note_id}/documents/generate` (`src/routers/sources.py`) zleca modelowi Gemini wygenerowanie całego protokołu jako wolny tekst Markdown (`temperature: 0.25`, fallback między różnymi modelami `gemini-3.5-flash-lite` / `gemini-2.5-flash` / `gemini-flash-latest` / `gemini-2.5-pro`).
Skutek:
- Dwa kolejne protokoły potrafią różnić się układem sekcji, nazwami kolumn w tabelach, stylem prawnym, formatowaniem strony tytułowej oraz długością opisów.

---

## 2. Docelowa architektura: „AI zwraca wyłącznie dane (JSON), kod składa szablon”

Aby każdy dokument był **w 100% powtarzalny stylistycznie i strukturalnie**, rozdzielamy ekstrakcję danych od renderowania układu:

### A. Wzór wewnętrzny aplikacji (5 przeglądów ustawowych art. 62 PB)
1. **Krok AI (`temperature: 0.0`, `response_mime_type: "application/json"` + ścisły `response_schema`):**
   - Model analizuje notatkę z terenu, transkrypcję audio, poprzedni protokół oraz zatwierdzone zdjęcia.
   - Zwraca wyłącznie ustrukturyzowany obiekt JSON o stałych polach (np. `dane_obiektu`, `ocena_elementow[]` z polami `element`, `stan`, `uwagi`, `zalecenia`, `realizacja_poprzednich_zalecen`, `usterki[]`, `orzeczenie_koncowe`, `data_nastepnej_kontroli`).
   - Brakujące dane zawsze mają wartość `"[do uzupełnienia]"` (zero halucynacji).
2. **Krok kodu (Python — deterministyczny renderer, 0% losowości):**
   - Stały szablon (Markdown/HTML do podglądu i druku + docelowo `.docx`) składa zawsze identyczny dokument:
     - Strona tytułowa: tytuł ustawowy, `Nr protokołu`, `Adres / nazwa obiektu`, `Miniatura zdjęcia tytułowego`, data, dane kontrolującego i uprawnień.
     - Stałe formułki z Prawa budowlanego.
     - Tabele o zawsze identycznych kolumnach i kolejności wierszy.
     - Galeria zatwierdzonych zdjęć (załączników) z podpisami.
     - Blok podpisów i pieczęci.

### B. Wzór załączony przez użytkownika (`.docx` lub `.pdf`)
1. **Poziom 1 — „Zamrożony szkielet wzoru” (Blueprint dla PDF i DOCX):**
   - W momencie wgrania własnego wzoru do **Wspólnych wzorów** (`source_templates`), system **jednorazowo** analizuje wzór i generuje jego stały szkielet (sekcje + placeholdery `{{...}}`), zapisując go przy rekordzie wzoru (z możliwością podglądu/edycji przez użytkownika).
   - Każde kolejne generowanie protokołu wypełnia **ten sam zamrożony szkielet** przez JSON przy `temperature: 0.0`, zamiast interpretować PDF od nowa.
2. **Poziom 2 — Natywny eksport `.docx` (`docxtpl` / `python-docx`):**
   - Dla firmowych szablonów Word (`.docx`) z własnym logo, czcionkami, nagłówkami i stopkami: backend podstawia pola z JSON bezpośrednio do pliku `.docx`, zachowując 100% oryginalnego formatowania z Worda.

---

## 3. Plan wdrożenia (etapy)
- **Etap 0 (zrealizowane 17.12.2026):**
  - Tryb testowy tworzenia własnej notatki z przeglądu bez AI (`POST /api/v1/live/manual-report` + `ManualInspectionModal.tsx`: transkrypcja, wideo, zdjęcia).
  - Pola `Nr protokołu` oraz `Zdjęcie na stronę tytułową (miniatura)` w lewej kolumnie (`NoteSourcesPanel.tsx`).
  - Automatyczna konwersja zdjęć Apple `.HEIC/.HEIF` → `.jpg` na backendzie (`pillow` + `pillow-heif`).
  - Odporność na `HTTP 503` w Gemini (retry + fallback na `gemini-2.5-flash` / `gemini-2.5-pro`).
  - Narzędzie ekstrakcji i przesuwania klatek z wideo (`VideoFramePickerPanel.tsx`) w prawej kolumnie notatki z zatwierdzaniem zdjęć jako załączników do protokołu.
- **Etap 1 (kolejny krok):**
  - Przerobienie **Rocznego przeglądu budowlanego** na ścisły `JSON Schema` (`temperature: 0.0`) + deterministyczny renderer szablonu.
- **Etap 2:**
  - „Zamrożony szkielet” dla wzoru użytkownika + opcjonalny eksport natywny `.docx` (`docxtpl`).
- **Etap 3:**
  - Rozszerzenie deterministycznego schematu JSON na pozostałe 4 przeglądy ustawowe (5-letni, gazowy, kominiarski, elektryczny).
- **Etap 4 (opcjonalny — tryb prac nad designem za 0 zł):**
  - Flaga `AI_MOCK_MODE=true` w `.env` z zapisanym „złotym przykładem” (Golden Fixture) do szybkich iteracji UI bez wywołań Gemini.
