const modes = {
  story: { label: "Story Master", title: "The lost library of ideas", text: "A glowing map unfolds at the library door. Together, your group must decide where the adventure begins.", choices: ["Explore the garden path", "Ask the friendly librarian", "Follow the glowing map"] },
  game: { label: "Game Master", title: "The teamwork treasure trail", text: "Your team reaches a river crossing. Discuss the possibilities and choose your next move together.", choices: ["Build a bridge together", "Look for stepping stones", "Find another route"] },
  draw: { label: "Draw Master", title: "Our colourful classroom", text: "Imagine a picture created by the whole group. Choose the colour you would like to contribute next.", choices: ["Mint green", "Sunshine yellow", "Sky blue"] }
};

export function createEducationPreview() {
  let nextHost = 2;
  let nextPlayer = 1;
  const state = {
    school: "Sample School", approval: "draft", currentHost: null,
    hosts: [{ id: 1, name: "School Admin", role: "admin", status: "active" }],
    mode: "story", phase: "setup", locked: false, players: []
  };
  function name(value, limit) {
    const result = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
    if (!result || result.length > limit) throw new Error(`Enter a sample name between 1 and ${limit} characters.`);
    return result;
  }
  function approved() {
    if (state.approval !== "approved") throw new Error("The sample school must be approved before Educational access is available.");
  }
  function host(admin = false) {
    approved();
    const account = state.hosts.find(item => item.id === state.currentHost && item.status === "active");
    if (!account) throw new Error("Choose an active sample account in Host access first.");
    if (admin && account.role !== "admin") throw new Error("Only the sample School Admin can manage host accounts.");
  }
  function waiting() {
    approved();
    if (state.phase !== "waiting") throw new Error("Prepare an open classroom lobby before joining.");
    if (state.locked) throw new Error("Joining is locked. Ask the sample host to reopen the lobby.");
  }
  function findHost(id) {
    const account = state.hosts.find(item => item.id === id);
    if (!account) throw new Error("This sample host account is no longer available.");
    return account;
  }
  return {
    state,
    requestSchool(value) {
      if (state.approval !== "draft") throw new Error("Reset the educational demo before submitting another school request.");
      state.school = name(value, 70);
      state.approval = "pending";
    },
    approveSchool() {
      if (state.approval !== "pending") throw new Error("Submit a sample school request before approving it.");
      state.approval = "approved";
    },
    useHost(id) {
      approved();
      if (findHost(id).status !== "active") throw new Error("Accept the demo invitation before using this sample account.");
      state.currentHost = id;
    },
    inviteHost(value) {
      host(true);
      const displayName = name(value, 30);
      if (state.hosts.length >= 5) throw new Error("All five host seats are reserved. Remove an account or invitation before adding another.");
      if (state.hosts.some(item => item.name.toLowerCase() === displayName.toLowerCase())) throw new Error("That sample host name is already reserved.");
      state.hosts.push({ id: nextHost++, name: displayName, role: "host", status: "invited" });
    },
    acceptHost(id) { host(true); findHost(id).status = "active"; },
    removeHost(id) {
      host(true);
      if (findHost(id).role === "admin") throw new Error("The sample School Admin account cannot be removed.");
      state.hosts = state.hosts.filter(item => item.id !== id);
    },
    prepare(mode) {
      host();
      if (!Object.hasOwn(modes, mode)) throw new Error("Choose Story Master, Game Master or Draw Master.");
      if (state.phase === "active") throw new Error("End the demo activity before preparing another mode.");
      state.mode = mode;
      state.phase = "waiting";
      state.locked = false;
      state.players.forEach(item => { item.choice = null; });
    },
    addPlayer(value, code) {
      if (typeof code !== "string" || code.trim().toUpperCase() !== "CLASS30") throw new Error("The demo classroom code is CLASS30.");
      waiting();
      const displayName = name(value, 30);
      if (state.players.length >= 30) throw new Error("This demo classroom is full: 30 of 30 players have joined.");
      if (state.players.some(item => item.name.toLowerCase() === displayName.toLowerCase())) throw new Error("That name is already in the classroom. Choose a different sample nickname.");
      const player = { id: nextPlayer++, name: displayName, choice: null };
      state.players.push(player);
      return player.id;
    },
    addSamples(count) {
      host();
      waiting();
      if (state.players.length === 30) throw new Error("This demo classroom is full: 30 of 30 players have joined.");
      const total = Math.min(count, 30 - state.players.length);
      let number = 1;
      for (let added = 0; added < total; added++) {
        while (state.players.some(item => item.name.toLowerCase() === `sample player ${number}`)) number++;
        this.addPlayer(`Sample Player ${number++}`, "CLASS30");
      }
      return total;
    },
    removePlayer(id) {
      host();
      if (!state.players.some(item => item.id === id)) throw new Error("This sample player is no longer in the classroom.");
      state.players = state.players.filter(item => item.id !== id);
    },
    lock() {
      host();
      if (state.phase !== "waiting") throw new Error("Joining can only be changed while the lobby is waiting.");
      state.locked = !state.locked;
    },
    start() {
      host();
      if (state.phase !== "waiting" || !state.players.length) throw new Error("Prepare a lobby and add at least one player before starting.");
      state.phase = "active";
      state.locked = true;
    },
    end() {
      host();
      if (state.phase !== "active") throw new Error("There is no active demo activity to end.");
      state.phase = "ended";
    },
    reopen() {
      host();
      if (state.phase !== "ended") throw new Error("End the demo activity before returning to the lobby.");
      state.phase = "waiting";
      state.locked = false;
      state.players.forEach(item => { item.choice = null; });
    },
    choose(id, choice) {
      if (state.phase !== "active") throw new Error("Wait for the sample host to start the activity.");
      const player = state.players.find(item => item.id === id);
      if (!player) throw new Error("This sample player is no longer in the classroom.");
      if (!Number.isInteger(choice) || choice < 0 || choice >= modes[state.mode].choices.length) throw new Error("Choose one of the displayed options.");
      if (player.choice !== null) throw new Error("This sample player has already made a choice.");
      player.choice = choice;
    }
  };
}

