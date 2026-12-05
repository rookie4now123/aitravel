from __future__ import annotations

from datetime import date
from typing import Any

from app.schemas.trip import (
    BudgetBreakdown,
    DayPlan,
    HotelItem,
    Itinerary,
    MealItem,
    SpotItem,
    TransportItem,
    TravelLeg,
)


def _build_demo_warsaw_miami_la() -> Itinerary:
    return Itinerary(
        trip_id="demo_warsaw_miami_la",
        destination="Miami → Los Angeles",
        origin="Warsaw",
        destinations=["Miami", "Los Angeles"],
        summary=(
            "A 10-day door-to-door transatlantic adventure from Warsaw to sunny Miami and Los Angeles "
            "for 2 travelers, featuring Art Deco beaches, authentic Cuban cuisine, Hollywood sunset views, "
            "and realistic flight pacing with jet-lag recovery built in."
        ),
        intercity_legs=[
            TravelLeg(
                from_city="Warsaw",
                to_city="Miami",
                mode="flight",
                departure_day=1,
                estimated_distance_km=8575.0,
                estimated_duration_hours=11.5,
                estimated_cost=920.0,
                from_latitude=52.2297,
                from_longitude=21.0122,
                to_latitude=25.7617,
                to_longitude=-80.1918,
                booking_url="https://www.google.com/travel/flights?q=Flights+from+Warsaw+to+Miami",
                notes="Direct LOT Polish Airlines WAW → MIA (~11h 30m). Light arrival evening planned for jet lag.",
            ),
            TravelLeg(
                from_city="Miami",
                to_city="Los Angeles",
                mode="flight",
                departure_day=5,
                estimated_distance_km=3760.0,
                estimated_duration_hours=5.7,
                estimated_cost=360.0,
                from_latitude=25.7617,
                from_longitude=-80.1918,
                to_latitude=34.0522,
                to_longitude=-118.2437,
                booking_url="https://www.google.com/travel/flights?q=Flights+from+Miami+to+Los+Angeles",
                notes="Nonstop morning flight MIA → LAX (~5h 40m; gain 3 hours flying west).",
            ),
            TravelLeg(
                from_city="Los Angeles",
                to_city="Warsaw",
                mode="flight",
                departure_day=10,
                estimated_distance_km=9640.0,
                estimated_duration_hours=12.0,
                estimated_cost=980.0,
                from_latitude=34.0522,
                from_longitude=-118.2437,
                to_latitude=52.2297,
                to_longitude=21.0122,
                booking_url="https://www.google.com/travel/flights?q=Flights+from+Los+Angeles+to+Warsaw",
                notes="Direct overnight return flight LAX → WAW (~12h).",
            ),
        ],
        days=[
            DayPlan(
                day_index=1,
                date=date(2026, 12, 10),
                city="Miami",
                theme="Transatlantic Arrival & South Beach Stroll",
                spots=[
                    SpotItem(
                        name="Ocean Drive & Art Deco Historic District",
                        start_time="17:00",
                        end_time="19:30",
                        description="Gentle jet-lag-friendly evening walk along neon-lit Art Deco architecture and palm-lined beach promenade.",
                        estimated_cost=0.0,
                        location="Miami Beach",
                        latitude=25.7814,
                        longitude=-80.1300,
                    )
                ],
                meals=[
                    MealItem(
                        name="Puerto Sagua Restaurant",
                        meal_type="dinner",
                        estimated_cost=58.0,
                        notes="Classic Cuban ropa vieja and plantains near South Beach; mild seasoning available.",
                    )
                ],
                hotel=HotelItem(
                    name="The Betsy Hotel, South Beach",
                    level="Comfortable",
                    estimated_cost=240.0,
                    location="Miami Beach",
                    latitude=25.7866,
                    longitude=-80.1297,
                ),
                transport=[
                    TransportItem(
                        mode="taxi",
                        from_place="Miami International Airport (MIA)",
                        to_place="The Betsy Hotel, South Beach",
                        estimated_cost=35.0,
                        duration="25 minutes",
                    )
                ],
                notes=["Current travel pace: relaxed", "Light first evening after the 11.5h flight from Warsaw."],
            ),
            DayPlan(
                day_index=2,
                date=date(2026, 12, 11),
                city="Miami",
                theme="Wynwood Street Art & Little Havana",
                spots=[
                    SpotItem(
                        name="Wynwood Walls",
                        start_time="10:30",
                        end_time="13:00",
                        description="Open-air contemporary mural museum perfect for sunny photography and relaxed wandering.",
                        estimated_cost=24.0,
                        location="Wynwood, Miami",
                        latitude=25.8011,
                        longitude=-80.1994,
                    )
                ],
                meals=[
                    MealItem(
                        name="Versailles Restaurant (Little Havana)",
                        meal_type="lunch",
                        estimated_cost=52.0,
                        notes="Iconic Calle Ocho Cuban eatery — try the Cubano sandwich and cafecito.",
                    )
                ],
                hotel=HotelItem(
                    name="The Betsy Hotel, South Beach",
                    level="Comfortable",
                    estimated_cost=240.0,
                    location="Miami Beach",
                    latitude=25.7866,
                    longitude=-80.1297,
                ),
                transport=[
                    TransportItem(
                        mode="taxi",
                        from_place="South Beach",
                        to_place="Wynwood Walls",
                        estimated_cost=22.0,
                        duration="20 minutes",
                    )
                ],
                notes=["Current travel pace: relaxed", "Warm sunny 26°C forecast — ideal for outdoor murals."],
            ),
            DayPlan(
                day_index=3,
                date=date(2026, 12, 12),
                city="Miami",
                theme="Vizcaya Gardens & Biscayne Bay Sunset",
                spots=[
                    SpotItem(
                        name="Vizcaya Museum and Gardens",
                        start_time="10:30",
                        end_time="13:30",
                        description="Gilded-Age bayside villa with lush Italian-style waterfront gardens and shaded indoor rooms.",
                        estimated_cost=50.0,
                        location="Coconut Grove, Miami",
                        latitude=25.7444,
                        longitude=-80.2105,
                    )
                ],
                meals=[
                    MealItem(
                        name="Joe's Stone Crab Take Away",
                        meal_type="dinner",
                        estimated_cost=95.0,
                        notes="Miami institution for fresh Florida stone crab claws and key lime pie.",
                    )
                ],
                hotel=HotelItem(
                    name="The Betsy Hotel, South Beach",
                    level="Comfortable",
                    estimated_cost=240.0,
                    location="Miami Beach",
                    latitude=25.7866,
                    longitude=-80.1297,
                ),
                transport=[
                    TransportItem(
                        mode="taxi",
                        from_place="South Beach",
                        to_place="Vizcaya Museum and Gardens",
                        estimated_cost=26.0,
                        duration="25 minutes",
                    )
                ],
                notes=["Current travel pace: relaxed", "Catch golden hour sunset at South Pointe Park Pier (~5:30 PM)."],
            ),
            DayPlan(
                day_index=4,
                date=date(2026, 12, 13),
                city="Miami",
                theme="Key Biscayne Beach & Relaxed Afternoon",
                spots=[
                    SpotItem(
                        name="Bill Baggs Cape Florida State Park",
                        start_time="10:30",
                        end_time="14:30",
                        description="Tranquil lighthouse beach away from crowds with calm turquoise Atlantic water.",
                        estimated_cost=8.0,
                        location="Key Biscayne, Miami",
                        latitude=25.6752,
                        longitude=-80.1597,
                    )
                ],
                meals=[
                    MealItem(
                        name="Boater's Grill",
                        meal_type="lunch",
                        estimated_cost=64.0,
                        notes="Waterfront grilled mahi-mahi right inside the harbor.",
                    )
                ],
                hotel=HotelItem(
                    name="The Betsy Hotel, South Beach",
                    level="Comfortable",
                    estimated_cost=240.0,
                    location="Miami Beach",
                    latitude=25.7866,
                    longitude=-80.1297,
                ),
                transport=[
                    TransportItem(
                        mode="taxi",
                        from_place="South Beach",
                        to_place="Bill Baggs Cape Florida State Park",
                        estimated_cost=30.0,
                        duration="28 minutes",
                    )
                ],
                notes=["Current travel pace: relaxed", "Pack bags tonight for tomorrow morning's flight to Los Angeles."],
            ),
            DayPlan(
                day_index=5,
                date=date(2026, 12, 14),
                city="Los Angeles",
                theme="Flight to LA & Santa Monica Pier Sunset",
                spots=[
                    SpotItem(
                        name="Santa Monica Pier & Palisades Park",
                        start_time="15:30",
                        end_time="18:00",
                        description="Classic Pacific Coast sunset over the ocean right after settling into Santa Monica.",
                        estimated_cost=0.0,
                        location="Santa Monica, Los Angeles",
                        latitude=34.0083,
                        longitude=-118.4987,
                    )
                ],
                meals=[
                    MealItem(
                        name="Tar & Roses",
                        meal_type="dinner",
                        estimated_cost=88.0,
                        notes="Wood-fired seasonal California plates in downtown Santa Monica.",
                    )
                ],
                hotel=HotelItem(
                    name="Palihouse Santa Monica",
                    level="Comfortable",
                    estimated_cost=255.0,
                    location="Santa Monica, Los Angeles",
                    latitude=34.0226,
                    longitude=-118.4998,
                ),
                transport=[
                    TransportItem(
                        mode="taxi",
                        from_place="LAX Airport",
                        to_place="Palihouse Santa Monica",
                        estimated_cost=38.0,
                        duration="30 minutes",
                    )
                ],
                notes=["Current travel pace: relaxed", "Morning flight MIA → LAX; you gain 3 hours flying west!"],
            ),
            DayPlan(
                day_index=6,
                date=date(2026, 12, 15),
                city="Los Angeles",
                theme="The Getty Center & Architectural Views",
                spots=[
                    SpotItem(
                        name="The Getty Center",
                        start_time="10:30",
                        end_time="14:30",
                        description="Free hilltop art museum with travertine architecture, central gardens, and sweeping LA panoramas.",
                        estimated_cost=0.0,
                        location="Brentwood, Los Angeles",
                        latitude=34.0780,
                        longitude=-118.4741,
                    )
                ],
                meals=[
                    MealItem(
                        name="Grand Central Market",
                        meal_type="lunch",
                        estimated_cost=44.0,
                        notes="Historic LA food hall — choose from artisan tacos, ramen, or sourdough melts.",
                    )
                ],
                hotel=HotelItem(
                    name="Palihouse Santa Monica",
                    level="Comfortable",
                    estimated_cost=255.0,
                    location="Santa Monica, Los Angeles",
                    latitude=34.0226,
                    longitude=-118.4998,
                ),
                transport=[
                    TransportItem(
                        mode="taxi",
                        from_place="Santa Monica",
                        to_place="The Getty Center",
                        estimated_cost=24.0,
                        duration="22 minutes",
                    )
                ],
                notes=["Current travel pace: relaxed", "Reserve free timed entry online for The Getty."],
            ),
            DayPlan(
                day_index=7,
                date=date(2026, 12, 16),
                city="Los Angeles",
                theme="Griffith Observatory & Hollywood Sign Sunset",
                spots=[
                    SpotItem(
                        name="Griffith Observatory",
                        start_time="15:00",
                        end_time="18:30",
                        description="Iconic hillside observatory offering panoramic sunset views of the Hollywood Sign and city lights.",
                        estimated_cost=0.0,
                        location="Griffith Park, Los Angeles",
                        latitude=34.1184,
                        longitude=-118.3004,
                    )
                ],
                meals=[
                    MealItem(
                        name="Kismet (Los Feliz)",
                        meal_type="dinner",
                        estimated_cost=78.0,
                        notes="Vibrant Mediterranean-Californian dining right at the foot of Griffith Park.",
                    )
                ],
                hotel=HotelItem(
                    name="Palihouse Santa Monica",
                    level="Comfortable",
                    estimated_cost=255.0,
                    location="Santa Monica, Los Angeles",
                    latitude=34.0226,
                    longitude=-118.4998,
                ),
                transport=[
                    TransportItem(
                        mode="taxi",
                        from_place="Santa Monica",
                        to_place="Griffith Observatory",
                        estimated_cost=34.0,
                        duration="40 minutes",
                    )
                ],
                notes=["Current travel pace: relaxed", "Bring a light jacket — hilltop breeze cools down quickly after sunset."],
            ),
            DayPlan(
                day_index=8,
                date=date(2026, 12, 17),
                city="Los Angeles",
                theme="Venice Canals & Abbot Kinney Cafes",
                spots=[
                    SpotItem(
                        name="Venice Canals Historic District",
                        start_time="10:30",
                        end_time="13:00",
                        description="Peaceful pedestrian bridges and picturesque canal walkways followed by boutique coffee shops on Abbot Kinney.",
                        estimated_cost=0.0,
                        location="Venice, Los Angeles",
                        latitude=33.9831,
                        longitude=-118.4682,
                    )
                ],
                meals=[
                    MealItem(
                        name="Gjelina",
                        meal_type="lunch",
                        estimated_cost=72.0,
                        notes="Acclaimed wood-oven pizzas and seasonal vegetable dishes on Abbot Kinney Blvd.",
                    )
                ],
                hotel=HotelItem(
                    name="Palihouse Santa Monica",
                    level="Comfortable",
                    estimated_cost=255.0,
                    location="Santa Monica, Los Angeles",
                    latitude=34.0226,
                    longitude=-118.4998,
                ),
                transport=[
                    TransportItem(
                        mode="bus",
                        from_place="Santa Monica",
                        to_place="Venice Canals",
                        estimated_cost=6.0,
                        duration="15 minutes",
                    )
                ],
                notes=["Current travel pace: relaxed", "Easy coastal day close to your hotel."],
            ),
            DayPlan(
                day_index=9,
                date=date(2026, 12, 18),
                city="Los Angeles",
                theme="The Broad & Downtown LA Culture",
                spots=[
                    SpotItem(
                        name="The Broad Contemporary Art Museum",
                        start_time="11:00",
                        end_time="13:30",
                        description="Architectural honeycomb landmark featuring Yayoi Kusama Infinity Rooms and postwar art.",
                        estimated_cost=0.0,
                        location="Downtown Los Angeles",
                        latitude=34.0545,
                        longitude=-118.2506,
                    )
                ],
                meals=[
                    MealItem(
                        name="Bestia",
                        meal_type="dinner",
                        estimated_cost=110.0,
                        notes="Celebrated Arts District Italian restaurant for a memorable final dinner.",
                    )
                ],
                hotel=HotelItem(
                    name="Palihouse Santa Monica",
                    level="Comfortable",
                    estimated_cost=255.0,
                    location="Santa Monica, Los Angeles",
                    latitude=34.0226,
                    longitude=-118.4998,
                ),
                transport=[
                    TransportItem(
                        mode="metro",
                        from_place="Downtown Santa Monica Station",
                        to_place="Grand Ave Arts / Bunker Hill",
                        estimated_cost=7.0,
                        duration="45 minutes",
                    )
                ],
                notes=["Current travel pace: relaxed", "E Line Metro avoids downtown LA highway traffic."],
            ),
            DayPlan(
                day_index=10,
                date=date(2026, 12, 19),
                city="Los Angeles",
                theme="Morning Coffee Walk & Return Flight to Warsaw",
                spots=[
                    SpotItem(
                        name="Montana Avenue Boutique Stroll",
                        start_time="10:00",
                        end_time="12:00",
                        description="Relaxed final morning coffee and souvenir walk before heading to LAX.",
                        estimated_cost=0.0,
                        location="Santa Monica, Los Angeles",
                        latitude=34.0319,
                        longitude=-118.4969,
                    )
                ],
                meals=[
                    MealItem(
                        name="Huckleberry Bakery & Cafe",
                        meal_type="lunch",
                        estimated_cost=46.0,
                        notes="Fresh organic pastries and sandwiches before your airport transfer.",
                    )
                ],
                hotel=None,
                transport=[
                    TransportItem(
                        mode="taxi",
                        from_place="Santa Monica",
                        to_place="LAX International Terminal",
                        estimated_cost=40.0,
                        duration="35 minutes",
                    )
                ],
                notes=["Current travel pace: relaxed", "Arrive at LAX 3 hours before your overnight flight back to Warsaw."],
            ),
        ],
        estimated_budget=5436.0,
        budget_breakdown=BudgetBreakdown(
            transport=2522.0,
            hotel=2235.0,
            meals=597.0,
            tickets=82.0,
            other=0.0,
            total=5436.0,
        ),
        tips=[
            "Apply for US ESTA authorization at least 72 hours before departing Warsaw.",
            "Book free timed tickets for The Getty Center and The Broad 2–3 weeks in advance.",
            "In Miami and LA, rideshares (Uber/Lyft) and the LA E Line Metro save significant parking fees.",
        ],
        packing_tips=[
            "Multi-climate layering: wear a packable down jacket leaving snowy Warsaw (0°C) that folds neatly into carry-on upon landing in tropical Miami (26°C).",
            "Bring swimwear, sunglasses, and SPF 50 sunscreen for Miami Beach + a light windbreaker for breezy Los Angeles evenings (14–19°C).",
            "Pack a Type A/B US power adapter (120V) and a sleep mask for the 6–9 hour timezone shifts.",
        ],
        source_notes=[
            "[Instant Demo] Pre-cached showcase itinerary (0 LLM tokens consumed).",
            "[Agent Tool] plan_intercity_route(Warsaw → Miami → Los Angeles → Warsaw)",
            "[Agent Tool] fetch_weather_forecast(Miami & Los Angeles) + fetch_wikivoyage_guide + search_places",
            "[Agent Critic] PASSED (weather=5/5, budget=5/5, notes=5/5, grounding=5/5).",
        ],
    )


