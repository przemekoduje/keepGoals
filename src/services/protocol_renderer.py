from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional


ELEMENT_ROWS: List[tuple[str, str, str]] = [
    ("Fundamenty i ściany piwnic", "stan_fundamenty", "opis_fundamenty"),
    ("Izolacje przeciwwilgociowe i termiczne", "stan_izolacje", "opis_izolacje"),
    ("Ściany konstrukcyjne i działowe", "stan_sciany", "opis_sciany"),
    ("Stropy i nadproża", "stan_stropy", "opis_stropy"),
    ("Klatki schodowe i biegi", "stan_klatki", "opis_klatki"),
    ("Konstrukcja dachu / więźba", "stan_konstrukcja_dachu", "opis_konstrukcja_dachu"),
    ("Pokrycie dachowe i odwodnienie", "stan_pokrycie_dachu", "opis_pokrycie_dachu"),
    ("Elewacja i ocieplenie", "stan_elewacja", "opis_elewacja"),
    ("Balkony / loggie / tarasy", "stan_balkony_tarasy", "opis_balkony_tarasy"),
    ("Stolarka okienna i drzwiowa", "stan_stolarka", "opis_stolarka"),
    ("Podłogi i tynki wewnętrzne", "stan_podlogi_tynki", "opis_podlogi_tynki"),
]

VALID_TECH_STATES = {
    "Dobry",
    "Zadowalający",
    "Niezadowalający",
    "Zły",
    "Nie występuje",
    "Brak danych",
}


def _clean_cell(val: Any, fallback: str = "[do uzupełnienia]") -> str:
    if val is None:
        return fallback
    s = str(val).strip()
    if not s:
        return fallback
    s = s.replace("\r\n", "\n").replace("\r", "\n")
    s = re.sub(r"\n+", " ", s)
    s = s.replace("|", "/")
    return s


def _clean_prose(val: Any, fallback: str = "[do uzupełnienia]") -> str:
    if val is None:
        return fallback
    s = str(val).strip()
    return s if s else fallback


def _normalize_tech_state(val: Any) -> str:
    raw = str(val or "").strip()
    if not raw:
        return "Brak danych"
    low = raw.lower()
    if low in ("dobry", "bardzo dobry"):
        return "Dobry"
    if low in ("zadowalający", "zadowalajacy", "dostateczny", "średni", "sredni"):
        return "Zadowalający"
    if low in ("niezadowalający", "niezadowalajacy", "słaby", "slaby"):
        return "Niezadowalający"
    if low in ("zły", "zly", "awaryjny", "krytyczny"):
        return "Zły"
    if "nie wyst" in low or "nie dotyczy" in low or low == "brak":
        return "Nie występuje"
    if "brak danych" in low or "uzupeł" in low or "nie sprawdz" in low:
        return "Brak danych"
    return raw if raw in VALID_TECH_STATES else raw


def _format_polish_date(date_str: str) -> str:
    raw = (date_str or "").strip()
    if not raw:
        return datetime.now(timezone.utc).strftime("%d.%m.%Y")
    for fmt in ("%Y-%m-%d", "%d.%m.%Y", "%Y/%m/%d"):
        try:
            dt = datetime.strptime(raw[:10], fmt)
            return dt.strftime("%d.%m.%Y")
        except ValueError:
            continue
    return raw


def _add_years_polish_date(date_str: str, years: int) -> str:
    raw = (date_str or "").strip()
    dt: Optional[datetime] = None
    for fmt in ("%Y-%m-%d", "%d.%m.%Y", "%Y/%m/%d"):
        try:
            dt = datetime.strptime(raw[:10], fmt)
            break
        except ValueError:
            continue
    if dt is None:
        dt = datetime.now(timezone.utc)
    try:
        next_dt = dt.replace(year=dt.year + years)
    except ValueError:
        next_dt = dt.replace(year=dt.year + years, day=28)
    return next_dt.strftime("%d.%m.%Y")


def _extract_city_from_address(address: str) -> str:
    raw = (address or "").strip()
    if not raw:
        return "[do uzupełnienia]"
    # Usuń prefiks typu "Roczny przegląd budowlany: "
    if ":" in raw:
        raw = raw.split(":", 1)[1].strip()
    # Szukaj wzorca kodu pocztowego "44-100 Gliwice"
    m_zip = re.search(r"\b\d{2}-\d{3}\s+([A-ZŁŚŻŹĆŃÓ][a-ząćęłńóśźż\-]+)", raw)
    if m_zip:
        return m_zip.group(1)
    # Albo pierwsza część przed przecinkiem (np. "Zabrze, ul. ...")
    first_part = raw.split(",")[0].strip()
    if first_part and not first_part.lower().startswith("ul."):
        return first_part
    return "[do uzupełnienia]"


def _split_license_and_chamber(license_number: str) -> tuple[str, str]:
    """
    Rozdziela wpis użytkownika z pola 'Nr uprawnień budowlanych / OIIB'
    na (specjalnosc_i_nr_uprawnien, izba_samorzadu_zawodowego).
    """
    raw = (license_number or "").strip()
    if not raw:
        return "[do uzupełnienia]", "[do uzupełnienia]"

    # Szukaj np. "(członek ŚIOIIB nr ...)" albo "• OIIB ..."
    m_paren = re.search(r"\(([^)]*(?:izb|oiib|śioiib|sioiib|człon)[^)]*)\)", raw, flags=re.IGNORECASE)
    if m_paren:
        chamber = m_paren.group(1).strip()
        lic = (raw[: m_paren.start()] + raw[m_paren.end() :]).strip(" ,;-•")
        return lic or raw, chamber

    for sep in ("•", "|", ";"):
        if sep in raw:
            left, right = raw.split(sep, 1)
            return left.strip() or raw, right.strip() or "[do uzupełnienia]"

    return raw, "[do uzupełnienia]"


