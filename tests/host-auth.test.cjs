const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function harness(auth, rpc, options = {}) {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const marker = '  $("auth-form").addEventListener("submit", authenticate);';
  assert.ok(source.includes(marker));
  const elements = new Map();
  function makeElement() {
    return {
      value: "", textContent: "", disabled: false, children: [], events: {},
      open: false, scrollTop: 0, clientHeight: 250, scrollHeight: 2000,
      showModal() { this.open = true; }, close() { this.open = false; },
      focus() {}, replaceChildren(...children) { this.children = children; },
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.children.push(child); },
      setAttribute(name, value) { this[name] = value; },
      addEventListener(name, handler) { this.events[name] = handler; },
      classList: {toggle() {}, add() {}, remove() {}}
    };
  }
  function element(id) {
    if (!elements.has(id)) elements.set(id, makeElement());
    return elements.get(id);
  }
  const fetches = [];
  const termsHtml = options.termsHtml === undefined ? fs.readFileSync(path.join(__dirname, "..", "terms.html"), "utf8") : options.termsHtml;
  const context = {
    URL,
    document: {getElementById: element, createElement: makeElement, importNode: node => node},
    DOMParser: class {
      parseFromString(html) {
        const version = /Version ([^<]+)</.exec(html);
        const main = html.includes('<main class="guide-main">') ? {
          querySelector: () => version ? {textContent: "Version " + version[1]} : null,
          querySelectorAll: () => []
        } : null;
        return {querySelector: () => main};
      }
    },
    fetch: async (url, settings) => {
      fetches.push({url, settings});
      return options.fetchTerms ? options.fetchTerms() : {ok: true, text: async () => termsHtml};
    },
    window: {location: {origin: "https://example.test", pathname: "/game/host.html"}, setInterval() { return 1; },
      setTimeout, clearTimeout}
  };
  vm.runInNewContext(source.slice(0, source.indexOf(marker)) + `
    setAuthenticated = function (value) { window.authenticated = value; };
    window.testAuth = {
      setup: function (api, rpc) { client = {auth: api, rpc: rpc || (async function () { return {data: true, error: null}; })}; },
      submit: authenticate,
      termsPending: function () { return signupTermsResolve !== null; },
      termsLoaded: function () { return signupTermsLoaded; },
      agreeTerms: function () { finishSignupTerms(true); },
      declineTerms: function () { finishSignupTerms(false); },
      scrollTerms: updateSignupTermsScroll,
      scrollTermsToEnd: function () {
        $("signup-terms-content").scrollTop = $("signup-terms-content").scrollHeight - $("signup-terms-content").clientHeight;
        updateSignupTermsScroll();
      },
      heartbeat: sendHeartbeat,
      presence: sendHostPresence,
      presenceState: function () { return {sessionId: presenceSessionId, confirmedAt: presenceConfirmedAt, error: presenceError}; },
      stubReadiness: function () { renderParticipantReadiness = function () {}; },
      renderReadiness: renderParticipantReadiness,
      setHostUser: function (value) { user = value; },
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
  element("mobile-number").value = "+44 7700 900123";
  return {api: context.window.testAuth, element, window: context.window, fetches};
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

async function submit(api) {
  const result = api.submit({preventDefault() {}});
  if (api.termsPending()) {
    for (let index = 0; index < 20 && !api.termsLoaded(); index++) await Promise.resolve();
    assert.equal(api.termsLoaded(), true);
    api.scrollTermsToEnd();
    api.agreeTerms();
  }
  return result;
}

test("reopened adventures use the same checked heartbeat as host interaction", async () => {
  const calls = [];
  const mock = harness({}, async (name, args) => {
    calls.push({name, args});
    return {data: null, error: null};
  });
  mock.api.setHostUser({id: "host"});
  mock.api.setLanguageSession({id: "resumed-story", ended: false});
  await mock.api.heartbeat();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "parent_heartbeat");
  assert.equal(calls[0].args.p_session_id, "resumed-story");
  mock.api.setLanguageSession({id: "resumed-story", ended: true});
  await mock.api.heartbeat();
  mock.api.setLanguageSession({id: "resumed-story", ended: false});
  mock.api.setHostUser(null);
  await mock.api.heartbeat();
  assert.equal(calls.length, 1);
});

test("reopening heartbeat failures propagate rather than reporting a successful open", async () => {
  const mock = harness({}, async () => ({data: null, error: {message: "Adventure has expired"}}));
  mock.api.setHostUser({id: "host"});
  mock.api.setLanguageSession({id: "expired-story", ended: false});
  await assert.rejects(mock.api.heartbeat(), {message: "Adventure has expired"});
});

test("Host presence is confirmed separately from activity and failures remain visible until retry", async () => {
  const calls = [];
  let error = null;
  const mock = harness({}, async (name, args) => {
    calls.push({name, args});
    return error ? {error} : {data: new Date().toISOString()};
  });
  mock.api.stubReadiness();
  mock.api.setHostUser({id: "host"});
  mock.api.setLanguageSession({id: "story", ended: false});
  await mock.api.presence();
  assert.equal(calls[0].name, "parent_story_presence");
  assert.equal(calls[0].args.p_session_id, "story");
  assert.ok(mock.api.presenceState().confirmedAt);
  error = {message: "Offline"};
  await mock.api.presence();
  assert.match(mock.api.presenceState().error, /offline.*retry/i);
  error = null;
  await mock.api.presence();
  assert.equal(mock.api.presenceState().error, "");
  let timeOut;
  const hanging = harness({}, () => new Promise(() => {}));
  hanging.api.stubReadiness();
  hanging.api.setHostUser({id: "host"});
  hanging.api.setLanguageSession({id: "story", ended: false});
  hanging.window.setTimeout = callback => { timeOut = callback; return 1; };
  hanging.window.clearTimeout = () => {};
  const pending = hanging.api.presence();
  timeOut();
  await pending;
  assert.match(hanging.api.presenceState().error, /timed out.*retry/i);
  mock.api.setLanguageSession({id: "story", ended: true});
  await mock.api.presence();
  assert.equal(calls.length, 3);
});

test("the separate Host connection requires confirmation before ending the adventure", async () => {
  const mock = harness({});
  mock.api.setLanguageSession({id: "story", ended: false, participant_count: 1});
  let endCalls = 0;
  mock.api.setEndHandler(async () => { endCalls++; return true; });
  mock.api.renderReadiness();
  const [hostRow] = mock.element("readiness-list").children;
  assert.equal(hostRow.children[0].textContent, "Story Master (host)");
  assert.equal(mock.element("readiness-summary").textContent, "0/1 connected");
  mock.window.confirm = () => false;
  hostRow.children[2].events.click();
  assert.equal(endCalls, 0);
  mock.window.confirm = () => true;
  hostRow.children[2].events.click();
  assert.equal(endCalls, 1);
});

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
  assert.equal(request.options.data.phone, "+44 7700 900123");

  const failure = harness({signUp: async () => ({
    data: null, error: {message: "Signups not allowed"}
  })});
  failure.api.switchMode();
  await submit(failure.api);
  assert.match(failure.element("auth-message").textContent, /signups not allowed/i);
  assert.equal(failure.element("sign-in").disabled, false);
  assert.equal(failure.element("auth-switch").disabled, false);
});

test("sign-up does not perform a public phone-availability lookup", async () => {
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

test("registration database failures explain phone retry without exposing account details", async () => {
  const mock = harness({signUp: async () => ({
    data: null, error: {message: "Database error saving new user"}
  })});
  mock.api.switchMode();
  mock.element("mobile-number").value = "+44 7700 900123";
  await submit(mock.api);
  assert.match(mock.element("auth-message").textContent, /valid mobile number.*different number/i);
  assert.doesNotMatch(mock.element("auth-message").textContent, /leave it blank/i);
  assert.match(mock.element("auth-message").textContent, /18 or older.*accepted the terms/i);
  assert.doesNotMatch(mock.element("auth-message").textContent, /already registered|900123/i);
  assert.equal(mock.element("mobile-number").value, "+44 7700 900123");
  assert.equal(mock.element("sign-in").disabled, false);
});

const phoneSql = fs.readFileSync(path.join(__dirname, "..", "supabase", "signup-phone.sql"), "utf8");
const requiredPhoneSql = fs.readFileSync(path.join(__dirname, "..", "supabase", "require-signup-phone.sql"), "utf8");
const phoneSqlOptions = {skip: !process.env.PGLITE_DIR && "Set PGLITE_DIR to a PGlite package directory"};

async function phoneDatabase(t) {
  const {PGlite} = require(path.join(process.env.PGLITE_DIR, "dist", "index.cjs"));
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create schema auth;
    create role anon; create role authenticated;
    create table auth.users (
      id serial primary key, email text, phone text unique,
      raw_user_meta_data jsonb, phone_confirmed_at timestamptz,
      email_confirmed_at timestamptz
    );
  `);
  return db;
}