def _build_demo_krakow_winter() -> Itinerary:
    return Itinerary(
        trip_id="demo_krakow_winter",
        destination="Krakow",
        origin=None,
        destinations=["Krakow"],
        summary=(
            "A cozy 3-day winter weekend in Krakow for 2 travelers, adapted for snowfall with indoor "
            "royal chambers, atmospheric Kazimierz cafes, authentic Polish dishes, and a golden-hour hilltop sunset."
        ),
        intercity_legs=[],
        days=[
            DayPlan(
                day_index=1,
                date=date(2026, 12, 11),
                city="Krakow",
                theme="Old Town Arrival & Illuminated Market Square",
                spots=[
                    SpotItem(
                        name="Main Market Square & Cloth Hall (Sukiennice)",
                        start_time="10:30",
                        end_time="13:00",
                        description="Explore Europe's largest medieval square, warm up inside the historic Cloth Hall gallery, and hear the hourly bugle call.",
                        estimated_cost=14.0,
                        location="Old Town, Krakow",
                        latitude=50.0619,
                        longitude=19.9368,
                    )
                ],
                meals=[
                    MealItem(
                        name="Wierzynek",
                        meal_type="lunch",
                        estimated_cost=95.0,
                        notes="Historic Polish dining right on the square — try żurek soup and roast duck.",
                    )
                ],
                hotel=HotelItem(
                    name="Hotel Polski Pod Białym Orłem",
                    level="Comfortable",
                    estimated_cost=165.0,
                    location="Old Town, Krakow",
                    latitude=50.0642,
                    longitude=19.9412,
                ),
                transport=[
                    TransportItem(
                        mode="walking",
                        from_place="Hotel Polski Pod Białym Orłem",
                        to_place="Main Market Square",
                        estimated_cost=0.0,
                        duration="6 minutes",
                    )
                ],
                notes=["Current travel pace: relaxed", "Start late around 10:30 AM and enjoy winter lights at dusk (~3:45 PM)."],
            ),
            DayPlan(
                day_index=2,
                date=date(2026, 12, 12),
                city="Krakow",
                theme="Snow-Adapted Indoor Royal Castle & Underground Museum",
                spots=[
                    SpotItem(
                        name="Wawel Royal Castle State Rooms & Cathedral",
                        start_time="10:30",
                        end_time="13:30",
                        description="Sheltered indoor royal Renaissance chambers and cathedral crypts chosen specifically for snowy weather.",
                        estimated_cost=36.0,
                        location="Wawel Hill, Krakow",
                        latitude=50.0540,
                        longitude=19.9354,
                    )
                ],
                meals=[
                    MealItem(
                        name="Pod Wawelem Kompania Kuflowa",
                        meal_type="lunch",
                        estimated_cost=62.0,
                        notes="Hearty warm Polish comfort food directly below Wawel Hill.",
                    )
                ],
                hotel=HotelItem(
                    name="Hotel Polski Pod Białym Orłem",
                    level="Comfortable",
                    estimated_cost=165.0,
                    location="Old Town, Krakow",
                    latitude=50.0642,
                    longitude=19.9412,
                ),
                transport=[
                    TransportItem(
                        mode="tram",
                        from_place="Old Town",
                        to_place="Wawel Hill",
                        estimated_cost=4.0,
                        duration="10 minutes",
                    )
                ],
                notes=["Current travel pace: relaxed", "Indoor-adapted for snowy conditions (0°C)."],
            ),
            DayPlan(
                day_index=3,
                date=date(2026, 12, 13),
                city="Krakow",
                theme="Kazimierz Quarter & Krakus Mound Sunset",
                spots=[
                    SpotItem(
                        name="Kazimierz District & Krakus Mound Viewpoint",
                        start_time="11:00",
                        end_time="16:00",
                        description="Stroll atmospheric historic lanes and antique cafes, then catch a crisp 360-degree winter sunset over Krakow from Krakus Mound.",
                        estimated_cost=0.0,
                        location="Kazimierz & Podgórze, Krakow",
                        latitude=50.0380,
                        longitude=19.9584,
                    )
                ],
                meals=[
                    MealItem(
                        name="Starka Restaurant",
                        meal_type="dinner",
                        estimated_cost=78.0,
                        notes="Beloved Kazimierz kitchen for handmade pierogi and cozy ambiance.",
                    )
                ],
                hotel=HotelItem(
                    name="Hotel Polski Pod Białym Orłem",
                    level="Comfortable",
                    estimated_cost=165.0,
                    location="Old Town, Krakow",
                    latitude=50.0642,
                    longitude=19.9412,
                ),
                transport=[
                    TransportItem(
                        mode="tram",
                        from_place="Old Town",
                        to_place="Kazimierz & Podgórze",
                        estimated_cost=6.0,
                        duration="15 minutes",
                    )
                ],
                notes=["Current travel pace: relaxed", "Head up to Krakus Mound by 3:15 PM for winter sunset photos."],
            ),
        ],
        estimated_budget=790.0,
        budget_breakdown=BudgetBreakdown(
            transport=10.0,
            hotel=495.0,
            meals=235.0,
            tickets=50.0,
            other=0.0,
            total=790.0,
        ),
        tips=[
            "Sunset in December is around 3:40 PM — plan outdoor photography between 11:00 AM and 3:30 PM.",
            "Wear waterproof, non-slip winter boots for icy Old Town cobblestones.",
        ],
        packing_tips=[
            "Thermal base layers, insulated winter coat, gloves, and scarf for sub-zero Krakow temperatures (-4°C to 2°C).",
            "Bring a power bank — cold weather drains phone batteries quickly while taking photos.",
        ],
        source_notes=[
            "[Instant Demo] Pre-cached showcase itinerary (0 LLM tokens consumed).",
            "[Agent Tool] fetch_weather_forecast(Krakow) + search_local_guide(Hybrid Semantic RAG) + search_places",
            "[Agent Critic] PASSED (weather=5/5, budget=5/5, notes=5/5, grounding=5/5).",
        ],
    )