def build_deterministic_building_json_prompt(
    protocol_type: str,
    note: Dict[str, Any],
    inspector_name: str,
    license_number: str,
    inspection_date: str,
    property_address: str,
    protocol_number: str,
    cover_photo_url: str,
    custom_instructions: str,
    source_manifest_lines: List[str],
    created_at_str: str,
) -> str:
    """
    Buduje ścisły prompt ekstrakcji danych do ustrukturyzowanego JSON-a,
    który następnie jest w 100% deterministycznie renderowany w stały szablon
    protokołu kontroli rocznej (art. 62 ust. 1 pkt 1 PB) lub 5-letniej (art. 62 ust. 1 pkt 2 PB).
    """
    is_five_year = protocol_type == "five_year_building_inspection"
    cycle_title = (
        "okresowej kontroli pięcioletniej (art. 62 ust. 1 pkt 2 PB)"
        if is_five_year
        else "okresowej kontroli rocznej (art. 62 ust. 1 pkt 1 PB)"
    )

    today_pl = _format_polish_date(inspection_date)
    next_5y = _add_years_polish_date(inspection_date, 5)
    next_1y = _add_years_polish_date(inspection_date, 1)

    manifest_text = (
        "\n".join(source_manifest_lines)
        if source_manifest_lines
        else "(brak dodatkowych załączników)"
    )
    extra_block = (
        f"\nDODATKOWE WYTYCZNE KONTROLUJĄCEGO:\n{custom_instructions.strip()}\n"
        if custom_instructions and custom_instructions.strip()
        else ""
    )

    schema_example = """{
  "funkcja_obiektu": "np. Budynek mieszkalny wielorodzinny / jednorodzinny",
  "adres_obiektu": "Pełny adres nieruchomości",
  "wlasciciel_zarzadca": "Właściciel lub Zarządca ze źródeł albo [do uzupełnienia]",
  "nr_dzialki_kw": "Nr działki / KW ze źródeł albo [do uzupełnienia]",
  "rok_budowy": "Rok budowy ze źródeł albo [do uzupełnienia]",
  "liczba_kondygnacji": "Liczba kondygnacji ze źródeł albo [do uzupełnienia]",
  "technologia_i_uklad": "Technologia i układ konstrukcyjny albo [do uzupełnienia]",
  "powierzchnia_zabudowy_uzytkowa": "Powierzchnia zabudowy i użytkowa albo [do uzupełnienia]",
  "kubatura": "Kubatura albo [do uzupełnienia]",

  "uczestnicy_ze_strony_wlasciciela": "Imiona/role osób uczestniczących ze strony właściciela albo [do uzupełnienia]",
  "specjalnosc_i_nr_uprawnien": "Specjalność i numer uprawnień (jeśli wynika z danych)",
  "izba_samorzadu_zawodowego": "Nazwa izby i numer członkowski OIIB (jeśli wynika z danych)",
  "miejscowosc": "Miejscowość sporządzenia protokołu",

  "poprzedni_protokol_info": "Nazwa/data poprzedniego protokołu ze źródeł albo brak poprzedniego protokołu",
  "analiza_realizacji_zalecen": "Konkretna ocena realizacji wcześniejszych zaleceń na podstawie źródeł",
  "dynamika_zmian": "Opis dynamiki zmian stanu technicznego budynku",

  "stan_fundamenty": "Dobry | Zadowalający | Niezadowalający | Zły | Nie występuje | Brak danych",
  "opis_fundamenty": "Szczegółowy opis stanu technicznego fundamentów i ścian piwnic",
  "stan_izolacje": "Dobry | Zadowalający | Niezadowalający | Zły | Nie występuje | Brak danych",
  "opis_izolacje": "Opis stanu izolacji przeciwwilgociowych i termicznych",
  "stan_sciany": "Dobry | Zadowalający | Niezadowalający | Zły | Nie występuje | Brak danych",
  "opis_sciany": "Opis stanu ścian konstrukcyjnych i działowych",
  "stan_stropy": "Dobry | Zadowalający | Niezadowalający | Zły | Nie występuje | Brak danych",
  "opis_stropy": "Opis stanu stropów i nadproży",
  "stan_klatki": "Dobry | Zadowalający | Niezadowalający | Zły | Nie występuje | Brak danych",
  "opis_klatki": "Opis stanu klatek schodowych i biegów",
  "stan_konstrukcja_dachu": "Dobry | Zadowalający | Niezadowalający | Zły | Nie występuje | Brak danych",
  "opis_konstrukcja_dachu": "Opis stanu konstrukcji dachu / więźby",
  "stan_pokrycie_dachu": "Dobry | Zadowalający | Niezadowalający | Zły | Nie występuje | Brak danych",
  "opis_pokrycie_dachu": "Opis pokrycia dachowego, obróbek blacharskich, rynien, rur spustowych i kominów",
  "stan_elewacja": "Dobry | Zadowalający | Niezadowalający | Zły | Nie występuje | Brak danych",
  "opis_elewacja": "Opis elewacji, tynków i ocieplenia",
  "stan_balkony_tarasy": "Dobry | Zadowalający | Niezadowalający | Zły | Nie występuje | Brak danych",
  "opis_balkony_tarasy": "Opis balkonów, loggii, tarasów i balustrad",
  "stan_stolarka": "Dobry | Zadowalający | Niezadowalający | Zły | Nie występuje | Brak danych",
  "opis_stolarka": "Opis stolarki okiennej i drzwiowej",
  "stan_podlogi_tynki": "Dobry | Zadowalający | Niezadowalający | Zły | Nie występuje | Brak danych",
  "opis_podlogi_tynki": "Opis podłóg i tynków wewnętrznych",

  "ocena_wygladu_elewacji": "Ocena estetyki elewacji",
  "ocena_czesci_wspolnych": "Ocena estetyki i utrzymania części wspólnych",
  "ocena_otoczenia_i_terenu": "Ocena otoczenia, dojść, chodników, ogrodzenia, zieleni",

  "ocena_instalacje_sanitarne_grzewcze": "Ocena wizualna instalacji wod-kan, CO, CWU",
  "ocena_wentylacji": "Ocena wentylacji (grawitacyjnej/mechanicznej) oraz wzmianka o odrębnym protokole kominiarskim/gazowym",
  "ocena_ochrony_srodowiska": "Ocena instalacji i urządzeń służących ochronie środowiska (ścieki, odwodnienie, odpady, źródło ciepła)",

  "usterki": [
    {
      "lokalizacja": "Lokalizacja / Element budynku",
      "opis": "Konkretna charakterystyka usterki lub nieprawidłowości",
      "pilnosc": "Natychmiastowa | Pilna | Planowa (1 rok) | Planowa (1–2 lata)",
      "technologia_naprawy": "Zalecana technologia naprawy",
      "termin": "np. do 30 dni / do 6 miesięcy / w ciągu 12 miesięcy"
    }
  ],

  "zalecenia_pilne": "Prace pilne zabezpieczające (natychmiast / w ciągu 30 dni) lub 'Nie stwierdzono prac pilnych.'",
  "zalecenia_12_miesiecy": "Prace naprawcze i konserwacyjne w ciągu 12 miesięcy",
  "zalecenia_5_letnie": "Prace planowe w perspektywie kolejnych lat / 5-letniej",

  "ocena_ogolna_obiektu": "np. dobry / zadowalający / zadowalający z uwagami / niezadowalający",
  "werdykt_przydatnosci": "np. przydatny do dalszego bezpiecznego użytkowania pod warunkiem realizacji zaleceń pokontrolnych",
  "data_kolejnej_kontroli_5_letniej": "np. """ + next_5y + """",
  "data_kolejnej_kontroli_rocznej": "np. """ + next_1y + """",

  "wykaz_dokumentacji": [
    "Pozycja 1 wykazu przeanalizowanej dokumentacji (np. poprzedni protokół, projekt, notatka z oględzin)"
  ]
}"""

    prompt = f"""Jesteś doświadczonym polskim inżynierem budownictwa z uprawnieniami konstrukcyjno-budowlanymi (OIIB), przygotowującym dane merytoryczne do formalnego protokołu {cycle_title}.

ZADANIE:
Przeanalizuj WSZYSTKIE dostarczone źródła (notatkę z oględzin, surową transkrypcję, załączone poprzednie protokoły PDF/DOCX, projekty oraz zdjęcia) i wypełnij WSZYSTKIE pola poniższego obiektu JSON.
Układ i szata graficzna protokołu zostaną wyrenderowane automatycznie przez sztywny szablon aplikacji — Ty zwracasz WYŁĄCZNIE poprawny JSON z danymi merytorycznymi.

DANE PODSTAWOWE PRZEKAZANE PRZEZ KONTROLUJĄCEGO:
- Numer protokołu: {protocol_number or "[do uzupełnienia]"}
- Adres / nazwa obiektu: {property_address or note.get("title") or "[do uzupełnienia]"}
- Data kontroli: {today_pl}
- Osoba przeprowadzająca kontrolę: {inspector_name or "[do uzupełnienia]"}
- Uprawnienia / OIIB: {license_number or "[do uzupełnienia]"}
- Zdjęcie tytułowe: {"załączone" if cover_photo_url else "brak"}
{extra_block}
WYKAZ ZAŁĄCZONYCH MATERIAŁÓW ŹRÓDŁOWYCH:
{manifest_text}

ZASADY KRYTYCZNE:
1. Zwróć WYŁĄCZNIE poprawny JSON zgodny dokładnie z poniższym schematem (wszystkie klucze obowiązkowe).
2. NIGDY nie wymyślaj faktów, numerów działek, KW, kubatury, powierzchni ani dat, których nie ma w źródłach — w takich miejscach wpisz dokładnie `[do uzupełnienia]`.
3. Dla wszystkich 11 pól `stan_*` używaj WYŁĄCZNIE jednej z wartości: `"Dobry"`, `"Zadowalający"`, `"Niezadowalający"`, `"Zły"`, `"Nie występuje"`, `"Brak danych"`.
4. Jeśli w notatce/transkrypcji/zdjęciach lub poprzednim protokole opisano konkretne elementy (np. kominy, papę, obróbki blacharskie, rynny, pęknięcia, zawilgocenia), opisz je rzetelnie i szczegółowo językiem inżynierskim w odpowiednich polach `opis_*` oraz dodaj wszystkie stwierdzone usterki do tablicy `usterki`.
5. Jeśli załączono poprzedni protokół, obowiązkowo porównaj jego zalecenia z bieżącymi oględzinami w polach `poprzedni_protokol_info`, `analiza_realizacji_zalecen` i `dynamika_zmian`.
6. Pisz formalnym, precyzyjnym językiem inżynierskim i prawnym (Prawo budowlane) po polsku.

WYMAGANY SCHEMAT JSON:
{schema_example}

--- BIEŻĄCA NOTATKA Z PRZEGLĄDU / OGLĘDZIN ---
Tytuł notatki: {note.get("title") or "Bez tytułu"}
Data utworzenia: {created_at_str}

Treść notatki:
{note.get("content") or "(brak treści)"}
"""
    if note.get("raw_transcript"):
        prompt += f"\n\n--- SUROWA TRANSKRYPCJA Z OGLĘDZIN ---\n{note.get('raw_transcript')[:30000]}\n"

    return prompt


