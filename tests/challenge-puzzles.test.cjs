const test = require("node:test");
const assert = require("node:assert/strict");
const puzzles = import("../supabase/functions/game-ai/challenge-puzzles.mjs");

test("checked puzzles mix maths, deduction and patterns with one valid answer at each difficulty", async () => {
  const { createChallengePuzzles } = await puzzles;
  for (const audience of ["children", "adult"]) {
    for (const difficulty of ["easy", "medium", "hard"]) {
      for (const random of [() => 0, length => length - 1]) {
        const cards = createChallengePuzzles(audience, difficulty, random);
        assert.equal(cards.length, 16);
        assert.equal(new Set(cards.map(card => card.question)).size, 16);
        assert.deepEqual(["maths", "logic", "patterns"].map(kind => cards.filter(card => card.kind === kind).length), [6, 5, 5]);
        for (const card of cards) {
          assert.ok(card.question.length <= 158);
          assert.equal(new Set(card.answers).size, 3);
          assert.ok(card.correctIndex >= 0 && card.correctIndex < 3);
        }
        const lantern = cards.find(card => card.question.includes("go out"));
        const [total, out] = lantern.question.match(/\d+/g).map(Number);
        assert.equal(Number(lantern.answers[lantern.correctIndex]), total - out);
        const shared = cards.find(card => card.question.includes("shared equally"));
        const [supplies, explorers] = shared.question.match(/\d+/g).map(Number);
        assert.equal(Number(shared.answers[shared.correctIndex]), supplies / explorers);
        const pattern = cards.find(card => card.question.includes("stepping-stone numbers"));
        const terms = pattern.question.match(/\d+/g).map(Number);
        assert.equal(Number(pattern.answers[pattern.correctIndex]), terms[3] + terms[1] - terms[0]);
        const code = cards.find(card => card.question.startsWith("A lock code"));
        const [minimum, maximum] = code.question.match(/\d+/g).map(Number);
        const fitting = code.answers.filter(answer => Number(answer) > minimum && Number(answer) < maximum &&
          Number(answer) % 2 === (code.question.includes("and odd") ? 1 : 0));
        assert.deepEqual(fitting, [code.answers[code.correctIndex]]);
      }
    }
  }
});