def _build_demo_warsaw_krakow_vienna_train() -> Itinerary:
    return Itinerary(
        trip_id="demo_warsaw_krakow_vienna_train",
        destination="Krakow → Vienna",
        origin="Warsaw",
        destinations=["Krakow", "Vienna"],
        summary=(
            "A smooth 5-day Central European rail journey from Warsaw to Krakow (2 days) and Vienna (3 days) "
            "and back by InterCity train — pairing Polish medieval charm with imperial Viennese art museums and coffeehouses."
        ),
        intercity_legs=[
            TravelLeg(
                from_city="Warsaw",
                to_city="Krakow",
                mode="train",
                departure_day=1,
                estimated_distance_km=295.0,
                estimated_duration_hours=2.4,
                estimated_cost=76.0,
                from_latitude=52.2297,
                from_longitude=21.0122,
                to_latitude=50.0647,
                to_longitude=19.9450,
                booking_url="https://www.google.com/maps/dir/?api=1&origin=Warsaw&destination=Krakow&travelmode=transit",
                notes="PKP Pendolino EIP Warsaw Centralna → Kraków Główny (~2h 25m direct).",
            ),
            TravelLeg(
                from_city="Krakow",
                to_city="Vienna",
                mode="train",
                departure_day=3,
                estimated_distance_km=460.0,
                estimated_duration_hours=5.5,
                estimated_cost=96.0,
                from_latitude=50.0647,
                from_longitude=19.9450,
                to_latitude=48.2082,
                to_longitude=16.3738,
                booking_url="https://www.google.com/maps/dir/?api=1&origin=Krakow&destination=Vienna&travelmode=transit",
                notes="Direct EuroCity (EC Porta Moravica / Sobieski) Kraków Główny → Wien Hauptbahnhof (~5h 30m).",
            ),
            TravelLeg(
                from_city="Vienna",
                to_city="Warsaw",
                mode="train",
                departure_day=5,
                estimated_distance_km=680.0,
                estimated_duration_hours=7.5,
                estimated_cost=120.0,
                from_latitude=48.2082,
                from_longitude=16.3738,
                to_latitude=52.2297,
                to_longitude=21.0122,
                booking_url="https://www.google.com/maps/dir/?api=1&origin=Vienna&destination=Warsaw&travelmode=transit",
                notes="Direct EuroCity Sobieski Wien Hbf → Warsaw Centralna (~7h 30m).",
            ),
        ],
        days=[
            DayPlan(
                day_index=1,
                date=date(2026, 12, 12),
                city="Krakow",
                theme="Pendolino Arrival & Old Town Royal Route",
                spots=[
                    SpotItem(
                        name="Main Market Square & St. Mary's Basilica",
                        start_time="11:30",
                        end_time="14:00",
                        description="Step off the train right next to the Old Town and walk the historic Royal Route.",
                        estimated_cost=12.0,
                        location="Old Town, Krakow",
                        latitude=50.0617,
                        longitude=19.9393,
                    )
                ],
                meals=[
                    MealItem(
                        name="Morskie Oko",
                        meal_type="lunch",
                        estimated_cost=56.0,
                        notes="Cozy wooden highlander-style restaurant serving traditional Polish soups and pierogi.",
                    )
                ],
                hotel=HotelItem(
                    name="PURO Kraków Stare Miasto",
                    level="Comfortable",
                    estimated_cost=145.0,
                    location="Near Kraków Główny",
                    latitude=50.0668,
                    longitude=19.9462,
                ),
                transport=[
                    TransportItem(
                        mode="walking",
                        from_place="Kraków Główny Station",
                        to_place="Old Town",
                        estimated_cost=0.0,
                        duration="8 minutes",
                    )
                ],
                notes=["Current travel pace: moderate", "Morning Pendolino from Warsaw arrives by 10:30 AM."],
            ),
            DayPlan(
                day_index=2,
                date=date(2026, 12, 13),
                city="Krakow",
                theme="Wawel Hill & Kazimierz Evening",
                spots=[
                    SpotItem(
                        name="Wawel Castle & Kazimierz Historic Quarter",
                        start_time="10:00",
                        end_time="15:00",
                        description="Explore royal courtyards and walk south to Kazimierz for afternoon pastries and galleries.",
                        estimated_cost=30.0,
                        location="Krakow",
                        latitude=50.0540,
                        longitude=19.9354,
                    )
                ],
                meals=[
                    MealItem(
                        name="Starka Restaurant",
                        meal_type="dinner",
                        estimated_cost=72.0,
                        notes="Classic Kazimierz Polish dinner.",
                    )
                ],
                hotel=HotelItem(
                    name="PURO Kraków Stare Miasto",
                    level="Comfortable",
                    estimated_cost=145.0,
                    location="Near Kraków Główny",
                    latitude=50.0668,
                    longitude=19.9462,
                ),
                transport=[
                    TransportItem(
                        mode="tram",
                        from_place="Old Town",
                        to_place="Kazimierz",
                        estimated_cost=4.0,
                        duration="12 minutes",
                    )
                ],
                notes=["Current travel pace: moderate", "Easy walk back to PURO hotel before tomorrow's EuroCity to Vienna."],
            ),
            DayPlan(
                day_index=3,
                date=date(2026, 12, 14),
                city="Vienna",
                theme="EuroCity to Vienna & Stephansplatz Evening",
                spots=[
                    SpotItem(
                        name="St. Stephen's Cathedral & Graben Promenade",
                        start_time="16:00",
                        end_time="18:30",
                        description="Gothic landmark and twinkling winter avenues in the heart of Vienna's Innere Stadt.",
                        estimated_cost=0.0,
                        location="Innere Stadt, Vienna",
                        latitude=48.2085,
                        longitude=16.3731,
                    )
                ],
                meals=[
                    MealItem(
                        name="Café Central",
                        meal_type="dinner",
                        estimated_cost=68.0,
                        notes="Grand vaulted Viennese coffeehouse — try Apfelstrudel and classic Tafelspitz.",
                    )
                ],
                hotel=HotelItem(
                    name="Motel One Wien-Staatsoper",
                    level="Comfortable",
                    estimated_cost=160.0,
                    location="Innere Stadt, Vienna",
                    latitude=48.2022,
                    longitude=16.3694,
                ),
                transport=[
                    TransportItem(
                        mode="metro",
                        from_place="Wien Hauptbahnhof",
                        to_place="Karlsplatz / Staatsoper",
                        estimated_cost=6.0,
                        duration="10 minutes",
                    )
                ],
                notes=["Current travel pace: moderate", "Scenic rail transfer from Krakow arrives mid-afternoon."],
            ),
            DayPlan(
                day_index=4,
                date=date(2026, 12, 15),
                city="Vienna",
                theme="Belvedere Palace & Kunsthistorisches Museum",
                spots=[
                    SpotItem(
                        name="Upper Belvedere Palace (Klimt's 'The Kiss')",
                        start_time="10:00",
                        end_time="13:00",
                        description="Baroque imperial palace housing Gustav Klimt's masterpieces and formal gardens.",
                        estimated_cost=40.0,
                        location="Landstraße, Vienna",
                        latitude=48.1915,
                        longitude=16.3809,
                    )
                ],
                meals=[
                    MealItem(
                        name="Figlmüller Bäckerstraße",
                        meal_type="lunch",
                        estimated_cost=64.0,
                        notes="Vienna's famed crispy Schnitzel with traditional potato salad.",
                    )
                ],
                hotel=HotelItem(
                    name="Motel One Wien-Staatsoper",
                    level="Comfortable",
                    estimated_cost=160.0,
                    location="Innere Stadt, Vienna",
                    latitude=48.2022,
                    longitude=16.3694,
                ),
                transport=[
                    TransportItem(
                        mode="tram",
                        from_place="Staatsoper",
                        to_place="Schloss Belvedere",
                        estimated_cost=6.0,
                        duration="12 minutes",
                    )
                ],
                notes=["Current travel pace: moderate", "Indoor museum palace ideal for chilly Central European weather."],
            ),
            DayPlan(
                day_index=5,
                date=date(2026, 12, 16),
                city="Vienna",
                theme="Naschmarkt Morning & Return Train to Warsaw",
                spots=[
                    SpotItem(
                        name="Naschmarkt & Secession Building",
                        start_time="09:30",
                        end_time="11:30",
                        description="Browse gourmet stalls and admire Vienna's golden Art Nouveau dome before your train home.",
                        estimated_cost=0.0,
                        location="Wieden, Vienna",
                        latitude=48.1987,
                        longitude=16.3636,
                    )
                ],
                meals=[
                    MealItem(
                        name="Café Sperl",
                        meal_type="lunch",
                        estimated_cost=48.0,
                        notes="Authentic 1880s Viennese coffeehouse for Melange coffee and warm strudel.",
                    )
                ],
                hotel=None,
                transport=[
                    TransportItem(
                        mode="metro",
                        from_place="Karlsplatz",
                        to_place="Wien Hauptbahnhof",
                        estimated_cost=6.0,
                        duration="10 minutes",
                    )
                ],
                notes=["Current travel pace: moderate", "Afternoon EuroCity returns directly to Warsaw Centralna."],
            ),
        ],
        estimated_budget=1314.0,
        budget_breakdown=BudgetBreakdown(
            transport=314.0,
            hotel=610.0,
            meals=308.0,
            tickets=82.0,
            other=0.0,
            total=1314.0,
        ),
        tips=[
            "Book PKP Intercity and ÖBB EuroCity tickets 2–4 weeks early for SuperPromo fares.",
            "Vienna's 24h/48h public transit pass covers U-Bahn, trams, and buses seamlessly.",
        ],
        packing_tips=[
            "Warm overcoat, comfortable walking shoes, and a compact umbrella for Central European winter weather.",
            "Keep a light tote bag handy for train snacks and power plugs (Type E/F works in both Poland & Austria).",
        ],
        source_notes=[
            "[Instant Demo] Pre-cached showcase itinerary (0 LLM tokens consumed).",
            "[Agent Tool] plan_intercity_route(Warsaw → Krakow → Vienna → Warsaw, mode='train')",
            "[Agent Tool] fetch_weather_forecast(Krakow & Vienna) + search_local_guide + fetch_wikivoyage_guide",
            "[Agent Critic] PASSED (weather=5/5, budget=5/5, notes=5/5, grounding=5/5).",
        ],
    )


