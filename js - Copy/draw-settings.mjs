export const themes = Object.freeze([
  { id: "garden", label: "Enchanted garden", idea: "An original friendly dragon tending flowers in an enchanted garden" },
  { id: "woodland", label: "Woodland animals", idea: "Original woodland animals sharing a picnic beside trees and wildflowers" },
  { id: "underwater", label: "Underwater adventure", idea: "An original underwater adventure with friendly sea creatures and a coral garden" },
  { id: "dinosaurs", label: "Dinosaurs", idea: "Original friendly dinosaurs exploring a prehistoric valley with plants and mountains" },
  { id: "space", label: "Outer space", idea: "An original space explorer discovering a colourful planet with a friendly robot" },
  { id: "castles", label: "Castles", idea: "An original storybook castle with a friendly dragon, gardens and winding paths" },
].map(Object.freeze));

export const palettePresets = Object.freeze([
  { id: "nature", label: "Nature", colours: ["#78b8e8", "#edf5f2", "#79b957", "#367347", "#a47650", "#654b3d", "#f0b3ce", "#d86481", "#e7c85d", "#89969b"] },
  { id: "ocean", label: "Ocean", colours: ["#459acb", "#235c8b", "#83d0d7", "#359b94", "#dfc48e", "#e98278", "#edf4f1", "#86959d"] },
  { id: "pastels", label: "Soft Pastels", colours: ["#a8d5ea", "#dcecf5", "#b8d9b0", "#86b8a4", "#f1b8ca", "#c8b8de", "#efc2a5", "#ecd991", "#c8b598", "#f5efdf"] },
  { id: "bright", label: "Bright & Bold", colours: ["#319bd4", "#315ab6", "#54b84d", "#247450", "#edc435", "#ef873e", "#dc4d63", "#9854b6", "#98663e", "#f1efe5"] },
  { id: "earth", label: "Warm Earth", colours: ["#d3ab78", "#a7744f", "#72513d", "#d47756", "#b6ad72", "#6e8753", "#a8c6cd", "#eee4d1"] },
].map(value => Object.freeze({ ...value, colours: Object.freeze(value.colours) })));

function colourRgb(colour) {
  return [1, 3, 5].map(offset => parseInt(colour.slice(offset, offset + 2), 16));
}

function rgbHex(channels) {
  return "#" + channels.map(value => value.toString(16).padStart(2, "0")).join("");
}

export function colourDescription(colour) {
  const [red, green, blue] = colourRgb(colour);
  return `Red ${red}, green ${green}, blue ${blue}`;
}

const gridColours = Array.from({ length: 216 }, (_, index) =>
  rgbHex([Math.floor(index / 36) * 51, Math.floor(index / 6) % 6 * 51, index % 6 * 51]));
for (let index = 1; index <= 39; index++) {
  let value = Math.round(index * 255 / 40);
  while (gridColours.includes(rgbHex([value, value, value]))) value++;
  gridColours.push(rgbHex([value, value, value]));
}
export const colourGrid = Object.freeze(gridColours);

export function presetColours(id, count) {
  const preset = palettePresets.find(value => value.id === id);
  if (!preset) throw new Error("Choose a valid colour palette.");
  const size = count === undefined ? preset.colours.length : count;
  if (!Number.isInteger(size) || size < 4 || size > 30) throw new Error("Choose 4 to 30 palette colours.");
  if (size <= preset.colours.length) {
    return Array.from({ length: size }, (_, index) => preset.colours[Math.floor(index * preset.colours.length / size)]);
  }
  const colours = [...preset.colours], seen = new Set(colours);
  for (const amount of [0.25, 0.5, 0.75]) {
    for (const target of [255, 0]) {
      for (const base of preset.colours) {
        const shade = rgbHex(colourRgb(base).map(value => Math.round(value + (target - value) * amount)));
        if (!seen.has(shade)) { seen.add(shade); colours.push(shade); }
        if (colours.length === size) return colours;
      }
    }
  }
  throw new Error("Could not create enough distinct palette shades. Choose another palette.");
}

