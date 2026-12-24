const test = require("node:test");
const assert = require("node:assert/strict");

const userId = "11111111-1111-4111-8111-111111111111";
const sessionId = "22222222-2222-4222-8222-222222222222";

function content(stone = "leaf", palette = "forest") {
  return {
    theme: { title: "Forest Quest", stone, palette, landscape: "A friendly enchanted woodland map",
      stoneDetail: "A polished acorn-shaped stone covered in tiny glowing leaves" },
    challenges: Array.from({ length: 16 }, (_, index) => ({
      scene: `At gate ${index + 1}, the blue key opens the lock.`,
      question: `Which key opens gate ${index + 1}?`, answers: ["Gold", "Blue", "Green"], correctIndex: 1,
    })),
    effects: ["A breeze helps you.", "A root crosses the path.", "A friend shares a gift.", "A gust scatters a token.",
      "A secret trail leads to a landmark.", "A friendly guide shows a hidden route."],
  };
}

async function setup(options = {}) {
  const { createGenerationHandler } = await import("../supabase/functions/game-ai/generation-handler.mjs");
  const { createChallengePuzzles } = await import("../supabase/functions/game-ai/challenge-puzzles.mjs");
  const calls = [];
  let moderationCount = 0;
  let imageCount = 0;
  let textCount = 0;
  let reviewCount = 0;
  const handler = createGenerationHandler({
    url: "https://example.test", anonKey: "public", serviceKey: "private",
    openAIKey: "test-key",
    createPuzzles: (audience, difficulty) => createChallengePuzzles(audience, difficulty, () => 0),
    fetchImpl: async (url, request) => {
      calls.push({ url, request });
      if (url.endsWith("/auth/v1/user")) return options.unauthorised ?
        Response.json({}, { status: 401 }) : Response.json({ id: userId });
      if (url.endsWith("/game_map_context")) return Response.json({ title: "Forest Quest", palette: "forest", landscape: "A woodland map" });
      if (url.endsWith("/game_generation_layout")) return Response.json({
        boardSize: options.boardSize === undefined ? 100 : options.boardSize,
        cardStones: options.cardStones || [3], challengeStones: [6]
      });
      if (url.includes("/rest/v1/rpc/")) return new Response(null, { status: 204 });
      if (url.endsWith("/moderations")) {
        moderationCount++;
        if (options.moderationUnavailable) return Response.json({}, { status: 503 });
        return Response.json({ results: [{ flagged: options.flagAt === moderationCount }] });
      }
      if (url.endsWith("/chat/completions")) {
        if (options.textRejected) return Response.json({}, { status: 400 });
        if (JSON.parse(request.body).response_format.json_schema.name === "game_quality_review") {
          const review = options.reviews ? options.reviews[Math.min(reviewCount, options.reviews.length - 1)] : {passed: true};
          reviewCount++;
          return Response.json({ choices: [{ message: { content: JSON.stringify(review) } }] });
        }
        const answer = options.contents ? options.contents[Math.min(textCount, options.contents.length - 1)] :
          (options.content || content());
        textCount++;
        return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
      }
      if (url.endsWith("/images/generations")) {
        imageCount++;
        if ((options.failFirstImage && imageCount === 1) || (options.failSecondImage && imageCount === 2)) {
          return Response.json({}, { status: 503 });
        }
        return Response.json({ data: [{ b64_json: "/9j/2Q==" }] });
      }
      throw new Error("Unexpected request");
    },
  });
  const call = (action = "generate") => handler(new Request("https://example.test", {
    method: "POST", headers: { authorization: "Bearer user-session" },
    body: JSON.stringify({ action, sessionId, concept: options.concept === undefined ? "A dragon in a forest" : options.concept, audience: options.audience || "children",
      difficulty: options.difficulty, players: ["PRIVATE_PLAYER_NAME"] }),
  }));
  return { calls, call };
}