_DEMO_TRIPS: dict[str, tuple[dict[str, Any], Itinerary]] = {
    "demo_warsaw_miami_la": (
        {
            "demo_id": "demo_warsaw_miami_la",
            "title": "Warsaw → Miami → Los Angeles",
            "subtitle": "10-Day Transatlantic Multi-City Adventure",
            "route": "Warsaw → Miami → Los Angeles → Warsaw",
            "mode": "flight",
            "days": 10,
            "travelers": 2,
            "estimated_budget": 5436.0,
            "tags": ["Multi-City", "Flights", "Beaches", "Sunset Views", "Multi-Climate"],
        },
        _build_demo_warsaw_miami_la(),
    ),
    "demo_krakow_winter": (
        {
            "demo_id": "demo_krakow_winter",
            "title": "Krakow Winter Weekend",
            "subtitle": "3-Day Snow-Adapted Old Town & Cuisine",
            "route": "Krakow",
            "mode": "local",
            "days": 3,
            "travelers": 2,
            "estimated_budget": 790.0,
            "tags": ["Weather-Adapted", "Hybrid RAG", "Polish Food", "Relaxed"],
        },
        _build_demo_krakow_winter(),
    ),
    "demo_warsaw_krakow_vienna_train": (
        {
            "demo_id": "demo_warsaw_krakow_vienna_train",
            "title": "Warsaw → Krakow → Vienna by Train",
            "subtitle": "5-Day Central European Scenic Rail Loop",
            "route": "Warsaw → Krakow → Vienna → Warsaw",
            "mode": "train",
            "days": 5,
            "travelers": 2,
            "estimated_budget": 1314.0,
            "tags": ["Multi-City", "Train", "Art Museums", "Coffeehouses"],
        },
        _build_demo_warsaw_krakow_vienna_train(),
    ),
}


def list_demo_trips() -> list[dict[str, Any]]:
    """Return lightweight summary cards for the 3 zero-token Instant Demo trips."""
    return [dict(meta) for meta, _ in _DEMO_TRIPS.values()]


def get_demo_itinerary(demo_id: str) -> Itinerary | None:
    """Return a deep copy of a pre-cached Instant Demo Itinerary (0 tokens)."""
    entry = _DEMO_TRIPS.get(demo_id.strip())
    if entry is None:
        return None
    return entry[1].model_copy(deep=True)