test("phone upgrade backfills and normalizes unique numbers without changing confirmation", phoneSqlOptions, async t => {
  const db = await phoneDatabase(t);
  await db.exec(`
    insert into auth.users(email,phone,raw_user_meta_data,phone_confirmed_at,email_confirmed_at) values
      ('existing@example.test','64211112222','{"phone":"123"}','2020-01-01','2020-01-02'),
      ('pending@example.test',null,'{"phone":" +44 (7700) 900-123 ","first_name":"Ada"}',null,'2021-01-01');
  `);
  const before = (await db.query("select * from auth.users order by id")).rows;
  await db.exec(phoneSql);
  await db.exec(phoneSql);
  const after = (await db.query("select * from auth.users order by id")).rows;
  assert.deepEqual(after, [before[0], {...before[1], phone: "447700900123"}]);
  await db.exec(`
    insert into auth.users(email,phone,raw_user_meta_data) values
      ('new@example.test',null,'{"phone":"0064 21 333 4444"}'),
      ('optional@example.test','', '{}'),
      ('another@example.test',null,'{"phone":"  "}'),
      ('native@example.test','61412345678','{"phone":"invalid"}');
  `);
  const rows = (await db.query("select * from auth.users where id > 2 order by id")).rows;
  assert.deepEqual(rows.map(row => row.phone), ["64213334444", null, null, "61412345678"]);
  assert.ok(rows.every(row => row.phone_confirmed_at === null && row.email_confirmed_at === null));
  await assert.rejects(db.exec(`
    insert into auth.users(raw_user_meta_data) values ('{"phone":"0044 7700 900123"}');
  `), {code: "23505"});
  for (const value of ["123", "1234567890123456", {number: "64213334444"}]) {
    await assert.rejects(db.query("insert into auth.users(raw_user_meta_data) values($1::jsonb)",
      [JSON.stringify({phone: value})]), {code: "22023"});
  }
  assert.equal((await db.query("select count(*)::int as count from auth.users")).rows[0].count, 6);
  await db.exec("set role anon");
  await assert.rejects(db.query("select public.signup_phone_digits($1)", ["447700900123"]),
    /permission denied for function signup_phone_digits/i);
  await db.exec("reset role");
});

