import { regionNeighbours } from "../../../js/draw-colours.mjs";

export const originalitySchema = {
  type: "object", additionalProperties: false, required: ["decision", "category"], properties: {
    decision: { type: "string", enum: ["allow", "block", "uncertain"] },
    category: { type: "string", enum: ["none", "character", "brand", "artwork", "artist", "uncertain"] },
  },
};

export function validateOriginality(value) {
  if (!value || !originalitySchema.properties.decision.enum.includes(value.decision) ||
      !originalitySchema.properties.category.enum.includes(value.category) ||
      (value.decision === "allow") !== (value.category === "none")) {
    throw new Error("The AI original-artwork screening returned invalid data.");
  }
  return value.decision;
}

export function assertOriginalIdea(idea) {
  const text = idea.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/\b(mickey mouse|minnie mouse|donald duck|disney|pixar|pokemon|pikachu|super mario|kirby|sonic the hedgehog|spongebob|peppa pig|paw patrol|harry potter|hogwarts|star wars|darth vader|marvel|spider[- ]?man|batman|hello kitty|barbie|lego|coca[- ]?cola|nike|banksy|studio ghibli)\b/.test(text)) {
    throw new Error("Use original characters and unbranded scenes. Famous characters, brands and copied artwork are not supported.");
  }
}

export function validatePalette(palette, count) {
  if (!Array.isArray(palette) || palette.length !== count || count < 2 || count > 30 ||
      palette.some(colour => typeof colour !== "string" || !/^#[0-9a-f]{6}$/i.test(colour)) ||
      new Set(palette.map(colour => colour.toLowerCase())).size !== count) {
    throw new Error("Choose 2 to 30 different six-digit colours.");
  }
  return palette.map(colour => colour.toLowerCase());
}

export function validateColourTargets(areas, count) {
  if (!Array.isArray(areas) || areas.length !== count) throw new Error("The AI colour review must identify every area exactly once.");
  const targets = new Array(count);
  for (const area of areas) {
    if (!area || !Number.isInteger(area.id) || area.id < 1 || area.id > count || targets[area.id - 1] !== undefined ||
        typeof area.target !== "string" || !/^#[0-9a-f]{6}$/i.test(area.target)) {
      throw new Error("The AI colour review must identify every area exactly once.");
    }
    targets[area.id - 1] = area.target.toLowerCase();
  }
  return targets;
}

export function validateArt(art, count) {
  if (!art || !Number.isInteger(art.width) || !Number.isInteger(art.height) ||
      art.width < 16 || art.height < 16 || art.width > 1024 || art.height > 1024 ||
      !Array.isArray(art.regions) || art.regions.length < count || art.regions.length > 500 ||
      typeof art.image !== "string" || art.image.length > 2800000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(art.image)) {
    throw new Error("The colouring picture is invalid.");
  }
  const bytes = Uint8Array.from(atob(art.image), character => character.charCodeAt(0));
  if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) {
    throw new Error("The colouring picture must be a JPEG.");
  }
  const pixels = new Uint16Array(art.width * art.height), colours = new Set();
  let runCount = 0;
  const regions = art.regions.map((region, index) => {
    if (!region || region.id !== index + 1 || !Number.isInteger(region.colour) ||
        region.colour < 1 || region.colour > count || !Array.isArray(region.runs) || !region.runs.length ||
        !Array.isArray(region.label) || region.label.length !== 2 || !region.label.every(Number.isInteger)) {
      throw new Error("The picture contains invalid numbered areas.");
    }
    let left = art.width, top = art.height, right = 0, bottom = 0;
    const runs = region.runs.map(run => {
      if (++runCount > 150000 || !Array.isArray(run) || run.length !== 3 || !run.every(Number.isInteger) ||
          run[0] < 0 || run[0] >= art.height || run[1] < 0 || run[2] < 1 || run[1] + run[2] > art.width) {
        throw new Error("The picture contains invalid area boundaries.");
      }
      const first = run[0] * art.width + run[1];
      for (let i = first; i < first + run[2]; i++) {
        if (pixels[i]) throw new Error("The picture contains overlapping areas.");
        pixels[i] = region.id;
      }
      left = Math.min(left, run[1]); right = Math.max(right, run[1] + run[2]);
      top = Math.min(top, run[0]); bottom = Math.max(bottom, run[0] + 1);
      return [...run];
    });
    const [x, y] = region.label;
    if (x < 0 || x >= art.width || y < 0 || y >= art.height || pixels[y * art.width + x] !== region.id) {
      throw new Error("A colour number lies outside its area.");
    }
    colours.add(region.colour);
    let radius = 16;
    for (let step = 1; step <= 16; step++) {
      if (x - step < 0 || x + step >= art.width || y - step < 0 || y + step >= art.height ||
          [pixels[y * art.width + x - step], pixels[y * art.width + x + step],
            pixels[(y - step) * art.width + x], pixels[(y + step) * art.width + x]].some(id => id !== region.id)) {
        radius = step; break;
      }
    }
    return { id: region.id, colour: region.colour, runs, label: [x, y],
      labelSize: Math.max(5, Math.min(16, radius * 1.3)), bounds: [left, top, right - left, bottom - top] };
  });
  if (colours.size !== count) throw new Error("Every palette colour needs at least one area.");
  const neighbours = regionNeighbours({ width: art.width, height: art.height, regions });
  if (neighbours.some((adjacent, index) => [...adjacent].some(other => regions[index].colour === regions[other].colour))) {
    throw new Error("Neighbouring areas must have different colour numbers.");
  }
  return { width: art.width, height: art.height, image: art.image, regions };
}

export function playTurn(state, slot, action, randomInt) {
  if (state.phase === "finished") throw new Error("The picture is complete.");
  if (state.turn !== slot) throw new Error("It is not your turn.");
  const next = structuredClone(state);
  if (action.type === "roll") {
    if (state.phase !== "roll") throw new Error("Finish colouring your current number before rolling.");
    const available = [...new Set(state.regions.filter(region => region.filledBy === null).map(region => region.colour))];
    const index = randomInt(available.length);
    if (!Number.isInteger(index) || index < 0 || index >= available.length) throw new Error("The colour die returned an invalid number.");
    next.rolled = available[index];
    next.phase = "colour";
    next.lastEvent = `${state.players[slot].name} rolled ${next.rolled}. Fill every remaining area with that number.`;
  } else if (action.type === "fill") {
    const region = next.regions.find(value => value.id === action.region);
    if (state.phase !== "colour" || !region || region.colour !== state.rolled || region.filledBy !== null) {
      throw new Error("Tap an unfinished area matching your rolled number.");
    }
    region.filledBy = slot;
    next.players[slot].filled++;
    next.lastFilled = region.id;
    next.lastEvent = `${state.players[slot].name} coloured area ${region.id}, number ${region.colour}.`;
    if (next.regions.every(value => value.filledBy !== null)) {
      next.phase = "finished"; next.rolled = null;
      next.lastEvent = "You finished the picture together!";
    } else if (!next.regions.some(value => value.filledBy === null && value.colour === state.rolled)) {
      next.turn = state.turnOrder[(state.turnOrder.indexOf(slot) + 1) % state.turnOrder.length];
      next.phase = "roll"; next.rolled = null;
    }
  } else throw new Error("Unknown drawing action.");
  return next;
}

