import { createTurnHandler } from "./turn-handler.mjs";
import { createGenerationHandler } from "./generation-handler.mjs";

const url = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
if (!url || !serviceKey || !anonKey) throw new Error("Supabase game service configuration is incomplete.");

const turn = createTurnHandler({ url, serviceKey });
const generate = createGenerationHandler({
  url, anonKey, serviceKey, openAIKey: Deno.env.get("OPENAI_API_KEY"),
  textModel: Deno.env.get("OPENAI_MODEL"), imageModel: Deno.env.get("OPENAI_IMAGE_MODEL"),
});
Deno.serve(async (request: Request) => {
  if (request.method === "POST") {
    try {
      const body: unknown = await request.clone().json();
      if (body && typeof body === "object" && "action" in body &&
          (body.action === "generate" || body.action === "regenerate_map")) {
        return generate(request);
      }
    } catch {
      return turn(request);
    }
  }
  return turn(request);
});
