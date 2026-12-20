import { createDrawHandler } from "./handler.mjs";

const url = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
if (!url || !serviceKey || !anonKey) throw new Error("Supabase Draw Mode configuration is incomplete.");

Deno.serve(createDrawHandler({ url, serviceKey, anonKey,
  openAIKey: Deno.env.get("OPENAI_API_KEY"), textModel: Deno.env.get("OPENAI_MODEL"),
  imageModel: Deno.env.get("OPENAI_IMAGE_MODEL") }));