def render_standard_building_protocol(
    protocol_type: str,
    data: Dict[str, Any],
    *,
    protocol_number: str = "",
    property_address: str = "",
    cover_photo_url: str = "",
    inspector_name: str = "",
    license_number: str = "",
    inspection_date: str = "",
    used_sources_meta: Optional[List[Dict[str, Any]]] = None,
) -> str:
    """
    100% deterministyczny renderer stałego szablonu protokołu kontroli rocznej
    (art. 62 ust. 1 pkt 1 PB) oraz pięcioletniej (art. 62 ust. 1 pkt 2 PB).
    Gwarantuje identyczny układ, nazwy sekcji, tabele i formuły prawne przy każdym wygenerowaniu.
    """
    is_five_year = protocol_type == "five_year_building_inspection"
    d = data if isinstance(data, dict) else {}

    # ── Nagłówek i stałe formuły zależne od cyklu (roczny vs 5-letni) ────────
    if is_five_year:
        main_title = "PROTOKÓŁ OKRESOWEJ KONTROLI PIĘCIOLETNIEJ STANU TECHNICZNEGO I PRZYDATNOŚCI DO UŻYTKOWANIA OBIEKTU BUDOWLANEGO"
        legal_subtitle = "(przeprowadzonej na podstawie art. 62 ust. 1 pkt 2 ustawy z dnia 7 lipca 1994 r. – Prawo budowlane)"
        sec2_heading = "## 2. PODSTAWA PRAWNA, CEL, DATA I METODOLOGIA KONTROLI 5-LETNIEJ"
        sec2_intro = (
            "Kontrola została przeprowadzona na podstawie art. 62 ust. 1 pkt 2 ustawy z dnia 7 lipca 1994 r. – Prawo budowlane, "
            "który nakłada obowiązek poddawania obiektów budowlanych okresowej kontroli co 5 lat, obejmującej m.in. stan "
            "techniczny i przydatność do użytkowania obiektu budowlanego, jego estetykę oraz otoczenie, a także instalacje i "
            "elementy konstrukcyjne."
        )
        sec4_heading = "## 4. ANALIZA POPRZEDNIEGO PROTOKOŁU 5-LETNIEGO ORAZ PRZEGLĄDÓW ROCZNYCH"
        sec9_heading = "## 9. PLAN REMONTÓW, KONSERWACJI I ZALECEŃ POKONTROLNYCH NA KOLEJNY OKRES 5-LETNI"
    else:
        main_title = "PROTOKÓŁ OKRESOWEJ KONTROLI ROCZNEJ STANU TECHNICZNEGO OBIEKTU BUDOWLANEGO"
        legal_subtitle = "(przeprowadzonej na podstawie art. 62 ust. 1 pkt 1 ustawy z dnia 7 lipca 1994 r. – Prawo budowlane)"
        sec2_heading = "## 2. PODSTAWA PRAWNA, CEL, DATA I METODOLOGIA KONTROLI ROCZNEJ"
        sec2_intro = (
            "Kontrola została przeprowadzona na podstawie art. 62 ust. 1 pkt 1 ustawy z dnia 7 lipca 1994 r. – Prawo budowlane, "
            "który nakłada obowiązek poddawania obiektów budowlanych okresowej kontroli co najmniej raz w roku, polegającej na "
            "sprawdzeniu stanu technicznego elementów budynku, budowli i instalacji narażonych na szkodliwe wpływy atmosferyczne "
            "i niszczące działania czynników występujących podczas użytkowania obiektu oraz instalacji i urządzeń służących ochronie środowiska."
        )
        sec4_heading = "## 4. ANALIZA POPRZEDNIEGO PROTOKOŁU KONTROLI OKRESOWEJ"
        sec9_heading = "## 9. PLAN REMONTÓW, KONSERWACJI I ZALECEŃ POKONTROLNYCH"

    # ── Rozwiązywanie pól podstawowych (priorytet dla pól z formularza UI) ───
    num_proto = _clean_cell(protocol_number or d.get("numer_protokolu"))
    addr_from_form = (property_address or "").strip()
    addr_from_ai = str(d.get("adres_obiektu") or "").strip()
    resolved_address = _clean_cell(addr_from_form or addr_from_ai)
    nazwa_i_adres = _clean_cell(addr_from_form or addr_from_ai)

    date_pl = _format_polish_date(inspection_date)
    next_5y = _clean_prose(d.get("data_kolejnej_kontroli_5_letniej"), _add_years_polish_date(inspection_date, 5))
    next_1y = _clean_prose(d.get("data_kolejnej_kontroli_rocznej"), _add_years_polish_date(inspection_date, 1))

    insp_name = _clean_prose(inspector_name or d.get("kontrolujacy_imie_nazwisko"))
    lic_parsed, chamber_parsed = _split_license_and_chamber(license_number)
    spec_i_nr = _clean_prose(
        lic_parsed if lic_parsed != "[do uzupełnienia]" else d.get("specjalnosc_i_nr_uprawnien")
    )
    izba = _clean_prose(
        chamber_parsed if chamber_parsed != "[do uzupełnienia]" else d.get("izba_samorzadu_zawodowego")
    )
    miejscowosc = _clean_prose(
        d.get("miejscowosc") if d.get("miejscowosc") and str(d.get("miejscowosc")).strip() != "[do uzupełnienia]" else _extract_city_from_address(resolved_address)
    )

    cover_cell = (
        f"![{nazwa_i_adres}]({cover_photo_url.strip()})"
        if cover_photo_url and cover_photo_url.strip()
        else "[do uzupełnienia]"
    )

    lines: List[str] = [
        f"# {main_title}",
        f"*{legal_subtitle}*",
        "",
        "| | |",
        "| :--- | :--- |",
        f"| **Numer protokołu** | {num_proto} |",
        f"| **Adres / nazwa obiektu** | {nazwa_i_adres} |",
        f"| **Zdjęcie tytułowe obiektu** | {cover_cell} |",
        "",
        "## 1. DANE IDENTYFIKACYJNE I CHARAKTERYSTYKA TECHNICZNA OBIEKTU",
        "",
        "| Parametr / cecha | Opis / Wartość |",
        "| :--- | :--- |",
        f"| **Nazwa / funkcja obiektu** | {_clean_cell(d.get('funkcja_obiektu'))} |",
        f"| **Adres** | {_clean_cell(addr_from_ai or addr_from_form)} |",
        f"| **Właściciel / Zarządca** | {_clean_cell(d.get('wlasciciel_zarzadca'))} |",
        f"| **Nr działki / KW** | {_clean_cell(d.get('nr_dzialki_kw'))} |",
        f"| **Rok budowy** | {_clean_cell(d.get('rok_budowy'))} |",
        f"| **Liczba kondygnacji** | {_clean_cell(d.get('liczba_kondygnacji'))} |",
        f"| **Technologia i układ konstrukcyjny** | {_clean_cell(d.get('technologia_i_uklad'))} |",
        f"| **Powierzchnia zabudowy i użytkowa** | {_clean_cell(d.get('powierzchnia_zabudowy_uzytkowa'))} |",
        f"| **Kubatura** | {_clean_cell(d.get('kubatura'))} |",
        "",
        sec2_heading,
        "",
        sec2_intro,
        "",
        f"- **Data kontroli:** {date_pl}",
        "- **Zakres oględzin:** Oględzinami objęto elementy konstrukcyjno-budowlane nośne (fundamenty, ściany, stropy, klatki schodowe, konstrukcja dachu), izolacje przeciwwilgociowe i termiczne, przegrody zewnętrzne i wewnętrzne, stolarkę, elewację, balkony, tarasy oraz otoczenie obiektu.",
        f"- **Uczestnicy kontroli:** {insp_name} (kontrolujący) oraz {_clean_prose(d.get('uczestnicy_ze_strony_wlasciciela'))}.",
        "",
        "## 3. DANE OSOBY PRZEPROWADZAJĄCEJ KONTROLĘ",
        "",
        f"- **Imię i nazwisko:** {insp_name}",
        f"- **Specjalność i numer uprawnień budowlanych:** {spec_i_nr}",
        f"- **Przynależność do izby samorządu zawodowego:** {izba}",
        "",
        sec4_heading,
        "",
        f"W procesie audytu przeanalizowano m.in. {_clean_prose(d.get('poprzedni_protokol_info'), 'brak poprzedniego protokołu')}.",
        "",
        f"- **Realizacja wcześniejszych zaleceń:** {_clean_prose(d.get('analiza_realizacji_zalecen'))}",
        f"- **Dynamika zmian:** {_clean_prose(d.get('dynamika_zmian') or d.get('dynamika_zmian_5_lat'))}",
        "",
        "## 5. SZCZEGÓŁOWA OCENA KONSTRUKCJI NOŚNEJ I ELEMENTÓW BUDOWLANYCH",
        "",
        "| Element konstrukcyjny / budowlany | Stan techniczny | Stopień zużycia / Opis techniczny i nieprawidłowości |",
        "| :--- | :--- | :--- |",
    ]

    for label, state_key, desc_key in ELEMENT_ROWS:
        state_val = _normalize_tech_state(d.get(state_key))
        desc_val = _clean_cell(d.get(desc_key), "Brak danych / nie stwierdzono widocznych nieprawidłowości.")
        lines.append(f"| **{label}** | {state_val} | {desc_val} |")

    lines.extend(
        [
            "",
            "*Skala ocen stanu technicznego: Dobry / Zadowalający / Niezadowalający / Zły / Nie występuje / Brak danych.*",
            "",
            "## 6. OCENA ESTETYKI OBIEKTU BUDOWLANEGO ORAZ JEGO OTOCZENIA",
            "",
            f"- **Wygląd elewacji:** {_clean_prose(d.get('ocena_wygladu_elewacji'))}",
            f"- **Części wspólne:** {_clean_prose(d.get('ocena_czesci_wspolnych'))}",
            f"- **Otoczenie i teren:** {_clean_prose(d.get('ocena_otoczenia_i_terenu'))}",
            "",
            "## 7. INSTALACJE SANITARNE, GRZEWCZE, WENTYLACYJNE I OCHRONY ŚRODOWISKA",
            "",
            f"- **Instalacje sanitarne i grzewcze:** {_clean_prose(d.get('ocena_instalacje_sanitarne_grzewcze'))}",
            f"- **Wentylacja:** {_clean_prose(d.get('ocena_wentylacji'))}",
            f"- **Ochrona środowiska:** {_clean_prose(d.get('ocena_ochrony_srodowiska'))}",
            "",
            "> **Uwaga dot. instalacji elektrycznej:** Zgodnie z wymogami Prawa budowlanego, kontrola stanu technicznego instalacji elektrycznej, piorunochronnej oraz pomiarów rezystancji izolacji musi być przeprowadzona i udokumentowana w odrębnym 5-letnim protokole przez uprawnionego elektryka (świadectwo kwalifikacji D+E).",
            "",
            "## 8. ZESTAWIENIE STWIERDZONYCH USZKODZEŃ, USTEREK I ZAGROŻEŃ",
            "",
            "| Lp. | Lokalizacja / Element | Charakterystyka usterki | Kategoria pilności | Zalecana technologia naprawy | Termin |",
            "| :---: | :--- | :--- | :--- | :--- | :--- |",
        ]
    )

    defects = d.get("usterki") if isinstance(d.get("usterki"), list) else []
    valid_defects = [u for u in defects if isinstance(u, dict) and (u.get("opis") or u.get("lokalizacja"))]
    if valid_defects:
        for idx, u in enumerate(valid_defects, start=1):
            lines.append(
                f"| {idx} | {_clean_cell(u.get('lokalizacja'))} | {_clean_cell(u.get('opis'))} "
                f"| {_clean_cell(u.get('pilnosc'), 'Planowa (1 rok)')} "
                f"| {_clean_cell(u.get('technologia_naprawy'))} "
                f"| {_clean_cell(u.get('termin'), 'do 12 miesięcy')} |"
            )
    else:
        lines.append("| 1 | Cały obiekt | Nie stwierdzono istotnych uszkodzeń ani zagrożeń. | — | Bieżąca konserwacja | Na bieżąco |")

    lines.extend(
        [
            "",
            sec9_heading,
            "",
            f"1. **Prace pilne zabezpieczające (do wykonania natychmiast / w ciągu 30 dni):** {_clean_prose(d.get('zalecenia_pilne'), 'Nie stwierdzono prac pilnych.')}",
            f"2. **Prace naprawcze w ciągu 12 miesięcy:** {_clean_prose(d.get('zalecenia_12_miesiecy'), 'Bieżąca konserwacja elementów narażonych na wpływy atmosferyczne.')}",
            f"3. **Prace planowe w perspektywie 5-letniej:** {_clean_prose(d.get('zalecenia_5_letnie'), 'Planowe przeglądy i odnawianie powłok zabezpieczających.')}",
            "",
            "## 10. ORZECZENIE O STANIE TECHNICZNYM I PRZYDATNOŚCI OBIEKTU DO UŻYTKOWANIA",
            "",
            f"Działając jako uprawniony inżynier budownictwa, na podstawie przeprowadzonych oględzin i analizy dokumentacji stwierdzam, że stan techniczny obiektu budowlanego (**{resolved_address}**) jest **{_clean_prose(d.get('ocena_ogolna_obiektu'), 'zadowalający')}**. Obiekt jest **{_clean_prose(d.get('werdykt_przydatnosci'), 'przydatny do dalszego bezpiecznego użytkowania')}**.",
            "",
            f"- **Kolejna kontrola 5-letnia:** {next_5y}",
            f"- **Kolejna kontrola roczna:** {next_1y}",
            "",
            "## 11. WYKAZ ANALIZOWANEJ DOKUMENTACJI, PROJEKTÓW I DOKUMENTACJI FOTOGRAFICZNEJ",
            "",
        ]
    )

    doc_items: List[str] = []
    if isinstance(d.get("wykaz_dokumentacji"), list):
        for item in d["wykaz_dokumentacji"]:
            s_item = str(item or "").strip()
            if s_item:
                doc_items.append(s_item)
    # Dopisz źródła, jeśli lista z AI jest pusta
    if not doc_items and used_sources_meta:
        for src in used_sources_meta:
            name = (src.get("name") or "").strip()
            if name:
                doc_items.append(name)
    if not doc_items:
        doc_items.append("Notatka z oględzin terenowych, transkrypcja oraz dokumentacja fotograficzna.")

    for idx, item in enumerate(doc_items, start=1):
        lines.append(f"{idx}. {item}")

    # Sekcja 12: Galeria zdjęć (ze źródeł category="photo" włączonych w analizie)
    photo_sources = [
        s
        for s in (used_sources_meta or [])
        if s.get("category") == "photo" and s.get("url")
    ]
    lines.extend(
        [
            "",
            "## 12. GALERIA ZDJĘĆ / DOKUMENTACJA FOTOGRAFICZNA",
            "",
        ]
    )
    if photo_sources:
        for idx, ps in enumerate(photo_sources, start=1):
            raw_name = (ps.get("name") or f"Zdjęcie {idx}").strip()
            clean_caption = re.sub(r"\.[a-zA-Z0-9]{2,5}$", "", raw_name).replace("_", " ").strip()
            lines.append(f"![Fot. {idx}: {clean_caption}]({ps['url']})")
            lines.append(f"*Fot. {idx}: {clean_caption}*")
            lines.append("")
    else:
        lines.append(
            "*Dokumentacja fotograficzna (załączniki A4) do uzupełnienia poprzez zatwierdzenie kadrów z wideo lub zdjęć w panelu załączników.*"
        )
        lines.append("")

    # Sekcja 13: Podpisy i pieczęcie
    lines.extend(
        [
            "## 13. PODPISY I PIECZĘCIE",
            "",
            f"**Miejscowość:** {miejscowosc} | **Data sporządzenia protokołu:** {date_pl}",
            "",
            "| Osoba przeprowadzająca kontrolę | Właściciel / Zarządca obiektu |",
            "| :--- | :--- |",
            f"| **{insp_name}**<br>Uprawnienia budowlane nr: {spec_i_nr}<br>Członek izby: {izba}<br><br>...................................................................<br>*(podpis i pieczęć uprawnionego inżyniera)* | <br><br><br><br>...................................................................<br>*(podpis osoby przyjmującej protokół)* |",
        ]
    )

    return "\n".join(lines).strip()