test("conflicting or invalid backfills roll back the entire phone upgrade", phoneSqlOptions, async t => {
  for (const fixture of [
    {name: "existing Auth Phone conflict", phones: ["447700900123", "0044 7700 900123"], existing: true, error: /conflicting phone numbers/i},
    {name: "duplicate metadata", phones: ["+44 7700 900123", "0044 7700 900123"], error: /conflicting phone numbers/i},
    {name: "invalid metadata", phones: ["+44 7700 900123", "123"], error: /7 to 15 digits/i}
  ]) {
    await t.test(fixture.name, async t => {
      const db = await phoneDatabase(t);
      for (let i = 0; i < fixture.phones.length; i++) {
        await db.query("insert into auth.users(phone,raw_user_meta_data) values($1,$2::jsonb)",
          [fixture.existing && i === 0 ? fixture.phones[i] : null, JSON.stringify({phone: fixture.phones[i]})]);
      }
      const before = (await db.query("select * from auth.users order by id")).rows;
      await assert.rejects(db.exec(phoneSql), fixture.error);
      await db.exec("rollback");
      assert.deepEqual((await db.query("select * from auth.users order by id")).rows, before);
      assert.equal((await db.query("select to_regprocedure('public.signup_phone_digits(text)') as helper")).rows[0].helper, null);
    });
  }
});