if (typeof document !== "undefined" && document.getElementById("education-preview")) {
  let preview = createEducationPreview();
  let viewer = null;
  const $ = id => document.getElementById(id);
  const screens = [...document.querySelectorAll("[data-preview-screen]")];
  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }
  function message(text, error = false) {
    $("education-message").textContent = text;
    $("education-message").dataset.error = String(error);
  }
  function action(work, success, destination) {
    try {
      const result = work();
      render();
      message(typeof success === "function" ? success(result) : success);
      if (destination) location.hash = destination;
    } catch (error) {
      console.error("Educational preview action failed", error);
      message(error instanceof Error ? error.message : "The preview action failed. Reset the educational demo and try again.", true);
    }
  }
  function rosterButton(label, work) {
    const button = node("button", label, "button button-outline");
    button.type = "button";
    button.addEventListener("click", () => action(work, "Sample roster updated."));
    return button;
  }
  function activity(container, interactive) {
    const { state } = preview;
    const mode = modes[state.mode];
    const card = node("div", undefined, "preview-activity");
    const image = node("img");
    image.src = "storybridge-adventure.svg?v=2";
    image.alt = "Sample StoryBridge artwork: a friendly dragon, book and bridge.";
    const copy = node("div", undefined, "preview-activity-copy");
    const player = state.players.find(item => item.id === viewer);
    copy.append(node("small", `${mode.label} - illustrative sample`), node("h3", mode.title), node("p", mode.text));
    mode.choices.forEach((choice, index) => {
      const button = node("button", choice, "preview-choice");
      button.type = "button";
      button.disabled = !interactive || player?.choice !== null;
      button.setAttribute("aria-pressed", String(interactive && player?.choice === index));
      if (interactive) button.addEventListener("click", () => action(() => preview.choose(viewer, index), "Your sample choice is recorded. The host can see it in the classroom roster."));
      copy.append(button);
    });
    copy.append(node("small", "Sample artwork and activity only; no story, game or drawing is generated."));
    card.append(image, copy);
    container.replaceChildren(card);
  }
  function showScreen(focus = false) {
    const requested = location.hash.slice(1) || "welcome";
    const screen = screens.find(item => item.dataset.previewScreen === requested) || screens[0];
    screens.forEach(item => { item.hidden = item !== screen; });
    document.body.dataset.previewView = screen.dataset.previewScreen;
    document.querySelectorAll("#education-nav a").forEach(link => {
      if (link.hash === `#${screen.dataset.previewScreen}`) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    if (focus) screen.querySelector("h1").focus();
  }
  function render() {
    const { state } = preview;
    const account = state.hosts.find(item => item.id === state.currentHost);
    const canHost = state.approval === "approved" && account?.status === "active";
    const canAdmin = canHost && account.role === "admin";
    const waiting = state.phase === "waiting";
    const open = waiting && !state.locked;
    const player = state.players.find(item => item.id === viewer);
    document.querySelectorAll("[data-school-name]").forEach(item => { item.textContent = state.school; });
    document.querySelectorAll("[data-school-status]").forEach(item => {
      item.textContent = { draft: "Not submitted", pending: "Awaiting admin approval", approved: "Sample school approved" }[state.approval];
      item.dataset.approved = String(state.approval === "approved");
    });
    $("request-school").disabled = state.approval !== "draft";
    $("approve-school").disabled = state.approval !== "pending";
    const previousHost = $("sample-host").value;
    $("sample-host").replaceChildren(...state.hosts.filter(item => item.status === "active").map(item => {
      const option = node("option", item.name);
      option.value = String(item.id);
      return option;
    }));
    if ([...$("sample-host").options].some(item => item.value === previousHost)) $("sample-host").value = previousHost;
    $("use-sample-host").disabled = state.approval !== "approved";
    $("access-note").textContent = state.approval === "approved" ? "Sample school approved. Choose an active sample account to review its workspace." : "Access is unavailable until the sample school request is submitted and approved.";
    $("school-access-note").textContent = canHost ? `Sample account: ${account.name}. Classroom activities remain private to their host in the proposed live model.` : "Complete school approval and choose a sample account in Host access to enable this workspace.";
    $("host-count").textContent = `${state.hosts.length} / 5 reserved`;
    $("host-roster").replaceChildren(...state.hosts.map(item => {
      const row = node("li");
      const copy = node("div");
      copy.append(node("strong", item.name), node("small", item.role === "admin" ? "School administrator - included in the five accounts" : item.status === "invited" ? "Demo invitation pending - seat reserved" : "Sample host - invitation accepted"));
      row.append(copy);
      if (canAdmin && item.role !== "admin") {
        if (item.status === "invited") row.append(rosterButton("Accept demo invitation", () => preview.acceptHost(item.id)));
        row.append(rosterButton("Remove", () => preview.removeHost(item.id)));
      }
      return row;
    }));
    $("host-invitation").hidden = !canAdmin;
    $("invite-host").disabled = !canAdmin || state.hosts.length >= 5;
    $("host-permissions-note").textContent = canAdmin ? "You can reserve up to five accounts, including your School Admin account." : "Host invitations and membership changes are available to the sample School Admin only.";
    document.querySelectorAll("[data-prepare-mode]").forEach(button => { button.disabled = !canHost || state.phase === "active"; });
    $("lobby-phase").textContent = { setup: "Not prepared", waiting: state.locked ? "Joining locked" : "Waiting for players", active: "Sample activity running", ended: "Sample activity ended" }[state.phase];
    $("lobby-title").textContent = state.phase === "setup" ? "Choose a mode in the school workspace to prepare this sample classroom." : `${modes[state.mode].label}: ${modes[state.mode].title}`;
    $("player-count").textContent = `${state.players.length} / 30 players`;
    $("player-roster").replaceChildren(...state.players.map(item => {
      const row = node("li");
      const copy = node("div");
      copy.append(node("strong", item.name), node("small", item.choice === null ? "Joined the sample classroom" : `Choice: ${modes[state.mode].choices[item.choice]}`));
      row.append(copy);
      if (canHost) row.append(rosterButton("Remove", () => {
        preview.removePlayer(item.id);
        if (viewer === item.id) viewer = null;
      }));
      return row;
    }));
    if (!state.players.length) $("player-roster").append(node("li", "No sample players yet. Open Player preview or add a sample group."));
    $("add-samples").disabled = $("fill-classroom").disabled = !canHost || !open || state.players.length === 30;
    $("lock-classroom").disabled = !canHost || !waiting;
    $("lock-classroom").textContent = state.locked ? "Unlock joining" : "Lock joining";
    $("start-classroom").disabled = !canHost || !waiting || !state.players.length;
    $("end-classroom").disabled = !canHost || state.phase !== "active";
    $("reopen-classroom").disabled = !canHost || state.phase !== "ended";
    $("lobby-note").textContent = "Only simulated players in this tab are shown. Starting locks new joining; end the activity before switching modes.";
    activity($("host-player-preview"), false);
    $("choice-summary").textContent = `${state.players.filter(item => item.choice !== null).length} of ${state.players.length} sample players have made a choice.`;
    $("player-join").hidden = Boolean(player);
    $("joined-player").hidden = !player;
    $("player-activity").replaceChildren();
    if (player) {
      $("joined-name").textContent = `Welcome, ${player.name}!`;
      $("player-waiting").textContent = state.phase === "active" ? player.choice === null ? "Your host has started. Make your sample choice below." : "Choice recorded! Wait for your host's next step." : state.phase === "ended" ? "Your sample activity has ended. Thank you for joining!" : "You are in! Wait here while your host gets the group ready.";
      if (state.phase === "active") activity($("player-activity"), true);
    }
    showScreen();
  }
  $("school-request").addEventListener("submit", event => { event.preventDefault(); action(() => preview.requestSchool($("school-name").value), "Sample request submitted. No real application was sent.", "approval"); });
  $("approve-school").addEventListener("click", () => action(() => preview.approveSchool(), "Sample school approved. Continue to Host access."));
  $("sample-access").addEventListener("submit", event => { event.preventDefault(); action(() => preview.useHost(Number($("sample-host").value)), "Sample account selected. This is not a real sign-in.", "school"); });
  $("host-invitation").addEventListener("submit", event => {
    event.preventDefault();
    action(() => { preview.inviteHost($("host-name").value); $("host-name").value = ""; }, "Demo invitation added; no email was sent.");
  });
  document.querySelectorAll("[data-prepare-mode]").forEach(button => button.addEventListener("click", () => action(() => preview.prepare(button.dataset.prepareMode), "Sample classroom prepared. Add players before starting.", "lobby")));
  $("add-samples").addEventListener("click", () => action(() => preview.addSamples(5), count => `${count} sample players added.`));
  $("fill-classroom").addEventListener("click", () => action(() => preview.addSamples(30), count => `${count} sample players added. The demo classroom now has 30 players.`));
  $("lock-classroom").addEventListener("click", () => action(() => preview.lock(), () => preview.state.locked ? "New joining is locked." : "New joining is open."));
  $("start-classroom").addEventListener("click", () => action(() => preview.start(), "Sample activity started. Open Player preview to make a choice; no AI request was made."));
  $("end-classroom").addEventListener("click", () => action(() => preview.end(), "Sample activity ended."));
  $("reopen-classroom").addEventListener("click", () => action(() => preview.reopen(), "Sample lobby reopened."));
  $("player-join").addEventListener("submit", event => {
    event.preventDefault();
    action(() => { viewer = preview.addPlayer($("player-name").value, $("classroom-code").value); }, "You joined the sample classroom in this tab.");
  });
  $("leave-classroom").addEventListener("click", () => action(() => {
    preview.state.players = preview.state.players.filter(item => item.id !== viewer);
    viewer = null;
  }, "You left the sample classroom."));
  $("reset-education").addEventListener("click", () => {
    preview = createEducationPreview();
    viewer = null;
    document.querySelectorAll("form").forEach(form => form.reset());
    render();
    message("Educational demo reset. No real account or session was changed.");
    location.hash = "welcome";
  });
  window.addEventListener("hashchange", () => showScreen(true));
  render();
}
