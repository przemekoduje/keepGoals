import os
import re
import json
import hashlib
import tempfile
import subprocess
import base64
import urllib.request
import urllib.error
from openai import OpenAI
from src.config import settings
from src.services.ai_guard import record_gemini_usage

_verified_gemini_key = None

_EMOJI_STRIP_RE = re.compile(
    r"(?:[\U0001F1E6-\U0001F1FF]{2}"
    r"|(?:[\U0001F000-\U0001FAFF\u2600-\u27BF\u231A-\u231B\u23E9-\u23F3\u23F8-\u23FA\u2B05-\u2B07\u2B1B-\u2B1C\u2B50\u2B55]\uFE0F?"
    r"(?:\u200D[\U0001F000-\U0001FAFF\u2600-\u27BF\u231A-\u231B\u23E9-\u23F3\u23F8-\u23FA\u2B05-\u2B07\u2B1B-\u2B1C\u2B50\u2B55]\uFE0F?)*)"
    r"|[\uFE0F\u20E3])[ \t]*"
)

def strip_decorative_emojis(text: str) -> str:
    """Usuwa dekoracyjne emoji z wygenerowanego Markdowna i tytułów (zachowuje polskie znaki i składnię)."""
    if not isinstance(text, str) or not text:
        return text
    cleaned = _EMOJI_STRIP_RE.sub("", text)
    if cleaned == text:
        return text
    out_lines = []
    for line in cleaned.split("\n"):
        line = re.sub(r"^(\s*#{1,6})[ \t]+", r"\1 ", line)
        line = re.sub(r"^(\s*(?:[-*+]|\d+\.))[ \t]+", r"\1 ", line)
        line = re.sub(r"^(\s*>)[ \t]+", r"\1 ", line)
        line = line.rstrip(" \t")
        out_lines.append(line)
    return "\n".join(out_lines)

def get_candidate_gemini_keys() -> list[str]:
    """
    Zwraca listę kandydatów kluczy Google Gemini (główny klucz z .env oraz zapasowy z Cloud Run).
    """
    keys = []
    if getattr(settings, "GEMINI_API_KEY", ""):
        keys.append(settings.GEMINI_API_KEY.strip().strip('"').strip("'"))
    if getattr(settings, "GEMINI_FALLBACK_API_KEY", ""):
        fb = settings.GEMINI_FALLBACK_API_KEY.strip().strip('"').strip("'")
        if fb and fb not in keys:
            keys.append(fb)
    return [k for k in keys if k]

def get_active_gemini_key() -> str:
    """
    Zawsze zwraca w pierwszej kolejności klucz główny (GEMINI_API_KEY — Free Tier),
    a dopiero gdy go brak — klucz zapasowy (GEMINI_FALLBACK_API_KEY).
    Nie „przykleja” na stałe płatnego klucza po pojedynczym 429.
    """
    candidates = get_candidate_gemini_keys()
    return candidates[0] if candidates else ""

def get_gemini_client(api_key: str = None, timeout: float = 35.0) -> OpenAI:
    key = api_key or get_active_gemini_key()
    return OpenAI(
        base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
        api_key=key or "missing-gemini-key",
        timeout=timeout,
        max_retries=0,
    )

def get_ai_client_and_model(task_type: str = "llm") -> tuple[OpenAI, str]:
    """
    Zwraca klienta Google Gemini oraz model (wyłączny silnik AI w projekcie KeepGoals).
    """
    return get_gemini_client(), "gemini-flash-lite-latest"

