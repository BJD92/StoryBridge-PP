const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function harness(auth, rpc) {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const marker = '  $("auth-form").addEventListener("submit", authenticate);';
  assert.ok(source.includes(marker));
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      value: "", textContent: "", disabled: false,
      classList: {toggle() {}}
    });
    return elements.get(id);
  }
  const context = {
    URL,
    document: {getElementById: element},
    window: {location: {origin: "https://example.test", pathname: "/game/host.html"}, setInterval() { return 1; }}
  };
  vm.runInNewContext(source.slice(0, source.indexOf(marker)) + `
    setAuthenticated = function (value) { window.authenticated = value; };
    window.testAuth = {
      setup: function (api, rpc) { client = {auth: api, rpc: rpc || (async function () { return {data: true, error: null}; })}; },
      submit: authenticate,
      switchMode: switchAuthMode,
      setLanguageSession: function (session) { currentSession = session; },
      setEndHandler: function (handler) { startNewSession = async function () { if (await handler()) currentSession = null; }; },
      changeLanguage: changeStoryLanguage,
      diceCount: getDiceCount,
      challengeCount: getChallengeCount
    };
  }());`, context);
  context.window.testAuth.setup(auth, rpc);
  element("email").value = " gm@example.test ";
  element("password").value = "example-password";
  element("first-name").value = " Ada ";
  element("last-name").value = " Lovelace ";
  element("date-of-birth").value = "1985-04-12";
  element("accept-terms").checked = true;
  return {api: context.window.testAuth, element, window: context.window};
}

test("invalid dice and challenge counts report errors", () => {
  const mock = harness({});
  mock.element("dice-count-input").value = "9";
  assert.throws(() => mock.api.diceCount(10), /dice chapters/);
  mock.element("challenge-count-input").value = "9";
  mock.element("scramble-count-input").value = "1";
  assert.throws(() => mock.api.challengeCount(10), /challenges together/);
});

test("changing story language confirms and only keeps the new language after ending succeeds", async () => {
  const mock = harness({});
  const select = mock.element("story-language");
  mock.api.setLanguageSession({id: "s1", ended: false, story_language: "en"});
  let endCalls = 0;
  mock.api.setEndHandler(async () => { endCalls++; return false; });
  mock.window.confirm = () => false;
  select.value = "vi";
  await mock.api.changeLanguage();
  assert.equal(select.value, "en");
  assert.equal(endCalls, 0);
  mock.window.confirm = () => true;
  select.value = "vi";
  await mock.api.changeLanguage();
  assert.equal(endCalls, 1);
  assert.equal(select.value, "en");
  mock.api.setEndHandler(async () => { endCalls++; return true; });
  select.value = "vi";
  await mock.api.changeLanguage();
  assert.equal(endCalls, 2);
  assert.equal(select.value, "vi");
  assert.equal(select.disabled, false);
});

function submit(api) {
  return api.submit({preventDefault() {}});
}

test("sign-up requests email confirmation and stays signed out without a session", async () => {
  let request;
  const mock = harness({signUp: async data => {
    request = data;
    return {data: {user: {id: "pending"}, session: null}, error: null};
  }});
  mock.api.switchMode();
  assert.equal(mock.element("password").autocomplete, "new-password");
  mock.element("password").value = "example-password";
  mock.element("mobile-number").value = " +44 7700 900123 ";
  await submit(mock.api);
  assert.equal(request.email, "gm@example.test");
  assert.equal(request.options.emailRedirectTo, "https://example.test/game/host.html");
  assert.equal(request.options.data.first_name, "Ada");
  assert.equal(request.options.data.last_name, "Lovelace");
  assert.equal(request.options.data.display_name, "Ada Lovelace");
  assert.equal(request.options.data.phone, "+44 7700 900123");
  assert.match(mock.element("auth-message").textContent, /check your email/i);
  assert.equal(mock.element("sign-in").textContent, "Sign in");
  assert.equal(mock.element("first-name").disabled, true);
  assert.equal(mock.element("email").value, " gm@example.test ");
  assert.equal(mock.element("mobile-number").value, "");
  assert.equal(mock.element("password").value, "");
  assert.notEqual(mock.window.authenticated, true);
});

test("sign-up supports immediate sessions and reports provider errors", async () => {
  let request;
  const mock = harness({signUp: async data => {
    request = data;
    return {
    data: {session: {user: {id: "user"}}}, error: null
    };
  }});
  mock.api.switchMode();
  mock.element("password").value = "example-password";
  await submit(mock.api);
  assert.equal(mock.window.authenticated, true);
  assert.equal(Object.hasOwn(request.options.data, "phone"), false);

  const failure = harness({signUp: async () => ({
    data: null, error: {message: "Signups not allowed"}
  })});
  failure.api.switchMode();
  await submit(failure.api);
  assert.match(failure.element("auth-message").textContent, /signups not allowed/i);
  assert.equal(failure.element("sign-in").disabled, false);
  assert.equal(failure.element("auth-switch").disabled, false);
});

