from __future__ import annotations

import re


SUPPORTED_LANGUAGES: dict[str, str] = {
    "en": "English",
    "pl": "Polish",
    "es": "Spanish",
    "pt": "Portuguese",
    "de": "German",
    "fr": "French",
    "ja": "Japanese",
}

DEFAULT_LANGUAGE = "en"

_CJK_RE = re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")


def normalize_language(code: str | None) -> str | None:
    """Normalize locale codes like 'pl-PL', 'pt_BR', 'ja-JP' -> 'pl', 'pt', 'ja'."""
    if not code:
        return None
    primary = re.split(r"[-_]", code.strip().lower())[0]
    return primary if primary in SUPPORTED_LANGUAGES else None


def resolve_language(
    explicit_lang: str | None = None,
    accept_language: str | None = None,
) -> str:
    """Resolve active language from explicit param first, then Accept-Language header, else 'en'."""
    direct = normalize_language(explicit_lang)
    if direct:
        return direct

    if accept_language:
        candidates: list[tuple[float, int, str]] = []
        for idx, raw_part in enumerate(accept_language.split(",")):
            part = raw_part.strip()
            if not part:
                continue
            pieces = part.split(";")
            lang_code = normalize_language(pieces[0])
            if not lang_code:
                continue
            weight = 1.0
            for param in pieces[1:]:
                p = param.strip().lower()
                if p.startswith("q="):
                    try:
                        weight = float(p[2:])
                    except ValueError:
                        weight = 0.0
            candidates.append((weight, -idx, lang_code))
        if candidates:
            candidates.sort(reverse=True)
            return candidates[0][2]

    return DEFAULT_LANGUAGE


def get_language_name(lang: str) -> str:
    return SUPPORTED_LANGUAGES.get(resolve_language(lang), "English")


def contains_cjk(text: str) -> bool:
    """Detect Japanese Kana or CJK Kanji so PDF export selects the Japanese CID font."""
    return bool(text and _CJK_RE.search(text))