# ─── Universal Frozen Blueprint Engine (Any User Template PDF / DOCX) ────────

POLISH_MONTHS = {
    1: "styczeń",
    2: "luty",
    3: "marzec",
    4: "kwiecień",
    5: "maj",
    6: "czerwiec",
    7: "lipiec",
    8: "sierpień",
    9: "wrzesień",
    10: "październik",
    11: "listopad",
    12: "grudzień",
}

PLACEHOLDER_REGEX = re.compile(r"\{([a-zA-Z0-9_]+)\}")


def _format_polish_month_year(date_str: str) -> str:
    raw = (date_str or "").strip()
    dt: Optional[datetime] = None
    for fmt in ("%Y-%m-%d", "%d.%m.%Y", "%Y/%m/%d"):
        try:
            dt = datetime.strptime(raw[:10], fmt)
            break
        except ValueError:
            continue
    if dt is None:
        dt = datetime.now(timezone.utc)
    return f"{POLISH_MONTHS.get(dt.month, str(dt.month))} {dt.year}"


def extract_blueprint_fields(blueprint_markdown: str) -> List[str]:
    """Wydobywa unikalną, uporządkowaną listę nazw pól `{klucz}` z zamrożonego szablonu."""
    seen = set()
    fields: List[str] = []
    for m in PLACEHOLDER_REGEX.finditer(blueprint_markdown or ""):
        name = m.group(1).strip()
        if name and name not in seen:
            seen.add(name)
            fields.append(name)
    return fields


def build_template_blueprint_compiler_prompt(template_name: str) -> str:
    """
    Prompt jednorazowej kompilacji dowolnego wzoru użytkownika (PDF / DOCX / TXT)
    do czystego, zamrożonego szablonu Markdown ze znacznikami `{klucz}`.
    """
    return f"""Jesteś ekspertem od cyfryzacji wzorów dokumentów inżynierskich i budowlanych.

Twoim zadaniem jest JEDNORAZOWA konwersja załączonego wzoru dokumentu („{template_name}”) do czystego, dokładnego szablonu Markdown z jednoznacznymi znacznikami zmiennych w pojedynczych nawiasach klamrowych `{{nazwa_pola}}`.

ZASADY KRYTYCZNE (PRZESTRZEGAJ W 100%):
1. ODWZORUJ W 100% UKŁAD WZORU: zachowaj KAŻDY nagłówek, KAŻDĄ sekcję, KAŻDĄ tabelę (z dokładną liczbą wierszy, numeracją Lp. i nazwami kolumn), KAŻDY stały paragraf prawny, legendę, zalecenia ogólne i blok podpisów — słowo w słowo!
2. JEŚLI WZÓR JUŻ ZAWIERA ZNACZNIKI w nawiasach klamrowych (np. `{{adres}}`, `{{numer_protokolu}}`, `{{stan_sciany_zewnetrzne}}`, `{{opis_sciany_zewnetrzne}}`, `{{termin_elewacja}}`, `{{zdjecie_1}}`), ZACHOWAJ ICH DOKŁADNE NAZWY BEZ ZMIAN!
3. Jeśli wzór zawiera puste miejsca, kropki (`........`), kratki lub przykładowe dane do zastąpienia bez znaczników — wstaw w ich miejsce czyste znaczniki `{{snake_case_bez_polskich_znakow}}` (wyłącznie litery a-z, cyfry 0-9 i podkreślnik `_`).
4. Wszystkie tabele zapisz w poprawnym formacie tabel GFM Markdown (`| kol1 | kol2 |` z wierszem separatora `| :--- | :--- |`).
5. Nie pomijaj żadnej strony ani punktu wzoru (w tym Części A / Części B, Zaleceń ogólnych, Galerii zdjęć i Podpisów).
6. Zwróć WYŁĄCZNIE gotowy szablon Markdown — bez żadnych komentarzy wstępnych, bez wyjaśnień i bez otaczania całości blokiem ```markdown.
"""


