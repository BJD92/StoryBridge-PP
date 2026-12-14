const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const context = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8"), context);
const storyBridge = context.window.StoryBridge;

function story(overrides) {
  return Object.assign({
    chapter_count: 2,
    chapter: 0,
    started: true,
    ended: false,
    paused: false,
    discussion_complete: true,
    remaining_seconds: 180,
    turn_order: [0],
    turn_position: 0,
    is_my_turn: true,
    challenge: { question: "What is 2 + 3?", options: ["4", "5", "6"] },
    challenge_solved: false
  }, overrides);
}

test("discussion must be completed before the challenge or choices become active", () => {
  const current = story({discussion_complete: false, choice_override: true});
  assert.equal(storyBridge.hasPendingChallenge(current), false);
  assert.equal(storyBridge.canChoose(current), false);
  assert.match(storyBridge.choiceGateMessage(current), /discuss.*game master/i);
  current.discussion_complete = true;
  assert.equal(storyBridge.hasPendingChallenge(current), true);
  assert.equal(storyBridge.canChoose(current), false);
  current.challenge_solved = true;
  assert.equal(storyBridge.canChoose(current), true);
});

test("chapters without a challenge still wait for discussion and the timer", () => {
  const current = story({discussion_complete: false, challenge: null, remaining_seconds: 300});
  assert.equal(storyBridge.canChoose(current), false);
  current.discussion_complete = true;
  assert.equal(storyBridge.canChoose(current), false);
  current.remaining_seconds = 180;
  assert.equal(storyBridge.canChoose(current), true);
});

test("an unsolved challenge blocks choices even after an early timer unlock", () => {
  const current = story({ choice_override: true });
  assert.equal(storyBridge.canChoose(current), false);
  assert.equal(storyBridge.canChooseForSlot(current, 0), false);
  assert.match(storyBridge.choiceGateMessage(current), /Solve the chapter challenge/);
});

test("a solved challenge still requires the normal timer and active turn", () => {
  const current = story({ challenge_solved: true, remaining_seconds: 300 });
  assert.equal(storyBridge.canChoose(current), false);
  current.remaining_seconds = 180;
  assert.equal(storyBridge.canChoose(current), true);
  current.is_my_turn = false;
  assert.equal(storyBridge.canChoose(current), false);
  assert.equal(storyBridge.canChooseForSlot(current, 1), false);
});

test("choices are shown (locked) once discussion is complete, before they can be used", () => {
  const pending = story({});
  assert.equal(storyBridge.choicesVisible(pending), true);
  assert.equal(storyBridge.canChoose(pending), false);
  const solved = story({ challenge_solved: true, remaining_seconds: 300 });
  assert.equal(storyBridge.choicesVisible(solved), true);
  assert.equal(storyBridge.canChoose(solved), false);
  assert.equal(storyBridge.choicesVisible(story({ discussion_complete: false })), false);
  assert.equal(storyBridge.choicesVisible(story({ ended: true })), false);
});

test("the host stage tracker names each step and flags when the next one is ready", () => {
  const stage = overrides => storyBridge.adventureStage(story(overrides), {turnName: "Mia"});
  const discuss = stage({discussion_complete: false});
  assert.equal(discuss.key, "discuss");
  assert.equal(discuss.steps.map(s => s.key).join(","), "discuss,challenge,timer,choose");
  assert.equal(stage({}).key, "challenge");
  assert.equal(stage({challenge_solved: true, remaining_seconds: 300}).key, "timer");
  assert.match(stage({challenge_solved: true, remaining_seconds: 300}).title, /unlock in 02:00/);
  const choose = stage({challenge_solved: true, remaining_seconds: 180});
  assert.equal(choose.key, "choose");
  assert.equal(choose.notify, true);
  assert.match(choose.title, /Mia can choose now/);
  assert.equal(stage({challenge: null}).steps.some(s => s.key === "challenge"), false);
  assert.equal(stage({ended: true}).key, "ended");
  assert.equal(stage({image_safety_paused: true}).key, "blocked");
  assert.equal(storyBridge.adventureStage(story({}), {busy: true}).key, "creating");
});

test("chapters without a challenge retain their choice behavior", () => {
  assert.equal(storyBridge.canChoose(story({ challenge: null })), true);
  assert.equal(storyBridge.canChoose(story({ challenge: null, chapter: 1 })), false);
});

test("a safety pause blocks choices until resumed without changing normal pauses", () => {
  const current = story({challenge: null, paused: true, image_safety_paused: true});
  assert.equal(storyBridge.canChoose(current), false);
  assert.equal(storyBridge.canChooseForSlot(current, 0), false);
  current.image_safety_paused = false;
  assert.equal(storyBridge.canChoose(current), true);
});

test("AI generation and failure continue to block early choices", () => {
  for (const status of ["pending", "generating", "failed"]) {
    const current = story({ choice_override: true, challenge: { id: "puzzle", status, source: "ai" } });
    assert.equal(storyBridge.hasPendingChallenge(current), true);
    assert.equal(storyBridge.canChoose(current), false);
  }
});

test("a skipped challenge no longer blocks the normal choice gates", () => {
  const current = story({ challenge: { status: "skipped" }, challenge_solved: true });
  assert.equal(storyBridge.hasPendingChallenge(current), false);
  assert.equal(storyBridge.canChoose(current), true);
  current.remaining_seconds = 300;
  assert.equal(storyBridge.canChoose(current), false);
});

test("final chapter guidance asks players to finish rather than waiting for the timer", () => {
  const guidance = storyBridge.choiceGateMessage(story({ chapter: 1, challenge: null }));
  assert.match(guidance, /players can finish/i);
  assert.doesNotMatch(guidance, /ends when the timer reaches zero/i);
});
