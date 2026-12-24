const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {webcrypto, createHash} = require("node:crypto");
const {stripTypeScriptTypes} = require("node:module");

const source = fs.readFileSync(path.join(__dirname, "..", "supabase", "functions", "story-ai", "index.ts"), "utf8");

function service(responses) {
  const calls = [];
  const generationCalls = [];
  let handler = null;
  const context = {
    Deno: {
      serve(value) { handler = value; },
      env: {get: key => ({
        OPENAI_API_KEY: "test-key",
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_ANON_KEY: "anon-key",
        SUPABASE_SERVICE_ROLE_KEY: "service-key"
      })[key]}
    },
    Response, FormData, URL, TextEncoder, TypeError, atob, setTimeout: fn => { fn(); return 1; },
    crypto: {subtle: webcrypto.subtle, randomUUID: () => "11111111-1111-4111-8111-111111111111"},
    console: {error() {}, warn() {}, info() {}},
    fetch: async (...args) => {
      if (/\/rpc\/story_requires_plan$/.test(String(args[0]))) return Response.json(false);
      if (/\/rpc\/(?:(?:claim|release)_standard_story_generation|(?:claim|release)_story_mystery_chapter)$/.test(String(args[0]))) {
        generationCalls.push(args);
        const response = context.generationResponses && context.generationResponses.shift();
        if (response instanceof Error) throw response;
        return response || Response.json(true);
      }
      calls.push(args);
      if (!responses.length) throw new Error("Unexpected extra request");
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return response;
    }
  };
  vm.runInNewContext(stripTypeScriptTypes(source), context);
  return {
    calls,
    generationCalls,
    context,
    handler: () => handler,
    request: vm.runInNewContext("requestOpenAi", context),
    claimNarration: vm.runInNewContext("claimPlayerNarration", context),
    narrationAnswer: vm.runInNewContext("createRealtimeNarrationAnswer", context),
    chapter: vm.runInNewContext("generateNextChapter", context),
    image: vm.runInNewContext("generateChapterImage", context),
    advance: vm.runInNewContext("advanceSession", context)
  };
}

function failure(status, code, headers = {}) {
  return new Response(JSON.stringify({error: {type: code, code}}), {status, headers});
}

function completion(content) {
  return new Response(JSON.stringify({choices: [{message: {content}}]}), {status: 200});
}

function moderation(flagged = false) {
  return new Response(JSON.stringify({results: [{flagged}]}));
}

function description(text) {
  return completion(JSON.stringify({description: text}));
}

function mysteryFixture(count = 2, villain = true, longFields = false) {
  const participants = Array.from({length: count}, (_, slot) => ({slot, name: `Player ${slot + 1}`}));
  const snapshot = {concept: "A mystery on a train", audience: "children", difficulty: "medium",
    story_language: "fr", tone: "mystery", chapter_count: 10, character_setup: false,
    participant_count: count, participants};
  const plan = {
    title: "Le mystère", premise: "Un objet a disparu.", solution: "La vérité est dans les indices.", victim: null,
    roles: participants.map(({slot}) => ({slot, role: `Role ${slot}`,
      secret: `Secret ${slot} ` + (longFields ? "s".repeat(900) : "personnel"),
      clue: `Clue ${slot} ` + (longFields ? "c".repeat(900) : "important"),
      is_villain: villain && slot === count - 1})).reverse(),
  };
  return {snapshot, plan};
}

function enableMystery(mock, snapshot) {
  const env = mock.context.Deno.env.get;
  mock.context.Deno.env.get = key => key === "STORY_MYSTERY_DEV_ENABLED" ? "true" : env(key);
  mock.context.mysterySnapshot = snapshot;
  mock.context.mysteryCalls = [];
  vm.runInNewContext(`
    requireParent = async () => "parent-id";
    screenContent = async () => {};
    reviewMysteryCase = async () => [];
    serviceRpc = async (name, args) => {
      mysteryCalls.push({name, args});
      if (name === "claim_story_mystery_generation") return mysterySnapshot;
      if (name === "stage_story_mystery_case") {
        if (globalThis.mysteryStageFailure) throw new Error("unavailable");
        return "22222222-2222-4222-8222-222222222222";
      }
      if (name === "release_story_mystery_generation") return true;
      throw new Error("Unexpected RPC");
    };
  `, mock.context);
}

function mysteryRequest(playerVillain = true) {
  return new Request("https://storybridge.test/story-ai", {
    method: "POST", body: JSON.stringify({action: "prepare_mystery",
      session_id: "11111111-1111-4111-8111-111111111111", player_villain: playerVillain}),
  });
}

test("mystery generation is disabled unless explicitly enabled for development", async () => {
  const mock = service([]);
  const result = await mock.handler()(mysteryRequest());
  assert.equal(result.status, 404);
  assert.equal(mock.calls.length, 0);
});

test("mystery AI creates a bounded case in player-slot order and screens every private field", async () => {
  const {snapshot, plan} = mysteryFixture(8, true, true);
  const mock = service([moderation(), completion(JSON.stringify(plan)), moderation(), moderation(), moderation()]);
  enableMystery(mock, snapshot);
  const result = await mock.handler()(mysteryRequest());
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), {revision: "22222222-2222-4222-8222-222222222222"});
  const generated = mock.calls.find(call => String(call[0]).endsWith("/chat/completions"));
  const prompt = JSON.parse(generated[1].body).messages[1].content;
  assert.match(prompt, /French/);
  assert.match(prompt, /A mystery on a train/);
  assert.match(prompt, /Exactly one player character is secretly responsible/);
  assert.match(prompt, /exactly the listed player name/i);
  assert.match(prompt, /who is affected/i);
  assert.match(prompt, /separate non-player victim/i);
  const safetyCalls = mock.calls.filter(call => String(call[0]).endsWith("/moderations"));
  assert.ok(safetyCalls.length >= 3);
  const checked = safetyCalls.map(call => JSON.parse(call[1].body).input);
  assert.ok(checked.every(text => text.length <= 8000));
  for (const role of plan.roles) {
    assert.ok(checked.some(text => text.includes(role.secret)));
    assert.ok(checked.some(text => text.includes(role.clue)));
  }
  const staged = mock.context.mysteryCalls.find(call => call.name === "stage_story_mystery_case").args.p_plan;
  assert.deepEqual(Array.from(staged.roles, role => role.role), snapshot.participants.map(({slot}) => `Role ${slot}`));
  assert.equal(staged.roles.filter(role => role.is_villain).length, 1);
  assert.equal(staged.roles[7].is_villain, true);
  assert.equal("slot" in staged.roles[0], false);
  assert.equal(mock.context.mysteryCalls.some(call => call.name === "release_story_mystery_generation"), false);
});

test("new mysteries reject an outdated non-player culprit request", async () => {
  const {snapshot} = mysteryFixture();
  const mock = service([]);
  enableMystery(mock, snapshot);
  const result = await mock.handler()(mysteryRequest(false));
  assert.equal(result.status, 400);
  assert.match((await result.json()).error, /secretly responsible player/i);
  assert.equal(mock.context.mysteryCalls.length, 0);
});

test("a case must assign exactly one responsible player", async () => {
  for (const flags of [[false, false], [true, true]]) {
    const {snapshot, plan} = mysteryFixture();
    plan.roles.forEach((role, index) => { role.is_villain = flags[index]; });
    const mock = service([moderation(), completion(JSON.stringify(plan)), completion(JSON.stringify(plan))]);
    enableMystery(mock, snapshot);
    const result = await mock.handler()(mysteryRequest());
    assert.equal(result.status, 502);
    assert.match((await result.json()).error, /exactly one player/i);
    assert.equal(mock.context.mysteryCalls.some(call => call.name === "stage_story_mystery_case"), false);
  }
});

test("new mysteries require at least two players and release the generation lease", async () => {
  const {snapshot} = mysteryFixture(1);
  const mock = service([]);
  enableMystery(mock, snapshot);
  const result = await mock.handler()(mysteryRequest());
  assert.equal(result.status, 409);
  assert.match((await result.json()).error, /at least two players/i);
  assert.equal(mock.context.mysteryCalls.at(-1).name, "release_story_mystery_generation");
  assert.equal(mock.calls.length, 0);
});

test("a non-player victim is preserved and safety-screened with the case", async () => {
  const {snapshot, plan} = mysteryFixture();
  plan.victim = {name: "Morgan", description: "The museum curator"};
  const mock = service([moderation(), completion(JSON.stringify(plan)), moderation()]);
  enableMystery(mock, snapshot);
  assert.equal((await mock.handler()(mysteryRequest())).status, 200);
  const staged = mock.context.mysteryCalls.find(call => call.name === "stage_story_mystery_case").args.p_plan;
  assert.equal(staged.victim.name, "Morgan");
  const screened = mock.calls.filter(([url]) => String(url).endsWith("/moderations"))
    .map(([, options]) => JSON.parse(options.body).input);
  assert.ok(screened.some(text => text.includes("Morgan") && text.includes("The museum curator")));
});

test("a victim cannot be assigned a player's name", async () => {
  const {snapshot, plan} = mysteryFixture();
  plan.victim = {name: snapshot.participants[0].name.toUpperCase(), description: "A witness"};
  const mock = service([moderation(), completion(JSON.stringify(plan)), completion(JSON.stringify(plan))]);
  enableMystery(mock, snapshot);
  const result = await mock.handler()(mysteryRequest());
  assert.equal(result.status, 502);
  assert.match((await result.json()).error, /separate non-player character/i);
  assert.equal(mock.context.mysteryCalls.some(call => call.name === "stage_story_mystery_case"), false);
  assert.equal(mock.context.mysteryCalls.at(-1).name, "release_story_mystery_generation");
});

test("mystery generation rejects invalid player assignments without saving", async () => {
  const {snapshot, plan} = mysteryFixture();
  plan.roles[0].slot = plan.roles[1].slot;
  const mock = service([moderation(), completion(JSON.stringify(plan)), completion(JSON.stringify(plan))]);
  enableMystery(mock, snapshot);
  const result = await mock.handler()(mysteryRequest());
  assert.equal(result.status, 502);
  assert.equal(mock.context.mysteryCalls.some(call => call.name === "stage_story_mystery_case"), false);
  assert.equal(mock.context.mysteryCalls.at(-1).name, "release_story_mystery_generation");
});

test("mystery generation gives the AI actionable feedback when it retries invalid slots", async () => {
  const {snapshot, plan} = mysteryFixture();
  const invalid = structuredClone(plan);
  invalid.roles[0].slot = invalid.roles[1].slot;
  const mock = service([moderation(), completion(JSON.stringify(invalid)),
    completion(JSON.stringify(plan)), moderation()]);
  enableMystery(mock, snapshot);
  const result = await mock.handler()(mysteryRequest());
  assert.equal(result.status, 200);
  const requests = mock.calls.filter(([url]) => String(url).endsWith("/chat/completions"));
  const retryPrompt = JSON.parse(requests[1][1].body).messages[1].content;
  assert.match(retryPrompt, /previous draft.*Use each listed numeric player slot exactly once/i);
});

test("mystery case quality failures are retried and an unapproved case is never staged", async () => {
  const {snapshot, plan} = mysteryFixture();
  const mock = service([moderation(), completion(JSON.stringify(plan)), completion(JSON.stringify(plan))]);
  enableMystery(mock, snapshot);
  vm.runInNewContext('reviewMysteryCase = async () => ["culprit", "evidence"];', mock.context);
  const result = await mock.handler()(mysteryRequest());
  assert.equal(result.status, 502);
  assert.match((await result.json()).error, /culprit, evidence/);
  assert.equal(mock.context.mysteryCalls.some(call => call.name === "stage_story_mystery_case"), false);
  assert.equal(mock.context.mysteryCalls.at(-1).name, "release_story_mystery_generation");
  const completions = mock.calls.filter(([url]) => String(url).endsWith("/chat/completions"));
  assert.equal(completions.length, 2);
  assert.match(JSON.parse(completions[1][1].body).messages[1].content, /culprit, evidence/);
});

test("mystery case review checks private details and a corrected case can be staged", async () => {
  const {snapshot, plan} = mysteryFixture();
  const corrected = structuredClone(plan);
  corrected.roles[0].secret = "I caused the incident because of my motive.";
  const mock = service([moderation(), completion(JSON.stringify(plan)),
    completion(JSON.stringify({approved: false, issues: ["culprit"]})),
    completion(JSON.stringify(corrected)), completion(JSON.stringify({approved: true, issues: []})), moderation()]);
  const reviewer = vm.runInNewContext("reviewMysteryCase", mock.context);
  enableMystery(mock, snapshot);
  mock.context.reviewMysteryCase = reviewer;
  assert.equal((await mock.handler()(mysteryRequest())).status, 200);
  const calls = mock.calls.filter(([url]) => String(url).endsWith("/chat/completions"));
  const reviewPrompt = JSON.parse(calls[1][1].body).messages[1].content;
  assert.match(reviewPrompt, /Secret 1 personnel/);
  assert.match(reviewPrompt, /what|how and why/i);
  assert.match(reviewPrompt, /roles are in that same slot order/i);
  assert.match(reviewPrompt, /invented name or alias/i);
  assert.match(reviewPrompt, /victim.*non-player victim/i);
  assert.match(JSON.parse(calls[2][1].body).messages[1].content, /culprit/);
  assert.equal(mock.context.mysteryCalls.find(call => call.name === "stage_story_mystery_case")
    .args.p_plan.roles[1].secret, corrected.roles[0].secret);
});

test("mystery quality reviewer rejects malformed verdicts and accepts known issues", async () => {
  const mock = service([]);
  const review = vm.runInNewContext("reviewMysteryContent", mock.context);
  mock.context.verdict = {approved: false, issues: ["privacy"]};
  vm.runInNewContext('generateJson = async () => verdict;', mock.context);
  assert.deepEqual(Array.from(await review("Review", ["privacy"], "children", "test")), ["privacy"]);
  for (const verdict of [
    {approved: true, issues: ["privacy"]},
    {approved: false, issues: []},
    {approved: false, issues: ["unexpected"]},
    {approved: false, issues: ["privacy", "privacy"]},
    {},
  ]) {
    mock.context.verdict = verdict;
    await assert.rejects(review("Review", ["privacy"], "children", "test"), /quality check returned an invalid result/);
  }
});

test("mystery generation retries database-incompatible text without rejecting valid emoji", async () => {
  const {snapshot, plan} = mysteryFixture();
  const invalid = structuredClone(plan);
  invalid.roles[0].secret = "A broken \u0000 clue";
  plan.roles[0].secret = "A hidden lantern 🔎";
  const mock = service([moderation(), completion(JSON.stringify(invalid)),
    completion(JSON.stringify(plan)), moderation()]);
  enableMystery(mock, snapshot);
  assert.equal((await mock.handler()(mysteryRequest())).status, 200);
  assert.equal(mock.context.mysteryCalls[1].args.p_plan.roles[1].secret, "A hidden lantern 🔎");
});

test("mystery safety checks fail closed and never stage blocked or unchecked cases", async () => {
  const {snapshot, plan} = mysteryFixture();
  for (const safety of [
    Response.json({results: [{flagged: true, categories: {violence: true}}]}),
    new Response("unavailable", {status: 503}),
    Response.json({results: [{}]}),
  ]) {
    const mock = service([moderation(), completion(JSON.stringify(plan)), safety, safety.clone()]);
    enableMystery(mock, snapshot);
    const result = await mock.handler()(mysteryRequest());
    assert.ok([422, 502].includes(result.status));
    assert.equal(mock.context.mysteryCalls.some(call => call.name === "stage_story_mystery_case"), false);
    assert.equal(mock.context.mysteryCalls.at(-1).name, "release_story_mystery_generation");
  }
});

test("mystery safety screening checks later chunks before saving", async () => {
  const {snapshot, plan} = mysteryFixture(8, true, true);
  const blocked = Response.json({results: [{flagged: true, categories: {violence: true}}]});
  const mock = service([moderation(), completion(JSON.stringify(plan)), moderation(), blocked]);
  enableMystery(mock, snapshot);
  const result = await mock.handler()(mysteryRequest());
  assert.equal(result.status, 422);
  assert.equal(mock.context.mysteryCalls.some(call => call.name === "stage_story_mystery_case"), false);
  assert.equal(mock.context.mysteryCalls.at(-1).name, "release_story_mystery_generation");
});

test("mystery generation handles an existing lease and uncertain saves explicitly", async () => {
  const {snapshot, plan} = mysteryFixture();
  const busy = service([]);
  enableMystery(busy, null);
  assert.equal((await busy.handler()(mysteryRequest())).status, 409);
  assert.equal(busy.context.mysteryCalls.length, 1);
  assert.equal(busy.calls.length, 0);

  const uncertain = service([moderation(), completion(JSON.stringify(plan)), moderation()]);
  enableMystery(uncertain, snapshot);
  uncertain.context.mysteryStageFailure = true;
  const result = await uncertain.handler()(mysteryRequest());
  assert.equal(result.status, 502);
  assert.match((await result.json()).error, /may have been saved/);
  assert.equal(uncertain.context.mysteryCalls.at(-1).name, "release_story_mystery_generation");
});