def build_blueprint_fill_json_prompt(
    *,
    template_name: str,
    blueprint_markdown: str,
    blueprint_fields: List[str],
    note: Dict[str, Any],
    protocol_type_label: str,
    inspector_name: str,
    license_number: str,
    inspection_date: str,
    property_address: str,
    protocol_number: str,
    device_info: str,
    extra_param: str,
    custom_instructions: str,
    source_manifest_lines: List[str],
    created_at_str: str,
) -> str:
    """
    Buduje ścisły prompt JSON wypełniający WYŁĄCZNIE wykryte pola `{klucz}`
    zamrożonego szablonu użytkownika (przy temperature=0.0).
    """
    # Pomiń sloty czysto graficzne (zdjecie_tytulowe, zdjecie_1..N), bo kod podstawi je deterministycznie
    photo_url_slots = {
        f for f in blueprint_fields
        if f.lower() in ("zdjecie_tytulowe", "miniatura", "zdjecie_obiektu")
        or re.fullmatch(r"zdjecie_\d+", f.lower())
    }
    fields_for_ai = [f for f in blueprint_fields if f not in photo_url_slots]

    fields_json_lines = ",\n".join(f'  "{f}": "..."' for f in fields_for_ai)
    today_pl = _format_polish_date(inspection_date)
    manifest_text = (
        "\n".join(source_manifest_lines)
        if source_manifest_lines
        else "(brak dodatkowych załączników)"
    )
    extra_block = (
        f"\nDODATKOWE WYTYCZNE KONTROLUJĄCEGO:\n{custom_instructions.strip()}\n"
        if custom_instructions and custom_instructions.strip()
        else ""
    )

    prompt = f"""Jesteś doświadczonym polskim inżynierem budownictwa sporządzającym dokument: **{protocol_type_label}** na podstawie ZATWIERDZONEGO WZORU UŻYTKOWNIKA („{template_name}”).

ZADANIE:
Układ dokumentu jest ZAMROŻONY w szablonie — NIE generuj Markdownu! Zwróć WYŁĄCZNIE poprawny obiekt JSON zawierający wartości dla KAŻDEGO z poniższych pól szablonu na podstawie notatki z oględzin, transkrypcji, poprzednich protokołów i załączonych zdjęć.

DANE PODSTAWOWE Z FORMULARZA KONTROLUJĄCEGO:
- Numer protokołu: {protocol_number or "[do uzupełnienia]"}
- Adres / nazwa obiektu: {property_address or note.get("title") or "[do uzupełnienia]"}
- Data kontroli: {today_pl}
- Osoba przeprowadzająca kontrolę: {inspector_name or "[do uzupełnienia]"}
- Uprawnienia / OIIB: {license_number or "[do uzupełnienia]"}
{f"- Przyrząd pomiarowy: {device_info}" if device_info else ""}
{f"- Parametr techniczny: {extra_param}" if extra_param else ""}
{extra_block}
WYKAZ ZAŁĄCZONYCH MATERIAŁÓW ŹRÓDŁOWYCH:
{manifest_text}

ZASADY KRYTYCZNE:
1. Zwróć WYŁĄCZNIE poprawny JSON zawierający dokładnie podane klucze.
2. NIGDY nie wymyślaj faktów, pomiarów, numerów działek, telefonów ani dat, których nie ma w źródłach — dla brakujących wpisz `[do uzupełnienia]` (a dla elementów niewystępujących w budynku, np. dźwig / plac zabaw / mansardy, wpisz `nie dotyczy` lub `brak`).
3. Dla pól `stan_*` stosuj zwięzłą skalę zgodną ze wzorem (np. `dobry`, `zadowalający`, `zły`, `nie dotyczy`, `brak danych`).
4. Dla pól `opis_*` oraz `podsumowanie_*` wpisuj rzeczowe, konkretne ustalenia z oględzin, transkrypcji i poprzedniego protokołu.
5. Dla pól `termin_*` wpisz konkretny zalecany termin (np. `bieżący / bez uwag`, `do 6 miesięcy`, `do 12 miesięcy`, `nie dotyczy`).
6. Pisz wyłącznie po polsku, formalnym językiem inżynierskim.

ZAMROŻONY SZABLON (KONTEKST ZNACZENIA PÓL):
{blueprint_markdown[:18000]}

WYMAGANE KLUCZE JSON (WYPEŁNIJ WSZYSTKIE):
{{
{fields_json_lines}
}}

--- BIEŻĄCA NOTATKA Z PRZEGLĄDU / OGLĘDZIN ---
Tytuł notatki: {note.get("title") or "Bez tytułu"}
Data utworzenia: {created_at_str}

Treść notatki:
{note.get("content") or "(brak treści)"}
"""
    if note.get("raw_transcript"):
        prompt += f"\n\n--- SUROWA TRANSKRYPCJA Z OGLĘDZIN ---\n{note.get('raw_transcript')[:30000]}\n"

    return prompt


def render_blueprint_markdown(
    blueprint_markdown: str,
    ai_values: Dict[str, Any],
    *,
    protocol_number: str = "",
    property_address: str = "",
    cover_photo_url: str = "",
    inspector_name: str = "",
    license_number: str = "",
    inspection_date: str = "",
    used_sources_meta: Optional[List[Dict[str, Any]]] = None,
) -> str:
    """
    100% deterministycznie podstawia wartości JSON oraz dane formularza i zdjęcia
    do zamrożonego szablonu użytkownika `blueprint_markdown`.
    """
    d = ai_values if isinstance(ai_values, dict) else {}
    date_pl = _format_polish_date(inspection_date)
    next_1y = _add_years_polish_date(inspection_date, 1)
    next_5y = _add_years_polish_date(inspection_date, 5)
    month_year = _format_polish_month_year(inspection_date)
    lic_parsed, chamber_parsed = _split_license_and_chamber(license_number)

    # Przygotuj listę zatwierdzonych zdjęć (załączników)
    photo_sources = [
        s for s in (used_sources_meta or [])
        if s.get("category") == "photo" and s.get("url")
    ]

    # Mapa deterministycznych nadpisań z formularza UI (mają pierwszeństwo nad AI!)
    overrides: Dict[str, str] = {}
    if protocol_number.strip():
        overrides["numer_protokolu"] = protocol_number.strip()
        overrides["nr_protokolu"] = protocol_number.strip()
    if property_address.strip():
        overrides["adres"] = property_address.strip()
        overrides["adres_obiektu"] = property_address.strip()
        overrides["nazwa_i_adres_obiektu"] = property_address.strip()
    if inspector_name.strip():
        overrides["imie_nazwisko_uprawnionego"] = inspector_name.strip()
        overrides["kontrolujacy_imie_nazwisko"] = inspector_name.strip()
    if lic_parsed != "[do uzupełnienia]":
        overrides["nr_uprawnien"] = lic_parsed
        overrides["specjalnosc_i_nr_uprawnien"] = lic_parsed
    if chamber_parsed != "[do uzupełnienia]":
        overrides["izba_samorzadu_zawodowego"] = chamber_parsed
        overrides["nr_czlonkowski_izby"] = chamber_parsed

    overrides["data_kontroli"] = date_pl
    overrides["data_sporzadzenia"] = date_pl
    overrides["miesiac_rok"] = month_year

    # Domyślne daty kolejnych kontroli (użyte jeśli AI nie podało lepszej)
    defaults: Dict[str, str] = {
        "data_nastepnej_kontroli": next_1y,
        "data_kolejnej_kontroli_rocznej": next_1y,
        "data_nastepnej_kontroli_5_letniej": next_5y,
        "data_kolejnej_kontroli_5_letniej": next_5y,
        "miejscowosc": _extract_city_from_address(property_address or str(d.get("adres") or "")),
    }

    # Zdjęcie tytułowe
    alt_cover = property_address.strip() or str(d.get("adres") or "").strip() or "Zdjęcie obiektu"
    cover_md = f"![{alt_cover}]({cover_photo_url.strip()})" if cover_photo_url.strip() else "[brak zdjęcia tytułowego]"
    overrides["zdjecie_tytulowe"] = cover_md
    overrides["miniatura"] = cover_md
    overrides["zdjecie_obiektu"] = cover_md

    # Sloty galerii zdjęć (zdjecie_1, zdjecie_1_opis, zdjecie_1_odniesienie, ...)
    for idx in range(1, max(5, len(photo_sources) + 1)):
        if idx <= len(photo_sources):
            ps = photo_sources[idx - 1]
            raw_name = (ps.get("name") or f"Zdjęcie {idx}").strip()
            clean_cap = re.sub(r"\.[a-zA-Z0-9]{2,5}$", "", raw_name).replace("_", " ").strip()
            overrides[f"zdjecie_{idx}"] = f"![Fot. {idx}: {clean_cap}]({ps['url']})"
            defaults[f"zdjecie_{idx}_opis"] = clean_cap
            defaults[f"zdjecie_{idx}_odniesienie"] = "Dokumentacja z oględzin"
        else:
            defaults[f"zdjecie_{idx}"] = "*[miejsce na zdjęcie]*"
            defaults[f"zdjecie_{idx}_opis"] = "[do uzupełnienia]"
            defaults[f"zdjecie_{idx}_odniesienie"] = "—"

    def resolve_field(field_name: str, inside_table: bool) -> str:
        low = field_name.lower()
        val: Optional[str] = None
        if low in overrides:
            val = overrides[low]
        elif field_name in d and d[field_name] is not None and str(d[field_name]).strip():
            val = str(d[field_name]).strip()
        elif low in d and d[low] is not None and str(d[low]).strip():
            val = str(d[low]).strip()
        elif low in defaults:
            val = defaults[low]
        else:
            val = "[do uzupełnienia]"

        if inside_table:
            return _clean_cell(val, "[do uzupełnienia]")
        return _clean_prose(val, "[do uzupełnienia]")

    # Podstawianie linia po linii (w wierszach tabel Markdown bezpiecznie escapujemy '|')
    rendered_lines: List[str] = []
    for line in (blueprint_markdown or "").splitlines():
        is_table_row = line.lstrip().startswith("|")
        new_line = PLACEHOLDER_REGEX.sub(
            lambda m: resolve_field(m.group(1), is_table_row),
            line,
        )
        rendered_lines.append(new_line)

    result = "\n".join(rendered_lines).strip()

    # Jeśli użytkownik miał więcej zatwierdzonych zdjęć niż slotów w szablonie (np. >4), dopisz je na końcu
    slot_nums = [
        int(m.group(1))
        for m in re.finditer(r"\{zdjecie_(\d+)\}", blueprint_markdown or "", flags=re.IGNORECASE)
    ]
    max_slot = max(slot_nums) if slot_nums else 0
    if len(photo_sources) > max_slot:
        extra_lines = ["", "## DODATKOWA DOKUMENTACJA FOTOGRAFICZNA", ""]
        for idx, ps in enumerate(photo_sources[max_slot:], start=max_slot + 1):
            raw_name = (ps.get("name") or f"Zdjęcie {idx}").strip()
            clean_cap = re.sub(r"\.[a-zA-Z0-9]{2,5}$", "", raw_name).replace("_", " ").strip()
            extra_lines.append(f"![Fot. {idx}: {clean_cap}]({ps['url']})")
            extra_lines.append(f"*Fot. {idx}: {clean_cap}*")
            extra_lines.append("")
        result = result + "\n" + "\n".join(extra_lines).rstrip()

    return result


# ─── DETERMINISTYCZNY RENDERER: ODBIÓR / PRZEGLĄD TECHNICZNY MIESZKANIA ──────

