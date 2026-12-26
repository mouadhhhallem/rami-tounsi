// Tunisian Rami — runtime configuration (edit this one file after deploying).
//
// wsUrl: WebSocket endpoint of the Rust table server (`npm run server`).
//   - Local pages (localhost / 127.0.0.1) always use the server on the same
//     origin, so `npm run server` at http://127.0.0.1:4175 works without edits.
//   - On static hosting (GitHub Pages), point it at your deployed server:
//       window.RAMI_CONFIG = { wsUrl: 'wss://dar-rami.onrender.com' };
//     The app appends /ws if you omit it and upgrades http(s) to ws(s).
//   - A host that serves the app itself (Render/Fly/Railway) can leave it empty
//     so the page uses the same origin.
//   - Solo play (you against the three house bots) needs no server at all.
window.RAMI_CONFIG = {
  wsUrl: 'wss://rami-tounsi-6xnm.onrender.com',
};
