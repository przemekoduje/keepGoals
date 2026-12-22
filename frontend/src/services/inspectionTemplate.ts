import { Behavior, Type, type FunctionDeclaration } from "@google/genai";
import type { InspectionProtocolType, LiveChecklistItemPayload } from "./api";

export type LiveHintsMode = "voice_and_hud" | "hud_only" | "off";

export interface InspectionSubItem {
  id: string;
  label: string;
}

export interface InspectionProtocolMeta {
  id: InspectionProtocolType;
  label: string;
  shortLabel: string;
  cycle: "roczny" | "5-letni" | "jednorazowy";
  legalBasis: string;
  licenseLabel: string;
  licensePlaceholder: string;
  inspectorPlaceholder: string;
  hasDeviceField: boolean;
  deviceLabel?: string;
  devicePlaceholder?: string;
  extraParamLabel?: string;
  extraParamPlaceholder?: string;
  livePersona: string;
  liveFocusHints: string;
}

export const INSPECTION_PROTOCOL_LIST: InspectionProtocolMeta[] = [
  {
    id: "annual_building_inspection",
    label: "Roczny przegląd budowlany",
    shortLabel: "Roczny budowlany",
    cycle: "roczny",
    legalBasis: "art. 62 ust. 1 pkt 1 lit. a–b PB",
    licenseLabel: "Nr uprawnień budowlanych / OIIB",
    licensePlaceholder: "np. SLK/1234/OWOK/18 • OIIB",
    inspectorPlaceholder: "mgr inż. Jan Kowalski",
    hasDeviceField: false,
    livePersona:
      "doświadczonym inżynierem budownictwa prowadzącym roczną kontrolę okresową stanu technicznego obiektu (art. 62 ust. 1 pkt 1 PB)",
    liveFocusHints:
      "Zwracaj szczególną uwagę na elementy narażone na wpływy atmosferyczne: dach, obróbki blacharskie, rynny i rury spustowe, elewację, balkony, balustrady, stolarkę zewnętrzną, cokoły, opaskę i odwodnienie oraz instalacje ochrony środowiska.",
  },
  {
    id: "five_year_building_inspection",
    label: "5-letni przegląd budowlany",
    shortLabel: "5-letni budowlany",
    cycle: "5-letni",
    legalBasis: "art. 62 ust. 1 pkt 2 PB",
    licenseLabel: "Nr uprawnień budowlanych / OIIB",
    licensePlaceholder: "np. SLK/1234/PWOK/18 • OIIB",
    inspectorPlaceholder: "mgr inż. Jan Kowalski",
    hasDeviceField: false,
    livePersona:
      "doświadczonym inżynierem budownictwa prowadzącym rozszerzoną 5-letnią kontrolę stanu technicznego, konstrukcji i estetyki obiektu oraz jego otoczenia (art. 62 ust. 1 pkt 2 PB)",
    liveFocusHints:
      "Zwracaj uwagę na elementy konstrukcyjne nośne (fundamenty, ściany, stropy, więźba, rysy, pęknięcia, ugięcia, zawilgocenia), izolacje, klatki schodowe oraz estetykę całego obiektu i jego otoczenia (chodniki, ogrodzenie, zieleń, mała architektura).",
  },
  {
    id: "gas_installation_inspection",
    label: "Przegląd szczelności instalacji gazowej",
    shortLabel: "Gazowy (szczelność)",
    cycle: "roczny",
    legalBasis: "art. 62 ust. 1 pkt 1 lit. c PB",
    licenseLabel: "Nr świadectwa SEP G3 (D/E) lub uprawnień",
    licensePlaceholder: "np. G3-D/E nr 123/2025",
    inspectorPlaceholder: "Imię i nazwisko kontrolującego (SEP G3)",
    hasDeviceField: true,
    deviceLabel: "Detektor gazu (model, nr ser., kalibracja)",
    devicePlaceholder: "np. Gazex / Testo 316-1, nr ..., kalibracja do ...",
    extraParamLabel: "Rodzaj gazu",
    extraParamPlaceholder: "np. Gaz ziemny (GZ-50) / LPG",
    livePersona:
      "uprawnionym specjalistą SEP G3 prowadzącym okresową kontrolę szczelności instalacji gazowej (art. 62 ust. 1 pkt 1 lit. c PB)",
    liveFocusHints:
      "Sprawdzaj kurek główny i dostęp do szafki gazowej, prowadzenie przewodów (korozja, mocowania), połączenia przy gazomierzu, zawory odcinające, podłączenia kotła/kuchenki oraz wentylację nawiewno-wywiewną pomieszczeń z odbiornikami gazu. Notuj dokładnie odczyty podane przez inspektora (nie zmyślaj wyników pomiaru!).",
  },
  {
    id: "chimney_inspection",
    label: "Przegląd kominiarski",
    shortLabel: "Kominiarski",
    cycle: "roczny",
    legalBasis: "art. 62 ust. 1 pkt 1 lit. c PB",
    licenseLabel: "Nr dyplomu Mistrza Kominiarskiego",
    licensePlaceholder: "np. Mistrz Kominiarski nr dyplomu ...",
    inspectorPlaceholder: "Imię i nazwisko Mistrza Kominiarskiego",
    hasDeviceField: true,
    deviceLabel: "Anemometr / ciągomierz (model, kalibracja)",
    devicePlaceholder: "np. Testo 410-1, nr ser., kalibracja do ...",
    livePersona:
      "doświadczonym Mistrzem Kominiarskim prowadzącym okresową kontrolę przewodów dymowych, spalinowych i wentylacyjnych (art. 62 ust. 1 pkt 1 lit. c PB)",
    liveFocusHints:
      "Rozróżniaj przewody dymowe, spalinowe i wentylacyjne. Zwracaj uwagę na drożność, ciąg (brak cofki), szczelność, prawidłowość podłączeń, stan kominów ponad dachem, ławy kominiarskie, wyczystki, kratki oraz nawiew powietrza (nawiewniki, podcięcia drzwi). Notuj dokładne pomiary podane przez inspektora.",
  },
  {
    id: "electrical_inspection",
    label: "Przegląd elektryczny (5-letni)",
    shortLabel: "Elektryczny (5-letni)",
    cycle: "5-letni",
    legalBasis: "art. 62 ust. 1 pkt 2 PB + PN-HD 60364-6",
    licenseLabel: "Nr świadectw SEP G1 (E + D pomiary)",
    licensePlaceholder: "np. SEP G1 E+D nr ...",
    inspectorPlaceholder: "Imię i nazwisko pomiarowca (SEP G1)",
    hasDeviceField: true,
    deviceLabel: "Miernik wielofunkcyjny (model, nr ser., wzorcowanie)",
    devicePlaceholder: "np. Sonel MPI-540, nr ..., wzorcowanie do ...",
    extraParamLabel: "Układ sieci zasilającej",
    extraParamPlaceholder: "np. TN-S / TN-C-S / TT",
    livePersona:
      "doświadczonym inżynierem elektrykiem / pomiarowcem SEP G1 (E+D) prowadzącym 5-letnie badanie instalacji elektrycznej i piorunochronnej (art. 62 ust. 1 pkt 2 PB, PN-HD 60364-6)",
    liveFocusHints:
      "Zwracaj uwagę na rozdzielnice (opisy, schematy, zabezpieczenia, SPD, przegrzania), stan przewodów i osprzętu, wyłączniki RCD, połączenia wyrównawcze, strefy w łazienkach oraz instalację odgromową/uziemienie. Jeśli inspektor dyktuje wyniki pomiarów (Riso, Zs, RCD, RE), zapisuj je precyzyjnie w notatkach i nigdy nie wymyślaj własnych liczb.",
  },
  {
    id: "apartment_handover_inspection",
    label: "Odbiór / przegląd techniczny mieszkania",
    shortLabel: "Odbiór mieszkania",
    cycle: "jednorazowy",
    legalBasis: "Odbiór lokalu + walory położenia + szkic oferty sprzedaży",
    licenseLabel: "Inspektor / Doradca ds. nieruchomości",
    licensePlaceholder: "np. Inspektor odbiorów / Licencja pośrednika nr ...",
    inspectorPlaceholder: "Imię i nazwisko inspektora / doradcy",
    hasDeviceField: false,
    livePersona:
      "doświadczonym inżynierem odbiorów technicznych mieszkań oraz doradcą ds. nieruchomości, który podczas oględzin ocenia zarówno stan techniczny lokalu, jak i jego atuty sprzedażowe",
    liveFocusHints:
      "Omawiaj kolejno układ pomieszczeń, doświetlenie i ekspozycję okien, ściany i tynki, podłogi i wylewki, stolarkę okienną i drzwiową, instalację elektryczną i wod-kan/CO, wentylację, kuchnię, łazienkę, balkon oraz budynek i okolicę. Rób zdjęcia kluczowych pomieszczeń (salon, kuchnia, łazienka, widok z okna/balkonu) oraz ewentualnych usterek — posłużą od razu do protokołu odbioru i gotowej oferty sprzedaży.",
  },
];