test("game ideas accept 4,000 characters, including JSON escapes, and screen the entire idea", async () => {
  const concept = '"'.repeat(3999) + "z";
  const accepted = await setup({concept});
  assert.equal((await accepted.call()).status, 200);
  const moderation = accepted.calls.find(call => call.url.endsWith("/moderations"));
  assert.equal(JSON.parse(moderation.request.body).input, concept);
  const rejected = await setup({concept: concept + "z"});
  assert.equal((await rejected.call()).status, 400);
  assert.equal(rejected.calls.length, 0);
});

test("game preparation creates themed cards and a map only after safety checks", async () => {
  const { calls, call } = await setup();
  const response = await call();
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).theme, { title: "Forest Quest", stone: "leaf", palette: "forest" });
  const store = calls.find(call => call.url.endsWith("/game_store_generated_tokens"));
  const saved = JSON.parse(store.request.body);
  assert.equal(saved.p_parent_id, userId);
  assert.equal(saved.p_theme.characters, undefined);
  assert.equal(saved.p_theme.adventureVersion, 1);
  assert.equal(saved.p_theme.routes.length, 3);
  assert.equal(saved.p_cards.filter(card => card.interaction).length, 4);
  assert.equal(saved.p_cards.length, 22);
  assert.deepEqual(saved.p_cards.slice(20).map(card => card.type), ["jump", "jump"]);
  assert.notEqual(saved.p_cards[20].stone, saved.p_cards[21].stone);
  assert.ok(saved.p_cards.slice(20).every(card => card.stone > 0 && card.stone < 100));
  assert.equal(saved.p_cards[0].correctIndex, 0);
  assert.equal(saved.p_cards[0].answers[0], "6");
  assert.match(saved.p_cards[0].text, /There are 8 lanterns. 2 go out/);
  assert.doesNotMatch(saved.p_cards[0].text, /Which key opens/);
  assert.match(saved.p_cards[16].text, /Move forward 2 stones/);
  assert.equal(saved.p_map_base64, "/9j/2Q==");
  assert.equal(saved.p_stone_base64, "/9j/2Q==");
  assert.equal(calls.filter(call => call.url.endsWith("/moderations")).length, 2);
  const images = calls.filter(call => call.url.endsWith("/images/generations"));
  assert.equal(images.length, 2);
  assert.equal(calls.filter(item => item.url.endsWith("/game_stage_character_art")).length, 0);
  assert.match(JSON.parse(images[1].request.body).prompt, /acorn-shaped/);
  assert.equal(calls.some(call => call.url.endsWith("/game_release_generation")), false);
  const textRequest = JSON.parse(calls.find(call => call.url.endsWith("/chat/completions")).request.body);
  assert.equal(textRequest.response_format.type, "json_schema");
  assert.equal(textRequest.response_format.json_schema.strict, true);
  assert.equal(textRequest.response_format.json_schema.schema.properties.effects.minItems, 6);
  assert.equal(textRequest.response_format.json_schema.schema.properties.challenges.minItems, 16);
  assert.equal(textRequest.response_format.json_schema.schema.properties.theme.properties.characters, undefined);
  assert.match(textRequest.messages[1].content, /include every clue needed/);
  assert.match(textRequest.messages[1].content, /story event descriptions/);
});

test("game quality review checks the idea and cards, retries a rejected draft and stops on repeated failure", async () => {
  const retried = await setup({reviews: [{passed: false}, {passed: true}]});
  assert.equal((await retried.call()).status, 200);
  const textCalls = retried.calls.filter(call => call.url.endsWith("/chat/completions"));
  assert.equal(textCalls.length, 4);
  const review = JSON.parse(textCalls[1].request.body);
  assert.match(review.messages[1].content, /A dragon in a forest/);
  assert.match(review.messages[1].content, /At gate 1/);
  assert.doesNotMatch(review.messages[1].content, /PRIVATE_PLAYER_NAME/);
  assert.equal(retried.calls.filter(call => call.url.endsWith("/images/generations")).length, 2);

  for (const reviews of [[{passed: false}], [{}]]) {
    const failed = await setup({reviews});
    const response = await failed.call();
    assert.equal(response.status, 502);
    assert.match((await response.json()).error, /quality check/i);
    assert.equal(failed.calls.some(call => call.url.endsWith("/images/generations")), false);
    assert.ok(failed.calls.some(call => call.url.endsWith("/game_release_generation")));
  }
});

