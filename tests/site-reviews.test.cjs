const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "site-reviews.js"), "utf8");

function harness(ids, api) {
  const elements = new Map();
  const frames = new Map();
  const timers = new Map();
  let nextId = 0;
  let now = 100000;
  const motion = {
    matches: false,
    addEventListener(name, callback) { this[name] = callback; }
  };
  function element() {
    const classes = new Set(["hidden"]);
    return {
      children: [], listeners: {}, textContent: "", value: "", disabled: false,
      scrollLeft: 0, scrollWidth: 0, clientWidth: 0, attributes: {},
      get offsetLeft() { return this.parent ? this.parent.children.indexOf(this) * 314 : 0; },
      classList: {
        add: value => classes.add(value),
        remove: value => classes.delete(value),
        toggle(value, state) { if (state) classes.add(value); else classes.delete(value); },
        contains: value => classes.has(value)
      },
      setAttribute(name, value) { this.attributes[name] = value; },
      append(...nodes) { this.children.push(...nodes); },
      appendChild(node) { node.parent = this; this.children.push(node); },
      cloneNode() { return element(); },
      remove() {
        if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
        this.parent = null;
      },
      replaceChildren() { this.children = []; this.textContent = ""; },
      addEventListener(name, callback) { this.listeners[name] = callback; },
      contains(node) { return Boolean(node && node.section === this); },
      reset() { this.wasReset = true; }
    };
  }
  ids.forEach(id => elements.set(id, element()));
  const document = {getElementById: id => elements.get(id) || null, createElement: element, hidden: false,
    listeners: {}, addEventListener(name, callback) { this.listeners[name] = callback; }};
  const window = {
    setTimeout(callback, delay) {
      if (!delay) { callback(); return 0; }
      const id = ++nextId;
      timers.set(id, callback);
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(callback) { const id = ++nextId; frames.set(id, callback); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
    matchMedia: () => motion, StoryBridge: {getClient: () => api}
  };
  vm.runInNewContext(source, {document, window, console, Date: {now: () => now}});
  return {elements, window, document, frames, timers, motion, setNow: value => { now = value; },
    step(time) { const [id, callback] = frames.entries().next().value; frames.delete(id); callback(time); },
    runTimer() { const [id, callback] = timers.entries().next().value; timers.delete(id); callback(); }};
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test("review carousel loops continuously from the last review to the first", async () => {
  const reviews = count => Array.from({length: count}, () => ({reviewer_type: "player", rating: 5, comment: "Fun"}));
  const ids = ["public-reviews", "public-reviews-section", "review-navigation", "review-auto-scroll"];
  const two = harness(ids, {rpc: async () => ({data: reviews(2)})});
  await flush();
  assert.equal(two.frames.size, 0);
  assert.equal(two.elements.get("public-reviews").children.length, 2);
  assert.equal(two.elements.get("review-auto-scroll").classList.contains("hidden"), true);

  const app = harness(ids, {rpc: async () => ({data: reviews(3)})});
  await flush();
  const target = app.elements.get("public-reviews");
  assert.equal(app.frames.size, 1);
  assert.equal(target.children.length, 6);
  assert.equal(target.children[3].attributes["aria-hidden"], "true");
  assert.equal(target.children[4].attributes["aria-hidden"], "true");
  assert.equal(target.children[5].attributes["aria-hidden"], "true");
  assert.equal(app.elements.get("review-auto-scroll").classList.contains("hidden"), false);
  target.scrollLeft = 941;
  app.step(1000);
  app.step(1100);
  assert.equal(target.scrollLeft, 1.5);
  app.step(1200);
  assert.equal(target.scrollLeft, 4);
});

test("review auto-scroll respects pause, interaction, hidden pages and reduced motion", async () => {
  const data = Array.from({length: 3}, () => ({reviewer_type: "player", rating: 4, comment: "Fun"}));
  const app = harness(["public-reviews", "public-reviews-section", "review-navigation", "review-auto-scroll"],
    {rpc: async () => ({data})});
  await flush();
  const target = app.elements.get("public-reviews");
  const section = app.elements.get("public-reviews-section");
  const toggle = app.elements.get("review-auto-scroll");
  assert.equal(app.frames.size, 1);
  toggle.listeners.click();
  assert.equal(toggle.textContent, "Resume auto-scroll");
  assert.equal(app.frames.size, 0);
  toggle.listeners.click();
  assert.equal(app.frames.size, 1);
  app.document.hidden = true;
  app.document.listeners.visibilitychange();
  assert.equal(app.frames.size, 0);
  app.document.hidden = false;
  app.document.listeners.visibilitychange();
  section.listeners.mouseenter();
  assert.equal(app.frames.size, 0);
  section.listeners.mouseleave();
  assert.equal(app.frames.size, 1);
  app.document.activeElement = {section};
  section.listeners.focusin();
  assert.equal(app.frames.size, 0);
  app.document.activeElement = null;
  section.listeners.focusout();
  assert.equal(app.frames.size, 1);
  section.listeners.pointerdown();
  assert.equal(app.frames.size, 0);
  app.setNow(120000);
  app.runTimer();
  assert.equal(app.frames.size, 0);
  app.document.listeners.pointerup();
  app.setNow(135000);
  app.runTimer();
  assert.equal(app.frames.size, 1);
  app.motion.matches = true;
  app.motion.change();
  assert.equal(toggle.disabled, true);
  assert.equal(app.frames.size, 0);
  assert.equal(target.children.length, 3);
  app.motion.matches = false;
  app.motion.change();
  assert.equal(toggle.disabled, false);
  assert.equal(app.frames.size, 1);
  assert.equal(target.children.length, 6);
});

test("public reviews render safely and signed-in hosts can submit a review", async () => {
  const calls = [];
  const api = {
    rpc: async () => ({data: [{reviewer_type: "host", first_name: "Mia", last_initial: "B", rating: 5,
      comment: "<img src=x onerror=alert(1)>"}, {reviewer_type: "player", first_name: null, last_initial: null,
      rating: 4, comment: "Fun"}], error: null}),
    auth: {onAuthStateChange() {}, getSession: async () => ({data: {session: {user: {id: "host"}}}})},
    functions: {invoke: async (name, args) => {
      calls.push({name, body: args.body});
      return {data: {saved: true, email_sent: false}};
    }}
  };
  const {elements} = harness(["public-reviews"], api);
  await flush();
  const card = elements.get("public-reviews").children[0];
  assert.equal(card.children[1].textContent, " Mia B. - Host Review");
  assert.equal(card.children[2].textContent, "<img src=x onerror=alert(1)>");
  assert.equal(card.children[2].children.length, 0);
  assert.equal(elements.get("public-reviews").children[1].children[1].textContent, " Player Review");
  const studio = harness(["site-review-form", "site-review-details", "review-confirmation", "review-submit", "review-message",
    "review-first-name", "review-last-initial", "review-rating", "review-comment"], api);
  studio.window.StoryBridgeReviews.bind(api);
  await flush();
  assert.equal(studio.elements.get("site-review-form").classList.contains("hidden"), false);
  studio.elements.get("review-first-name").value = "Mia";
  studio.elements.get("review-last-initial").value = "B";
  studio.elements.get("review-rating").value = "5";
  studio.elements.get("review-comment").value = "A great adventure";
  studio.elements.get("site-review-details").open = true;
  await studio.elements.get("site-review-form").listeners.submit({preventDefault() {}});
  assert.equal(calls[0].body.rating, 5);
  assert.equal(calls[0].body.action, "submit_site_review");
  assert.equal(studio.elements.get("site-review-details").open, false);
  assert.match(studio.elements.get("review-confirmation").textContent, /submitted.*email notification/i);
});

test("studio feedback sends a private message and reports success", async () => {
  const calls = [];
  const api = {
    auth: {onAuthStateChange() {}, getSession: async () => ({data: {session: {user: {id: "host"}}}})},
    functions: {invoke: async (name, args) => { calls.push(args.body); return {data: {sent: true}}; }}
  };
  const {elements, window} = harness(["site-feedback-form", "site-feedback-details", "site-feedback-confirmation", "site-feedback-submit",
    "site-feedback-message", "site-feedback-comment", "site-feedback-first-name", "site-feedback-last-initial"], api);
  window.StoryBridgeReviews.bind(api);
  await flush();
  elements.get("site-feedback-comment").value = "A suggestion";
  elements.get("site-feedback-first-name").value = "Mia";
  elements.get("site-feedback-last-initial").value = "B";
  elements.get("site-feedback-details").open = true;
  await elements.get("site-feedback-form").listeners.submit({preventDefault() {}});
  assert.equal(calls[0].action, "submit_site_feedback");
  assert.equal(calls[0].comment, "A suggestion");
  assert.equal(calls[0].first_name, "Mia");
  assert.equal(calls[0].last_initial, "B");
  assert.equal(elements.get("site-feedback-details").open, false);
  assert.equal(elements.get("site-feedback-confirmation").textContent, "Feedback has been submitted for Review to the Administration Team.");
});

test("a submitted review collapses and shows its confirmation outside the form", async () => {
  const api = {
    auth: {onAuthStateChange() {}, getSession: async () => ({data: {session: {user: {id: "host"}}}})},
    functions: {invoke: async () => ({data: {saved: true, email_sent: true}})}
  };
  const {elements, window} = harness(["site-review-form", "site-review-details", "review-confirmation",
    "review-submit", "review-message", "review-first-name", "review-last-initial", "review-rating", "review-comment"], api);
  window.StoryBridgeReviews.bind(api);
  await flush();
  elements.get("site-review-details").open = true;
  await elements.get("site-review-form").listeners.submit({preventDefault() {}});
  assert.equal(elements.get("site-review-details").open, false);
  assert.equal(elements.get("review-confirmation").textContent, "Your Review has been submitted for Review to the Administration Team.");
});

test("studio feedback retains its text when email delivery fails", async () => {
  const api = {
    auth: {onAuthStateChange() {}, getSession: async () => ({data: {session: {user: {id: "host"}}}})},
    functions: {invoke: async () => ({error: {context: {json: async () => ({error: "Feedback couldn't be sent."})}}})}
  };
  const {elements, window} = harness(["site-feedback-form", "site-feedback-details", "site-feedback-confirmation", "site-feedback-submit",
    "site-feedback-message", "site-feedback-comment", "site-feedback-first-name", "site-feedback-last-initial"], api);
  window.StoryBridgeReviews.bind(api);
  await flush();
  elements.get("site-feedback-comment").value = "A suggestion";
  elements.get("site-feedback-details").open = true;
  await elements.get("site-feedback-form").listeners.submit({preventDefault() {}});
  assert.equal(elements.get("site-feedback-comment").value, "A suggestion");
  assert.equal(elements.get("site-feedback-details").open, true);
  assert.match(elements.get("site-feedback-message").textContent, /couldn't be sent/);
});

test("moderation is hidden for non-admins and clears on sign-out", async () => {
  let onAuth;
  const calls = [];
  const api = {
    rpc: async (name, args) => {
      calls.push({name, args});
      if (name === "is_site_review_admin") return {data: true};
      if (name === "moderate_site_review") return {data: null};
      return {data: [{
        id: "one", first_name: "Mia", last_initial: "B", rating: 5, comment: "Great",
        status: "pending", email_sent: true
      }]};
    },
    auth: {
      onAuthStateChange(callback) { onAuth = callback; },
      getSession: async () => ({data: {session: {user: {email: "nexuslink@live.com.au"}}}})
    }
  };
  const {elements} = harness(["review-admin", "review-admin-state", "review-admin-message", "admin-reviews", "refresh-reviews"], api);
  await flush();
  assert.equal(elements.get("review-admin").classList.contains("hidden"), false);
  assert.equal(elements.get("admin-reviews").children.length, 1);
  const approve = elements.get("admin-reviews").children[0].children.find(node => node.textContent === "Approve");
  await approve.listeners.click();
  const update = calls.find(call => call.name === "moderate_site_review");
  assert.equal(update.args.p_id, "one");
  assert.equal(update.args.p_status, "approved");
  onAuth("SIGNED_OUT", null);
  await flush();
  assert.equal(elements.get("review-admin").classList.contains("hidden"), true);
  assert.equal(elements.get("admin-reviews").children.length, 0);
});

test("the admin portal denies signed-in accounts without server authorization", async () => {
  const api = {
    rpc: async name => {
      assert.equal(name, "is_site_review_admin");
      return {data: false};
    },
    auth: {onAuthStateChange() {}, getSession: async () => ({data: {session: {user: {id: "other"}}}})}
  };
  const {elements} = harness(["review-admin", "review-admin-state", "review-admin-message", "admin-reviews"], api);
  await flush();
  assert.equal(elements.get("review-admin").classList.contains("hidden"), true);
  assert.match(elements.get("review-admin-state").textContent, /doesn't have administrator access/);
});

test("admin portal signs in directly and still checks authorization before loading reviews", async () => {
  let allowed = false;
  const calls = [];
  const api = {
    rpc: async name => {
      calls.push(name);
      if (name === "is_site_review_admin") return {data: allowed};
      return {data: []};
    },
    auth: {
      onAuthStateChange() {},
      getSession: async () => ({data: {session: null}}),
      signInWithPassword: async credentials => {
        assert.equal(credentials.email, "admin@example.test");
        assert.equal(credentials.password, "password");
        return {data: {session: {user: {id: "user"}}}};
      },
      signOut: async options => {
        assert.equal(options.scope, "local");
        return {error: null};
      }
    }
  };
  const ids = ["review-admin", "review-admin-state", "review-admin-message", "admin-reviews",
    "admin-sign-in-panel", "admin-sign-in-form", "admin-email", "admin-password",
    "admin-sign-in", "admin-sign-out", "admin-auth-message"];
  const {elements} = harness(ids, api);
  await flush();
  elements.get("admin-email").value = " admin@example.test ";
  elements.get("admin-password").value = "password";
  await elements.get("admin-sign-in-form").listeners.submit({preventDefault() {}});
  assert.equal(elements.get("review-admin").classList.contains("hidden"), true);
  assert.equal(calls.includes("admin_site_reviews"), false);
  assert.equal(elements.get("admin-password").value, "");
  assert.match(elements.get("review-admin-state").textContent, /doesn't have administrator access/);
  allowed = true;
  elements.get("admin-password").value = "password";
  await elements.get("admin-sign-in-form").listeners.submit({preventDefault() {}});
  assert.equal(elements.get("review-admin").classList.contains("hidden"), false);
  assert.equal(elements.get("admin-sign-in-panel").classList.contains("hidden"), true);
  assert.equal(calls.includes("admin_site_reviews"), true);
  await elements.get("admin-sign-out").listeners.click();
  assert.equal(elements.get("review-admin").classList.contains("hidden"), true);
  assert.equal(elements.get("admin-sign-in-panel").classList.contains("hidden"), false);
});

test("admin sign-in errors stay on the page and clear the password", async () => {
  const api = {
    auth: {
      onAuthStateChange() {},
      getSession: async () => ({data: {session: null}}),
      signInWithPassword: async () => ({error: {message: "Invalid login credentials"}})
    }
  };
  const ids = ["review-admin", "review-admin-state", "review-admin-message", "admin-reviews",
    "admin-sign-in-panel", "admin-sign-in-form", "admin-email", "admin-password",
    "admin-sign-in", "admin-sign-out", "admin-auth-message"];
  const {elements} = harness(ids, api);
  await flush();
  elements.get("admin-password").value = "wrong";
  await elements.get("admin-sign-in-form").listeners.submit({preventDefault() {}});
  assert.equal(elements.get("admin-auth-message").textContent, "Invalid login credentials");
  assert.equal(elements.get("admin-password").value, "");
  assert.equal(elements.get("review-admin").classList.contains("hidden"), true);
});
