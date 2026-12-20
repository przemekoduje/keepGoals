from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List

INSPECTION_PROTOCOLS: Dict[str, Dict[str, str]] = {
    "annual_building_inspection": {
        "id": "annual_building_inspection",
        "label": "Roczny przegląd budowlany",
        "short_label": "Roczny budowlany",
        "legal_basis": "art. 62 ust. 1 pkt 1 lit. a–b ustawy z dnia 7 lipca 1994 r. – Prawo budowlane",
        "cycle": "roczny",
        "role_persona": (
            "Jesteś doświadczonym polskim inżynierem budownictwa z uprawnieniami konstrukcyjno-budowlanymi "
            "i przynależnością do OIIB, sporządzającym formalny roczny protokół okresowej kontroli stanu technicznego obiektu budowlanego."
        ),
        "license_label": "Nr uprawnień budowlanych / OIIB",
        "domain_rules": (
            "Skup się na elementach budynku narażonych na szkodliwe wpływy atmosferyczne i niszczące działania czynników "
            "występujących podczas użytkowania (dach, pokrycie, obróbki blacharskie, rynny, rury spustowe, elewacja, tynki, "
            "balkony/loggie/balustrady, stolarka zewnętrzna, cokoły, opaska, odwodnienie) oraz instalacjach służących ochronie środowiska. "
            "W punkcie dot. instalacji gazowej i przewodów kominowych zaznacz, czy załączono odrębne protokoły branżowe."
        ),
        "statutory_structure": """# PROTOKÓŁ OKRESOWEJ KONTROLI ROCZNEJ STANU TECHNICZNEGO OBIEKTU BUDOWLANEGO
*(przeprowadzonej na podstawie art. 62 ust. 1 pkt 1 ustawy z dnia 7 lipca 1994 r. – Prawo budowlane)*

## 1. Dane identyfikacyjne obiektu budowlanego
(Tabela Markdown: Nazwa/rodzaj obiektu, Adres lokalizacji, Właściciel / Zarządca, Nr działki / KW, Rok budowy, Liczba kondygnacji, Konstrukcja, Powierzchnia użytkowa / zabudowy — dane pobierz ze źródeł; brakujące oznacz `[do uzupełnienia]`).

## 2. Podstawa prawna, data i zakres kontroli
(Podstawa prawna art. 62 ust. 1 pkt 1 PB, data przeprowadzenia kontroli, warunki pogodowe jeśli podano, osoby uczestniczące, zakres kontroli).

## 3. Dane osoby przeprowadzającej kontrolę
(Imię i nazwisko, nr uprawnień budowlanych, specjalność, przynależność do OIIB).

## 4. Realizacja zaleceń z poprzedniego protokołu kontroli
(Jeśli załączono poprzedni protokół — wypisz zalecenia z poprzedniej kontroli oraz status ich realizacji na podstawie bieżących oględzin; jeśli brak — wpisz `[brak poprzedniego protokołu / do weryfikacji]`).

## 5. Ocena stanu technicznego elementów budynku narażonych na wpływy atmosferyczne (art. 62 ust. 1 pkt 1 lit. a)
(Tabela Markdown: `Element obiektu | Ocena stanu (Dobry / Zadowalający / Niezadowalający / Awaryjny / Nie dotyczy) | Opis stanu i stwierdzone nieprawidłowości` — fundamenty i cokoły, ściany zewnętrzne i elewacja, dach i pokrycie dachowe, obróbki blacharskie, rynny i rury spustowe, kominy ponad dachem, balkony/tarasy/balustrady, stolarka okienna i drzwiowa zewnętrzna, schody zewnętrzne, opaska i odwodnienie terenu, części wspólne).

## 6. Ocena instalacji i urządzeń służących ochronie środowiska (art. 62 ust. 1 pkt 1 lit. b)
(Odprowadzanie ścieków/kanalizacja, gospodarka odpadami, odwodnienie deszczowe, szczelność zbiorników, źródło ciepła).

## 7. Instalacje gazowe oraz przewody kominowe (art. 62 ust. 1 pkt 1 lit. c — informacja o odrębnych kontrolach)
(Ocena wizualna dostępnych elementów oraz adnotacja o wymagalności/ważności odrębnego protokołu kominiarskiego i szczelności instalacji gazowej).

## 8. Zestawienie stwierdzonych usterek i nieprawidłowości
(Tabela Markdown: `Lp. | Lokalizacja / Element | Opis usterki | Pilność (Krytyczna / Pilna / Planowa) | Zalecany sposób usunięcia | Zalecany termin`).

## 9. Wnioski i zalecenia pokontrolne
(Numerowana lista prac konserwacyjnych i naprawczych z podziałem na pilne i planowe oraz terminami).

## 10. Orzeczenie o stanie technicznym i przydatności obiektu do użytkowania
(Jednoznaczne formalne orzeczenie zgodne z Prawem budowlanym + termin kolejnej kontroli rocznej).

## 11. Wykaz analizowanych dokumentów i dokumentacji fotograficznej
(Lista źródeł: poprzednie protokoły, projekty PDF, zdjęcia z inspekcji i dodatkowe).

## 12. Podpisy i pieczęcie
(Osoba kontrolująca + pieczęć/nr uprawnień, Właściciel/Zarządca, data sporządzenia).""",
    },
    "five_year_building_inspection": {
        "id": "five_year_building_inspection",
        "label": "5-letni przegląd budowlany",
        "short_label": "5-letni budowlany",
        "legal_basis": "art. 62 ust. 1 pkt 2 ustawy z dnia 7 lipca 1994 r. – Prawo budowlane",
        "cycle": "5-letni",
        "role_persona": (
            "Jesteś doświadczonym polskim inżynierem budownictwa z uprawnieniami konstrukcyjno-budowlanymi bez ograniczeń "
            "i członkiem OIIB, sporządzającym szczegółowy 5-letni protokół okresowej kontroli stanu technicznego, "
            "przydatności do użytkowania oraz estetyki obiektu budowlanego i jego otoczenia."
        ),
        "license_label": "Nr uprawnień budowlanych / OIIB",
        "domain_rules": (
            "Kontrola 5-letnia jest głębsza niż roczna: MUSI zawierać szczegółową ocenę elementów konstrukcyjnych nośnych "
            "(fundamenty, ściany konstrukcyjne, stropy, klatki schodowe, więźba/konstrukcja dachu, rysy, ugięcia, korozja zbrojenia/biologiczna), "
            "izolacji przeciwwilgociowych i termicznych, przegród wewnętrznych, stolarki oraz OBOWIĄZKOWĄ ocenę estetyki obiektu budowlanego "
            "i jego otoczenia (teren, ogrodzenie, dojścia, zieleń, mała architektura). Zaznacz relację do odrębnego 5-letniego protokołu "
            "badań instalacji elektrycznej i piorunochronnej."
        ),
        "statutory_structure": """# PROTOKÓŁ OKRESOWEJ KONTROLI PIĘCIOLETNIEJ STANU TECHNICZNEGO I PRZYDATNOŚCI DO UŻYTKOWANIA OBIEKTU BUDOWLANEGO
*(przeprowadzonej na podstawie art. 62 ust. 1 pkt 2 ustawy z dnia 7 lipca 1994 r. – Prawo budowlane)*

## 1. Dane identyfikacyjne i charakterystyka techniczna obiektu
(Tabela Markdown: Nazwa/funkcja obiektu, Adres, Właściciel/Zarządca, Nr działki/KW, Rok budowy, Liczba kondygnacji, Technologia i układ konstrukcyjny, Powierzchnia zabudowy i użytkowa, Kubatura — brakujące oznacz `[do uzupełnienia]`).

## 2. Podstawa prawna, cel, data i metodologia kontroli 5-letniej
(Art. 62 ust. 1 pkt 2 PB, zakres oględzin konstrukcyjno-budowlanych, data kontroli, uczestnicy).

## 3. Dane osoby przeprowadzającej kontrolę
(Imię i nazwisko, specjalność i nr uprawnień budowlanych, przynależność do OIIB).

## 4. Analiza poprzedniego protokołu 5-letniego oraz przeglądów rocznych
(Realizacja wcześniejszych zaleceń pokontrolnych, dynamika zmian stanu technicznego w okresie 5 lat — na podstawie załączonych protokołów lub adnotacja `[do uzupełnienia]`).

## 5. Szczegółowa ocena konstrukcji nośnej i elementów budowlanych
(Tabela Markdown: `Element konstrukcyjny / budowlany | Stan techniczny (Dobry / Zadowalający / Średni / Niezadowalający / Awaryjny) | Stopień zużycia / Opis techniczny i nieprawidłowości` — fundamenty i ściany piwnic, izolacje przeciwwilgociowe, ściany konstrukcyjne i działowe, stropy i nadproża, klatki schodowe i biegi, konstrukcja dachu / więźba, pokrycie dachowe i odwodnienie, elewacja i ocieplenie, balkony/loggie/tarasy, stolarka okienna i drzwiowa, podłogi i tynki wewnętrzne).

## 6. Ocena estetyki obiektu budowlanego oraz jego otoczenia
(Wygląd elewacji, spójność kolorystyczna, czystość i stan części wspólnych, dojścia i dojazdy, chodniki, ogrodzenie, oświetlenie terenu, zieleń, altana śmietnikowa, mała architektura).

## 7. Instalacje sanitarne, grzewcze, wentylacyjne i ochrony środowiska (ocena ogólnobudowlana)
(Stan wizualny instalacji wod-kan, CO, CWU, wentylacji, ochrony środowiska oraz adnotacja o wymaganym odrębnym 5-letnim protokole instalacji elektrycznej i piorunochronnej).

## 8. Zestawienie stwierdzonych uszkodzeń, usterek i zagrożeń
(Tabela Markdown: `Lp. | Lokalizacja / Element | Charakterystyka usterki | Kategoria pilności (Natychmiastowa / Pilna / Planowa 1–5 lat) | Zalecana technologia naprawy | Termin`).

## 9. Plan remontów, konserwacji i zaleceń pokontrolnych na kolejny okres 5-letni
(Podział na: prace pilne zabezpieczające, prace naprawcze w ciągu 12 miesięcy, prace planowe w perspektywie 5 lat).

## 10. Orzeczenie o stanie technicznym i przydatności obiektu do użytkowania
(Formalne orzeczenie inżynierskie wraz ze wskazaniem daty kolejnej kontroli 5-letniej i rocznej).

## 11. Wykaz analizowanej dokumentacji, projektów i dokumentacji fotograficznej
(Lista przeanalizowanych załączników i zdjęć).

## 12. Podpisy i pieczęcie
(Inspektor z uprawnieniami + pieczęć, Właściciel/Zarządca, data).""",
    },
    "gas_installation_inspection": {
        "id": "gas_installation_inspection",
        "label": "Przegląd szczelności instalacji gazowej",
        "short_label": "Gazowy (szczelność)",
        "legal_basis": "art. 62 ust. 1 pkt 1 lit. c ustawy z dnia 7 lipca 1994 r. – Prawo budowlane",
        "cycle": "roczny",
        "role_persona": (
            "Jesteś doświadczonym polskim specjalistą z uprawnieniami gazowymi SEP G3 (D i E z pomiarami) / "
            "uprawnieniami instalacyjnymi sanitarnymi, sporządzającym formalny protokół z okresowej kontroli szczelności instalacji gazowej."
        ),
        "license_label": "Nr świadectwa kwalifikacyjnego SEP G3 (D/E) lub uprawnień",
        "domain_rules": (
            "KRYTYCZNA ZASADA BEZPIECZEŃSTWA: NIGDY nie wymyślaj wyników pomiaru szczelności, stężeń gazu (ppm / % DGW), "
            "numeru seryjnego detektora ani daty jego kalibracji! Wpisuj wyłącznie dane zawarte w notatce, transkrypcji, "
            "zdjęciach lub załącznikach, a brakujące wartości oznaczaj jako `[do uzupełnienia]`. "
            "Obowiązkowo uwzględnij: stan kurka głównego i dostęp do niego, przebieg przewodów (korozja, mocowania, szczelność połączeń gwintowanych/spawanych), "
            "gazomierz i zawory odcinające, podłączenie odbiorników gazowych (kocioł, kuchenka, podgrzewacz), oraz ocenę wentylacji nawiewno-wywiewnej pomieszczeń z odbiornikami gazu."
        ),
        "statutory_structure": """# PROTOKÓŁ Z OKRESOWEJ KONTROLI SZCZELNOŚCI INSTALACJI GAZOWEJ
*(przeprowadzonej na podstawie art. 62 ust. 1 pkt 1 lit. c ustawy z dnia 7 lipca 1994 r. – Prawo budowlane)*

## 1. Dane identyfikacyjne obiektu / lokalu
(Tabela Markdown: Adres obiektu / nr lokalu, Właściciel / Zarządca / Lokator, Rodzaj gazu [ziemny GZ-50 / GZ-41,5 / LPG], Data kontroli).

## 2. Dane osoby przeprowadzającej kontrolę oraz przyrządu pomiarowego
(Tabela Markdown: Imię i nazwisko kontrolującego, Nr świadectwa kwalifikacyjnego SEP G3 / uprawnień i data ważności, Model i nr seryjny detektora gazu, Nr i data ważności świadectwa wzorcowania / kalibracji).

## 3. Wykaz kontrolowanych elementów i odbiorników instalacji gazowej
(Tabela Markdown: `Lp. | Element / Punkt kontrolny / Odbiornik | Stan techniczny i prowadzenie | Wynik badania szczelności (Szczelna / Nieszczelność / Nie dotyczy) | Uwagi` — kurek główny i szafka gazowa, przewód zasilający i piony, gazomierz i połączenia przy gazomierzu, przewody rozprowadzające i mocowania, zawory odcinające przy odbiornikach, kuchenka gazowa / płyta, kocioł gazowy CO / CWU, podgrzewacz wody, przewody elastyczne z atestem).

## 4. Kontrola warunków bezpieczeństwa i wentylacji pomieszczeń z urządzeniami gazowymi
(Ocena kubatury/pomieszczeń, obecności i drożności kratek wywiewnych, dopływu powietrza nawiewnego — np. podcięcia drzwi / nawiewniki, obecności czujnika gazu/czadu, braku niedozwolonych podłączeń np. okapu mechanicznego w jednym pomieszczeniu z kotłem z otwartą komorą).

## 5. Realizacja zaleceń z poprzedniego protokołu gazowego
(Porównanie z załączonym poprzednim protokołem lub adnotacja `[brak poprzedniego protokołu / do weryfikacji]`).

## 6. Wykaz stwierdzonych nieszczelności i nieprawidłowości
(Tabela Markdown: `Lp. | Lokalizacja | Opis nieszczelności / usterki | Zagrożenie (Odcięcie gazu natychmiast / Pilne / Planowe) | Zalecenia naprawcze`).

## 7. Orzeczenie końcowe o przydatności instalacji gazowej do dalszej eksploatacji
(Jednoznaczne orzeczenie: instalacja gazowa **jest szczelna i nadaje się do dalszej bezpiecznej eksploatacji** / **nie nadaje się — wymaga natychmiastowego usunięcia nieszczelności** + data kolejnej kontroli za 12 miesięcy).

## 8. Wykaz załączników i dokumentacji fotograficznej
(Lista przeanalizowanych plików i zdjęć).

## 9. Podpisy
(Osoba kontrolująca z nr uprawnień SEP G3, Właściciel / Użytkownik lokalu, data).""",
    },
    "chimney_inspection": {
        "id": "chimney_inspection",
        "label": "Przegląd kominiarski",
        "short_label": "Kominiarski",
        "legal_basis": "art. 62 ust. 1 pkt 1 lit. c ustawy z dnia 7 lipca 1994 r. – Prawo budowlane",
        "cycle": "roczny",
        "role_persona": (
            "Jesteś doświadczonym polskim Mistrzem Kominiarskim (uprawnionym zgodnie z art. 62 ust. 6 Prawa budowlanego), "
            "sporządzającym formalny protokół z okresowej kontroli przewodów kominowych (dymowych, spalinowych i wentylacyjnych)."
        ),
        "license_label": "Nr dyplomu Mistrza Kominiarskiego / uprawnień",
        "domain_rules": (
            "KRYTYCZNA ZASADA: NIGDY nie zmyślaj wyników pomiaru ciągu kominowego (m/s, Pa), wymiarów przewodów ani numeru "
            "świadectwa kalibracji anemometru/ciągomierza — wpisuj wyłącznie wartości z notatki/załączników, a brakujące oznacz `[do uzupełnienia]`. "
            "Obowiązkowo rozróżnij przewody: DYMOWE, SPALINOWE i WENTYLACYJNE. Sprawdź: drożność, szczelność, prawidłowość ciągu (brak ciągu wstecznego), "
            "prawidłowość podłączeń (1 urządzenie na 1 przewód dymowy/spalinowy), stan głowic kominowych ponad dachem, nasad, ław/stopni kominiarskich, "
            "drzwiczek wyczystnych oraz dopływ powietrza do spalania i wentylacji (nawiew)."
        ),
        "statutory_structure": """# PROTOKÓŁ Z OKRESOWEJ KONTROLI PRZEWODÓW KOMINOWYCH (DYMOWYCH, SPALINOWYCH I WENTYLACYJNYCH)
*(przeprowadzonej na podstawie art. 62 ust. 1 pkt 1 lit. c ustawy z dnia 7 lipca 1994 r. – Prawo budowlane)*

## 1. Dane identyfikacyjne obiektu / lokalu
(Tabela Markdown: Adres budynku / lokalu, Właściciel / Zarządca, Rodzaj budynku i ogrzewania, Data kontroli, Warunki atmosferyczne podczas pomiaru ciągu).

## 2. Dane osoby przeprowadzającej kontrolę oraz przyrządów pomiarowych
(Tabela Markdown: Imię i nazwisko, Tytuł i nr dyplomu Mistrza Kominiarskiego / uprawnień, Przyrząd pomiarowy [anemometr / ciągomierz / kamera kominowa] — model, nr seryjny, ważność kalibracji).

## 3. Zestawienie kontrolowanych przewodów kominowych
(Tabela Markdown: `Nr / Oznaczenie przewodu | Pomieszczenie | Rodzaj (Dymowy / Spalinowy / Wentylacyjny) | Podłączone urządzenie / kratka | Drożność | Ciąg [m/s lub ocena] | Szczelność i stan | Ocena końcowa`).

## 4. Ocena elementów towarzyszących i bezpieczeństwa pożarowego
(Stan kominów ponad dachem — tynk, czapa kominowa, obróbki; dostęp do kominów — wyłazy, ławy i stopnie kominiarskie; stan drzwiczek wyczystnych i rewizyjnych; nawiew powietrza do pomieszczeń — nawiewniki okienne, podcięcia drzwi, kratki transferowe; brak niedozwolonych podłączeń wentylatorów/okapów mechanicznych).

## 5. Realizacja zaleceń z poprzedniego protokołu kominiarskiego
(Porównanie z poprzednim protokołem lub adnotacja `[brak poprzedniego protokołu / do weryfikacji]`).

## 6. Stwierdzone nieprawidłowości i usterki
(Tabela Markdown: `Lp. | Przewód / Lokalizacja | Opis nieprawidłowości | Pilność (Zagrożenie zatruciem/pożarem – natychmiast / Pilne / Planowe) | Zalecenia i termin`).

## 7. Orzeczenie i wnioski pokontrolne
(Jednoznaczne orzeczenie o sprawności i dopuszczeniu przewodów kominowych i wentylacyjnych do dalszej eksploatacji + przypomnienie o częstotliwości czyszczenia przewodów zgodnie z rozp. MSWiA + termin kolejnej kontroli rocznej).

## 8. Szkic / odwołanie do rzutów i dokumentacji fotograficznej
(Wykaz załączonych rzutów, poprzednich szkiców kominowych i zdjęć).

## 9. Podpisy i pieczęć
(Mistrz Kominiarski + nr dyplomu i pieczęć, Właściciel / Zarządca, data).""",
    },
    "electrical_inspection": {
        "id": "electrical_inspection",
        "label": "Przegląd elektryczny i piorunochronny (5-letni)",
        "short_label": "Elektryczny (5-letni)",
        "legal_basis": "art. 62 ust. 1 pkt 2 ustawy z dnia 7 lipca 1994 r. – Prawo budowlane oraz norma PN-HD 60364-6",
        "cycle": "5-letni",
        "role_persona": (
            "Jesteś doświadczonym polskim inżynierem elektrykiem / pomiarowcem ze świadectwami kwalifikacyjnymi SEP G1 (E + D z pomiarami) "
            "oraz uprawnieniami budowlanymi w specjalności instalacyjnej elektrycznej, sporządzającym formalny 5-letni protokół "
            "z badania instalacji elektrycznej i piorunochronnej zgodnie z art. 62 ust. 1 pkt 2 PB i PN-HD 60364-6."
        ),
        "license_label": "Nr świadectw SEP G1 (E + D pomiary) / uprawnień",
        "domain_rules": (
            "ABSOLUTNA ZASADA BEZPIECZEŃSTWA POMIARÓW: NIGDY nie wymyślaj żadnych wartości liczbowych pomiarów "
            "(rezystancji izolacji Riso w MΩ, impedancji pętli zwarcia Zs w Ω, prądu/czasu zadziałania RCD w mA/ms, rezystancji uziemienia RE w Ω)! "
            "Jeśli konkretne wyniki pomiarów znajdują się w notatce, transkrypcji, na zdjęciach miernika lub w załączonych plikach (PDF/CSV/DOCX) — "
            "przenieś je dokładnie do odpowiednich tabel z zachowaniem jednostek i oceną Pozytywna/Negatywna. "
            "Jeśli wyników dla danego obwodu lub badania brak — wstaw wyraźnie `[do uzupełnienia]`. "
            "Uwzględnij: oględziny rozdzielnic i osprzętu, schemat/układ sieci (TN-S / TN-C-S / TN-C / TT), rezystancję izolacji, "
            "skuteczność ochrony przeciwporażeniowej (SWZ), badanie wyłączników RCD, ciągłość przewodów ochronnych PE oraz instalację odgromową/uziemienie."
        ),
        "statutory_structure": """# PROTOKÓŁ Z OKRESOWEGO BADANIA INSTALACJI ELEKTRYCZNEJ I PIORUNOCHRONNEJ (5-LETNI)
*(przeprowadzonego na podstawie art. 62 ust. 1 pkt 2 ustawy z dnia 7 lipca 1994 r. – Prawo budowlane oraz normy PN-HD 60364-6)*

## 1. Dane identyfikacyjne obiektu i instalacji
(Tabela Markdown: Nazwa i adres obiektu, Właściciel / Zarządca, Układ sieci zasilającej [TN-S / TN-C-S / TN-C / TT], Napięcie znamionowe [230/400 V 50 Hz], Zabezpieczenie główne / przedlicznikowe, Data badania, Warunki środowiskowe).

## 2. Dane osób wykonujących badania i sprawdzających oraz użytych przyrządów pomiarowych
(Tabela Markdown: Osoba wykonująca pomiary [SEP G1 E], Osoba sprawdzająca / dozór [SEP G1 D], Model i nr seryjny miernika wielofunkcyjnego, Nr i data ważności świadectwa wzorcowania).

## 3. Oględziny instalacji elektrycznej, rozdzielnic i osprzętu
(Tabela Markdown: `Element instalacji | Zakres oględzin | Ocena (Pozytywna / Negatywna / Nie dotyczy) | Uwagi` — złącze kablowe i WLZ, rozdzielnica główna i lokalowe, opisy obwodów i schemat, aparaty zabezpieczające i ograniczniki przepięć SPD, przewody i osprzęt [gniazda, łączniki, puszki], połączenia wyrównawcze główne i miejscowe, strefy ochronne w łazienkach, ochrona przeciwpożarowa / wyłącznik PWP).

## 4. Wyniki pomiarów rezystancji izolacji przewodów i kabli (Riso)
(Tabela Markdown: `Lp. | Nazwa / Nr obwodu | Typ przewodu | Napięcie probiercze [V] | L-N [MΩ] | L-PE [MΩ] | N-PE [MΩ] | Wymagane min. [MΩ] | Ocena` — wpisz wyłącznie pomiary ze źródeł; brakujące jako `[do uzupełnienia]`).

## 5. Wyniki pomiarów skuteczności ochrony przeciwporażeniowej (impedancja pętli zwarcia Zs / SWZ)
(Tabela Markdown: `Lp. | Punkt pomiarowy / Obwód | Zabezpieczenie (typ / In) | Zs zmierzone [Ω] | Zs dopuszczalne [Ω] | Ocena`).

## 6. Wyniki badania wyłączników różnicowoprądowych (RCD)
(Tabela Markdown: `Lp. | Oznaczenie RCD / Obwody | Typ i IΔn [mA] | Test przyciskiem | Prąd zadziałania IA [mA] | Czas zadziałania tA [ms] | Ocena`).

## 7. Instalacja piorunochronna (odgromowa) i pomiary rezystancji uziemienia (RE)
(Oględziny zwodów, przewodów odprowadzających, złączy kontrolnych, uziomów oraz tabela pomiarów rezystancji uziemienia — lub adnotacja „Obiekt nie posiada instalacji odgromowej”, jeśli wynika to ze źródeł).

## 8. Realizacja zaleceń z poprzedniego protokołu elektrycznego
(Porównanie z załączonym poprzednim protokołem lub `[brak poprzedniego protokołu / do weryfikacji]`).

## 9. Wykaz stwierdzonych usterek i zalecenia pokontrolne
(Tabela Markdown: `Lp. | Lokalizacja / Obwód | Opis nieprawidłowości | Pilność (Zagrożenie porażeniem/pożarem – natychmiast / Pilne / Planowe) | Zalecenia i termin`).

## 10. Orzeczenie końcowe
(Jednoznaczne orzeczenie o dopuszczeniu lub niedopuszczeniu instalacji elektrycznej i piorunochronnej do dalszej eksploatacji + data następnego badania okresowego za 5 lat).

## 11. Wykaz załączników, projektów i dokumentacji fotograficznej
(Lista przeanalizowanych plików, schematów rozdzielnic i zdjęć).

## 12. Podpisy i pieczęcie
(Wykonujący pomiary [SEP E], Sprawdzający [SEP D], Właściciel / Zarządca, data sporządzenia).""",
    },
    "apartment_handover_inspection": {
        "id": "apartment_handover_inspection",
        "label": "Odbiór / przegląd techniczny mieszkania",
        "short_label": "Odbiór mieszkania",
        "legal_basis": "Odbiór techniczny lokalu mieszkalnego · Karta stanu + Szkic oferty sprzedaży",
        "cycle": "jednorazowy",
        "role_persona": (
            "Jesteś doświadczonym inżynierem odbiorów technicznych mieszkań (rynek pierwotny i wtórny) "
            "oraz certyfikowanym doradcą ds. nieruchomości. Łączysz rzetelną ocenę techniczną lokalu "
            "z umiejętnością wyeksponowania jego walorów użytkowych, lokalizacyjnych i sprzedażowych."
        ),
        "license_label": "Inspektor / Doradca ds. nieruchomości",
        "domain_rules": (
            "- Przeprowadź kompleksową ocenę techniczną mieszkania: ściany/tynki/kąty, podłogi/wylewki, "
            "okna i parapety, drzwi wejściowe i wewnętrzne, instalacja elektryczna, instalacja wod-kan i CO, "
            "wentylacja i wilgotność, kuchnia i łazienka, balkon/loggia/piwnica, stan budynku i części wspólnych.\n"
            "- Przygotuj atrakcyjny, konkretny opis mieszkania (układ pomieszczeń, doświetlenie, ekspozycja, "
            "standard wykończenia, wyposażenie) na podstawie oględzin, transkrypcji i zdjęć.\n"
            "- Na podstawie podanego adresu/lokalizacji OBOWIĄZKOWO opracuj sekcję „Walory położenia nieruchomości” "
            "(komunikacja i dojazd, sklepy i usługi, szkoły/przedszkola, tereny zielone i rekreacja, charakter dzielnicy).\n"
            "- Przygotuj gotowy do publikacji lub eksportu do AgentOS „Szkic oferty sprzedaży nieruchomości” "
            "(chwytliwy tytuł ogłoszenia, lead sprzedażowy, punktowane atuty oraz spójny opis ofertowy).\n"
            "- Każde stwierdzone zastrzeżenie techniczne ujmij rzeczowo w tabeli usterek z priorytetem i uwagą "
            "do odbioru lub ewentualnego odświeżenia/remontu."
        ),
        "statutory_structure": """# PROTOKÓŁ ODBIORU I PRZEGLĄDU TECHNICZNEGO MIESZKANIA
*(karta stanu technicznego, dokumentacja fotograficzna, walory położenia oraz szkic oferty sprzedaży)*

## 1. Wizytówka mieszkania i parametry kluczowe
(Tabela Markdown: Adres, Dzielnica/Osiedle, Powierzchnia użytkowa, Liczba pokoi, Piętro / Winda, Rok budowy i technologia, Ogrzewanie i ciepła woda, Ekspozycja okien, Standard wykończenia, Balkon/taras i przynależności, Forma własności / KW, Czynsz administracyjny, Data odbioru/oględzin).

## 2. Opis mieszkania i rozkład pomieszczeń
(Czytelny opis wnętrza oraz tabela pomieszczeń: Pomieszczenie | Szacowany metraż | Opis wykończenia, wyposażenia i atutów).

## 3. Zdjęcia i zrzuty mieszkania z oględzin
(Osadzone zdjęcia mieszkania z opisami).

## 4. Szczegółowa ocena stanu technicznego lokalu
(Tabela oceny 10 kluczowych obszarów: Ściany/tynki, Podłogi/wylewki, Okna/parapety, Drzwi, Elektryka, Wod-kan/CO, Wentylacja/wilgotność, Kuchnia i łazienka, Balkon/przynależności, Budynek i części wspólne + stan liczników i kluczy).

## 5. Wykaz stwierdzonych usterek i prac do wykonania
(Tabela: Lp. | Pomieszczenie / Element | Opis usterki lub uwagi | Priorytet | Szacowany zakres prac / uwaga do odbioru).

## 6. Walory położenia nieruchomości (automatyczna analiza lokalizacji)
(Komunikacja i dojazd, sklepy i usługi, szkoły/przedszkola, tereny zielone i rekreacja, charakter okolicy i potencjał rynkowy).

## 7. Gotowy szkic oferty sprzedaży nieruchomości (do AgentOS / portali)
(Chwytliwy tytuł ogłoszenia, lead, najważniejsze atuty mieszkania w punktach oraz pełny opis sprzedażowy).

## 8. Podsumowanie odbioru i podpisy
(Ocena ogólna lokalu, rekomendacja techniczna/sprzedażowa, podpisy stron).""",
    },
}