CHAT_MESSAGES: dict[str, dict[str, str]] = {
    "en": {
        "date_error": "{date_error} Could you please share valid start and end dates (for example, 'Dec 10 to Dec 14')?",
        "missing_both": "I'd love to plan your trip! Please tell me both your **destination** and **travel dates** (both are required)—and feel free to include budget, views, or food preferences.",
        "missing_destination": "Got your travel dates ({start_date} to {end_date})! Which **destination city** would you like to visit? (Destination is required to start planning.)",
        "missing_dates": "{destination}{duration_hint} sounds wonderful! Could you please share your **travel dates** (e.g., 'Dec 10 to Dec 14' or 'starting next Friday')? Dates are required so I can check live weather and build your schedule.",
        "ask_optional": "Got it — **{destination}** from **{start_date}** to **{end_date}**! Before I generate your itinerary, do you have any preferences for {hints}? (If not, just reply 'no preferences' or 'go ahead' and I'll plan it right away!)",
        "hint_budget": "target budget",
        "hint_views_food": "favorite spot views, attractions, or restaurants/local food",
        "hint_travelers": "number of travelers",
        "hint_pace": "travel pace (relaxed/moderate/compact)",
        "itinerary_ready": "Your {day_count}-day **{destination}** itinerary ({start_date} to {end_date}) is ready! I checked live weather, travel guides, and local venues (estimated total: **${budget:.2f}** for {travelers} traveler(s)). Let me know if you'd like to adjust any day!",
        "itinerary_updated": "I've updated your {destination} itinerary{scope} based on your request: \"{instruction}\". Updated estimated total: **${budget:.2f}**.",
        "question_fallback": "Here is your current itinerary for {destination}. Let me know if you'd like to adjust any day!",
        "validation_error": "Please double-check your trip details: {error}",
    },
    "pl": {
        "date_error": "{date_error} Podaj proszę poprawne daty wyjazdu i powrotu (np. '10 grudnia do 14 grudnia').",
        "missing_both": "Chętnie zaplanuję Twoją podróż! Podaj proszę **kierunek (miasto)** oraz **daty podróży** (oba pola są wymagane) — możesz też dodać budżet, atrakcje lub preferencje kulinarne.",
        "missing_destination": "Mam Twoje daty ({start_date} – {end_date})! Jakie **miasto docelowe** chcesz odwiedzić? (Kierunek jest wymagany, aby rozpocząć planowanie.)",
        "missing_dates": "{destination}{duration_hint} brzmi świetnie! Podaj proszę **daty podróży** (np. '10–14 grudnia' lub 'od przyszłego piątku'). Daty są potrzebne do sprawdzenia prognozy pogody i ułożenia harmonogramu.",
        "ask_optional": "Świetnie — **{destination}** w terminie **{start_date} – {end_date}**! Zanim wygeneruję plan, czy masz preferencje dotyczące: {hints}? (Jeśli nie, napisz po prostu 'brak preferencji' lub 'generuj', a od razu przygotuję plan!)",
        "hint_budget": "budżetu",
        "hint_views_food": "ulubionych widoków, atrakcji lub restauracji i lokalnej kuchni",
        "hint_travelers": "liczby osób",
        "hint_pace": "tempa podróży (spokojne/umiarkowane/intensywne)",
        "itinerary_ready": "Twój {day_count}-dniowy plan podróży do **{destination}** ({start_date} – {end_date}) jest gotowy! Sprawdziłem prognozę pogody, przewodniki oraz lokalne miejsca (szacowany koszt: **${budget:.2f}** dla {travelers} os.). Daj znać, jeśli chcesz zmienić któryś dzień!",
        "itinerary_updated": "Zaktualizowałem plan podróży dla {destination}{scope} zgodnie z Twoją prośbą: „{instruction}”. Nowy szacowany koszt: **${budget:.2f}**.",
        "question_fallback": "Oto Twój aktualny plan podróży do {destination}. Daj znać, jeśli chcesz wprowadzić zmiany!",
        "validation_error": "Sprawdź proszę szczegóły podróży: {error}",
    },
    "es": {
        "date_error": "{date_error} ¿Podrías indicar fechas válidas de inicio y fin (por ejemplo, 'del 10 al 14 de diciembre')?",
        "missing_both": "¡Me encantará planificar tu viaje! Indícame tu **destino** y tus **fechas de viaje** (ambos son obligatorios), y si quieres añade presupuesto, vistas o preferencias gastronómicas.",
        "missing_destination": "¡Tengo tus fechas ({start_date} al {end_date})! ¿Qué **ciudad de destino** te gustaría visitar? (El destino es obligatorio para empezar.)",
        "missing_dates": "¡{destination}{duration_hint} suena genial! ¿Podrías indicarme tus **fechas de viaje** (por ejemplo, 'del 10 al 14 de diciembre')? Las fechas son necesarias para consultar el clima real y organizar el plan.",
        "ask_optional": "¡Perfecto! **{destination}** del **{start_date}** al **{end_date}**. Antes de generar tu itinerario, ¿tienes preferencias sobre {hints}? (Si no, responde 'sin preferencias' o 'adelante' y lo generaré enseguida.)",
        "hint_budget": "presupuesto",
        "hint_views_food": "vistas favoritas, lugares o restaurantes/comida local",
        "hint_travelers": "número de viajeros",
        "hint_pace": "ritmo de viaje (relajado/moderado/intenso)",
        "itinerary_ready": "¡Tu itinerario de {day_count} días para **{destination}** ({start_date} al {end_date}) está listo! Revisé el clima en vivo, guías de viaje y lugares locales (total estimado: **${budget:.2f}** para {travelers} viajero(s)). ¡Avísame si quieres ajustar algún día!",
        "itinerary_updated": "He actualizado tu itinerario de {destination}{scope} según tu petición: «{instruction}». Nuevo total estimado: **${budget:.2f}**.",
        "question_fallback": "Aquí tienes tu itinerario actual para {destination}. ¡Dime si quieres modificar algún día!",
        "validation_error": "Por favor revisa los datos de tu viaje: {error}",
    },
    "pt": {
        "date_error": "{date_error} Pode informar datas válidas de início e fim (por exemplo, '10 a 14 de dezembro')?",
        "missing_both": "Adoraria planejar sua viagem! Por favor, informe o **destino** e as **datas da viagem** (ambos são obrigatórios) — e fique à vontade para incluir orçamento, passeios ou preferências de gastronomia.",
        "missing_destination": "Anotei suas datas ({start_date} a {end_date})! Qual **cidade de destino** você gostaria de visitar? (O destino é obrigatório para começar.)",
        "missing_dates": "{destination}{duration_hint} parece incrível! Pode informar suas **datas de viagem** (ex.: '10 a 14 de dezembro')? As datas são obrigatórias para consultar a previsão do tempo e montar o roteiro.",
        "ask_optional": "Perfeito — **{destination}** de **{start_date}** a **{end_date}**! Antes de gerar seu roteiro, você tem preferências sobre {hints}? (Se não, responda apenas 'sem preferências' ou 'pode seguir' e eu gero agora mesmo!)",
        "hint_budget": "orçamento",
        "hint_views_food": "paisagens, atrações ou restaurantes e culinária local",
        "hint_travelers": "número de viajantes",
        "hint_pace": "ritmo da viagem (tranquilo/moderado/intenso)",
        "itinerary_ready": "Seu roteiro de {day_count} dias para **{destination}** ({start_date} a {end_date}) está pronto! Verifiquei o clima ao vivo, guias e locais recomendados (total estimado: **${budget:.2f}** para {travelers} viajante(s)). Me avise se quiser ajustar algum dia!",
        "itinerary_updated": "Atualizei seu roteiro de {destination}{scope} conforme seu pedido: \"{instruction}\". Novo total estimado: **${budget:.2f}**.",
        "question_fallback": "Aqui está seu roteiro atual para {destination}. Me diga se deseja alterar algum dia!",
        "validation_error": "Verifique os detalhes da sua viagem: {error}",
    },
    "de": {
        "date_error": "{date_error} Bitte gib gültige Start- und Enddaten an (z. B. '10. bis 14. Dezember').",
        "missing_both": "Ich plane deine Reise sehr gern! Bitte nenne mir dein **Reiseziel** und deine **Reisedaten** (beides ist erforderlich) — gern auch Budget, Sehenswürdigkeiten oder kulinarische Vorlieben.",
        "missing_destination": "Deine Reisedaten ({start_date} bis {end_date}) sind notiert! Welche **Zielstadt** möchtest du besuchen? (Ein Reiseziel ist erforderlich.)",
        "missing_dates": "{destination}{duration_hint} klingt großartig! Wann möchtest du reisen (**Start- und Enddatum**, z. B. '10. bis 14. Dezember')? Die Daten sind nötig für die aktuelle Wettervorhersage.",
        "ask_optional": "Verstanden — **{destination}** vom **{start_date}** bis **{end_date}**! Bevor ich den Plan erstelle, hast du Wünsche zu {hints}? (Falls nicht, antworte einfach 'keine Vorlieben' oder 'los geht's'!)",
        "hint_budget": "Budget",
        "hint_views_food": "Aussichtspunkten, Sehenswürdigkeiten oder Restaurants/Küche",
        "hint_travelers": "Anzahl der Reisenden",
        "hint_pace": "Reisetempo (entspannt/moderat/kompakt)",
        "itinerary_ready": "Dein {day_count}-tägiger Reiseplan für **{destination}** ({start_date} bis {end_date}) ist fertig! Ich habe Wetter, Reiseführer und echte Orte geprüft (geschätzte Gesamtkosten: **${budget:.2f}** für {travelers} Person(en)). Sag Bescheid, wenn ich einen Tag anpassen soll!",
        "itinerary_updated": "Ich habe deinen Reiseplan für {destination}{scope} angepasst: „{instruction}“. Neue geschätzte Gesamtkosten: **${budget:.2f}**.",
        "question_fallback": "Hier ist dein aktueller Reiseplan für {destination}. Sag gern Bescheid, falls du etwas ändern möchtest!",
        "validation_error": "Bitte überprüfe deine Reisedaten: {error}",
    },
    "fr": {
        "date_error": "{date_error} Pourriez-vous indiquer des dates valides de début et de fin (ex. : 'du 10 au 14 décembre') ?",
        "missing_both": "Je serais ravi d'organiser votre voyage ! Merci d'indiquer votre **destination** et vos **dates de voyage** (obligatoires), ainsi que votre budget ou vos envies si vous le souhaitez.",
        "missing_destination": "J'ai bien noté vos dates ({start_date} au {end_date}) ! Quelle **ville de destination** souhaitez-vous visiter ? (La destination est obligatoire.)",
        "missing_dates": "{destination}{duration_hint} est un excellent choix ! Quelles sont vos **dates de voyage** (ex. : 'du 10 au 14 décembre') ? Elles sont indispensables pour vérifier la météo en direct.",
        "ask_optional": "Parfait — **{destination}** du **{start_date}** au **{end_date}** ! Avant de générer votre itinéraire, avez-vous des préférences concernant {hints} ? (Sinon, répondez simplement 'aucune préférence' ou 'allez-y' !)",
        "hint_budget": "votre budget",
        "hint_views_food": "vos points de vue, visites ou restaurants/cuisine locale",
        "hint_travelers": "le nombre de voyageurs",
        "hint_pace": "le rythme (détendu/modéré/soutenu)",
        "itinerary_ready": "Votre itinéraire de {day_count} jours pour **{destination}** ({start_date} au {end_date}) est prêt ! J'ai vérifié la météo, les guides et les adresses locales (total estimé : **${budget:.2f}** pour {travelers} voyageur(s)). Dites-moi si vous souhaitez ajuster un jour !",
        "itinerary_updated": "J'ai mis à jour votre itinéraire pour {destination}{scope} selon votre demande : « {instruction} ». Nouveau total estimé : **${budget:.2f}**.",
        "question_fallback": "Voici votre itinéraire actuel pour {destination}. Dites-moi si vous souhaitez modifier un jour !",
        "validation_error": "Veuillez vérifier les détails de votre voyage : {error}",
    },
    "ja": {
        "date_error": "{date_error} 正しい開始日と終了日を教えてください（例：「12月10日から12月14日まで」）。",
        "missing_both": "ご旅行の計画をお手伝いします！**目的地**と**旅行日程**（両方必須）を教えてください。予算や見たい景色・グルメの希望があればぜひ一緒にどうぞ。",
        "missing_destination": "日程（{start_date}〜{end_date}）を承りました！どちらの**都市（目的地）**へ行かれますか？（目的地は必須です）",
        "missing_dates": "{destination}{duration_hint}、素敵ですね！天気予報とスケジュールを確認するため、**旅行日程**（例：「12月10日〜12月14日」や「来週の金曜日から」）を教えてください。",
        "ask_optional": "**{destination}**（**{start_date}**〜**{end_date}**）で承りました！旅程を作成する前に、{hints}についてご希望はありますか？（特になければ「おまかせ」または「そのまま作成」と返信してください！）",
        "hint_budget": "ご予算",
        "hint_views_food": "見たい景色・観光地やレストラン・現地グルメ",
        "hint_travelers": "人数",
        "hint_pace": "旅行のペース（ゆったり／標準／充実）",
        "itinerary_ready": "**{destination}**の{day_count}日間旅程（{start_date}〜{end_date}）が完成しました！天気予報・旅行ガイド・実在スポットを確認して作成しています（{travelers}名様の目安合計：**${budget:.2f}**）。日程の調整があればいつでもお知らせください！",
        "itinerary_updated": "ご要望「{instruction}」に合わせて{destination}の旅程{scope}を更新しました。更新後の目安合計：**${budget:.2f}**。",
        "question_fallback": "こちらが現在の{destination}の旅程です。変更したい日があればお知らせください！",
        "validation_error": "旅行条件をもう一度ご確認ください：{error}",
    },
}