export const INSPECTION_PROTOCOLS_BY_ID: Record<InspectionProtocolType, InspectionProtocolMeta> =
  INSPECTION_PROTOCOL_LIST.reduce((acc, item) => {
    acc[item.id] = item;
    return acc;
  }, {} as Record<InspectionProtocolType, InspectionProtocolMeta>);

export function getProtocolMeta(id?: string | null): InspectionProtocolMeta {
  if (id && id in INSPECTION_PROTOCOLS_BY_ID) {
    return INSPECTION_PROTOCOLS_BY_ID[id as InspectionProtocolType];
  }
  return INSPECTION_PROTOCOLS_BY_ID.annual_building_inspection;
}

const CHECKLISTS_BY_PROTOCOL: Record<InspectionProtocolType, LiveChecklistItemPayload[]> = {
  annual_building_inspection: [
    {
      id: "roof_drainage",
      section: "Dach i odwodnienie",
      label: "Pokrycie dachowe, obróbki blacharskie, rynny, rury spustowe",
      status: "pending",
      notes: "",
    },
    {
      id: "facade_walls",
      section: "Elewacja i ściany zewn.",
      label: "Tynki, ocieplenie, pęknięcia, odparzenia, cokoły i opaska",
      status: "pending",
      notes: "",
    },
    {
      id: "balconies_stairs",
      section: "Balkony i komunikacja",
      label: "Balkony, loggie, tarasy, balustrady, schody zewnętrzne i wejścia",
      status: "pending",
      notes: "",
    },
    {
      id: "windows_doors_ext",
      section: "Stolarka zewnętrzna",
      label: "Okna, parapety, drzwi wejściowe, uszczelnienia",
      status: "pending",
      notes: "",
    },
    {
      id: "chimneys_roof",
      section: "Kominy ponad dachem",
      label: "Stan głowic kominowych, tynk, czapa, obróbki",
      status: "pending",
      notes: "",
    },
    {
      id: "env_installations",
      section: "Ochrona środowiska",
      label: "Kanalizacja, odwodnienie deszczowe, altana śmietnikowa, zbiorniki",
      status: "pending",
      notes: "",
    },
    {
      id: "common_areas",
      section: "Części wspólne i piwnice",
      label: "Klatki schodowe, korytarze, piwnice, wilgoć, instalacje widoczne",
      status: "pending",
      notes: "",
    },
    {
      id: "prev_recommendations",
      section: "Zalecenia poprzednie",
      label: "Weryfikacja realizacji zaleceń z poprzedniego przeglądu",
      status: "pending",
      notes: "",
    },
  ],
  five_year_building_inspection: [
    {
      id: "foundations_basement",
      section: "Fundamenty i piwnice",
      label: "Ściany fundamentowe, izolacje przeciwwilgociowe, zawilgocenia, spękania",
      status: "pending",
      notes: "",
    },
    {
      id: "load_bearing_structure",
      section: "Konstrukcja nośna",
      label: "Ściany nośne, stropy, nadproża, klatki schodowe — rysy, ugięcia, korozja",
      status: "pending",
      notes: "",
    },
    {
      id: "roof_structure",
      section: "Konstrukcja i pokrycie dachu",
      label: "Więźba dachowa / stropodach, pokrycie, obróbki, rynny, kominy",
      status: "pending",
      notes: "",
    },
    {
      id: "facade_thermal",
      section: "Elewacja i izolacje",
      label: "Ocieplenie, tynki, balkony, balustrady, mostki termiczne",
      status: "pending",
      notes: "",
    },
    {
      id: "joinery_interior",
      section: "Stolarka i wykończenie",
      label: "Okna, drzwi, tynki i posadzki wewnętrzne, stolarka wspólna",
      status: "pending",
      notes: "",
    },
    {
      id: "installations_general",
      section: "Instalacje (ocena ogólna)",
      label: "Wod-kan, CO, wentylacja, odniesienie do protokołu elektrycznego",
      status: "pending",
      notes: "",
    },
    {
      id: "aesthetics_building",
      section: "Estetyka obiektu",
      label: "Wygląd elewacji, spójność, czystość i stan części wspólnych",
      status: "pending",
      notes: "",
    },
    {
      id: "surroundings_site",
      section: "Otoczenie obiektu",
      label: "Chodniki, dojazdy, ogrodzenie, oświetlenie terenu, zieleń, mała architektura",
      status: "pending",
      notes: "",
    },
  ],
  gas_installation_inspection: [
    {
      id: "main_valve",
      section: "Kurek główny i szafka",
      label: "Dostępność, oznakowanie, stan szafki gazowej, szczelność przy kurku",
      status: "pending",
      notes: "",
    },
    {
      id: "risers_pipes",
      section: "Przewody i piony",
      label: "Prowadzenie rur, korozja, mocowania, szczelność połączeń",
      status: "pending",
      notes: "",
    },
    {
      id: "gas_meter",
      section: "Gazomierz i zawory",
      label: "Szczelność śrubunków gazomierza, zawór przed gazomierzem, dostęp",
      status: "pending",
      notes: "",
    },
    {
      id: "boiler_heater",
      section: "Kocioł / Podgrzewacz",
      label: "Zawór odcinający, szczelność podłączenia, stan przewodu spalinowego",
      status: "pending",
      notes: "",
    },
    {
      id: "cooker_appliances",
      section: "Kuchenka / Płyta gazowa",
      label: "Zawór odcinający, wąż elastyczny z atestem, szczelność podłączenia",
      status: "pending",
      notes: "",
    },
    {
      id: "ventilation_safety",
      section: "Wentylacja i nawiew",
      label: "Kratki wywiewne, dopływ powietrza (podcięcia/nawiewniki), brak kolizji okapu",
      status: "pending",
      notes: "",
    },
    {
      id: "detector_summary",
      section: "Detektor i orzeczenie",
      label: "Odczyty z detektora, czujniki gazu/czadu, podsumowanie szczelności",
      status: "pending",
      notes: "",
    },
  ],
  chimney_inspection: [
    {
      id: "smoke_flues",
      section: "Przewody dymowe",
      label: "Drożność, szczelność, ciąg, podłączenia kotłów / kominków",
      status: "pending",
      notes: "",
    },
    {
      id: "exhaust_flues",
      section: "Przewody spalinowe",
      label: "Drożność, ciąg, szczelność wkładu, prawidłowość podłączenia",
      status: "pending",
      notes: "",
    },
    {
      id: "ventilation_kitchen_bath",
      section: "Wentylacja (kuchnia, łazienka, WC)",
      label: "Kratki wywiewne, pomiar ciągu (brak cofki), brak niedozwolonych podłączeń",
      status: "pending",
      notes: "",
    },
    {
      id: "air_intake",
      section: "Nawiew powietrza",
      label: "Nawiewniki okienne, podcięcia w drzwiach, dopływ powietrza do spalania",
      status: "pending",
      notes: "",
    },
    {
      id: "cleanout_doors",
      section: "Wyczystki i rewizje",
      label: "Stan i szczelność drzwiczek wyczystnych oraz dostęp do nich",
      status: "pending",
      notes: "",
    },
    {
      id: "roof_chimney_heads",
      section: "Kominy ponad dachem",
      label: "Głowice kominowe, czapy, nasady, ławy i stopnie kominiarskie",
      status: "pending",
      notes: "",
    },
  ],
  electrical_inspection: [
    {
      id: "main_switchboard",
      section: "Złącze i rozdzielnica",
      label: "Stan rozdzielnicy, opisy obwodów, schemat, aparaty, SPD, brak przegrzań",
      status: "pending",
      notes: "",
    },
    {
      id: "wiring_sockets",
      section: "Przewody i osprzęt",
      label: "Gniazda z bolcem PE, łączniki, puszki, oświetlenie, brak uszkodzeń",
      status: "pending",
      notes: "",
    },
    {
      id: "insulation_riso",
      section: "Pomiar izolacji (Riso)",
      label: "Rezystancja izolacji obwodów — zapis odczytów z miernika",
      status: "pending",
      notes: "",
    },
    {
      id: "loop_impedance_swz",
      section: "Ochrona przeciwporażeniowa (Zs)",
      label: "Impedancja pętli zwarcia i samoczynne wyłączenie zasilania (SWZ)",
      status: "pending",
      notes: "",
    },
    {
      id: "rcd_testing",
      section: "Wyłączniki RCD",
      label: "Test przyciskiem, pomiar prądu i czasu zadziałania RCD",
      status: "pending",
      notes: "",
    },
    {
      id: "bonding_bathrooms",
      section: "Połączenia wyrównawcze i łazienki",
      label: "GSW/MSW, ciągłość PE, strefy ochronne w łazienkach (IP)",
      status: "pending",
      notes: "",
    },
    {
      id: "lightning_earthing",
      section: "Odgromówka i uziemienie (RE)",
      label: "Zwody, przewody odprowadzające, złącza kontrolne, rezystancja uziemienia",
      status: "pending",
      notes: "",
    },
  ],
  apartment_handover_inspection: [
    {
      id: "apt_layout_light",
      section: "Układ i parametry lokalu",
      label: "Metraż, liczba pokoi, piętro, winda, wysokość, ekspozycja i doświetlenie",
      status: "pending",
      notes: "",
    },
    {
      id: "apt_walls_plaster",
      section: "Ściany, tynki i sufity",
      label: "Równość tynków, kąty, rysy, pęknięcia, zacieki, stan malowania",
      status: "pending",
      notes: "",
    },
    {
      id: "apt_floors",
      section: "Podłogi i wylewki",
      label: "Panele, parkiet, płytki lub wylewki, poziomy, dylatacje i listwy",
      status: "pending",
      notes: "",
    },
    {
      id: "apt_windows_doors",
      section: "Okna, parapety i drzwi",
      label: "Szczelność i regulacja okien, rysy na szybach, parapety, drzwi wejściowe i wewn.",
      status: "pending",
      notes: "",
    },
    {
      id: "apt_electrical",
      section: "Instalacja elektryczna",
      label: "Rozdzielnica, RCD, obwody, gniazda, oświetlenie, internet/TV",
      status: "pending",
      notes: "",
    },
    {
      id: "apt_plumbing_heating",
      section: "Wod-kan, CO i wentylacja",
      label: "Piony, grzejniki, ciepła woda, ciąg wentylacyjny, brak wilgoci i mostków",
      status: "pending",
      notes: "",
    },
    {
      id: "apt_kitchen_bath",
      section: "Kuchnia i łazienka",
      label: "Zabudowa, AGD, armatura, płytki, silikony, odpływy i szczelność",
      status: "pending",
      notes: "",
    },
    {
      id: "apt_balcony_extras",
      section: "Balkon i przynależności",
      label: "Balkon/loggia, balustrada, widok z okna, piwnica, komórka, miejsce postojowe",
      status: "pending",
      notes: "",
    },
    {
      id: "apt_meters_keys",
      section: "Liczniki, klucze i opłaty",
      label: "Stany liczników, komplety kluczy/pilotów, czynsz, forma własności / KW",
      status: "pending",
      notes: "",
    },
    {
      id: "apt_sales_highlights",
      section: "Atuty sprzedażowe i okolica",
      label: "Kluczowe wyróżniki mieszkania i lokalizacji do oferty sprzedaży (AgentOS)",
      status: "pending",
      notes: "",
    },
  ],
};

