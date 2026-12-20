import { playTurn, playerView } from "./rules.mjs";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

function response(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers });
}

function secureRandomInt(length) {
  const maximum = Math.floor(0x100000000 / length) * length;
  const value = new Uint32Array(1);
  do crypto.getRandomValues(value); while (value[0] >= maximum);
  return value[0] % length;
}

export function createTurnHandler({ url, serviceKey, fetchImpl = fetch, randomInt = secureRandomInt, now = Date.now }) {
  async function rpc(name, args) {
    const result = await fetchImpl(`${url.replace(/\/$/, "")}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    if (!result.ok) {
      console.error("Game database request failed", { name, status: result.status });
      return { ok: false, status: result.status };
    }
    return { ok: true, data: await result.json() };
  }

  return async function handle(request) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return response({ error: "Use POST for game actions." }, 405);
    try {
      const text = await request.text();
      if (text.length > 2048) return response({ error: "Game action is too large." }, 400);
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        return response({ error: "Game action must be valid JSON." }, 400);
      }
      if (!body || typeof body !== "object" || Array.isArray(body) ||
          typeof body.token !== "string" || !/^[a-f0-9]{64}$/i.test(body.token) ||
          typeof body.connection !== "string" || !/^[a-f0-9]{64}$/i.test(body.connection) ||
          !Number.isSafeInteger(body.revision) || body.revision < 0 ||
          !body.action || typeof body.action !== "object" || Array.isArray(body.action) ||
          !["roll", "boost", "answer", "draw_card", "complete_card", "end_turn",
            "begin_challenge", "use_item", "choose_route"].includes(body.action.type)) {
        return response({ error: "Invalid game action." }, 400);
      }
      const contextResult = await rpc("game_turn_context", { p_token: body.token, p_connection: body.connection });
      if (!contextResult.ok) {
        return contextResult.status === 400 ?
          response({ error: "Your game connection is unavailable. Reconnect and try again." }, 403) :
          response({ error: "The game database is unavailable. Try again." }, 502);
      }
      const context = contextResult.data;
      if (!context || !context.state || !Array.isArray(context.cards) || !Number.isInteger(context.slot) ||
          typeof context.id !== "string" || !Number.isSafeInteger(context.revision)) {
        console.error("Game database returned an invalid turn context");
        return response({ error: "The game state could not be loaded." }, 502);
      }
      if (context.revision !== body.revision) {
        return response({ error: "The game changed. Refresh the board and try again." }, 409);
      }
      if (Number.isSafeInteger(context.state.turnReadyAt) && context.state.turnReadyAt > now()) {
        return response({ error: "The next turn is getting ready. Please wait for the countdown." }, 409);
      }
      let state;
      try {
        state = playTurn(context.state, context.slot, body.action, context.cards, randomInt);
      } catch (error) {
        const expected = [
          "The game has finished", "It is not your turn", "A boost is not available now",
          "You need 6 points for a boost", "There is no challenge to answer",
          "Invalid challenge answer", "You cannot roll now", "There is no card to draw",
          "There is no card to complete", "There is no advance offer",
          "This memory challenge is not ready", "This item is not available", "Use a hint during a challenge",
          "Use this item before rolling or drawing a card", "Your shield is already active", "Choose an available route",
        ];
        if (!(error instanceof Error) || !expected.includes(error.message)) throw error;
        return response({ error: error.message }, 409);
      }
      if (state.phase !== "finished" && state.turn !== context.state.turn) {
        state.turnReadyAt = now() + 3000;
      }
      const commit = await rpc("game_commit_turn", {
        p_session_id: context.id, p_token: body.token, p_connection: body.connection,
        p_revision: context.revision, p_state: state,
      });
      if (!commit.ok) {
        return commit.status === 400 ?
          response({ error: "The game changed or your connection expired. Refresh and try again." }, 409) :
          response({ error: "The game database is unavailable. Refresh to check whether your turn was saved." }, 502);
      }
      const revision = commit.data;
      if (!Number.isSafeInteger(revision) || revision !== context.revision + 1) {
        console.error("Game database returned an invalid revision");
        return response({ error: "The turn result was unclear. Refresh the board before trying again." }, 502);
      }
      return response({ state: playerView(state), revision, slot: context.slot });
    } catch (error) {
      console.error("Game turn failed", error);
      return response({ error: "The game server could not confirm your action. Refresh the board before trying again." }, 502);
    }
  };
}