def get_chat_message(lang: str, key: str, **kwargs) -> str:
    resolved = resolve_language(lang)
    table = CHAT_MESSAGES.get(resolved, CHAT_MESSAGES["en"])
    template = table.get(key) or CHAT_MESSAGES["en"][key]
    return template.format(**kwargs)


EXPORT_LABELS: dict[str, dict[str, str]] = {
    "en": {
        "itinerary_suffix": "Itinerary",
        "trip_id": "Trip ID",
        "destination": "Destination",
        "origin": "Origin",
        "route": "Route",
        "budget": "Estimated Budget",
        "trip_duration": "Trip Duration",
        "days_unit": "days",
        "created_at": "Created At",
        "updated_at": "Updated At",
        "not_recorded": "Not recorded",
        "trip_overview": "Trip Overview",
        "intercity_legs": "Inter-City Travel Legs",
        "daily_schedule": "Daily Schedule",
        "day_label": "Day {n}",
        "date": "Date",
        "tba": "TBA",
        "main_attraction": "Main Attraction",
        "time": "Time",
        "address": "Address",
        "description": "Description",
        "none": "None",
        "meal": "Meal Recommendation",
        "notes": "Notes",
        "accommodation": "Accommodation",
        "level_unspecified": "Not specified",
        "note": "Note",
        "budget_breakdown": "Budget Breakdown",
        "item": "Item",
        "amount_usd": "Amount (USD)",
        "transportation": "Transportation",
        "transport_local": "Transport",
        "meals": "Meals",
        "tickets": "Tickets",
        "other": "Other",
        "total": "Total",
        "travel_tips": "Travel Tips",
        "packing_tips": "Packing & Preparation Tips",
        "references": "References",
        "page": "Page {n}",
    },
    "pl": {
        "itinerary_suffix": "Plan podróży",
        "trip_id": "ID podróży",
        "destination": "Kierunek",
        "origin": "Punkt startowy",
        "route": "Trasa",
        "budget": "Szacowany budżet",
        "trip_duration": "Czas trwania",
        "days_unit": "dni",
        "created_at": "Utworzono",
        "updated_at": "Zaktualizowano",
        "not_recorded": "Brak danych",
        "trip_overview": "Podsumowanie podróży",
        "intercity_legs": "Transport między miastami",
        "daily_schedule": "Plan dnia",
        "day_label": "Dzień {n}",
        "date": "Data",
        "tba": "Do ustalenia",
        "main_attraction": "Główna atrakcja",
        "time": "Godziny",
        "address": "Adres",
        "description": "Opis",
        "none": "Brak",
        "meal": "Rekomendacja kulinarna",
        "notes": "Uwagi",
        "accommodation": "Nocleg",
        "level_unspecified": "Nie określono",
        "note": "Notatka",
        "budget_breakdown": "Podział budżetu",
        "item": "Kategoria",
        "amount_usd": "Kwota (USD)",
        "transportation": "Transport",
        "transport_local": "Transport lokalny",
        "meals": "Posiłki",
        "tickets": "Bilety",
        "other": "Inne",
        "total": "Razem",
        "travel_tips": "Wskazówki podróżne",
        "packing_tips": "Co spakować",
        "references": "Źródła",
        "page": "Strona {n}",
    },
    "es": {
        "itinerary_suffix": "Itinerario",
        "trip_id": "ID del viaje",
        "destination": "Destino",
        "origin": "Origen",
        "route": "Ruta",
        "budget": "Presupuesto estimado",
        "trip_duration": "Duración",
        "days_unit": "días",
        "created_at": "Creado",
        "updated_at": "Actualizado",
        "not_recorded": "No registrado",
        "trip_overview": "Resumen del viaje",
        "intercity_legs": "Transporte entre ciudades",
        "daily_schedule": "Programa diario",
        "day_label": "Día {n}",
        "date": "Fecha",
        "tba": "Por definir",
        "main_attraction": "Atracción principal",
        "time": "Horario",
        "address": "Dirección",
        "description": "Descripción",
        "none": "Ninguna",
        "meal": "Recomendación gastronómica",
        "notes": "Notas",
        "accommodation": "Alojamiento",
        "level_unspecified": "No especificado",
        "note": "Nota",
        "budget_breakdown": "Desglose del presupuesto",
        "item": "Concepto",
        "amount_usd": "Importe (USD)",
        "transportation": "Transporte",
        "transport_local": "Transporte local",
        "meals": "Comidas",
        "tickets": "Entradas",
        "other": "Otros",
        "total": "Total",
        "travel_tips": "Consejos de viaje",
        "packing_tips": "Qué llevar",
        "references": "Referencias",
        "page": "Página {n}",
    },
    "pt": {
        "itinerary_suffix": "Roteiro",
        "trip_id": "ID da viagem",
        "destination": "Destino",
        "origin": "Origem",
        "route": "Rota",
        "budget": "Orçamento estimado",
        "trip_duration": "Duração",
        "days_unit": "dias",
        "created_at": "Criado em",
        "updated_at": "Atualizado em",
        "not_recorded": "Não registrado",
        "trip_overview": "Resumo da viagem",
        "intercity_legs": "Transporte entre cidades",
        "daily_schedule": "Programação diária",
        "day_label": "Dia {n}",
        "date": "Data",
        "tba": "A definir",
        "main_attraction": "Atração principal",
        "time": "Horário",
        "address": "Endereço",
        "description": "Descrição",
        "none": "Nenhum",
        "meal": "Sugestão gastronômica",
        "notes": "Notas",
        "accommodation": "Hospedagem",
        "level_unspecified": "Não especificado",
        "note": "Nota",
        "budget_breakdown": "Detalhamento do orçamento",
        "item": "Item",
        "amount_usd": "Valor (USD)",
        "transportation": "Transporte",
        "transport_local": "Transporte local",
        "meals": "Refeições",
        "tickets": "Ingressos",
        "other": "Outros",
        "total": "Total",
        "travel_tips": "Dicas de viagem",
        "packing_tips": "O que levar",
        "references": "Referências",
        "page": "Página {n}",
    },
    "de": {
        "itinerary_suffix": "Reiseplan",
        "trip_id": "Reise-ID",
        "destination": "Reiseziel",
        "origin": "Startort",
        "route": "Route",
        "budget": "Geschätztes Budget",
        "trip_duration": "Reisedauer",
        "days_unit": "Tage",
        "created_at": "Erstellt am",
        "updated_at": "Aktualisiert am",
        "not_recorded": "Nicht erfasst",
        "trip_overview": "Reiseübersicht",
        "intercity_legs": "Fernverkehr",
        "daily_schedule": "Tagesprogramm",
        "day_label": "Tag {n}",
        "date": "Datum",
        "tba": "Offen",
        "main_attraction": "Hauptsehenswürdigkeit",
        "time": "Zeit",
        "address": "Adresse",
        "description": "Beschreibung",
        "none": "Keine",
        "meal": "Restaurant-Empfehlung",
        "notes": "Hinweise",
        "accommodation": "Unterkunft",
        "level_unspecified": "Nicht angegeben",
        "note": "Notiz",
        "budget_breakdown": "Budgetaufschlüsselung",
        "item": "Posten",
        "amount_usd": "Betrag (USD)",
        "transportation": "Transport",
        "transport_local": "Nahverkehr",
        "meals": "Verpflegung",
        "tickets": "Eintritte",
        "other": "Sonstiges",
        "total": "Gesamt",
        "travel_tips": "Reisetipps",
        "packing_tips": "Packtipps",
        "references": "Quellen",
        "page": "Seite {n}",
    },
    "fr": {
        "itinerary_suffix": "Itinéraire",
        "trip_id": "ID du voyage",
        "destination": "Destination",
        "origin": "Départ",
        "route": "Trajet",
        "budget": "Budget estimé",
        "trip_duration": "Durée",
        "days_unit": "jours",
        "created_at": "Créé le",
        "updated_at": "Mis à jour le",
        "not_recorded": "Non enregistré",
        "trip_overview": "Aperçu du voyage",
        "intercity_legs": "Trajets entre villes",
        "daily_schedule": "Programme quotidien",
        "day_label": "Jour {n}",
        "date": "Date",
        "tba": "À définir",
        "main_attraction": "Visite principale",
        "time": "Horaires",
        "address": "Adresse",
        "description": "Description",
        "none": "Aucun",
        "meal": "Recommandation repas",
        "notes": "Notes",
        "accommodation": "Hébergement",
        "level_unspecified": "Non précisé",
        "note": "Remarque",
        "budget_breakdown": "Répartition du budget",
        "item": "Catégorie",
        "amount_usd": "Montant (USD)",
        "transportation": "Transports",
        "transport_local": "Transport local",
        "meals": "Repas",
        "tickets": "Billets",
        "other": "Autres",
        "total": "Total",
        "travel_tips": "Conseils de voyage",
        "packing_tips": "Conseils bagages",
        "references": "Références",
        "page": "Page {n}",
    },
    "ja": {
        "itinerary_suffix": "旅程",
        "trip_id": "旅程ID",
        "destination": "目的地",
        "origin": "出発地",
        "route": "ルート",
        "budget": "予算目安",
        "trip_duration": "日数",
        "days_unit": "日間",
        "created_at": "作成日時",
        "updated_at": "更新日時",
        "not_recorded": "未記録",
        "trip_overview": "旅行の概要",
        "intercity_legs": "都市間移動",
        "daily_schedule": "日別スケジュール",
        "day_label": "{n}日目",
        "date": "日付",
        "tba": "未定",
        "main_attraction": "メインスポット",
        "time": "時間",
        "address": "住所",
        "description": "説明",
        "none": "なし",
        "meal": "おすすめ食事",
        "notes": "メモ",
        "accommodation": "宿泊先",
        "level_unspecified": "指定なし",
        "note": "補足",
        "budget_breakdown": "予算内訳",
        "item": "項目",
        "amount_usd": "金額 (USD)",
        "transportation": "交通費",
        "transport_local": "現地交通",
        "meals": "食費",
        "tickets": "入場料",
        "other": "その他",
        "total": "合計",
        "travel_tips": "旅行のヒント",
        "packing_tips": "持ち物・準備アドバイス",
        "references": "参考情報",
        "page": "{n} ページ",
    },
}