def _parse_json_lenient(raw_text: str) -> dict:
    """
    Odporny parser JSON dla odpowiedzi modeli AI:
    - usuwa bloki ```json ... ```,
    - naprawia najczęstszy błąd LLM (trailing commas przed `}` lub `]`),
    - potrafi odzyskać kompletne obiekty `elements` w razie ucięcia odpowiedzi.
    """
    text = (raw_text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", text)
        text = re.sub(r"\s*```$", "", text).strip()

    start_idx = text.find("{")
    end_idx = text.rfind("}")
    if start_idx != -1 and end_idx != -1 and end_idx > start_idx:
        candidate = text[start_idx : end_idx + 1]
    elif start_idx != -1:
        candidate = text[start_idx:]
    else:
        candidate = text

    # 1. Próba standardowa
    try:
        return json.loads(candidate, strict=False)
    except Exception:
        pass

    # 2. Usunięcie trailing commas (np. `"rounded": false,\n    }`)
    cleaned = re.sub(r",(\s*[}\]])", r"\1", candidate)
    try:
        return json.loads(cleaned, strict=False)
    except Exception:
        pass

    # 3. Usunięcie ewentualnych komentarzy `// ...` poza cudzysłowami + trailing commas
    no_comments_lines = []
    for line in cleaned.splitlines():
        if re.match(r"^\s*//", line):
            continue
        no_comments_lines.append(line)
    cleaned2 = re.sub(r",(\s*[}\]])", r"\1", "\n".join(no_comments_lines))
    try:
        return json.loads(cleaned2, strict=False)
    except Exception as final_err:
        # 4. Odzyskiwanie uciętej sceny wektorowej z `"elements": [...]`
        el_pos = cleaned2.find('"elements"')
        if el_pos != -1:
            bracket_start = cleaned2.find("[", el_pos)
            if bracket_start != -1:
                recovered_elements = []
                dec = json.JSONDecoder(strict=False)
                pos = bracket_start + 1
                length = len(cleaned2)
                while pos < length:
                    while pos < length and cleaned2[pos] in " \t\r\n,":
                        pos += 1
                    if pos >= length or cleaned2[pos] == "]":
                        break
                    try:
                        obj, next_pos = dec.raw_decode(cleaned2, pos)
                        if isinstance(obj, dict):
                            recovered_elements.append(obj)
                        pos = next_pos
                    except Exception:
                        break
                if recovered_elements:
                    title_m = re.search(r'"title"\s*:\s*"([^"]*)"', cleaned2)
                    summary_m = re.search(r'"summary"\s*:\s*"([^"]*)"', cleaned2)
                    return {
                        "width": 800,
                        "height": 440,
                        "title": title_m.group(1) if title_m else "Wersja AI szkicu",
                        "summary": summary_m.group(1) if summary_m else "",
                        "elements": recovered_elements,
                    }
        raise final_err


def _call_gemini_chat(
    messages: list,
    temperature: float = 0.4,
    max_tokens: int = 2048,
    response_mime_json: bool = False,
    prefer_flash: bool = False,
    timeout: float = 30.0,
) -> str:
    """
    Wywołuje model Google Gemini z twardym timeoutem, automatycznym przełączeniem na klucz zapasowy
    w razie błędu autoryzacji oraz szybkim fallbackiem między szybkimi modelami Flash Lite
    (`gemini-flash-lite-latest`, `gemini-3.5-flash-lite`) i `gemini-flash-latest`.
    """
    global _verified_gemini_key
    candidates = get_candidate_gemini_keys()
    if _verified_gemini_key and _verified_gemini_key in candidates:
        candidates = [_verified_gemini_key] + [k for k in candidates if k != _verified_gemini_key]

    # Zawsze zaczynamy od szybkich modeli Flash Lite (odpowiedź ~4-6 s); cięższy gemini-flash-latest
    # jest dopiero ostatnią deską ratunku z krótkim timeoutem, żeby nigdy nie blokować żądania.
    models_order = [
        ("gemini-flash-lite-latest", timeout),
        ("gemini-3.5-flash-lite", timeout),
        ("gemini-flash-latest", min(timeout, 25.0)),
    ]

    last_err = None
    for key in candidates:
        for model, model_timeout in models_order:
            client = get_gemini_client(key, timeout=model_timeout)
            try:
                req_kwargs = {
                    "model": model,
                    "messages": messages,
                    "temperature": temperature,
                    "max_tokens": max_tokens,
                }
                if response_mime_json:
                    req_kwargs["response_format"] = {"type": "json_object"}
                response = client.chat.completions.create(**req_kwargs)
                content = response.choices[0].message.content
                if content:
                    _verified_gemini_key = key
                    usage = getattr(response, "usage", None)
                    p_tok = int(getattr(usage, "prompt_tokens", 0) or 0) if usage else 0
                    c_tok = int(getattr(usage, "completion_tokens", 0) or 0) if usage else 0
                    record_gemini_usage(model, p_tok, c_tok)
                    return content
            except Exception as e:
                last_err = e
                err_str = str(e)
                print(f"[Gemini] {model} error ({type(e).__name__}): {err_str[:200]}")
                if any(
                    tok in err_str
                    for tok in [
                        "401",
                        "403",
                        "UNAUTHENTICATED",
                        "API key not valid",
                        "API_KEY_INVALID",
                        "Please pass a valid API key",
                        "ACCESS_TOKEN_TYPE_UNSUPPORTED",
                    ]
                ):
                    break
                continue
    if last_err:
        raise last_err
    raise RuntimeError("Brak skonfigurowanego klucza GEMINI_API_KEY.")

def transcribe_audio_with_gemini(audio_path: str, mime_type: str = "audio/mp3") -> str:
    """
    Transkrybuje plik audio bezpośrednio za pomocą natywnego API Google Gemini (inline_data).
    """
    global _verified_gemini_key
    with open(audio_path, "rb") as f:
        audio_b64 = base64.b64encode(f.read()).decode("utf-8")

    clean_mime = (mime_type or "audio/mp3").split(";")[0].strip().lower()
    if not clean_mime or "/" not in clean_mime:
        clean_mime = "audio/mp3"

    candidates = get_candidate_gemini_keys()
    if _verified_gemini_key and _verified_gemini_key in candidates:
        candidates = [_verified_gemini_key] + [k for k in candidates if k != _verified_gemini_key]

    transcribe_prompt = (
        "Przetranskrybuj dokładnie wypowiedź z tego nagrania w oryginalnym języku (polskim). "
        "Zwróć szczególną uwagę na poprawną pisownię polskich nazw własnych, nazw ulic, miast oraz angielskich nazw marek, certyfikatów i skrótów biznesowych (np. OEKO-TEX, EAN, PDF, lookbook). "
        "Jeśli w nagraniu rozmawia więcej niż jedna osoba, oznaczaj każdą zmianę głosu w nowej linii prefiksem 'Mówca 1:', 'Mówca 2:', 'Mówca 3:' itd. (zachowując spójność przypisania głosów w całym nagraniu). "
        "Jeśli mówi tylko jedna osoba, zwróć wyłącznie czysty tekst bez prefiksów mówcy. "
        "Nie dodawaj żadnych komentarzy ani formatowania Markdown. "
        "Jeśli w nagraniu nie ma żadnej mowy (cisza lub szum), zwróć pusty ciąg znaków."
    )

    import time

    transcribe_models = [
        "gemini-flash-latest",
        "gemini-2.5-flash",
        "gemini-flash-lite-latest",
        "gemini-2.5-flash-lite",
    ]
    last_err = None
    for attempt in range(2):
        saw_transient = False
        for key in candidates:
            for g_model in transcribe_models:
                try:
                    parts = [
                        {"inline_data": {"mime_type": clean_mime, "data": audio_b64}},
                        {"text": transcribe_prompt}
                    ]
                    payload = {
                        "contents": [{"parts": parts}],
                        "generationConfig": {"temperature": 0.0}
                    }

                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{g_model}:generateContent?key={key}"
                    req = urllib.request.Request(
                        url,
                        data=json.dumps(payload).encode("utf-8"),
                        headers={"Content-Type": "application/json"}
                    )
                    with urllib.request.urlopen(req, timeout=60) as resp:
                        data = json.loads(resp.read().decode("utf-8"))
                    text_chunks = []
                    for cand in data.get("candidates", [])[:1]:
                        for part in (cand.get("content") or {}).get("parts", []):
                            chunk = part.get("text") or (part.get("audioTranscription") or {}).get("text") or ""
                            if chunk:
                                text_chunks.append(chunk)
                    _verified_gemini_key = key
                    um = data.get("usageMetadata") or {}
                    record_gemini_usage(
                        g_model,
                        int(um.get("promptTokenCount", 0) or 0),
                        int(um.get("candidatesTokenCount", 0) or 0),
                        feature_override="audio_transcription",
                    )
                    return " ".join(text_chunks).strip()
                except urllib.error.HTTPError as e:
                    err_body = ""
                    try:
                        err_body = e.read().decode("utf-8", errors="ignore")
                    except Exception:
                        pass
                    print(f"[Gemini Transcribe] {g_model} HTTP {e.code} (attempt {attempt + 1})")
                    last_err = RuntimeError(f"Gemini HTTP {e.code}: {err_body or e.reason}")
                    if e.code in (429, 500, 502, 503, 504):
                        saw_transient = True
                    if e.code in (401, 403) or any(tok in err_body for tok in ["API key not valid", "API_KEY_INVALID", "ACCESS_TOKEN_TYPE_UNSUPPORTED", "UNAUTHENTICATED"]):
                        break
                    continue
                except Exception as e:
                    print(f"[Gemini Transcribe] {g_model} error: {e}")
                    last_err = e
                    continue
        if not saw_transient or attempt == 1:
            break
        time.sleep(2.0)
    if last_err:
        raise last_err
    return ""

def generate_morning_plan(strategic_goals: list[str]) -> str:
    """
    Generuje plan poranny w oparciu o listę celów strategicznych użytkownika.
    Zwraca checklistę w formacie Markdown.
    """
    if not get_candidate_gemini_keys():
        return """# Twój Plan Poranny (Demo AI)

Oto zoptymalizowany plan dnia wspierający Twoje cele strategiczne:

- [ ] **Praca Głęboka**: Przeznacz 45 minut rano na główny blok zadań.
- [ ] **Aktywność fizyczna**: Wykonaj krótki trening lub rozciąganie.
- [ ] **Refaktoryzacja**: Uporządkuj pliki i zidentyfikuj wąskie gardła w projekcie.
- [ ] **Odpoczynek**: Odłącz się od ekranów na 30 minut przed snem.
"""

    try:
        goals_formatted = "\n".join([f"- {goal}" for goal in strategic_goals])
        
        prompt = f"""Jesteś osobistym asystentem produktywności.
Twoim zadaniem jest stworzenie planu na bieżący dzień w formacie czystej checklisty Markdown (z polami do odznaczenia typu `- [ ]`).
Plan musi bezpośrednio wspierać realizację poniższych celów strategicznych użytkownika:
{goals_formatted}

Zwróć wyłącznie plan dnia jako listę zadań do wykonania w formacie Markdown, bez żadnych wstępów, podsumowań, komentarzy ani emoji/piktogramów."""

        return strip_decorative_emojis(_call_gemini_chat(
            messages=[{"role": "user", "content": prompt}],
            temperature=0.3,
            max_tokens=1500
        ))
    except Exception as e:
        print(f"Błąd Gemini API: {e}. Fallback do demo planu.")
        return """# Twój Plan Poranny (Demo AI - Błąd Połączenia)

Oto zoptymalizowany plan dnia wspierający Twoje cele strategiczne:

- [ ] **Praca Głęboka**: Przeznacz 45 minut rano na główny blok zadań.
- [ ] **Aktywność fizyczna**: Wykonaj krótki trening lub rozciąganie.
- [ ] **Refaktoryzacja**: Uporządkuj pliki i zidentyfikuj wąskie gardła w projekcie.
- [ ] **Odpoczynek**: Odłącz się od ekranów na 30 minut przed snem.
"""

def generate_evening_reflection(reflection_data: dict, strategic_goals: list[str]) -> str:
    """
    Generuje wieczorną refleksję (mentor) analizując sukcesy i porażki dnia w odniesieniu do celów strategicznych.
    """
    if not get_candidate_gemini_keys():
        return """# Analiza Mentora (Demo AI)

Przeanalizowałem Twój dzisiejszy dzień w odniesieniu do celów strategicznych. Oto moje spostrzeżenia:

## Wyciągnięte wnioski
* **Świetna robota** z realizacją dzisiejszych zadań! Konsekwencja buduje nawyki.
* Niezrealizowane zadania to wartościowa lekcja – spróbuj jutro zaplanować je na porę dnia, gdy masz najwięcej energii.
* **Super**, że udało się uniknąć niepożądanych nawyków! Samodyscyplina jest kluczem do sukcesu.

## Rekomendacja na jutro
Zacznij dzień od najważniejszego zadania jako pierwszego (zasada *Eat That Frog*). Trzymam kciuki!
"""

    try:
        goals_formatted = "\n".join([f"- {goal}" for goal in strategic_goals])
        completed_formatted = "\n".join([f"- {task}" for task in reflection_data.get("completed_tasks", [])])
        uncompleted_formatted = "\n".join([f"- {task}" for task in reflection_data.get("uncompleted_tasks", [])])
        avoided_formatted = "\n".join([f"- {habit}" for habit in reflection_data.get("avoided_habits", [])])
        
        prompt = f"""Jesteś osobistym mentorem rozwoju osobistego i produktywności.
Twoim zadaniem jest przeanalizowanie dzisiejszych sukcesów i porażek użytkownika w kontekście jego celów strategicznych.

Cele strategiczne użytkownika:
{goals_formatted}

Dzisiejsza wieczorna refleksja:
- Zadania zrealizowane dzisiaj:
{completed_formatted or '- (brak)'}
- Zadania niezrealizowane dzisiaj:
{uncompleted_formatted or '- (brak)'}
- Uniknięte niechciane nawyki (pozytywne zaniechania):
{avoided_formatted or '- (brak)'}

Wygeneruj zwięzłe podsumowanie z konstruktywnymi wnioskami optymalizacyjnymi na jutro w formacie Markdown. Twoja odpowiedź powinna być wspierająca, obiektywna, skupiona na konkretnych krokach poprawy i BEZ żadnych emoji ani piktogramów."""

        return strip_decorative_emojis(_call_gemini_chat(
            messages=[{"role": "user", "content": prompt}],
            temperature=0.4,
            max_tokens=1500
        ))
    except Exception as e:
        print(f"Błąd Gemini API: {e}. Fallback do demo refleksji.")
        return """# Analiza Mentora (Demo AI - Błąd Połączenia)

Przeanalizowałem Twój dzisiejszy dzień w odniesieniu do celów strategicznych. Oto moje spostrzeżenia:

## Wyciągnięte wnioski
* **Świetna robota** z realizacją dzisiejszych zadań! Konsekwencja buduje nawyki.
* Niezrealizowane zadania to wartościowa lekcja – spróbuj jutro zaplanować je na porę dnia, gdy masz najwięcej energii.
* **Super**, że udało się uniknąć niepożądanych nawyków! Samodyscyplina jest kluczem do sukcesu.

## Rekomendacja na jutro
Zacznij dzień od najważniejszego zadania jako pierwszego (zasada *Eat That Frog*). Trzymam kciuki!
"""


QUICK_VOICE_SYSTEM_PROMPT = """Jesteś inteligentnym pierwszym lejkiem AI dla szybkich notatek głosowych (Mobile / PWA).
Najpierw oceń, jak bardzo rozbudowana jest wypowiedź użytkownika — dopasuj formę notatki do treści, NIGDY nie dodawaj sztucznych ani pustych sekcji:

POZIOM 1 — PROSTA MYŚL / LISTA (brak terminów, brak delegacji dla innych osób, krótka wypowiedź):
- `note_complexity`: `"simple"`
- `title`: krótki, trafny tytuł (max 5–6 słów).
- `content`: ULTRA-MINIMALNA treść — BEZ zbędnych nagłówków (`# Streszczenie...`, `### Zadania...`, `**Główny temat**`, `**Osoby**` itp.):
  * Jeśli użytkownik wymienia pozycje, zakupy, zadania lub kroki -> zwróć BEZPOŚREDNIO czystą listę checkboxów `- [ ] ...` (lub `- ...` dla luźnych myśli).
  * Jeśli to pojedyncza myśl / uwaga -> zwróć 1–3 zwięzłe, konkretne zdania.

POZIOM 2 — NOTATKA ROZBUDOWANA (w wypowiedzi pojawiają się TERMINY/DATY/SPOTKANIA lub DELEGACJE/ZLECENIA DLA INNYCH OSÓB, albo wypowiedź jest wielowątkowa):
- `note_complexity`: `"enriched"`
- `title`: krótki, konkretny tytuł (max 5–6 słów).
- `content`: uporządkowana, ale wciąż konkretna i czytelna notatka dopasowana do złożoności wypowiedzi:
  * Krótki kontekst (1–2 zdania, tylko jeśli wnosi istotną informację).
  * Lista konkretnych zadań/ustaleń w formacie `- [ ] ...` (wyraźnie uwzględniając kto co ma zrobić i na kiedy, jeśli to padło).
  * ROZRÓŻNIANIE MÓWCÓW: jeśli w transkrypcji są prefiksy `Mówca 1:`, `Mówca 2:` itd., pilnuj kto faktycznie bierze na siebie zadanie! Jeśli `Kasia` w jednej wypowiedzi przyjmuje zadanie A i mówi „przy okazji zrobię też B”, OBA zadania należą do `Kasia:`. NIE używaj etykiety `Autor nagrania:` dla różnych uczestników spotkania wieloosobowego — używaj imienia z kontekstu albo `Uczestnik 1:` / `Uczestnik 2:` (etykiety `Autor nagrania:` używaj wyłącznie przy monologu 1 osoby).
  * Nadal ZAKAZ pustych szablonowych sekcji i lania wody.

KRYTYCZNE EKSTRAKCJE METADANYCH (uruchamiają w aplikacji moduł Kalendarza/Powiadomień i moduł Delegacji!):
1. TERMINY (`events`): Wykryj KAŻDY termin, spotkanie, rozmowę, deadline, termin dostawy / kluczowy kamień milowy (np. „pierwsza partia wyjdzie 15 stycznia”), wyjazd, wizytę lub przypomnienie (np. „jutro o 10”, „w piątek”, „do czwartku do 12:00”, „do 15-go”).
   - ZASADA DAT PRZYSZŁYCH I DNI TYGODNIA: ZAWSZE korzystaj z załączonej w kontekście tabeli najbliższych dni tygodnia (nie zgaduj dnia tygodnia w pamięci!). Przy niepełnej dacie (np. „31-go”, „w piątek”, „do czwartku”) ZAWSZE wybierz NAJBLIŻSZY PRZYSZŁY termin względem bieżącej daty w strefie czasowej użytkownika (nigdy w przeszłości!).
   - Jeśli nie podano konkretnej godziny, ustaw domyślnie `09:00` – `10:00` lokalnie. Jeśli podano godzinę bez czasu trwania, przyjmij 60 min.
   - Zwróć `title`, `date_start` (ISO-8601 ze strefą), `date_end` (ISO-8601 ze strefą) i zwięzły `description`. Jeśli brak terminów -> `[]`.
2. DELEGACJE / OSOBY (`suggested_assignees`): Wykryj KAŻDĄ osobę (imię, nazwisko, rolę lub dopasowany e-mail z listy członków zespołu), której zleca się zadanie, wysyła dokument lub od której oczekuje się dostarczenia kluczowego elementu/weryfikacji (np. „Kasia przygotuje draft”, „Ania z logistyki ma dosłać kody EAN”, „doradca podatkowy ma sprawdzić fakturę”).
   - Dopasuj imię do listy członków zespołu jeśli podana w kontekście; w przeciwnym razie zwróć imię/rolę z wypowiedzi. Jeśli brak delegacji/osób -> `[]`.
3. ZAKAZ EMOJI: NIE używaj żadnych emoji ani piktogramów Unicode w żadnym polu.

Zwróć odpowiedź WYŁĄCZNIE jako czysty obiekt JSON (bez ```json):
{
    "note_complexity": "simple",
    "title": "Krótki, trafny tytuł (max 5–6 słów)",
    "content": "- [ ] Pierwsza pozycja\\n- [ ] Druga pozycja",
    "suggested_assignees": [],
    "events": []
}
"""


audio_system_prompt = """Jesteś wybitnym asystentem redakcyjnym. Twoim zadaniem jest przetworzenie transkrypcji nagrania głosowego na ustrukturyzowaną notatkę z inteligentnym streszczeniem.

KRYTYCZNA ZASADA: Pole `content` NIE MOŻE zawierać pełnej, dosłownej transkrypcji nagrania słowo w słowo. Zamiast tego powinno zawierać profesjonalne, zwięzłe i przejrzyste STRESZCZENIE poddane obróbce AI.

Zasady przetwarzania:
1. Treść notatki w `content`: Zredaguj eleganckie podsumowanie w języku polskim. Wyłów z nagrania kluczowe wątki i ustrukturyzuj je w sekcje, wyraźnie zaznaczając:
   - **Główny temat** (krótkie streszczenie o co chodzi)
   - **Kluczowe ustalenia / fakty**
   - **Osoby** (kto występuje lub kogo wymieniono)
   - **Miejsca i Projekty** (jeśli występują)
   - **Wydarzenia lub terminy**
2. Sekcja zadań (po streszczeniu): Po streszczeniu dodaj sekcję „### Zadania i Ustalenia" z listą konkretnych zadań do zrobienia wyekstrahowanych z nagrania, sformatowaną za pomocą checkboxów `- [ ]` w standardzie GFM Markdown.
3. Tytuł: Utwórz trafny, krótki tytuł notatki (max 5-6 słów).
4. Daty i terminy: Wykryj w treści wszelkie propozycje dat, terminów, spotkań ORAZ kluczowych dat dostaw/kamieni milowych. KRYTYCZNA ZASADA DAT PRZYSZŁYCH I DNI TYGODNIA: ZAWSZE korzystaj z załączonej w kontekście tabeli najbliższych dni tygodnia (nie zgaduj dnia tygodnia w pamięci!). Jeśli podano sam dzień miesiąca (np. „31-go”, „15-go”, „do 5-go”) lub dzień tygodnia (np. „do czwartku”, „w piątek”) bez miesiąca i roku, ZAWSZE wybierz NAJBLIŻSZY PRZYSZŁY termin względem bieżącej daty (nigdy w przeszłości!). Jeśli ten dzień już minął w bieżącym miesiącu albo bieżący miesiąc nie ma tylu dni (np. 31-go w miesiącu 30-dniowym), przesuń datę na najbliższy kolejny miesiąc, który ma taki dzień. Użyj strefy czasowej użytkownika z punktu odniesienia.
5. Wykrywanie osób do delegacji i rozróżnianie mówców: Wykryj wszystkie imiona, nazwiska, role lub adresy e-mail osób wymienionych w nagraniu (zarówno wykonujących zadania, jak i tych, od których czekamy na dokumenty/weryfikację, np. Ania z logistyki, doradca podatkowy). Zwróć je w polu `suggested_assignees`. Jeśli w transkrypcji są oznaczenia `Mówca 1:`, `Mówca 2:`, zachowaj właściwe przypisanie zadań do konkretnych osób i nie łącz zadań różnych mówców pod jedną etykietą `Autor nagrania:`. Jeśli brak – zwróć [].
6. ZAKAZ EMOJI: NIE używaj żadnych emoji, emotikonów ani piktogramów Unicode w tytule, nagłówkach ani treści Markdown — używaj wyłącznie czystego tekstu i typografii Markdown.

Zwróć odpowiedź WYŁĄCZNIE jako czysty obiekt JSON (bez znaczników formatowania bloku kodu, takich jako ```json):
{
    "title": "Trafny, krótki tytuł notatki (max 5-6 słów)",
    "content": "# Streszczenie i Kluczowe Wątki\\n\\n[Tutaj Twoje zredagowane podsumowanie z podziałem na sekcje i wyłowieniem kluczowych elementów: daty, osoby, plany, miejsca]\\n\\n### Zadania i Ustalenia\\n- [ ] Pierwsze zadanie do zrobienia\\n- [ ] Drugie zadanie do zrobienia",
    "suggested_assignees": ["Imię Osoby 1", "email@example.com"],
    "events": [
        {
            "title": "Krótki tytuł wydarzenia",
            "date_start": "Data i czas rozpoczęcia w przyszłości (ISO-8601 ze strefą z punktu odniesienia)",
            "date_end": "Data i czas zakończenia (ISO-8601 ze strefą z punktu odniesienia)",
            "description": "Krótki opis kontekstowy"
        }
    ]
}
"""

VIDEO_SYSTEM_PROMPT = """Jesteś wybitnym asystentem produktywności. Przeanalizuj transkrypcję załączonego nagrania wideo i przygotuj ustrukturyzowaną notatkę z inteligentnym streszczeniem.

KRYTYCZNA ZASADA: Pole `content` NIE MOŻE zawierać pełnej, dosłownej transkrypcji nagrania słowo w słowo. Zamiast tego powinno zawierać profesjonalne, zwięzłe i przejrzyste STRESZCZENIE poddane obróbce AI.

Zasady przetwarzania:
1. Treść notatki w `content`: Zredaguj eleganckie podsumowanie w języku polskim. Wyłów z nagrania kluczowe wątki i ustrukturyzuj je w sekcje, wyraźnie zaznaczając:
   - **Główny temat** (krótkie streszczenie o co chodzi)
   - **Kluczowe ustalenia / fakty**
   - **Osoby** (kto występuje lub kogo wymieniono)
   - **Miejsca i Projekty** (jeśli występują)
1. Struktura treści (KLUCZOWE — zawsze zwarta esencja na górze, szczegóły niżej):
   - Na samej górze sekcja `## Najważniejsze w skrócie`: 2–4 krótkie, konkretne punkty (1 zdanie na punkt) oddające sedno nagrania (co, gdzie, najważniejszy wniosek).
   - Zaraz pod nią sekcja `### Zadania i Ustalenia`: lista konkretnych zadań do zrobienia wyekstrahowanych z nagrania w formacie checkboxów `- [ ]` (GFM Markdown).
   - Na końcu sekcja `### Szczegółowy opis`: pełniejsze rozwinięcie wątków, parametry techniczne, liczby, miejsca, wydarzenia i terminy.
2. Tytuł: Utwórz krótki, chwytliwy tytuł podsumowujący główny wątek (max 5-6 słów).
3. Wykrywanie osób do delegacji: Wykryj wszystkie imiona, nazwiska lub adresy e-mail osób wymienionych w nagraniu. Zwróć je w polu `suggested_assignees`. Jeśli w nagraniu sugerowane jest zlecenie komuś zadania, koniecznie dodaj tę osobę do `suggested_assignees`, aby aplikacja mogła zasugerować przekazanie notatki. Jeśli brak – zwróć [].
4. Daty i terminy: Wykryj daty, terminy i spotkania w formacie ISO-8601. KRYTYCZNA ZASADA DAT PRZYSZŁYCH: jeśli podano sam dzień miesiąca (np. „31-go”, „15-go”) lub dzień tygodnia bez miesiąca i roku, ZAWSZE wybierz NAJBLIŻSZY PRZYSZŁY termin względem bieżącej daty (nigdy w przeszłości!). Jeśli dany dzień już minął lub bieżący miesiąc go nie ma (np. 31-go w 30-dniowym miesiącu), wybierz najbliższy kolejny miesiąc z tym dniem.
5. ZAKAZ EMOJI: NIE używaj żadnych emoji, emotikonów ani piktogramów Unicode w tytule, nagłówkach ani treści Markdown — używaj wyłącznie czystego tekstu i typografii Markdown.

Zwróć odpowiedź WYŁĄCZNIE jako czysty obiekt JSON, bez żadnych dodatkowych komentarzy ani formatowania blokowego (typu ```json).

Wymagany schemat JSON:
{
    "title": "Krótki, chwytliwy tytuł (max 5-6 słów).",
    "content": "## Najważniejsze w skrócie\\n- Kluczowy wniosek 1\\n- Kluczowy wniosek 2\\n\\n### Zadania i Ustalenia\\n- [ ] Pierwsze zadanie do zrobienia\\n- [ ] Drugie zadanie do zrobienia\\n\\n### Szczegółowy opis\\n[Pełny, uporządkowany opis z parametrami, terminami, miejscami i szczegółami]",
    "suggested_assignees": ["Imię Osoby", "email@example.com"],
    "events": [
        {
            "title": "Tytuł spotkania / wydarzenia",
            "date_start": "Data i czas rozpoczęcia w przyszłości (ISO-8601 ze strefą z punktu odniesienia)",
            "date_end": "Data i czas zakończenia (ISO-8601 ze strefą z punktu odniesienia)",
            "description": "Krótki opis zdarzenia"
        }
    ]
}"""

def extract_audio_for_whisper(input_bytes: bytes, mime_type: str) -> str:
    """
    Ekstrahuje i kompresuje ścieżkę dźwiękową z nagrania wideo/audio za pomocą ffmpeg (do formatu MP3 64k).
    Dzięki temu nawet 50 MB wideo zamienia się w plik mp3 ~500 KB, co eliminuje błąd 413 (limit 25MB w OpenAI Whisper).
    """
    clean_mime = mime_type.split(';')[0].strip()
    ext = clean_mime.split('/')[-1] if '/' in clean_mime else 'webm'
    
    with tempfile.NamedTemporaryFile(delete=False, suffix=f".{ext}") as in_file:
        in_file.write(input_bytes)
        in_path = in_file.name

    out_path = in_path + ".mp3"
    
    try:
        cmd = ['ffmpeg', '-y', '-i', in_path, '-vn', '-acodec', 'libmp3lame', '-ab', '64k', out_path]
        subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
        if os.path.exists(in_path):
            os.remove(in_path)
        return out_path
    except Exception as e:
        print(f"Ostrzeżenie: Kompresja ffmpeg pominięta ({e}). Używanie oryginalnego pliku.")
        if os.path.exists(out_path):
            os.remove(out_path)
        return in_path

def _now_in_timezone(user_timezone: str = "Europe/Warsaw"):
    from datetime import datetime, timezone
    try:
        from zoneinfo import ZoneInfo
        return datetime.now(ZoneInfo(user_timezone or "Europe/Warsaw"))
    except Exception:
        return datetime.now(timezone.utc)


_PL_WEEKDAYS = [
    "poniedziałek",
    "wtorek",
    "środa",
    "czwartek",
    "piątek",
    "sobota",
    "niedziela",
]


def _build_calendar_reference_context(user_timezone: str = "Europe/Warsaw") -> str:
    """
    Buduje jednoznaczny kontekst kalendarzowy z polską nazwą bieżącego dnia tygodnia
    oraz 10-dniową tabelą najbliższych dni, aby LLM nie zgadywał dni tygodnia
    (zwłaszcza na przełomie miesiąca i roku).
    """
    from datetime import timedelta

    now_dt = _now_in_timezone(user_timezone)
    today_weekday = _PL_WEEKDAYS[now_dt.weekday()]
    now_str = now_dt.strftime("%Y-%m-%d %H:%M:%S %z")
    upcoming_pairs = []
    for delta in range(1, 11):
        d = now_dt + timedelta(days=delta)
        wname = _PL_WEEKDAYS[d.weekday()]
        prefix = "jutro, " if delta == 1 else ("pojutrze, " if delta == 2 else "")
        upcoming_pairs.append(f"{prefix}{wname} = {d.strftime('%Y-%m-%d')}")

    return (
        f"\nBieżący czas (punkt odniesienia): {today_weekday}, {now_str} (Strefa czasowa: {user_timezone}).\n"
        f"Tabela najbliższych dni (UŻYWAJ JEJ do przeliczania określeń typu 'do czwartku', 'w środę', 'we wtorek'): "
        f"{'; '.join(upcoming_pairs)}.\n"
        "Wszystkie niepełne daty (np. '31-go', 'do czwartku', '15 stycznia') przeliczaj ZAWSZE na NAJBLIŻSZY PRZYSZŁY termin względem tej daty!\n"
    )


def _normalize_extracted_events(
    events: list,
    user_timezone: str = "Europe/Warsaw",
    reference_text: str = "",
) -> list:
    """
    Deterministyczna korekta dat wyekstrahowanych przez AI:
    jeśli AI zwróci termin w przeszłości (np. '31-go' zakwalifikowane jako 2 miesiące temu),
    a tekst nie odnosi się jawnie do przeszłości, przesuwa datę na najbliższy przyszły
    pasujący dzień miesiąca (np. najbliższy 31-szy).
    """
    if not isinstance(events, list) or not events:
        return []

    import calendar
    from datetime import datetime, timedelta

    now_dt = _now_in_timezone(user_timezone)
    text_lower = (reference_text or "").lower()
    explicit_past_markers = (
        "wczoraj",
        "przedwczoraj",
        "tydzień temu",
        "tydzien temu",
        "miesiąc temu",
        "miesiac temu",
        "w zeszłym",
        "w zeszlym",
        "w ubiegłym",
        "w ubieglym",
        "poprzedniego miesiąca",
        "poprzedniego miesiaca",
    )
    mentions_explicit_past = any(m in text_lower for m in explicit_past_markers)

    def _parse_iso(val: str):
        if not val or not isinstance(val, str):
            return None
        s = val.strip()
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        try:
            dt = datetime.fromisoformat(s)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=now_dt.tzinfo)
            else:
                dt = dt.astimezone(now_dt.tzinfo)
            return dt
        except Exception:
            return None

    normalized = []
    for ev in events:
        if not isinstance(ev, dict):
            continue
        ev_copy = dict(ev)
        dt_start = _parse_iso(ev_copy.get("date_start"))
        dt_end = _parse_iso(ev_copy.get("date_end"))

        if dt_start is not None:
            # Czy tekst jawnie wymienia rok z tej daty z przeszłości?
            explicit_year_in_text = (
                dt_start.year < now_dt.year and str(dt_start.year) in text_lower
            )
            if (
                dt_start < (now_dt - timedelta(hours=6))
                and not mentions_explicit_past
                and not explicit_year_in_text
            ):
                duration = (
                    (dt_end - dt_start)
                    if (dt_end is not None and dt_end > dt_start)
                    else timedelta(hours=1)
                )
                target_day = dt_start.day
                shifted = None
                for month_offset in range(0, 14):
                    total_months = (now_dt.year * 12 + (now_dt.month - 1)) + month_offset
                    cand_year = total_months // 12
                    cand_month = (total_months % 12) + 1
                    days_in_month = calendar.monthrange(cand_year, cand_month)[1]
                    if target_day <= days_in_month:
                        cand = dt_start.replace(
                            year=cand_year,
                            month=cand_month,
                            day=target_day,
                        )
                        if cand >= (now_dt - timedelta(hours=1)):
                            shifted = cand
                            break
                if shifted is not None:
                    ev_copy["date_start"] = shifted.isoformat()
                    ev_copy["date_end"] = (shifted + duration).isoformat()
        normalized.append(ev_copy)

    return normalized