test("sign-up does not check whether an optional mobile number is already in use", async () => {
  let request;
  const mock = harness({signUp: async data => {
    request = data;
    return {data: {user: {id: "pending"}, session: null}, error: null};
  }}, async () => { throw new Error("Unexpected phone lookup"); });
  mock.api.switchMode();
  mock.element("mobile-number").value = "+64 21 123 4567";
  await submit(mock.api);
  assert.equal(request.options.data.phone, "+64 21 123 4567");
  assert.match(mock.element("auth-message").textContent, /check your email/i);
});

test("phone migration removes the lookup and signup trigger without changing existing phone data", () => {
  const sql = fs.readFileSync(path.join(__dirname, "..", "supabase", "signup-phone.sql"), "utf8");
  assert.match(sql, /drop trigger if exists copy_signup_phone_to_auth_phone on auth\.users/i);
  assert.match(sql, /drop function if exists public\.signup_phone_available\(text\)/i);
  assert.doesNotMatch(sql, /\b(update|delete|insert)\s+(?:into\s+|from\s+)?auth\.users\b/i);
  assert.doesNotMatch(sql, /\bcreate\s+(?:or replace\s+)?(?:function|trigger)\b/i);
});

test("sign-up validates optional mobile numbers and does not disclose existing email accounts", async () => {
  let signUps = 0;
  const invalid = harness({signUp: async () => { signUps++; }});
  invalid.api.switchMode();
  invalid.element("mobile-number").value = "12345";
  await submit(invalid.api);
  assert.equal(signUps, 0);
  assert.match(invalid.element("auth-message").textContent, /valid mobile number/i);

  for (const response of [
    {data: {user: {identities: []}, session: null}, error: null},
    {data: null, error: {message: "User already registered"}}
  ]) {
    const existing = harness({signUp: async () => response});
    existing.api.switchMode();
    await submit(existing.api);
    assert.equal(existing.element("auth-message").textContent,
      "If an account can be created, check your email for a confirmation link, then sign in.");
    assert.equal(existing.element("sign-in").textContent, "Sign in");
  }
});

test("sign-up requires a date of birth showing the Game Master is 18 or older", async () => {
  let signUps = 0;
  const year = new Date().getFullYear();
  for (const [value, message] of [["", /date of birth/i], [`${year - 17}-01-01`, /18 or older/i]]) {
    const mock = harness({signUp: async () => { signUps++; }});
    mock.api.switchMode();
    mock.element("date-of-birth").value = value;
    await submit(mock.api);
    assert.match(mock.element("auth-message").textContent, message);
  }
  assert.equal(signUps, 0);

  let request;
  const adult = harness({signUp: async (r) => { request = r; return {data: {user: {identities: [{}]}, session: null}, error: null}; }});
  adult.api.switchMode();
  adult.element("date-of-birth").value = `${year - 18}-01-01`;
  await submit(adult.api);
  assert.equal(request.options.data.date_of_birth, `${year - 18}-01-01`);
  const terms = fs.readFileSync(path.join(__dirname, "..", "terms.html"), "utf8");
  assert.ok(terms.includes(`Version ${request.options.data.accepted_terms_version}<`));
  for (const page of ["index.html", "host.html", "story.html"]) {
    const html = fs.readFileSync(path.join(__dirname, "..", page), "utf8");
    const links = html.match(/terms\.html\?v=[^"&]+/g) || [];
    assert.ok(links.length > 0);
    for (const link of links) assert.equal(link, `terms.html?v=${request.options.data.accepted_terms_version}`);
  }
});

test("sign-up requires accepting the terms", async () => {
  let calls = 0;
  const mock = harness({signUp: async () => { calls++; }});
  mock.api.switchMode();
  mock.element("accept-terms").checked = false;
  await submit(mock.api);
  assert.equal(calls, 0);
  assert.match(mock.element("auth-message").textContent, /accept the Terms/i);
});

test("sign-up rejects whitespace-only names without calling the provider", async () => {
  let calls = 0;
  const mock = harness({signUp: async () => { calls++; }});
  mock.api.switchMode();
  mock.element("first-name").value = "   ";
  await submit(mock.api);
  assert.equal(calls, 0);
  assert.match(mock.element("auth-message").textContent, /first and last name/i);
  assert.equal(mock.element("first-name").disabled, false);
});

test("sign-in remains available and duplicate submissions are blocked", async () => {
  let calls = 0;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const mock = harness({signInWithPassword: async () => {
    calls++;
    await pending;
    return {data: {session: {user: {id: "user"}}}, error: null};
  }});
  const first = submit(mock.api);
  await submit(mock.api);
  assert.equal(calls, 1);
  assert.equal(mock.element("auth-switch").disabled, true);
  release();
  await first;
  assert.equal(mock.window.authenticated, true);
  mock.api.switchMode();
  mock.api.switchMode();
  assert.equal(mock.element("password").autocomplete, "current-password");
});
