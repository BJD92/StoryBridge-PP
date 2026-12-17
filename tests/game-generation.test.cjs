const test = require("node:test");
const assert = require("node:assert/strict");

const userId = "11111111-1111-4111-8111-111111111111";
const sessionId = "22222222-2222-4222-8222-222222222222";

function content(stone = "leaf", palette = "forest") {
  return {
    theme: { title: "Forest Quest", stone, palette, landscape: "A friendly enchanted woodland map",
      stoneDetail: "A polished acorn-shaped stone covered in tiny glowing leaves" },
    challenges: Array.from({ length: 6 }, (_, index) => ({
      text: `Puzzle ${index + 1}`, answers: ["Gold", "Blue", "Green"], correctIndex: 1,
    })),
    effects: ["A breeze helps you.", "A root crosses the path.", "A friend shares a gift.", "A gust scatters a token."],
  };
}

async function setup(options = {}) {
  const { createGenerationHandler } = await import("../supabase/functions/game-ai/generation-handler.mjs");
  const calls = [];
  let moderationCount = 0;
  let imageCount = 0;
  const handler = createGenerationHandler({
    url: "https://example.test", anonKey: "public", serviceKey: "private",
    openAIKey: "test-key",
    fetchImpl: async (url, request) => {
      calls.push({ url, request });
      if (url.endsWith("/auth/v1/user")) return options.unauthorised ?
        Response.json({}, { status: 401 }) : Response.json({ id: userId });
      if (url.includes("/rest/v1/rpc/")) return new Response(null, { status: 204 });
      if (url.endsWith("/moderations")) {
        moderationCount++;
        if (options.moderationUnavailable) return Response.json({}, { status: 503 });
        return Response.json({ results: [{ flagged: options.flagAt === moderationCount }] });
      }
      if (url.endsWith("/chat/completions")) {
        return Response.json({ choices: [{ message: { content: JSON.stringify(options.content || content()) } }] });
      }
      if (url.endsWith("/images/generations")) {
        imageCount++;
        if (options.failSecondImage && imageCount === 2) return Response.json({}, { status: 503 });
        return Response.json({ data: [{ b64_json: "/9j/2Q==" }] });
      }
      throw new Error("Unexpected request");
    },
  });
  const call = () => handler(new Request("https://example.test", {
    method: "POST", headers: { authorization: "Bearer user-session" },
    body: JSON.stringify({ action: "generate", sessionId, concept: "A dragon in a forest", audience: options.audience || "children",
      difficulty: options.difficulty, players: ["PRIVATE_PLAYER_NAME"] }),
  }));
  return { calls, call };
}

test("game preparation creates themed cards and a map only after safety checks", async () => {
  const { calls, call } = await setup();
  const response = await call();
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).theme, { title: "Forest Quest", stone: "leaf", palette: "forest" });
  const store = calls.find(call => call.url.endsWith("/game_store_generated"));
  const saved = JSON.parse(store.request.body);
  assert.equal(saved.p_parent_id, userId);
  assert.equal(saved.p_cards.length, 10);
  assert.equal(saved.p_cards[0].correctIndex, 1);
  assert.match(saved.p_cards[6].text, /Move forward 2 stones/);
  assert.equal(saved.p_map_base64, "/9j/2Q==");
  assert.equal(saved.p_stone_base64, "/9j/2Q==");
  assert.equal(calls.filter(call => call.url.endsWith("/moderations")).length, 2);
  const images = calls.filter(call => call.url.endsWith("/images/generations"));
  assert.equal(images.length, 2);
  assert.match(JSON.parse(images[1].request.body).prompt, /acorn-shaped/);
  assert.equal(calls.some(call => call.url.endsWith("/game_release_generation")), false);
});

test("unsafe or unavailable safety checks stop generation and release the lock", async () => {
  for (const options of [{ flagAt: 1 }, { flagAt: 2 }, { moderationUnavailable: true }]) {
    const { calls, call } = await setup(options);
    const response = await call();
    assert.ok(response.status === 422 || response.status === 502);
    assert.equal(calls.some(call => call.url.endsWith("/images/generations")), false);
    assert.equal(calls.some(call => call.url.endsWith("/game_store_generated")), false);
    assert.equal(calls.some(call => call.url.endsWith("/game_release_generation")), true);
  }
});

test("invalid AI challenges and unauthorised hosts cannot create a map", async () => {
  const bad = content();
  bad.challenges[0].answers = ["Same", "same", "Other"];
  for (const options of [{ content: bad }, { unauthorised: true }]) {
    const { calls, call } = await setup(options);
    const response = await call();
    assert.ok(response.status >= 400);
    assert.equal(calls.some(call => call.url.endsWith("/images/generations")), false);
    assert.equal(calls.some(call => call.url.endsWith("/game_store_generated")), false);
  }
});

test("a failed stone image does not save a partial game and releases preparation", async () => {
  const { calls, call } = await setup({ failSecondImage: true });
  const response = await call();
  assert.equal(response.status, 502);
  assert.equal(calls.filter(call => call.url.endsWith("/images/generations")).length, 2);
  assert.ok(calls.some(call => call.url.endsWith("/game_release_generation")));
  assert.ok(!calls.some(call => call.url.endsWith("/game_store_generated")));
  assert.ok(calls.filter(call => call.url.startsWith("https://api.openai.com"))
    .every(call => !String(call.request.body).includes("PRIVATE_PLAYER_NAME")));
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