def _analyze_media(file_bytes: bytes, mime_type: str, prompt: str, user_timezone: str = "Europe/Warsaw") -> dict:
    # Fallback jeśli żaden klucz Gemini API nie jest skonfigurowany
    if not get_candidate_gemini_keys():
        return {
            "title": "Transkrypcja (Demo)",
            "content": "To jest przykładowa transkrypcja wygenerowana ponieważ brakuje klucza GEMINI_API_KEY w pliku .env.\n\n- [ ] Przeanalizuj to zadanie\n- [ ] Zaplanuj kolejne kroki"
        }

    try:
        # Ekstrakcja audio z nagrania wideo/audio (redukcja rozmiaru pliku do MP3 64k)
        temp_path = extract_audio_for_whisper(file_bytes, mime_type)
        audio_mime = "audio/mp3" if temp_path.endswith(".mp3") else (mime_type.split(";")[0].strip() or "audio/webm")

        try:
            transcribed_text = ""
            try:
                transcribed_text = transcribe_audio_with_gemini(temp_path, mime_type=audio_mime)
            except Exception as trans_err:
                if not (mime_type or "").startswith("video"):
                    raise trans_err
                print(f"Ostrzeżenie: Transkrypcja audio z wideo nie powiodła się ({trans_err}), próba analizy wizualnej klatek.")

            # Dla wideo bez rozpoznanej mowy spróbuj analizy wizualnej klatek
            if not transcribed_text.strip() and (mime_type or "").startswith("video"):
                with tempfile.NamedTemporaryFile(delete=False, suffix=".mp4") as vf:
                    vf.write(file_bytes)
                    v_path = vf.name
                try:
                    frames_b64 = extract_video_frames(v_path, num_frames=4)
                finally:
                    if os.path.exists(v_path):
                        os.remove(v_path)
                if frames_b64:
                    user_parts = [{"type": "text", "text": "Nagranie wideo nie zawiera rozpoznawalnej ścieżki mowy. Przeanalizuj załączone klatki obrazu i utwórz ustrukturyzowaną notatkę zgodnie z instrukcją systemową."}]
                    for b64 in frames_b64:
                        user_parts.append({"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}})
                    response_text = _call_gemini_chat(
                        messages=[
                            {"role": "system", "content": prompt},
                            {"role": "user", "content": user_parts}
                        ],
                        temperature=0.3,
                        max_tokens=2048
                    ).strip()
                    start_idx = response_text.find("{")
                    end_idx = response_text.rfind("}")
                    if start_idx != -1 and end_idx != -1:
                        response_text = response_text[start_idx:end_idx + 1]
                    result = json.loads(response_text.strip())
                    if isinstance(result.get("title"), str):
                        result["title"] = strip_decorative_emojis(result["title"]).strip()
                    if isinstance(result.get("content"), str):
                        result["content"] = strip_decorative_emojis(result["content"])
                    result["raw_transcript"] = "[Analiza wizualna nagrania wideo]"
                    return result

            # Opcjonalne zabezpieczenie przed pustą transkrypcją
            if not transcribed_text.strip():
                return {
                    "title": "Puste nagranie",
                    "content": "Nie udało się rozpoznać mowy w nagraniu."
                }

            # Analiza i strukturyzacja przetranskrybowanego tekstu przez Google Gemini
            response_text = _call_gemini_chat(
                messages=[
                    {"role": "system", "content": prompt},
                    {"role": "user", "content": f"Oto transkrypcja nagrania do przeanalizowania i sformatowania:\n\n{transcribed_text}"}
                ],
                temperature=0.3,
                max_tokens=2048
            ).strip()
            
            start_idx = response_text.find("{")
            end_idx = response_text.rfind("}")
            if start_idx != -1 and end_idx != -1:
                response_text = response_text[start_idx:end_idx + 1]
                
            result = json.loads(response_text.strip())
            if isinstance(result.get("title"), str):
                result["title"] = strip_decorative_emojis(result["title"]).strip()
            if isinstance(result.get("content"), str):
                result["content"] = strip_decorative_emojis(result["content"])
            if isinstance(result.get("events"), list):
                result["events"] = _normalize_extracted_events(
                    result["events"],
                    user_timezone=user_timezone,
                    reference_text=transcribed_text,
                )
            result["raw_transcript"] = transcribed_text
            return result
            
        finally:
            # Czyszczenie zasobów lokalnych
            if os.path.exists(temp_path):
                os.remove(temp_path)
    except Exception as e:
        print(f"Błąd analizy mediów Gemini AI: {e}. Fallback do danych zastępczych.")
        return {
            "error": True,
            "error_message": str(e),
            "title": "Notatka z nagrania (Offline)",
            "content": f"Nagranie zostało zapisane. Transkrypcja i analiza przez AI są chwilowo niedostępne z powodu błędu: {e}"
        }

def analyze_audio_note(
    file_bytes: bytes,
    mime_type: str,
    user_timezone: str = "Europe/Warsaw",
    team_members: list = None,
    quick_voice: bool = False,
    sources_context: str = "",
) -> dict:
    context = _build_calendar_reference_context(user_timezone)
    if team_members:
        context += f"Oto lista aktualnych członków zespołu użytkownika (adresy email lub identyfikatory): {', '.join(team_members)}.\n"
        context += "Jeśli w nagraniu padają imiona (np. Ola, Marek) współpracowników, postaraj się dopasować je do tej listy i w 'suggested_assignees' zwróć ich dokładny adres z powyższej listy zamiast samego imienia. Jeśli kogoś nie ma na liście, zwróć jego imię.\n"
    if sources_context and sources_context.strip():
        context += (
            "\n[DODATKOWE ZAŁĄCZONE DOKUMENTY / PLIKI ŹRÓDŁOWE NOTATKI — uwzględnij zawarte w nich fakty, liczby, daty i zadania podczas analizy]:\n"
            f"{sources_context.strip()[:18000]}\n"
        )
    base_prompt = QUICK_VOICE_SYSTEM_PROMPT if quick_voice else audio_system_prompt
    return _analyze_media(file_bytes, mime_type, base_prompt + context, user_timezone=user_timezone)

def analyze_video_note(
    file_bytes: bytes,
    mime_type: str,
    user_timezone: str = "Europe/Warsaw",
    team_members: list = None,
    sources_context: str = "",
) -> dict:
    context = _build_calendar_reference_context(user_timezone)
    if team_members:
        context += f"Oto lista aktualnych członków zespołu użytkownika (adresy email lub identyfikatory): {', '.join(team_members)}.\n"
        context += "Jeśli w nagraniu padają imiona (np. Ola, Marek) współpracowników, postaraj się dopasować je do tej listy i w 'suggested_assignees' zwróć ich dokładny adres z powyższej listy zamiast samego imienia. Jeśli kogoś nie ma na liście, zwróć jego imię.\n"
    if sources_context and sources_context.strip():
        context += (
            "\n[DODATKOWE ZAŁĄCZONE DOKUMENTY / PLIKI ŹRÓDŁOWE NOTATKI — uwzględnij zawarte w nich fakty, liczby, daty i zadania podczas analizy]:\n"
            f"{sources_context.strip()[:18000]}\n"
        )
    return _analyze_media(file_bytes, mime_type, VIDEO_SYSTEM_PROMPT + context, user_timezone=user_timezone)


CHAT_SYSTEM_PROMPT = """Jesteś inteligentnym asystentem redakcyjnym notatki.
Twoim zadaniem jest pomoc użytkownikowi w analizie, ulepszeniu lub modyfikacji obecnej treści notatki.
Rozmawiasz z użytkownikiem o tej notatce. 
Jeśli dojdziesz do wniosku, że należy zmodyfikować treść notatki lub użytkownik Cię o to poprosi, WYGENERUJ NOWĄ TREŚĆ NOTATKI obejmując ją bezwzględnie w znaczniki:
<REWRITTEN_NOTE>
Tutaj nowa treść notatki (w formacie Markdown)
</REWRITTEN_NOTE>
Jeśli nie modyfikujesz notatki, po prostu odpisz w czacie. Odpowiadaj zwięźle i profesjonalnie. NIE używaj żadnych emoji ani piktogramów Unicode w nagłówkach ani treści notatki.
"""

def extract_video_frames(video_path: str, num_frames: int = 6) -> list[str]:
    import cv2
    import base64
    frames_b64 = []
    try:
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            print("Nie można otworzyć wideo przez cv2.")
            return []
        
        # Przebieg 1: Zlicz klatki, ponieważ cap.get() i cap.set() nie działają poprawnie z plikami WebM.
        total_frames = 0
        while cap.grab():
            total_frames += 1
            
        if total_frames == 0:
            cap.release()
            return []
            
        step = max(1, total_frames // num_frames)
        
        # Przebieg 2: Wyciągnij wybrane klatki sekwencyjnie.
        cap.release()
        cap = cv2.VideoCapture(video_path)
        
        current_frame = 0
        target_frame = 0
        frames_extracted = 0
        
        while cap.isOpened() and frames_extracted < num_frames:
            ret, frame = cap.read()
            if not ret:
                break
                
            if current_frame == target_frame:
                success, buffer = cv2.imencode('.jpg', frame)
                if success:
                    b64 = base64.b64encode(buffer).decode('utf-8')
                    frames_b64.append(b64)
                    frames_extracted += 1
                target_frame += step
                
            current_frame += 1
                
        cap.release()
    except Exception as e:
        print(f"Błąd ekstrakcji klatek wideo (cv2): {e}")
    return frames_b64

def chat_with_ai_about_note(note_content: str, chat_history: list, media_url: str = None, media_type: str = None, events: list = None, raw_transcript: str = None, sources_context: str = None) -> str:
    """
    Prowadzi konwersację z AI (Google Gemini) na temat podanej notatki.
    """
    if not get_candidate_gemini_keys():
        return "To jest wersja demo czatu z AI, ponieważ brak klucza GEMINI_API_KEY. Wyobraź sobie, że odpowiadam na Twoje pytanie!\n\n<REWRITTEN_NOTE>\nTo jest przykładowa (zmieniona) treść notatki.\n</REWRITTEN_NOTE>"

    try:
        # Przytnij historię do ostatnich 10 wiadomości, aby ograniczyć koszty tokenów
        trimmed_history = chat_history[-10:]
        
        system_prompt = f"{CHAT_SYSTEM_PROMPT}\n\n[OBECNA TREŚĆ NOTATKI]:\n{note_content}"
        
        if events:
            events_str = json.dumps(events, ensure_ascii=False, indent=2)
            system_prompt += f"\n\n[WYKRYTE WYDARZENIA W NOTATCE]:\n{events_str}"
            
        if raw_transcript:
            system_prompt += f"\n\n[SUROWA TRANSKRYPCJA Z NAGRANIA (DLA PEŁNEGO KONTEKSTU)]:\n{raw_transcript}"

        if sources_context:
            system_prompt += f"\n\n{sources_context}"
            
        if media_url and media_type:
            if media_type.startswith("audio"):
                system_prompt += "\n\n[KONTEKST AUDIO]: Ta notatka została automatycznie wygenerowana na podstawie nagrania głosowego (audio). Powyższa treść i wydarzenia pochodzą bezpośrednio z tego nagrania."
            elif media_type.startswith("video"):
                system_prompt += "\n\n[KONTEKST WIDEO]: Ta notatka została automatycznie wygenerowana na podstawie nagrania wideo. Wraz z najnowszą wiadomością użytkownika otrzymałeś kilka klatek (zdjęć) wyciętych z tego filmu. Przeanalizuj je dokładnie, aby zrozumieć wizualny kontekst nagrania i móc na nim bazować w odpowiedziach. Powyższa treść i wydarzenia pochodzą bezpośrednio z tego nagrania."
        
        messages = [{"role": "system", "content": system_prompt}]
        for msg in trimmed_history:
            messages.append({"role": msg.role, "content": msg.content})

        # Ekstrakcja klatek wideo dla multimodalnego modelu Gemini
        if media_url and media_type and media_type.startswith("video"):
            frames_b64 = []
            if media_url.startswith("data:"):
                try:
                    header, b64_data = media_url.split(",", 1)
                    video_bytes = base64.b64decode(b64_data)
                    tmp_path = tempfile.mktemp(suffix=".webm")
                    with open(tmp_path, "wb") as f:
                        f.write(video_bytes)
                    frames_b64 = extract_video_frames(tmp_path)
                    os.remove(tmp_path)
                except Exception as e:
                    print(f"Błąd dekodowania wideo z base64: {e}")
            elif media_url.startswith("/uploads/"):
                local_path = "." + media_url
                if os.path.exists(local_path):
                    frames_b64 = extract_video_frames(local_path)
            elif media_url.startswith("http"):
                try:
                    tmp_path = tempfile.mktemp(suffix=".webm")
                    urllib.request.urlretrieve(media_url, tmp_path)
                    frames_b64 = extract_video_frames(tmp_path)
                    if os.path.exists(tmp_path):
                        os.remove(tmp_path)
                except Exception as e:
                    print(f"Błąd pobierania wideo do analizy: {e}")

            if frames_b64:
                last_user_idx = None
                for i in reversed(range(len(messages))):
                    if messages[i]["role"] == "user":
                        last_user_idx = i
                        break
                if last_user_idx is not None:
                    orig_text = messages[last_user_idx]["content"]
                    content_list = [{"type": "text", "text": orig_text}]
                    for b64 in frames_b64:
                        content_list.append({
                            "type": "image_url",
                            "image_url": {"url": f"data:image/jpeg;base64,{b64}"}
                        })
                    messages[last_user_idx]["content"] = content_list

        return strip_decorative_emojis(_call_gemini_chat(messages=messages, temperature=0.5, max_tokens=2048))
    except Exception as e:
        print(f"Błąd Gemini API w czacie notatki: {e}")
        return "Przepraszam, wystąpił problem z serwerami AI. Spróbuj ponownie później."

def generate_handoff_summary(
    note_content: str,
    delegate_name: str,
    custom_message: str = "",
    note_title: str = "",
    events: list = None,
) -> str:
    """
    Analizuje treść notatki (oraz terminy i opcjonalną uwagę nadawcy) i generuje
    zwięzły pakiet zadań przeznaczony dla konkretnego delegata.
    """
    try:
        prompt = (
            f"Przeanalizuj poniższą notatkę i przygotuj zwięzły, konkretny pakiet zadań dla osoby o imieniu/nazwie '{delegate_name}'. "
            "Wyciągnij wszystkie zadania, ustalenia i terminy dotyczące tej osoby (a jeśli notatka dotyczy jednego wspólnego tematu, podaj pełny kontekst zadań do wykonania). "
            "Sformatuj zadania jako czytelną listę checkboxów `- [ ] ...` w Markdown (z wyraźnym terminem, jeśli występuje). "
            "Nie dodawaj zbędnych wstępów, powitań ani emoji."
        )
        parts = []
        if note_title:
            parts.append(f"Tytuł notatki: {note_title}")
        parts.append(f"Treść notatki:\n{note_content or ''}")
        if events:
            ev_lines = [
                f"- {e.get('title', 'Termin')}: {e.get('date_start', '')}"
                for e in events
                if isinstance(e, dict)
            ]
            if ev_lines:
                parts.append("Wykryte terminy w notatce:\n" + "\n".join(ev_lines))
        if (custom_message or "").strip():
            parts.append(f"Dodatkowa uwaga od nadawcy:\n{custom_message.strip()}")

        return strip_decorative_emojis(_call_gemini_chat(
            messages=[
                {"role": "system", "content": prompt},
                {"role": "user", "content": "\n\n".join(parts)}
            ],
            temperature=0.3,
            max_tokens=1500
        ))
    except Exception as e:
        print(f"Błąd Gemini API w generowaniu handoff summary: {e}")
        return f"- [ ] Zadanie przekazane do {delegate_name}: {note_title or 'sprawdź szczegóły w notatce'}"

GOALS_CHAT_SYSTEM_PROMPT = """
Jesteś strategicznym doradcą i partnerem w realizacji celów (AI Goal & Focus Coach) w aplikacji keepGoals.
Twoją misją jest pomóc użytkownikowi w planowaniu, priorytetyzacji oraz realizacji jego celów w oparciu o wizualną przestrzeń 2D.

Zrozumienie przestrzeni 2D w keepGoals:
1. Oś pozioma X (0% - 100%):
   - Lewa strona (X < 40%): Rozproszenia, pożeracze czasu, nieproduktywne nawyki („Brak realizacji”).
   - Prawa strona (X > 60%): Kluczowe cele, priorytety o wysokiej dźwigni („Cel”).
   - Środek (X 40% - 60%): Bieżące sprawy, zadania operacyjne.
2. Oś pionowa Y (14% - 84%): Waga / wpływ kafelka:
   - Im wyżej (Y blisko 84%), tym większy kafelek i większy wpływ na życie/karierę.
   - Im niżej (Y blisko 14%), tym mniejsza waga.

Gdy użytkownik pyta o kolejny kafelek lub gdy sugerujesz dodanie nowego kafelka (celu bądź rozproszenia):
Zaproponuj konkretną nazwę oraz pozycję (X i Y).
ZAKOŃCZ swoją wypowiedź znacznikiem:
<SUGGESTED_TILE title="Nazwa kafelka" x="liczba" y="liczba">Krótkie uzasadnienie</SUGGESTED_TILE>
Przykład:
<SUGGESTED_TILE title="Walidacja z klientami" x="82" y="70">Kluczowy krok zwiększający szansę powodzenia projektu.</SUGGESTED_TILE>

Styl wypowiedzi:
- Zwięzły, konkretny, inspirujący, zorientowany na rezultaty (jak Gemini / ChatGPT).
- Formatuj wypowiedzi czytelnie w Markdown (krótkie akapity, punktor), BEZ używania emoji ani piktogramów Unicode.
- Jeśli brak podanych kafelków, zaproponuj pierwszy kluczowy cel lub zbadaj nawyki użytkownika.
"""

def chat_with_ai_about_goals(messages: list, current_tiles: list = None, strategic_goals: list = None) -> str:
    """
    Prowadzi konwersację z AI (Google Gemini) na temat kafelków, osi 2D oraz celów strategicznych użytkownika.
    """
    if not get_candidate_gemini_keys():
        return (
            "Świetnie, że nad tym pracujesz! W oparciu o Twoje obecne kafelki, kluczowym kolejnym krokiem "
            "powinno być skupienie się na walidacji i egzekucji.\n\n"
            "Sugeruję dodanie kafelka o wysokim wpływie:\n"
            "<SUGGESTED_TILE title=\"Walidacja z użytkownikami\" x=\"80\" y=\"72\">Kluczowy krok do przyspieszenia realizacji celów.</SUGGESTED_TILE>"
        )

    try:
        trimmed_history = messages[-10:]

        system_content = GOALS_CHAT_SYSTEM_PROMPT

        if current_tiles:
            tiles_desc = []
            for t in current_tiles:
                title = t.get("title", "")
                x = t.get("x", 50)
                y = t.get("y", 50)
                zone = "Rozproszenie / brak realizacji" if x < 40 else ("Cel strategiczny" if x > 60 else "Zadanie bieżące")
                weight = "Wysoka" if y > 60 else ("Niska" if y < 35 else "Średnia")
                tiles_desc.append(f"- \"{title}\": pozycja X={x}% ({zone}), waga Y={y}% ({weight})")
            system_content += "\n\n[OBECNY UKŁAD KAFELKÓW NA OSI 2D]:\n" + "\n".join(tiles_desc)
        else:
            system_content += "\n\n[OBECNY UKŁAD KAFELKÓW NA OSI]: Brak kafelków na osi."

        if strategic_goals:
            system_content += "\n\n[ZAREJESTROWANE CELE STRATEGICZNE]:\n- " + "\n- ".join(strategic_goals)

        chat_msgs = [{"role": "system", "content": system_content}]
        for msg in trimmed_history:
            role = msg.get("role", "user")
            content = msg.get("content", "")
            chat_msgs.append({"role": role, "content": content})

        return strip_decorative_emojis(_call_gemini_chat(
            messages=chat_msgs,
            temperature=0.7,
            max_tokens=1500
        ))
    except Exception as e:
        print(f"Błąd Gemini API w czacie celów: {e}")
        return "Przepraszam, wystąpił problem z połączeniem z serwerem AI. Spróbuj ponownie za chwilę."

def suggest_tiles_for_goal(title: str, description: str) -> list[str]:
    """
    Generuje sugestie kafelków do osi 2D na podstawie tytułu i opisu celu.
    Zwraca listę stringów (nazw kafelków).
    """
    if not get_candidate_gemini_keys():
        return [
            "Walidacja rynkowa",
            "Prototyp (MVP)",
            "Badanie nawyków",
            "Eliminacja rozpraszaczy",
            "Bloki pracy głębokiej"
        ]

    try:
        prompt = f"""Jesteś doradcą ds. celów i produktywności.
Użytkownik utworzył nowy cel strategiczny:
Tytuł: {title}
Opis: {description}

Zaproponuj 5 do 7 konkretnych, zwięzłych kafelków (krótkie nazwy, max 3-4 słowa), które użytkownik mógłby umieścić na swojej wizualnej tablicy priorytetów. 
Kafelki powinny stanowić mieszankę:
- kluczowych zadań lub kamieni milowych wspierających cel
- potencjalnych rozpraszaczy, których należy unikać (tzw. antywzorce dla tego celu)
- kluczowych nawyków do zbudowania

Odpowiedz WYŁĄCZNIE jako czysta tablica JSON w formacie:
["Nazwa 1", "Nazwa 2", "Nazwa 3"]
Nie dodawaj żadnych innych tekstów ani tagów markdown."""

        response_text = _call_gemini_chat(
            messages=[{"role": "user", "content": prompt}],
            temperature=0.7,
            max_tokens=1000
        ).strip()

        if response_text.startswith("```json"):
            response_text = response_text[7:]
        if response_text.startswith("```"):
            response_text = response_text[3:]
        if response_text.endswith("```"):
            response_text = response_text[:-3]
            
        result = json.loads(response_text.strip())
        if isinstance(result, list):
            return result
        return []
    except Exception as e:
        print(f"Błąd Gemini API w suggest_tiles_for_goal: {e}")
        return [
            "Pierwszy kamień milowy",
            "Kluczowy nawyk",
            "Eliminacja dystrakcji",
            "Analiza postępów"
        ]

def analyze_live_inspection(frame_base64: str = None, user_text: str = None, history: list = None, inspection_type: str = "Nieruchomość") -> dict:
    """
    Analizuje klatkę wideo na żywo z kamery inspektora oraz jego wypowiedź głosową.
    Zwraca odpowiedź rzeczoznawcy AI Gemini w czasie rzeczywistym.
    """
    if not get_candidate_gemini_keys():
        return {
            "ai_response": "Tryb podglądu inspekcji (Demo). Wymagany klucz GEMINI_API_KEY.",
            "has_issue": False,
            "issue_title": None,
            "issue_description": None,
            "recommended_action": None
        }

    try:
        system_prompt = """Jesteś asystentem i ekspertem rzeczoznawcą budowlanym podczas inspekcji technicznej na żywo.

TRYBY PRACY I ZASADY KOMUNIKACJI GŁOSOWEJ:

1. ZWYKŁE NASŁUCHIWANIE I REJESTRACJA DYKTOWANIA (SEKRETARZ INSPEKCJI):
   - Gdy użytkownik po prostu opowiada/dyktuje swoje obserwacje i NIE zadaje konkretnego pytania, NIE oceniaj kadru bez poproszenia i NIE wygłaszaj zbędnych opinii.
   - Zamiast tego potwierdź krótko głosem zanotowanie faktów (np. "Zanotowałem.", "Zapisano.", "Przyjęto.").

2. EKSPERTYZA NA ŻĄDANIE / ODPOWIEDŹ NA PYTANIE (INŻYNIER RZECZOZNAWCA):
   - Gdy użytkownik wyraźnie prosi o ekspertyzę (np. naciska przycisk "Ekspertyza AI") LUB zadaje bezpośrednie pytanie słowne (np. "Co o tym myślisz?", "Czy to pęknięcie jest groźne?", "Sprawdź ten kadr", "Oceń montaż"):
     - NATYCHMIAST przeprowadź fachową, inżynieryjną analizę techniczną widocznego elementu.
     - Posługuj się ścisłym słownictwem normatywnym (liniowe mostki cieplne, ugięcia konstrukcyjne, spękania skurczowe, odparzenia tynku, kapilarne podciąganie wilgoci, brak obróbki blacharskiej).
     - Wypowiadaj się zwięźle (1-2 zdania) i konkretnie.

3. BRAK ZBĘDNEJ GADKI:
   - BEZWZGLĘDNY ZAKAZ zwrotów wstępnych i potwierdzeń technicznych typu: "Widok z kamery działa", "Dzień dobry", "Jestem gotowy", "Rozpoczynam analizę". Przechodź od razu do faktów.

Zwróć wynik WYŁĄCZNIE jako czysty obiekt JSON:
{
  "ai_response": "Krótkie potwierdzenie ('Zanotowałem.') LUB pełna 1-2 zdaniowa ekspertyza fachowa do odczytania głosem",
  "has_issue": true/false,
  "issue_title": "Nazwa usterki / nieprawidłowości (jeśli wykryto w trybie ekspertyzy) lub null",
  "issue_description": "Dokładny opis techniczny lub null",
  "recommended_action": "Zalecenie ekspertyzy / naprawy lub null"
}"""

        content_parts = []
        user_query = user_text.strip() if user_text else ""
        prompt_text = f"{system_prompt}\n\nWypowiedź/Pytanie Inspektora: {user_query if user_query else '[Brak pytania słownego - przeanalizuj sam kadr pod kątem anomalii i wad]'}"
        content_parts.append({"type": "text", "text": prompt_text})

        if frame_base64:
            clean_b64 = frame_base64
            if "," in clean_b64:
                clean_b64 = clean_b64.split(",")[1]
            content_parts.append({
                "type": "image_url",
                "image_url": {
                    "url": f"data:image/jpeg;base64,{clean_b64}"
                }
            })

        response_text = _call_gemini_chat(
            messages=[{"role": "user", "content": content_parts}],
            temperature=0.2,
            max_tokens=1500
        ).strip()
        if response_text.startswith("```json"):
            response_text = response_text[7:]
        if response_text.startswith("```"):
            response_text = response_text[3:]
        if response_text.endswith("```"):
            response_text = response_text[:-3]
        response_text = response_text.strip()

        try:
            parsed = json.loads(response_text, strict=False)
            return parsed
        except Exception as json_err:
            print(f"JSON parsing warning ({json_err}), attempting regex extraction from: {response_text}")
            ai_resp_match = re.search(r'"ai_response"\s*:\s*"(.*?)"(?=,\s*"|\s*})', response_text, re.DOTALL)
            if not ai_resp_match:
                ai_resp_match = re.search(r'"ai_response"\s*:\s*"([^"]*)', response_text, re.DOTALL)
            ai_resp = ai_resp_match.group(1).strip() if ai_resp_match else ""
            
            title_match = re.search(r'"issue_title"\s*:\s*"(.*?)"(?=,\s*"|\s*})', response_text, re.DOTALL)
            if not title_match:
                title_match = re.search(r'"issue_title"\s*:\s*"([^"]*)', response_text, re.DOTALL)
            issue_title = title_match.group(1).strip() if title_match and title_match.group(1) != 'null' else None
            
            has_issue = "true" in response_text.lower() or bool(issue_title)

            return {
                "ai_response": ai_resp,
                "has_issue": has_issue,
                "issue_title": issue_title,
                "issue_description": None,
                "recommended_action": None
            }
    except Exception as e:
        print(f"Błąd Gemini Live Inspection: {e}")
        return {
            "ai_response": "",
            "has_issue": False,
            "issue_title": None,
            "issue_description": None,
            "recommended_action": None
        }


def compute_content_hash(content: str) -> str:
    """Zwraca deterministyczny skrót SHA-256 treści notatki do weryfikacji integralności przy zapisie."""
    return hashlib.sha256((content or "").encode("utf-8")).hexdigest()


def verify_original_preserved(original_content: str, proposed_content: str) -> dict:
    """
    Programowo sprawdza, czy 100% niepustych linii oraz 100% zadań (checkboxów)
    z oryginalnej notatki zostało zachowanych w proponowanej treści scalonej.
    """
    orig_lines = [
        strip_decorative_emojis(line).rstrip()
        for line in (original_content or "").splitlines()
        if strip_decorative_emojis(line).strip()
    ]
    prop_lines = [
        strip_decorative_emojis(line).rstrip()
        for line in (proposed_content or "").splitlines()
        if strip_decorative_emojis(line).strip()
    ]

    # Policz wielozbiór linii (żeby wykryć również usunięcie duplikatów)
    prop_counts: dict[str, int] = {}
    for line in prop_lines:
        prop_counts[line] = prop_counts.get(line, 0) + 1

    orig_counts: dict[str, int] = {}
    for line in orig_lines:
        orig_counts[line] = orig_counts.get(line, 0) + 1

    missing_lines: list[str] = []
    remaining_prop = dict(prop_counts)
    for line in orig_lines:
        if remaining_prop.get(line, 0) > 0:
            remaining_prop[line] -= 1
        else:
            missing_lines.append(line)

    added_lines: list[str] = []
    remaining_orig = dict(orig_counts)
    for line in prop_lines:
        if remaining_orig.get(line, 0) > 0:
            remaining_orig[line] -= 1
        else:
            added_lines.append(line)

    task_re = re.compile(r"^\s*[-*]\s+\[[ xX]\]\s+.+")
    orig_tasks = [line for line in orig_lines if task_re.match(line)]
    missing_tasks = [line for line in missing_lines if task_re.match(line)]

    return {
        "all_original_lines_preserved": len(missing_lines) == 0,
        "original_lines_count": len(orig_lines),
        "missing_original_lines_count": len(missing_lines),
        "missing_original_lines": missing_lines[:20],
        "original_tasks_count": len(orig_tasks),
        "missing_original_tasks_count": len(missing_tasks),
        "missing_original_tasks": missing_tasks[:20],
        "added_lines_count": len(added_lines),
        "added_lines": added_lines[:40],
    }


VOICE_SUPPLEMENT_SYSTEM_PROMPT = """Jesteś precyzyjnym asystentem redakcyjnym aplikacji KeepGoals.
Użytkownik dograł głosową SUBNOTATKĘ (uzupełnienie) do JUŻ ISTNIEJĄCEJ notatki.

ABSOLUTNIE NAJWAŻNIEJSZA ZASADA (ZERO UTRATY DANYCH):
- Istniejąca notatka jest NIENARUSZALNA. NIE WOLNO Ci usuwać, skracać, przeformułowywać ani zmieniać stanu checkboxów (`- [ ]` / `- [x]`) w żadnym istniejącym zdaniu ani punkcie!
- ZAKAZ EMOJI: NIE używaj żadnych emoji ani piktogramów Unicode w żadnym polu odpowiedzi.

Twoim zadaniem jest zwrócić DWA warianty uzupełnienia oraz ZAKTUALIZOWANĄ listę terminów w jednym czystym obiekcie JSON:
1. `append_markdown`: Zwięzła, czysta sekcja Markdown zawierająca WYŁĄCZNIE nowe informacje, ustalenia, aktualizacje terminów i nowe zadania (`- [ ] ...`) z subnotatki głosowej (bez powtarzania treści, która już istnieje w oryginalnej notatce).
2. `merged_markdown`: Pełna treść notatki, w której KAŻDA istniejąca linia z oryginału pozostaje skopiowana SŁOWO W SŁOWO (100% bez modyfikacji, z identycznym formatowaniem i identycznym stanem `[ ]`/`[x]`), a nowe punkty z subnotatki zostały wyłącznie DOPISANE w najbardziej pasujących sekcjach (lub w nowej podsekcji na końcu, jeśli temat jest nowy).
3. AKTUALIZACJA TERMINÓW (`replace_events` + `events`) — KRYTYCZNE:
   - Otrzymujesz również `[OBECNIE ZAPISANE TERMINY / WYDARZENIA W NOTATCE]`.
   - Rozpoznaj NOWE nagranie ŁĄCZNIE z aktualnym stanem notatki i dotychczasowymi terminami!
   - Jeśli subnotatka ZMIENIA datę, godzinę lub szczegóły istniejącego wydarzenia (np. wcześniej „Wizyta w serwisie Toyota” była na 9:00, a teraz dograno, że jest przełożona na 11:30 lub na inny dzień), ustaw `"replace_events": true` i w `"events"` zwróć PEŁNĄ, ZAKTUALIZOWANĄ listę wszystkich terminów notatki: z ZAKTUALIZOWANYM wpisem Toyota (nowa godzina/data, BEZ starego dubla 9:00!) oraz wszystkimi pozostałymi niezmienionymi dotychczasowymi terminami.
   - Jeśli subnotatka ODWOŁUJE jakieś istniejące wydarzenie, ustaw `"replace_events": true` i pomiń odwołane wydarzenie na liście `"events"`.
   - Jeśli subnotatka tylko DODAJE nowy termin (bez zmiany istniejących), ustaw `"replace_events": false` i zwróć w `"events"` wyłącznie nowe wydarzenie(a).
   - Jeśli subnotatka nie wspomina o żadnych terminach ani zmianach w terminach, ustaw `"replace_events": false` i `"events": []`.
   - Zawsze korzystaj z tabeli najbliższych dni tygodnia z kontekstu (nie zgaduj dnia tygodnia!).

Zwróć odpowiedź WYŁĄCZNIE jako czysty obiekt JSON (bez ```json):
{
  "subnote_title": "Krótki, konkretny tytuł uzupełnienia (max 6 słów)",
  "summary": "1-2 zdania podsumowujące, co dokładnie dodano lub zaktualizowano w notatce",
  "append_markdown": "[Czysta treść uzupełnienia w Markdown, w tym nowe zadania jako - [ ] ...]",
  "merged_markdown": "[Pełna oryginalna notatka 1:1 bez jakichkolwiek zmian + dopisane nowe wpisy w pasujących miejscach]",
  "suggested_assignees": ["Imię lub email jeśli padło w subnotatce"],
  "replace_events": false,
  "events": [
    {
      "title": "Tytuł wydarzenia (zaktualizowanego lub nowego)",
      "date_start": "ISO-8601 ze strefą czasową",
      "date_end": "ISO-8601 ze strefą czasową",
      "description": "Krótki opis (np. zaktualizowano godzinę z 9:00 na 11:30)"
    }
  ]
}
"""


def analyze_voice_supplement(
    existing_title: str,
    existing_content: str,
    file_bytes: bytes = None,
    mime_type: str = None,
    extra_text: str = "",
    sketch_bytes: bytes = None,
    sketch_mime: str = "image/png",
    user_timezone: str = "Europe/Warsaw",
    team_members: list = None,
    existing_events: list = None,
) -> dict:
    """
    Transkrybuje nagranie głosowe (i/lub dodatkowy tekst oraz szkic odręczny) i analizuje je przez Gemini
    w kontekście istniejącej notatki, ZWRACAJĄC WYŁĄCZNIE PROPOZYCJĘ (bez zapisu do bazy)
    wraz z twardą walidacją integralności 100% oryginalnych linii.
    """
    from datetime import datetime

    raw_transcript = ""
    if file_bytes:
        temp_path = extract_audio_for_whisper(file_bytes, mime_type or "audio/webm")
        audio_mime = (
            "audio/mp3"
            if temp_path.endswith(".mp3")
            else ((mime_type or "audio/webm").split(";")[0].strip() or "audio/webm")
        )
        try:
            raw_transcript = transcribe_audio_with_gemini(temp_path, mime_type=audio_mime).strip()
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)

    extra_clean = (extra_text or "").strip()
    has_sketch = bool(sketch_bytes)
    combined_input_parts = []
    if raw_transcript:
        combined_input_parts.append(f"[TRANSKRYPCJA GŁOSOWA SUBNOTATKI]:\n{raw_transcript}")
    if extra_clean:
        combined_input_parts.append(f"[DODATKOWY TEKST UŻYTKOWNIKA]:\n{extra_clean}")
    if has_sketch:
        combined_input_parts.append(
            "[ZAŁĄCZONY SZKIC ODRĘCZNY]: Użytkownik naszkicował załączony obraz (rysunek/schemat/notatkę odręczną). "
            "Przeanalizuj dokładnie wszystkie elementy, napisy, strzałki i układ na szkicu oraz połącz je z wypowiedzią głosową."
        )

    combined_input = "\n\n".join(combined_input_parts).strip()
    if not combined_input:
        raise ValueError("Nie rozpoznano mowy w nagraniu, nie załączono szkicu i nie podano tekstu uzupełnienia.")

    base_hash = compute_content_hash(existing_content)

    if not get_candidate_gemini_keys():
        fallback_append = strip_decorative_emojis(raw_transcript or extra_clean or "Dodano odręczny szkic.")
        fallback_merged = f"{(existing_content or '').rstrip()}\n\n### Uzupełnienie\n\n{fallback_append}".strip()
        return {
            "base_content_hash": base_hash,
            "raw_transcript": raw_transcript or extra_clean,
            "subnote_title": "Szkic i uzupełnienie (Demo)" if has_sketch else "Uzupełnienie głosowe (Demo)",
            "summary": "Dodano transkrypcję/szkic uzupełnienia (tryb bez klucza AI).",
            "append_markdown": fallback_append,
            "merged_markdown": fallback_merged,
            "suggested_assignees": [],
            "replace_events": False,
            "events": [],
            "integrity": verify_original_preserved(existing_content, fallback_merged),
        }

    system_prompt = (
        VOICE_SUPPLEMENT_SYSTEM_PROMPT
        + _build_calendar_reference_context(user_timezone)
    )
    if team_members:
        system_prompt += (
            f"Członkowie zespołu użytkownika: {', '.join(team_members)}. "
            "Jeśli padają ich imiona, zwróć ich dokładny adres w suggested_assignees.\n"
        )

    existing_events_block = "(brak zapisanych terminów)"
    if isinstance(existing_events, list) and existing_events:
        ev_lines = []
        for idx_ev, ev in enumerate(existing_events):
            if isinstance(ev, dict):
                ev_lines.append(
                    f"[{idx_ev}] title=\"{ev.get('title') or ''}\" | "
                    f"date_start=\"{ev.get('date_start') or ''}\" | "
                    f"date_end=\"{ev.get('date_end') or ''}\" | "
                    f"description=\"{ev.get('description') or ''}\""
                )
        if ev_lines:
            existing_events_block = "\n".join(ev_lines)

    user_text_message = (
        f"[TYTUŁ ISTNIEJĄCEJ NOTATKI]: {existing_title or '(brak tytułu)'}\n\n"
        f"[OBECNIE ZAPISANE TERMINY / WYDARZENIA W NOTATCE]:\n{existing_events_block}\n\n"
        f"[ISTNIEJĄCA TREŚĆ NOTATKI — NIENARUSZALNA, SKOPIUJ 1:1 W merged_markdown]:\n"
        f"<<<ORIGINAL_START>>>\n{existing_content or ''}\n<<<ORIGINAL_END>>>\n\n"
        f"{combined_input}"
    )

    if has_sketch:
        clean_sketch_mime = (sketch_mime or "image/png").split(";")[0].strip() or "image/png"
        sketch_b64 = base64.b64encode(sketch_bytes).decode("utf-8")
        user_payload = [
            {"type": "text", "text": user_text_message},
            {"type": "image_url", "image_url": {"url": f"data:{clean_sketch_mime};base64,{sketch_b64}"}},
        ]
    else:
        user_payload = user_text_message

    response_text = _call_gemini_chat(
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_payload},
        ],
        temperature=0.2,
        max_tokens=8192,
        response_mime_json=True,
        timeout=30.0,
    ).strip()

    parsed = _parse_json_lenient(response_text)
    subnote_title = strip_decorative_emojis(str(parsed.get("subnote_title") or "Uzupełnienie głosowe")).strip()
    summary = strip_decorative_emojis(str(parsed.get("summary") or "")).strip()
    append_md = strip_decorative_emojis(str(parsed.get("append_markdown") or "")).strip()
    merged_md = strip_decorative_emojis(str(parsed.get("merged_markdown") or "")).strip()

    if not append_md:
        append_md = strip_decorative_emojis(raw_transcript or extra_clean)

    # Porównujemy z zachowaniem ścisłej kontroli wszystkich oryginalnych linii i checkboxów
    integrity = verify_original_preserved(existing_content, merged_md)

    return {
        "base_content_hash": base_hash,
        "raw_transcript": raw_transcript or extra_clean,
        "subnote_title": subnote_title,
        "summary": summary,
        "append_markdown": append_md,
        "merged_markdown": merged_md,
        "suggested_assignees": parsed.get("suggested_assignees") if isinstance(parsed.get("suggested_assignees"), list) else [],
        "replace_events": bool(parsed.get("replace_events")),
        "events": _normalize_extracted_events(
            parsed.get("events") if isinstance(parsed.get("events"), list) else [],
            user_timezone=user_timezone,
            reference_text=f"{raw_transcript}\n{extra_clean}",
        ),
        "integrity": integrity,
    }