export function paletteColours(value) {
  if (!Array.isArray(value) || value.length < 4 || value.length > 30 ||
      value.some(colour => typeof colour !== "string" || !/^#[a-f0-9]{6}$/i.test(colour)) ||
      new Set(value.map(colour => colour.toLowerCase())).size !== value.length) {
    throw new Error("Choose 4 to 30 different valid palette colours.");
  }
  return value.map(colour => colour.toLowerCase());
}

export function drawingIdea(concept, themeId = "custom") {
  if (themeId !== "custom") {
    const theme = themes.find(value => value.id === themeId);
    if (!theme) throw new Error("Choose a valid drawing theme.");
    return theme.idea;
  }
  if (typeof concept !== "string" || !concept.trim() || concept.trim().length > 400) {
    throw new Error("Describe the drawing in 1 to 400 characters.");
  }
  return concept.trim();
}

export function surpriseTheme(current, random = Math.random) {
  const choices = themes.filter(theme => theme.id !== current), value = random();
  if (!Number.isFinite(value) || value < 0 || value >= 1) throw new Error("Could not select a surprise theme.");
  return choices[Math.floor(value * choices.length)];
}

export function normaliseDrawSettings(value = {}) {
  const keys = ["themeId", "complexity", "subject", "setting", "mood", "paletteId", "colours"];
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new Error("The drawing settings are invalid.");
  }
  const result = { themeId: "custom", complexity: "detailed", subject: "", setting: "", mood: "", paletteId: "ai", colours: [], ...value };
  if ((result.themeId !== "custom" && !themes.some(theme => theme.id === result.themeId)) ||
      !["simple", "standard", "detailed"].includes(result.complexity) ||
      typeof result.subject !== "string" || result.subject.length > 50 ||
      typeof result.setting !== "string" || result.setting.length > 60 ||
      !["", "calm", "playful", "adventurous"].includes(result.mood)) throw new Error("Choose valid drawing settings.");
  result.subject = result.subject.trim(); result.setting = result.setting.trim();
  if (result.paletteId === "custom") result.colours = paletteColours(result.colours);
  else if (result.paletteId === "ai") {
    if (!Array.isArray(result.colours) || result.colours.length) throw new Error("AI chooses does not accept a fixed palette.");
  } else {
    const preset = palettePresets.find(palette => palette.id === result.paletteId);
    if (!preset) throw new Error("Choose a valid colour palette.");
    if (!Array.isArray(result.colours)) throw new Error("Choose valid palette colours.");
    const colours = presetColours(preset.id, result.colours.length || preset.colours.length);
    if (result.colours.length && JSON.stringify(paletteColours(result.colours)) !== JSON.stringify(colours)) {
      throw new Error("The preset palette colours must match the chosen count. Choose Custom palette to change them.");
    }
    result.colours = colours;
  }
  return result;
}

export function sceneIdea(concept, settings) {
  const options = normaliseDrawSettings(settings), base = drawingIdea(concept, options.themeId);
  const details = [options.subject && `Main subject: ${options.subject}`, options.setting && `Setting: ${options.setting}`,
    options.mood && `Mood: ${options.mood}`].filter(Boolean);
  const result = [base, ...details].join(". ");
  if (result.length > 400) throw new Error("Keep the picture idea and scene details within 400 characters in total.");
  return result;
}

export function drawingDetail(settings, colourCount) {
  const { complexity } = normaliseDrawSettings(settings);
  if (!Number.isInteger(colourCount) || colourCount < 2 || colourCount > 30) throw new Error("Choose a valid colour count.");
  if (complexity === "simple") return { target: Math.max(40, colourCount * 2), maxAreas: 120,
    description: "Simple: large, uncomplicated shapes, few background details and minimal tiny decorative spaces" };
  if (complexity === "standard") return { target: Math.max(75, colourCount * 3), maxAreas: 240,
    description: "Standard: moderate scene detail with comfortably sized enclosed spaces" };
  return { target: Math.max(90, colourCount * 5), maxAreas: 500,
    description: "Detailed: a rich coherent scene with many enclosed spaces, still large enough to tap when zoomed" };
}
