(function () {
  "use strict";

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function create(options) {
    if (!window.STORYBRIDGE_CONFIG || window.STORYBRIDGE_CONFIG.personalChatPreview !== true) return;
    var key = "", context = null, version = 0, loading = false, sending = false, enabling = false;
    var allMessages = [], historyComplete = false;
    var nextPoll = 0, playerAvailable = false, playerLeaving = false, leaveTimer = null;
    var panel = element("aside", "personal-chat");
    if (options.role === "player") panel.classList.add("personal-chat-player", "personal-chat-away");
    panel.hidden = true;
    panel.setAttribute("aria-label", "Session chat");
    var content = element("div", "personal-chat-content");
    content.id = "personal-chat-content";
    var heading = element("h2", "", "Session chat");
    var note = element("p", "personal-chat-note",
      "Messages are checked by OpenAI and can be seen by the host. Do not share private information.");
    var status = element("p", "personal-chat-status");
    status.setAttribute("role", "status");
    var safetyAlert = element("p", "personal-chat-status");
    safetyAlert.setAttribute("role", "status");
    var enable = element("div", "personal-chat-enable");
    var explanation = element("p", "", "Chat is for adult-only sessions until safeguarding review is complete. Leave it off if children are participating. Before enabling chat, make sure everyone has appropriate permission. Messages are sent to OpenAI for screening. Screening can miss harmful content. When chat is off, players lose access but the host can still review messages until the session ends or is saved. Blocked messages are kept for safety review.");
    var enableButton = element("button", "personal-chat-button personal-chat-primary", "I understand and enable chat");
    enableButton.type = "button";
    var privacy = element("a", "personal-chat-review", "Read the chat privacy notice");
    privacy.href = "terms.html?v=2026-12-24.3#session-chat";
    privacy.target = "_blank";
    privacy.rel = "noopener noreferrer";
    enable.append(explanation, privacy, enableButton);
    var messages = element("div", "personal-chat-messages");
    messages.setAttribute("role", "log");
    messages.setAttribute("aria-label", "Messages");
    messages.setAttribute("aria-live", "off");
    var older = element("button", "personal-chat-button", "Load earlier messages");
    older.type = "button";
    older.hidden = true;
    var form = element("form", "personal-chat-form");
    var label = element("label", "", "Your message");
    var input = element("textarea", "personal-chat-input");
    input.id = "personal-chat-input";
    input.rows = 2;
    input.maxLength = 1000;
    input.placeholder = "Enter to send; Shift+Enter for a new line";
    label.htmlFor = input.id;
    var send = element("button", "personal-chat-button personal-chat-primary", "Send");
    send.type = "submit";
    var feedback = element("p", "personal-chat-status");
    feedback.setAttribute("role", "status");
    form.append(label, input, send, feedback);
    content.append(heading, note, status, safetyAlert, enable);
    var disableButton = null, reviewButton = null, reviewList = null, reviewStatus = null, reviewMore = null;
    var reviewCursor = null, reviewing = false;
    if (options.role === "host") {
      disableButton = element("button", "personal-chat-button", "Turn chat off");
      disableButton.type = "button";
      disableButton.hidden = true;
      content.append(disableButton);
    }
    content.append(older, messages, form);
    if (options.role === "host") {
      reviewButton = element("button", "personal-chat-button", "Chat safety review");
      reviewButton.type = "button";
      reviewStatus = element("p", "personal-chat-status");
      reviewStatus.setAttribute("role", "status");
      reviewList = element("div", "personal-chat-review-list");
      reviewMore = element("button", "personal-chat-button", "Load older blocked messages");
      reviewMore.type = "button";
      reviewMore.hidden = true;
      var contact = element("p", "personal-chat-note", "After the session ends, contact ");
      var contactLink = element("a", "personal-chat-review", "admin.storybridge@gmail.com");
      contactLink.href = "mailto:admin.storybridge@gmail.com";
      contact.append(contactLink, document.createTextNode(" about concerns. Avoid sending private information."));
      content.append(reviewButton, reviewStatus, reviewList, reviewMore, contact);
    }
    panel.append(content);
    document.body.appendChild(panel);
    var unavailable = element("p", "personal-chat-unavailable");
    unavailable.setAttribute("role", "status");
    unavailable.hidden = true;
    if (options.role === "player") document.body.appendChild(unavailable);

    var header = document.querySelector(".topbar");
    if (header) {
      function alignHeader() { panel.style.setProperty("--personal-chat-header", header.offsetHeight + "px"); }
      alignHeader();
      window.addEventListener("resize", alignHeader);
      if (window.ResizeObserver) new window.ResizeObserver(alignHeader).observe(header);
    }

    function updateLayout() {
      panel.classList.add("personal-chat-open");
      document.body.classList.toggle("personal-chat-expanded", Boolean(context &&
        (options.role === "host" || playerAvailable || playerLeaving)));
    }
    function cancelLeave() {
      if (leaveTimer !== null) window.clearTimeout(leaveTimer);
      leaveTimer = null;
      playerLeaving = false;
    }
    function hidePlayer(animate) {
      if (options.role !== "player") return;
      var shouldAnimate = animate !== false && playerAvailable && !document.hidden &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      cancelLeave();
      if (shouldAnimate) {
        playerLeaving = true;
        leaveTimer = window.setTimeout(function () {
          leaveTimer = null;
          playerLeaving = false;
          updateLayout();
        }, 300);
      }
      version++;
      loading = false;
      sending = false;
      playerAvailable = false;
      input.value = "";
      feedback.textContent = "";
      messages.replaceChildren();
      allMessages = []; historyComplete = false; older.hidden = true;
      form.hidden = true; messages.hidden = true;
      send.disabled = false;
      panel.inert = true;
      panel.setAttribute("aria-hidden", "true");
      panel.classList.remove("personal-chat-entering");
      panel.classList.add("personal-chat-away");
    }
    function reset(next) {
      version++;
      context = next;
      key = next ? [next.id, next.token || "", next.connection || ""].join(":") : "";
      loading = false; sending = false; enabling = false; nextPoll = 0;
      allMessages = []; historyComplete = false; older.hidden = true; older.disabled = false;
      messages.replaceChildren();
      input.value = "";
      status.textContent = "";
      safetyAlert.textContent = "";
      feedback.textContent = "";
      reviewCursor = null; reviewing = false;
      if (reviewList) {
        reviewList.replaceChildren();
        reviewStatus.textContent = "";
        reviewMore.hidden = true;
        reviewButton.disabled = false;
        reviewMore.disabled = false;
      }
      enable.hidden = true;
      form.hidden = true;
      messages.hidden = true;
      if (disableButton) { disableButton.hidden = true; disableButton.disabled = false; }
      send.disabled = false;
      enableButton.disabled = false;
      unavailable.hidden = true;
      if (options.role === "player") hidePlayer(false);
      panel.hidden = !next;
      updateLayout();
    }
    function currentVersion(current) {
      if (current !== version) return false;
      var next = options.getContext();
      var nextKey = next ? [next.id, next.token || "", next.connection || ""].join(":") : "";
      if (nextKey !== key || (next && context && next.client !== context.client)) {
        reset(next);
        return false;
      }
      return true;
    }
    function updateContext() {
      var next = options.getContext();
      var nextKey = next ? [next.id, next.token || "", next.connection || ""].join(":") : "";
      if (nextKey !== key || (next && context && next.client !== context.client)) reset(next);
      if (context && !document.hidden && Date.now() >= nextPoll && !loading) refresh();
    }
    async function failure(error) {
      if (error && error.context && typeof error.context.clone === "function") {
        try {
          var body = await error.context.clone().json();
          if (body && typeof body.error === "string") return body.error;
        } catch (parseError) {
          console.error("Could not read the chat error response", parseError.name);
        }
      }
      return "Chat couldn't connect. Check your connection and try again.";
    }
    function payload(action) {
      var value = {action: action, mode: options.mode, role: options.role, session_id: context.id};
      if (options.role === "player") {
        value.token = context.token;
        value.connection = context.connection;
      }
      return value;
    }
    async function list(body) {
      var timeout;
      try {
        return await Promise.race([
          context.client.functions.invoke("personal-chat", {body: body}),
          new Promise(function (_, reject) {
            timeout = window.setTimeout(function () { reject(new Error("Chat couldn't connect. Check your connection and try again.")); }, 8000);
          })
        ]);
      } finally {
        window.clearTimeout(timeout);
      }
    }
    function compareIds(a, b) { return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0); }
    function renderMessages(items, prepend) {
      if (!Array.isArray(items) || items.some(function (item) {
        return !item || typeof item.id !== "string" || !/^[1-9][0-9]*$/.test(item.id) ||
          typeof item.sender_name !== "string" || typeof item.body !== "string" ||
          typeof item.created_at !== "string";
      })) throw new Error("The chat response was invalid.");
      var previousScroll = messages.scrollTop;
      var previousHeight = messages.scrollHeight;
      var atBottom = messages.scrollHeight - messages.clientHeight - previousScroll < 50;
      var wasEmpty = allMessages.length === 0;
      var previousMessages = allMessages;
      var previousLastId = wasEmpty ? null : allMessages[allMessages.length - 1].id;
      if (!prepend && allMessages.length && items.length === 100 &&
          compareIds(items[0].id, allMessages[allMessages.length - 1].id) > 0) {
        allMessages = []; wasEmpty = true; historyComplete = false;
      }
      var merged = new Map(allMessages.map(function (item) { return [item.id, item]; }));
      items.forEach(function (item) {
        merged.set(item.id, {id: item.id, sender_name: item.sender_name, body: item.body, created_at: item.created_at});
      });
      allMessages = Array.from(merged.values()).sort(function (a, b) { return compareIds(a.id, b.id); });
      if (prepend || wasEmpty) historyComplete = items.length < 100;
      older.hidden = historyComplete || !allMessages.length;
      var unchanged = allMessages.length === previousMessages.length && allMessages.every(function (item, index) {
        var previous = previousMessages[index];
        return item.id === previous.id && item.sender_name === previous.sender_name && item.body === previous.body;
      });
      if (!unchanged) {
        // Keep message nodes and text selection intact across unchanged polls.
        var fragment = document.createDocumentFragment();
        allMessages.forEach(function (item) {
          var entry = element("article", "personal-chat-entry");
          var name = element("strong", "", item.sender_name);
          var body = element("p", "", item.body);
          entry.append(name, body);
          fragment.appendChild(entry);
        });
        messages.replaceChildren(fragment);
      }
      var newestId = allMessages.length ? allMessages[allMessages.length - 1].id : null;
      var scrollToBottom = !prepend && (wasEmpty || atBottom ||
        (newestId && previousLastId && compareIds(newestId, previousLastId) > 0));
      if (prepend) messages.scrollTop = previousScroll + messages.scrollHeight - previousHeight;
      else if (scrollToBottom) messages.scrollTop = messages.scrollHeight;
      else messages.scrollTop = previousScroll;
      return scrollToBottom;
    }
    async function refresh() {
      if (!context || loading) return;
      loading = true;
      nextPoll = Date.now() + 5000;
      var current = version;
      try {
        var result = await list(payload("list"));
        if (result.error) throw new Error(await failure(result.error));
        if (!currentVersion(current)) return;
        if (options.role === "host" && (!result.data || typeof result.data.enabled !== "boolean" ||
            typeof result.data.has_flags !== "boolean")) throw new Error("The chat response was invalid.");
        var incoming = result.data && result.data.messages;
        if (options.role === "player" && !playerAvailable) {
          cancelLeave();
          playerAvailable = true;
          panel.inert = false;
          panel.removeAttribute("aria-hidden");
          panel.classList.remove("personal-chat-away");
          panel.classList.add("personal-chat-entering");
        }
        var scrollToBottom = renderMessages(incoming, false);
        if (options.role === "host") {
          safetyAlert.textContent = result.data.has_flags ? "A message was blocked. Open safety review to check it." : "";
        }
        updateLayout();
        var enabled = options.role === "player" || result.data.enabled;
        status.textContent = enabled ? "" : "Chat is off until you enable it.";
        enable.hidden = enabled;
        form.hidden = !enabled;
        messages.hidden = false;
        unavailable.hidden = true;
        if (disableButton) disableButton.hidden = !enabled;
        if (scrollToBottom) messages.scrollTop = messages.scrollHeight;
      } catch (error) {
        if (!currentVersion(current)) return;
        var awaitingHost = error.message === "Chat is not enabled for this session";
        hidePlayer();
        messages.replaceChildren();
        allMessages = []; historyComplete = false; older.hidden = true;
        safetyAlert.textContent = "";
        updateLayout();
        form.hidden = true;
        messages.hidden = true;
        if (disableButton) disableButton.hidden = true;
        enable.hidden = !awaitingHost || options.role !== "host";
        if (options.role === "player") {
          unavailable.hidden = awaitingHost;
          unavailable.textContent = awaitingHost ? "" : error.message;
        }
        status.textContent = awaitingHost ?
          (options.role === "host" ? "Chat is off until you enable it." : "Waiting for your host to enable chat.") :
          error.message;
      } finally {
        if (currentVersion(current)) loading = false;
      }
    }
    older.addEventListener("click", async function () {
      if (!context || loading || !allMessages.length || historyComplete) return;
      loading = true; older.disabled = true;
      var current = version, body = payload("list");
      body.before_id = allMessages[0].id;
      try {
        var result = await list(body);
        if (result.error) throw new Error(await failure(result.error));
        if (!currentVersion(current)) return;
        if (options.role === "host") {
          if (!result.data || typeof result.data.enabled !== "boolean" ||
              typeof result.data.has_flags !== "boolean") throw new Error("The chat response was invalid.");
          form.hidden = !result.data.enabled;
          enable.hidden = result.data.enabled;
          disableButton.hidden = !result.data.enabled;
          safetyAlert.textContent = result.data.has_flags ? "A message was blocked. Open safety review to check it." : "";
        }
        renderMessages(result.data && result.data.messages, true);
        status.textContent = historyComplete ? "No more earlier messages." : "";
      } catch (error) {
        if (currentVersion(current)) {
          reset(context);
          status.textContent = "Could not load earlier messages. " + (error.message || "Try again.");
          if (options.role === "player") {
            unavailable.textContent = status.textContent;
            unavailable.hidden = false;
          }
          nextPoll = Date.now() + 1000;
        }
      } finally {
        if (currentVersion(current)) { loading = false; older.disabled = false; }
      }
    });
    enableButton.addEventListener("click", async function () {
      if (!context || enabling) return;
      enabling = true;
      enableButton.disabled = true;
      var current = version;
      try {
        var result = await context.client.rpc("personal_chat_enable", {
          p_mode: options.mode, p_session_id: context.id, p_notice_version: "chat-preview-3"
        });
        if (result.error) throw result.error;
        if (result.data !== true) throw new Error("Chat could not be enabled.");
        if (!currentVersion(current)) return;
        status.textContent = "Chat enabled.";
        nextPoll = 0;
        await refresh();
      } catch (error) {
        if (currentVersion(current)) status.textContent = error.message || "Chat could not be enabled. Please try again.";
      } finally {
        if (currentVersion(current)) { enabling = false; enableButton.disabled = false; }
      }
    });
    if (disableButton) disableButton.addEventListener("click", async function () {
      if (!context || enabling || !window.confirm("Turn chat off? Players will lose access, but you can review messages until the session ends or is saved.")) return;
      enabling = true;
      disableButton.disabled = true;
      var current = version;
      try {
        var result = await context.client.rpc("personal_chat_disable", {p_mode: options.mode, p_session_id: context.id});
        if (result.error) throw result.error;
        if (typeof result.data !== "boolean") throw new Error("Chat could not be turned off.");
        if (!currentVersion(current)) return;
        reset(context);
        await refresh();
      } catch (error) {
        if (currentVersion(current)) status.textContent = error.message || "Chat could not be turned off. Please try again.";
      } finally {
        if (currentVersion(current)) { enabling = false; disableButton.disabled = false; }
      }
    });
    async function loadReview(older) {
      if (!context || reviewing || (older && !reviewCursor)) return;
      reviewing = true;
      reviewButton.disabled = true;
      reviewMore.disabled = true;
      reviewStatus.textContent = "Loading blocked messages...";
      var current = version;
      var args = {p_mode: options.mode, p_session_id: context.id};
      if (older) { args.p_before_time = reviewCursor.created_at; args.p_before_id = reviewCursor.id; }
      try {
        var result = await context.client.rpc("personal_chat_host_review", args);
        if (result.error) throw result.error;
        if (!Array.isArray(result.data) || result.data.some(function (item) {
          return !item || typeof item.id !== "string" || typeof item.sender_name !== "string" ||
            typeof item.body !== "string" || typeof item.created_at !== "string" ||
            !Array.isArray(item.categories) || item.categories.some(function (category) { return typeof category !== "string"; });
        })) throw new Error("The review response was invalid.");
        if (!currentVersion(current)) return;
        if (!older) reviewList.replaceChildren();
        result.data.forEach(function (item) {
          var entry = element("article", "personal-chat-entry");
          var meta = element("p", "", new Date(item.created_at).toLocaleString() + " | " + item.categories.join(", "));
          var body = element("p", "", item.body);
          entry.append(element("strong", "", item.sender_name), meta, body);
          reviewList.appendChild(entry);
        });
        reviewCursor = result.data.length ? result.data[result.data.length - 1] : null;
        reviewMore.hidden = result.data.length < 100;
        reviewStatus.textContent = result.data.length ? "Blocked messages for this session." :
          (older ? "No more blocked messages." : "No blocked messages for this session.");
      } catch (error) {
        if (currentVersion(current)) reviewStatus.textContent = "Could not load blocked messages. " + (error.message || "Try again.");
      } finally {
        if (currentVersion(current)) { reviewing = false; reviewButton.disabled = false; reviewMore.disabled = false; }
      }
    }
    if (reviewButton) {
      reviewButton.addEventListener("click", function () { loadReview(false); });
      reviewMore.addEventListener("click", function () { loadReview(true); });
    }
    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (!context || sending) return;
      var text = input.value.trim();
      if (!text || Array.from(text).length > 500) {
        feedback.textContent = "Enter a message of up to 500 characters.";
        return;
      }
      var current = version, body = payload("send");
      body.text = text;
      sending = true; send.disabled = true;
      feedback.textContent = "Checking your message...";
      try {
        var result = await context.client.functions.invoke("personal-chat", {body: body});
        if (result.error) throw new Error(await failure(result.error));
        if (!result.data || typeof result.data.blocked !== "boolean") throw new Error("The chat result could not be confirmed. Check the conversation before retrying.");
        if (!currentVersion(current)) return;
        input.value = "";
        feedback.textContent = result.data.blocked ?
          "Your message wasn't shared. Please speak to your host if you need help." : "Message sent.";
        nextPoll = 0;
        await refresh();
      } catch (error) {
        if (currentVersion(current)) {
          if (options.role === "player" && error.message === "Chat is not enabled for this session") {
            hidePlayer();
            updateLayout();
            return;
          }
          feedback.textContent = error.message === "Chat couldn't connect. Check your connection and try again." ?
            "Message status couldn't be confirmed. Check the conversation before retrying." :
            (error.message || "Message could not be sent. Check the conversation before retrying.");
        }
      } finally {
        if (currentVersion(current)) { sending = false; send.disabled = false; }
      }
    });
    input.addEventListener("keydown", function (event) {
      if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey ||
          event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (event.repeat || sending || send.disabled || input.disabled || form.hidden || panel.hidden || panel.inert || !context) return;
      form.requestSubmit(send);
    });
    window.setInterval(updateContext, 1000);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden && options.role === "player") {
        hidePlayer();
        updateLayout();
      } else if (!document.hidden) {
        nextPoll = 0;
        updateContext();
      }
    });
    updateContext();
  }

  window.StoryBridgePersonalChat = {create: create};
}());