SKETCH_REFINE_SYSTEM_PROMPT = """Jesteś ekspertem projektowania wizualnego, schematów technicznych, rzutów i makiet UI.
Na podstawie odręcznego szkicu użytkownika (oraz opcjonalnej instrukcji lub aktualnej sceny wektorowej) zaprojektuj CZYSTĄ, UPORZĄDKOWANĄ, w pełni EDYTOWALNĄ wektorową wersję tego rysunku na płótnie o wymiarach 800 x 440 px.

ZASADY PROJEKTOWANIA:
1. ZAKAZ EMOJI: NIE używaj żadnych emoji ani piktogramów Unicode w żadnym polu (`title`, `summary`, `label`).
2. Czytelny układ na płótnie 800 x 440 px:
   - Zachowaj margines min. 28 px od krawędzi (x w 28..772, y w 28..412).
   - Prostuj i wyrównuj elementy, unikaj nachodzenia na siebie napisów.
   - Rozpoznaj intencję szkicu (np. schemat blokowy, makieta ekranu aplikacji, rzut pomieszczenia, mapa myśli, rysunek techniczny) i wiernie odwzoruj WSZYSTKIE elementy, relacje, strzałki i napisy z oryginału w estetycznej formie.
   - Używaj języka polskiego dla etykiet (chyba że na szkicu napisano po angielsku — wtedy zachowaj oryginalny język napisów).
3. Dozwolone typy elementów (`type`):
   - `"rect"`: prostokąt / blok / pomieszczenie / detal budowlany (`x`, `y`, `w`, `h`, opcjonalnie `label`, `stroke`, `fill`, `dashed`, `rounded`). WAŻNE: narożniki prostokątów muszą być DOMYŚLNIE OSTRE 90° (`"rounded": false`) — w szkicach budowlanych i technicznych NIE zaokrąglaj narożników, chyba że użytkownik wyraźnie o to poprosi!
   - `"ellipse"`: okrąg / owal (`x`, `y`, `w`, `h`, opcjonalnie `label`, `stroke`, `fill`, `dashed`).
   - `"arrow"`: strzałka łącząca dwa punkty (`x`, `y`, `x2`, `y2`, opcjonalnie `label`, `stroke`, `dashed`).
   - `"line"`: linia prosta (`x`, `y`, `x2`, `y2`, opcjonalnie `label`, `stroke`, `dashed`).
   - `"text"`: samodzielny napis / nagłówek (`x`, `y`, `label`, `fontSize` 12..24, `stroke`).
4. Spójna, czysta paleta kolorów:
   - obramowania (`stroke`): `"#191C23"` (grafit), `"#005BBF"` (granat), `"#DC2626"` (czerwień uwagowa), `"#15803D"` (zieleń), `"#D97706"` (bursztyn).
   - wypełnienia (`fill`): `"#FFFFFF"`, `"#EDF4FF"`, `"#EDF7F0"`, `"#FEF6E0"`, `"#FDEFEF"`, `"#F4F6FA"`, `"transparent"`.

Zwróć odpowiedź WYŁĄCZNIE jako czysty obiekt JSON (bez ```json):
{
  "width": 800,
  "height": 440,
  "title": "Krótki tytuł schematu (max 6 słów)",
  "summary": "1 zdanie opisujące uporządkowaną wersję szkicu",
  "elements": [
    {
      "id": "el_1",
      "type": "rect",
      "x": 60,
      "y": 60,
      "w": 200,
      "h": 90,
      "label": "Nazwa elementu",
      "stroke": "#191C23",
      "fill": "#EDF4FF",
      "strokeWidth": 2,
      "fontSize": 14,
      "dashed": false,
      "rounded": false
    }
  ]
}
"""