def get_export_labels(lang: str) -> dict[str, str]:
    return EXPORT_LABELS.get(resolve_language(lang), EXPORT_LABELS["en"])


# Localized WMO weather codes (keeps Open-Meteo Redis cache language-agnostic)
WMO_WEATHER_I18N: dict[int, dict[str, str]] = {
    0: {"en": "Clear sky", "pl": "Bezchmurnie", "es": "Despejado", "pt": "Céu limpo", "de": "Klarer Himmel", "fr": "Ciel dégagé", "ja": "快晴"},
    1: {"en": "Mainly clear", "pl": "Przeważnie bezchmurnie", "es": "Mayormente despejado", "pt": "Predominantemente limpo", "de": "Überwiegend klar", "fr": "Plutôt dégagé", "ja": "晴れ"},
    2: {"en": "Partly cloudy", "pl": "Częściowe zachmurzenie", "es": "Parcialmente nublado", "pt": "Parcialmente nublado", "de": "Teilweise bewölkt", "fr": "Partiellement nuageux", "ja": "一部曇り"},
    3: {"en": "Overcast", "pl": "Pochmurno", "es": "Nublado", "pt": "Encoberto", "de": "Bedeckt", "fr": "Couvert", "ja": "曇り"},
    45: {"en": "Fog", "pl": "Mgła", "es": "Niebla", "pt": "Nevoeiro", "de": "Nebel", "fr": "Brouillard", "ja": "霧"},
    48: {"en": "Depositing rime fog", "pl": "Mgła osadzająca szadź", "es": "Niebla helada", "pt": "Nevoeiro congelante", "de": "Reifnebel", "fr": "Brouillard givrant", "ja": "着氷性の霧"},
    51: {"en": "Light drizzle", "pl": "Lekka mżawka", "es": "Llovizna ligera", "pt": "Chuvisco fraco", "de": "Leichter Nieselregen", "fr": "Bruine légère", "ja": "弱い霧雨"},
    53: {"en": "Moderate drizzle", "pl": "Umiarkowana mżawka", "es": "Llovizna moderada", "pt": "Chuvisco moderado", "de": "Mäßiger Nieselregen", "fr": "Bruine modérée", "ja": "霧雨"},
    55: {"en": "Dense drizzle", "pl": "Gęsta mżawka", "es": "Llovizna densa", "pt": "Chuvisco forte", "de": "Starker Nieselregen", "fr": "Bruine dense", "ja": "強い霧雨"},
    56: {"en": "Light freezing drizzle", "pl": "Lekka marznąca mżawka", "es": "Llovizna helada ligera", "pt": "Chuvisco congelante fraco", "de": "Leichter gefrierender Nieselregen", "fr": "Bruine verglaçante légère", "ja": "弱い着氷性霧雨"},
    57: {"en": "Dense freezing drizzle", "pl": "Gęsta marznąca mżawka", "es": "Llovizna helada densa", "pt": "Chuvisco congelante forte", "de": "Starker gefrierender Nieselregen", "fr": "Bruine verglaçante dense", "ja": "強い着氷性霧雨"},
    61: {"en": "Slight rain", "pl": "Lekki deszcz", "es": "Lluvia ligera", "pt": "Chuva fraca", "de": "Leichter Regen", "fr": "Pluie faible", "ja": "小雨"},
    63: {"en": "Moderate rain", "pl": "Umiarkowany deszcz", "es": "Lluvia moderada", "pt": "Chuva moderada", "de": "Mäßiger Regen", "fr": "Pluie modérée", "ja": "雨"},
    65: {"en": "Heavy rain", "pl": "Silny deszcz", "es": "Lluvia intensa", "pt": "Chuva forte", "de": "Starker Regen", "fr": "Pluie forte", "ja": "大雨"},
    66: {"en": "Light freezing rain", "pl": "Lekki marznący deszcz", "es": "Lluvia helada ligera", "pt": "Chuva congelante fraca", "de": "Leichter gefrierender Regen", "fr": "Pluie verglaçante légère", "ja": "弱い凍雨"},
    67: {"en": "Heavy freezing rain", "pl": "Silny marznący deszcz", "es": "Lluvia helada intensa", "pt": "Chuva congelante forte", "de": "Starker gefrierender Regen", "fr": "Pluie verglaçante forte", "ja": "強い凍雨"},
    71: {"en": "Slight snow fall", "pl": "Lekkie opady śniegu", "es": "Nevada ligera", "pt": "Neve fraca", "de": "Leichter Schneefall", "fr": "Faibles chutes de neige", "ja": "小雪"},
    73: {"en": "Moderate snow fall", "pl": "Umiarkowane opady śniegu", "es": "Nevada moderada", "pt": "Neve moderada", "de": "Mäßiger Schneefall", "fr": "Chutes de neige modérées", "ja": "雪"},
    75: {"en": "Heavy snow fall", "pl": "Silne opady śniegu", "es": "Nevada intensa", "pt": "Neve forte", "de": "Starker Schneefall", "fr": "Fortes chutes de neige", "ja": "大雪"},
    77: {"en": "Snow grains", "pl": "Śnieg ziarnisty", "es": "Granizo fino", "pt": "Grãos de neve", "de": "Schneegriesel", "fr": "Neige en grains", "ja": "霧雪"},
    80: {"en": "Slight rain showers", "pl": "Przelotny lekki deszcz", "es": "Chubascos ligeros", "pt": "Pancadas fracas de chuva", "de": "Leichte Regenschauer", "fr": "Averses faibles", "ja": "弱いにわか雨"},
    81: {"en": "Moderate rain showers", "pl": "Przelotny deszcz", "es": "Chubascos moderados", "pt": "Pancadas moderadas de chuva", "de": "Mäßige Regenschauer", "fr": "Averses modérées", "ja": "にわか雨"},
    82: {"en": "Violent rain showers", "pl": "Gwałtowne ulewy", "es": "Chubascos fuertes", "pt": "Pancadas fortes de chuva", "de": "Starke Regenschauer", "fr": "Fortes averses", "ja": "激しいにわか雨"},
    85: {"en": "Slight snow showers", "pl": "Przelotny lekki śnieg", "es": "Chubascos de nieve ligeros", "pt": "Pancadas fracas de neve", "de": "Leichte Schneeschauer", "fr": "Faibles averses de neige", "ja": "弱いにわか雪"},
    86: {"en": "Heavy snow showers", "pl": "Przelotny silny śnieg", "es": "Chubascos de nieve intensos", "pt": "Pancadas fortes de neve", "de": "Starke Schneeschauer", "fr": "Fortes averses de neige", "ja": "激しいにわか雪"},
    95: {"en": "Thunderstorm", "pl": "Burza", "es": "Tormenta eléctrica", "pt": "Tempestade", "de": "Gewitter", "fr": "Orage", "ja": "雷雨"},
    96: {"en": "Thunderstorm with slight hail", "pl": "Burza z drobnym gradem", "es": "Tormenta con granizo ligero", "pt": "Tempestade com granizo fraco", "de": "Gewitter mit leichtem Hagel", "fr": "Orage avec petite grêle", "ja": "ひょうを伴う雷雨"},
    99: {"en": "Thunderstorm with heavy hail", "pl": "Burza z silnym gradem", "es": "Tormenta con granizo fuerte", "pt": "Tempestade com granizo forte", "de": "Gewitter mit starkem Hagel", "fr": "Orage avec forte grêle", "ja": "強いひょうを伴う雷雨"},
}


def translate_weather_code(code: int | None, lang: str = "en") -> str | None:
    if code is None:
        return None
    resolved = resolve_language(lang)
    entry = WMO_WEATHER_I18N.get(int(code))
    if not entry:
        return f"Weather code {code}"
    return entry.get(resolved) or entry["en"]