test("all supported boards get spaced trails and crowded boards fail before AI requests", async () => {
  for (const boardSize of [20,30,40,50,100,150,200]) {
    const {calls,call} = await setup({boardSize});
    assert.equal((await call()).status, 200);
    const routes = JSON.parse(calls.find(call => call.url.endsWith("/game_store_generated_tokens")).request.body).p_theme.routes;
    assert.equal(routes.length, boardSize >= 100 ? 3 : 2);
    assert.ok(routes.every((route,index) => route.exit < boardSize && ![3,6].includes(route.junction) &&
      (!index || route.junction - routes[index-1].junction >= 5)));
  }
  const crowded = await setup({cardStones: Array.from({length: 99}, (_,index) => index+1)});
  const response = await crowded.call();
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /leave space for separate trails/);
  assert.equal(crowded.calls.some(call => call.url.includes("api.openai.com")), false);
  assert.ok(crowded.calls.some(call => call.url.endsWith("/game_release_generation")));
});

test("missing and repeated scenes are rejected before generating images", async () => {
  const missing = content();
  missing.challenges[0].scene = " ";
  const duplicate = content();
  duplicate.challenges[1].scene = "  AT GATE 1, THE BLUE KEY OPENS THE LOCK.  ";
  for (const invalid of [missing, duplicate]) {
    const { calls, call } = await setup({ content: invalid });
    assert.equal((await call()).status, 502);
    assert.equal(calls.filter(item => item.url.endsWith("/chat/completions")).length, 2);
    assert.equal(calls.some(item => item.url.endsWith("/images/generations")), false);
  }
});

test("the scene and checked puzzle fit the existing 400-character card limit", async () => {
  const valid = content();
  valid.challenges[0].scene = "a".repeat(240);
  const prepared = await setup({ content: valid });
  assert.equal((await prepared.call()).status, 200);
  const saved = JSON.parse(prepared.calls.find(item => item.url.endsWith("/game_store_generated_tokens")).request.body);
  assert.ok(saved.p_cards.every(card => card.text.length <= 400));
  valid.challenges[0].scene += "b";
  const invalid = await setup({ content: valid });
  assert.equal((await invalid.call()).status, 502);
  assert.equal(invalid.calls.some(item => item.url.endsWith("/images/generations")), false);
});

test("invalid AI response shapes are retried before any images are generated", async () => {
  const invalid = content();
  invalid.effects[0] = { text: "A breeze helps you." };
  const { calls, call } = await setup({ contents: [invalid, content()] });
  assert.equal((await call()).status, 200);
  const chats = calls.filter(item => item.url.endsWith("/chat/completions"));
  const reviews = chats.filter(item => JSON.parse(item.request.body).response_format.json_schema.name === "game_quality_review");
  assert.equal(reviews.length, 1);
  assert.equal(chats.length - reviews.length, 2);
  assert.equal(calls.filter(item => item.url.endsWith("/images/generations")).length, 2);
  assert.ok(calls.findIndex(item => item.url.endsWith("/images/generations")) >
    calls.findLastIndex(item => item.url.endsWith("/chat/completions")));
});

test("repeated invalid responses release the lock without generating images", async () => {
  const invalid = content();
  invalid.theme.title = "";
  const { calls, call } = await setup({ content: invalid });
  assert.equal((await call()).status, 502);
  assert.equal(calls.filter(item => item.url.endsWith("/chat/completions")).length, 2);
  assert.equal(calls.some(item => item.url.endsWith("/images/generations")), false);
  assert.equal(calls.some(item => item.url.endsWith("/game_release_generation")), true);
});

