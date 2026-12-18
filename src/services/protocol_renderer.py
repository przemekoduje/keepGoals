from __future__ import annotations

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