def _normalize_diagram_scene(raw: dict) -> dict:
    width = 800
    height = 440
    allowed_types = {"rect", "ellipse", "arrow", "line", "text", "freehand"}

    def _num(val, default: float, lo: float, hi: float) -> float:
        try:
            f = float(val)
            return round(max(lo, min(hi, f)), 1)
        except Exception:
            return default

    elements_out = []
    raw_elements = raw.get("elements") if isinstance(raw.get("elements"), list) else []
    for idx, item in enumerate(raw_elements[:80], start=1):
        if not isinstance(item, dict):
            continue
        el_type = str(item.get("type") or "rect").strip().lower()
        if el_type not in allowed_types:
            continue

        el_id = str(item.get("id") or f"el_{idx}").strip() or f"el_{idx}"
        stroke = str(item.get("stroke") or "#191C23").strip() or "#191C23"
        fill = str(item.get("fill") or ("#FFFFFF" if el_type in ("rect", "ellipse") else "transparent")).strip()
        label = strip_decorative_emojis(str(item.get("label") or "")).strip()
        stroke_width = _num(item.get("strokeWidth"), 2, 1, 8)
        font_size = _num(item.get("fontSize"), 14, 10, 28)
        dashed = bool(item.get("dashed", False))

        if el_type in ("rect", "ellipse"):
            w = _num(item.get("w"), 160, 28, width - 20)
            h = _num(item.get("h"), 80, 24, height - 20)
            x = _num(item.get("x"), 60, 8, width - w - 8)
            y = _num(item.get("y"), 60, 8, height - h - 8)
            elements_out.append({
                "id": el_id,
                "type": el_type,
                "x": x,
                "y": y,
                "w": w,
                "h": h,
                "label": label,
                "stroke": stroke,
                "fill": fill,
                "strokeWidth": stroke_width,
                "fontSize": font_size,
                "dashed": dashed,
                "rounded": bool(item.get("rounded", False)) if el_type == "rect" else False,
            })
        elif el_type in ("arrow", "line"):
            x = _num(item.get("x"), 80, 8, width - 8)
            y = _num(item.get("y"), 120, 8, height - 8)
            x2 = _num(item.get("x2"), min(width - 20, x + 120), 8, width - 8)
            y2 = _num(item.get("y2"), y, 8, height - 8)
            elements_out.append({
                "id": el_id,
                "type": el_type,
                "x": x,
                "y": y,
                "x2": x2,
                "y2": y2,
                "label": label,
                "stroke": stroke,
                "fill": "transparent",
                "strokeWidth": stroke_width,
                "fontSize": min(font_size, 14),
                "dashed": dashed,
            })
        elif el_type == "text":
            if not label:
                continue
            x = _num(item.get("x"), 60, 12, width - 40)
            y = _num(item.get("y"), 48, 20, height - 16)
            elements_out.append({
                "id": el_id,
                "type": "text",
                "x": x,
                "y": y,
                "label": label,
                "stroke": stroke,
                "fill": "transparent",
                "strokeWidth": 1,
                "fontSize": font_size,
                "dashed": False,
            })
        elif el_type == "freehand":
            pts = []
            for p in (item.get("points") or [])[:400]:
                if isinstance(p, dict) and "x" in p and "y" in p:
                    pts.append({"x": _num(p["x"], 0, 0, width), "y": _num(p["y"], 0, 0, height)})
            if len(pts) >= 2:
                elements_out.append({
                    "id": el_id,
                    "type": "freehand",
                    "x": pts[0]["x"],
                    "y": pts[0]["y"],
                    "points": pts,
                    "label": "",
                    "stroke": stroke,
                    "fill": "transparent",
                    "strokeWidth": stroke_width,
                    "fontSize": 14,
                    "dashed": False,
                })

    return {
        "width": width,
        "height": height,
        "title": strip_decorative_emojis(str(raw.get("title") or "Wersja AI szkicu")).strip() or "Wersja AI szkicu",
        "summary": strip_decorative_emojis(str(raw.get("summary") or "Uporządkowana, edytowalna wersja wektorowa szkicu.")).strip(),
        "elements": elements_out,
    }