test("an unsupported text-model request reports the configuration issue", async () => {
  const { calls, call } = await setup({ textRejected: true });
  const response = await call();
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /text model supports structured outputs/);
  assert.equal(calls.filter(item => item.url.endsWith("/chat/completions")).length, 1);
  assert.equal(calls.some(item => item.url.endsWith("/images/generations")), false);
  assert.equal(calls.some(item => item.url.endsWith("/game_release_generation")), true);
});

test("unsafe or unavailable safety checks stop generation and release the lock", async () => {
  for (const options of [{ flagAt: 1 }, { flagAt: 2 }, { moderationUnavailable: true }]) {
    const { calls, call } = await setup(options);
    const response = await call();
    assert.ok(response.status === 422 || response.status === 502);
    assert.equal(calls.some(call => call.url.endsWith("/images/generations")), false);
    assert.equal(calls.some(call => call.url.endsWith("/game_store_generated_tokens")), false);
    assert.equal(calls.some(call => call.url.endsWith("/game_release_generation")), true);
  }
});

test("invalid AI scenes and unauthorised hosts cannot create a map", async () => {
  const bad = content();
  bad.challenges[0].scene = 7;
  for (const options of [{ content: bad }, { unauthorised: true }]) {
    const { calls, call } = await setup(options);
    const response = await call();
    assert.ok(response.status >= 400);
    assert.equal(calls.some(call => call.url.endsWith("/images/generations")), false);
    assert.equal(calls.some(call => call.url.endsWith("/game_store_generated_tokens")), false);
  }
});

test("a failed stone image does not save a partial game and releases preparation", async () => {
  const { calls, call } = await setup({ failSecondImage: true });
  const response = await call();
  assert.equal(response.status, 502);
  assert.equal(calls.filter(call => call.url.endsWith("/images/generations")).length, 2);
  assert.ok(calls.some(call => call.url.endsWith("/game_release_generation")));
  assert.ok(!calls.some(call => call.url.endsWith("/game_store_generated_tokens")));
  assert.ok(calls.filter(call => call.url.startsWith("https://api.openai.com"))
    .every(call => !String(call.request.body).includes("PRIVATE_PLAYER_NAME")));
});

test("map regeneration keeps cards and stone artwork and uses the saved landscape", async () => {
  const { calls, call } = await setup();
  const response = await call("regenerate_map");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).regenerated, true);
  assert.equal(calls.filter(item => item.url.endsWith("/images/generations")).length, 1);
  assert.match(JSON.parse(calls.find(item => item.url.endsWith("/images/generations")).request.body).prompt, /A woodland map/);
  assert.equal(calls.some(item => item.url.endsWith("/chat/completions")), false);
  assert.equal(calls.some(item => item.url.endsWith("/game_store_generated_tokens")), false);
  assert.equal(calls.some(item => item.url.endsWith("/game_store_map")), true);
});

test("a failed map regeneration releases the lock without replacing the saved map", async () => {
  const { calls, call } = await setup({ failFirstImage: true });
  assert.equal((await call("regenerate_map")).status, 502);
  assert.ok(calls.some(item => item.url.endsWith("/game_release_generation")));
  assert.ok(!calls.some(item => item.url.endsWith("/game_store_map")));
});

test("the selected difficulty guides challenges for children and adults", async () => {
  for (const [audience, difficulty, guidance] of [
    ["children", "easy", /ages 5 to 9/],
    ["children", "medium", /ages 10 to 12/],
    ["children", "hard", /ages 13 to 15/],
    ["adult", "easy", /gentle, single-step/],
    ["adult", "medium", /accessible adult language/],
    ["adult", "hard", /demanding multi-step/],
  ]) {
    const { calls, call } = await setup({ audience, difficulty });
    assert.equal((await call()).status, 200);
    const request = calls.find(item => item.url.endsWith("/chat/completions"));
    assert.match(JSON.parse(request.request.body).messages[1].content, guidance);
  }
  const invalid = await setup({ difficulty: "extreme" });
  assert.equal((await invalid.call()).status, 400);
  assert.equal(invalid.calls.length, 0);
});