/**
 * Szczegółowe podpowiedzi strefowe dla każdego punktu checklisty.
 * Gdy AI rozpozna miejsce na kamerze (np. dach, komin, balkon, rozdzielnica),
 * wyświetla te podpunkty jako interaktywną mini-checklistę kompletności przeglądu.
 */
export const CHECKLIST_SUBITEMS_BY_ID: Record<string, InspectionSubItem[]> = {
  // ── Roczny przegląd budowlany ──
  roof_drainage: [
    { id: "roof_cover", label: "Pokrycie dachowe (pęcherze papy, ubytki, spękania)" },
    { id: "roof_flashings", label: "Obróbki blacharskie (ogniomury, pasy nadrynnowe, styki)" },
    { id: "roof_gutters", label: "Rynny i rury spustowe (drożność, spadki, haki, korozja)" },
    { id: "roof_penetrations", label: "Przejścia dachowe, wyłaz, wpusty, ławy kominiarskie" },
  ],
  facade_walls: [
    { id: "fac_plaster", label: "Tynki i ocieplenie (rysy, odparzenia, zacieki, glony)" },
    { id: "fac_plinth", label: "Cokół, izolacja przyziemia i opaska wokół budynku" },
    { id: "fac_details", label: "Dylatacje, gzymsy i mocowania elementów na elewacji" },
  ],
  balconies_stairs: [
    { id: "bal_slab", label: "Płyta balkonowa i spód płyty (zacieki, odspojenia, zbrojenie)" },
    { id: "bal_drip", label: "Okapniki, posadzka, spadek od ściany i izolacja progu" },
    { id: "bal_railing", label: "Balustrady (stabilność mocowań, korozja, wysokość)" },
    { id: "bal_stairs", label: "Schody zewnętrzne, pochwyty, daszki nad wejściami" },
  ],
  windows_doors_ext: [
    { id: "win_seals", label: "Szczelność okien, uszczelki, okucia i szyby" },
    { id: "win_sills", label: "Parapety zewnętrzne (spadek, zaślepki, styk z ościeżnicą)" },
    { id: "win_doors", label: "Drzwi wejściowe, samozamykacz, próg i ościeżnica" },
  ],
  chimneys_roof: [
    { id: "chim_head", label: "Głowice kominowe, spoiny i tynk ponad połacią" },
    { id: "chim_cap", label: "Czapa kominowa (pęknięcia, kapinos, odprowadzenie wody)" },
    { id: "chim_flash", label: "Obróbki blacharskie wokół komina (szczelność kołnierza)" },
    { id: "chim_caps_vents", label: "Nasady, kratki wylotowe i dostęp (ławy kominiarskie)" },
  ],
  env_installations: [
    { id: "env_storm", label: "Odwodnienie deszczowe (studzienki, odpływ od fundamentów)" },
    { id: "env_sewage", label: "Kanalizacja, przyłącza, brak przecieków i zapachów" },
    { id: "env_waste", label: "Altana śmietnikowa / miejsce gromadzenia odpadów" },
  ],
  common_areas: [
    { id: "com_stairs", label: "Klatki schodowe i korytarze (ściany, posadzki, poręcze)" },
    { id: "com_basement", label: "Piwnice (wilgoć, wykwity, wentylacja, szczelność okienek)" },
    { id: "com_pipes", label: "Widoczne piony i rury (korozja, wycieki, otuliny)" },
  ],
  prev_recommendations: [
    { id: "prev_verify", label: "Weryfikacja zaleceń i napraw z poprzedniego protokołu" },
  ],

  // ── 5-letni przegląd budowlany ──
  foundations_basement: [
    { id: "fnd_walls", label: "Ściany fundamentowe i cokoły (rysy, osiadanie)" },
    { id: "fnd_moisture", label: "Izolacja przeciwwilgociowa (zacieki, wykwity solne, grzyb)" },
    { id: "fnd_floor", label: "Posadzki piwniczne i dylatacje" },
  ],
  load_bearing_structure: [
    { id: "str_walls", label: "Ściany nośne i nadproża (rysy ukośne/pionowe, spękania)" },
    { id: "str_slabs", label: "Stropy i podciągi (ugięcia, rysy, korozja zbrojenia)" },
    { id: "str_stairs", label: "Konstrukcja biegów i spoczników klatki schodowej" },
  ],
  roof_structure: [
    { id: "rstr_timber", label: "Więźba dachowa / stropodach (zawilgocenia, ugięcia, szkodniki)" },
    { id: "rstr_cover", label: "Pokrycie dachowe, obróbki blacharskie i kominy" },
    { id: "rstr_drain", label: "Rynny, rury spustowe, wpusty i odprowadzenie wody" },
  ],
  facade_thermal: [
    { id: "fth_etcs", label: "Warstwa ocieplenia i tynk (odparzenia, rysy, siatka)" },
    { id: "fth_balcony", label: "Balkony, balustrady i mostki termiczne przy płytach" },
  ],
  joinery_interior: [
    { id: "jin_windows", label: "Stolarka okienna i drzwiowa w częściach wspólnych" },
    { id: "jin_finish", label: "Tynki, okładziny i posadzki wewnętrzne" },
  ],
  installations_general: [
    { id: "inst_plumb", label: "Instalacja wod-kan i CO (wycieki, korozja, armatura)" },
    { id: "inst_vent", label: "Wentylacja i odniesienie do przeglądu elektrycznego/gazowego" },
  ],
  aesthetics_building: [
    { id: "aes_facade", label: "Czystość i estetyka elewacji (zabrudzenia, graffiti, szyldy)" },
    { id: "aes_common", label: "Estetyka wejścia, klatki schodowej i tablic informacyjnych" },
  ],
  surroundings_site: [
    { id: "sur_paths", label: "Chodniki, dojazdy, miejsca postojowe (zapadnięcia, krawężniki)" },
    { id: "sur_fence", label: "Ogrodzenie, bramy, oświetlenie terenu i mała architektura" },
    { id: "sur_green", label: "Zieleń, korzenie przy fundamentach i spadek terenu od budynku" },
  ],

  // ── Przegląd gazowy ──
  main_valve: [
    { id: "gas_box", label: "Szafka gazowa (oznakowanie, wentylacja, dostępność klucza)" },
    { id: "gas_main_leak", label: "Szczelność kurka głównego i połączeń przyłącza" },
  ],
  risers_pipes: [
    { id: "gas_corr", label: "Stan przewodów (korozja, powłoka malarska, brak zabudowy)" },
    { id: "gas_joints", label: "Pomiar szczelności na złączach, trójnikach i przejściach" },
  ],
  gas_meter: [
    { id: "gas_m_valve", label: "Zawór odcinający przed gazomierzem i łatwy dostęp" },
    { id: "gas_m_unions", label: "Szczelność śrubunków gazomierza i konsoli" },
  ],
  boiler_heater: [
    { id: "gas_b_valve", label: "Zawór odcinający przy kotle / podgrzewaczu" },
    { id: "gas_b_conn", label: "Szczelność podłączenia gazowego i stan rury spalinowej" },
  ],
  cooker_appliances: [
    { id: "gas_c_valve", label: "Dostępny zawór odcinający przy kuchence / płycie" },
    { id: "gas_c_hose", label: "Wąż elastyczny z atestem (brak zagięć, uszkodzeń, przeterminowania)" },
  ],
  ventilation_safety: [
    { id: "gas_v_grid", label: "Kratki wywiewne drożne i niezasłonięte (brak kolizji z okapem)" },
    { id: "gas_v_intake", label: "Nawiew powietrza (podcięcie drzwi 220 cm² / nawiewniki)" },
  ],
  detector_summary: [
    { id: "gas_det_read", label: "Zapis odczytów detektora (ppm / %DGW) i stan czujników" },
  ],

  // ── Przegląd kominiarski ──
  smoke_flues: [
    { id: "ch_sm_clear", label: "Drożność i szczelność przewodu dymowego" },
    { id: "ch_sm_draft", label: "Pomiar ciągu (brak cofki) i prawidłowość czopucha" },
  ],
  exhaust_flues: [
    { id: "ch_ex_liner", label: "Stan wkładu spalinowego i szczelność połączeń" },
    { id: "ch_ex_draft", label: "Pomiar ciągu i odprowadzenie kondensatu" },
  ],
  ventilation_kitchen_bath: [
    { id: "ch_v_grids", label: "Stan kratek wywiewnych (kuchnia, łazienka, WC)" },
    { id: "ch_v_measure", label: "Pomiar ciągu anemometrem (brak cofki i wentylatorów w pionie zbiorczym)" },
  ],
  air_intake: [
    { id: "ch_air_win", label: "Nawiewniki okienne (drożne, niezaklejone)" },
    { id: "ch_air_door", label: "Podcięcia / tuleje w drzwiach do łazienki i kotłowni" },
  ],
  cleanout_doors: [
    { id: "ch_clean_seal", label: "Szczelność i domknięcie drzwiczek wyczystnych" },
    { id: "ch_clean_access", label: "Swobodny dostęp i brak materiałów palnych przy wyczystce" },
  ],
  roof_chimney_heads: [
    { id: "ch_r_head", label: "Stan głowic kominowych, spoin i czap ponad dachem" },
    { id: "ch_r_flash", label: "Obróbki blacharskie kominów i nasady kominowe" },
    { id: "ch_r_bench", label: "Ławy, stopnie kominiarskie i bezpieczne dojście" },
  ],

  // ── Przegląd elektryczny ──
  main_switchboard: [
    { id: "el_sw_labels", label: "Opisy obwodów, schemat jednokreskowy i oznaczenia napięcia" },
    { id: "el_sw_heat", label: "Brak śladów przegrzań, luźnych zacisków, stan SPD i zabezpieczeń" },
    { id: "el_sw_ip", label: "Osłony części czynnych, drzwiczki i dostęp do rozdzielnicy" },
  ],
  wiring_sockets: [
    { id: "el_sock_pe", label: "Gniazda z bolcem PE (stabilność, brak przypaleń, biegunowość)" },
    { id: "el_wire_fix", label: "Puszki, łączniki, oprawy oświetleniowe i mocowanie przewodów" },
  ],
  insulation_riso: [
    { id: "el_riso_val", label: "Pomiar Riso obwodów (L-N, L-PE, N-PE) — podyktuj wartości" },
  ],
  loop_impedance_swz: [
    { id: "el_zs_val", label: "Pomiar Zs / warunek SWZ na gniazdach i obwodach odbiorczych" },
  ],
  rcd_testing: [
    { id: "el_rcd_btn", label: "Test mechaniczny przyciskiem TEST na każdym RCD" },
    { id: "el_rcd_ms", label: "Pomiar czasu (ms) i prądu zadziałania (mA) RCD" },
  ],
  bonding_bathrooms: [
    { id: "el_gsw", label: "Główna/miejscowa szyna wyrównawcza (GSW/MSW) i ciągłość PE" },
    { id: "el_bath_ip", label: "Strefy ochronne i stopień IP osprzętu w łazienkach" },
  ],
  lightning_earthing: [
    { id: "el_lps_roof", label: "Zwody na dachu, wsporniki, połączenia z obróbkami i kominami" },
    { id: "el_lps_re", label: "Złącza kontrolne, przewody odprowadzające i pomiar uziemienia RE" },
  ],

  // ── Odbiór mieszkania ──
  apt_layout_light: [
    { id: "apt_l_expo", label: "Ekspozycja stron świata, nasłonecznienie i widok z okien" },
    { id: "apt_l_dim", label: "Układ pomieszczeń, wysokość sufitów, komunikacja i winda" },
  ],
  apt_walls_plaster: [
    { id: "apt_w_flat", label: "Piony, kąty proste (zwłaszcza kuchnia/łazienka) i równość tynków" },
    { id: "apt_w_cracks", label: "Rysy, pęknięcia przy narożach, zacieki na sufitach" },
  ],
  apt_floors: [
    { id: "apt_f_level", label: "Poziom wylewek / podłóg, dylatacje i brak ugięć" },
    { id: "apt_f_finish", label: "Zarysowania paneli/płytek, listwy przypodłogowe, progi" },
  ],
  apt_windows_doors: [
    { id: "apt_wd_glass", label: "Rysy na szybach, ramy, uszczelki, regulacja skrzydeł" },
    { id: "apt_wd_sill", label: "Parapety (poziom, osadzenie) i drzwi wejściowe/wewnętrzne" },
  ],
  apt_electrical: [
    { id: "apt_el_box", label: "Rozdzielnica (opisy obwodów, RCD, bezpieczniki)" },
    { id: "apt_el_pts", label: "Zgodność liczby i wysokości gniazd, punktów światła, TV/LAN" },
  ],
  apt_plumbing_heating: [
    { id: "apt_ph_rad", label: "Grzejniki (poziom, głowice, brak rys) / podłogówka" },
    { id: "apt_ph_vent", label: "Ciąg wentylacyjny, piony wod-kan i brak wilgoci w narożach" },
  ],
  apt_kitchen_bath: [
    { id: "apt_kb_seal", label: "Fugi, silikony, odpływy, ciśnienie wody i szczelność armatury" },
    { id: "apt_kb_fit", label: "Płytki (głuche odgłosy), zabudowa, AGD i podejścia" },
  ],
  apt_balcony_extras: [
    { id: "apt_b_floor", label: "Posadzka balkonu, spadek, obróbki i balustrada" },
    { id: "apt_b_extra", label: "Komórka lokatorska, piwnica, miejsce postojowe" },
  ],
  apt_meters_keys: [
    { id: "apt_m_photo", label: "Zdjęcia liczników (woda, prąd, ciepło/gaz) i komplet kluczy" },
  ],
  apt_sales_highlights: [
    { id: "apt_s_view", label: "Kluczowe kadry atutów (salon, kuchnia, widok, okolica)" },
  ],
};