APARTMENT_ELEMENT_ROWS: List[tuple[str, str, str]] = [
    ("Ściany, tynki, sufity i kąty", "stan_sciany_tynki", "opis_sciany_tynki"),
    ("Podłogi, wylewki i listwy przypodłogowe", "stan_podlogi_wylewki", "opis_podlogi_wylewki"),
    ("Okna, przeszklenia, uszczelki i parapety", "stan_okna_parapety", "opis_okna_parapety"),
    ("Drzwi wejściowe i wewnętrzne", "stan_drzwi", "opis_drzwi"),
    ("Instalacja elektryczna, rozdzielnica i osprzęt", "stan_elektryka", "opis_elektryka"),
    ("Instalacja wodno-kanalizacyjna i CO (grzejniki)", "stan_wod_kan_co", "opis_wod_kan_co"),
    ("Wentylacja, wilgotność i izolacyjność termiczna", "stan_wentylacja_wilgoc", "opis_wentylacja_wilgoc"),
    ("Kuchnia i łazienka (armatura, zabudowa, okładziny)", "stan_kuchnia_lazienka", "opis_kuchnia_lazienka"),
    ("Balkon / loggia / taras / przynależności", "stan_balkon_przynaleznosci", "opis_balkon_przynaleznosci"),
    ("Budynek, klatka schodowa, winda i części wspólne", "stan_budynek_czesci_wspolne", "opis_budynek_czesci_wspolne"),
]


def build_deterministic_apartment_json_prompt(
    note: Dict[str, Any],
    inspector_name: str,
    license_number: str,
    inspection_date: str,
    property_address: str,
    protocol_number: str,
    cover_photo_url: str,
    custom_instructions: str,
    source_manifest_lines: List[str],
    created_at_str: str,
    location_context: str = "",
    photo_captions: Optional[List[str]] = None,
) -> str:
    """
    Buduje prompt zmuszający Gemini do zwrócenia kompletnego obiektu JSON
    dla protokołu odbioru / przeglądu technicznego mieszkania wraz z automatycznymi
    walorami położenia oraz gotowym szkicem oferty sprzedaży nieruchomości.
    """
    today_str = _format_polish_date(inspection_date)

    info_lines = [
        "- Rodzaj dokumentu: Odbiór / przegląd techniczny mieszkania + gotowy szkic oferty sprzedaży",
        f"- Data oględzin / odbioru: {today_str}",
    ]
    if protocol_number:
        info_lines.append(f"- Numer protokołu: {protocol_number}")
    if property_address:
        info_lines.append(f"- Adres mieszkania: {property_address}")
    if inspector_name:
        info_lines.append(f"- Inspektor / Doradca: {inspector_name}")
    if license_number:
        info_lines.append(f"- Uprawnienia / nr licencji: {license_number}")
    if cover_photo_url:
        info_lines.append(f"- Zdjęcie główne mieszkania: obecne ({cover_photo_url})")

    manifest_text = "\n".join(source_manifest_lines) if source_manifest_lines else "(brak dodatkowych plików źródłowych)"
    extra_block = f"\nDODATKOWE WYTYCZNE UŻYTKOWNIKA:\n{custom_instructions.strip()}\n" if custom_instructions.strip() else ""

    location_block = ""
    if location_context and location_context.strip():
        location_block = (
            "\n--- ZWERYFIKOWANE INFORMACJE O LOKALIZACJI I OKOLICY (WYSZUKANE AUTOMATYCZNIE WG ADRESU) ---\n"
            f"{location_context.strip()}\n"
            "Wykorzystaj powyższe konkretne informacje o okolicy, dzielnicy, komunikacji, sklepach, szkołach i terenach zielonych "
            "do pełnego, atrakcyjnego i prawdziwego wypełnienia sekcji walorów położenia oraz szkicu oferty sprzedaży.\n"
        )
    else:
        location_block = (
            "\n--- WSKAZÓWKA DOT. WALORÓW POŁOŻENIA ---\n"
            "Na podstawie adresu mieszkania (ulica, osiedle, dzielnica, miasto z notatki lub formularza) "
            "automatycznie uzupełnij realistyczne i pomocne walory położenia nieruchomości (komunikacja, infrastruktura, "
            "edukacja, zieleń, charakter osiedla). Jeśli w ogóle nie podano żadnej lokalizacji, wpisz `[do uzupełnienia]`.\n"
        )

    photos_hint = ""
    if photo_captions:
        joined = "\n".join(f"- {c}" for c in photo_captions[:20])
        photos_hint = f"\n--- DOSTĘPNE ZDJĘCIA / ZRZUTY MIESZKANIA ---\n{joined}\n"

    schema_example = {
        "numer_protokolu": "string lub [do uzupełnienia]",
        "adres_mieszkania": "pełny adres lokalu (ulica, numer, miasto)",
        "dzielnica_osiedle": "nazwa dzielnicy lub osiedla (np. Śródmieście / Osiedle Wojska Polskiego)",
        "miejscowosc": "nazwa miasta",
        "powierzchnia_uzytkowa": "np. 54,5 m² lub [do uzupełnienia]",
        "liczba_pokoi": "np. 3 pokoje (salon + 2 sypialnie + osobna kuchnia)",
        "pietro_i_winda": "np. 3. piętro / 4 (bez windy) lub 11/11 (z windą)",
        "rok_budowy_technologia": "np. lata 80., wielka płyta po termomodernizacji / nowe budownictwo 2024",
        "ogrzewanie_ciepla_woda": "np. ogrzewanie miejskie, ciepła woda z sieci / gazowe",
        "ekspozycja_okien": "np. dwustronne (południe–północ) lub [do uzupełnienia]",
        "standard_wykonczenia": "np. Do zamieszkania / Do odświeżenia / Do remontu / Stan deweloperski",
        "balkon_przynaleznosci": "np. Balkon ok. 4 m², piwnica, wspólny wiatrołap / brak",
        "forma_wlasnosci_kw": "np. Pełna własność z KW / Spółdzielcze własnościowe / [do uzupełnienia]",
        "czynsz_administracyjny": "np. ok. 650 zł / mies. lub [do uzupełnienia]",
        "cel_ogledzin_lub_cena": "np. Odbiór techniczny / Przygotowanie do sprzedaży (cena: [do uzupełnienia])",
        "uczestnicy_odbioru": "np. Właściciel lokalu / Kupujący / Przedstawiciel dewelopera",
        "opis_mieszkania": "3–6 zdań: konkretny, rzeczowy i przyjazny opis mieszkania (układ, wysokość, doświetlenie, widok, wrażenia z oględzin i zdjęć).",
        "pomieszczenia": [
            {
                "nazwa": "Salon z wyjściem na balkon",
                "metraz": "ok. 20 m² lub [do pomiaru]",
                "opis": "Konkretny opis wykończenia, podłóg, okien, wyposażenia i atutów pomieszczenia.",
            }
        ],
        "stan_sciany_tynki": "Dobry | Zadowalający | Niezadowalający | Zły | Brak danych",
        "opis_sciany_tynki": "Opis stanu tynków, gładzi, malowania, ewentualnych rys lub zawilgoceń.",
        "stan_podlogi_wylewki": "Dobry | Zadowalający | Niezadowalający | Zły | Brak danych",
        "opis_podlogi_wylewki": "Opis paneli, parkietu, płytek, wylewek, równości posadzek i listew.",
        "stan_okna_parapety": "Dobry | Zadowalający | Niezadowalający | Zły | Brak danych",
        "opis_okna_parapety": "Opis stolarki okiennej (PCV/drewno, pakiety szybowe, szczelność, regulacja okuć, parapety).",
        "stan_drzwi": "Dobry | Zadowalający | Niezadowalający | Zły | Brak danych",
        "opis_drzwi": "Opis drzwi wejściowych (antywłamaniowe/standard) i drzwi wewnętrznych z ościeżnicami.",
        "stan_elektryka": "Dobry | Zadowalający | Niezadowalający | Zły | Brak danych",
        "opis_elektryka": "Opis instalacji elektrycznej (miedziana/aluminiowa, rozdzielnica, RCD, gniazda, oświetlenie).",
        "stan_wod_kan_co": "Dobry | Zadowalający | Niezadowalający | Zły | Brak danych",
        "opis_wod_kan_co": "Opis pionów, podejść wod-kan, grzejników, zaworów termostatycznych i ewentualnych wycieków.",
        "stan_wentylacja_wilgoc": "Dobry | Zadowalający | Niezadowalający | Zły | Brak danych",
        "opis_wentylacja_wilgoc": "Opis ciągu wentylacyjnego w kuchni i łazience, oznak wilgoci, pleśni lub mostków termicznych.",
        "stan_kuchnia_lazienka": "Dobry | Zadowalający | Niezadowalający | Zły | Brak danych",
        "opis_kuchnia_lazienka": "Opis zabudowy kuchennej, AGD, płytek, armatury, wanny/prysznica, szczelności silikonów.",
        "stan_balkon_przynaleznosci": "Dobry | Zadowalający | Niezadowalający | Zły | Nie występuje | Brak danych",
        "opis_balkon_przynaleznosci": "Opis posadzki balkonu, balustrady, obróbek blacharskich, piwnicy / komórki lokatorskiej.",
        "stan_budynek_czesci_wspolne": "Dobry | Zadowalający | Niezadowalający | Zły | Brak danych",
        "opis_budynek_czesci_wspolne": "Opis elewacji, termomodernizacji, klatki schodowej, windy, domofonu, parkingu pod blokiem.",
        "liczniki_i_klucze": "Informacje o licznikach (prąd, woda zimna/ciepła, gaz, ciepłomierz) oraz kluczach/pilotach lub [do uzupełnienia przy przekazaniu].",
        "usterki": [
            {
                "lokalizacja": "np. Łazienka / Salon – okno balkonowe",
                "opis": "Konkretny opis usterki lub elementu do poprawy/odświeżenia",
                "pilnosc": "Pilne (przed zamieszkaniem) | Zalecane (odświeżenie) | Kosmetyczne / Opcjonalne",
                "uwaga_naprawcza": "Zalecany sposób usunięcia lub wpływ na budżet / odbiór",
            }
        ],
        "szacowany_naklad_prac": "Krótkie podsumowanie: czy mieszkanie jest gotowe do zamieszkania od zaraz, wymaga lekkiego odświeżenia czy remontu oraz jakie są główne pozycje.",
        "ocena_ogolna_techniczna": "np. dobry (gotowe do zamieszkania) / zadowalający (do odświeżenia) / wymagający remontu",
        "walory_lokalizacji_podsumowanie": "2–3 zdania podsumowujące atrakcyjność położenia mieszkania dla przyszłego nabywcy lub najemcy.",
        "komunikacja_i_dojazd": "Konkretny opis komunikacji miejskiej (autobusy, tramwaje, kolej), dróg wyjazdowych (np. DTŚ, A1, A4) i czasu dojazdu do centrum.",
        "sklepy_i_uslugi": "Sklepy spożywcze, dyskonty, apteki, przychodnie, punkty usługowe, restauracje i galerie w najbliższej okolicy.",
        "edukacja_i_rodzina": "Żłobki, przedszkola, szkoły podstawowe/średnie, uczelnie, place zabaw w pobliżu.",
        "zielen_i_rekreacja": "Parki, skwery, ścieżki rowerowe, tereny spacerowe, baseny, siłownie i obiekty sportowe w sąsiedztwie.",
        "charakter_okolicy_i_potencjal": "Spokój/dynamika dzielnicy, bezpieczeństwo, parkingi, profil mieszkańców oraz potencjał inwestycyjny / na wynajem / odsprzedaż.",
        "oferta_tytul": "Chwytliwy, konkretny tytuł ogłoszenia sprzedaży (max 95 znaków, np. 'Słoneczne 3 pokoje 64 m² z balkonem i pięknym widokiem – Gliwice, ul. Ordona')",
        "oferta_lead": "2–3 zdania otwierające ogłoszenie, które od razu budują emocję i wskazują główną wartość lokalu.",
        "oferta_atuty": [
            "Konkretny atut 1 (np. Funkcjonalny układ 3 niezależnych pokoi + osobna widna kuchnia)",
            "Konkretny atut 2 (np. Balkon od strony południowej z otwartym widokiem na osiedle)",
            "Konkretny atut 3 (np. Świetna lokalizacja – pełna infrastruktura, szkoły i tereny zielone w zasięgu spaceru)",
        ],
        "oferta_opis_sprzedazowy": "Kompletny, angażujący, profesjonalny opis oferty sprzedaży (3–4 akapity) gotowy do skopiowania na Otodom/OLX lub do AgentOS: opisujący wnętrze, standard, stan techniczny w uczciwy i atrakcyjny sposób, walory lokalizacji oraz zachętę do kontaktu/prezentacji.",
        "rekomendacja_odbioru": "1–2 zdania podsumowujące odbiór techniczny i gotowość nieruchomości do przekazania / wystawienia na sprzedaż.",
    }

    prompt = f"""Jesteś doświadczonym inżynierem odbiorów technicznych mieszkań oraz ekspertem rynku nieruchomości (pośrednik / doradca sprzedaży).
Twoim zadaniem jest przeanalizowanie wszystkich dostarczonych materiałów (notatka z oględzin, transkrypcja, zdjęcia mieszkania, załączniki PDF/XLSX/DOCX oraz automatycznie pobrany kontekst lokalizacji) i zwrócenie WYŁĄCZNIE jednego obiektu JSON zgodnego ze schematem poniżej.

DANE PODSTAWOWE Z FORMULARZA:
{chr(10).join(info_lines)}
{extra_block}
WYKAZ ZAŁĄCZONYCH PLIKÓW ŹRÓDŁOWYCH:
{manifest_text}
{photos_hint}{location_block}
ZASADY KRYTYCZNE:
1. Zwróć WYŁĄCZNIE czysty, poprawny JSON (bez bloków ```json i bez komentarzy).
2. Dla danych technicznych i liczbowych lokalu (metraż, piętro, czynsz, KW, rok budowy) NIGDY nie zmyślaj liczb nieobecnych w materiałach — jeśli brak konkretnej wartości, wpisz `[do uzupełnienia]`.
3. W sekcji **Walory położenia nieruchomości** (`walory_lokalizacji_podsumowanie`, `komunikacja_i_dojazd`, `sklepy_i_uslugi`, `edukacja_i_rodzina`, `zielen_i_rekreacja`, `charakter_okolicy_i_potencjal`) OBOWIĄZKOWO opisz realne, konkretne atuty lokalizacji wynikające z adresu mieszkania i dostarczonego kontekstu lokalizacyjnego!
4. W sekcji **Szkic oferty sprzedaży** (`oferta_tytul`, `oferta_lead`, `oferta_atuty`, `oferta_opis_sprzedazowy`) stwórz gotowy, nowoczesny, profesjonalny tekst ofertowy, który agent nieruchomości może jednym kliknięciem przenieść do AgentOS lub opublikować na portalach. Nie zmyślaj parametrów technicznych, których nie ma w materiałach, ale pięknie wyeksponuj wszystko, co wynika z oględzin, zdjęć i położenia.
5. Jeśli załączono zdjęcia mieszkania, opisz dokładnie widoczne na nich wykończenie, meble, podłogi, okna, światło oraz ewentualne mankamenty w polach `opis_mieszkania`, `pomieszczenia` i `opis_*`.
6. Pisz naturalną, profesjonalną polszczyzną.

WYMAGANY SCHEMAT JSON:
{json.dumps(schema_example, ensure_ascii=False, indent=2)}

--- BIEŻĄCA NOTATKA Z OGLĘDZIN MIESZKANIA ---
Tytuł notatki: {note.get("title") or "Bez tytułu"}
Data utworzenia: {created_at_str}

Treść notatki:
{note.get("content") or "(brak treści)"}
"""
    if note.get("raw_transcript"):
        prompt += f"\n\n--- SUROWA TRANSKRYPCJA Z OGLĘDZIN ---\n{note.get('raw_transcript')[:30000]}\n"

    return prompt


