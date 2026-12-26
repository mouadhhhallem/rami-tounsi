// Standard two-ended playing-card faces. Court cards and Jokers use the
// original illustrated sprite sheet.
const RANKS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = [
  'M12 21C7 17 3 13.5 3 9.2 3 6.3 5.2 4 8 4c1.7 0 3.2.8 4 2 .8-1.2 2.3-2 4-2 2.8 0 5 2.3 5 5.2C21 13.5 17 17 12 21z',
  'M12 1.6L20.4 12 12 22.4 3.6 12z',
  'M12 2.4a3.9 3.9 0 0 0-3.2 6.1 3.9 3.9 0 1 0 1.4 6.9c.1 1.9-.5 3.5-1.9 4.7h7.4c-1.4-1.2-2-2.8-1.9-4.7a3.9 3.9 0 1 0 1.4-6.9A3.9 3.9 0 0 0 12 2.4z',
  'M12 2C9.2 6.8 3 10 3 14.4 3 16.9 4.9 19 7.4 19c1.6 0 3-.8 3.9-2-.1 2.3-.9 4.2-2.4 5.4h6.2c-1.5-1.2-2.3-3.1-2.4-5.4.9 1.2 2.3 2 3.9 2C19.1 19 21 16.9 21 14.4 21 10 14.8 6.8 12 2z',
];

export function isFaceArt(card) {
  return !!card.j || card.r >= 11;
}

export function cardFaceSvg(card) {
  const rank = RANKS[card.r];
  const ink = card.s < 2 ? '#bf172b' : '#171717';
  const path = SUITS[card.s];
  const pip = (x, y, size, flip = false, center = false) =>
    `<path ${center ? 'data-pip="center" ' : ''}d="${path}" transform="translate(${x} ${y}) rotate(${flip ? 180 : 0}) scale(${size / 24}) translate(-12 -12)"/>`;
  const points = [];
  const add = (x, y, size = 23) => points.push(pip(x, y, size, y > 103, true));
  const pair = (y, size = 23) => { add(39, y, size); add(81, y, size); };
  switch (card.r) {
    case 1: add(60, 103, 43); break;
    case 2: add(60, 57); add(60, 149); break;
    case 3: add(60, 52); add(60, 103); add(60, 154); break;
    case 4: pair(57); pair(149); break;
    case 5: pair(57); add(60, 103); pair(149); break;
    case 6: [48, 103, 158].forEach(y => pair(y, 21)); break;
    case 7: [48, 103, 158].forEach(y => pair(y, 20)); add(60, 75, 20); break;
    case 8: [48, 103, 158].forEach(y => pair(y, 20)); add(60, 75, 20); add(60, 131, 20); break;
    case 9: [43, 83, 123, 163].forEach(y => pair(y, 19)); add(60, 103, 19); break;
    case 10: [43, 83, 123, 163].forEach(y => pair(y, 19)); add(60, 63, 19); add(60, 143, 19); break;
  }
  const index = `<text x="15" y="25" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="${rank === '10' ? 17 : 21}">${rank}</text>${pip(15, 36, 15)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="206" viewBox="0 0 120 206">
    <rect x="1" y="1" width="118" height="204" rx="9" fill="#fffdf8" stroke="#d6cdb9" stroke-width="1.6"/>
    <g fill="${ink}">${index}${points.join('')}<g transform="rotate(180 60 103)">${index}</g></g>
  </svg>`;
}

export function cardFaceCssUri(card) {
  return `url('data:image/svg+xml,${encodeURIComponent(cardFaceSvg(card)).replace(/'/g, '%27')}')`;
}