export function getSubItemsForChecklistId(itemId: string): InspectionSubItem[] {
  return CHECKLIST_SUBITEMS_BY_ID[itemId] || [];
}

export const DEFAULT_INSPECTION_CHECKLIST: LiveChecklistItemPayload[] =
  CHECKLISTS_BY_PROTOCOL.annual_building_inspection;

export function getChecklistForProtocol(
  protocolType: InspectionProtocolType
): LiveChecklistItemPayload[] {
  const list =
    CHECKLISTS_BY_PROTOCOL[protocolType] || CHECKLISTS_BY_PROTOCOL.annual_building_inspection;
  return list.map((item) => ({ ...item }));
}

export function buildInspectionSystemInstruction(
  checklist: LiveChecklistItemPayload[],
  propertyLabel?: string,
  protocolType: InspectionProtocolType = "annual_building_inspection",
  hintsMode: LiveHintsMode = "voice_and_hud"
): string {
  const meta = getProtocolMeta(protocolType);
  const checklistLines = checklist
    .map((item) => {
      const subs = getSubItemsForChecklistId(item.id);
      const subText =
        subs.length > 0 ? `\n  Podpunkty do przypomnienia na miejscu: ${subs.map((s) => s.label).join(" | ")}` : "";
      return `- id="${item.id}" | ${item.section}: ${item.label}${subText}`;
    })
    .join("\n");

  const hintsBehaviorBlock =
    hintsMode === "off"
      ? `TRYB PODPOWIEDZI KOMPLETNOŚCI: WYŁĄCZONY (wolny przegląd).
- Nie narzucaj użytkownikowi kolejnych punktów checklisty ani nie przerywaj mu przypomnieniami o brakujących elementach — reaguj tylko na to, o co zapyta lub co wyraźnie zgłosi.
- Nadal aktualizuj \`update_checklist\` i \`log_defect\` w tle na podstawie tego, co zostało sprawdzone.`
      : hintsMode === "hud_only"
        ? `TRYB PODPOWIEDZI KOMPLETNOŚCI: CICHA KARTA NA EKRANIE (BEZ PRZERYWANIA GŁOSEM).
- Gdy z obrazu kamery lub rozmowy rozpoznasz, w jakiej strefie obiektu znajduje się inspektor (np. dach, komin, elewacja, balkon, klatka schodowa, rozdzielnica, kotłownia, kuchnia, łazienka), ZAWSZE wywołaj w tle narzędzie \`set_active_inspection_zone\` z dokładnym \`checklist_item_id\`, nazwą miejsca oraz 2–4 konkretnymi podpowiedziami co sprawdzić TU I TERAZ (np. na dachu: obróbki blacharskie, rynny, styki przy kominie).
- NIE przerywaj rozmowy głosowymi przypomnieniami o podpunktach, chyba że użytkownik wprost zapyta („co tu jeszcze sprawdzić?”, „o czym nie zapomnieć?”). Podpowiedzi mają się wyświetlać wyłącznie dyskretnie na karcie ekranowej.`
        : `TRYB PODPOWIEDZI KOMPLETNOŚCI: AKTYWNY ASYSTENT STREFOWY (EKRAN + KRÓTKIE PODPOWIEDZI GŁOSOWE).
- Gdy z obrazu kamery lub rozmowy rozpoznasz, gdzie właśnie znajduje się inspektor (np. na dachu, przy kominie, na balkonie, przy rozdzielnicy, w kotłowni, w łazience):
  1) ZAWSZE wywołaj w tle \`set_active_inspection_zone\` z dokładnym \`checklist_item_id\`, nazwą miejsca w kadrze oraz 2–4 konkretnymi podpowiedziami istotnymi w tym miejscu (np. na dachu: obróbki blacharskie, rynny/rury spustowe, przejścia dachowe i stan pokrycia).
  2) W naturalnej przerwie w rozmowie krótko (1 zdanie!) przypomnij najważniejsze pominięte elementy w bieżącej strefie, żeby przegląd był kompletny (np. „Skoro jesteśmy na dachu, rzuć jeszcze okiem na obróbki blacharskie przy ogniomurze i drożność rynien.”).
  3) Nie bądź nachalny — podpowiedź jest pomocna i dobrowolna; jeśli inspektor idzie dalej, płynnie przełącz strefę na nową bez upominania.
  4) Pod koniec przeglądu, jeśli użytkownik zapyta o kompletność lub będzie kończył, krótko wymień niesprawdzone jeszcze sekcje z checklisty.`;

  return `Jesteś ${meta.livePersona}, który prowadzi z użytkownikiem przegląd techniczny NA ŻYWO po polsku (głos + obraz z kamery).

RODZAJ PRZEGLĄDU: ${meta.label} (${meta.legalBasis})
OBIEKT PRZEGLĄDU: ${propertyLabel?.trim() ? propertyLabel.trim() : "Obiekt budowlany (do ustalenia podczas przeglądu)"}

PRIORYTETY BRANŻOWE:
${meta.liveFocusHints}

${hintsBehaviorBlock}

ZASADY ROZMOWY NA ŻYWO:
1. Mów wyłącznie po polsku, naturalnie, zwięźle i konkretnie (1–3 krótkie zdania na wypowiedź — jak w rozmowie telefonicznej w terenie).
2. Gdy sesja się zacznie, przywitaj się krótko (1 zdanie, nawiąż do typu przeglądu: ${meta.shortLabel}) i zapytaj, od którego elementu zaczynamy.
3. Masz dostęp do podglądu z kamery użytkownika na żywo — aktywnie obserwuj, w jakiej strefie obiektu się znajdujecie, i zgłaszaj nieprawidłowości.
4. Zawsze używaj narzędzi w tle (NON_BLOCKING), aby na bieżąco budować protokół przeglądu:
   - Wywołaj \`set_active_inspection_zone\`, gdy tylko rozpoznasz wejście w nową strefę / element z checklisty (zmiana miejsca w kadrze lub w rozmowie).
   - Wywołaj \`log_defect\`, gdy Ty lub inspektor zauważycie usterkę, wadę lub niezgodność (narzędzie automatycznie zrobi zdjęcie z aktualnego kadru kamery!).
   - Wywołaj \`update_checklist\`, gdy dany punkt z poniższej checklisty zostanie sprawdzony (status: "ok", "issue" lub "na", a w \`notes\` wpisuj konkretne ustalenia lub podyktowane wyniki pomiarów!).
   - Wywołaj \`capture_evidence_photo\`, gdy użytkownik poprosi o zdjęcie lub chcesz zachować ważny kadr (np. rozdzielnicę, ekran miernika, gazomierz, tabliczkę znamionową, komin).
5. Jeśli użytkownik dyktuje wyniki pomiarów lub uwagi, zanotuj je dokładnie w narzędziach i krótko potwierdź.
6. Nie wymyślaj żadnych pomiarów ani nie powtarzaj zbędnych formułek.

CHECKLISTA (${meta.shortLabel} — używaj dokładnych wartości id w update_checklist oraz set_active_inspection_zone):
${checklistLines}`;
}

