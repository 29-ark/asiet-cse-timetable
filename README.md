# ASIET CSE timetable generator

Staff appear by code only in this public copy. Load your own project file for full names; it stays in your browser.

Runs fully on your computer. No internet needed (the Excel and PDF libraries are in lib/).

## Run it
Option 1, double-click: open index.html in Chrome or Edge.
Option 2, local server (recommended, faster generation):
    python -m http.server 8080
  then open http://localhost:8080 in Chrome or Edge.
  (or: npx serve .)

## Moving classes and finding things
- Drag a block to a green period to move it, or onto a yellow block to swap the two. Red periods would clash. On a phone, press and hold a block to drag it, or tap it and then tap where it goes.
- Drag from "Not yet placed" into the grid to place a block. Esc cancels, Ctrl+Z undoes.
- Ctrl+K or / opens search: class, room, staff name or code, subject, lab or page.
- Arrow keys move around the grid, Enter selects.
- Phones show one day at a time. Switch to Whole week above the timetable.

## Notes
- Your semesters are saved in this browser on this computer. Use Export and import > Project file (JSON) to back up or move them.
- Exports download as normal browser downloads.
- Files: index.html (page), app.js (screens), core.js (generator and clash check), exporters.js (Excel/PDF), assets/logo.svg (logo and tab icon), seed.js (Even 2026-27 department data), ktu.js (KTU 2024 CSE subject list), data/ (same data as JSON).