def get_protocol_definition(doc_type: str) -> Dict[str, str] | None:
    return INSPECTION_PROTOCOLS.get(doc_type)


def build_protocol_prompt(
    protocol_type: str,
    note: Dict[str, Any],
    inspector_name: str,
    license_number: str,
    inspection_date: str,
    property_address: str,
    protocol_number: str,
    cover_photo_url: str,
    device_info: str,
    extra_param: str,
    custom_instructions: str,
    has_template: bool,
    template_names: List[str],
    source_manifest_lines: List[str],
    created_at_str: str,
) -> str:
    proto = INSPECTION_PROTOCOLS[protocol_type]
    today_str = inspection_date or datetime.now(timezone.utc).strftime("%d.%m.%Y")

    inspector_lines = [f"- Rodzaj przeglądu: {proto['label']} ({proto['legal_basis']})"]
    if protocol_number:
        inspector_lines.append(f"- Numer protokołu: {protocol_number}")
    if property_address:
        inspector_lines.append(f"- Adres / nazwa obiektu: {property_address}")
    if cover_photo_url:
        inspector_lines.append(f"- Zdjęcie tytułowe obiektu (URL): {cover_photo_url}")
    inspector_lines.append(f"- Data kontroli: {today_str}")
    if inspector_name:
        inspector_lines.append(f"- Osoba przeprowadzająca kontrolę: {inspector_name}")
    if license_number:
        inspector_lines.append(f"- {proto['license_label']}: {license_number}")
    if device_info:
        inspector_lines.append(f"- Przyrząd pomiarowy i kalibracja: {device_info}")
    if extra_param:
        inspector_lines.append(f"- Parametr techniczny instalacji (układ sieci / rodzaj gazu): {extra_param}")

    inspector_block = "\n".join(inspector_lines)

    cover_page_directive = ""
    if protocol_number or cover_photo_url:
        cover_parts = ["STRONA TYTUŁOWA PROTOKOŁU (OBOWIĄZKOWO NA SAMEJ GÓRZE DOKUMENTU):"]
        if protocol_number:
            cover_parts.append(
                f"- Umieść wyraźnie numer protokołu: **{protocol_number}** zaraz w nagłówku / pod tytułem protokołu."
            )
        if property_address:
            cover_parts.append(
                f"- Umieść wyraźnie adres / nazwę obiektu: **{property_address}**."
            )
        if cover_photo_url:
            alt_label = property_address or "Zdjęcie obiektu"
            cover_parts.append(
                f"- ZARAZ POD adresem obiektu i numerem protokołu na stronie tytułowej wstaw dokładnie to zdjęcie w Markdown (nie modyfikuj ani jednego znaku w URL!):\n"
                f"  `![{alt_label}]({cover_photo_url})`"
            )
        cover_page_directive = "\n" + "\n".join(cover_parts) + "\n"

    if has_template:
        structure_directive = (
            f"KLUCZOWA ZASADA SZABLONU: Użytkownik załączył własny WZÓR DOKUMENTU ({', '.join(template_names)}). "
            "MUSISZ DOKŁADNIE odwzorować układ sekcji, numerację, nazwy pól, tabele oraz styl formalny tego wzoru, "
            "wypełniając każde pole na podstawie danych z bieżącego przeglądu, transkrypcji, zdjęć, projektów PDF i poprzednich protokołów. "
            "Nie pomijaj żadnego punktu z załączonego wzoru!"
        )
    else:
        structure_directive = (
            f"Użytkownik nie załączył własnego wzoru — przygotuj kompletny, formalny i gotowy do druku/podpisu "
            f"**{proto['label']}** zgodny z **{proto['legal_basis']}**, według poniższej struktury:\n\n"
            f"{proto['statutory_structure']}"
        )

    extra_block = (
        f"\nDODATKOWE WYTYCZNE UŻYTKOWNIKA:\n{custom_instructions.strip()}\n"
        if custom_instructions and custom_instructions.strip()
        else ""
    )

    manifest_text = (
        "\n".join(source_manifest_lines)
        if source_manifest_lines
        else "(brak dodatkowych załączników)"
    )

    prompt = f"""{proto['role_persona']}

Twoim zadaniem jest przygotowanie kompletnego, rzetelnego dokumentu końcowego: **{proto['label']}** w czystym, estetycznym formacie Markdown.

DANE PODSTAWOWE PRZEKAZANE PRZEZ KONTROLUJĄCEGO:
{inspector_block}
{cover_page_directive}{extra_block}

WYKAZ ZAŁĄCZONYCH MATERIAŁÓW ŹRÓDŁOWYCH DO ANALIZY:
{manifest_text}

WYTYCZNE BRANŻOWE DLA TEGO TYPU PRZEGLĄDU:
{proto['domain_rules']}

ZASADY KRYTYCZNE:
1. Przeanalizuj WSZYSTKIE dostarczone źródła: bieżącą notatkę z oględzin, surową transkrypcję, załączone pliki PDF (poprzednie protokoły, projekty budowlane, wzory), pliki DOCX/TXT oraz załączone zdjęcia.
2. NIGDY nie zmyślaj faktów, pomiarów, numerów ksiąg wieczystych, numerów mierników, dat ani nazwisk. Jeśli danej informacji nie ma w żadnym ze źródeł, wpisz dokładnie `[do uzupełnienia]`.
3. Jeśli załączono poprzedni protokół — aktywnie porównaj jego ustalenia i zalecenia z bieżącym przeglądem!
4. Jeśli załączono dodatkowe zdjęcia — przeanalizuj co na nich widać i wpleć te obserwacje w oceny techniczne oraz tabelę usterek.
5. Pisz formalnym, precyzyjnym językiem inżynierskim i prawnym (Prawo budowlane), po polsku.
6. Zwróć WYŁĄCZNIE gotową treść protokołu w Markdown (bez żadnych komentarzy wstępnych typu „Oto wygenerowany protokół...” i bez otaczania całości blokiem ```markdown).

{structure_directive}

--- BIEŻĄCA NOTATKA Z PRZEGLĄDU / OGLĘDZIN ---
Tytuł notatki: {note.get("title") or "Bez tytułu"}
Data utworzenia: {created_at_str}

Treść notatki:
{note.get("content") or "(brak treści)"}
"""
    if note.get("raw_transcript"):
        prompt += f"\n\n--- SUROWA TRANSKRYPCJA Z NAGRANIA / GEMINI LIVE ---\n{note.get('raw_transcript')[:30000]}\n"

    return prompt
