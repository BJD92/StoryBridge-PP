export function secureRandomInt(length) {
  const maximum = Math.floor(0x100000000 / length) * length;
  const value = new Uint32Array(1);
  do crypto.getRandomValues(value); while (value[0] >= maximum);
  return value[0] % length;
}

export function createChallengePuzzles(audience, difficulty, randomInt = secureRandomInt) {
  const level = difficulty === "easy" ? 1 : difficulty === "hard" ? 3 : 2;
  const scale = audience === "adult" ? level + 1 : level;
  const pick = (min, max) => min + randomInt(max - min + 1);
  const a = pick(3 * scale, 8 * scale), b = pick(2, 5 * scale), c = pick(2, 5);
  const step = pick(2, 3 * scale), start = pick(1, 5 * scale);
  const puzzles = [];
  function add(kind, question, correct, alternatives) {
    const answers = [String(correct), ...alternatives.map(String)];
    if (new Set(answers).size !== 3 || question.length > 158) throw new Error("Invalid challenge puzzle");
    const correctIndex = randomInt(3);
    [answers[0], answers[correctIndex]] = [answers[correctIndex], answers[0]];
    puzzles.push({ kind, question, answers, correctIndex });
  }
  function number(question, correct, kind = "maths") {
    add(kind, question, correct, [correct + step, Math.max(0, correct - 1)]);
  }
  number(level === 1 ? `You collect ${a} supplies and find ${b} more. How many supplies now?` :
    `You collect ${a} supplies, use ${c}, then find ${b} more. How many supplies now?`, a + b - (level === 1 ? 0 : c));
  number(`There are ${a + b} lanterns. ${b} go out. How many are still lit?`, a);
  number(`Each of ${c} explorers carries ${b} gems. How many gems altogether?`, b * c);
  number(`${b * c} supplies are shared equally among ${c} explorers. How many does each get?`, b);
  number(level === 1 ? `A pass costs ${c} gems. You have ${a + c} gems. How many remain after buying one?` :
    `A pass costs ${c} gems. You buy ${b} passes with ${b * c + a} gems. How much change?`, a);
  number(level === 3 ? `A chest holds ${a * c} gems. You take one ${c === 2 ? "half" : c === 3 ? "third" : c === 4 ? "quarter" : "fifth"}, then spend ${c}. How many remain with you?` :
    `You need ${a + b} keys. You have ${a}. How many more do you need?`, level === 3 ? a - c : b);

  const names = ["Owl", "Fox", "Badger"];
  const offset = randomInt(3);
  const order = names.slice(offset).concat(names.slice(0, offset));
  add("logic", `${order[0]} arrives before ${order[1]}. ${order[2]} arrives after ${order[1]}. Who arrives ${level === 1 ? "first" : "last"}?`,
    level === 1 ? order[0] : order[2], level === 1 ? [order[1], order[2]] : [order[0], order[1]]);
  add("logic", "The red chest is heavier than the blue chest. The green chest is heavier than the red chest. Which is lightest?",
    "Blue", ["Red", "Green"]);
  const code = a * 10 + c;
  add("logic", `A lock code is greater than ${code - 1}, less than ${code + step}, and ${code % 2 ? "odd" : "even"}. Which code fits?`,
    code, [code - step - 1, code + step + 1]);
  number(`The stepping-stone numbers are ${start}, ${start + step}, ${start + 2 * step}, ${start + 3 * step}. What comes next?`,
    start + 4 * step, "patterns");
  number(`A lantern flashes ${c}, ${c * 2}, ${c * 4}, ${c * 8} times. The number doubles each time. What comes next?`, c * 16, "patterns");
  number(`Fill the missing stone: ${start}, ${start + step}, ?, ${start + 3 * step}, ${start + 4 * step}. The gaps are equal.`,
    start + 2 * step, "patterns");
  for (let index = 0; index < 2; index++) {
    const values = [start + index, start + index + step, start + index + 2 * step, start + index + 3 * step];
    const answers = [values[2], values[0], values[3], values[1]].map(String);
    const solution = answers.map((_, position) => position).sort((a, b) => Number(answers[a]) - Number(answers[b]));
    if (index) solution.reverse();
    puzzles.push({ kind: "order", question: `Tap these treasure values from ${index ? "largest to smallest" : "smallest to largest"}.`,
      answers, correctIndex: 0, interaction: { mode: "order", solution } });
    const symbols = index ? ["Key", "Gem", "Shell", "Leaf"] : ["Sun", "Moon", "Star", "Cloud"];
    const sequence = Array.from({ length: level + 2 }, () => randomInt(symbols.length));
    puzzles.push({ kind: "memory", question: `Study the ${index ? "treasure" : "sky"} symbols. Press Ready, then tap them in the same order.`,
      answers: symbols, correctIndex: 0, interaction: { mode: "memory", solution: sequence } });
  }
  for (let index = puzzles.length - 1; index > 0; index--) {
    const other = randomInt(index + 1);
    [puzzles[index], puzzles[other]] = [puzzles[other], puzzles[index]];
  }
  return puzzles;
}
