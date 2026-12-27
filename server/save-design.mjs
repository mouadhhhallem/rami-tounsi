import fs from 'node:fs/promises';
import path from 'node:path';

const bounds = {
  slotCardWidth: [52, 80], slotOverlap: [0, 36], slotGap: [4, 28],
  backWidth: [28, 56], backSpread: [70, 170], handSpread: [75, 140], handLift: [0, 150],
};

export function validDesign(data) {
  if (!data || typeof data.css !== 'string' || data.css.length > 150000 ||
      /[<@\\]|url\s*\(|expression\s*\(/i.test(data.css)) return null;
  const layout = {};
  for (const [key, [min, max]] of Object.entries(bounds)) {
    const n = data.layout?.[key];
    if (!Number.isFinite(n) || n < min || n > max) return null;
    layout[key] = Math.round(n);
  }
  const config = data.config && typeof data.config === 'object' ? data.config : {};
  return { css: data.css, layout, config };
}

export async function saveDesign(root, data) {
  const design = validDesign(data);
  if (!design) throw new Error('Invalid design');
  await fs.writeFile(path.join(root, 'app/table-design.css'), '/* Saved by local Dev tools. */\n' + design.css + '\n');
  await fs.writeFile(path.join(root, 'app/table-design.js'),
    '// Saved by local Dev tools.\nexport default ' + JSON.stringify({ layout: design.layout, config: design.config }, null, 2) + ';\n');
}
