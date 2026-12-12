// Draws a critter sprite (public/critters/art.js) as a crisp SVG string.
import { SPECIES } from '../critters/art.js';
import { stageOf } from './xp.js';

export const speciesOf = id => SPECIES.find(s => s.id === id) || SPECIES[0];

/** SVG for a species/variant at a level (or an explicit stage name). `size` is CSS pixels. */
export function spriteSvg(speciesId, variant, levelOrStage, size = 48) {
  const sp = speciesOf(speciesId);
  const stage = typeof levelOrStage === 'number' ? stageOf(levelOrStage) : levelOrStage;
  const pal = sp.palettes[variant] || sp.palettes.normal;
  const rows = sp.sprites[stage];
  let rects = '';
  rows.forEach((row, y) => {
    // one rect per run of the same color
    for (let x = 0; x < row.length; ) {
      const ch = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === ch) end++;
      if (ch !== '.') rects += `<rect x="${x}" y="${y}" width="${end - x}" height="1" fill="${pal[ch] || '#000'}"/>`;
      x = end;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="${size}" height="${size}" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
}
