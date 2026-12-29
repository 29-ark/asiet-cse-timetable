# Time Table Generator ASIET

Staff appear by code only in these files; full names load after signing in.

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

## Logins (published site)
- Guest: looks around and tries changes; nothing is saved.
- User: own timetables, saved to their account. No one else can open them in the app, admins included.
- Admin: everything a user has, plus the Users page: add users, make admins, turn accounts on or off, email password resets, and see user counts.
- The owner signs in on the Admin tab with Google. Other accounts use the email and password an admin gave them. A Google account without a record is turned away.
- Logins run on Firebase (Authentication and Firestore). accounts.js talks to it; firebase/firestore.rules decides who may read or change what, so publish those rules in the Firebase console.
- Full staff names are kept in Firestore (shared/staff). Signed-in people see them; guests see codes. Admins edit them under Users.
- firebase-config.js set to null means no logins: work is saved in this browser only.
- To publish: put the Firebase web config in firebase/config.public.js as `window.TT_FIREBASE = {...};`, then run `python tools/make_public.py FOLDER`. It replaces staff names with codes and stops if a name is left.

## Notes
- Without a login, your semesters are saved in this browser on this computer. Use Export and import > Project file (JSON) to back up or move them.
- Exports download as normal browser downloads.
- Files: index.html (page), app.js (screens), core.js (generator and clash check), exporters.js (Excel/PDF), assets/logo.svg (logo and tab icon), seed.js (Even 2026-27 department data), ktu.js (KTU 2024 CSE subject list), data/ (same data as JSON).
