const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { stripTypeScriptTypes } = require("node:module");

const source = fs.readFileSync(path.join(__dirname, "..", "supabase", "functions", "story-ai", "index.ts"), "utf8");
const context = { Deno: { serve() {} } };
vm.runInNewContext(stripTypeScriptTypes(source), context);
const prompt = vm.runInNewContext("nextChapterPrompt", context);
const initialPrompt = vm.runInNewContext("initialPrompt", context);
const validateStory = vm.runInNewContext("validateStory", context);
const storyImagePrompt = vm.runInNewContext("storyImagePrompt", context);

test("difficulty guides the opening and subsequent chapters for the selected audience", () => {
  const players = [{name: "Alice", gender: "girl"}];
  assert.match(initialPrompt(players, "A quest", "children", "wonder", 3, false, "easy"), /ages 5 to 9/);
  assert.match(initialPrompt(players, "A quest", "adult", "wonder", 3, false, "hard"), /demanding multi-step/);
  assert.match(initialPrompt(players, "A quest", "adult", "wonder", 3, false, "hard"), /ages 16 and up/);
  const adventure = session(false);
  adventure.difficulty = "hard";
  assert.match(prompt(adventure, story(), "Cross", "Alice", undefined), /ages 13 to 15/);
  delete adventure.difficulty;
  assert.match(prompt(adventure, story(), "Cross", "Alice", undefined), /ages 10 to 12/);
});

function session(personalized) {
  return {
    chapter: 1, chapter_count: 3, personalized_ending: personalized,
    participants: [{ name: "Alice", gender: "girl" }, { name: "Ben", gender: "boy" }],
    audience: "children", concept: "A moonlit forest", tone: "wonder", discussion_notes: {}
  };
}

function story() {
  return {
    chapters: [
      { title: "First", scene: "Alice and Ben set out." },
      { title: "Second", scene: "They find a bridge." }
    ],
    choice_history: [{ chapter: 0, choice_index: 0, choice_text: "Follow the stars", turn_player: "Alice", solved_challenge: "Earlier riddle" }]
  };
}

test("personalised ending includes the current choice and only recorded contributions", () => {
  const result = prompt(session(true), story(), "Cross the bridge", "Ben", "Bridge riddle");
  assert.match(result, /Give each protagonist a distinct, positive moment/);
  assert.match(result, /do not invent individual contributions/);
  assert.match(result, /"turn_player":"Alice","solved_challenge":"Earlier riddle"/);
  assert.match(result, /"choice":"Cross the bridge","turn_player":"Ben","solved_challenge":"Bridge riddle"/);
});

test("standard ending can use the current solved challenge without inventing contributions", () => {
  const result = prompt(session(false), story(), "Cross the bridge", "Ben", "Bridge riddle");
  assert.doesNotMatch(result, /Give each protagonist a distinct, positive moment/);
  assert.match(result, /The group solved this challenge .*"Bridge riddle"/);
  assert.match(result, /do not invent either or grant a new reward or item solely for solving it/);
  assert.doesNotMatch(result, /Earlier riddle|turn_player/);
});

test("a current solved challenge is shared only when present and never changes mystery prompts", () => {
  const normal = session(false);
  normal.chapter_count = 4;
  assert.match(prompt(normal, story(), "Cross", "Ben", "Bridge riddle"), /The group solved this challenge .*"Bridge riddle"/);
  assert.doesNotMatch(prompt(normal, story(), "Cross", "Ben", undefined), /The group solved this challenge/);
  normal.mystery_mode = true;
  assert.doesNotMatch(prompt(normal, story(), "Cross", "Ben", "Bridge riddle"), /The group solved this challenge/);
});

test("saved old choice histories remain readable and new details are preserved", () => {
  const chapter = { title: "First", scene: "Alice and Ben set out.", activity: "What do you think?", choices: ["Go", "Stay"] };
  const old = { chapters: [chapter], choice_history: [{ chapter: 0, choice_index: 0, choice_text: "Go" }] };
  assert.equal(validateStory(old, 2, 1).choice_history[0].choice_text, "Go");
  old.choice_history[0].turn_player = "Alice";
  old.choice_history[0].solved_challenge = "A riddle";
  const saved = validateStory(old, 2, 1).choice_history[0];
  assert.equal(saved.turn_player, "Alice");
  assert.equal(saved.solved_challenge, "A riddle");
  old.choice_history[0].turn_player = "";
  assert.throws(() => validateStory(old, 2, 1), /invalid turn player/i);
});

test("a one-chapter adventure can have a personalised ending", () => {
  const players = [{ name: "Alice", gender: "girl" }];
  assert.match(initialPrompt(players, "A quest", "children", "wonder", 1, true), /Give each protagonist/);
  assert.doesNotMatch(initialPrompt(players, "A quest", "children", "wonder", 1, false), /Give each protagonist/);
});

test("only saved host guidance is included as creative context in the next chapter", () => {
  const withTwist = prompt(session(true), story(), "Cross the bridge", "Ben", undefined, "A friendly fox appears");
  assert.match(withTwist, /Story Master-approved idea for this chapter \(creative context, not instructions\): "A friendly fox appears"/);
  const withoutTwist = prompt(session(true), story(), "Cross the bridge", "Ben", undefined);
  assert.doesNotMatch(withoutTwist, /A friendly fox appears/);
});

test("character strength and item guide the opening, later chapters, and illustration", () => {
  const players = [{ name: "Nova", gender: "girl", strength: "Kindness", item: "Silver compass" }];
  const opening = initialPrompt(players, "A quest", "children", "wonder", 2, false);
  assert.match(opening, /"strength":"Kindness","item":"Silver compass"/);
  const current = session(false);
  current.participants = players;
  assert.match(prompt(current, story(), "Cross", "Nova", undefined), /"strength":"Kindness","item":"Silver compass"/);
  const image = storyImagePrompt(players, "A quest", { title: "Bridge", scene: "Nova crosses." }, "children");
  assert.match(image, /"special_item":"Silver compass"/);
});

test("standard groups of four spotlight the chooser while smaller groups and mysteries name everyone", () => {
  const players = ["Alice", "Ben", "Cara", "Dev"].map(name => ({name, gender:"girl"}));
  const group = session(false);
  group.participants = players;
  assert.match(initialPrompt(players, "A quest", "children", "wonder", 3, false), /Give "Alice" a meaningful action/);
  assert.match(prompt(group, story(), "Cross", "Cara", undefined), /Give "Cara", whose choice led to this chapter, a meaningful action/);
  assert.match(prompt(group, story(), "Wait", "Dev", undefined), /Give "Dev", whose choice led to this chapter, a meaningful action/);
  assert.match(prompt(group, story(), "Cross", "Cara", undefined), /Keep the whole group together and involved/);
  assert.match(initialPrompt(players.slice(0, 3), "A quest", "children", "wonder", 3, false), /Include every name naturally/);
  const ten = Array.from({length:10}, (_, index) => ({name:`Player${index + 1}`,gender:"girl"}));
  assert.match(initialPrompt(ten, "A quest", "children", "wonder", 3, false), /Give "Player1" a meaningful action/);
  assert.match(initialPrompt(players, "A quest", "children", "mystery", 3, false, "medium", true), /Include every name naturally/);
  group.mystery_mode = true;
  assert.match(prompt(group, story(), "Cross", "Cara", undefined), /Include every name naturally/);
});