test("required-phone migration enforces new accounts without changing existing accounts or verification", phoneSqlOptions, async t => {
  const db = await phoneDatabase(t);
  await db.query("insert into auth.users(email,raw_user_meta_data) values($1,$2::jsonb)",
    ["existing@example.test", "{}"]);
  await db.exec(phoneSql);
  await db.exec(requiredPhoneSql);
  await db.exec(requiredPhoneSql);
  const existing = (await db.query("select phone,phone_confirmed_at from auth.users where email=$1",
    ["existing@example.test"])).rows[0];
  assert.deepEqual(existing, {phone: null, phone_confirmed_at: null});
  for (const metadata of [{}, {phone: null}, {phone: ""}, {phone: "   "}, {phone: "123"}, {phone: {number: "1234567"}}]) {
    await assert.rejects(db.query("insert into auth.users(raw_user_meta_data) values($1::jsonb)",
      [JSON.stringify(metadata)]), {code: "22023"});
  }
  for (const phone of ["", "123"]) {
    await assert.rejects(db.query("insert into auth.users(phone,raw_user_meta_data) values($1,'{}')",
      [phone]), {code: "22023"});
  }
  await db.query("insert into auth.users(email,raw_user_meta_data) values($1,$2::jsonb)",
    ["new@example.test", JSON.stringify({phone: "+44 7700 900123"})]);
  const created = (await db.query("select phone,phone_confirmed_at from auth.users where email=$1",
    ["new@example.test"])).rows[0];
  assert.deepEqual(created, {phone: "447700900123", phone_confirmed_at: null});
  await assert.rejects(db.query("insert into auth.users(raw_user_meta_data) values($1::jsonb)",
    [JSON.stringify({phone: "0044 7700 900123"})]), {code: "23505"});
  await db.query("insert into auth.users(email,phone,raw_user_meta_data) values($1,$2,$3::jsonb)",
    ["native@example.test", "+64 21 333 4444", "{}"]);
  const native = (await db.query("select phone,phone_confirmed_at from auth.users where email=$1",
    ["native@example.test"])).rows[0];
  assert.deepEqual(native, {phone: "64213334444", phone_confirmed_at: null});
});

test("required-phone migration refuses to run without the existing phone trigger", phoneSqlOptions, async t => {
  const db = await phoneDatabase(t);
  await assert.rejects(db.exec(requiredPhoneSql), /Apply signup-phone.sql/i);
  await db.exec("rollback");
  assert.equal((await db.query("select count(*)::int as count from auth.users")).rows[0].count, 0);
});