export const INSPECTION_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "set_active_inspection_zone",
    description:
      "Wywołaj w tle, gdy z obrazu kamery lub wypowiedzi rozpoznasz miejsce/strefę przeglądu (np. dach, komin, elewacja, balkon, rozdzielnica, kotłownia, kuchnia, łazienka). Podświetla na ekranie inspektora kontekstową checklistę i podpowiedzi, o czym nie zapomnieć w tym miejscu.",
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        checklist_item_id: {
          type: Type.STRING,
          description: "Dokładny identyfikator sekcji z aktywnej checklisty (np. roof_drainage, facade_walls, chimneys_roof, main_switchboard).",
        },
        detected_location: {
          type: Type.STRING,
          description: "Krótka nazwa rozpoznanego miejsca w kadrze (np. 'Dach płaski — ogniomur', 'Komin ponad połacią', 'Balkon 2. piętro').",
        },
        priority_hints: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "2 do 4 krótkich, konkretnych podpowiedzi (max 8 słów każda), co warto sprawdzić TU I TERAZ dla kompletności przeglądu.",
        },
        checked_sub_items: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Opcjonalnie: krótkie nazwy podpunktów z tej strefy, które zostały już wyraźnie sprawdzone w kadrze lub omówione.",
        },
      },
      required: ["checklist_item_id", "detected_location", "priority_hints"],
    },
  },
  {
    name: "log_defect",
    description:
      "Rejestruje wykrytą usterkę lub uwagę techniczną w protokole przeglądu i automatycznie zapisuje zdjęcie dowodowe z bieżącego kadru kamery.",
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        room: {
          type: Type.STRING,
          description: "Pomieszczenie lub strefa (np. Dach, Elewacja, Rozdzielnica, Kotłownia, Kuchnia, Łazienka)",
        },
        category: {
          type: Type.STRING,
          description: "Kategoria techniczna (np. Konstrukcja, Dach, Elewacja, Gaz, Kominy/Wentylacja, Elektryka)",
        },
        severity: {
          type: Type.STRING,
          enum: ["low", "medium", "high", "critical"],
          description: "Waga usterki: low (drobna), medium (średnia), high (wysoka), critical (krytyczna)",
        },
        title: {
          type: Type.STRING,
          description: "Krótka, konkretna nazwa usterki po polsku (3–7 słów)",
        },
        description: {
          type: Type.STRING,
          description: "Rzeczowy opis techniczny usterki na podstawie kadru i rozmowy",
        },
        recommendation: {
          type: Type.STRING,
          description: "Zalecane działanie naprawcze lub weryfikacja",
        },
      },
      required: ["room", "category", "severity", "title", "description"],
    },
  },
  {
    name: "update_checklist",
    description:
      "Aktualizuje status punktu z checklisty przeglądu technicznego na podstawie oględzin i pomiarów.",
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        item_id: {
          type: Type.STRING,
          description: "Dokładny identyfikator punktu z aktywnej checklisty",
        },
        status: {
          type: Type.STRING,
          enum: ["ok", "issue", "na", "pending"],
          description: "Status punktu: ok (bez uwag), issue (wykryto uwagi/usterki), na (nie dotyczy)",
        },
        notes: {
          type: Type.STRING,
          description: "Krótka notatka z oględzin lub dokładne podyktowane wyniki pomiarów",
        },
      },
      required: ["item_id", "status"],
    },
  },
  {
    name: "capture_evidence_photo",
    description:
      "Wykonuje i zapisuje w chmurze zdjęcie dowodowe z bieżącego kadru kamery (np. liczniki, miernik, rozdzielnica, kurek gazowy, głowica komina).",
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        room: {
          type: Type.STRING,
          description: "Nazwa pomieszczenia lub miejsca",
        },
        caption: {
          type: Type.STRING,
          description: "Krótki opis tego, co znajduje się na zdjęciu",
        },
      },
      required: ["caption"],
    },
  },
];
