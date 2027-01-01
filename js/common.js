(function () {
  "use strict";

  var secondsPerChapter = 180;

  function chapterCount(story) {
    var count = Number(story && story.chapter_count);
    return Number.isSafeInteger(count) && count > 0 ? count : 6;
  }

  function chapterName(story, index) {
    if (index === chapterCount(story) - 1) return "The Final Story Moment";
    return "Story Moment " + (index + 1);
  }

  function sceneForChapter(story, index) {
    var title = chapterTitle(story, index);
    return { emoji: "📖", place: title, title: title };
  }

  function getClient() {
    var config = window.STORYBRIDGE_CONFIG || {};
    if (!window.supabase || !config.supabaseUrl || config.supabaseUrl.indexOf("YOUR-PROJECT") !== -1 ||
        !config.supabaseAnonKey || config.supabaseAnonKey.indexOf("YOUR_") === 0) {
      throw new Error("Connect a Supabase project first. Follow the setup steps in README.md.");
    }
    var client = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
    if (/\/(?:host|game-host|draw-host|draw-guess-host|draw-games|chess-host|admin|chat-review|personal)\.html$/.test(window.location.pathname) ||
        /\/chess-player\.html$/.test(window.location.pathname) && new URLSearchParams(window.location.search).get("host") === "1") {
      client.auth.onAuthStateChange(function (event, session) {
        if (event === "SIGNED_OUT" && hostIdle) { hostIdle.stop(); hostIdle = null; }
        if ((event === "SIGNED_IN" || event === "INITIAL_SESSION") && session) window.setTimeout(function () {
          startHostIdle(client, session).catch(function (error) { console.error("Host inactivity protection failed", error); });
        }, 0);
      });
    }
    return client;
  }

  var hostIdle = null;
  function idleBanner() {
    var banner = document.getElementById("host-idle-notice");
    if (!banner) {
      banner = document.createElement("section");
      banner.id = "host-idle-notice";
      banner.setAttribute("role", "alert");
      banner.style.cssText = "position:fixed;z-index:100000;top:12px;left:5%;width:90%;box-sizing:border-box;padding:20px;background:#fff4d1;color:#20302b;border:3px solid #c88712;border-radius:16px;";
      banner.idleText = document.createElement("p");
      banner.appendChild(banner.idleText);
      document.body.appendChild(banner);
    }
    return banner;
  }
  function idleButton(banner, label, action) {
    if (banner.idleAction && banner.idleAction.textContent === label) return;
    if (banner.idleAction) banner.idleAction.remove();
    var button = document.createElement("button");
    button.type = "button"; button.className = "button button-primary"; button.textContent = label;
    button.addEventListener("click", action);
    banner.appendChild(button); banner.idleAction = button;
  }
  function idleMessage(remaining, player) {
    return (player ? "Tell your host: " : "") + "Host sign-out in " + formatTime(Math.max(0, Math.ceil(remaining / 1000))) +
      " because the host has been inactive. Eligible Game, Colour by Numbers and Chess progress will be saved for eight days. " +
      "Other active sessions will end and all players will disconnect. " +
      (player ? "Ask the adult to use their studio to stay signed in." : "Use your studio or select Keep me signed in to continue.");
  }
  function validateIdle(data) {
    if (!data || typeof data.expired !== "boolean" || !Number.isFinite(Date.parse(data.now)) ||
        !Number.isFinite(Date.parse(data.expires_at))) throw new Error("The host inactivity deadline could not be verified.");
    return Date.now() + Date.parse(data.expires_at) - Date.parse(data.now);
  }
  async function startHostIdle(client, session) {
    var identity = session.user.id + ":" + session.user.last_sign_in_at;
    if (hostIdle && hostIdle.identity === identity) return hostIdle.check(false);
    if (hostIdle) hostIdle.stop();
    var state = {identity: identity, deadline: Infinity, pending: false, lastTouch: 0, stopped: false, locked: false};
    hostIdle = state;
    var originals = new Map();
    function unlock() {
      originals.forEach(function (original, node) { node.inert = original.inert; node.style.visibility = original.visibility; });
      originals.clear(); state.locked = false;
    }
    function lock(message) {
      var banner = idleBanner();
      document.querySelectorAll("dialog[open]").forEach(function (dialog) { dialog.close(); });
      Array.from(document.body.children).forEach(function (node) {
        if (node !== banner && !originals.has(node)) {
          originals.set(node, {inert: node.inert, visibility: node.style.visibility});
          node.inert = true; node.style.visibility = "hidden";
        }
      });
      state.locked = true;
      banner.idleText.textContent = message;
      idleButton(banner, "Retry sign-out check", function () { check(false); });
    }
    function render() {
      if (state.stopped || state.locked) return;
      var remaining = state.deadline - Date.now();
      if (remaining <= 0) {
        lock("Your host account has timed out. Checking saved progress and signing out...");
        check(false);
      } else if (remaining <= 5 * 60 * 1000) {
        var banner = idleBanner();
        banner.idleText.textContent = idleMessage(remaining, false);
        idleButton(banner, "Keep me signed in", function () { check(true); });
      } else {
        var existing = document.getElementById("host-idle-notice");
        if (existing) existing.remove();
      }
    }
    async function check(activity) {
      if (state.pending || state.stopped) return !state.locked;
      state.pending = true;
      try {
        var result = await client.rpc("host_idle_check", {p_activity: activity});
        if (result.error) throw result.error;
        var deadline = validateIdle(result.data);
        if (state.stopped) return false;
        state.deadline = deadline;
        if (result.data.expired) {
          lock("Your host account timed out. Eligible progress is saved; other active sessions have ended. Signing out...");
          var signedOut = await client.auth.signOut();
          if (signedOut.error) throw signedOut.error;
          try { window.localStorage.setItem("storybridge.host-timed-out", "1"); }
          catch (error) { console.error("Could not store the host timeout notice", error); }
          state.stop();
          window.location.replace("host.html");
          return false;
        }
        if (state.needsReload) { window.location.reload(); return false; }
        unlock(); render();
        return true;
      } catch (error) {
        console.error("Host inactivity check failed", error);
        lock("Host controls are locked because inactivity protection could not be confirmed. Check your connection and retry. " + friendlyError(error.message));
        return false;
      } finally { state.pending = false; }
    }
    function interacted(event) {
      if (!event.isTrusted || document.hidden || state.stopped) return;
      if (Date.now() >= state.deadline || state.locked) {
        if (!state.locked) lock("Your host account has timed out. Checking saved progress and signing out...");
        if (!idleBanner().contains(event.target)) { event.preventDefault(); event.stopImmediatePropagation(); }
        check(false); return;
      }
      if (Date.now() - state.lastTouch >= 15000) { state.lastTouch = Date.now(); check(true); }
    }
    function resumed() {
      if (!document.hidden) {
        lock("Checking the host account before continuing...");
        check(false);
      }
    }
    ["pointerdown", "keydown", "touchstart"].forEach(function (name) { document.addEventListener(name, interacted, true); });
    document.addEventListener("visibilitychange", resumed);
    window.addEventListener("pageshow", resumed);
    var timer = window.setInterval(function () {
      render();
      if (!document.hidden && Date.now() - lastPoll >= 30000) check(false);
    }, 1000);
    var lastPoll = 0;
    var rawCheck = check;
    check = function (activity) {
      if (state.inflight) {
        if (activity) state.queuedActivity = true;
        return state.inflight;
      }
      lastPoll = Date.now();
      state.inflight = rawCheck(activity).finally(function () {
        state.inflight = null;
        if (state.queuedActivity && !state.stopped && !state.locked) {
          state.queuedActivity = false; check(true);
        }
      });
      return state.inflight;
    };
    state.stop = function () {
      state.stopped = true; window.clearInterval(timer);
      unlock();
      var existing = document.getElementById("host-idle-notice");
      if (existing) existing.remove();
      ["pointerdown", "keydown", "touchstart"].forEach(function (name) { document.removeEventListener(name, interacted, true); });
      document.removeEventListener("visibilitychange", resumed); window.removeEventListener("pageshow", resumed);
    };
    state.check = check;
    lock("Checking host inactivity protection...");
    state.ready = check(false);
    return state.ready;
  }
  async function getHostSession(client) {
    var result = await client.auth.getSession();
    if (result.error || !result.data.session) return result;
    if (!await startHostIdle(client, result.data.session)) {
      if (hostIdle && !hostIdle.stopped) hostIdle.needsReload = true;
      return {data: {session: null}, error: new Error("Host session locked or expired. Sign in again after the inactivity check completes.")};
    }
    return result;
  }
  var playerIdle = {key: "", checked: 0, deadline: Infinity, pending: false};
  function updateHostIdleNotice(client, mode, token, connection) {
    var key = mode + ":" + token + ":" + connection;
    if (playerIdle.key !== key) playerIdle = {key: key, checked: 0, deadline: Infinity, pending: false};
    var state = playerIdle;
    var remaining = state.deadline - Date.now();
    var banner = document.getElementById("host-idle-notice");
    if (remaining <= 5 * 60 * 1000) idleBanner().idleText.textContent = idleMessage(remaining, true);
    else if (banner && !hostIdle) banner.remove();
    if (state.pending || Date.now() - state.checked < 30000) return;
    state.pending = true; state.checked = Date.now();
    client.rpc("player_host_idle_notice", {p_mode: mode, p_token: token, p_connection: connection}).then(function (result) {
      if (result.error) throw result.error;
      if (playerIdle !== state) return;
      state.deadline = result.data === null ? Infinity : validateIdle(result.data);
      if (state.deadline - Date.now() <= 5 * 60 * 1000) idleBanner().idleText.textContent = idleMessage(state.deadline - Date.now(), true);
      else if (!hostIdle) { var existing = document.getElementById("host-idle-notice"); if (existing) existing.remove(); }
    }).catch(function (error) {
      console.error("Player host-inactivity warning failed", error);
      if (playerIdle !== state) return;
      idleBanner().idleText.textContent = "The host inactivity warning could not be checked. Ask your host to check their studio. " + friendlyError(error.message);
    }).finally(function () { state.pending = false; });
  }

  function friendlyError(message) {
    var text = String(message || "");
    if (/failed to fetch|networkerror|network request failed|load failed|fetch failed|timed? ?out/i.test(text)) {
      return "We couldn't reach the StoryBridge server. Check your internet and try again.";
    }
    if (/429|rate limit|too many requests/i.test(text)) {
      return "That was a lot of requests at once. Please wait a moment and try again.";
    }
    if (/non-2xx|edge function returned|functionshttperror|functionsfetcherror|functionsrelayerror/i.test(text)) {
      return "Something went wrong on our side. Please try again in a moment.";
    }
    return text;
  }

  async function edgeErrorMessage(error) {
    var message = error && error.message ? error.message : "The AI request failed.";
    if (error && error.context && typeof error.context.clone === "function") {
      try {
        var details = await error.context.clone().json();
        if (details && typeof details.error === "string") return friendlyError(details.error);
      } catch (parseError) {
        return friendlyError(message);
      }
    }
    return friendlyError(message);
  }

  function formatTime(seconds) {
    var minutes = Math.floor(seconds / 60);
    return String(minutes).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
  }

  function secondsUntilNextChoice(story) {
    if (!story) return secondsPerChapter;
    if (story.choice_override) return 0;
    var count = chapterCount(story);
    var chapter = Math.max(0, Math.min(count - 1, Number(story.chapter) || 0));
    if (chapter >= count - 1) return 0;
    var unlockAt = Number(story.choice_unlock_remaining);
    if (story.choice_unlock_remaining != null && Number.isFinite(unlockAt) && Number(story.remaining_seconds) >= 0) {
      return Math.max(0, Number(story.remaining_seconds) - unlockAt);
    }
    if (!story.discussion_complete) return story.challenge != null ? 180 : 120;
    var totalSeconds = count * secondsPerChapter;
    var remaining = Number(story.remaining_seconds);
    if (!Number.isFinite(remaining)) remaining = totalSeconds;
    var elapsed = totalSeconds - Math.max(0, Math.min(totalSeconds, remaining));
    return Math.max(0, (chapter + 1) * secondsPerChapter - elapsed);
  }

  function estimatedSeconds(chapters, challenges) {
    var count = Math.max(1, Number(chapters) || 1);
    var withChallenge = Math.max(0, Math.min(count - 1, Number(challenges) || 0));
    return (count - 1 - withChallenge) * 120 + withChallenge * 180 + 120;
  }

  function activeTurnSlot(story) {
    if (!story || !Array.isArray(story.turn_order) || !story.turn_order.length) return 0;
    var position = Number(story.turn_position);
    if (!Number.isSafeInteger(position) || position < 0 || position >= story.turn_order.length) return 0;
    return Number(story.turn_order[position]);
  }

  function canChooseAtCurrentTime(story) {
    return Boolean(story && story.started && !story.ended && !story.image_safety_paused && !story.host_away &&
      !story.mystery_review_pending && !chapterGenerating(story) && !standardGenerationInterrupted(story) &&
      Number(story.chapter) < chapterCount(story) - 1 &&
      story.discussion_complete === true &&
      !hasPendingChallenge(story) &&
      secondsUntilNextChoice(story) === 0);
  }

  function hasPendingChallenge(story) {
    return Boolean(story && story.discussion_complete && story.challenge != null && !story.challenge_solved);
  }

  function standardGenerationInterrupted(story) {
    return Boolean(story && !story.mystery_mode && (story.story_generation_failed ||
      (story.paused && story.chapter_generation_id && !chapterGenerating(story))));
  }

  function canChoose(story) {
    return canChooseAtCurrentTime(story) && story.is_my_turn !== false;
  }

  function choicesVisible(story) {
    return Boolean(story && story.started && !story.ended && story.discussion_complete === true &&
      Number(story.chapter) < chapterCount(story) - 1);
  }

  function canChooseForSlot(story, slot) {
    return canChooseAtCurrentTime(story) && activeTurnSlot(story) === slot;
  }

  function choiceGateMessage(story) {
    if (!story || story.ended) return "";
    var count = chapterCount(story);
    var chapter = Math.max(0, Math.min(count - 1, Number(story.chapter) || 0));
    if (!story.started) return "Start the timer to begin this story moment.";
    if (story.mystery_review_pending) return "Your Story Master is reviewing the next chapter.";
    if (chapterGenerating(story)) return "The next chapter is being prepared; the timer is paused.";
    if (standardGenerationInterrupted(story)) return "The next chapter could not be completed. Ask your Story Master to resume the timer before retrying.";
    if (story.host_away) return "Your Story Master has stepped away. Choices unlock when they come back.";
    if (!story.discussion_complete) return "Discuss this story moment together. Your Story Master will continue when you're ready.";
    if (chapter === count - 1) return "Enjoy this final story moment. Players can finish when they are ready.";
    if (story.is_my_turn === false) {
      return "It's " + (story.active_turn_label || ("Player " + (activeTurnSlot(story) + 1))) +
        "'s turn to choose. Enjoy the story together!";
    }
    if (hasPendingChallenge(story)) return "Solve the chapter challenge before choosing what happens next.";
    if (story.choice_override) return "Your Story Master unlocked this choice. Choose how the adventure continues.";
    var remaining = secondsUntilNextChoice(story);
    if (remaining > 0) {
      if (story.paused) return "The timer is paused. Resume it to continue this moment; the choices unlock in " + formatTime(remaining) + ".";
      return "Discuss the choices with the table before they unlock (" + formatTime(remaining) +
        " left). Your Story Master can unlock them early if the conversation finishes sooner.";
    }
    return "Ready for the next choice? " + (isDiceChapter(story) ? "Roll the dice to see what happens next." : "Choose how the adventure continues.");
  }

  function generatedChapter(story, index) {
    var generated = story && story.generated_story;
    if (!generated || !Array.isArray(generated.chapters)) return null;
    var chapter = generated.chapters[index];
    return chapter && typeof chapter === "object" ? chapter : null;
  }

  function isBilingualLanguage(language) {
    return ["vi", "mi", "fr", "es", "it"].indexOf(language) !== -1;
  }

  function renderBilingual(element, source, english, language) {
    element.replaceChildren();
    var primary = document.createElement("span");
    primary.lang = language === "mi" ? "mi" : isBilingualLanguage(language) ? language : "vi";
    primary.textContent = source;
    var translation = document.createElement("span");
    translation.lang = "en";
    translation.className = "english-translation";
    translation.textContent = typeof english === "string" && english.trim() ?
      english : "English translation unavailable.";
    element.append(primary, translation);
  }

  function renderBilingualScene(element, chapter, language) {
    element.replaceChildren();
    var sentences = chapter && chapter.english && chapter.english.sentences;
    if (!Array.isArray(sentences) || !sentences.length) {
      renderBilingual(element, chapter ? chapter.scene : "", "", language);
      return;
    }
    sentences.forEach(function (sentence) {
      var pair = document.createElement("span");
      pair.className = "bilingual-sentence";
      renderBilingual(pair, sentence.source, sentence.translation, language);
      element.appendChild(pair);
    });
  }

  function chapterImagePath(story, index) {
    var chapter = generatedChapter(story, index);
    if (!chapter || typeof chapter.image_path !== "string") return "";
    var pathPattern = /^[0-9a-f]{64}\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/){2}chapter-(\d+)\.jpg$/i;
    var match = pathPattern.exec(chapter.image_path);
    return match && Number(match[2]) === index + 1 ? chapter.image_path : "";
  }

  function showChapterImage(image, story, index, loadImage) {
    var container = image.parentElement;
    var feedback = container.querySelector("[data-image-feedback]");
    var message = container.querySelector("[data-image-message]");
    var retry = container.querySelector("[data-image-retry]");
    var path = chapterImagePath(story, index);
    var previous = image.storyImage;
    var key = path && story.id ? story.id + ":" + path : "";
    var missing = Boolean(!path && generatedChapter(story, index) && !story.ended);
    if (previous && previous.key === key && previous.missing === missing) return;
    image.onerror = null;
    image.removeAttribute("src");
    if (previous && previous.timer !== null) window.clearTimeout(previous.timer);
    if (previous && previous.url) URL.revokeObjectURL(previous.url);
    image.classList.add("hidden");
    container.classList.remove("has-generated-image");
    feedback.classList.add("hidden");
    retry.classList.add("hidden");
    image.storyImage = { key: key, missing: missing, url: "", timer: null, attempts: 0 };
    if (!key) {
      if (missing) {
        message.textContent = "No picture is available for this story moment.";
        feedback.classList.remove("hidden");
      }
      return;
    }
    var current = image.storyImage;

    async function failed(error) {
      if (image.storyImage !== current) return;
      console.error("Could not load story illustration", error);
      image.onerror = null;
      image.onload = null;
      image.removeAttribute("src");
      if (current.url) URL.revokeObjectURL(current.url);
      current.url = "";
      image.classList.add("hidden");
      container.classList.remove("has-generated-image");
      feedback.classList.remove("hidden");
      message.textContent = "The picture couldn't load.";
      var detail = await edgeErrorMessage(error);
      if (image.storyImage !== current) return;
      if (current.attempts < 4) {
        message.textContent = "The picture couldn't load: " + detail + " Retrying...";
        current.timer = window.setTimeout(attempt, Math.pow(2, current.attempts) * 1000);
      } else {
        message.textContent = "The picture couldn't load: " + detail + " Check your connection and try again.";
        retry.classList.remove("hidden");
      }
    }

    function attempt() {
      if (image.storyImage !== current) return;
      current.timer = null;
      current.attempts += 1;
      retry.classList.add("hidden");
      Promise.resolve().then(loadImage).then(function (result) {
        if (image.storyImage !== current) return;
        if (result.error) throw result.error;
        if (!(result.data instanceof Blob) || result.data.type !== "application/octet-stream") {
          throw new Error("Invalid story illustration response.");
        }
        current.url = URL.createObjectURL(new Blob([result.data], { type: "image/jpeg" }));
        image.onerror = function () { failed(new Error("The illustration couldn't be displayed.")); };
        image.onload = function () {
          if (image.storyImage !== current) return;
          feedback.classList.add("hidden");
          image.classList.remove("hidden");
          container.classList.add("has-generated-image");
        };
        image.src = current.url;
      }).catch(failed);
    }

    retry.onclick = function () {
      if (image.storyImage !== current) return;
      current.attempts = 0;
      message.textContent = "Loading the picture...";
      attempt();
    };
    attempt();
  }

  function chapterTitle(story, index) {
    var chapter = generatedChapter(story, index);
    if (!chapter || typeof chapter.title !== "string") return chapterName(story, index);
    return chapter.title.split(/\s+/).map(function (word) {
      return word ? word.charAt(0).toUpperCase() + word.slice(1) : word;
    }).join(" ");
  }

  function isDiceChapter(story) {
    var index = Math.max(0, Math.min(chapterCount(story) - 1, Number(story && story.chapter) || 0));
    var chapter = generatedChapter(story, index);
    return Boolean(chapter && Array.isArray(chapter.choices) && chapter.choices.length === 6);
  }

  // Describes the dice outcome that led into the current chapter, or null.
  function diceRollNote(story) {
    var index = Math.max(0, Math.min(chapterCount(story) - 1, Number(story && story.chapter) || 0));
    var previous = generatedChapter(story, index - 1);
    var face = story && story.last_choice_index;
    if (index < 1 || !previous || !Array.isArray(previous.choices) || previous.choices.length !== 6 ||
        !Number.isInteger(face) || face < 0 || face > 5) return null;
    var note = { face: face + 1, text: String(previous.choices[face]) };
    if (isBilingualLanguage(story.story_language)) {
      note.english = previous.english && previous.english.choices && previous.english.choices[face];
    }
    return note;
  }

  function chapterChoices(story) {
    var index = Math.max(0, Math.min(chapterCount(story) - 1, Number(story && story.chapter) || 0));
    var chapter = generatedChapter(story, index);
    if (chapter && Array.isArray(chapter.choices) && (chapter.choices.length === 2 || chapter.choices.length === 6)) return chapter.choices;
    return [];
  }

  function discussionNote(story, index) {
    var notes = story && story.discussion_notes;
    return notes && typeof notes[index] === "string" ? notes[index] : "";
  }

  function chapterActivity(story) {
    var index = Math.max(0, Math.min(chapterCount(story) - 1, Number(story && story.chapter) || 0));
    var generated = generatedChapter(story, index);
    if (generated && typeof generated.activity === "string") return generated.activity;
    return "No discussion prompt is available for this story moment.";
  }

  function sceneText(story) {
    var index = Math.max(0, Math.min(chapterCount(story) - 1, Number(story && story.chapter) || 0));
    var generated = generatedChapter(story, index);
    if (generated && typeof generated.scene === "string") return generated.scene;
    return "The story for this moment is not available. Ask your Story Master to reconnect and check generation.";
  }

  function makeToken() {
    var bytes = new Uint8Array(32);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, function (byte) { return byte.toString(16).padStart(2, "0"); }).join("");
  }

  function makeUuid() {
    var bytes = window.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    var hex = Array.from(bytes, function (byte) {
      return byte.toString(16).padStart(2, "0");
    }).join("");
    return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" +
      hex.slice(16, 20) + "-" + hex.slice(20);
  }

  function hashToken(token) {
    return window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)).then(function (digest) {
      return Array.from(new Uint8Array(digest), function (byte) { return byte.toString(16).padStart(2, "0"); }).join("");
    });
  }

  function makeJoinCode() {
    var alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    return Array.from(window.crypto.getRandomValues(new Uint8Array(10)), function (byte) {
      return alphabet[byte & 31];
    }).join("");
  }

  function normalizeJoinCode(code) {
    return code.toUpperCase().replace(/[\s-]/g, "");
  }

  function readCodePlayer(active) {
    var storage = active ? window.sessionStorage : window.localStorage;
    var value = storage.getItem("storybridge.code-player");
    if (!value) return null;
    var player = JSON.parse(value);
    if (!player || !["story", "game", "draw", "chess"].includes(player.mode) || !/^[a-f0-9]{64}$/i.test(player.token)) {
      throw new Error("The saved player session is invalid. Ask your host for a new code.");
    }
    return player;
  }

  function activateCodePlayer(player) {
    if (!player || !["story", "game", "draw", "chess"].includes(player.mode) || !/^[a-f0-9]{64}$/i.test(player.token)) {
      throw new Error("The player session is invalid.");
    }
    var value = JSON.stringify({ mode: player.mode, token: player.token });
    window.localStorage.setItem("storybridge.code-player", value);
    window.sessionStorage.setItem("storybridge.code-player", value);
  }

  function openHostPlayerTab() {
    var tab = window.open("about:blank", "_blank");
    if (!tab) throw new Error("Allow pop-ups for StoryBridge, then choose Play As again.");
    tab.opener = null;
    return {
      navigate: function (page) {
        if (tab.closed) throw new Error("The player tab was closed. Choose Play As again.");
        ["storybridge.code-player", "storybridge.host-player", "storybridge.draw-host-player",
          "storybridge.host-join-code"].forEach(function (key) {
          var value = window.sessionStorage.getItem(key);
          if (value === null) tab.sessionStorage.removeItem(key);
          else tab.sessionStorage.setItem(key, value);
        });
        tab.location.replace(new URL(page, window.location.href).href);
      },
      close: function () { tab.close(); }
    };
  }

  function clearCodePlayer(token) {
    [window.sessionStorage, window.localStorage].forEach(function (storage) {
      var value = storage.getItem("storybridge.code-player");
      if (value && JSON.parse(value).token === token) storage.removeItem("storybridge.code-player");
    });
  }

  function rejectPrivatePlayerLink() {
    var query = new URLSearchParams(window.location.search);
    var fragment = new URLSearchParams((window.location.hash || "").slice(1));
    if (!query.has("token") && !fragment.has("token")) return false;
    window.sessionStorage.removeItem("storybridge.code-player");
    window.history.replaceState(null, "", window.location.pathname);
    return true;
  }

  function bytesToHex(bytes) {
    return Array.from(bytes, function (byte) { return byte.toString(16).padStart(2, "0"); }).join("");
  }

  function hexToBytes(hex) {
    return new Uint8Array(hex.match(/../g).map(function (pair) { return parseInt(pair, 16); }));
  }

  async function joinCodeKey(code) {
    var material = new TextEncoder().encode("StoryBridge join code v1:" + code);
    var hash = await window.crypto.subtle.digest("SHA-256", material);
    return window.crypto.subtle.importKey("raw", hash, "AES-GCM", false, ["encrypt", "decrypt"]);
  }

  async function encryptJoinToken(code, token) {
    var iv = window.crypto.getRandomValues(new Uint8Array(12));
    var encrypted = await window.crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv }, await joinCodeKey(code), new TextEncoder().encode(token));
    return { encryptedToken: bytesToHex(new Uint8Array(encrypted)), iv: bytesToHex(iv) };
  }

  async function decryptJoinToken(code, encryptedToken, iv) {
    if (!/^[a-f0-9]{160}$/.test(encryptedToken) || !/^[a-f0-9]{24}$/.test(iv)) {
      throw new Error("Invalid join response");
    }
    var decrypted = await window.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: hexToBytes(iv) }, await joinCodeKey(code), hexToBytes(encryptedToken));
    var token = new TextDecoder().decode(decrypted);
    if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Invalid player token");
    return token;
  }

  function adventureStage(story, options) {
    options = options || {};
    var turnName = options.turnName || "The player";
    var info = function (key, title, detail, extra) {
      return Object.assign({ key: key, title: title, detail: detail, steps: [], current: -1, notify: false, tone: "wait" }, extra || {});
    };
    if (!story) return info("none", "No adventure yet", "Create an adventure to begin.");
    if (story.ended) return info("ended", "Adventure finished", "Every story moment is complete. Start a new session when you're ready.", { tone: "done" });
    if (story.character_setup && !story.generated_story) {
      return info("characters", "Waiting for characters", "Players are creating their characters. The opening story is made once everyone has saved.");
    }
    var count = chapterCount(story);
    var chapter = Math.max(0, Math.min(count - 1, Number(story.chapter) || 0));
    var last = chapter >= count - 1;
    var hasChallenge = !last && story.challenge != null;
    var steps = [{ key: "discuss", label: "Discuss" }];
    if (hasChallenge) steps.push({ key: "challenge", label: "Challenge" });
    if (last) steps.push({ key: "finish", label: "Finish" });
    else steps.push({ key: "timer", label: "Timer" }, { key: "choose", label: "Choose" });
    var chapterLabel = "Chapter " + (chapter + 1) + " of " + count;
    var make = function (key, title, detail, extra) {
      var result = info(key, title, detail, extra);
      result.steps = steps; result.chapterLabel = chapterLabel; result.chapter = chapter;
      result.current = steps.findIndex(function (step) { return step.key === key; });
      return result;
    };
    if (!story.started) {
      return make("start", "Ready to begin", "Check your players have joined, then start the timer.", { tone: "action", chapter: chapter });
    }
    if (story.image_safety_paused) {
      return make("blocked", "Picture blocked by the safety check",
        "The timer is paused. Reword the storyline and apply changes to restart, or resume and choose differently.", { tone: "alert", notify: true });
    }
    if (options.busy) {
      return make("creating", "Creating the next story moment", "The AI is writing the next chapter and painting its picture.");
    }
    if (!story.discussion_complete) {
      var continueLabel = last ? "Finish discussion" :
        hasChallenge && !story.challenge_solved ? "Continue to challenge" : "Continue to choices";
      return make("discuss", "Read and discuss the story",
        "Read this chapter together. When you're ready, press “" + continueLabel + "” to continue.", { tone: "action", notify: true });
    }
    if (last) {
      return make("finish", "Final chapter",
        "Players can finish the adventure when they're ready. Press “Finish discussion” first if you haven't.", { tone: "action", notify: true });
    }
    if (hasPendingChallenge(story)) {
      var preparing = story.challenge.status && story.challenge.status !== "ready";
      return make("challenge", preparing ? "Preparing the challenge" : "Players are solving the challenge",
        preparing ? "The challenge will appear for players in a moment." :
          "The timer is running (" + formatTime(secondsUntilNextChoice(story)) + " left). Choices unlock once it is solved and the timer ends. You can replace or skip the challenge.", { tone: "wait" });
    }
    var remaining = secondsUntilNextChoice(story);
    if (remaining > 0) {
      return make("timer", "Choices unlock in " + formatTime(remaining),
        (story.challenge ? "The challenge is solved; waiting for the timer. " : "") + (story.paused ? "The timer is paused; resume it to keep counting. " : "") +
        "You can use Unlock Next Choice to skip the wait.", { tone: "wait", notify: Boolean(story.challenge) });
    }
    return make("choose", isDiceChapter(story) ? turnName + " can roll the dice now" : turnName + " can choose now",
      isDiceChapter(story) ? "The dice roll is unlocked. Waiting for " + turnName + " to roll, or roll for them (or pick a face) below." :
        "The choices are unlocked. Waiting for " + turnName + " to pick what happens next.",
      { tone: "ready", notify: true });
  }

  async function activeModeSessions(client, mode, ownerId) {
    if (!["story", "game", "draw"].includes(mode) || !ownerId) throw new Error("Cannot identify the active sessions.");
    var rows = [];
    var pageSize = 50;
    for (var offset = 0; ; offset += pageSize) {
      var query = client.from(mode === "story" ? "adventure_sessions" : mode === "draw" ? "draw_sessions" : "game_sessions")
        .select(mode === "story" ? "id,generated_story" : "id")
        .eq("parent_id", ownerId).eq("ended", false);
      if (mode === "game" || mode === "draw") query = query.is("saved_until", null).gt("expires_at", new Date().toISOString());
      var result = await query.order("id").range(offset, offset + pageSize - 1);
      if (result.error) throw result.error;
      if (!Array.isArray(result.data) || result.data.some(function (row) { return !row || typeof row.id !== "string"; })) {
        throw new Error("The server returned an invalid session list.");
      }
      rows = rows.concat(result.data);
      if (result.data.length < pageSize) return rows;
    }
  }

  function confirmHostSignOut() {
    return window.confirm("Signing out ends all active Story, Game, Draw and Chess sessions. " +
      "Story adventures cannot be saved. To keep an eligible Game, Draw or Chess session, cancel and use Save and Close in that studio. " +
      "Existing saved games and drawings are kept. Sign out?");
  }

  function chooseModeAction(title, description, actions) {
    if (document.querySelector(".mode-action-dialog[open]")) return Promise.resolve("stay");
    var focused = document.activeElement;
    var dialog = document.createElement("dialog");
    dialog.className = "mode-action-dialog";
    dialog.setAttribute("aria-labelledby", "mode-action-title");
    dialog.setAttribute("aria-describedby", "mode-action-description");
    var heading = document.createElement("h2");
    heading.id = "mode-action-title"; heading.textContent = title;
    var text = document.createElement("p");
    text.id = "mode-action-description"; text.textContent = description;
    var form = document.createElement("form");
    form.method = "dialog"; form.className = "mode-action-buttons";
    actions.forEach(function (action, index) {
      var button = document.createElement("button");
      button.type = "submit"; button.value = action.value; button.textContent = action.label;
      button.className = "button " + (action.danger ? "button-danger" : action.primary ? "button-primary" : "button-outline");
      button.autofocus = index === 0;
      form.appendChild(button);
    });
    dialog.append(heading, text, form);
    document.body.appendChild(dialog);
    dialog.returnValue = "stay";
    return new Promise(function (resolve, reject) {
      dialog.addEventListener("keydown", function (event) {
        if (event.key !== "Escape") return;
        event.preventDefault(); event.stopPropagation(); dialog.close("stay");
      });
      dialog.addEventListener("close", function () {
        var value = dialog.returnValue;
        dialog.remove();
        if (focused && focused.isConnected) focused.focus({ preventScroll: true });
        resolve(actions.some(function (action) { return action.value === value; }) ? value : "stay");
      }, { once: true });
      try { dialog.showModal(); }
      catch (error) { dialog.remove(); reject(error); }
    });
  }

  function chooseModeSwitch(mode, count, canSave) {
    var actions = [{ value: "stay", label: "Stay" }];
    if (canSave) actions.push({ value: "save", label: "Save and Switch", primary: true });
    actions.push({ value: "end", label: "End and Switch", danger: true });
    return chooseModeAction("Switch modes?", "You have " + count + " active " + mode + " session" +
      (count === 1 ? "" : "s") + ". Ending closes the session for every player. " +
      (mode === "Draw" ? "Download a finished picture before ending. " : "") +
      (canSave ? "Saving keeps progress for eight days and disconnects players; new codes are needed to resume." :
        mode === "Story" ? "Story sessions cannot be saved." : count > 1 ?
          "To save progress, stay and save eligible sessions individually first." :
          "This session cannot be saved right now. Stay to finish preparation or review its status."),
      actions);
  }

  async function signOutHost(client, idleCheck) {
    if (idleCheck) {
      var activeStory = await client.rpc("parent_has_active_group_story");
      if (activeStory.error) throw new Error("Couldn't verify player activity. Sign-out has not completed. " +
        friendlyError(activeStory.error.message));
      if (typeof activeStory.data !== "boolean") {
        throw new Error("Couldn't verify player activity. Sign-out has not completed.");
      }
      if (activeStory.data || !idleCheck()) return false;
      var activeGame = await client.rpc("parent_has_active_group_game");
      if (activeGame.error) throw new Error("Couldn't verify player activity. Sign-out has not completed. " +
        friendlyError(activeGame.error.message));
      if (typeof activeGame.data !== "boolean") {
        throw new Error("Couldn't verify player activity. Sign-out has not completed.");
      }
      if (activeGame.data || !idleCheck()) return false;
      var activeDraw = await client.rpc("parent_has_active_group_draw");
      if (activeDraw.error) throw new Error("Couldn't verify player activity. Sign-out has not completed. " +
        friendlyError(activeDraw.error.message));
      if (typeof activeDraw.data !== "boolean") {
        throw new Error("Couldn't verify player activity. Sign-out has not completed.");
      }
      if (activeDraw.data || !idleCheck()) return false;
    }
    var chessEnabled = window.STORYBRIDGE_CONFIG && window.STORYBRIDGE_CONFIG.chessMode === true;
    var cleanup = chessEnabled ? await client.rpc("chess_host_end_sessions", { p_idle: Boolean(idleCheck) }) :
      await client.rpc(idleCheck ? "host_end_inactive_sessions" : "host_end_active_sessions");
    if (cleanup.error) throw new Error("Couldn't close all active sessions. Sign-out has not completed. " +
      friendlyError(cleanup.error.message));
    if (idleCheck && cleanup.data === false) return false;
    if (!cleanup.data || !["story", "game", "draw"].every(function (mode) {
      return Number.isSafeInteger(cleanup.data[mode]) && cleanup.data[mode] >= 0;
    })) throw new Error("The server did not confirm session cleanup. Sign-out has not completed; try again.");
    if (chessEnabled && (!Number.isSafeInteger(cleanup.data.chess) || cleanup.data.chess < 0)) {
      throw new Error("The server did not confirm Chess cleanup. Sign-out has not completed; try again.");
    }
    var result = await client.auth.signOut();
    if (result.error) throw new Error("Your unsaved sessions have closed, but sign-out failed. " +
      friendlyError(result.error.message));
    return true;
  }

  function toast(message) {
    var element = document.getElementById("toast");
    if (!element) return;
    element.textContent = message;
    element.classList.add("show");
    window.clearTimeout(element._timer);
    element._timer = window.setTimeout(function () { element.classList.remove("show"); }, 2600);
  }

  function watchSessionActivity(reportActivity, reportError) {
    var lastSent = 0;
    var sending = false;
    async function interacted() {
      if (document.hidden || sending || Date.now() - lastSent < 30000) return;
      sending = true;
      try {
        await reportActivity();
        lastSent = Date.now();
      } catch (error) {
        reportError(error);
      } finally {
        sending = false;
      }
    }
    ["pointerdown", "keydown"].forEach(function (name) {
      document.addEventListener(name, interacted, { passive: true });
    });
  }

  function updateConnectionStatus(authenticated) {
    var indicator = document.getElementById("host-connection-status");
    if (!indicator) return;
    indicator.hidden = !authenticated;
    if (!authenticated) return;
    var secure = window.location.protocol === "https:" && window.isSecureContext === true;
    indicator.querySelector("[data-connection-icon]").textContent = secure ? "\uD83D\uDD12" : "\uD83D\uDD13";
    indicator.querySelector("[data-connection-label]").textContent = secure ? "Secure Connection" : "Unsecure Connection";
    indicator.dataset.secure = String(secure);
    indicator.title = secure ?
      "This page uses HTTPS and the browser reports a secure context. This is not an app security audit or a backend login check." :
      "This page does not have a verified HTTPS secure context. Use the HTTPS site before sharing private information.";
  }

  function chapterGenerating(story) {
    return Boolean(story && !story.ended && story.chapter_generation_id &&
      Number(story.chapter_generation_chapter) === Number(story.chapter) &&
      Date.parse(story.chapter_generation_until) > Date.now());
  }

  function bindCharacterCounter(input, counter) {
    function update() {
      counter.textContent = input.value.length.toLocaleString("en-US") + " / " +
        input.maxLength.toLocaleString("en-US") + " characters";
    }
    input.addEventListener("input", update);
    window.addEventListener("pageshow", update);
    update();
    return update;
  }

  window.StoryBridge = {
    getHostSession: getHostSession,
    updateHostIdleNotice: updateHostIdleNotice,
    chooseModeAction: chooseModeAction,
    chooseModeSwitch: chooseModeSwitch,
    bindCharacterCounter: bindCharacterCounter,
    chapterGenerating: chapterGenerating,
    standardGenerationInterrupted: standardGenerationInterrupted,
    updateConnectionStatus: updateConnectionStatus,
    confirmHostSignOut: confirmHostSignOut,
    signOutHost: signOutHost,
    chapterCount: chapterCount,
    chapterName: chapterName,
    sceneForChapter: sceneForChapter,
    chapterActivity: chapterActivity,
    chapterChoices: chapterChoices,
    isDiceChapter: isDiceChapter,
    diceRollNote: diceRollNote,
    adventureStage: adventureStage,
    chapterTitle: chapterTitle,
    generatedChapter: generatedChapter,
    renderBilingual: renderBilingual,
    renderBilingualScene: renderBilingualScene,
    isBilingualLanguage: isBilingualLanguage,
    discussionNote: discussionNote,
    canChoose: canChoose,
    canChooseForSlot: canChooseForSlot,
    choicesVisible: choicesVisible,
    hasPendingChallenge: hasPendingChallenge,
    activeTurnSlot: activeTurnSlot,
    choiceGateMessage: choiceGateMessage,
    formatTime: formatTime,
    getClient: getClient,
    friendlyError: friendlyError,
    watchSessionActivity: watchSessionActivity,
    activeModeSessions: activeModeSessions,
    edgeErrorMessage: edgeErrorMessage,
    decryptJoinToken: decryptJoinToken,
    encryptJoinToken: encryptJoinToken,
    readCodePlayer: readCodePlayer,
    activateCodePlayer: activateCodePlayer,
    openHostPlayerTab: openHostPlayerTab,
    clearCodePlayer: clearCodePlayer,
    rejectPrivatePlayerLink: rejectPrivatePlayerLink,
    hashToken: hashToken,
    makeJoinCode: makeJoinCode,
    makeUuid: makeUuid,
    makeToken: makeToken,
    normalizeJoinCode: normalizeJoinCode,
    secondsUntilNextChoice: secondsUntilNextChoice,
    estimatedSeconds: estimatedSeconds,
    sceneText: sceneText,
    showChapterImage: showChapterImage,
    toast: toast
  };
}());