test("sign-up requires a valid mobile number and does not disclose existing email accounts", async () => {
  let signUps = 0;
  for (const value of ["", "   "]) {
    const missing = harness({signUp: async () => { signUps++; }});
    missing.api.switchMode();
    missing.element("mobile-number").value = value;
    await submit(missing.api);
    assert.match(missing.element("auth-message").textContent, /enter your mobile number/i);
  }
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

test("sign-up requires a date of birth showing the Host is 18 or older", async () => {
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
  for (const page of ["index.html", "personal.html", "host.html", "player.html", "game-host.html", "game-player-help.html"]) {
    const html = fs.readFileSync(path.join(__dirname, "..", page), "utf8");
    const links = html.match(/terms\.html\?v=[^"&]+/g) || [];
    assert.ok(links.length > 0);
    for (const link of links) assert.equal(link, `terms.html?v=${request.options.data.accepted_terms_version}`);
  }
});

test("sign-up waits for loaded Terms, scrolling to the bottom and explicit agreement", async () => {
  let calls = 0, request;
  const mock = harness({signUp: async value => {
    calls++; request = value;
    return {data: {user: {identities: [{}]}, session: null}, error: null};
  }});
  mock.api.switchMode();
  const result = mock.api.submit({preventDefault() {}});
  assert.equal(mock.element("signup-terms-dialog").open, true);
  mock.api.agreeTerms();
  assert.equal(calls, 0);
  for (let index = 0; index < 20 && !mock.api.termsLoaded(); index++) await Promise.resolve();
  assert.equal(mock.api.termsLoaded(), true);
  assert.equal(mock.element("signup-terms-agree").disabled, true);
  mock.api.agreeTerms(); assert.equal(calls, 0);
  mock.element("signup-terms-content").scrollTop = 100;
  mock.api.scrollTerms(); assert.equal(mock.element("signup-terms-agree").disabled, true);
  await mock.api.submit({preventDefault() {}});
  assert.equal(mock.fetches.length, 1);
  mock.api.scrollTermsToEnd();
  assert.equal(mock.element("signup-terms-agree").disabled, false);
  assert.equal(calls, 0);
  mock.api.agreeTerms(); await result;
  assert.equal(calls, 1);
  assert.equal(mock.element("signup-terms-dialog").open, false);
  assert.ok(mock.fetches[0].url.endsWith(request.options.data.accepted_terms_version));
});

test("declining signup Terms clears all entered details and returns to sign in without creating an account", async () => {
  let calls = 0;
  const mock = harness({signUp: async () => { calls++; }});
  mock.api.switchMode();
  mock.element("password").value = "example-password";
  mock.element("mobile-number").value = "+44 7700 900123";
  const result = mock.api.submit({preventDefault() {}});
  mock.api.declineTerms(); await result;
  assert.equal(calls, 0);
  assert.equal(mock.element("signup-terms-dialog").open, false);
  assert.equal(mock.element("sign-in").textContent, "Sign in");
  for (const id of ["email", "password", "first-name", "last-name", "date-of-birth", "mobile-number"]) {
    assert.equal(mock.element(id).value, "");
  }
  assert.equal(mock.element("first-name").disabled, true);
  assert.equal(mock.element("auth-switch").disabled, false);
});

test("unavailable, malformed or outdated Terms cannot approve signup", async () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "terms.html"), "utf8");
  for (const options of [{fetchTerms: async () => ({ok: false, status: 503})},
    {termsHtml: "<html>Not the Terms</html>"}, {termsHtml: html.replace(/Version [^<]+</, "Version 2000-01-01.1<")}]) {
    let calls = 0;
    const mock = harness({signUp: async () => { calls++; }}, undefined, options);
    mock.api.switchMode();
    const result = mock.api.submit({preventDefault() {}});
    for (let index = 0; index < 20; index++) await Promise.resolve();
    assert.equal(mock.api.termsLoaded(), false);
    assert.match(mock.element("signup-terms-status").textContent, /Couldn't load the current Terms/);
    mock.api.scrollTermsToEnd(); mock.api.agreeTerms();
    assert.equal(mock.element("signup-terms-agree").disabled, true);
    assert.equal(calls, 0);
    mock.api.declineTerms(); await result;
  }
});

test("a stale Terms response cannot unlock a reopened signup dialog", async () => {
  let completeFirst, calls = 0;
  const mock = harness({signUp: async () => { calls++; }}, undefined, {
    fetchTerms: () => new Promise(resolve => { completeFirst = resolve; })
  });
  mock.api.switchMode();
  const first = mock.api.submit({preventDefault() {}});
  const stale = completeFirst;
  mock.api.declineTerms(); await first;
  mock.api.switchMode();
  mock.element("first-name").value = "Preview";
  mock.element("last-name").value = "Host";
  mock.element("date-of-birth").value = "1985-04-12";
  mock.element("mobile-number").value = "+44 7700 900123";
  const second = mock.api.submit({preventDefault() {}});
  stale({ok: true, text: async () => fs.readFileSync(path.join(__dirname, "..", "terms.html"), "utf8")});
  for (let index = 0; index < 20; index++) await Promise.resolve();
  assert.equal(mock.api.termsLoaded(), false);
  assert.equal(mock.element("signup-terms-agree").disabled, true);
  assert.equal(mock.api.termsPending(), true);
  mock.api.scrollTermsToEnd(); mock.api.agreeTerms();
  assert.equal(calls, 0);
  mock.api.declineTerms(); await second;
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
  mock.api.switchMode();
  mock.element("mobile-number").value = "";
  mock.api.switchMode();
  assert.equal(mock.element("mobile-number").disabled, true);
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