test("AI timing logs contain only request diagnostics, not prompts or credentials", async () => {
  const mock = service([new Response("ok", {status: 200})]);
  const logs = [];
  mock.context.console.info = (...args) => logs.push(args);
  await mock.request("https://example.test", {body: "private story and key"}, "story generation", "challenge generation");
  assert.equal(logs.length, 1);
  assert.equal(logs[0][1].action, "challenge generation");
  assert.equal(logs[0][1].status, 200);
  assert.equal(typeof logs[0][1].duration_ms, "number");
  assert.doesNotMatch(JSON.stringify(logs), /private story|key/);
});

test("Story ideas accept 4,000 characters and send the entire idea to moderation", async () => {
  const concept = "x".repeat(3999) + "z";
  const participantNames = ["River", ...Array.from({length: 9}, (_, index) => `Player${index}`.padEnd(24, "x"))];
  const body = {
    action: "create", hero: "River", hero_gender: "girl", concept, audience: "children",
    participant_names: participantNames, tone: "wonder", chapter_count: 6,
    session_id: "11111111-1111-4111-8111-111111111111",
  };
  const mock = service([Response.json(true), moderation(), moderation()]);
  mock.context.chapterValue = {title: "Forest", scene: "A path", activity: "", choices: ["Left", "Right"]};
  vm.runInNewContext(`requireParent = async () => "parent-id";
    generateNextChapter = async () => chapterValue;
    reviewQualityContent = async () => [];
    generateChapterImages = async story => story;`, mock.context);
  const request = value => new Request("https://storybridge.test/story-ai", {
    method: "POST", body: JSON.stringify({...body, concept: value}),
  });
  assert.equal((await mock.handler()(request(concept))).status, 200);
  const sent = JSON.parse(mock.calls.find(call => String(call[0]).endsWith("/moderations"))[1].body).input;
  assert.equal(sent, "Story concept: " + concept + "\nPlayers: " + participantNames.join(", "));
  assert.equal((await mock.handler()(request(concept + "z"))).status, 400);
  assert.equal(mock.calls.length, 3);
});

test("Story moderation fails closed on unavailable, incomplete or invalid checks without recording an incident", async () => {
  const cases = [
    [new TypeError("offline")],
    [new Response("", {status: 503}), new Response("", {status: 503})],
    [new Response("not JSON")],
    [Response.json({results: []})],
    [Response.json({results: [{}, {}]})],
    [Response.json({results: [{flagged: "false"}]})],
    [Response.json({results: [{flagged: true}]})],
    [Response.json({results: [{flagged: true, categories: {violence: false}}]})],
    [Response.json({results: [{flagged: true, categories: {violence: true, hate: "false"}}]})],
  ];
  for (const responses of cases) {
    const mock = service(responses);
    mock.context.incidents = [];
    vm.runInNewContext("serviceRpc = async (name) => { incidents.push(name); };", mock.context);
    const screen = vm.runInNewContext("screenContent", mock.context);
    await assert.rejects(screen({text: "A garden", parentId: "owner", sessionId: null,
      stage: "story concept", audience: "children", countsTowardBan: true, hostFacing: true}),
    /safety check/i);
    assert.deepEqual(Array.from(mock.context.incidents), []);
  }
  const missing = service([]);
  missing.context.Deno.env.get = () => "";
  const moderate = vm.runInNewContext("moderateText", missing.context);
  await assert.rejects(moderate("A garden", "children"), /safety checks aren't configured/i);
  assert.equal(missing.calls.length, 0);

  const oversized = service([]);
  const check = vm.runInNewContext("moderateText", oversized.context);
  await assert.rejects(check(" ", "children"), /invalid.*content/i);
  await assert.rejects(check("x".repeat(8001), "children"), /oversized content/i);
  assert.equal(oversized.calls.length, 0);

  const maximum = service([moderation()]);
  const allowed = vm.runInNewContext("moderateText", maximum.context);
  await allowed("x".repeat(8000), "children");
  assert.equal(JSON.parse(maximum.calls[0][1].body).input.length, 8000);
});

test("Story creation stops before generating or returning unchecked content", async () => {
  const body = {
    action: "create", hero: "River", hero_gender: "girl", concept: "A forest", audience: "children",
    tone: "wonder", chapter_count: 6, session_id: "11111111-1111-4111-8111-111111111111",
  };
  for (const failedStage of ["concept", "chapter"]) {
    const mock = service(failedStage === "concept" ?
      [Response.json(true), Response.json({results: [{}]})] :
      [Response.json(true), moderation(), Response.json({results: [{}]})]);
    mock.context.generated = 0;
    mock.context.images = 0;
    vm.runInNewContext(`requireParent = async () => "parent-id";
      generateNextChapter = async () => { generated++; return {title: "Forest", scene: "A path", activity: "", choices: ["Left", "Right"]}; };
      reviewQualityContent = async () => [];
      generateChapterImages = async story => { images++; return story; };`, mock.context);
    const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
      method: "POST", body: JSON.stringify(body),
    }));
    assert.equal(result.status, 502);
    assert.match((await result.json()).error, /safety check/i);
    assert.equal(mock.context.generated, failedStage === "concept" ? 0 : 1);
    assert.equal(mock.context.images, 0);
  }
});

test("a rejected opening is not illustrated or returned to the host", async () => {
  const mock = service([]);
  mock.context.generated = 0;
  mock.context.images = 0;
  vm.runInNewContext(`requireParent = async () => "parent-id";
    serviceRpc = async name => name === "story_requires_plan" ? false : true;
    screenContent = async () => {};
    generateNextChapter = async () => { generated++; return {title:"Start",scene:"River explores.",activity:"Why?",choices:["Go","Wait"]}; };
    reviewQualityContent = async () => ["relevance"];
    generateChapterImages = async story => { images++; return story; };`, mock.context);
  const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST", body: JSON.stringify({action:"create", hero:"River", hero_gender:"girl",
      concept:"A forest", audience:"children", tone:"wonder", chapter_count:6,
      session_id:"11111111-1111-4111-8111-111111111111"}),
  }));
  assert.equal(result.status, 502);
  assert.match((await result.json()).error, /needs improvement: relevance/i);
  assert.equal(mock.context.generated, 2);
  assert.equal(mock.context.images, 0);
});

test("Story moderation keeps the existing adult category policy", async () => {
  const mock = service([
    Response.json({results: [{flagged: true, categories: {violence: true, "sexual/minors": false}}]}),
    Response.json({results: [{flagged: true, categories: {violence: true, "sexual/minors": true}}]}),
  ]);
  const moderate = vm.runInNewContext("moderateText", mock.context);
  assert.deepEqual(Array.from(await moderate("A fictional scene", "adult")), []);
  assert.deepEqual(Array.from(await moderate("A fictional scene", "adult")), ["sexual/minors"]);
});

test("Story create checks authoritative eligibility before any moderation or generation request", async () => {
  const body = {
    action: "create", hero: "River", hero_gender: "girl", concept: "A forest", audience: "children",
    tone: "wonder", chapter_count: 6, session_id: "11111111-1111-4111-8111-111111111111",
  };
  for (const eligible of [false, null]) {
    const mock = service([Response.json(eligible)]);
    vm.runInNewContext('requireParent = async () => "parent-id";', mock.context);
    const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
      method: "POST", body: JSON.stringify(body),
    }));
    assert.equal(result.status, eligible === false ? 409 : 502);
    assert.equal(mock.calls.length, 1);
    assert.match(String(mock.calls[0][0]), /rpc\/story_can_generate$/);
  }
  const mock = service([Response.json(true)]);
  mock.context.chapterValue = { title: "Forest", scene: "A path", activity: "", choices: ["Left", "Right"] };
  vm.runInNewContext(`requireParent = async () => "parent-id";
    screenContent = async () => {};
    generateNextChapter = async () => chapterValue;
    reviewQualityContent = async () => [];
    generateChapterImages = async story => story;`, mock.context);
  const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST", body: JSON.stringify(body),
  }));
  assert.equal(result.status, 200);
  assert.equal((await result.json()).generated_story.chapters[0].title, "Forest");
});

test("legacy adventures above 20 chapters can regenerate their opening", async () => {
  const mock = service([Response.json(true)]);
  vm.runInNewContext(`requireParent = async () => "parent-id";
    screenContent = async () => {};
    generateNextChapter = async prompt => {
      globalThis.legacyPrompt = prompt;
      return {title:"Forest",scene:"A path",activity:"Why?",choices:["Left","Right"]};
    };
    reviewQualityContent = async () => [];
    generateChapterImages = async story => story;`, mock.context);
  const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST", body: JSON.stringify({action:"create", hero:"River", hero_gender:"girl",
      concept:"A forest", audience:"children", tone:"wonder", chapter_count:21,
      session_id:"11111111-1111-4111-8111-111111111111"}),
  }));
  assert.equal(result.status, 200);
  assert.match(mock.context.legacyPrompt, /21.chapter adventure/);
});

test("story plan generation screens inputs and stages the private plan with its claim", async () => {
  const mock = service([]);
  const prepare = vm.runInNewContext("prepareStoryPlan", mock.context);
  mock.context.operations = [];
  mock.context.snapshot = {concept:"Find the moonstone", audience:"children", difficulty:"medium",
    story_language:"en", tone:"wonder", chapter_count:3, personalized_ending:false,
    participants:[{name:"Mia",gender:"girl",strength:"kindness",item:"compass"}]};
  vm.runInNewContext(`
    serviceRpc = async (name, args) => {
      operations.push({name, args});
      if (name === "claim_story_plan") return snapshot;
      if (name === "stage_story_plan") return "22222222-2222-4222-8222-222222222222";
      throw new Error("Unexpected RPC " + name);
    };
    screenContent = async options => operations.push({name:"screen", options});
    generateJson = async prompt => { operations.push({name:"generate", prompt}); return {plan:"A flexible private plan"}; };
  `, mock.context);
  const revision = await prepare("owner", "session", null, null);
  assert.equal(revision, "22222222-2222-4222-8222-222222222222");
  assert.deepEqual(Array.from(mock.context.operations, op => op.name),
    ["claim_story_plan","screen","generate","screen","stage_story_plan"]);
  assert.match(mock.context.operations[2].prompt, /Find the moonstone/);
  assert.match(mock.context.operations[2].prompt, /compass/);
  assert.equal(mock.context.operations[4].args.p_plan, "A flexible private plan");
  assert.equal(mock.context.operations[4].args.p_generation_id, mock.context.operations[0].args.p_generation_id);
});

test("planned openings require matching approved inputs and include the plan in the prompt", async () => {
  const mock = service([]);
  mock.context.snapshot = {concept:"Find the moonstone", audience:"children", difficulty:"medium",
    story_language:"en", tone:"wonder", chapter_count:3, personalized_ending:false,
    participants:[{name:"Mia",gender:"girl"}]};
  mock.context.captured = "";
  vm.runInNewContext(`
    requireParent = async () => "owner";
    serviceRpc = async name => name === "story_can_generate" || name === "story_requires_plan" ? true :
      name === "get_approved_story_plan" ? {plan:"A friendly dragon needs help",snapshot} : null;
    screenContent = async () => {};
    generateReviewedStoryOpening = async prompt => {
      captured = prompt;
      return {title:"Start",scene:"Mia meets a dragon.",activity:"Why?",choices:["Go","Wait"]};
    };
    generateChapterImages = async story => story;
  `, mock.context);
  const body = {action:"create", session_id:"11111111-1111-4111-8111-111111111111",
    hero:"Mia", hero_gender:"girl", concept:"Find the moonstone", audience:"children",
    difficulty:"medium", story_language:"en", tone:"wonder", chapter_count:3};
  const request = values => new Request("https://storybridge.test/story-ai", {
    method:"POST", body:JSON.stringify({...body,...values})
  });
  assert.equal((await mock.handler()(request({}))).status, 200);
  assert.match(mock.context.captured, /A friendly dragon needs help/);
  mock.context.captured = "";
  const changed = await mock.handler()(request({concept:"A different adventure"}));
  assert.equal(changed.status, 409);
  assert.match((await changed.json()).error, /changed after its plan was approved/i);
  assert.equal(mock.context.captured, "");
});

test("edited plans are screened and the claim is released if screening fails", async () => {
  const mock = service([]);
  const prepare = vm.runInNewContext("prepareStoryPlan", mock.context);
  mock.context.operations = [];
  mock.context.snapshot = {concept:"A forest", audience:"children", difficulty:"medium",
    story_language:"en", tone:"wonder", chapter_count:3, personalized_ending:false,
    participants:[{name:"Mia",gender:"girl"}]};
  vm.runInNewContext(`
    serviceRpc = async (name, args) => {
      operations.push({name,args});
      return name === "claim_story_plan" ? snapshot : true;
    };
    screenContent = async options => {
      if (options.stage === "story plan edit") throw new Error("Edit rejected");
    };
  `, mock.context);
  await assert.rejects(prepare("owner", "session", "Edited plan", "revision"), /Edit rejected/);
  assert.deepEqual(Array.from(mock.context.operations, op => op.name), ["claim_story_plan","release_story_plan"]);
  assert.equal(mock.context.operations[0].args.p_expected_revision, "revision");
});

test("service-role Story lookups apply the inactivity deadline before retrieving private artwork", async () => {
  const mock = service([Response.json([])]);
  vm.runInNewContext('requireParent = async () => "parent-id";', mock.context);
  const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST", body: JSON.stringify({
      action: "story_image", session_id: "11111111-1111-4111-8111-111111111111", chapter: 0,
    }),
  }));
  assert.equal(result.status, 404);
  assert.equal(mock.calls.length, 1);
  const cutoff = new URL(mock.calls[0][0]).searchParams.get("last_activity_at");
  assert.ok(cutoff.startsWith("gt."));
  assert.ok(Math.abs(Date.parse(cutoff.slice(3)) - (Date.now() - 2 * 60 * 60 * 1000)) < 1000);
});

test("story illustrations require the owning host and the saved current chapter", async () => {
  const owner = "parent-id";
  const sessionId = "11111111-1111-4111-8111-111111111111";
  const imagePath = createHash("sha256").update(owner).digest("hex") + "/" + sessionId +
    "/22222222-2222-4222-8222-222222222222/chapter-1.jpg";
  const session = {id: sessionId, parent_id: owner, chapter: 0, ended: false,
    generated_story: {chapters: [{image_path: imagePath}]}};
  const mock = service([Response.json([session]), new Response("jpeg")]);
  vm.runInNewContext('requireParent = async () => "parent-id"', mock.context);
  const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST", body: JSON.stringify({action: "story_image", session_id: sessionId, chapter: 0})
  }));
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("content-type"), "application/octet-stream");
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.match(String(mock.calls[0][0]), /parent_id=eq\.parent-id/);
  assert.match(String(mock.calls[1][0]), /\/object\/authenticated\/story-art\//);
});

test("story illustration requests reject other owners and paths", async () => {
  const sessionId = "11111111-1111-4111-8111-111111111111";
  const foreignPath = "a".repeat(64) + "/" + sessionId +
    "/22222222-2222-4222-8222-222222222222/chapter-1.jpg";
  for (const session of [
    {id: sessionId, parent_id: "other-parent", chapter: 0, ended: false, generated_story: {chapters: []}},
    {id: sessionId, parent_id: "parent-id", chapter: 0, ended: false, generated_story: {chapters: [{image_path: foreignPath}]}}
  ]) {
    const mock = service([Response.json([session])]);
    vm.runInNewContext('requireParent = async () => "parent-id"', mock.context);
    const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
      method: "POST", body: JSON.stringify({action: "story_image", session_id: sessionId, chapter: 0})
    }));
    assert.ok([403, 404].includes(result.status));
    assert.equal(mock.calls.length, 1);
  }
});

test("player illustration requests require an active player connection", async () => {
  const mock = service([]);
  const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST", body: JSON.stringify({action: "story_image", token: "invalid", connection: "invalid", chapter: 0})
  }));
  assert.equal(result.status, 400);
  assert.equal(mock.calls.length, 0);
});

test("a connected player can load their current illustration", async () => {
  const sessionId = "11111111-1111-4111-8111-111111111111";
  const imagePath = createHash("sha256").update("parent-id").digest("hex") + "/" + sessionId +
    "/22222222-2222-4222-8222-222222222222/chapter-1.jpg";
  const mock = service([new Response("jpeg")]);
  mock.context.testSession = {id: sessionId, parent_id: "parent-id", chapter: 0, ended: false,
    generated_story: {chapters: [{image_path: imagePath}]}};
  vm.runInNewContext('verifyPlayerConnection = async (token, connection) => { if (token !== "player" || connection !== "active") throw new Error("bad connection"); }; getSession = async () => ({session: testSession});', mock.context);
  const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST", body: JSON.stringify({action: "story_image", token: "player", connection: "active", chapter: 0})
  }));
  assert.equal(result.status, 200);
  assert.match(String(mock.calls[0][0]), /\/object\/authenticated\/story-art\//);
});