def render_apartment_handover_protocol(
    data: Dict[str, Any],
    *,
    protocol_number: str = "",
    property_address: str = "",
    cover_photo_url: str = "",
    inspector_name: str = "",
    license_number: str = "",
    inspection_date: str = "",
    apartment_photos: Optional[List[Dict[str, str]]] = None,
    used_sources_meta: Optional[List[Dict[str, Any]]] = None,
) -> str:
    """
    Deterministyczny, atrakcyjny renderer protokołu odbioru / przeglądu technicznego mieszkania.
    Zawiera od razu:
      - okładkę z głównym zdjęciem mieszkania,
      - wizytówkę parametrów lokalu,
      - opis mieszkania i rozkład pomieszczeń,
      - osadzone zrzuty i zdjęcia mieszkania z oględzin,
      - szczegółową ocenę stanu technicznego (10 obszarów) + wykaz usterek,
      - automatycznie dopisane walory położenia nieruchomości,
      - gotowy szkic oferty sprzedaży nieruchomości (do 1-klikowego przeniesienia do AgentOS).
    """
    d = data if isinstance(data, dict) else {}

    num_proto = _clean_cell(protocol_number or d.get("numer_protokolu"))
    addr_from_form = (property_address or "").strip()
    addr_from_ai = str(d.get("adres_mieszkania") or "").strip()
    resolved_address = _clean_cell(addr_from_form or addr_from_ai)
    date_pl = _format_polish_date(inspection_date)
    insp_name = _clean_prose(inspector_name or d.get("kontrolujacy_imie_nazwisko"))
    lic_str = _clean_prose(license_number, "—")
    miejscowosc = _clean_prose(
        d.get("miejscowosc")
        if d.get("miejscowosc") and str(d.get("miejscowosc")).strip() != "[do uzupełnienia]"
        else _extract_city_from_address(resolved_address)
    )

    photos_list = [p for p in (apartment_photos or []) if isinstance(p, dict) and (p.get("url") or "").strip()]
    effective_cover = (cover_photo_url or "").strip()
    if not effective_cover and photos_list:
        effective_cover = photos_list[0]["url"].strip()

    cover_cell = (
        f"![{resolved_address}]({effective_cover})"
        if effective_cover
        else "[do uzupełnienia]"
    )

    lines: List[str] = [
        "# PROTOKÓŁ ODBIORU I PRZEGLĄDU TECHNICZNEGO MIESZKANIA",
        "*(karta stanu technicznego, dokumentacja fotograficzna, walory położenia oraz gotowy szkic oferty sprzedaży)*",
        "",
        "| | |",
        "| :--- | :--- |",
        f"| **Numer protokołu** | {num_proto} |",
        f"| **Adres / nazwa obiektu** | {resolved_address} |",
        f"| **Zdjęcie tytułowe obiektu** | {cover_cell} |",
        "",
        "## 1. WIZYTÓWKA MIESZKANIA I PARAMETRY KLUCZOWE",
        "",
        "| Parametr lokalu | Wartość / Charakterystyka |",
        "| :--- | :--- |",
        f"| **Adres nieruchomości** | {_clean_cell(addr_from_ai or addr_from_form)} |",
        f"| **Dzielnica / Osiedle** | {_clean_cell(d.get('dzielnica_osiedle'))} |",
        f"| **Powierzchnia użytkowa** | {_clean_cell(d.get('powierzchnia_uzytkowa'))} |",
        f"| **Liczba pokoi i układ** | {_clean_cell(d.get('liczba_pokoi'))} |",
        f"| **Piętro / Winda** | {_clean_cell(d.get('pietro_i_winda'))} |",
        f"| **Rok budowy i technologia** | {_clean_cell(d.get('rok_budowy_technologia'))} |",
        f"| **Ogrzewanie i ciepła woda** | {_clean_cell(d.get('ogrzewanie_ciepla_woda'))} |",
        f"| **Ekspozycja okien** | {_clean_cell(d.get('ekspozycja_okien'))} |",
        f"| **Standard wykończenia** | {_clean_cell(d.get('standard_wykonczenia'))} |",
        f"| **Balkon / Loggia / Przynależności** | {_clean_cell(d.get('balkon_przynaleznosci'))} |",
        f"| **Forma własności / KW** | {_clean_cell(d.get('forma_wlasnosci_kw'))} |",
        f"| **Czynsz administracyjny** | {_clean_cell(d.get('czynsz_administracyjny'))} |",
        f"| **Cel przeglądu / Cena** | {_clean_cell(d.get('cel_ogledzin_lub_cena'), 'Odbiór techniczny / przygotowanie oferty sprzedaży')} |",
        f"| **Data oględzin** | {date_pl} |",
        "",
        "## 2. OPIS MIESZKANIA I ROZKŁAD POMIESZCZEŃ",
        "",
        _clean_prose(d.get("opis_mieszkania"), "Opis mieszkania do uzupełnienia na podstawie oględzin."),
        "",
    ]

    rooms = d.get("pomieszczenia") if isinstance(d.get("pomieszczenia"), list) else []
    valid_rooms = [r for r in rooms if isinstance(r, dict) and (r.get("nazwa") or r.get("opis"))]
    if valid_rooms:
        lines.extend(
            [
                "| Pomieszczenie | Metraż (szac.) | Wykończenie, wyposażenie i wrażenia z oględzin |",
                "| :--- | :--- | :--- |",
            ]
        )
        for r in valid_rooms:
            lines.append(
                f"| **{_clean_cell(r.get('nazwa'))}** | {_clean_cell(r.get('metraz'), '—')} | {_clean_cell(r.get('opis'))} |"
            )
        lines.append("")

    # Sekcja 3: Zrzuty i zdjęcia mieszkania bezpośrednio w protokole
    lines.extend(
        [
            "## 3. ZDJĘCIA I ZRZUTY MIESZKANIA Z OGLĘDZIN",
            "",
        ]
    )
    if photos_list:
        lines.append(
            f"*Dokumentacja wizualna lokalu ({len(photos_list)} "
            f"{'zdjęcie' if len(photos_list) == 1 else ('zdjęcia' if len(photos_list) < 5 else 'zdjęć')}) "
            "pobrana automatycznie z materiałów z przeglądu — pełna wersja do druku znajduje się także w galerii A4 na końcu dokumentu.*"
        )
        lines.append("")
        # Pokaż do 8 kluczowych zdjęć w estetycznych parach / wierszach
        display_photos = photos_list[:8]
        for idx, ph in enumerate(display_photos, start=1):
            cap = _clean_prose(ph.get("caption"), f"Zdjęcie mieszkania {idx}")
            cap_safe = cap.replace("[", "(").replace("]", ")")
            lines.append(f"![Fot. {idx}: {cap_safe}]({ph['url'].strip()})")
            lines.append(f"*Fot. {idx}: {cap_safe}*")
            lines.append("")
        if len(photos_list) > 8:
            lines.append(
                f"*Pozostałe zdjęcia ({len(photos_list) - 8}) zostały dołączone automatycznie do galerii fotograficznej A4 na końcu protokołu.*"
            )
            lines.append("")
    else:
        lines.append(
            "*Brak załączonych zdjęć mieszkania. Dodaj zdjęcia lub wytnij kadry z nagrania wideo w prawym panelu — zostaną automatycznie umieszczone w galerii A4 oraz na stronie tytułowej.*"
        )
        lines.append("")

    # Sekcja 4: Szczegółowa ocena stanu technicznego lokalu
    lines.extend(
        [
            "## 4. SZCZEGÓŁOWA OCENA STANU TECHNICZNEGO LOKALU",
            "",
            "| Element / Instalacja lokalu | Ocena stanu | Szczegółowy opis techniczny i obserwacje |",
            "| :--- | :--- | :--- |",
        ]
    )
    for label, state_key, desc_key in APARTMENT_ELEMENT_ROWS:
        state_val = _normalize_tech_state(d.get(state_key))
        desc_val = _clean_cell(d.get(desc_key), "Brak uwag / nie stwierdzono widocznych nieprawidłowości.")
        lines.append(f"| **{label}** | {state_val} | {desc_val} |")

    lines.extend(
        [
            "",
            "*Skala ocen stanu technicznego: Dobry / Zadowalający / Niezadowalający / Zły / Nie występuje / Brak danych.*",
            "",
            f"- **Stan liczników i przekazane klucze:** {_clean_prose(d.get('liczniki_i_klucze'), '[do uzupełnienia przy przekazaniu lokalu]')}",
            f"- **Ogólna ocena techniczna lokalu:** **{_clean_prose(d.get('ocena_ogolna_techniczna'), 'zadowalający')}**",
            f"- **Szacowany nakład prac przed zamieszkaniem / sprzedażą:** {_clean_prose(d.get('szacowany_naklad_prac'), 'Do określenia indywidualnie wg preferencji kupującego.')}",
            "",
            "## 5. WYKAZ STWIERDZONYCH USTEREK I PRAC DO WYKONANIA",
            "",
            "| Lp. | Pomieszczenie / Element | Charakterystyka usterki lub uwagi | Priorytet | Uwaga naprawcza / wpływ na odbiór |",
            "| :---: | :--- | :--- | :--- | :--- |",
        ]
    )

    defects = d.get("usterki") if isinstance(d.get("usterki"), list) else []
    valid_defects = [u for u in defects if isinstance(u, dict) and (u.get("opis") or u.get("lokalizacja"))]
    if valid_defects:
        for idx, u in enumerate(valid_defects, start=1):
            lines.append(
                f"| {idx} | {_clean_cell(u.get('lokalizacja'))} | {_clean_cell(u.get('opis'))} "
                f"| {_clean_cell(u.get('pilnosc'), 'Zalecane (odświeżenie)')} "
                f"| {_clean_cell(u.get('uwaga_naprawcza') or u.get('technologia_naprawy'), 'Do uwzględnienia przy odbiorze / odświeżeniu')} |"
            )
    else:
        lines.append(
            "| 1 | Cały lokal | Nie stwierdzono istotnych usterek technicznych zagrażających użytkowaniu. | — | Lokal gotowy do dalszych prac lub zamieszkania |"
        )

    # Sekcja 6: Automatyczne walory położenia nieruchomości
    lines.extend(
        [
            "",
            "## 6. WALORY POŁOŻENIA NIERUCHOMOŚCI (AUTOMATYCZNA ANALIZA LOKALIZACJI)",
            "",
            f"> {_clean_prose(d.get('walory_lokalizacji_podsumowanie'), 'Atrakcyjna lokalizacja mieszkaniowa zapewniająca wygodny dostęp do miejskiej infrastruktury.')}",
            "",
            f"- **Komunikacja i dojazd:** {_clean_prose(d.get('komunikacja_i_dojazd'))}",
            f"- **Sklepy, punkty usługowe i gastronomia:** {_clean_prose(d.get('sklepy_i_uslugi'))}",
            f"- **Szkoły, przedszkola i udogodnienia dla rodzin:** {_clean_prose(d.get('edukacja_i_rodzina'))}",
            f"- **Tereny zielone, parki i rekreacja:** {_clean_prose(d.get('zielen_i_rekreacja'))}",
            f"- **Charakter okolicy i potencjał rynkowy:** {_clean_prose(d.get('charakter_okolicy_i_potencjal'))}",
            "",
            "## 7. GOTOWY SZKIC OFERTY SPRZEDAŻY NIERUCHOMOŚCI (DO AGENTOS / PORTALI)",
            "",
            f"### {_clean_prose(d.get('oferta_tytul'), f'Mieszkanie na sprzedaż – {resolved_address}')}",
            "",
            _clean_prose(d.get("oferta_lead"), _clean_prose(d.get("opis_mieszkania"))),
            "",
            "**Najważniejsze atuty nieruchomości:**",
            "",
        ]
    )

    atuty = d.get("oferta_atuty") if isinstance(d.get("oferta_atuty"), list) else []
    clean_atuty = [str(a).strip() for a in atuty if str(a or "").strip()]
    if clean_atuty:
        for item in clean_atuty:
            lines.append(f"- {item}")
    else:
        lines.append(f"- Sprawdzony stan techniczny lokalu potwierdzony przeglądem z dnia {date_pl}")
        lines.append(f"- Atrakcyjna lokalizacja: {resolved_address}")

    lines.extend(
        [
            "",
            _clean_prose(d.get("oferta_opis_sprzedazowy"), _clean_prose(d.get("opis_mieszkania"))),
            "",
            "## 8. PODSUMOWANIE ODBIORU I PODPISY",
            "",
            f"- **Rekomendacja końcowa:** {_clean_prose(d.get('rekomendacja_odbioru'), 'Lokal został sprawdzony technicznie i posiada kompletny zestaw danych gotowy do przekazania lub publikacji oferty sprzedaży.')}",
            f"- **Osoba przeprowadzająca przegląd / doradca:** {insp_name}" + (f" ({lic_str})" if lic_str != "—" else ""),
            f"- **Uczestnicy oględzin:** {_clean_prose(d.get('uczestnicy_odbioru'), '[do uzupełnienia]')}",
            f"- **Miejscowość i data:** {miejscowosc}, {date_pl}",
            "",
            "| Osoba przeprowadzająca przegląd / Doradca | Właściciel / Kupujący / Strona przekazująca |",
            "| :---: | :---: |",
            "| <br><br>......................................................<br>*(podpis)* | <br><br>......................................................<br>*(podpis)* |",
        ]
    )

    # Informacja o wykorzystanych źródłach, jeśli były
    if used_sources_meta:
        src_names = [str(s.get("name") or "").strip() for s in used_sources_meta if s.get("name")]
        if src_names:
            lines.extend(["", "---", f"*Materiały uwzględnione w analizie: {', '.join(src_names)}.*"])

    return "\n".join(lines).strip()