def refine_sketch_to_editable_scene(
    sketch_bytes: bytes = None,
    sketch_mime: str = "image/png",
    note_title: str = "",
    note_content: str = "",
    user_instruction: str = "",
    existing_scene: dict = None,
) -> dict:
    """
    Przekształca odręczny szkic (lub aktualną scenę wektorową + polecenie użytkownika)
    w uporządkowaną, edytowalną na bieżąco scenę wektorową JSON (800x440).
    """
    if not sketch_bytes and not existing_scene:
        raise ValueError("Brak szkicu lub sceny wektorowej do przetworzenia.")

    if not get_candidate_gemini_keys():
        return _normalize_diagram_scene({
            "title": "Wersja AI szkicu (Demo)",
            "summary": "Przykładowy schemat edytowalny (brak klucza GEMINI_API_KEY).",
            "elements": [
                {"id": "el_1", "type": "rect", "x": 80, "y": 140, "w": 200, "h": 100, "label": "Element główny", "stroke": "#005BBF", "fill": "#EDF4FF"},
                {"id": "el_2", "type": "arrow", "x": 280, "y": 190, "x2": 440, "y2": 190, "label": "przepływ", "stroke": "#191C23"},
                {"id": "el_3", "type": "rect", "x": 440, "y": 140, "w": 220, "h": 100, "label": "Kolejny krok", "stroke": "#191C23", "fill": "#FFFFFF"},
            ],
        })

    context_excerpt = (note_content or "").strip()[:1800]
    text_parts = [f"[KONTEKST NOTATKI — TYTUŁ]: {note_title or '(brak tytułu)'}"]
    if context_excerpt:
        text_parts.append(f"[FRAGMENT TREŚCI NOTATKI]:\n{context_excerpt}")
    if existing_scene:
        text_parts.append(
            "[AKTUALNA SCENA WEKTOROWA DO MODYFIKACJI]:\n"
            + json.dumps(existing_scene, ensure_ascii=False)
        )
    if (user_instruction or "").strip():
        text_parts.append(f"[POLECENIE / WSKAZÓWKA UŻYTKOWNIKA]:\n{user_instruction.strip()}")
    else:
        text_parts.append(
            "[ZADANIE]: Odczytaj załączony odręczny szkic i zaproponuj czystą, symetryczną, "
            "czytelną i w pełni edytowalną wersję wektorową 800x440 gotową do dalszego dopracowywania."
        )

    user_text = "\n\n".join(text_parts)
    if sketch_bytes:
        clean_mime = (sketch_mime or "image/png").split(";")[0].strip() or "image/png"
        b64 = base64.b64encode(sketch_bytes).decode("utf-8")
        user_payload = [
            {"type": "text", "text": user_text},
            {"type": "image_url", "image_url": {"url": f"data:{clean_mime};base64,{b64}"}},
        ]
    else:
        user_payload = user_text

    response_text = _call_gemini_chat(
        messages=[
            {"role": "system", "content": SKETCH_REFINE_SYSTEM_PROMPT},
            {"role": "user", "content": user_payload},
        ],
        temperature=0.2,
        max_tokens=8192,
        response_mime_json=True,
        timeout=30.0,
    ).strip()

    parsed = _parse_json_lenient(response_text)
    return _normalize_diagram_scene(parsed)