test("scheduled cleanup rejects missing or incorrect secrets before database access", async () => {
  for (const supplied of ["", "b".repeat(64)]) {
    const mock = service([]);
    const env = mock.context.Deno.env.get;
    mock.context.Deno.env.get = key => key === "SCHEDULED_CLEANUP_SECRET" ? "a".repeat(64) : env(key);
    const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
      method: "POST", headers: {"x-storybridge-cleanup-secret": supplied},
      body: JSON.stringify({action: "scheduled_cleanup"})
    }));
    assert.equal(result.status, 403);
    assert.equal(mock.calls.length, 0);
  }
});

test("scheduled cleanup removes only validated queued images and then acknowledges them", async () => {
  const parent = "parent-id";
  const sessionId = "11111111-1111-4111-8111-111111111111";
  const imagePath = createHash("sha256").update(parent).digest("hex") + "/" + sessionId +
    "/22222222-2222-4222-8222-222222222222/chapter-1.jpg";
  const mock = service([Response.json(null), Response.json([{session_id: sessionId, parent_id: parent, paths: [imagePath]}]),
    Response.json([]), Response.json(null)]);
  const env = mock.context.Deno.env.get;
  mock.context.Deno.env.get = key => key === "SCHEDULED_CLEANUP_SECRET" ? "a".repeat(64) : env(key);
  const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST", headers: {"x-storybridge-cleanup-secret": "a".repeat(64)},
    body: JSON.stringify({action: "scheduled_cleanup"})
  }));
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), {removed: 1});
  assert.match(String(mock.calls[0][0]), /run_scheduled_adventure_cleanup$/);
  assert.match(String(mock.calls[1][0]), /claim_scheduled_adventure_images$/);
  assert.equal(mock.calls[2][1].method, "DELETE");
  assert.deepEqual(JSON.parse(mock.calls[3][1].body).p_paths, [imagePath]);
});

test("scheduled cleanup leaves failed illustration deletions queued", async () => {
  const parent = "parent-id";
  const sessionId = "11111111-1111-4111-8111-111111111111";
  const imagePath = createHash("sha256").update(parent).digest("hex") + "/" + sessionId +
    "/22222222-2222-4222-8222-222222222222/chapter-1.jpg";
  const mock = service([Response.json(null), Response.json([{session_id: sessionId, parent_id: parent, paths: [imagePath]}]),
    new Response("failed", {status: 500})]);
  const env = mock.context.Deno.env.get;
  mock.context.Deno.env.get = key => key === "SCHEDULED_CLEANUP_SECRET" ? "a".repeat(64) : env(key);
  const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST", headers: {"x-storybridge-cleanup-secret": "a".repeat(64)},
    body: JSON.stringify({action: "scheduled_cleanup"})
  }));
  assert.equal(result.status, 502);
  assert.equal(mock.calls.length, 3);
});

test("scheduled cleanup never deletes a path belonging to another adventure", async () => {
  const sessionId = "11111111-1111-4111-8111-111111111111";
  const otherPath = "a".repeat(64) + "/" + sessionId +
    "/22222222-2222-4222-8222-222222222222/chapter-1.jpg";
  const mock = service([Response.json(null), Response.json([{session_id: sessionId, parent_id: "parent-id", paths: [otherPath]}])]);
  const env = mock.context.Deno.env.get;
  mock.context.Deno.env.get = key => key === "SCHEDULED_CLEANUP_SECRET" ? "a".repeat(64) : env(key);
  const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST", headers: {"x-storybridge-cleanup-secret": "a".repeat(64)},
    body: JSON.stringify({action: "scheduled_cleanup"})
  }));
  assert.equal(result.status, 502);
  assert.equal(mock.calls.length, 2);
});

test("site reviews reject unsigned submissions before saving", async () => {
  const mock = service([]);
  const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({action: "submit_site_review", first_name: "Mia", last_initial: "B",
      rating: 5, comment: "A lovely adventure."})
  }));
  assert.equal(result.status, 401);
  assert.equal(mock.calls.length, 0);
});

test("signed-in reviews are saved privately and emailed to the administrator", async () => {
  const mock = service([Response.json({id: "review-id"}), Response.json({id: "email-id"}), Response.json(null)]);
  const env = mock.context.Deno.env.get;
  mock.context.Deno.env.get = key => key === "RESEND_API_KEY" ? "test-email-key" : env(key);
  vm.runInNewContext('requireParent = async () => "author-id"', mock.context);
  const request = new Request("https://storybridge.test/story-ai", {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({action: "submit_site_review", first_name: "Mia", last_initial: "b",
      rating: 5, comment: "A lovely adventure."})
  });
  const result = await mock.handler()(request);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), {saved: true, email_sent: true});
  assert.match(mock.calls[0][0], /submit_site_review$/);
  assert.equal(JSON.parse(mock.calls[0][1].body).p_author_id, "author-id");
  assert.equal(mock.calls[1][0], "https://api.resend.com/emails");
  const email = JSON.parse(mock.calls[1][1].body);
  assert.deepEqual(email.to, ["admin.storybridge@gmail.com"]);
  assert.match(email.text, /Mia B\. - Host Review.*5\/5/);
  assert.match(email.text, /A lovely adventure/);
  assert.match(mock.calls[2][0], /mark_site_review_emailed$/);
});

test("review email failure is reported without losing the saved review", async () => {
  const mock = service([Response.json({id: "review-id"}), new Response("unavailable", {status: 503})]);
  const env = mock.context.Deno.env.get;
  mock.context.Deno.env.get = key => key === "RESEND_API_KEY" ? "test-email-key" : env(key);
  vm.runInNewContext('requireParent = async () => "author-id"', mock.context);
  const submit = vm.runInNewContext("submitSiteReview", mock.context);
  const result = await submit(new Request("https://storybridge.test"), {
    first_name: "Mia", last_initial: "B", rating: 4, comment: "Enjoyed it."
  });
  assert.equal(result.saved, true);
  assert.equal(result.email_sent, false);
  assert.equal(mock.calls.length, 2);
});

test("reviews require a valid name, initial and rating before saving", async () => {
  const mock = service([]);
  vm.runInNewContext('requireParent = async () => "author-id"', mock.context);
  const submit = vm.runInNewContext("submitSiteReview", mock.context);
  await assert.rejects(submit(new Request("https://storybridge.test"), {
    first_name: "Mia", last_initial: "Brown", rating: 5, comment: "Great"
  }), /Last initial/);
  await assert.rejects(submit(new Request("https://storybridge.test"), {
    first_name: "Mia", last_initial: "B", rating: 0, comment: "Great"
  }), /rating/);
  assert.equal(mock.calls.length, 0);
});

test("review rate limits are reported without attempting email", async () => {
  const mock = service([Response.json({message: "Please wait an hour before submitting another review"}, {status: 400})]);
  vm.runInNewContext('requireParent = async () => "author-id"', mock.context);
  const submit = vm.runInNewContext("submitSiteReview", mock.context);
  await assert.rejects(submit(new Request("https://storybridge.test"), {
    first_name: "Mia", last_initial: "B", rating: 5, comment: "Great"
  }), error => error.status === 429 && /wait an hour/.test(error.message));
  assert.equal(mock.calls.length, 1);
});

test("private feedback emails the verified account address without storing its text", async () => {
  const mock = service([Response.json({id: "email-id"})]);
  const env = mock.context.Deno.env.get;
  mock.context.Deno.env.get = key => key === "RESEND_API_KEY" ? "test-email-key" : env(key);
  vm.runInNewContext(`
    requireParent = async () => "author-id";
    hostEmail = async () => "verified@example.test";
    serviceRpc = async (name, args) => { feedbackClaim = {name, args}; return true; };
  `, mock.context);
  const result = await vm.runInNewContext("submitSiteFeedback", mock.context)(
    new Request("https://storybridge.test"), {first_name: "Mia", last_initial: "B", comment: "A private suggestion", email: "spoofed@example.test"});
  assert.equal(result.sent, true);
  assert.equal(mock.context.feedbackClaim.name, "claim_site_feedback");
  assert.equal(mock.context.feedbackClaim.args.p_author_id, "author-id");
  assert.equal(Object.keys(mock.context.feedbackClaim.args).length, 1);
  const email = JSON.parse(mock.calls[0][1].body);
  assert.deepEqual(email.to, ["admin.storybridge@gmail.com"]);
  assert.match(email.text, /verified@example\.test/);
  assert.match(email.text, /Mia B\. - Host Feedback/);
  assert.match(email.text, /A private suggestion/);
  assert.doesNotMatch(email.text, /spoofed/);
});

test("private feedback rejects unsigned, throttled and failed email requests", async () => {
  const unsigned = service([]);
  const response = await unsigned.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({action: "submit_site_feedback", comment: "A suggestion"})
  }));
  assert.equal(response.status, 401);
  assert.equal(unsigned.calls.length, 0);

  const mock = service([new Response(null, {status: 503})]);
  const env = mock.context.Deno.env.get;
  mock.context.Deno.env.get = key => key === "RESEND_API_KEY" ? "test-email-key" : env(key);
  vm.runInNewContext(`
    requireParent = async () => "author-id";
    hostEmail = async () => "verified@example.test";
    serviceRpc = async () => false;
  `, mock.context);
  const submit = vm.runInNewContext("submitSiteFeedback", mock.context);
  await assert.rejects(submit(new Request("https://storybridge.test"), {first_name: "Mia", last_initial: "B", comment: "Hello"}),
    error => error.status === 429);
  assert.equal(mock.calls.length, 0);
  vm.runInNewContext("serviceRpc = async () => true", mock.context);
  await assert.rejects(submit(new Request("https://storybridge.test"), {first_name: "Mia", last_initial: "B", comment: "Hello"}),
    /delivery couldn't be confirmed/);
});

test("stale clients cannot submit player website reviews or written feedback", async () => {
  const mock = service([]);
  for (const action of ["submit_player_site_review", "submit_player_site_feedback"]) {
    const body = {action, token: "a".repeat(64), connection: "b".repeat(64),
      age_16_confirmed: true, rating: 5, comment: "Fun"};
    const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)
    }));
    assert.equal(result.status, 403);
    assert.match((await result.json()).error, /currently unavailable/i);
  }
  assert.equal(mock.calls.length, 0);
});

