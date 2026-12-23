// Dar Rami — runtime configuration (edit this one file after deploying).
//
// wsUrl: WebSocket endpoint of the Rust table server (`npm run server`).
//   - Leave empty when the Rust server itself serves this app
//     (local http://127.0.0.1:4175, or a host like Render/Fly/Railway).
//   - On static hosting (GitHub Pages), point it at your deployed server:
//       window.RAMI_CONFIG = { wsUrl: 'wss://dar-rami.onrender.com' };
//     The app appends /ws if you omit it and upgrades http(s) to ws(s).
//   - Solo play (you against the three house bots) needs no server at all.
window.RAMI_CONFIG = {
  wsUrl: 'wss://rami-tounsi-6xnm.onrender.com',
};
