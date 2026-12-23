// Correct card faces for the number cards (A, 2..10).
// The vintage sprite atlas has wrong pip counts on some cards (for example the
// 4 shows two pips), so every number card is drawn here as a clean SVG with the
// right number of suit pips. J, Q, K and the Jokers keep the atlas artwork.

const RANKS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const RED = [true, true, false, false];
const RED_INK = '#c0212b';
const BLACK_INK = '#181512';

// 24 x 24 suit shapes.
const SUIT_PATH = [
  // heart
  'M12 21C7 17 3 13.5 3 9.2 3 6.3 5.2 4 8 4c1.7 0 3.2.8 4 2 .8-1.2 2.3-2 4-2 2.8 0 5 2.3 5 5.2C21 13.5 17 17 12 21z',
  // diamond
  'M12 1.6L20.4 12 12 22.4 3.6 12z',
  // club
  'M12 2.4a3.9 3.9 0 0 0-3.2 6.1 3.9 3.9 0 1 0 1.4 6.9c.1 1.9-.5 3.5-1.9 4.7h7.4c-1.4-1.2-2-2.8-1.9-4.7a3.9 3.9 0 1 0 1.4-6.9A3.9 3.9 0 0 0 12 2.4z',
  // spade
  'M12 2C9.2 6.8 3 10 3 14.4 3 16.9 4.9 19 7.4 19c1.6 0 3-.8 3.9-2-.1 2.3-.9 4.2-2.4 5.4h6.2c-1.5-1.2-2.3-3.1-2.4-5.4.9 1.2 2.3 2 3.9 2C19.1 19 21 16.9 21 14.4 21 10 14.8 6.8 12 2z',
];

// Pip layout on a 120 x 206 card. `flip` turns the lower pips upside down.
function pipsFor(rank) {
  const out = [];
  const add = (x, y, s) => out.push({ x, y, s, flip: y > 106 });
  if (rank === 1) {
    add(60, 103, 36);
  } else if (rank === 2) {
    add(60, 62, 23);
    add(60, 144, 23);
  } else if (rank === 3) {
    add(60, 52, 21);
    add(60, 103, 21);
    add(60, 154, 21);
  } else if (rank === 4) {
    add(43, 59, 21);
    add(77, 59, 21);
    add(43, 147, 21);
    add(77, 147, 21);
  } else if (rank === 5) {
    add(43, 55, 19);
    add(77, 55, 19);
    add(60, 103, 19);
    add(43, 151, 19);
    add(77, 151, 19);
  } else if (rank === 6) {
    for (const y of [52, 103, 154]) {
      add(43, y, 19);
      add(77, y, 19);
    }
  } else if (rank === 7) {
    for (const y of [49, 103, 157]) {
      add(43, y, 18);
      add(77, y, 18);
    }
    add(60, 76, 18);
  } else if (rank === 8) {
    for (const y of [49, 103, 157]) {
      add(43, y, 18);
      add(77, y, 18);
    }
    add(60, 76, 18);
    add(60, 130, 18);
  } else if (rank === 9) {
    for (const y of [45, 84, 122, 161]) {
      add(43, y, 17);
      add(77, y, 17);
    }
    add(60, 103, 17);
  } else if (rank === 10) {
    for (const y of [43, 73, 103, 133, 163]) {
      add(43, y, 16);
      add(77, y, 16);
    }
  }
  return out;
}

export function isFaceArt(card) {
  return !!card.j || card.r >= 11;
}

// SVG source of a number card face (A, 2..10).
export function cardFaceSvg(card) {
  const rank = RANKS[card.r];
  const ink = RED[card.s] ? RED_INK : BLACK_INK;
  const label = rank === '10' ? 9.5 : 10.5;
  const corner =
    `<text x="${rank === '10' ? 8.5 : 11}" y="26" font-family="Georgia,'Times New Roman',serif" font-weight="700" font-size="20" fill="${ink}">${rank}</text>` +
    `<use href="#p" x="9.5" y="31" width="16" height="16"/>`;
  const pips = pipsFor(card.r)
    .map((p) => {
      const x = (p.x - p.s / 2).toFixed(1);
      const y = (p.y - p.s / 2).toFixed(1);
      const rot = p.flip ? ` transform="rotate(180 ${p.x} ${p.y})"` : '';
      return `<use href="#p" x="${x}" y="${y}" width="${p.s}" height="${p.s}"${rot}/>`;
    })
    .join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="206" viewBox="0 0 120 206">` +
    `<defs><path id="p" d="${SUIT_PATH[card.s]}"/></defs>` +
    `<rect x="1" y="1" width="118" height="204" rx="9" fill="#fffdf8" stroke="#d6cdb9" stroke-width="1.6"/>` +
    `<g fill="${ink}">${corner}${pips}<g transform="rotate(180 60 103)">${corner}</g></g>` +
    `</svg>`
  );
}

// CSS url() value for a number card face, safe inside a double-quoted attribute.
export function cardFaceCssUri(card) {
  return `url('data:image/svg+xml,${encodeURIComponent(cardFaceSvg(card)).replace(/'/g, '%27')}')`;
}