test("reapplying review SQL keeps player submission functions unavailable", () => {
  const sql = fs.readFileSync(path.join(__dirname, "..", "supabase", "site-reviews.sql"), "utf8");
  for (const [name, signature] of [
    ["claim_player_site_feedback", "text, text"],
    ["submit_player_site_review", "text, text, integer, text"]
  ]) {
    const body = sql.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\$\\$;`, "i"));
    assert.ok(body);
    assert.match(body[0], /return (?:jsonb_build_object\('status', )?'unavailable'/i);
    assert.doesNotMatch(body[0], /\b(insert|update|delete)\b/i);
    assert.ok(sql.includes(`revoke all on function public.${name}(${signature}) from public, anon, authenticated, service_role;`));
    assert.ok(!sql.includes(`grant execute on function public.${name}(`));
  }
});

test("cloud narration rejects invalid player links before any provider request", async () => {
  const mock = service([]);
  const handler = mock.handler();
  const result = await handler(new Request("https://storybridge.test/story-ai", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({
      action: "narration_session", token: "invalid", connection: "invalid",
      sdp: "v=0\r\no=- offer", text: "Bonjour."
    })
  }));
  assert.equal(result.status, 400);
  assert.equal(mock.calls.length, 0);
});

test("cloud narration sessions require the active player connection and use saved story language", async () => {
  const sessionId = "22222222-2222-4222-8222-222222222222";
  const session = {
    id: sessionId,
    parent_id: "33333333-3333-4333-8333-333333333333",
    child_token_hash: "a".repeat(64),
    hero: "Mia",
    hero_gender: "girl",
    choice_override: false,
    challenge: null,
    challenge_solved: false,
    concept: "A forest adventure",
    audience: "children",
    difficulty: "medium",
    story_language: "fr",
    discussion_notes: {},
    discussion_complete: true,
    tone: "wonder",
    chapter_count: 1,
    chapter: 0,
    participant_count: 1,
    turn_order: [0],
    turn_position: 0,
    last_choice_index: null,
    dice_chapters: [],
    started: true,
    paused: false,
    image_safety_paused: false,
    remaining_seconds: 180,
    choice_unlock_remaining: null,
    timer_updated_at: null,
    ended: false,
    generated_story: {},
    personalized_ending: false,
    character_setup: false
  };
  const mock = service([
    new Response(null, {status: 204}),
    Response.json([{session_id: sessionId, slot: 0}]),
    Response.json([session]),
    Response.json([{slot: 0, label: "Mia", gender: "girl"}]),
    new Response(null, {status: 204}),
    new Response("v=0\r\no=- answer", {status: 201})
  ]);
  const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({
      action: "narration_session", token: "a".repeat(64), connection: "b".repeat(64),
      sdp: "v=0\r\no=- offer\r\n", text: "Bonjour, Mia."
    })
  }));
  assert.equal(result.status, 200);
  assert.equal((await result.json()).sdp, "v=0\r\no=- answer");
  assert.match(mock.calls[0][0], /rpc\/lock_player_connection$/);
  assert.match(mock.calls[4][0], /rpc\/claim_player_narration$/);
  const realtimeForm = mock.calls[5][1].body;
  assert.equal(realtimeForm.get("sdp"), "v=0\r\no=- offer\r\n");
  assert.match(JSON.parse(realtimeForm.get("session")).instructions, /French/);
});

test("the narration database limit is surfaced as a throttled request", async () => {
  const mock = service([new Response(JSON.stringify({message: "Narration rate limit reached"}), {status: 400})]);
  await assert.rejects(mock.claimNarration("a".repeat(64), "b".repeat(64)), error =>
    error.status === 429 && /too often/.test(error.message));
  assert.equal(mock.calls.length, 1);
  assert.match(mock.calls[0][0], /rpc\/claim_player_narration$/);
});

test("cloud narration creates a Realtime audio session for the saved story language", async () => {
  const mock = service([new Response("v=0\r\no=- answer", {status: 201})]);
  const answer = await mock.narrationAnswer("v=0\r\no=- offer", "mi");
  assert.equal(answer, "v=0\r\no=- answer");
  assert.equal(mock.calls[0][0], "https://api.openai.com/v1/realtime/calls");
  const form = mock.calls[0][1].body;
  assert.equal(form.get("sdp"), "v=0\r\no=- offer");
  const session = JSON.parse(form.get("session"));
  assert.equal(session.model, "gpt-realtime-2.1-mini");
  assert.deepEqual(session.output_modalities, ["audio"]);
  assert.equal(session.max_output_tokens, 4096);
  assert.equal(Object.hasOwn(session, "max_response_output_tokens"), false);
  assert.match(session.instructions, /te reo Māori/);
  assert.equal(session.audio.output.voice, "marin");
  assert.equal(session.audio.output.speed, 0.9);
  assert.match(session.instructions, /natural pauses/);
});

test("cloud narration reports provider throttling without retrying a billable request", async () => {
  const mock = service([failure(429, "rate_limit_exceeded")]);
  await assert.rejects(mock.narrationAnswer("v=0\r\no=- offer", "fr"), /temporarily busy/);
  assert.equal(mock.calls.length, 1);
});

test("Vietnamese chapters retain sentence-aligned English translations", async () => {
  const mock = service([]);
  mock.context.translation = {
    title: "The forest",
    sentences: [
      {source: "Mia đi vào rừng.", translation: "Mia enters the forest."},
      {source: "Cô thấy một con rồng.", translation: "She sees a dragon."}
    ],
    activity: "What do you think?",
    choices: ["Go forward", "Wait"]
  };
  vm.runInNewContext("generateJson = async () => translation", mock.context);
  const translate = vm.runInNewContext("translateChapter", mock.context);
  const chapter = {title: "Khu rừng", scene: "Mia đi vào rừng. Cô thấy một con rồng.",
    activity: "Bạn nghĩ gì?", choices: ["Đi tiếp", "Chờ"]};
  const translated = await translate(chapter, "children");
  assert.equal(translated.english.sentences[1].translation, "She sees a dragon.");
  assert.equal(translated.english.choices[0], "Go forward");
  const validateStory = vm.runInNewContext("validateStory", mock.context);
  const saved = validateStory({chapters: [translated], choice_history: []}, 2, 1);
  assert.equal(saved.chapters[0].english.title, "The forest");
  mock.context.translation.sentences.pop();
  await assert.rejects(translate(chapter, "children"), /after 3 automatic attempts/);
});

test("incomplete chapter translations retry the same chapter in every non-English language", async () => {
  const languages = [
    {code: "vi", name: "Vietnamese", scene: "Mia đi vào rừng."},
    {code: "mi", name: "te reo Māori", scene: "Ka haere a Mia ki te ngahere."},
    {code: "fr", name: "French", scene: "Mia entre dans la forêt."},
    {code: "es", name: "Spanish", scene: "Mia entra en el bosque."},
    {code: "it", name: "Italian", scene: "Mia entra nella foresta."}
  ];
  for (const language of languages) {
    const choices = ["Uno", "Dos", "Tres", "Cuatro", "Cinco", "Seis"];
    const chapter = {title: "Bosque", scene: language.scene, activity: "¿Por qué?", choices};
    const english = {title: "Forest", activity: "Why?", choices: ["One", "Two", "Three", "Four", "Five", "Six"],
      sentences: [{source: chapter.scene, translation: "Mia enters the forest."}]};
    const mock = service([completion(JSON.stringify(chapter)),
      completion(JSON.stringify({...english, choices: english.choices.slice(0, 5)})),
      completion(JSON.stringify(english))]);
    const generated = await mock.chapter("Create a story.", ["Mia"], "children", 6, language.code);
    assert.equal(generated.scene, language.scene);
    assert.equal(generated.english.choices.length, 6);
    assert.equal(mock.calls.length, 3);
    for (const call of mock.calls.slice(1)) {
      const request = JSON.parse(call[1].body);
      assert.match(request.messages[1].content, new RegExp(`Translate this ${language.name} story`));
      assert.match(request.messages[1].content, /exactly 6 translated strings/);
      assert.ok(request.messages[1].content.includes(JSON.stringify(chapter)));
    }
  }
});

test("translation retries stop after three invalid responses without regenerating the chapter", async () => {
  const chapter = {title: "Khu rừng", scene: "Mia đi vào rừng.", activity: "Bạn nghĩ gì?",
    choices: ["Đi tiếp", "Chờ"]};
  const incomplete = {title: "Forest", activity: "Why?", choices: ["Go"], sentences: []};
  const mock = service([completion(JSON.stringify(chapter)), ...Array.from({length: 3},
    () => completion(JSON.stringify(incomplete)))]);
  await assert.rejects(mock.chapter("Create a story.", ["Mia"], "children", 2, "vi"),
    error => error.status === 502 && /after 3 automatic attempts/.test(error.message));
  assert.equal(mock.calls.length, 4);
});

test("translation retry preserves a chapter after a sentence alignment error", async () => {
  const chapter = {title: "Khu rừng", scene: "Mia đi vào rừng. Cô thấy một con rồng.",
    activity: "Bạn nghĩ gì?", choices: ["Đi tiếp", "Chờ"]};
  const english = {title: "Forest", activity: "What do you think?", choices: ["Go on", "Wait"],
    sentences: [{source: "Mia đi vào rừng.", translation: "Mia enters the forest."},
      {source: "Cô thấy một con rồng.", translation: "She sees a dragon."}]};
  const mock = service([completion(JSON.stringify(chapter)),
    completion(JSON.stringify({...english, sentences: []})),
    completion(JSON.stringify({...english, sentences: english.sentences.slice(0, 1)})),
    completion(JSON.stringify(english))]);
  const generated = await mock.chapter("Create a story.", ["Mia"], "children", 2, "vi");
  assert.equal(generated.english.sentences.length, 2);
  assert.equal(mock.calls.length, 4);
});

test("non-retryable provider errors do not trigger additional translation attempts", async () => {
  const chapter = {title: "Khu rừng", scene: "Mia đi vào rừng.", activity: "Bạn nghĩ gì?",
    choices: ["Đi tiếp", "Chờ"]};
  const mock = service([completion(JSON.stringify(chapter)), failure(401, "invalid_api_key")]);
  await assert.rejects(mock.chapter("Create a story.", ["Mia"], "children", 2, "vi"),
    /AI story service couldn't complete/);
  assert.equal(mock.calls.length, 2);
});

test("Vietnamese generation requests Vietnamese and returns paired English", async () => {
  const chapter = {title: "Khu rừng", scene: "Mia đi vào rừng.", activity: "Bạn nghĩ gì?",
    choices: ["Đi tiếp", "Chờ"]};
  const english = {title: "The forest", sentences: [{source: "Mia đi vào rừng.",
    translation: "Mia enters the forest."}], activity: "What do you think?", choices: ["Go on", "Wait"]};
  const mock = service([completion(JSON.stringify(chapter)), completion(JSON.stringify(english))]);
  const generated = await mock.chapter("Create a story.", ["Mia"], "children", 2, "vi");
  assert.equal(generated.english.sentences[0].translation, "Mia enters the forest.");
  assert.match(JSON.parse(mock.calls[0][1].body).messages[1].content, /in Vietnamese/);
});

test("te reo Māori generation requests Māori and keeps English sentences aligned", async () => {
  const chapter = {title: "Te ngahere", scene: "Ka haere a Mia ki te ngahere.", activity: "He aha tō whakaaro?",
    choices: ["Haere tonu", "Tatari"]};
  const english = {title: "The forest", sentences: [{source: chapter.scene,
    translation: "Mia goes into the forest."}], activity: "What do you think?", choices: ["Go on", "Wait"]};
  const mock = service([completion(JSON.stringify(chapter)), completion(JSON.stringify(english))]);
  const generated = await mock.chapter("Create a story.", ["Mia"], "children", 2, "mi");
  assert.equal(generated.english.sentences[0].translation, "Mia goes into the forest.");
  assert.match(JSON.parse(mock.calls[0][1].body).messages[1].content, /te reo Māori/);
  assert.match(JSON.parse(mock.calls[1][1].body).messages[1].content, /te reo Māori/);
});

test("French, Spanish, and Italian chapters request the chosen language and keep English translations", async () => {
  const isStoryLanguage = vm.runInNewContext("isStoryLanguage", service([]).context);
  const languages = [
    {code: "fr", name: "French", title: "La forêt", scene: "Mia entre dans la forêt.", activity: "Que remarques-tu?", choices: ["Avancer", "Attendre"]},
    {code: "es", name: "Spanish", title: "El bosque", scene: "Mia entra en el bosque.", activity: "¿Qué observas?", choices: ["Avanzar", "Esperar"]},
    {code: "it", name: "Italian", title: "La foresta", scene: "Mia entra nella foresta.", activity: "Che cosa noti?", choices: ["Avanzare", "Aspettare"]}
  ];
  for (const language of languages) {
    assert.equal(isStoryLanguage(language.code), true);
    const chapter = {title: language.title, scene: language.scene, activity: language.activity, choices: language.choices};
    const english = {title: "The forest", sentences: [{source: language.scene, translation: "Mia enters the forest."}],
      activity: "What do you notice?", choices: ["Go on", "Wait"]};
    const mock = service([completion(JSON.stringify(chapter)), completion(JSON.stringify(english))]);
    const generated = await mock.chapter("Create a story.", ["Mia"], "children", 2, language.code);
    assert.equal(generated.english.sentences[0].translation, "Mia enters the forest.");
    assert.match(JSON.parse(mock.calls[0][1].body).messages[1].content, new RegExp(`in ${language.name}`));
  }
  assert.equal(isStoryLanguage("xx"), false);
});

test("copied choice translations are rechecked without changing valid shared words", async () => {
  const chapter = {title: "Te ngahere", scene: "Ka haere a Mia ki te ngahere.", activity: "He aha tō whakaaro?",
    choices: ["Haere tonu", "Mia"]};
  const english = {title: "The forest", sentences: [{source: chapter.scene, translation: "Mia goes into the forest."}],
    activity: "What do you think?", choices: ["Haere tonu", "Mia"]};
  const mock = service([completion(JSON.stringify(chapter)), completion(JSON.stringify(english)),
    completion(JSON.stringify({translations: ["Keep going", "Mia"]}))]);
  const generated = await mock.chapter("Create a story.", ["Mia"], "children", 2, "mi");
  assert.deepEqual(Array.from(generated.english.choices), ["Keep going", "Mia"]);
  const checkPrompt = JSON.parse(mock.calls[2][1].body).messages[1].content;
  assert.match(checkPrompt, /correct English/);
  assert.match(checkPrompt, /Haere tonu/);
});

test("copied Vietnamese and te reo Māori discussion prompts and chapter text are rechecked", async () => {
  for (const data of [
    {code: "vi", title: "Khu rừng", scene: "Mia đi vào rừng. Cô thấy một con rồng.",
      sentences: ["Mia đi vào rừng.", "Cô thấy một con rồng."], activity: "Bạn nghĩ gì?",
      choices: ["Đi tiếp", "Chờ"]},
    {code: "mi", title: "Te ngahere", scene: "Ka haere a Mia ki te ngahere. Ka kite ia i tētahi manu.",
      sentences: ["Ka haere a Mia ki te ngahere.", "Ka kite ia i tētahi manu."], activity: "He aha tō whakaaro?",
      choices: ["Haere tonu", "Tatari"]}
  ]) {
    const chapter = {title: data.title, scene: data.scene, activity: data.activity, choices: data.choices};
    const english = {title: data.title, activity: data.activity, choices: ["Go on", "Wait"],
      sentences: [{source: data.sentences[0], translation: data.sentences[0]},
        {source: data.sentences[1], translation: "She sees a friend."}]};
    const mock = service([completion(JSON.stringify(chapter)), completion(JSON.stringify(english)),
      completion(JSON.stringify({translations: ["The forest", "What do you think?", "Mia enters the forest."]}))]);
    const generated = await mock.chapter("Create a story.", ["Mia"], "children", 2, data.code);
    assert.equal(generated.english.title, "The forest");
    assert.equal(generated.english.activity, "What do you think?");
    assert.equal(generated.english.sentences[0].translation, "Mia enters the forest.");
    assert.equal(generated.english.sentences[1].source, data.sentences[1]);
    assert.equal(generated.english.sentences[1].translation, "She sees a friend.");
    assert.deepEqual(Array.from(generated.english.choices), ["Go on", "Wait"]);
  }
});

test("rechecked chapter sentences may exceed the discussion prompt limit", async () => {
  const scene = "Mia " + "haere ".repeat(100).trim() + ".";
  const chapter = {title: "Te ngahere", scene, activity: "He aha?", choices: ["Haere", "Tatari"]};
  const longTranslation = "Mia " + "walks ".repeat(100).trim() + ".";
  const english = {title: "The forest", activity: "What?", choices: ["Go", "Wait"],
    sentences: [{source: scene, translation: scene}]};
  const mock = service([completion(JSON.stringify(chapter)), completion(JSON.stringify(english)),
    completion(JSON.stringify({translations: [longTranslation]}))]);
  const generated = await mock.chapter("Create a story.", ["Mia"], "children", 2, "mi");
  assert.equal(generated.english.sentences[0].translation, longTranslation);
});

test("matching numeric answers need no translation recheck and malformed rechecks fail", async () => {
  const mock = service([]);
  const recheck = vm.runInNewContext("recheckMatchingTranslations", mock.context);
  const numeric = await recheck(["1", "2"], ["1", "2"], "children", "mi");
  assert.deepEqual(Array.from(numeric), ["1", "2"]);
  assert.equal(mock.calls.length, 0);
  vm.runInNewContext("generateJson = async () => ({translations: []})", mock.context);
  await assert.rejects(recheck(["Haere tonu"], ["Haere tonu"], "children", "mi"), /could not be checked/);
});

test("AI challenge generation uses the saved audience and difficulty", async () => {
  const chapter = {title: "Start", scene: "Alice explores.", activity: "Why?", choices: ["Go", "Stay"]};
  const mock = service([new Response(JSON.stringify([{
    concept: "A quest", audience: "children", difficulty: "hard", chapter: 0, chapter_count: 2,
    generated_story: {chapters: [chapter], choice_history: []}
  }]))]);
  mock.context.URL = URL;
  mock.context.crypto.getRandomValues = values => values.fill(0);
  vm.runInNewContext(`
    getSupabaseConfig = () => ({url: "https://example.test", serviceKey: "test"});
    challengeRpc = async name => name === "claim_ai_challenge" ?
      {claimed: true, generation_id: "job"} : {applied: true};
    generateJson = async prompt => {
      capturedPrompt = prompt;
      return {question: "Which?", options: ["One", "Two", "Three"], correct_index: 0};
    };
  `, mock.context);
  await vm.runInNewContext("generateChallenge", mock.context)("session", "challenge", "owner");
  assert.match(mock.context.capturedPrompt, /ages 13 to 15/);
});

test("Vietnamese AI challenge translations stay paired when options are shuffled", async () => {
  const chapter = {title: "Start", scene: "Alice explores.", activity: "Why?", choices: ["Go", "Stay"]};
  const mock = service([new Response(JSON.stringify([{
    concept: "A quest", audience: "children", difficulty: "medium", story_language: "vi", chapter: 0, chapter_count: 2,
    generated_story: {chapters: [chapter], choice_history: []}
  }]))]);
  mock.context.URL = URL;
  mock.context.crypto.getRandomValues = values => values.fill(0);
  vm.runInNewContext(`
    getSupabaseConfig = () => ({url: "https://example.test", serviceKey: "test"});
    challengeRpc = async (name, args) => {
      if (name === "claim_ai_challenge") return {claimed: true, generation_id: "job"};
      savedPuzzle = args.p_puzzle;
      return {applied: true};
    };
    generateJson = async prompt => prompt.startsWith("Translate") ?
      {question: "Which number?", options: ["One", "Two", "Three"]} :
      {question: "Số nào?", options: ["Một", "Hai", "Ba"], correct_index: 0};
  `, mock.context);
  await vm.runInNewContext("generateChallenge", mock.context)("session", "challenge", "owner");
  const saved = mock.context.savedPuzzle;
  assert.equal(saved.options[saved.correct_index], "Một");
  assert.equal(saved.english.options[saved.correct_index], "One");
  assert.equal(saved.english.question, "Which number?");
});

test("te reo Māori AI challenges request Māori and preserve English option pairing", async () => {
  const chapter = {title: "Start", scene: "Alice explores.", activity: "Why?", choices: ["Go", "Stay"]};
  const mock = service([new Response(JSON.stringify([{
    concept: "A quest", audience: "children", difficulty: "medium", story_language: "mi", chapter: 0, chapter_count: 2,
    generated_story: {chapters: [chapter], choice_history: []}
  }]))]);
  mock.context.URL = URL;
  mock.context.crypto.getRandomValues = values => values.fill(0);
  vm.runInNewContext(`
    getSupabaseConfig = () => ({url: "https://example.test", serviceKey: "test"});
    challengeRpc = async (name, args) => {
      if (name === "claim_ai_challenge") return {claimed: true, generation_id: "job"};
      savedPuzzle = args.p_puzzle;
      return {applied: true};
    };
    generateJson = async prompt => {
      if (prompt.startsWith("Translate")) return {question: "Which number?", options: ["One", "Two", "Three"]};
      capturedPrompt = prompt;
      return {question: "He aha te tau?", options: ["Tahi", "Rua", "Toru"], correct_index: 0};
    };
  `, mock.context);
  await vm.runInNewContext("generateChallenge", mock.context)("session", "challenge", "owner");
  assert.match(mock.context.capturedPrompt, /te reo Māori/);
  assert.equal(mock.context.savedPuzzle.options[mock.context.savedPuzzle.correct_index], "Tahi");
  assert.equal(mock.context.savedPuzzle.english.options[mock.context.savedPuzzle.correct_index], "One");
});

test("copied AI challenge translations are rechecked before answers are shuffled", async () => {
  const chapter = {title: "Start", scene: "Alice explores.", activity: "Why?", choices: ["Go", "Stay"]};
  const mock = service([Response.json([{
    concept: "A quest", audience: "children", difficulty: "medium", story_language: "mi", chapter: 0,
    chapter_count: 2, generated_story: {chapters: [chapter], choice_history: []}
  }])]);
  mock.context.crypto.getRandomValues = values => values.fill(0);
  vm.runInNewContext(`
    getSupabaseConfig = () => ({url: "https://example.test", serviceKey: "test"});
    challengeRpc = async (name, args) => {
      if (name === "claim_ai_challenge") return {claimed: true, generation_id: "job"};
      savedPuzzle = args.p_puzzle;
      return {applied: true};
    };
    generateJson = async prompt => {
      if (prompt.startsWith("Check")) return {translations: ["Which number?", "One", "Two", "Three"]};
      if (prompt.startsWith("Translate")) return {question: "He aha te tau?", options: ["Tahi", "Rua", "Toru"]};
      return {question: "He aha te tau?", options: ["Tahi", "Rua", "Toru"], correct_index: 0};
    };
  `, mock.context);
  await vm.runInNewContext("generateChallenge", mock.context)("session", "challenge", "owner");
  const saved = mock.context.savedPuzzle;
  assert.equal(saved.english.question, "Which number?");
  assert.equal(saved.options[saved.correct_index], "Tahi");
  assert.equal(saved.english.options[saved.correct_index], "One");
});

test("French, Spanish, and Italian AI challenges keep English answers paired after shuffling", async () => {
  for (const language of [
    {code: "fr", name: "French", question: "Quel nombre?", options: ["Un", "Deux", "Trois"]},
    {code: "es", name: "Spanish", question: "¿Qué número?", options: ["Uno", "Dos", "Tres"]},
    {code: "it", name: "Italian", question: "Quale numero?", options: ["Uno", "Due", "Tre"]}
  ]) {
    const chapter = {title: "Start", scene: "Mia explores.", activity: "Why?", choices: ["Go", "Stay"]};
    const mock = service([new Response(JSON.stringify([{
      concept: "A quest", audience: "children", difficulty: "medium", story_language: language.code,
      chapter: 0, chapter_count: 2, generated_story: {chapters: [chapter], choice_history: []}
    }]))]);
    mock.context.URL = URL;
    mock.context.crypto.getRandomValues = values => values.fill(0);
    vm.runInNewContext(`
      getSupabaseConfig = () => ({url: "https://example.test", serviceKey: "test"});
      challengeRpc = async (name, args) => {
        if (name === "claim_ai_challenge") return {claimed: true, generation_id: "job"};
        savedPuzzle = args.p_puzzle;
        return {applied: true};
      };
      generateJson = async prompt => {
        if (prompt.startsWith("Translate")) return {question: "Which number?", options: ["One", "Two", "Three"]};
        capturedPrompt = prompt;
        return {question: nativeQuestion, options: nativeOptions, correct_index: 0};
      };
    `, Object.assign(mock.context, {nativeQuestion: language.question, nativeOptions: language.options}));
    await vm.runInNewContext("generateChallenge", mock.context)("session", "challenge", "owner");
    const saved = mock.context.savedPuzzle;
    assert.match(mock.context.capturedPrompt, new RegExp(`in ${language.name}`));
    assert.equal(saved.options[saved.correct_index], language.options[0]);
    assert.equal(saved.english.options[saved.correct_index], "One");
  }
});

test("temporary provider failures are retried once", async () => {
  const mock = service([failure(429, "rate_limit_exceeded", {"retry-after": "0"}), completion("{}")]);
  const result = await mock.request("https://example.test", {method: "POST", body: "{}"}, "story generation");
  assert.equal(result.status, 200);
  assert.equal(mock.calls.length, 2);
});

test("quota errors, invalid requests and long retry-after values are not automatically retried", async () => {
  for (const response of [
    failure(429, "insufficient_quota"),
    failure(429, "moderation_blocked"),
    failure(400, "invalid_request_error"),
    failure(429, "rate_limit_exceeded", {"retry-after": "60"})
  ]) {
    const mock = service([response]);
    const result = await mock.request("https://example.test", {}, "illustration generation");
    assert.equal(result.ok, false);
    assert.equal(mock.calls.length, 1);
  }
});

test("a network failure retries text once but never repeats an uncertain image request", async () => {
  const text = service([new TypeError("network"), completion("{}")]);
  assert.equal((await text.request("https://example.test", {}, "story generation")).status, 200);
  assert.equal(text.calls.length, 2);
  const image = service([new TypeError("network")]);
  await assert.rejects(image.request("https://example.test", {}, "illustration generation"), /couldn't be reached/);
  assert.equal(image.calls.length, 1);
});

test("a rejected illustration gets one checked, story-related fallback", async () => {
  for (const [scene, setting] of [
    ["A ship approaches a glowing moon.", "A starlit space station and a glowing moon"],
    ["A submarine reaches a coral city.", "A colorful coral city beneath the sea"]
  ]) {
    const mock = service([
      failure(400, "moderation_blocked"), moderation(), description(setting), moderation(),
      new Response(JSON.stringify({data: [{b64_json: "aW1hZ2U="}]})), new Response("", {status: 200})
    ]);
    vm.runInNewContext(`
      sha256 = async () => "owner-hash";
      getSupabaseConfig = () => ({url: "https://example.test", serviceKey: "test"});
    `, mock.context);
    const image = await mock.image(
      {title: "The journey", scene}, [{name: "Alice", gender: "girl"}],
      "A journey", "owner", "session", 1, "generation", "children"
    );
    assert.equal(image, "owner-hash/session/generation/chapter-2.jpg");
    assert.equal(mock.calls.length, 6);
    const original = JSON.parse(mock.calls[0][1].body);
    const checkedContext = JSON.parse(mock.calls[1][1].body);
    const textRequest = JSON.parse(mock.calls[2][1].body);
    const checkedDescription = JSON.parse(mock.calls[3][1].body);
    const fallback = JSON.parse(mock.calls[4][1].body);
    assert.equal(JSON.parse(checkedContext.input).scene, scene);
    assert.match(textRequest.messages[1].content, /Story context:/);
    assert.equal(checkedDescription.input, setting);
    assert.ok(fallback.prompt.includes(setting));
    assert.equal(fallback.safety_identifier, original.safety_identifier);
    assert.equal(fallback.model, original.model);
    assert.match(mock.calls[5][0], /storage\/v1\/object\/story-art/);
  }
});

test("a rejected story-related fallback stops without further image requests", async () => {
  const mock = service([
    failure(400, "moderation_blocked"), moderation(), description("A moonlit forest"), moderation(),
    failure(400, "moderation_blocked")
  ]);
  vm.runInNewContext('sha256 = async () => "owner-hash";', mock.context);
  await assert.rejects(
    mock.image({title: "A path", scene: "A forest"}, [{name: "Alice", gender: "girl"}],
      "A quest", "owner", "session", 1, "generation", "children"),
    /safety check blocked the picture.*story-related replacement was also rejected.*rewording the storyline.*restarts the adventure/i
  );
  assert.equal(mock.calls.length, 5);
});

test("a successful original image does not start fallback checks", async () => {
  const mock = service([
    new Response(JSON.stringify({data: [{b64_json: "aW1hZ2U="}]})), new Response("", {status: 200})
  ]);
  vm.runInNewContext(`
    sha256 = async () => "owner-hash";
    getSupabaseConfig = () => ({url: "https://example.test", serviceKey: "test"});
  `, mock.context);
  await mock.image({title: "A path", scene: "A forest"}, [{name: "Alice", gender: "girl"}],
    "A quest", "owner", "session", 1, "generation", "children");
  assert.equal(mock.calls.length, 2);
  assert.match(mock.calls[0][0], /images\/generations$/);
  assert.match(mock.calls[1][0], /storage\/v1\/object\/story-art/);
});

test("a later illustration uses the saved story picture as an image-edit reference", async () => {
  const sessionId = "22222222-2222-4222-8222-222222222222";
  const generation = "11111111-1111-4111-8111-111111111111";
  const referencePath = "a".repeat(64) + "/" + sessionId + "/" + generation + "/chapter-1.jpg";
  const mock = service([
    new Response("fictional jpeg", {headers: {"content-type": "image/jpeg"}}),
    Response.json({data: [{b64_json: "aW1hZ2U="}]}),
    new Response("", {status: 200}),
  ]);
  vm.runInNewContext('sha256 = async () => "a".repeat(64);', mock.context);
  const chapter = {title: "The river", scene: "Alice crosses.", activity: "Why?", choices: ["Go", "Stay"]};
  const path = await mock.image(chapter, [{name: "Alice", gender: "girl"}], "A quest",
    "owner", sessionId, 1, generation, "children", {path: referencePath, chapterIndex: 0});
  assert.equal(path, "a".repeat(64) + "/" + sessionId + "/" + generation + "/chapter-2.jpg");
  assert.equal(chapter.image_reference_eligible, true);
  assert.match(String(mock.calls[0][0]), /storage\/v1\/object\/authenticated\/story-art/);
  assert.match(String(mock.calls[1][0]), /\/images\/edits$/);
  const form = mock.calls[1][1].body;
  assert.equal(form.get("model"), "gpt-image-2.5-flare");
  assert.equal(form.get("safety_identifier"), "a".repeat(64));
  assert.match(form.get("prompt"), /only as a visual reference.*new illustration of the current scene/i);
  assert.equal(form.get("image[]").type, "image/jpeg");
  assert.equal(await form.get("image[]").text(), "fictional jpeg");
  assert.equal(mock.calls[1][1].headers["Content-Type"], undefined);
});

test("invalid or unavailable reference images stop before an AI image request", async () => {
  const sessionId = "22222222-2222-4222-8222-222222222222";
  const generation = "11111111-1111-4111-8111-111111111111";
  const path = "a".repeat(64) + "/" + sessionId + "/" + generation + "/chapter-1.jpg";
  const chapter = {title: "River", scene: "Alice crosses.", activity: "Why?", choices: ["Go", "Stay"]};
  for (const [reference, responses] of [
    [{path: "b".repeat(64) + path.slice(64), chapterIndex: 0}, []],
    [{path, chapterIndex: 1}, []],
    [{path, chapterIndex: 0}, [new TypeError("network")]],
    [{path, chapterIndex: 0}, [new Response("", {status: 404})]],
    [{path, chapterIndex: 0}, [new Response("bad", {headers: {"content-type": "text/plain"}})]],
    [{path, chapterIndex: 0}, [new Response("", {headers: {"content-type": "image/jpeg"}})]],
    [{path, chapterIndex: 0}, [new Response("oversized", {headers: {"content-type": "image/jpeg", "content-length": "5242881"}})]],
  ]) {
    const mock = service(responses);
    vm.runInNewContext('sha256 = async () => "a".repeat(64);', mock.context);
    await assert.rejects(mock.image({...chapter}, [{name: "Alice", gender: "girl"}], "A quest",
      "owner", sessionId, 1, generation, "children", reference), /illustration.*(reference|loaded|invalid)/i);
    assert.ok(mock.calls.every(call => !String(call[0]).includes("api.openai.com")));
  }
});

test("a rejected reference edit uses the existing checked fallback without the reference image", async () => {
  const sessionId = "22222222-2222-4222-8222-222222222222";
  const generation = "11111111-1111-4111-8111-111111111111";
  const path = "a".repeat(64) + "/" + sessionId + "/" + generation + "/chapter-1.jpg";
  const mock = service([
    new Response("fictional jpeg", {headers: {"content-type": "image/jpeg"}}),
    failure(400, "moderation_blocked"), moderation(), description("A peaceful riverside"), moderation(),
    Response.json({data: [{b64_json: "aW1hZ2U="}]}), new Response("", {status: 200}),
  ]);
  vm.runInNewContext('sha256 = async () => "a".repeat(64);', mock.context);
  const chapter = {title: "River", scene: "Alice crosses.", activity: "Why?", choices: ["Go", "Stay"]};
  await mock.image(chapter, [{name: "Alice", gender: "girl"}], "A quest",
    "owner", sessionId, 1, generation, "children", {path, chapterIndex: 0});
  assert.equal(chapter.image_reference_eligible, false);
  assert.match(String(mock.calls[1][0]), /\/images\/edits$/);
  assert.match(String(mock.calls[5][0]), /\/images\/generations$/);
  assert.doesNotMatch(mock.calls[5][1].body, /fictional jpeg|story-reference/);
});

test("saved illustration reference metadata survives validation and old chapters remain valid", () => {
  const mock = service([]);
  const validate = vm.runInNewContext("validateStory", mock.context);
  const path = "a".repeat(64) + "/22222222-2222-4222-8222-222222222222/" +
    "11111111-1111-4111-8111-111111111111/chapter-1.jpg";
  const chapter = {title: "Start", scene: "Alice begins.", activity: "Why?", choices: ["Go", "Stay"], image_path: path};
  assert.equal(validate({chapters: [{...chapter, image_reference_eligible: true}]}, 3, 1)
    .chapters[0].image_reference_eligible, true);
  assert.equal(validate({chapters: [chapter]}, 3, 1).chapters[0].image_reference_eligible, undefined);
  assert.throws(() => validate({chapters: [{...chapter, image_reference_eligible: "true"}]}, 3, 1),
    /invalid illustration reference details/i);
  assert.throws(() => validate({chapters: [{...chapter, image_path: undefined, image_reference_eligible: true}]}, 3, 1),
    /invalid illustration reference details/i);
});

test("a failed story-related fallback preserves the safety rejection and failure reason", async () => {
  for (const [fallback, message] of [
    [failure(400, "invalid_model"), /story-related replacement also failed.*couldn't create/i],
    [new TypeError("network"), /story-related replacement also failed.*couldn't be reached/i]
  ]) {
    const mock = service([
      failure(400, "moderation_blocked"), moderation(), description("A forest clearing"), moderation(), fallback
    ]);
    vm.runInNewContext('sha256 = async () => "owner-hash";', mock.context);
    await assert.rejects(
      mock.image({title: "A path", scene: "A forest"}, [{name: "Alice", gender: "girl"}],
        "A quest", "owner", "session", 1, "generation", "children"),
      message
    );
    assert.equal(mock.calls.length, 5);
  }
});

test("flagged context or description stops before generating a replacement", async () => {
  for (const [responses, message, expectedCalls] of [
    [[failure(400, "moderation_blocked"), moderation(true)], /story context was flagged/i, 2],
    [[failure(400, "moderation_blocked"), moderation(), description("A setting"), moderation(true)],
      /description was flagged/i, 4],
    [[failure(400, "moderation_blocked"), new Response(JSON.stringify({results: []}))],
      /safety check returned an invalid response/i, 2],
    [[failure(400, "moderation_blocked"), moderation(), description(null)], /no suitable story-related/i, 3]
  ]) {
    const mock = service(responses);
    vm.runInNewContext('sha256 = async () => "owner-hash";', mock.context);
    await assert.rejects(mock.image(
      {title: "A path", scene: "A forest"}, [{name: "Alice", gender: "girl"}],
      "A quest", "owner", "session", 1, "generation", "children"
    ), message);
    assert.equal(mock.calls.length, expectedCalls);
  }
});

function prepareImageAdvance(mock) {
  mock.context.testSession = {
    id: "22222222-2222-4222-8222-222222222222", parent_id: "owner", chapter: 0, chapter_count: 2,
    participants: [{name: "Alice", gender: "girl"}], participant_count: 1,
    turn_order: [0], turn_position: 0, started: true, ended: false, paused: false,
    remaining_seconds: 160, choice_override: false, challenge: null, challenge_solved: false, discussion_complete: true,
    audience: "children", concept: "A quest", tone: "wonder", discussion_notes: {},
    generated_story: {chapters: [{title: "First", scene: "Alice starts.", activity: "Why?", choices: ["Go", "Stay"]}]}
  };
  vm.runInNewContext(`
    getSession = async () => ({session: testSession, participantSlot: 0});
    getStoryTwist = async () => null;
    generateStoryRecap = async () => ({text: "Alice began her quest and chose to go."});
    generateNextChapter = async () => ({title: "Next", scene: "Alice continues.", activity: "How?", choices: ["Go", "Stay"]});
    reviewQualityContent = async () => [];
    assertNotBanned = async () => {};
    screenContent = async () => {};
    reviewMysteryContent = async () => [];
    reviewQualityContent = async () => [];
    sha256 = async () => "a".repeat(64);
    getSupabaseConfig = () => ({url: "https://example.test", serviceKey: "test"});
  `, mock.context);
}

test("legacy adventures above 20 chapters can generate the next chapter", async () => {
  const mock = service([Response.json({chapter: 1})]);
  prepareImageAdvance(mock);
  mock.context.testSession.chapter_count = 21;
  vm.runInNewContext(`generateChapterImage = async () => "image";`, mock.context);
  const result = await mock.advance("a".repeat(64), 0, null, "owner", 0);
  assert.equal(result.chapter, 1);
  const saved = JSON.parse(mock.calls[0][1].body).p_generated_story;
  assert.equal(saved.chapters.length, 2);
});

test("AI recaps use only published scenes and confirmed choices, including translations", async () => {
  const mock = service([]);
  const recap = vm.runInNewContext("generateStoryRecap", mock.context);
  const validate = vm.runInNewContext("validateChapter", mock.context);
  vm.runInNewContext(`
    generateJson = async prompt => {
      globalThis.recapPrompt = prompt;
      return {recap: "Mia a choisi le pont.", english: "Mia chose the bridge."};
    };
  `, mock.context);
  const story = {
    chapters: [
      {title: "Start", scene: "Mia found a bridge.", choices: ["Cross", "Wait"]},
      {title: "River", scene: "Mia crossed the bridge.", choices: ["Follow the river", "Rest"]},
      {title: "Future secret", scene: "Unpublished spoiler.", choices: ["A", "B"]}
    ],
    choice_history: [{chapter: 0, choice_index: 0, choice_text: "Cross", solved_challenge: "Private marker"},
      {chapter: 2, choice_index: 0, choice_text: "A"}],
    private_plan: "Hidden solution"
  };
  const result = await recap(story, 1, "Follow the river", "children", "fr");
  assert.equal(result.text, "Mia a choisi le pont.");
  assert.equal(result.english, "Mia chose the bridge.");
  assert.match(mock.context.recapPrompt, /Mia found a bridge/);
  assert.match(mock.context.recapPrompt, /"choice":"Cross"/);
  assert.match(mock.context.recapPrompt, /"choice":"Follow the river"/);
  assert.doesNotMatch(mock.context.recapPrompt, /Unpublished spoiler|Hidden solution|Private marker|Future secret/);
  assert.match(mock.context.recapPrompt, /do not claim its outcome/i);
  const chapter = {title: "Suite", scene: "Mia avance.", activity: "Pourquoi?", choices: ["A", "B"],
    recap: result.text, english: {title: "Next", sentences: [{source: "Mia avance.", translation: "Mia moves."}],
      activity: "Why?", choices: ["A", "B"], recap: result.english}};
  assert.equal(validate(chapter).english.recap, result.english);
  delete chapter.english.recap;
  assert.throws(() => validate(chapter), /translated recap/i);
  story.choice_history[0].choice_text = "A different choice";
  await assert.rejects(recap(story, 1, "Rest", "children", "en"), /history is inconsistent/i);
});

test("a recap generation error releases the hold without creating or publishing a chapter", async () => {
  const mock = service([]);
  prepareImageAdvance(mock);
  vm.runInNewContext(`
    generateStoryRecap = async () => { throw new Error("Recap unavailable"); };
    generateNextChapter = async () => { throw new Error("Unexpected chapter generation"); };
  `, mock.context);
  await assert.rejects(mock.advance("a".repeat(64), 0, null, "owner", 0), /Recap unavailable/);
  assert.equal(mock.calls.length, 0);
  assert.match(String(mock.generationCalls.at(-1)[0]), /release_standard_story_generation$/);
});

test("saved host guidance is screened and sent as context with the chosen action", async () => {
  const mock = service([Response.json({chapter: 1})]);
  prepareImageAdvance(mock);
  mock.context.events = [];
  vm.runInNewContext(`
    getStoryTwist = async () => ({revision:"55555555-5555-4555-8555-555555555555",
      suggestion:"A friendly dragon needs help"});
    screenContent = async value => { events.push({stage:value.stage,text:value.text}); };
    generateNextChapter = async prompt => {
      events.push({stage:"chapter",prompt});
      return {title:"Next",scene:"Alice continues.",activity:"How?",choices:["Go","Stay"]};
    };
    generateChapterImage = async () => "image";
  `, mock.context);
  await mock.advance("a".repeat(64), 0, null, "owner", 0);
  assert.equal(mock.context.events[0].stage, "story twist");
  assert.match(mock.context.events[0].text, /A friendly dragon needs help/);
  assert.match(mock.context.events[1].prompt, /Story Master-approved idea.*A friendly dragon needs help/);
  assert.match(mock.context.events[1].prompt, /player just chose/);
  assert.match(mock.context.events[1].prompt, /without overriding the choice, audience safety or mystery constraints/);
  const saved = JSON.parse(mock.calls[0][1].body).p_generated_story;
  assert.equal(saved._story_twist_revision, "55555555-5555-4555-8555-555555555555");
});

test("rejected host guidance stops chapter generation and releases the hold", async () => {
  const mock = service([]);
  prepareImageAdvance(mock);
  vm.runInNewContext(`
    getStoryTwist = async () => ({revision:"55555555-5555-4555-8555-555555555555",suggestion:"Rejected idea"});
    screenContent = async value => { if (value.stage === "story twist") throw new Error("Guidance failed safety check"); };
    generateNextChapter = async () => { throw new Error("Unexpected chapter generation"); };
  `, mock.context);
  await assert.rejects(mock.advance("a".repeat(64), 0, null, "owner", 0), /Guidance failed safety check/);
  assert.equal(mock.calls.length, 0);
  assert.match(String(mock.generationCalls.at(-1)[0]), /release_standard_story_generation$/);
});

test("chapter generation references only eligible published pictures from this adventure", async () => {
  const sessionId = "22222222-2222-4222-8222-222222222222";
  const generation = "11111111-1111-4111-8111-111111111111";
  const path = index => "a".repeat(64) + "/" + sessionId + "/" + generation + `/chapter-${index}.jpg`;
  for (const eligible of [true, false, undefined]) {
    const mock = service([Response.json({chapter: 1})]);
    prepareImageAdvance(mock);
    mock.context.testSession.chapter_count = 3;
    mock.context.testSession.generated_story.chapters[0].image_path = path(1);
    if (eligible !== undefined) mock.context.testSession.generated_story.chapters[0].image_reference_eligible = eligible;
    mock.context.testSession.generated_story.chapters.push({
      title: "Future", scene: "Unpublished scene", activity: "Why?", choices: ["A", "B"],
      image_path: path(2), image_reference_eligible: true
    });
    vm.runInNewContext(`
      generateChapterImage = async (...args) => { globalThis.imageReference = args[8]; return "new-image"; };
      removeStoredImages = async () => {};
    `, mock.context);
    await mock.advance("a".repeat(64), 0, null, "owner", 0);
    if (eligible) {
      assert.equal(mock.context.imageReference.path, path(1));
      assert.equal(mock.context.imageReference.chapterIndex, 0);
    } else assert.equal(mock.context.imageReference, undefined);
  }
});

test("advancing a story sends its published reference and saves the next image metadata", async () => {
  const sessionId = "22222222-2222-4222-8222-222222222222";
  const generation = "11111111-1111-4111-8111-111111111111";
  const referencePath = "a".repeat(64) + "/" + sessionId + "/" + generation + "/chapter-1.jpg";
  const mock = service([
    new Response("fictional jpeg", {headers: {"content-type": "image/jpeg"}}),
    Response.json({data: [{b64_json: "aW1hZ2U="}]}),
    new Response("", {status: 200}),
    Response.json({chapter: 1}),
  ]);
  prepareImageAdvance(mock);
  Object.assign(mock.context.testSession.generated_story.chapters[0], {
    image_path: referencePath, image_reference_eligible: true
  });
  await mock.advance("a".repeat(64), 0, null, "owner", 0);
  assert.match(String(mock.calls[0][0]), /storage\/v1\/object\/authenticated\/story-art/);
  assert.match(String(mock.calls[1][0]), /\/images\/edits$/);
  assert.equal(await mock.calls[1][1].body.get("image[]").text(), "fictional jpeg");
  const saved = JSON.parse(mock.calls[3][1].body).p_generated_story;
  assert.equal(saved.chapters[0].image_path, referencePath);
  assert.equal(saved.chapters[0].image_reference_eligible, true);
  assert.equal(saved.chapters[1].image_reference_eligible, true);
});

test("the earliest eligible published illustration stays the reference across chapters", async () => {
  const sessionId = "22222222-2222-4222-8222-222222222222";
  const generation = "11111111-1111-4111-8111-111111111111";
  const path = index => "a".repeat(64) + "/" + sessionId + "/" + generation + `/chapter-${index}.jpg`;
  for (const [firstEligible, expectedIndex] of [[true, 0], [false, 1]]) {
    const mock = service([Response.json({chapter: 2})]);
    prepareImageAdvance(mock);
    mock.context.testSession.chapter = 1;
    mock.context.testSession.chapter_count = 4;
    mock.context.testSession.generated_story.chapters[0].image_path = path(1);
    mock.context.testSession.generated_story.chapters[0].image_reference_eligible = firstEligible;
    mock.context.testSession.generated_story.chapters.push({
      title: "Next", scene: "Alice continues.", activity: "How?", choices: ["Go", "Stay"],
      image_path: path(2), image_reference_eligible: true
    });
    vm.runInNewContext(`
      generateChapterImage = async (...args) => { globalThis.imageReference = args[8]; return "new-image"; };
    `, mock.context);
    await mock.advance("a".repeat(64), 0, null, "owner", 1);
    assert.equal(mock.context.imageReference.path, path(expectedIndex + 1));
    assert.equal(mock.context.imageReference.chapterIndex, expectedIndex);
  }
});

test("a generated recap is reviewed, safety-checked and saved with the next chapter", async () => {
  const mock = service([
    completion(JSON.stringify({recap: "Alice began her quest and chose to go."})),
    Response.json({chapter: 1})
  ]);
  const realRecap = vm.runInNewContext("generateStoryRecap", mock.context);
  prepareImageAdvance(mock);
  mock.context.generateStoryRecap = realRecap;
  vm.runInNewContext(`
    generateChapterImage = async () => "image";
    screenContent = async value => { globalThis.screenedText = value.text; };
    reviewQualityContent = async prompt => { globalThis.reviewPrompt = prompt; return []; };
  `, mock.context);
  await mock.advance("a".repeat(64), 0, null, "owner", 0);
  const recapPrompt = JSON.parse(mock.calls[0][1].body).messages[1].content;
  const saved = JSON.parse(mock.calls[1][1].body).p_generated_story;
  assert.match(recapPrompt, /"choice":"Go"/);
  assert.equal(saved.chapters[1].recap, "Alice began her quest and chose to go.");
  assert.match(mock.context.reviewPrompt, /Alice began her quest and chose to go/);
  assert.match(mock.context.screenedText, /Alice began her quest and chose to go/);
});

test("long bilingual chapters and recaps are safety-checked without exceeding the request limit", async () => {
  const mock = service([Response.json({chapter: 1})]);
  prepareImageAdvance(mock);
  mock.context.testSession.story_language = "fr";
  mock.context.screened = [];
  vm.runInNewContext(`
    generateStoryRecap = async () => ({text: "R".repeat(1000), english: "E".repeat(1000)});
    generateNextChapter = async () => {
      const source = ["A".repeat(365), "B".repeat(365), "C".repeat(365)];
      return {title:"Suite",scene:source.join(" "),activity:"Pourquoi?",choices:["A","B"],
        english:{title:"Next",sentences:source.map(text => ({source:text,translation:"T".repeat(1400)})),
          activity:"Why?",choices:["A","B"]}};
    };
    generateChapterImage = async () => "image";
    screenContent = async value => { screened.push(value.text); };
  `, mock.context);
  await mock.advance("a".repeat(64), 0, null, "owner", 0);
  assert.equal(mock.context.screened.length, 2);
  assert.ok(mock.context.screened.every(text => text.length <= 8000));
  assert.equal(mock.context.screened[1], "R".repeat(1000) + "\n" + "E".repeat(1000));
  const saved = JSON.parse(mock.calls[0][1].body).p_generated_story;
  assert.equal(saved.chapters[1].english.recap, "E".repeat(1000));
});

test("mystery moderation checks a long translated recap in its own safe-sized chunk", async () => {
  const blocked = Response.json({results: [{flagged: true, categories: {violence: true}}]});
  const mock = service([moderation(), moderation(), blocked]);
  const source = Array.from({length: 5}, (_, i) => String(i).repeat(199));
  const chapter = {title: "Case", scene: source.join(" "), activity: "What now?", choices: ["A", "B"],
    recap: "R".repeat(1000), english: {title: "Case", activity: "What now?", choices: ["A", "B"],
      sentences: source.map(text => ({source: text, translation: "T".repeat(1300)})), recap: "E".repeat(1000)}};
  const fields = vm.runInNewContext("mysteryChapterFields", mock.context)(chapter);
  const screen = vm.runInNewContext("screenMysteryFields", mock.context);
  await assert.rejects(screen(fields, "children"), /didn't pass the safety check/i);
  const inputs = mock.calls.map(call => JSON.parse(call[1].body).input);
  assert.equal(inputs.length, 3);
  assert.ok(inputs.every(input => input.length <= 8000));
  assert.equal(inputs[2], "E".repeat(1000));
  assert.ok(inputs[0].includes(chapter.recap));
});

test("planned adventures include their approved plan and selected choice in the next chapter", async () => {
  const mock = service([Response.json({chapter:1})]);
  prepareImageAdvance(mock);
  mock.context.testSession.story_plan_required = true;
  vm.runInNewContext(`
    loadApprovedStoryPlan = async () => ({plan:"A dragon needs the moonstone"});
    generateNextChapter = async prompt => {
      globalThis.nextPrompt = prompt;
      return {title:"Next",scene:"Alice continues.",activity:"How?",choices:["Go","Stay"]};
    };
    generateChapterImage = async () => "private-image";
  `, mock.context);
  await mock.advance("a".repeat(64), 0, null, "owner", 0);
  assert.match(mock.context.nextPrompt, /A dragon needs the moonstone/);
  assert.match(mock.context.nextPrompt, /"Go"/);
  assert.match(mock.context.nextPrompt, /do not force a predetermined outcome/i);
});

test("only a solved, unskipped challenge reaches the next standard chapter and review", async () => {
  const question = "Which key opens the lantern gate?";
  for (const status of ["ready", "skipped", "absent"]) {
    const mock = service([Response.json({chapter:1})]);
    prepareImageAdvance(mock);
    mock.context.testSession.chapter_count = 3;
    if (status !== "absent") {
      mock.context.testSession.challenge = {
        id:"33333333-3333-4333-8333-333333333333", status, question,
      };
      mock.context.testSession.challenge_solved = true;
    }
    vm.runInNewContext(`
      generateNextChapter = async prompt => {
        globalThis.writerPrompt = prompt;
        return {title:"Next",scene:"Alice and the group continue.",activity:"Why?",choices:["Go","Wait"]};
      };
      reviewQualityContent = async prompt => { globalThis.reviewPrompt = prompt; return []; };
      generateChapterImage = async () => "image";
    `, mock.context);
    await mock.advance("a".repeat(64), 0, null, "owner", 0);
    const saved = JSON.parse(mock.calls[0][1].body).p_generated_story.choice_history[0];
    if (status === "ready") {
      assert.match(mock.context.writerPrompt, /The group solved this challenge/);
      assert.ok(mock.context.writerPrompt.includes(question));
      assert.ok(mock.context.reviewPrompt.includes(question));
      assert.equal(saved.solved_challenge, question);
    } else {
      assert.doesNotMatch(mock.context.writerPrompt, /The group solved this challenge/);
      assert.equal(mock.context.reviewPrompt.includes(question), false);
      assert.equal(saved.solved_challenge, undefined);
    }
  }
});

test("continuation review checks the selected choice and established context, then retries once", async () => {
  const mock = service([]);
  const generate = vm.runInNewContext("generateReviewedStoryContinuation", mock.context);
  mock.context.prompts = [];
  mock.context.writes = [];
  vm.runInNewContext(`
    generateNextChapter = async prompt => {
      writes.push(prompt);
      return {title:"Next",scene:"Mia follows the bridge.",activity:"Why?",choices:["Go","Wait"]};
    };
    reviewQualityContent = async prompt => { prompts.push(prompt); return prompts.length === 1 ? ["continuity"] : []; };
  `, mock.context);
  await generate("Write a story", [{name:"Mia",gender:"girl"}], "children", "en", 2,
    {concept:"Find the moonstone", selected_choice:"Cross the bridge", published:[{scene:"Mia found a bridge."}]}, false, "Mia");
  assert.equal(mock.context.writes.length, 2);
  assert.match(mock.context.writes[1], /continuity/);
  assert.match(mock.context.prompts[0], /Cross the bridge/);
  assert.match(mock.context.prompts[0], /Mia found a bridge/);
});

test("large standard groups require only the chosen spotlight name; small groups still require everyone", async () => {
  const players = ["Mia","Kai","Remi","Sol"].map(name => ({name,gender:"girl"}));
  const draft = {title:"Bridge",scene:"Kai tests the bridge as the group watches.",activity:"What might happen?",choices:["Cross","Wait"]};
  const accepted = service([completion(JSON.stringify(draft))]);
  vm.runInNewContext("reviewQualityContent = async () => [];", accepted.context);
  const generate = vm.runInNewContext("generateReviewedStoryContinuation", accepted.context);
  assert.equal((await generate("Write a story", players, "children", "en", 2, {}, false, "Kai")).title, "Bridge");
  const missing = service([completion(JSON.stringify(draft)),completion(JSON.stringify(draft))]);
  vm.runInNewContext("reviewQualityContent = async () => [];", missing.context);
  const small = vm.runInNewContext("generateReviewedStoryContinuation", missing.context);
  await assert.rejects(small("Write a story", players.slice(0,3), "children", "en", 2, {}, false, "Kai"),
    /required player names/i);
  const wrongSpotlight = service([completion(JSON.stringify(draft)),completion(JSON.stringify(draft))]);
  vm.runInNewContext("reviewQualityContent = async () => [];", wrongSpotlight.context);
  const large = vm.runInNewContext("generateReviewedStoryContinuation", wrongSpotlight.context);
  await assert.rejects(large("Write a story", players, "children", "en", 2, {}, false, "Sol"), /required player names/i);
  assert.match(JSON.parse(wrongSpotlight.calls[1][1].body).messages[1].content, /player names exactly as provided: \["Sol"\]/);
});

test("mystery chapters still require every player's name for groups of four", async () => {
  const players = ["Mia","Kai","Remi","Sol"].map(name => ({name,gender:"girl"}));
  const draft = {title:"Case",scene:"Kai sees the clue.",activity:"What might happen?",choices:["Look","Wait"]};
  const mock = service([completion(JSON.stringify(draft)),completion(JSON.stringify(draft))]);
  const generate = vm.runInNewContext("generateReviewedMysteryChapter", mock.context);
  await assert.rejects(generate("Write a mystery", {}, players, "children", 2, "en", {}, false, false),
    /required player names/i);
});

test("the opening and later quality reviews receive the relevant large-group spotlight", async () => {
  const mock = service([]);
  const players = ["Mia","Kai","Remi","Sol"].map(name => ({name,gender:"girl"}));
  mock.context.reviewPrompts = [];
  mock.context.required = [];
  vm.runInNewContext(`
    generateNextChapter = async (_prompt, names) => {
      required.push(names);
      return {title:"Start",scene:"The group begins.",activity:"Why?",choices:["Go","Wait"]};
    };
    reviewQualityContent = async prompt => { reviewPrompts.push(prompt); return []; };
  `, mock.context);
  const opening = vm.runInNewContext("generateReviewedStoryOpening", mock.context);
  const next = vm.runInNewContext("generateReviewedStoryContinuation", mock.context);
  await opening("Open", players, "children", "en", "A quest", false);
  await next("Continue", players, "children", "en", 2, {}, false, "Remi");
  assert.deepEqual(Array.from(mock.context.required[0]), ["Mia"]);
  assert.deepEqual(Array.from(mock.context.required[1]), ["Remi"]);
  assert.match(mock.context.reviewPrompts[0], /"Mia" a meaningful action/);
  assert.match(mock.context.reviewPrompts[1], /"Remi".*meaningful action/);
});

test("the active player's choice determines the next large-group spotlight", async () => {
  const mock = service([Response.json({chapter:1})]);
  prepareImageAdvance(mock);
  mock.context.testSession.participants = ["Alice","Ben","Cara","Dev"].map(name => ({name,gender:"girl"}));
  mock.context.testSession.participant_count = 4;
  mock.context.testSession.turn_order = [2,0,1,3];
  vm.runInNewContext(`
    getSession = async () => ({session:testSession, participantSlot:2});
    generateNextChapter = async (prompt,names) => {
      globalThis.writerPrompt = prompt; globalThis.requiredNames = names;
      return {title:"Next",scene:"Cara helps the group.",activity:"Why?",choices:["Go","Wait"]};
    };
    generateChapterImage = async () => "image";
  `, mock.context);
  await mock.advance("a".repeat(64), 0, null, "owner", 0);
  assert.deepEqual(Array.from(mock.context.requiredNames), ["Cara"]);
  assert.match(mock.context.writerPrompt, /"Cara", whose choice led to this chapter/);
});

test("repeatedly rejected continuations are not illustrated or saved", async () => {
  const mock = service([]);
  prepareImageAdvance(mock);
  mock.context.images = 0;
  vm.runInNewContext(`
    reviewQualityContent = async () => ["context"];
    generateChapterImage = async () => { images++; return "image"; };
  `, mock.context);
  await assert.rejects(mock.advance("a".repeat(64), 0, null, "owner", 0), /needs improvement: context/);
  assert.equal(mock.context.images, 0);
  assert.equal(mock.calls.length, 0);
  assert.match(String(mock.generationCalls.at(-1)[0]), /release_standard_story_generation$/);
});

test("standard opening review checks the concept and character details and retries once", async () => {
  const mock = service([]);
  const generate = vm.runInNewContext("generateReviewedStoryOpening", mock.context);
  mock.context.reviewPrompts = [];
  mock.context.writerPrompts = [];
  vm.runInNewContext(`
    generateNextChapter = async prompt => {
      writerPrompts.push(prompt);
      return {title:"Chapter",scene:"Mia follows the bridge.",activity:"Why?",choices:["Go","Wait"]};
    };
    reviewQualityContent = async prompt => {
      reviewPrompts.push(prompt);
      return reviewPrompts.length === 1 ? ["continuity"] : [];
    };
  `, mock.context);
  const result = await generate("Write a chapter", [{name:"Mia",gender:"girl",item:"compass"}],
    "children", "en", "Find the moonstone", false);
  assert.equal(result.title, "Chapter");
  assert.equal(mock.context.writerPrompts.length, 2);
  assert.match(mock.context.writerPrompts[1], /continuity/);
  for (const text of ["Find the moonstone", "compass", "Final chapter: false"]) {
    assert.ok(mock.context.reviewPrompts[0].includes(text));
  }
});

test("standard openings fail rather than publish after a repeated failed or invalid quality review", async () => {
  for (const invalid of [false, true]) {
    const mock = service(invalid ? [completion(JSON.stringify({approved:true, issues:["continuity"]}))] : []);
    const generate = vm.runInNewContext("generateReviewedStoryOpening", mock.context);
    mock.context.attempts = 0;
    vm.runInNewContext(`
      generateNextChapter = async () => {
        attempts++;
        return {title:"Chapter",scene:"Mia explores.",activity:"Why?",choices:["Go","Wait"]};
      };
    `, mock.context);
    if (!invalid) vm.runInNewContext('reviewQualityContent = async () => ["relevance"];', mock.context);
    await assert.rejects(generate("Write a chapter", [{name:"Mia",gender:"girl"}],
      "children", "en", "A quest", false), invalid ? /quality check returned an invalid result/i : /needs improvement: relevance/i);
    assert.equal(mock.context.attempts, invalid ? 1 : 2);
  }
});

test("standard opening uses the real review response contract before accepting a corrected draft", async () => {
  const mock = service([
    completion(JSON.stringify({approved:false, issues:["context"]})),
    completion(JSON.stringify({approved:true, issues:[]})),
  ]);
  const generate = vm.runInNewContext("generateReviewedStoryOpening", mock.context);
  vm.runInNewContext(`generateNextChapter = async () =>
    ({title:"End",scene:"Mia returns the moonstone.",activity:"How?",choices:["Reflect","Remember"]});`, mock.context);
  await generate("Write a story", [{name:"Mia",gender:"girl"}], "children", "en", "Find the moonstone", true);
  assert.equal(mock.calls.length, 2);
  const review = JSON.parse(mock.calls[0][1].body).messages[1].content;
  assert.match(review, /Final chapter: true/);
  assert.match(review, /Find the moonstone/);
});

test("mystery continuation stages the chapter privately rather than publishing it", async () => {
  const mock = service([Response.json("33333333-3333-4333-8333-333333333333")]);
  prepareImageAdvance(mock);
  mock.context.testSession.mystery_mode = true;
  mock.context.testSession.generated_story.chapters[0].image_path =
    "a".repeat(64) + "/22222222-2222-4222-8222-222222222222/11111111-1111-4111-8111-111111111111/chapter-0.jpg";
  mock.context.privateCase = {revision: "44444444-4444-4444-8444-444444444444",
    plan: {title: "Missing key", premise: "A key is missing.", solution: "A private solution",
      roles: [{role: "Investigator", secret: "Alice's private secret", clue: "Alice's private clue", is_villain: true}]}};
  vm.runInNewContext(`
    serviceRpc = async () => privateCase;
    screenMysteryFields = async fields => { globalThis.screenedFields = fields; };
    reviewMysteryContent = async prompt => { globalThis.qualityPrompt = prompt; return []; };
    generateNextChapter = async prompt => {
      globalThis.mysteryPrompt = prompt;
      return {title:"Next",scene:"Alice continues.",activity:"How?",choices:["Go","Stay"]};
    };
    generateChapterImage = async () => "private-image";
  `, mock.context);
  const result = await mock.advance("a".repeat(64), 0, null, "owner", 0);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {review_pending: true});
  assert.match(mock.context.mysteryPrompt, /A private solution/);
  assert.match(mock.context.mysteryPrompt, /Investigator/);
  assert.doesNotMatch(mock.context.mysteryPrompt, /Alice's private secret|Alice's private clue|"is_villain"/);
  assert.match(mock.context.qualityPrompt, /Alice's private clue/);
  assert.match(mock.context.qualityPrompt, /"selected_choice":"Go"/);
  assert.match(mock.context.qualityPrompt, /Opening chapter: false/);
  assert.match(mock.context.qualityPrompt, /Player names in the same order.*\["Alice"\]/);
  assert.doesNotMatch(mock.context.qualityPrompt, /image_path|chapter-0\.jpg/);
  assert.ok(mock.context.screenedFields.includes("Alice continues."));
  assert.match(String(mock.generationCalls[0][0]), /claim_story_mystery_chapter$/);
  assert.match(String(mock.generationCalls[1][0]), /release_story_mystery_chapter$/);
  assert.match(String(mock.calls[0][0]), /stage_story_mystery_chapter$/);
  const args = JSON.parse(mock.calls[0][1].body);
  assert.equal(args.p_case_revision, mock.context.privateCase.revision);
  assert.equal(args.p_generated_story.chapters[1].scene, "Alice continues.");
  assert.equal(args.p_generated_story.chapters[1].recap, "Alice began her quest and chose to go.");
  assert.ok(mock.context.screenedFields.includes("Alice began her quest and chose to go."));
  assert.match(mock.context.qualityPrompt, /Alice began her quest and chose to go/);
});

test("mystery chapters retry private leaks without sending private fields to the writer", async () => {
  const mock = service([]);
  const generate = vm.runInNewContext("generateReviewedMysteryChapter", mock.context);
  mock.context.prompts = [];
  mock.context.reviews = [];
  vm.runInNewContext(`
    generateNextChapter = async prompt => {
      prompts.push(prompt);
      return {title:"Chapter",scene:"A scene.",activity:"What next?",choices:["Go","Stay"]};
    };
    reviewMysteryContent = async prompt => {
      reviews.push(prompt);
      return reviews.length === 1 ? ["privacy"] : [];
    };
  `, mock.context);
  const plan = {solution: "Private solution", roles: [{secret: "Hidden secret", clue: "Hidden clue"}]};
  const chapter = await generate("Public guidance", plan, [{name: "Alice", gender: "girl"}],
    "children", 2, "en", {published: [], selected_choice: "Go"}, false, false);
  assert.equal(chapter.title, "Chapter");
  assert.equal(mock.context.prompts.length, 2);
  assert.ok(mock.context.prompts.every(prompt => !/Hidden secret|Hidden clue/.test(prompt)));
  assert.match(mock.context.reviews[0], /Hidden secret/);
  assert.match(mock.context.reviews[0], /selected_choice/);
  assert.match(mock.context.prompts[1], /previous draft failed private quality review/i);
});

test("mystery chapters fail closed after two rejected drafts", async () => {
  const mock = service([]);
  const generate = vm.runInNewContext("generateReviewedMysteryChapter", mock.context);
  vm.runInNewContext(`
    generateNextChapter = async () => ({title:"Chapter",scene:"A scene.",activity:"What next?",choices:["Go","Stay"]});
    reviewMysteryContent = async () => ["privacy"];
  `, mock.context);
  await assert.rejects(generate("Prompt", {}, [{name: "Alice", gender: "girl"}],
    "children", 2, "en", {}, false, false), /chapter needs improvement: privacy/i);
});

test("mystery opening retries missing public context without revealing private details", async () => {
  const mock = service([]);
  const generate = vm.runInNewContext("generateReviewedMysteryChapter", mock.context);
  mock.context.prompts = [];
  mock.context.reviews = [];
  vm.runInNewContext(`
    generateNextChapter = async prompt => {
      prompts.push(prompt);
      return {title:"Opening",scene:"A scene.",activity:"What next?",choices:["Go","Stay"]};
    };
    reviewMysteryContent = async (prompt, issues) => {
      reviews.push({prompt, issues});
      return reviews.length === 1 ? ["context"] : [];
    };
  `, mock.context);
  const plan = {solution: "Private solution", roles: [{secret: "Hidden secret", clue: "Hidden clue"}]};
  await generate("Public guidance", plan, [{name: "Test 3", gender: "girl"}],
    "children", 2, "en", {published: []}, false, true);
  assert.match(mock.context.reviews[0].prompt, /Opening chapter: true/);
  assert.match(mock.context.reviews[0].prompt, /Player names in the same order.*\["Test 3"\]/);
  assert.ok(mock.context.reviews[0].issues.includes("context"));
  assert.match(mock.context.prompts[1], /publicly known event, setting and relevant people/i);
  assert.doesNotMatch(mock.context.prompts[1], /Private solution|Hidden secret|Hidden clue/);
});

test("rejected mystery continuations release the hold without creating artwork or staging a draft", async () => {
  const mock = service([]);
  prepareImageAdvance(mock);
  mock.context.testSession.mystery_mode = true;
  mock.context.privateCase = {revision: "44444444-4444-4444-8444-444444444444",
    plan: {title: "Missing key", premise: "A key is missing.", solution: "A private solution",
      roles: [{role: "Investigator", secret: "Hidden secret", clue: "Hidden clue", is_villain: true}]}};
  vm.runInNewContext(`
    serviceRpc = async () => privateCase;
    reviewMysteryContent = async () => ["privacy"];
    generateChapterImage = async () => { throw new Error("Artwork must not be generated"); };
  `, mock.context);
  await assert.rejects(mock.advance("a".repeat(64), 0, null, "owner", 0), /chapter needs improvement: privacy/i);
  assert.equal(mock.calls.length, 0);
  assert.match(String(mock.generationCalls.at(-1)[0]), /release_story_mystery_chapter$/);
});

test("mystery opening is generated only for an approved case and staged for review", async () => {
  const mock = service([]);
  prepareImageAdvance(mock);
  mock.context.testSession.started = false;
  mock.context.testSession.generated_story = null;
  mock.context.testSession.difficulty = "medium";
  mock.context.testSession.story_language = "en";
  const env = mock.context.Deno.env.get;
  mock.context.Deno.env.get = key => key === "STORY_MYSTERY_DEV_ENABLED" ? "true" : env(key);
  mock.context.openingCalls = [];
  vm.runInNewContext(`
    requireParent = async () => "owner";
    getSessionById = async () => ({session:testSession,participantSlot:0});
    generateNextChapter = async prompt => { globalThis.openingPrompt = prompt;
      return {title:"Opening",scene:"Alice arrives.",activity:"What happened?",choices:["Go","Stay"],
        english:{title:"Translated opening",sentences:[{source:"Alice arrives.",translation:"Alice arrives."}],
          activity:"What happened?",choices:["Go","Stay"]}}; };
    screenMysteryFields = async fields => { globalThis.openingScreenedFields = fields; };
    generateChapterImage = async () => "private-opening-image";
    serviceRpc = async (name,args) => {
      openingCalls.push({name,args});
      if (name === "get_story_mystery_context") return {revision:"44444444-4444-4444-8444-444444444444",
        plan:{title:"Missing key",premise:"A key is missing.",solution:"Private solution",
          roles:[{role:"Investigator",secret:"Hidden secret",clue:"Hidden clue",is_villain:true}]}};
      if (name === "claim_story_mystery_opening") return true;
      if (name === "stage_story_mystery_chapter") return "33333333-3333-4333-8333-333333333333";
      throw new Error("Unexpected RPC");
    };
  `, mock.context);
  const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST", body: JSON.stringify({action: "prepare_mystery_opening", session_id: mock.context.testSession.id})
  }));
  assert.equal(result.status, 200);
  assert.match(mock.context.openingPrompt, /Private solution/);
  assert.match(mock.context.openingPrompt, /Investigator/);
  assert.match(mock.context.openingPrompt, /what has happened, who is affected/i);
  assert.match(mock.context.openingPrompt, /exact listed name and public role/i);
  assert.match(mock.context.openingPrompt, /100 to 150 words, within 1400 characters/i);
  assert.doesNotMatch(mock.context.openingPrompt, /Hidden secret|Hidden clue|"is_villain"/);
  assert.ok(mock.context.openingScreenedFields.some(field => field.includes("Translated opening")));
  const staged = mock.context.openingCalls.find(call => call.name === "stage_story_mystery_chapter").args;
  assert.equal(staged.p_expected_chapter, -1);
  assert.equal(staged.p_generated_story.chapters[0].title, "Opening");
  assert.doesNotMatch(JSON.stringify(await result.json()), /Private solution|Alice arrives/);
});

test("mystery chapter context rejects missing roles rather than omitting case details", () => {
  const mock = service([]);
  const context = vm.runInNewContext("mysteryChapterContext", mock.context);
  assert.throws(() => context({title: "Case", premise: "Premise", solution: "Solution", roles: []},
    [{name: "Alice", gender: "girl"}]), /case is incomplete/i);
  const legacy = {title: "Case", premise: "Premise", solution: "Solution", roles: [{role: "Investigator"}]};
  assert.equal("victim" in context(legacy, [{name: "Alice", gender: "girl"}]), false);
  const withVictim = {...legacy, victim: {name: "Morgan", description: "Curator", secret: "not public"}};
  assert.deepEqual(JSON.parse(JSON.stringify(context(withVictim, [{name: "Alice", gender: "girl"}]).victim)),
    {name: "Morgan", description: "Curator"});
  assert.throws(() => context({...legacy, victim: {name: "Morgan"}}, [{name: "Alice", gender: "girl"}]),
    /victim is incomplete/i);
});

test("mystery draft artwork is available only through an owner-scoped revision lookup", async () => {
  const sessionId = "22222222-2222-4222-8222-222222222222";
  const revision = "33333333-3333-4333-8333-333333333333";
  const imagePath = createHash("sha256").update("owner").digest("hex") + "/" + sessionId +
    "/11111111-1111-4111-8111-111111111111/chapter-1.jpg";
  const mock = service([new Response("jpeg")]);
  mock.context.privateImage = imagePath;
  vm.runInNewContext(`requireParent = async () => "owner";
    serviceRpc = async (_name,args) => { globalThis.imageLookup = args; return privateImage; };`, mock.context);
  const request = () => new Request("https://storybridge.test/story-ai", {
    method: "POST", body: JSON.stringify({action: "mystery_review_image", session_id: sessionId, revision})
  });
  const result = await mock.handler()(request());
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.equal(mock.context.imageLookup.p_parent_id, "owner");
  assert.equal(mock.context.imageLookup.p_revision, revision);
  mock.context.privateImage = null;
  assert.equal((await mock.handler()(request())).status, 404);
  assert.equal(mock.calls.length, 1);
});

test("authenticated hosts advance for the active slot without a player token", async () => {
  const mock = service([Response.json({chapter: 1})]);
  prepareImageAdvance(mock);
  mock.context.testSession.participants.push({name: "Pip", gender: "boy"});
  mock.context.testSession.participant_count = 2;
  mock.context.testSession.turn_order = [1, 0];
  vm.runInNewContext(`
    requireParent = async () => "owner";
    getSessionById = async (id, slot, parent) => {
      globalThis.hostLookup = {id, slot, parent};
      return {session: testSession, participantSlot: slot};
    };
    generateChapterImage = async () => "generated-image";
  `, mock.context);
  const sessionId = mock.context.testSession.id;
  const result = await mock.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST", body: JSON.stringify({action: "advance", as_game_master: true, session_id: sessionId,
      participant_slot: 1, expected_chapter: 0, choice_index: 1}),
  }));
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(mock.context.hostLookup)), {id: sessionId, slot: 1, parent: "owner"});
  assert.match(String(mock.calls[0][0]), /advance_standard_story_generation$/);
  const args = JSON.parse(mock.calls[0][1].body);
  assert.equal(args.p_slot, 1);
  assert.equal(args.p_parent_id, "owner");
  assert.equal(args.p_token, null);
  assert.equal(args.p_generated_story.choice_history[0].turn_player, "Pip");
});

test("host choice rejects unauthenticated, foreign and stale player requests", async () => {
  const sessionId = "22222222-2222-4222-8222-222222222222";
  const base = {action: "advance", session_id: sessionId, participant_slot: 1, expected_chapter: 0, choice_index: 0};
  const anonymous = service([]);
  const denied = await anonymous.handler()(new Request("https://storybridge.test/story-ai", {
    method: "POST", body: JSON.stringify(base),
  }));
  assert.equal(denied.status, 400);
  assert.equal(anonymous.calls.length, 0);
  for (const [owner, slot, status] of [["other", 0, 403], ["owner", 1, 409]]) {
    const mock = service([]);
    prepareImageAdvance(mock);
    mock.context.hostOwner = owner;
    vm.runInNewContext(`requireParent = async () => hostOwner;
      getSessionById = async (_id, participantSlot) => ({session: testSession, participantSlot});`, mock.context);
    const response = await mock.handler()(new Request("https://storybridge.test/story-ai", {
      method: "POST", body: JSON.stringify({...base, as_game_master: true, participant_slot: slot}),
    }));
    assert.equal(response.status, status);
    assert.equal(mock.generationCalls.length, 0);
    assert.equal(mock.calls.length, 0);
  }
});

test("choice preparation overlaps independent checks before starting generation", async () => {
  const mock = service([]);
  prepareImageAdvance(mock);
  let releaseTwist, releaseBan;
  mock.context.twistWait = new Promise(resolve => { releaseTwist = resolve; });
  mock.context.banWait = new Promise(resolve => { releaseBan = resolve; });
  mock.context.stages = [];
  vm.runInNewContext(`
    getStoryTwist = async () => { stages.push("twist"); await twistWait; return null; };
    assertNotBanned = async () => { stages.push("ban"); await banWait; };
    generateNextChapter = async () => { stages.push("generate"); throw new Error("stop"); };
  `, mock.context);
  const pending = mock.advance("a".repeat(64), 0, null, "owner", 0);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(Array.from(mock.context.stages), ["twist", "ban"]);
  releaseTwist();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(Array.from(mock.context.stages), ["twist", "ban"]);
  releaseBan();
  await assert.rejects(pending, /stop/);
  assert.deepEqual(Array.from(mock.context.stages), ["twist", "ban", "generate"]);
});

test("a successful fallback saves and advances the story without pausing", async () => {
  const mock = service([
    failure(400, "moderation_blocked"), moderation(), description("A path through the forest"), moderation(),
    new Response(JSON.stringify({data: [{b64_json: "aW1hZ2U="}]})),
    new Response("", {status: 200}),
    new Response(JSON.stringify({chapter: 1}))
  ]);
  prepareImageAdvance(mock);
  const result = await mock.advance("a".repeat(64), 0, null, "owner", 0);
  assert.equal(result.chapter, 1);
  assert.equal(mock.generationCalls.length, 2);
  assert.match(mock.generationCalls[0][0], /claim_standard_story_generation$/);
  assert.match(mock.generationCalls[1][0], /release_standard_story_generation$/);
  assert.equal(JSON.parse(mock.generationCalls[0][1].body).p_generation_id,
    JSON.parse(mock.generationCalls[1][1].body).p_generation_id);
  assert.equal(mock.calls.length, 7);
  assert.match(mock.calls[6][0], /advance_standard_story_generation$/);
  const saved = JSON.parse(mock.calls[6][1].body);
  assert.equal(saved.p_generated_story.chapters[1].title, "Next");
  assert.match(saved.p_generated_story.chapters[1].image_path, /chapter-2\.jpg$/);
});

test("a choice cannot generate a chapter before the host finishes discussion", async () => {
  const mock = service([]);
  prepareImageAdvance(mock);
  mock.context.testSession.discussion_complete = false;
  await assert.rejects(mock.advance("a".repeat(64), 0, null, "owner", 0), /finish the discussion/i);
  assert.equal(mock.calls.length, 0);
});

test("a rejected fallback pauses rather than advancing the chapter", async () => {
  const mock = service([
    failure(400, "moderation_blocked"), moderation(), description("A path through the forest"), moderation(),
    failure(400, "moderation_blocked"),
    new Response(JSON.stringify("paused"))
  ]);
  prepareImageAdvance(mock);
  await assert.rejects(mock.advance("a".repeat(64), 0, null, "owner", 0),
    /story-related replacement was also rejected.*timer is paused/i);
  assert.equal(mock.calls.length, 6);
  assert.match(mock.calls[5][0], /pause_timer_after_image_rejection$/);
  assert.match(mock.generationCalls[1][0], /release_standard_story_generation$/);
});

test("an existing generation prevents another chapter request", async () => {
  const mock = service([]);
  prepareImageAdvance(mock);
  mock.context.generationResponses = [Response.json(false)];
  await assert.rejects(mock.advance("a".repeat(64), 0, null, "owner", 0), /already being created/i);
  assert.equal(mock.calls.length, 0);
  assert.equal(mock.generationCalls.length, 2);
});

test("an unconfirmed generation claim is cleared and does not start AI", async () => {
  for (const response of [new TypeError("network"), new Response("not json"), Response.json(null)]) {
    const mock = service([]);
    prepareImageAdvance(mock);
    mock.context.generationResponses = [response];
    await assert.rejects(mock.advance("a".repeat(64), 0, null, "owner", 0));
    assert.equal(mock.calls.length, 0);
    assert.equal(mock.generationCalls.length, 2);
    assert.match(mock.generationCalls[1][0], /release_standard_story_generation$/);
  }
});

test("other image errors are not reported as safety rejections", async () => {
  const mock = service([failure(400, "invalid_model")]);
  vm.runInNewContext('sha256 = async () => "owner-hash";', mock.context);
  await assert.rejects(
    mock.image({title: "A path", scene: "A forest"}, [{name: "Alice", gender: "girl"}],
      "A quest", "owner", "session", 1, "generation", "children"),
    /couldn't create a chapter illustration/
  );
  assert.equal(mock.calls.length, 1);
});

test("a rejected next illustration pauses the same story and explains the result", async () => {
  for (const [result, message] of [
    [new Response(JSON.stringify("paused")), /timer is paused/],
    [new Response(JSON.stringify("expired")), /timer expired/],
    [new Response(JSON.stringify("changed")), /adventure changed/],
    [new Response("unavailable", {status: 503}), /pause couldn't be confirmed/],
    [new TypeError("network"), /pause couldn't be confirmed/]
  ]) {
    const mock = service([result]);
    mock.context.testSession = {
      id: "session", parent_id: "owner", chapter: 0, chapter_count: 2,
      participants: [{name: "Alice", gender: "girl"}], participant_count: 1,
      turn_order: [0], turn_position: 0, started: true, ended: false, paused: false,
      remaining_seconds: 160, choice_override: false, challenge: null, challenge_solved: false, discussion_complete: true,
      audience: "children", concept: "A quest", tone: "wonder", discussion_notes: {},
      generated_story: {chapters: [{title: "First", scene: "Alice starts.", activity: "Why?", choices: ["Go", "Stay"]}]}
    };
    vm.runInNewContext(`
      getSession = async () => ({session: testSession, participantSlot: 0});
      getStoryTwist = async () => null;
      generateStoryRecap = async () => ({text: "Alice chose to go."});
      generateNextChapter = async () => ({title: "Next", scene: "Alice continues.", activity: "How?", choices: ["Go", "Stay"]});
      reviewQualityContent = async () => [];
    assertNotBanned = async () => {};
    screenContent = async () => {};
      generateChapterImage = async () => { throw new ImageModerationError(); };
      getSupabaseConfig = () => ({url: "https://example.test", serviceKey: "test"});
    `, mock.context);
    await assert.rejects(mock.advance("a".repeat(64), 0, null, "owner"), message);
    assert.equal(mock.calls.length, 1);
    assert.match(mock.calls[0][0], /pause_timer_after_image_rejection$/);
    const body = JSON.parse(mock.calls[0][1].body);
    assert.equal(body.p_session_id, "session");
    assert.equal(body.p_expected_chapter, 0);
    assert.equal(body.p_expected_story.chapters[0].title, "First");
  }
});

test("malformed generated story data gets one corrected generation", async () => {
  const valid = {title: "The path", scene: "Alice sees a path.", activity: "Where might it lead?", choices: ["Go", "Wait"]};
  const mock = service([completion("{invalid"), completion(JSON.stringify(valid))]);
  const chapter = await mock.chapter("Write a story", ["Alice"], "children");
  assert.equal(chapter.title, "The path");
  assert.equal(mock.calls.length, 2);
  assert.match(JSON.parse(mock.calls[1][1].body).messages[1].content, /Output format reminder/);
});

test("repeated provider errors do not trigger an additional content retry", async () => {
  const mock = service([failure(503, "server_error", {"retry-after": "0"}), failure(503, "server_error")]);
  await assert.rejects(mock.chapter("Write a story", ["Alice"], "children"), /couldn't complete/);
  assert.equal(mock.calls.length, 2);
});

test("chapter illustrations are retained when a save outcome is uncertain", async () => {
  for (const [response, shouldClean] of [
    [failure(400, "invalid"), true],
    [failure(502, "gateway_error"), false],
    [new TypeError("network"), false]
  ]) {
    const mock = service([response]);
    mock.context.testSession = {
      id: "session", parent_id: "owner", chapter: 0, chapter_count: 2,
      participants: [{name: "Alice", gender: "girl"}], participant_count: 1,
      turn_order: [0], turn_position: 0, started: true, ended: false, paused: true,
      remaining_seconds: 160, choice_override: false, challenge: null, challenge_solved: false, discussion_complete: true,
      audience: "children", concept: "A quest", tone: "wonder", discussion_notes: {},
      generated_story: {chapters: [{title: "First", scene: "Alice starts.", activity: "Why?", choices: ["Go", "Stay"]}]}
    };
    mock.context.cleaned = [];
    vm.runInNewContext(`
      getSession = async () => ({session: testSession, participantSlot: 0});
      getStoryTwist = async () => null;
      generateStoryRecap = async () => ({text: "Alice chose to go."});
      generateNextChapter = async () => ({title: "Next", scene: "Alice continues.", activity: "How?", choices: ["Go", "Stay"]});
      reviewQualityContent = async () => [];
    assertNotBanned = async () => {};
    screenContent = async () => {};
      generateChapterImage = async () => "generated-image";
      removeStoredImages = async paths => cleaned.push(...paths);
      getSupabaseConfig = () => ({url: "https://example.test", serviceKey: "test"});
    `, mock.context);
    await assert.rejects(mock.advance("a".repeat(64), 0, null, "owner"));
    assert.equal(mock.calls.length, 1);
    assert.equal(mock.context.cleaned.length, shouldClean ? 1 : 0);
  }
});

test("a stale choice is rejected before generating or saving another chapter", async () => {
  const mock = service([]);
  mock.context.testSession = {parent_id: "owner", chapter: 1};
  vm.runInNewContext("getSession = async () => ({session: testSession, participantSlot: 0});", mock.context);
  await assert.rejects(mock.advance("a".repeat(64), 0, null, "owner", 0), /moved on/i);
  assert.equal(mock.calls.length, 0);
});

test("a safety-paused adventure rejects choices before generating images", async () => {
  const mock = service([]);
  mock.context.testSession = {parent_id: "owner", chapter: 0, image_safety_paused: true};
  vm.runInNewContext("getSession = async () => ({session: testSession, participantSlot: 0});", mock.context);
  await assert.rejects(mock.advance("a".repeat(64), 0, null, "owner", 0), /Resume the safety-paused timer/);
  assert.equal(mock.calls.length, 0);
});

function diceAdvance(roll) {
  const mock = service([
    new Response(JSON.stringify({data: [{b64_json: "aW1hZ2U="}]})),
    new Response("", {status: 200}),
    new Response(JSON.stringify({chapter: 1}))
  ]);
  prepareImageAdvance(mock);
  mock.context.crypto.getRandomValues = array => { array[0] = roll; return array; };
  mock.context.testSession.dice_chapters = [0];
  mock.context.testSession.generated_story.chapters[0].choices = ["A", "B", "C", "D", "E", "F"];
  return mock;
}

test("a dice chapter rolls a random face, and the host can override it", async () => {
  const rolled = diceAdvance(14);
  await rolled.advance("a".repeat(64), null, null, "owner", 0);
  assert.equal(JSON.parse(rolled.calls[2][1].body).p_choice_index, 2);
  const forced = diceAdvance(0);
  await forced.advance("a".repeat(64), 5, null, "owner", 0);
  assert.equal(JSON.parse(forced.calls[2][1].body).p_choice_index, 5);
});

test("players cannot pick their own face on a dice chapter", async () => {
  const mock = diceAdvance(0);
  vm.runInNewContext("verifyPlayerConnection = async () => {};", mock.context);
  await assert.rejects(mock.advance("a".repeat(64), 3, "conn", null, 0), /Roll the dice/);
  assert.equal(mock.calls.length, 0);
});

test("flagged content is kept, reported, and rejected with a warning; repeated flags suspend the host", async () => {
  const calls = [];
  const rpc = (name, args) => { calls.push([name, args]); return name === "record_moderation_incident" ?
    {incident_id: "i1", strikes: args.p_counts ? 3 : 1, banned: args.p_counts, host_email: "h@example.test"} : null; };
  const mock = service([
    new Response(JSON.stringify({results: [{flagged: true, categories: {violence: true, hate: false}}]})),
    new Response(JSON.stringify({results: [{flagged: true, categories: {violence: true}}]})),
    new Response(JSON.stringify({results: [{flagged: true, categories: {violence: true}}]})),
    new Response(JSON.stringify({results: [{flagged: false, categories: {}}]}))
  ]);
  mock.context.testRpc = rpc;
  vm.runInNewContext(`
    serviceRpc = async (name, args) => testRpc(name, args);
    hostEmail = async () => "h@example.test";
    sendModerationEmail = async (incident) => { testEmail = incident; return true; };
  `, mock.context);
  const screen = vm.runInNewContext("screenContent", mock.context);
  const options = {text: "bad idea", parentId: "owner", sessionId: null, stage: "story concept",
    audience: "children", countsTowardBan: false, hostFacing: true};
  await assert.rejects(screen(options), /Content warning.*reported to our support team/);
  assert.equal(calls[0][0], "record_moderation_incident");
  assert.deepEqual(Array.from(mock.context.testEmail.categories), ["violence"]);
  assert.equal(calls[1][0], "mark_moderation_emailed");
  await assert.rejects(screen({...options, countsTowardBan: true}), /suspended/);
  await assert.rejects(screen({...options, hostFacing: false}), /Ask your Game Master/);
  await screen({...options, text: "a friendly dragon"});
});
