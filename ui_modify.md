and i need to optimize the web, when the mouse moves on any of the dates, the dates area should be outstanding so that users know this part can be clicked

---

## AI Studio

That full-width Daily Itinerary looks **so** much cleaner already—and your London Christmas itinerary is generating nicely now!

Right now, the collapsed Day cards look static because the tiny `▸` indicator is barely visible and there’s no hover state. Here is a crisp, modern hover & affordance upgrade (plus a 1-line fix so **Days 3–6 stay aligned on 1 uniform row** just like Days 1–2!).

---

### 1. Drop-In CSS (Makes Every Day Row Clearly Clickable on Hover)

Add this to your stylesheet (works cleanly in both Light & Dark mode):

```css
/* Day Card Container */
.day-card {
  background: var(--card, #ffffff);
  border: 1px solid var(--border, #e2e8f0);
  border-radius: 16px;
  transition:
    border-color 160ms ease,
    box-shadow 160ms ease,
    transform 160ms ease,
    background-color 160ms ease;
}

/* Clickable Header Area */
.day-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 20px;
  border-radius: 16px;
  cursor: pointer;
  user-select: none;
  transition: background-color 160ms ease;
}

/* Outstanding Hover State: soft lift + blue accent border + subtle highlight */
.day-card:hover {
  border-color: #60a5fa;
  box-shadow:
    0 8px 22px rgba(37, 99, 235, 0.10),
    0 0 0 1px rgba(37, 99, 235, 0.12);
  transform: translateY(-1px);
}

.day-card:hover .day-card-header {
  background: var(--day-hover-bg, #f8fbff);
}

.day-card.is-open .day-card-header {
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
  border-bottom: 1px solid var(--border, #e2e8f0);
}

/* Visible Interactive Chevron Pill (replaces tiny ▸ dot) */
.day-chevron {
  width: 28px;
  height: 28px;
  border-radius: 999px;
  background: var(--subtle-bg, #f1f5f9);
  color: var(--muted, #475569);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition:
    transform 180ms ease,
    background-color 160ms ease,
    color 160ms ease;
}

.day-card:hover .day-chevron {
  background: #dbeafe;
  color: #1d4ed8;
}

.day-card.is-open .day-chevron {
  transform: rotate(90deg);
  background: #2563eb;
  color: #ffffff;
}

/* Keep Day Badge + City + Title neatly aligned on 1 row on desktop */
.day-header-left {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
  min-width: 0; /* Allows title to fit without pushing onto a messy second line */
}

.day-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--text, #0f172a);
  transition: color 150ms ease;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.day-card:hover .day-title {
  color: #1d4ed8;
}

.day-header-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

/* Subtle "Click to view" hint pill that fades in on hover when collapsed */
.day-expand-hint {
  font-size: 11px;
  font-weight: 600;
  color: #2563eb;
  opacity: 0;
  transform: translateX(-4px);
  transition: opacity 150ms ease, transform 150ms ease;
  white-space: nowrap;
}

.day-card:not(.is-open):hover .day-expand-hint {
  opacity: 1;
  transform: translateX(0);
}

/* Keep Focus Map button clearly distinct on hover */
.focus-map-btn {
  padding: 6px 13px;
  border-radius: 999px;
  border: 1px solid var(--border, #cbd5e1);
  background: var(--card, #ffffff);
  color: var(--text, #0f172a);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 150ms ease, color 150ms ease, border-color 150ms ease;
}

.focus-map-btn:hover {
  background: #0f172a;
  color: #ffffff;
  border-color: #0f172a;
}

/* Dark mode hover tint */
[data-theme="dark"] .day-card:hover .day-card-header {
  background: rgba(59, 130, 246, 0.08);
}

/* Mobile responsiveness */
@media (max-width: 820px) {
  .day-card-header {
    flex-direction: column;
    align-items: flex-start;
  }
  .day-title {
    white-space: normal;
  }
  .day-expand-hint {
    display: none;
  }
}
```

---

### 2. JSX Update for Each Day Header (`DailyItinerarySection.tsx`)

Replace the day card wrapper & header with this clean accessible structure:

```tsx
<div key={day.day_index} className={`day-card${isOpen ? " is-open" : ""}`}>
  <div
    className="day-card-header"
    role="button"
    tabIndex={0}
    aria-expanded={isOpen}
    onClick={() => toggleDay(day.day_index)}
    onKeyDown={(e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggleDay(day.day_index);
      }
    }}
  >
    <div className="day-header-left">
      {/* Crisp rotating chevron circle */}
      <span className="day-chevron" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </span>

      <span className="day-pill">Day {day.day_index}</span>
      {day.city && <span className="city-pill">{day.city}</span>}
      <span className="day-title" title={day.theme || ""}>
        {day.theme}
      </span>
      <span className="day-expand-hint">Click to view →</span>
    </div>

    <div className="day-header-right">
      {weather && (
        <span className="weather-pill">
          🌦 {weather.desc}
          {weather.high ? ` · ${weather.high}°/${weather.low ?? ""}°` : ""}
        </span>
      )}
      <span className="cost-pill">~${Math.round(dayTotal)}</span>
      {day.date && <span className="day-date">{day.date}</span>}
      <button
        type="button"
        className="focus-map-btn"
        onClick={(e) => {
          e.stopPropagation();
          onOpenMap(day.day_index);
        }}
      >
        Focus Map
      </button>
    </div>
  </div>

  {isOpen && (
    <div style={{ padding: "16px 20px 20px", display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Existing day content (boarding pass, horizontal spots, meals, hotel, note) */}
    </div>
  )}
</div>
```

### What Users Will Feel Immediately
* **Unmistakably clickable**: Moving the mouse over any Day row lifts the card slightly, highlights the border in blue with a soft glow, tints the row background, turns the chevron pill blue, highlights the Day title, and fades in a subtle **`Click to view →`** cue.
* **Uniform alignment**: Days 1–6 all sit cleanly on a single even row on desktop (fixing the 2-line wrap on Days 3–6), while gracefully stacking on mobile.
* **Keyboard accessible**: Works with `Tab` + `Enter`/`Space` as well as mouse click.