(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var DICE_FACES = ["⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];
  var client = null;
  var token = "";
  var connection = "";
  var connectionBlocked = false;
  var story = null;
  var timer = null;
  var poller = null;
  var lastSync = 0;
  var busy = false;
  var challengeBusy = false;
  var challengeFeedback = "";
  var challengeFeedbackId = "";
  var renderedChallengeOptions = null;
  var challengeWriteVersion = 0;
  var challengeAttempts = new Map();
  var challengeGenerationErrorId = "";
  var teamworkClueId = "";
  var teamworkClueNumber = null;
  var teamworkClueError = "";
  var teamworkClueLoading = false;
  var characterSession = "";
  var characterLoaded = false;
  var characterLoading = false;
  var characterSaving = false;
  var characterError = "";
  var characterNotice = "";
  var timerAtZeroSync = false;
  var finishStatus = null;
  var finishError = "";
  var finishBusy = false;
  var finishVersion = 0;
  var finishReturnPending = false;
  var feedbackRating = 0;
  var feedbackBusy = false;
  var feedbackSession = "";
  var lastConnectionToast = 0;
  var speechPlayback = null;
  var speechAudioCache = new Map();
  var mysteryPlayerSession = "";
  var mysteryProfile = null;
  var mysteryProfileLoading = false;
  var mysteryProfileError = "";

  function clearMysteryProfile() {
    mysteryPlayerSession = "";
    mysteryProfile = null;
    mysteryProfileLoading = false;
    mysteryProfileError = "";
    $("mystery-player-private").open = false;
    $("mystery-player-secret").textContent = "";
    $("mystery-player-clue").textContent = "";
    $("mystery-player-villain").textContent = "";
    $("mystery-player-roles").replaceChildren();
  }

  async function loadMysteryProfile() {
    if (!story || !story.mystery_mode || mysteryProfileLoading) return;
    var sessionId = story.id;
    var requestConnection = connection;
    mysteryProfileLoading = true;
    mysteryProfileError = "";
    renderMysteryProfile();
    try {
      var result = await client.rpc("child_get_story_mystery_profile", {
        p_token: token, p_connection: requestConnection
      });
      if (!story || story.id !== sessionId || connection !== requestConnection) return;
      if (result.error) {
        if (connectionError(result.error)) return;
        throw result.error;
      }
      var data = result.data;
      if (!data || typeof data.role !== "string" || typeof data.secret !== "string" ||
          typeof data.clue !== "string" || typeof data.is_villain !== "boolean" ||
          !Array.isArray(data.roles) || data.roles.some(function (role) {
            return !role || typeof role.name !== "string" || typeof role.role !== "string";
          })) throw new Error("Invalid mystery character response.");
      mysteryProfile = data;
    } catch (error) {
      if (story && story.id === sessionId) {
        mysteryProfileError = "Couldn't load your mystery character. Check your connection and retry.";
      }
    } finally {
      if (story && story.id === sessionId) {
        mysteryProfileLoading = false;
        renderMysteryProfile();
      }
    }
  }

  function renderMysteryProfile() {
    var available = Boolean(story && story.mystery_mode && story.started && !story.ended);
    $("mystery-player").classList.toggle("hidden", !available);
    if (!available) {
      if ((!story || story.ended) && mysteryPlayerSession) clearMysteryProfile();
      return;
    }
    if (mysteryPlayerSession !== story.id) {
      mysteryPlayerSession = story.id;
      mysteryProfile = null;
      mysteryProfileLoading = false;
      mysteryProfileError = "";
      $("mystery-player-private").open = false;
    }
    $("mystery-player-status").textContent = mysteryProfileError || (mysteryProfileLoading ?
      "Finding your character..." : mysteryProfile ? "Your public character: " + mysteryProfile.role : "");
    $("mystery-player-retry").classList.toggle("hidden", !mysteryProfileError);
    $("mystery-player-private").classList.toggle("hidden", !mysteryProfile);
    var roles = $("mystery-player-roles");
    roles.replaceChildren();
    if (mysteryProfile) {
      mysteryProfile.roles.forEach(function (role) {
        var line = document.createElement("p");
        line.textContent = role.name + " — " + role.role;
        roles.appendChild(line);
      });
      $("mystery-player-secret").textContent = mysteryProfile.secret;
      $("mystery-player-clue").textContent = mysteryProfile.clue;
      $("mystery-player-villain").textContent = mysteryProfile.is_villain ?
        "Your character is secretly responsible. Decide what to share." : "";
    } else if (!mysteryProfileLoading && !mysteryProfileError) {
      loadMysteryProfile();
    }
  }

  function showMessage(title, message) {
    hideDiceOverlay();
    $("timer-pill").classList.add("hidden");
    $("child-message").classList.remove("hidden");
    $("child-message").querySelector("h1").textContent = title;
    $("child-message").querySelector(".lead").textContent = message;
    $("child-story").classList.add("hidden");
    $("join-form").classList.add("hidden");
  }

  async function loadCharacter() {
    if (!story || characterLoading) return;
    var sessionId = story.id;
    var requestConnection = connection;
    characterLoading = true;
    characterError = "";
    renderCharacterSetup();
    try {
      var result = await client.rpc("child_get_character", { p_token: token, p_connection: requestConnection });
      if (!story || story.id !== sessionId || requestConnection !== connection) return;
      if (result.error) {
        if (connectionError(result.error)) return;
        throw result.error;
      }
      var data = result.data;
      if (!data || typeof data.name !== "string" || (data.gender !== "girl" && data.gender !== "boy") ||
          typeof data.saved !== "boolean" ||
          (data.strength !== null && typeof data.strength !== "string") ||
          (data.item !== null && typeof data.item !== "string")) throw new Error("Invalid character response.");
      $("player-character-name").value = data.name;
      $("player-character-gender").value = data.gender;
      $("player-character-strength").value = data.strength || "";
      $("player-character-item").value = data.item || "";
      characterLoaded = true;
      characterNotice = data.saved ? "Your character is saved. You can change it until the story starts being created." : "";
    } catch (error) {
      if (story && story.id === sessionId) characterError = "Couldn't load your character. Check your connection and retry.";
    } finally {
      characterLoading = false;
      renderCharacterSetup();
    }
  }

  function renderCharacterSetup() {
    var pending = Boolean(story && story.character_setup && !story.started && !story.ended && !story.generated_story);
    $("player-character").classList.toggle("hidden", !pending);
    if (!pending) return;
    if (characterSession !== story.id) {
      characterSession = story.id;
      characterLoaded = false;
      characterLoading = false;
      characterError = "";
      characterNotice = "";
    }
    var locked = Boolean(story.characters_locked);
    $("player-character-form").classList.toggle("hidden", locked);
    $("player-character-title").textContent = locked ? "Your story is being created" : "Create your character";
    $("player-character-intro").textContent = locked ? "Your characters are ready. Please wait for the opening chapter." :
      "Complete each field to create your hero. Your story will be created once everyone has saved their character.";
    $("player-character-save").disabled = !characterLoaded || characterSaving || locked;
    $("player-character-status").textContent = characterError || characterNotice ||
      (characterLoading ? "Loading your character..." : "");
    $("retry-character").classList.toggle("hidden", !characterError || locked || characterLoaded);
    if (!locked && !characterLoaded && !characterLoading && !characterError) loadCharacter();
  }

  async function saveCharacter(event) {
    event.preventDefault();
    if (!story || !characterLoaded || characterSaving || story.characters_locked) return;
    var sessionId = story.id;
    characterSaving = true;
    characterError = "";
    characterNotice = "Saving your character...";
    renderCharacterSetup();
    try {
      var result = await client.rpc("child_save_character", {
        p_token: token, p_connection: connection, p_name: $("player-character-name").value,
        p_gender: $("player-character-gender").value, p_strength: $("player-character-strength").value,
        p_item: $("player-character-item").value
      });
      if (!story || story.id !== sessionId) return;
      if (result.error) {
        if (connectionError(result.error)) return;
        throw result.error;
      }
      if (!result.data || result.data.saved !== true) throw new Error("Invalid save confirmation.");
      characterNotice = "Character saved! You can change it until the story starts being created.";
    } catch (error) {
      characterError = "Couldn't save your character: " + (error.message || "Connection failed.");
    } finally {
      characterSaving = false;
      renderCharacterSetup();
    }
  }
  function connectionError(error) {
    var message = error && error.message || "";
    if (/^Adventure has ended(?: or expired)?$|^Story link not found$/i.test(message)) {
      returnToJoin();
      return true;
    }
    if (!/Player (link already in use|connection released|connection expired)/i.test(message)) return false;
    connectionBlocked = true;
    stopLocalTimer();
    stopSpeechPlayback();
    if (mysteryPlayerSession) clearMysteryProfile();
    story = null;
    var inUse = /link already in use/i.test(message);
    showMessage(inUse ? "This player is already connected." : "Your connection has ended.",
      inUse ?
        "Ask your Story Master to release the connection, or wait two minutes after the other device disconnects." :
        "Your progress is saved. Tap Rejoin to carry on. If another device is using your player, ask your Story Master for help.");
    $("retry-connection").classList.remove("hidden");
    return true;
  }

  function newConnection() {
    connection = window.StoryBridge.makeToken();
    window.localStorage.setItem("storybridge.connection." + token, connection);
  }

  function returnToJoin() {
    hideDiceOverlay();
    if (mysteryPlayerSession) clearMysteryProfile();
    connectionBlocked = true;
    $("timer-pill").classList.add("hidden");
    stopLocalTimer();
    if (poller !== null) window.clearInterval(poller);
    stopSpeechPlayback();
    try {
      window.StoryBridge.clearCodePlayer(token);
      window.localStorage.removeItem("storybridge.connection." + token);
      window.location.replace(new URL("story.html", window.location.href).href);
    } catch (error) {
      finishError = "Couldn't return to the code page. Check browser storage and try again.";
      finishReturnPending = true;
      showMessage("This adventure has ended.", finishError);
      $("join-form").classList.remove("hidden");
    }
  }

  function canFinishAdventure() {
    return Boolean(story && story.started && story.discussion_complete && !story.ended_by_parent &&
      Number(story.chapter) >= window.StoryBridge.chapterCount(story) - 1);
  }

  async function updateFinishStatus(confirm) {
    if (!canFinishAdventure() || finishBusy) return;
    var sessionId = story.id;
    var requestConnection = connection;
    var version = ++finishVersion;
    var previousStatus = JSON.stringify(finishStatus);
    var previousError = finishError;
    if (confirm) {
      finishBusy = true;
      finishError = "";
      render();
    }
    try {
      var result = await client.rpc("child_finish_adventure", {
        p_token: token, p_connection: requestConnection, p_confirm: confirm
      });
      if (version !== finishVersion || connectionBlocked || requestConnection !== connection ||
          !story || story.id !== sessionId || !canFinishAdventure()) return;
      if (result.error) {
        if (connectionError(result.error)) return;
        throw result.error;
      }
      var data = result.data;
      if (!data || typeof data.player_finished !== "boolean" ||
          typeof data.completed_by_players !== "boolean" ||
          !Number.isInteger(data.finished_count) || !Number.isInteger(data.participant_count) ||
          data.finished_count < 0 || data.finished_count > data.participant_count ||
          data.participant_count !== Number(story.participant_count) ||
          (confirm && !data.player_finished)) {
        throw new Error("Invalid finish confirmation.");
      }
      finishStatus = data;
      finishError = "";
      if (data.completed_by_players) {
        returnToJoin();
        return;
      }
    } catch (error) {
      if (version === finishVersion && story && story.id === sessionId && canFinishAdventure()) {
        finishError = "Couldn't " + (confirm ? "save that you're finished" : "check who has finished") +
          ". Check your connection and try again.";
      }
    } finally {
      if (confirm) finishBusy = false;
      if (version === finishVersion && story && story.id === sessionId &&
          (confirm || previousStatus !== JSON.stringify(finishStatus) || previousError !== finishError)) render();
    }
  }

  function applyParticipantTurn(data) {
    if (!story || !Number.isSafeInteger(story.participant_slot)) return data;
    var previousTurnSlot = story.active_turn_slot;
    var previousTurnLabel = story.active_turn_label;
    data.participant_slot = story.participant_slot;
    data.participant_label = story.participant_label;
    data.active_turn_slot = window.StoryBridge.activeTurnSlot(data);
    data.active_turn_label = typeof data.active_turn_label === "string" ?
      data.active_turn_label :
      previousTurnSlot === data.active_turn_slot && typeof previousTurnLabel === "string" ?
      previousTurnLabel : "Player " + (data.active_turn_slot + 1);
    data.is_my_turn = data.participant_slot === data.active_turn_slot;
    return data;
  }

  function updateChoiceGuidance() {
    if (!story) return;
    $("child-choice-guidance").textContent = busy ?
      "Your next story moment and its illustration are being created. It may take a little while." :
      timerAtZeroSync ? "Checking the adventure timer..." :
      story.image_safety_paused ?
        "Oops! The AI safety check couldn't paint a picture for that idea, so the timer is paused. Ask your Story Master to reword the story a little, then resume and try again." :
      window.StoryBridge.choiceGateMessage(story);
    var canChoose = window.StoryBridge.canChoose(story);
    var showChoices = window.StoryBridge.choicesVisible(story);
    $("child-choice-area").classList.toggle("hidden", !showChoices);
    $("choice-audio-row").classList.toggle("hidden", !showChoices || !$("child-choice-area").childElementCount);
    var locked = busy || timerAtZeroSync || !canChoose;
    $("child-choice-area").querySelectorAll("button").forEach(function (button, index) {
      button.disabled = locked;
      button.classList.toggle("locked", locked);
      var icon = button.querySelector(".choice-icon");
      if (button.classList.contains("dice-roll-button")) {
        if (icon) icon.textContent = locked && !busy ? "🔒" : "🎲";
        return;
      }
      if (icon) icon.textContent = locked ? "🔒" : index === 0 ? "✦" : "➜";
    });
  }

  function renderDiceResult() {
    var box = $("dice-result");
    var note = story && !story.ended ? window.StoryBridge.diceRollNote(story) : null;
    box.classList.toggle("hidden", !note);
    box.textContent = "";
    if (!note) return;
    var badge = document.createElement("span");
    badge.className = "dice-result-number";
    badge.setAttribute("aria-hidden", "true");
    badge.textContent = String(note.face);
    var text = document.createElement("span");
    text.textContent = "The dice landed on " + note.face + ": " + note.text;
    if (window.StoryBridge.isBilingualLanguage(story.story_language)) window.StoryBridge.renderBilingual(text,
      (story.story_language === "mi" ? "I tau te mataono ki te " : story.story_language === "fr" ? "Le dé est tombé sur le " :
        story.story_language === "es" ? "El dado cayó en el " : story.story_language === "it" ? "Il dado è uscito sul " :
          "Xúc xắc dừng ở số ") + note.face + ": " + note.text,
      "The dice landed on " + note.face + ": " + (note.english || "English translation unavailable."), story.story_language);
    box.append(badge, text);
  }

  function renderChallenge() {
    var section = $("child-challenge");
    var challenge = story.challenge;
    var visible = Boolean(story.started && !story.ended && story.discussion_complete &&
      challenge != null && !story.challenge_solved);
    section.classList.toggle("hidden", !visible);
    if (!visible) return;
    var options = $("child-challenge-options");
    var isTeamwork = Boolean(visible && challenge && challenge.source === "teamwork" &&
      challenge.status === "ready" && typeof challenge.id === "string");
    $("teamwork-clue").classList.toggle("hidden", !isTeamwork);
    if (isTeamwork) {
      if (teamworkClueId !== challenge.id) {
        teamworkClueId = challenge.id;
        teamworkClueNumber = null;
        teamworkClueError = "";
        teamworkClueLoading = false;
      }
      $("teamwork-clue").textContent = teamworkClueError ||
        (teamworkClueNumber === null ? "Finding your private clue..." :
          "Clue " + (Number(story.participant_slot) + 1) + ": your private number is " +
          teamworkClueNumber + ". Share it with the other players.");
      if (window.StoryBridge.isBilingualLanguage(story.story_language) && teamworkClueNumber !== null && !teamworkClueError) {
        window.StoryBridge.renderBilingual($("teamwork-clue"),
          story.story_language === "mi" ?
            "Tau huna: " + teamworkClueNumber + ". Kōrerohia ki ērā atu kaitākaro." :
            story.story_language === "fr" ? "Indice : votre nombre secret est " + teamworkClueNumber + ". Partagez-le avec les autres joueurs." :
              story.story_language === "es" ? "Pista: tu número secreto es " + teamworkClueNumber + ". Compártelo con los demás jugadores." :
                story.story_language === "it" ? "Indizio: il tuo numero segreto è " + teamworkClueNumber + ". Condividilo con gli altri giocatori." :
                  "Gợi ý " + (Number(story.participant_slot) + 1) + ": số bí mật của bạn là " + teamworkClueNumber + ". Hãy chia sẻ với mọi người.",
          "Clue " + (Number(story.participant_slot) + 1) + ": your private number is " + teamworkClueNumber + ". Share it with the other players.", story.story_language);
      }
      if (teamworkClueNumber === null && !teamworkClueLoading && !teamworkClueError) loadTeamworkClue();
    }
    $("retry-teamwork-clue").classList.toggle("hidden", !isTeamwork || !teamworkClueError);
    if (challenge && challenge.status === "skipped") {
      renderedChallengeOptions = null;
      options.replaceChildren();
      $("child-challenge-question").textContent = "Your Story Master skipped this challenge.";
      $("child-challenge-status").textContent = "Continue the story when the choice is ready.";
      return;
    }
    if (challenge && (challenge.status === "pending" || challenge.status === "generating" || challenge.status === "failed")) {
      renderedChallengeOptions = null;
      options.replaceChildren();
      $("child-challenge-question").textContent = challenge.status === "failed" ?
        "This challenge couldn't be created." : "Your story challenge is being created...";
      $("child-challenge-status").textContent = challenge.status === "failed" || challengeGenerationErrorId === challenge.id ?
        "Ask your Story Master to generate a replacement or skip it. The timer is paused." :
        "The timer is paused while you wait.";
      return;
    }
    if (!challenge || typeof challenge.id !== "string" || typeof challenge.question !== "string" ||
        !Array.isArray(challenge.options) || challenge.options.length !== 3 ||
        challenge.options.some(function (option) { return typeof option !== "string"; })) {
      renderedChallengeOptions = null;
      options.replaceChildren();
      $("child-challenge-question").textContent = "This challenge couldn't be displayed.";
      $("child-challenge-status").textContent = "Ask your Story Master for help.";
      return;
    }
    if (challengeFeedbackId !== challenge.id) {
      challengeFeedback = "";
      challengeFeedbackId = challenge.id;
    }
    $("child-challenge-question").textContent = challenge.question;
    if (window.StoryBridge.isBilingualLanguage(story.story_language)) {
      window.StoryBridge.renderBilingual($("child-challenge-question"), challenge.question,
        challenge.english && challenge.english.question, story.story_language);
    }
    $("child-challenge-status").textContent = story.challenge_solved ?
      (story.choice_override ? "Challenge solved! Your Story Master unlocked the timer." :
        "Challenge solved! The story choice still follows the adventure timer.") :
      story.is_my_turn === false ?
        "It's " + (story.active_turn_label || "another player") + "'s turn to answer." :
        challengeBusy ? "Checking your answer..." :
          challengeFeedback || "Choose an answer. You can try again if needed.";
    var optionsKey = JSON.stringify([story.id, story.chapter, challenge.id, challenge.options, story.story_language,
      challenge.english && challenge.english.options]);
    if (renderedChallengeOptions !== optionsKey) {
      // Keep focus on an unchanged answer during timer and status updates.
      renderedChallengeOptions = null;
      options.replaceChildren();
      challenge.options.forEach(function (option, index) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "child-choice";
        button.textContent = option;
        if (window.StoryBridge.isBilingualLanguage(story.story_language)) window.StoryBridge.renderBilingual(button, option,
          challenge.english && challenge.english.options && challenge.english.options[index], story.story_language);
        button.addEventListener("click", function () { answerChallenge(index); });
        options.appendChild(button);
      });
      renderedChallengeOptions = optionsKey;
    }
    Array.from(options.children).forEach(function (button) {
      button.disabled = Boolean(busy || challengeBusy || timerAtZeroSync ||
        story.challenge_solved || story.is_my_turn === false);
    });
  }

  async function loadTeamworkClue() {
    if (!story || !story.challenge || story.challenge.source !== "teamwork" || teamworkClueLoading) return;
    var challengeId = story.challenge.id;
    var chapter = Number(story.chapter);
    var requestConnection = connection;
    teamworkClueLoading = true;
    teamworkClueError = "";
    try {
      var result = await client.rpc("child_get_teamwork_clue", {
        p_token: token, p_connection: requestConnection, p_chapter: chapter, p_challenge_id: challengeId
      });
      if (requestConnection !== connection || !story || !story.challenge ||
          story.challenge.id !== challengeId || Number(story.chapter) !== chapter) return;
      if (result.error) {
        if (connectionError(result.error)) return;
        throw result.error;
      }
      if (!result.data || result.data.challenge_id !== challengeId || Number(result.data.chapter) !== chapter ||
          !Number.isInteger(result.data.number) || result.data.number < 1 || result.data.number > 3) {
        throw new Error("Invalid clue response.");
      }
      teamworkClueNumber = result.data.number;
    } catch (error) {
      if (story && story.challenge && story.challenge.id === challengeId) {
        teamworkClueError = "Couldn't load your clue. Retry or ask your Story Master to skip the challenge.";
      }
    } finally {
      if (teamworkClueId === challengeId) {
        teamworkClueLoading = false;
        if (story && story.challenge && story.challenge.id === challengeId) renderChallenge();
      }
    }
  }

  async function answerChallenge(index) {
    if (!story || !story.started || !story.discussion_complete || story.ended || story.is_my_turn === false ||
        !window.StoryBridge.hasPendingChallenge(story) || busy || challengeBusy || timerAtZeroSync) return;
    var chapter = Number(story.chapter);
    var challengeId = story.challenge.id;
    if (typeof challengeId !== "string") return;
    var requestConnection = connection;
    challengeBusy = true;
    render();
    var result;
    try {
      result = await client.rpc("child_answer_challenge", {
        p_token: token,
        p_connection: requestConnection,
        p_chapter: chapter,
        p_challenge_id: challengeId,
        p_answer_index: index
      });
    } catch (error) {
      challengeBusy = false;
      render();
      window.StoryBridge.toast("Couldn't check your answer: " + error.message);
      return;
    }
    challengeBusy = false;
    if (connectionBlocked || requestConnection !== connection) return;
    if (result.error) {
      if (connectionError(result.error)) return;
      render();
      window.StoryBridge.toast("Couldn't check your answer: " + result.error.message);
      return;
    }
    if (!result.data || typeof result.data.correct !== "boolean" ||
        Number(result.data.chapter) !== chapter || result.data.challenge_id !== challengeId) {
      render();
      window.StoryBridge.toast("The server returned an invalid answer confirmation.");
      return;
    }
    if (!story || Number(story.chapter) !== chapter || !story.challenge || story.challenge.id !== challengeId) return;
    challengeFeedbackId = challengeId;
    if (result.data.correct) {
      story.challenge_solved = true;
      challengeWriteVersion += 1;
      challengeFeedback = "";
      if (!story.paused && !story.ended) startLocalTimer();
    } else {
      challengeFeedback = "Not quite. Try another answer.";
    }
    render();
  }

  function render() {
    if (!story || connectionBlocked) return;
    syncGenerationOverlay();
    var adultAudience = story.audience === "adult";
    var count = window.StoryBridge.chapterCount(story);
    var chapter = Math.max(0, Math.min(count - 1, Number(story.chapter) || 0));
    var scene = window.StoryBridge.sceneForChapter(story, chapter);
    $("child-message").classList.add("hidden");
    $("child-story").classList.remove("hidden");
    $("timer-pill").classList.toggle("hidden", Boolean(story.ended));
    document.body.classList.toggle("adult-audience", adultAudience);
    var characterPending = Boolean(story.character_setup && !story.started && !story.ended && !story.generated_story);
    var mysteryOpening = Boolean(story.mystery_mode && !story.started && !story.ended && !story.generated_story);
    document.body.classList.toggle("character-setup", characterPending);
    $("adventure-start").classList.toggle("hidden", Boolean(story.started || story.ended || characterPending || mysteryOpening));
    renderCharacterSetup();
    renderMysteryProfile();
    $("mystery-player-waiting").classList.toggle("hidden", !(mysteryOpening || story.mystery_review_pending));
    $("mystery-player-waiting").textContent = mysteryOpening ?
      "Your Story Master is preparing the mystery." : "Your Story Master is reviewing the next chapter.";
    $("active-story-content").classList.toggle("hidden", Boolean(!story.started && !story.ended));
    var waitingForGroup = Number(story.participant_count) > 1 && !story.started && !story.ended;
    if (waitingForGroup) {
      $("start-title").textContent = story.participant_ready ?
        (adultAudience ? "You're ready." : "You're ready!") :
        (adultAudience ? "Ready when you are" : "Let's get everyone ready!");
      $("start-instructions").textContent = story.participant_ready ?
        "Your Story Master will start the shared adventure. Hang tight!" :
        "Mark yourself ready. Your Story Master will start the shared adventure.";
      $("child-start").textContent = adultAudience ?
        (story.participant_ready ? "Ready ✓" : "I'm Ready") :
        (story.participant_ready ? "✓  You're Ready!" : "✨  I'm Ready!  ✨");
      $("start-note").textContent = story.participant_ready ?
        "Waiting for the Story Master to start" : "Let the Story Master know you're ready";
    } else {
      $("start-title").textContent = adultAudience ? "Ready to begin?" : "Ready to step inside?";
      $("start-instructions").textContent = adultAudience ?
        "Your adventure is ready. Start the timer when your group is ready." :
        "Your story is waiting. Tap below to start the adventure timer and begin together.";
      $("child-start").textContent = adultAudience ? "Start the Adventure" : "✨  Start the Adventure  ✨";
      $("start-note").textContent = adultAudience ? "The timer begins when you start" : "The timer begins when you tap";
    }
    $("child-start").disabled = Boolean(story.ended || busy || timerAtZeroSync ||
      (waitingForGroup && story.participant_ready));
    $("timer-display").textContent = window.StoryBridge.formatTime(story.remaining_seconds);
    $("timer-caption").textContent = story.ended ? "ended" : !story.started ? "to play" :
      story.remaining_seconds <= 0 ? "time's up" :
      story.paused ? "paused" : "left";
    $("timer-dot").style.background = story.paused || !story.started ? "#d7ad55" : "#62a77b";
    $("chapter-count").textContent = "CHAPTER " + (chapter + 1) + " OF " + count;
    renderQuestMap(chapter, count, scene.emoji);
    renderRecap(chapter);
    window.StoryBridge.showChapterImage($("child-image"), story, chapter, function () {
      return client.functions.invoke("story-ai", {
        body: { action: "story_image", token: token, connection: connection, chapter: chapter }
      });
    });
    $("child-scene-label").textContent = (adultAudience ? "◆  " : "🌙  ") + scene.place;
    $("child-emoji").textContent = scene.emoji;
    $("child-chapter-label").textContent = characterPending || mysteryOpening ? "GET READY" : window.StoryBridge.chapterName(story, chapter).toUpperCase();
    $("child-title").textContent = characterPending || mysteryOpening ? "Your adventure begins here" : window.StoryBridge.chapterTitle(story, chapter);
    $("child-narrative").textContent = window.StoryBridge.sceneText(story);
    renderDiceResult();
    $("child-activity").textContent = window.StoryBridge.chapterActivity(story);
    var bilingualChapter = window.StoryBridge.isBilingualLanguage(story.story_language) ?
      window.StoryBridge.generatedChapter(story, chapter) : null;
    if (bilingualChapter) {
      var englishChapter = bilingualChapter.english || {};
      window.StoryBridge.renderBilingual($("child-title"), bilingualChapter.title, englishChapter.title, story.story_language);
      window.StoryBridge.renderBilingualScene($("child-narrative"), bilingualChapter, story.story_language);
      window.StoryBridge.renderBilingual($("child-activity"), bilingualChapter.activity, englishChapter.activity, story.story_language);
    }
    $("child-activity-card").classList.toggle("hidden", Boolean(story.discussion_complete));
    renderChallenge();
    maybeGenerateChallenge(story);
    var note = window.StoryBridge.discussionNote(story, chapter);
    $("player-discussion-note").textContent = note;
    $("player-discussion-notes").classList.toggle("hidden", !note.trim());
    $("activity-title").textContent = adultAudience ? "Discuss at the Table" : "Try This Together";
    if (!speechPlayback || speechPlayback.control !== $("read-aloud")) {
      $("read-aloud").textContent = adultAudience ? "🔊  Read aloud" : "🔊  Read to me";
    }
    $("child-pause").textContent = story.ended ?
      (story.ended_by_parent ? "Ended by Story Master" : "✓  Complete") :
      story.paused ? (story.started ? "▶  Resume" : "▶  Start") :
      "Ⅱ  Pause";
    $("child-pause").disabled = Boolean(story.ended || story.remaining_seconds <= 0 || busy || timerAtZeroSync ||
      story.mystery_review_pending || (story.mystery_mode && story.chapter_generation_id));
    $("break-overlay").classList.toggle("hidden",
      !(story.started && story.paused && !story.ended && !story.image_safety_paused && !story.mystery_review_pending &&
        !(story.mystery_mode && story.chapter_generation_id)));
    $("child-choice-area").replaceChildren();
    $("ending-area").replaceChildren();
    if (canFinishAdventure()) {
      var finishCard = document.createElement("div");
      finishCard.className = "ending-card";
      var finishTitle = document.createElement("h2");
      finishTitle.textContent = adultAudience ? "The final chapter" : "What an adventure!";
      var finishText = document.createElement("p");
      finishText.setAttribute("role", "status");
      finishText.setAttribute("aria-live", "polite");
      finishText.textContent = finishError || (finishStatus && finishStatus.player_finished ?
        "You're finished. Waiting for the other players: " + finishStatus.finished_count + " of " +
          finishStatus.participant_count + " finished." :
        Number(story.participant_count) > 1 ?
          "When everyone is finished, you'll all return to the code page." :
          "Finish the adventure to return to the code page.");
      var finishButton = document.createElement("button");
      finishButton.type = "button";
      finishButton.className = "button button-primary finish-button";
      finishButton.textContent = finishReturnPending ? "Back to player codes" : finishBusy ? "Saving..." :
        finishStatus && finishStatus.player_finished ? "Waiting for everyone" : "Finish adventure";
      finishButton.disabled = !finishReturnPending && Boolean(finishBusy || (finishStatus && finishStatus.player_finished));
      finishButton.addEventListener("click", function () {
        if (finishReturnPending) returnToJoin();
        else updateFinishStatus(true);
      });
      finishCard.append(finishTitle, finishText, buildFeedbackRow(adultAudience), finishButton);
      $("ending-area").appendChild(finishCard);
      updateChoiceGuidance();
      return;
    }
    if (story.ended) {
      var ending = document.createElement("div");
      ending.className = "ending-card";
      var emoji = document.createElement("div");
      emoji.className = "ending-emoji";
      emoji.setAttribute("aria-hidden", "true");
      emoji.textContent = "🎉";
      var title = document.createElement("h2");
      title.textContent = story.ended_by_parent ? "Adventure ended" : "Quest complete!";
      var text = document.createElement("p");
      text.textContent = finishError || (story.ended_by_parent ?
        "Your Story Master ended this adventure. Ask them to start a new one when you're ready." :
        Number(story.participant_count) > 1 ?
          "You shaped the adventure together. What a journey you created." :
          "You shaped the adventure, " + story.hero + ". What a journey you created together.");
      var back = document.createElement("button");
      back.type = "button";
      back.className = "button button-primary finish-button";
      back.textContent = "Back to player codes";
      back.addEventListener("click", returnToJoin);
      ending.append(emoji, title, text, back);
      $("ending-area").appendChild(ending);
      updateChoiceGuidance();
      return;
    }
    if (chapter >= count - 1) {
      updateChoiceGuidance();
      return;
    }
    var choiceList = window.StoryBridge.chapterChoices(story);
    if (window.StoryBridge.isDiceChapter(story)) {
      var legend = document.createElement("ol");
      legend.className = "dice-legend";
      choiceList.forEach(function (choice, index) {
        var item = document.createElement("li");
        var face = document.createElement("span");
        face.className = "dice-legend-face";
        face.setAttribute("aria-hidden", "true");
        face.textContent = String(index + 1);
        var text = document.createElement("span");
        text.textContent = choice;
        if (bilingualChapter) window.StoryBridge.renderBilingual(text, choice,
          bilingualChapter.english && bilingualChapter.english.choices && bilingualChapter.english.choices[index], story.story_language);
        item.append(face, text);
        legend.appendChild(item);
      });
      var rollButton = document.createElement("button");
      rollButton.type = "button";
      rollButton.className = "child-choice dice-roll-button" + (busy ? " rolling" : "");
      rollButton.disabled = busy || timerAtZeroSync || !window.StoryBridge.canChoose(story);
      var die = document.createElement("span");
      die.className = "choice-icon dice-face";
      die.setAttribute("aria-hidden", "true");
      die.textContent = "🎲";
      var rollLabel = document.createElement("span");
      rollLabel.textContent = busy ? "Rolling…" : "Roll the dice!";
      rollButton.append(die, rollLabel);
      rollButton.addEventListener("click", function () { choose(-1); });
      $("child-choice-area").append(legend, rollButton);
      updateChoiceGuidance();
      return;
    }
    choiceList.forEach(function (choice, index) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "child-choice";
      button.disabled = busy || timerAtZeroSync || !window.StoryBridge.canChoose(story);
      var icon = document.createElement("span");
      icon.className = "choice-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = index === 0 ? "✦" : "➜";
      var label = document.createElement("span");
      label.textContent = choice;
      if (bilingualChapter) window.StoryBridge.renderBilingual(label, choice,
        bilingualChapter.english && bilingualChapter.english.choices && bilingualChapter.english.choices[index], story.story_language);
      button.append(icon, label);
      button.addEventListener("click", function () { choose(index); });
      $("child-choice-area").appendChild(button);
    });
    updateChoiceGuidance();
  }

  async function refresh() {
    if (document.hidden || !token || connectionBlocked) return false;
    var requestConnection = connection;
    var challengeVersion = challengeWriteVersion;
    var result = await client.rpc("get_child_adventure", { p_token: token, p_connection: requestConnection });
    if (connectionBlocked || requestConnection !== connection) return false;
    if (result.error) {
      if (connectionError(result.error)) return false;
      if (/failed to fetch|networkerror|network request failed|load failed|fetch failed|timed? ?out/i.test(
        String(result.error.message || ""))) {
        showConnectionLost();
        return false;
      }
      showMessage("This adventure isn't available.", "Ask your Story Master for a new player code.");
      return false;
    }
    if (result.data) {
      var incoming = result.data;
      if (incoming.ended_by_parent || incoming.completed_by_players) {
        returnToJoin();
        return true;
      }
      maybeGenerateChallenge(incoming);
      if (story && challengeVersion !== challengeWriteVersion &&
          incoming.chapter === story.chapter && incoming.challenge && story.challenge &&
          incoming.challenge.id === story.challenge.id && story.challenge_solved) {
        incoming.challenge_solved = true;
      }
      if (!story) {
        story = incoming;
        render();
        if (!story.paused && !story.ended) startLocalTimer();
        else stopLocalTimer();
        if (canFinishAdventure()) await updateFinishStatus(false);
        return true;
      }

      var timerModeChanged = incoming.paused !== story.paused || incoming.started !== story.started ||
        incoming.discussion_complete !== story.discussion_complete;
      var challengeHoldChanged = window.StoryBridge.hasPendingChallenge(incoming) !==
        window.StoryBridge.hasPendingChallenge(story);
      var storyChanged = incoming.chapter !== story.chapter || incoming.ended !== story.ended ||
        incoming.ended_by_parent !== story.ended_by_parent ||
        incoming.completed_by_players !== story.completed_by_players ||
        incoming.choice_override !== story.choice_override ||
        incoming.participant_ready !== story.participant_ready ||
        incoming.character_setup !== story.character_setup ||
        incoming.mystery_review_pending !== story.mystery_review_pending ||
        incoming.discussion_complete !== story.discussion_complete ||
        incoming.characters_locked !== story.characters_locked ||
        incoming.image_safety_paused !== story.image_safety_paused ||
        incoming.chapter_count !== story.chapter_count ||
        incoming.audience !== story.audience ||
        incoming.is_my_turn !== story.is_my_turn || incoming.host_away !== story.host_away ||
        incoming.active_turn_slot !== story.active_turn_slot ||
        incoming.hero !== story.hero || incoming.hero_gender !== story.hero_gender ||
        incoming.concept !== story.concept ||
        incoming.tone !== story.tone || incoming.last_choice_index !== story.last_choice_index ||
        incoming.challenge_solved !== story.challenge_solved ||
        incoming.chapter_generation_id !== story.chapter_generation_id ||
        incoming.chapter_generation_chapter !== story.chapter_generation_chapter ||
        incoming.chapter_generation_until !== story.chapter_generation_until ||
        JSON.stringify(incoming.challenge) !== JSON.stringify(story.challenge) ||
        JSON.stringify(incoming.discussion_notes) !== JSON.stringify(story.discussion_notes) ||
        JSON.stringify(incoming.generated_story) !== JSON.stringify(story.generated_story);
      if (timerModeChanged || storyChanged || !$("child-message").classList.contains("hidden") ||
          (incoming.paused && incoming.remaining_seconds !== story.remaining_seconds)) {
        var localRemaining = story.remaining_seconds;
        var movedOn = incoming.chapter === story.chapter + 1;
        story = incoming;
        var rolledNote = movedOn ? window.StoryBridge.diceRollNote(story) : null;
        if (rolledNote) window.StoryBridge.toast("🎲 The dice landed on " + rolledNote.face + ": " + rolledNote.text);
        if (!timerModeChanged && !challengeHoldChanged && !incoming.paused && !incoming.ended) {
          story.remaining_seconds = Math.min(localRemaining, incoming.remaining_seconds);
        }
        render();
        if (!story.paused && !story.ended) startLocalTimer();
        else stopLocalTimer();
      }
      syncGenerationOverlay();
      if (canFinishAdventure()) {
        await updateFinishStatus(false);
      } else if (finishStatus || finishError) {
        finishVersion += 1;
        finishStatus = null;
        finishError = "";
      }
      return true;
    }
    return false;
  }

  async function maybeGenerateChallenge(session) {
    var challenge = session && session.challenge;
    if (!challenge || session.ended || session.challenge_solved || session.is_my_turn === false ||
        challenge.source !== "ai" || typeof challenge.id !== "string") return;
    var lastAttempt = challengeAttempts.get(challenge.id);
    var expired = challenge.status === "generating" &&
      Date.now() - Date.parse(challenge.generation_started_at || "") >= 180000;
    if (!(challenge.status === "pending" && !lastAttempt) &&
        !(expired && (!lastAttempt || Date.now() - lastAttempt >= 180000))) return;
    challengeAttempts.set(challenge.id, Date.now());
    try {
      var result = await client.functions.invoke("story-ai", {
        body: {
          action: "generate_challenge", session_id: session.id, challenge_id: challenge.id,
          token: token, connection: connection
        }
      });
      if (result.error) throw result.error;
      if (!result.data || typeof result.data.claimed !== "boolean") {
        throw new Error("Invalid challenge confirmation.");
      }
      challengeGenerationErrorId = "";
      await refresh();
    } catch (error) {
      if (story && story.id === session.id && story.challenge && story.challenge.id === challenge.id) {
        challengeGenerationErrorId = challenge.id;
        renderChallenge();
      }
    }
  }

  function stopLocalTimer() {
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
  }

  function startLocalTimer() {
    stopLocalTimer();
    if (!story || !story.started || story.paused || story.ended || !story.discussion_complete) return;
    timer = window.setInterval(function () {
      if (document.hidden) return;
      if (!story || story.paused || story.ended || !story.discussion_complete) {
        stopLocalTimer();
        return;
      }
      story.remaining_seconds = Math.max(0, story.remaining_seconds - 1);
      $("timer-display").textContent = window.StoryBridge.formatTime(story.remaining_seconds);
      if (story.remaining_seconds === 0) {
        stopLocalTimer();
        timerAtZeroSync = true;
        $("child-pause").disabled = true;
        updateChoiceGuidance();
        syncTimer(false).then(function () {
          timerAtZeroSync = false;
          render();
          if (story && !story.paused && !story.ended && timer === null) startLocalTimer();
        });
        return;
      }
      updateChoiceGuidance();
      if (Date.now() - lastSync >= 15000) syncTimer(story.paused);
    }, 1000);
  }

  async function syncTimer(paused, resumeImageSafety) {
    if (!story) return false;
    lastSync = Date.now();
    var result;
    var requestConnection = connection;
    var challengeVersion = challengeWriteVersion;
    try {
      result = resumeImageSafety ?
        await client.rpc("child_resume_image_safety_timer", { p_token: token, p_connection: requestConnection }) :
        await client.rpc("set_child_timer", {
          p_token: token,
          p_remaining_seconds: story.remaining_seconds,
          p_paused: paused,
          p_connection: requestConnection
        });
    } catch (error) {
      window.StoryBridge.toast("Couldn't sync the timer. Check your connection.");
      return false;
    }
    if (connectionBlocked || requestConnection !== connection) return false;
    if (result.error) {
      if (connectionError(result.error)) return false;
      window.StoryBridge.toast("Couldn't sync the timer. Check your connection.");
      return false;
    }
    else if (result.data) {
      if (story && challengeVersion !== challengeWriteVersion &&
          result.data.chapter === story.chapter && result.data.challenge && story.challenge &&
          result.data.challenge.id === story.challenge.id && story.challenge_solved) {
        result.data.challenge_solved = true;
      }
      story = applyParticipantTurn(result.data);
      render();
      if (!story.paused && !story.ended) startLocalTimer();
      else stopLocalTimer();
    }
    return Boolean(result.data);
  }

  async function submitFeedback(rating) {
    if (!story || feedbackBusy || connectionBlocked) return;
    var sessionId = story.id;
    var requestConnection = connection;
    feedbackBusy = true;
    render();
    try {
      var result = await client.rpc("child_submit_feedback", {
        p_token: token, p_connection: requestConnection, p_rating: rating
      });
      if (connectionBlocked || requestConnection !== connection || !story || story.id !== sessionId) return;
      if (result.error) {
        if (connectionError(result.error)) return;
        throw result.error;
      }
      feedbackRating = rating;
      window.StoryBridge.toast("Thanks for telling us!");
    } catch (error) {
      window.StoryBridge.toast("Couldn't save your feedback, but that's okay. You can still finish.");
    } finally {
      feedbackBusy = false;
      if (story && story.id === sessionId) render();
    }
  }

  function buildFeedbackRow(adultAudience) {
    if (story && feedbackSession !== story.id) {
      feedbackSession = story.id;
      feedbackRating = 0;
    }
    var row = document.createElement("div");
    row.className = "feedback-row";
    var label = document.createElement("p");
    label.className = "feedback-label";
    label.textContent = feedbackRating ? "Thanks for your feedback!" :
      adultAudience ? "How was the adventure? (optional)" : "Did you like this adventure? (optional)";
    row.appendChild(label);
    [[1, "👍", "I liked it"], [-1, "👎", "Not for me"]].forEach(function (option) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "feedback-button" + (feedbackRating === option[0] ? " selected" : "");
      button.setAttribute("aria-label", option[2]);
      button.setAttribute("aria-pressed", feedbackRating === option[0] ? "true" : "false");
      button.disabled = feedbackBusy;
      button.textContent = option[1];
      button.addEventListener("click", function () { submitFeedback(option[0]); });
      row.appendChild(button);
    });
    return row;
  }

  function showConnectionLost() {
    if (connectionBlocked) return;
    if (story) {
      var now = Date.now();
      if (now - lastConnectionToast > 15000) {
        lastConnectionToast = now;
        window.StoryBridge.toast("We lost the connection for a moment. Your story is safe, and we'll keep trying.");
      }
      return;
    }
    showMessage("We can't reach your adventure right now.",
      "Your progress is saved. Check your internet, then tap Rejoin to carry on with the same code.");
    $("retry-connection").classList.remove("hidden");
  }

  async function toggleTimer() {
    if (!story || story.ended || busy || timerAtZeroSync) return;
    if (!story.started && Number(story.participant_count) > 1) {
      return markReady();
    }
    var previousStarted = story.started;
    var previousPaused = story.paused;
    var resumeImageSafety = previousPaused && story.image_safety_paused;
    busy = true;
    story.started = true;
    story.paused = !story.paused;
    render();
    var synced = await syncTimer(story.paused, resumeImageSafety);
    if (!synced && story && !story.ended) {
      story.started = previousStarted;
      story.paused = previousPaused;
    }
    busy = false;
    render();
    if (story && !story.paused && !story.ended) startLocalTimer();
    else stopLocalTimer();
  }

  async function markReady() {
    if (!story || story.started || story.ended || story.participant_ready || busy) return;
    busy = true;
    render();
    var result;
    var requestConnection = connection;
    try {
      result = await client.rpc("child_mark_ready", { p_token: token, p_connection: requestConnection });
    } catch (error) {
      busy = false;
      render();
      window.StoryBridge.toast("Couldn't send your ready signal: " + error.message);
      return;
    }
    if (connectionBlocked || requestConnection !== connection) {
      busy = false;
      return;
    }
    if (result.error) {
      if (connectionError(result.error)) {
        busy = false;
        return;
      }
      busy = false;
      render();
      window.StoryBridge.toast("Couldn't send your ready signal: " + result.error.message);
      return;
    }
    if (!result.data) {
      busy = false;
      render();
      window.StoryBridge.toast("Couldn't send your ready signal: the server returned no readiness status.");
      return;
    }
    story = applyParticipantTurn(result.data);
    busy = false;
    render();
  }

  function renderQuestMap(chapter, count, emoji) {
    var map = $("quest-map");
    map.setAttribute("aria-valuemax", count);
    map.setAttribute("aria-valuenow", chapter + 1);
    map.setAttribute("aria-valuetext", "Chapter " + (chapter + 1) + " of " + count);
    var key = count + ":" + chapter + ":" + emoji;
    if (map.dataset.key === key) return;
    map.dataset.key = key;
    var stones = [];
    for (var i = 0; i < count; i += 1) {
      var stone = document.createElement("li");
      stone.className = "quest-stone" + (i < chapter ? " done" : i === chapter ? " current" : "");
      stone.setAttribute("aria-hidden", "true");
      stone.textContent = i === chapter ? emoji : i < chapter ? "✓" : i === count - 1 ? "⭐" : "";
      stones.push(stone);
    }
    map.replaceChildren.apply(map, stones);
  }

  function recapSentence(text) {
    var clean = String(text || "").replace(/\s+/g, " ").trim();
    var match = /^.*?[.!?](?=\s|$)/.exec(clean);
    var sentence = match ? match[0] : clean;
    return sentence.length > 160 ? sentence.slice(0, 157).trim() + "…" : sentence;
  }

  function renderRecap(chapter) {
    var list = $("recap-list");
    var items = [];
    for (var i = 0; i < chapter; i += 1) {
      var generated = window.StoryBridge.generatedChapter(story, i);
      var text = generated && typeof generated.scene === "string" ? recapSentence(generated.scene) : "";
      if (!text) continue;
      var item = document.createElement("li");
      var title = document.createElement("strong");
      title.textContent = window.StoryBridge.chapterTitle(story, i);
      if (window.StoryBridge.isBilingualLanguage(story.story_language)) {
        var translated = generated.english || {};
        var first = translated.sentences && translated.sentences[0];
        window.StoryBridge.renderBilingual(title, generated.title, translated.title, story.story_language);
        var summary = document.createElement("span");
        window.StoryBridge.renderBilingual(summary, first ? first.source : text, first && first.translation, story.story_language);
        item.append(title, summary);
      } else {
        item.append(title, document.createTextNode(" " + text));
      }
      items.push(item);
    }
    list.replaceChildren.apply(list, items);
    $("recap-toggle").classList.toggle("hidden", !items.length);
    if (!items.length) setRecapOpen(false);
  }

  function setRecapOpen(open) {
    $("recap-panel").classList.toggle("hidden", !open);
    $("recap-toggle").setAttribute("aria-expanded", open ? "true" : "false");
  }

  function applyTextSize() {
    var size = "normal";
    try { size = window.localStorage.getItem("storybridge.text-size") || "normal"; } catch (error) { size = "normal"; }
    if (size !== "large" && size !== "xlarge") size = "normal";
    if (document.body) {
      document.body.classList.toggle("text-large", size === "large");
      document.body.classList.toggle("text-xlarge", size === "xlarge");
    }
    $("text-size").classList.toggle("size-large", size === "large");
    $("text-size").classList.toggle("size-xlarge", size === "xlarge");
    return size;
  }

  function cycleTextSize() {
    var next = { normal: "large", large: "xlarge", xlarge: "normal" }[applyTextSize()];
    try { window.localStorage.setItem("storybridge.text-size", next); } catch (error) { /* size still applies this visit */ }
    applyTextSize();
    window.StoryBridge.toast(next === "normal" ? "Normal text size" : next === "large" ? "Bigger text" : "Biggest text");
  }

  var diceOverlay = null;
  var sharedGenerationOverlay = false;
  var waitTimer = null;
  var waitMessages = [
    "Writing the next part of your story…",
    "Painting a brand new picture…",
    "The characters are packing for the next adventure…",
    "Sprinkling in a little magic…"
  ];

  function showDiceOverlay(emoji) {
    hideDiceOverlay();
    var overlay = document.createElement("div");
    overlay.className = "dice-overlay";
    overlay.setAttribute("role", "status");
    overlay.setAttribute("aria-live", "polite");
    var card = document.createElement("div");
    card.className = "dice-overlay-card";
    var die = document.createElement("div");
    die.className = "dice-overlay-die rolling";
    die.setAttribute("aria-hidden", "true");
    die.textContent = emoji || "🎲";
    var text = document.createElement("p");
    text.className = "dice-overlay-text";
    text.textContent = emoji ? waitMessages[0] : "Rolling the dice…";
    card.append(die, text);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    diceOverlay = overlay;
    if (emoji) {
      var step = 0;
      waitTimer = window.setInterval(function () {
        step += 1;
        text.textContent = waitMessages[step % waitMessages.length];
      }, 3000);
    }
  }

  function revealDiceOverlay(note) {
    if (!diceOverlay) return Promise.resolve();
    var die = diceOverlay.querySelector(".dice-overlay-die");
    var text = diceOverlay.querySelector(".dice-overlay-text");
    die.classList.remove("rolling");
    die.classList.add("landed");
    die.textContent = String(note.face);
    text.textContent = "";
    var head = document.createElement("strong");
    head.textContent = "You rolled a " + note.face + "!";
    text.append(head, document.createElement("br"));
    if (story && window.StoryBridge.isBilingualLanguage(story.story_language)) {
      var outcome = document.createElement("span");
      window.StoryBridge.renderBilingual(outcome, note.text, note.english, story.story_language);
      text.appendChild(outcome);
    } else {
      text.appendChild(document.createTextNode(note.text));
    }
    return new Promise(function (resolve) { window.setTimeout(resolve, 3800); });
  }

  function hideDiceOverlay() {
    if (waitTimer) window.clearInterval(waitTimer);
    waitTimer = null;
    if (diceOverlay && diceOverlay.parentNode) diceOverlay.parentNode.removeChild(diceOverlay);
    diceOverlay = null;
    sharedGenerationOverlay = false;
  }

  function syncGenerationOverlay() {
    if (busy) return;
    if (window.StoryBridge.chapterGenerating(story)) {
      if (!sharedGenerationOverlay) {
        showDiceOverlay(window.StoryBridge.sceneForChapter(story, Number(story.chapter) || 0).emoji || "✨");
        sharedGenerationOverlay = true;
      }
    } else if (sharedGenerationOverlay) {
      hideDiceOverlay();
    }
  }

  async function choose(index) {
    if (busy || timerAtZeroSync || !window.StoryBridge.canChoose(story)) return;
    busy = true;
    var sessionId = story.id;
    var previousChapter = Number(story.chapter);
    render();
    var synced = await syncTimer(story.paused);
    if (!synced || !window.StoryBridge.canChoose(story)) {
      busy = false;
      render();
      window.StoryBridge.toast("This choice is not ready yet. Keep enjoying the story activity.");
      return;
    }
    var isRoll = index < 0;
    showDiceOverlay(isRoll ? "" : window.StoryBridge.sceneForChapter(story, Number(story.chapter) || 0).emoji);
    var result;
    var requestError;
    var requestConnection = connection;
    try {
      result = await client.functions.invoke("story-ai", {
        body: Object.assign({ action: "advance", token: token, connection: requestConnection,
          expected_chapter: previousChapter }, index < 0 ? { roll: true } : { choice_index: index })
      });
    } catch (error) {
      requestError = error;
    }
    if (connectionBlocked || requestConnection !== connection) {
      hideDiceOverlay();
      busy = false;
      return;
    }
    if (requestError || !result || result.error) {
      hideDiceOverlay();
      var message = await window.StoryBridge.edgeErrorMessage(requestError || (result && result.error) ||
        new Error("The AI service returned no response."));
      var refreshed = false;
      try {
        refreshed = await refresh();
      } catch (refreshError) {
        refreshed = false;
      }
      if (!refreshed) message += " The latest adventure state couldn't be checked; check your connection before trying again.";
      busy = false;
      if (connectionBlocked || requestConnection !== connection || !story) return;
      render();
      if (story.id === sessionId && Number(story.chapter) > previousChapter) {
        window.StoryBridge.toast("The adventure has moved on to the next story moment.");
      } else {
        window.StoryBridge.toast(message + " Ask your Story Master for help if needed.");
      }
      return;
    }
    if (result.data && result.data.review_pending === true && story.mystery_mode) {
      hideDiceOverlay();
      busy = false;
      if (!await refresh()) {
        window.StoryBridge.toast("Your choice may be awaiting review. Ask your Story Master to check.");
      } else {
        window.StoryBridge.toast("Your Story Master is reviewing the next chapter.");
      }
      return;
    }
    var landed = isRoll ? window.StoryBridge.diceRollNote(result.data) : null;
    if (landed && Number(result.data.chapter) > previousChapter) await revealDiceOverlay(landed);
    hideDiceOverlay();
    busy = false;
    story = applyParticipantTurn(result.data);
    render();
    var rolled = landed || window.StoryBridge.diceRollNote(story);
    window.StoryBridge.toast(rolled && Number(story.chapter) > previousChapter ?
      "🎲 You rolled a " + rolled.face + ": " + rolled.text :
      story.ended ? "You reached the happy ending!" : "Lovely choice! The adventure continues…");
  }

  function resetSpeechControl(control, playback) {
    if (!control) return;
    control.textContent = playback.originalText;
    control.title = playback.originalTitle;
    if (playback.originalLabel === null) control.removeAttribute("aria-label");
    else control.setAttribute("aria-label", playback.originalLabel);
  }

  function updateSpeechControl(playback) {
    if (!playback.control) return;
    var label = playback.paused ? "Resume reading" : "Pause reading";
    if (playback.control.id === "read-aloud") {
      playback.control.textContent = playback.paused ? "▶  Resume reading" : "Ⅱ  Pause reading";
    } else {
      playback.control.textContent = playback.paused ? "▶" : "Ⅱ";
    }
    playback.control.title = label;
    playback.control.setAttribute("aria-label", label);
  }

  function finishSpeech(playback, error) {
    if (speechPlayback !== playback) return;
    if (error && playback.kind === "device" &&
        (error.error === "canceled" || error.error === "interrupted")) {
      error = null;
    }
    if (error && playback.kind === "device") {
      speechPlayback = null;
      resetSpeechControl(playback.control, playback);
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      startCloudSpeech(playback.text, playback.language, playback.control);
      return;
    }
    var playError = error && (error.cause || error);
    if (error && playback.kind === "cloud" && playback.audio &&
        playError && playError.name === "NotAllowedError") {
      playback.paused = true;
      updateSpeechControl(playback);
      window.StoryBridge.toast("Your browser blocked audio playback. Tap Resume reading to try again.");
      return;
    }
    speechPlayback = null;
    closeCloudPlayback(playback);
    resetSpeechControl(playback.control, playback);
    if (error) {
      console.warn("Narration playback failed", {
        kind: playback.kind || "device",
        reason: error.error || null,
        status: error.status || null,
        name: playError && playError.name || null,
        message: playError && playError.message || error.message || null
      });
      window.StoryBridge.toast("Read aloud stopped unexpectedly. You can still read the story on screen.");
    }
  }

  function playCloudAudio(playback) {
    var playPromise = playback.audio.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(function (error) {
        finishSpeech(playback, {error: "playback", cause: error});
      });
    }
  }

  function scheduleCloudFinish(playback) {
    if (!playback.responseDone || !playback.audioDrained ||
        playback.drainTimeout || playback.drainFinished) return;
    if (playback.timeout) window.clearTimeout(playback.timeout);
    playback.timeout = null;
    playback.drainTimeout = window.setTimeout(function () {
      playback.drainTimeout = null;
      if (speechPlayback !== playback) return;
      playback.drainFinished = true;
      stopCloudRecording(playback);
      if (!playback.paused) finishSpeech(playback, null);
    }, 1500);
  }

  function closeCloudPlayback(playback) {
    if (playback.timeout) window.clearTimeout(playback.timeout);
    if (playback.drainTimeout) window.clearTimeout(playback.drainTimeout);
    if (playback.cancelIceGathering) playback.cancelIceGathering();
    stopCloudRecording(playback);
    if (playback.audio) {
      playback.audio.pause();
      playback.audio.srcObject = null;
      playback.audio.removeAttribute("src");
      if (playback.audio.parentNode) playback.audio.parentNode.removeChild(playback.audio);
    }
    if (playback.objectUrl) URL.revokeObjectURL(playback.objectUrl);
    if (playback.peer) playback.peer.close();
  }

  function stopCloudRecording(playback) {
    if (playback.recorder && playback.recorder.state === "recording") playback.recorder.stop();
  }

  function stopSpeechPlayback() {
    if (!speechPlayback) return;
    var playback = speechPlayback;
    speechPlayback = null;
    closeCloudPlayback(playback);
    resetSpeechControl(playback.control, playback);
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  function cloudNarrationUnavailable(control) {
    if (control) {
      window.StoryBridge.toast("No matching voice is installed, and cloud narration isn't available in this browser. You can still read the story.");
    } else {
      window.StoryBridge.toast("No matching voice is installed, and cloud narration isn't available in this browser.");
    }
  }

  function rememberSpeechAudio(key, audio) {
    speechAudioCache.delete(key);
    speechAudioCache.set(key, audio);
    while (speechAudioCache.size > 5) speechAudioCache.delete(speechAudioCache.keys().next().value);
  }

  function startCachedCloudSpeech(audioBlob, control) {
    stopSpeechPlayback();
    var playback = {
      kind: "cloud",
      control: control || null,
      originalText: control ? control.textContent : "",
      originalTitle: control ? control.title : "",
      originalLabel: control ? control.getAttribute("aria-label") : null,
      paused: false,
      audio: null,
      objectUrl: URL.createObjectURL(audioBlob)
    };
    speechPlayback = playback;
    updateSpeechControl(playback);
    var audio = document.createElement("audio");
    audio.playsInline = true;
    audio.style.display = "none";
    audio.src = playback.objectUrl;
    playback.audio = audio;
    document.body.appendChild(audio);
    audio.onended = function () { finishSpeech(playback, null); };
    playCloudAudio(playback);
  }

  function waitForNarrationIce(playback, peer) {
    if (peer.iceGatheringState === "complete") return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var timeout = window.setTimeout(function () {
        cleanup();
        reject(new Error("Timed out gathering narration connection candidates."));
      }, 10000);
      function cleanup() {
        window.clearTimeout(timeout);
        peer.removeEventListener("icegatheringstatechange", onStateChange);
        playback.cancelIceGathering = null;
      }
      function onStateChange() {
        if (peer.iceGatheringState !== "complete") return;
        cleanup();
        resolve();
      }
      playback.cancelIceGathering = function () {
        cleanup();
        reject(new Error("Narration connection was cancelled."));
      };
      peer.addEventListener("icegatheringstatechange", onStateChange);
      onStateChange();
    });
  }

  function startCloudSpeech(text, language, control) {
    if (typeof window.RTCPeerConnection !== "function" ||
        typeof window.MediaStream !== "function" || !client ||
        typeof client.functions.invoke !== "function") {
      cloudNarrationUnavailable(control);
      return;
    }
    stopSpeechPlayback();
    var playback = {
      kind: "cloud",
      control: control || null,
      originalText: control ? control.textContent : "",
      originalTitle: control ? control.title : "",
      originalLabel: control ? control.getAttribute("aria-label") : null,
      paused: false,
      peer: null,
      audio: null,
      timeout: null,
      responseStarted: false,
      responseDone: false,
      audioDrained: false,
      drainFinished: false,
      drainTimeout: null,
      cacheKey: language + "\n" + text
    };
    speechPlayback = playback;
    updateSpeechControl(playback);
    try {
      var peer = new window.RTCPeerConnection();
      playback.peer = peer;
      peer.addTransceiver("audio", {direction: "recvonly"});
      var channel = peer.createDataChannel("oai-events");
      peer.ontrack = function (event) {
        if (speechPlayback !== playback) return;
        var stream = event.streams && event.streams[0] || new window.MediaStream([event.track]);
        var audio = document.createElement("audio");
        audio.autoplay = true;
        audio.playsInline = true;
        audio.style.display = "none";
        audio.srcObject = stream;
        playback.audio = audio;
        document.body.appendChild(audio);
        if (typeof window.MediaRecorder === "function") {
          try {
            var recorder = new window.MediaRecorder(stream);
            var chunks = [];
            playback.recorder = recorder;
            recorder.ondataavailable = function (recorded) {
              if (recorded.data && recorded.data.size > 0) chunks.push(recorded.data);
            };
            recorder.onstop = function () {
              if (!playback.responseDone || !playback.drainFinished || !chunks.length) return;
              var recordedAudio = new Blob(chunks, {type: recorder.mimeType || "audio/webm"});
              if (recordedAudio.size) rememberSpeechAudio(playback.cacheKey, recordedAudio);
            };
            recorder.start();
          } catch (error) {
            console.warn("Could not cache cloud narration audio", error);
          }
        }
        audio.onended = function () {
          if (!playback.audioDrained) finishSpeech(playback, {error: "audio-ended"});
        };
        if (!playback.paused && typeof audio.play === "function") {
          playCloudAudio(playback);
        }
      };
      peer.onconnectionstatechange = function () {
        if (speechPlayback === playback && peer.connectionState === "failed") {
          finishSpeech(playback, {error: "connection"});
        }
      };
      channel.onmessage = function (message) {
        var event;
        try {
          event = JSON.parse(message.data);
        } catch (error) {
          finishSpeech(playback, {error: "invalid-event"});
          return;
        }
        if (event.type === "session.created" || event.type === "session.updated") {
          if (playback.responseStarted || speechPlayback !== playback) return;
          playback.responseStarted = true;
          channel.send(JSON.stringify({
            type: "conversation.item.create",
            item: {
              type: "message",
              role: "user",
              content: [{type: "input_text", text: text}]
            }
          }));
          channel.send(JSON.stringify({type: "response.create"}));
        } else if (event.type === "response.done") {
          var responseStatus = event.response && event.response.status;
          var incompleteReason = event.response && event.response.status_details &&
            event.response.status_details.reason;
          if (responseStatus === "incomplete" && incompleteReason === "max_output_tokens") {
            console.warn("Cloud narration reached its configured length limit");
            window.StoryBridge.toast("Narration reached its length limit. The remaining text is still on screen.");
          } else if (responseStatus && responseStatus !== "completed") {
            finishSpeech(playback, {
              error: "response",
              status: responseStatus,
              message: incompleteReason
            });
            return;
          }
          playback.responseDone = true;
          window.clearTimeout(playback.timeout);
          playback.timeout = window.setTimeout(function () {
            if (speechPlayback === playback && !playback.audioDrained) {
              finishSpeech(playback, {error: "audio-drain-timeout"});
            }
          }, 600000);
          scheduleCloudFinish(playback);
        } else if (event.type === "output_audio_buffer.stopped") {
          playback.audioDrained = true;
          scheduleCloudFinish(playback);
        } else if (event.type === "error") {
          finishSpeech(playback, {
            error: "response",
            name: event.error && event.error.code,
            message: event.error && event.error.message
          });
        }
      };
      playback.timeout = window.setTimeout(function () {
        if (speechPlayback === playback && !playback.responseDone) {
          finishSpeech(playback, {error: "timeout"});
        }
      }, 90000);
      peer.createOffer().then(function (offer) {
        if (speechPlayback !== playback) return;
        return peer.setLocalDescription(offer).then(function () {
          if (speechPlayback !== playback) return;
          return waitForNarrationIce(playback, peer);
        }).then(function () {
          if (speechPlayback !== playback) return;
          return client.functions.invoke("story-ai", {
            body: {
              action: "narration_session",
              token: token,
              connection: connection,
              sdp: peer.localDescription.sdp,
              text: text
            }
          });
        });
      }).then(function (result) {
        if (speechPlayback !== playback || !result) return;
        if (result.error) throw result.error;
        if (!result.data || typeof result.data.sdp !== "string" || !result.data.sdp.trim()) {
          throw new Error("Invalid narration session response.");
        }
        return peer.setRemoteDescription({type: "answer", sdp: result.data.sdp});
      }).catch(function (error) {
        if (speechPlayback === playback) {
          finishSpeech(playback, {error: "request", cause: error});
        }
      });
    } catch (error) {
      finishSpeech(playback, {error: "setup"});
    }
  }

  function speak(text, control) {
    if (control && speechPlayback && speechPlayback.control === control) {
      if (speechPlayback.kind === "cloud") {
        if (speechPlayback.paused && speechPlayback.responseDone &&
            speechAudioCache.has(speechPlayback.cacheKey)) {
          startCachedCloudSpeech(speechAudioCache.get(speechPlayback.cacheKey), control);
          return;
        }
        if (speechPlayback.paused && speechPlayback.peer && speechPlayback.drainFinished) {
          window.StoryBridge.toast("The recording isn't ready to resume. Please wait a moment or restart reading.");
          return;
        }
        speechPlayback.paused = !speechPlayback.paused;
        if (speechPlayback.audio) {
          if (speechPlayback.paused) {
            speechPlayback.audio.pause();
          }
          else {
            var playback = speechPlayback;
            playCloudAudio(playback);
            scheduleCloudFinish(playback);
          }
        } else if (!speechPlayback.paused) {
          scheduleCloudFinish(speechPlayback);
        }
      } else {
        if (!("speechSynthesis" in window) ||
            typeof window.speechSynthesis.pause !== "function" ||
            typeof window.speechSynthesis.resume !== "function") {
          window.StoryBridge.toast("Pause and resume aren't available in this browser.");
          return;
        }
        if (speechPlayback.paused || window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
          speechPlayback.paused = false;
        } else {
          window.speechSynthesis.pause();
          speechPlayback.paused = true;
        }
      }
      updateSpeechControl(speechPlayback);
      return;
    }
    if (typeof text !== "string" || !text.trim()) return;
    var language = story && story.story_language;
    var languageTags = {en: "en", vi: "vi-VN", mi: "mi-NZ", fr: "fr-FR", es: "es-ES", it: "it-IT"};
    var languageTag = languageTags[language] || "en";
    var languagePrefix = languageTag.split("-")[0].toLowerCase();
    var voices = "speechSynthesis" in window && typeof window.speechSynthesis.getVoices === "function" ?
      window.speechSynthesis.getVoices() : [];
    var matchingVoice = voices.find(function (voice) {
      return typeof voice.lang === "string" && voice.lang.toLowerCase().split("-")[0] === languagePrefix;
    });
    if (!matchingVoice) {
      var cacheKey = (language || "en") + "\n" + text;
      if (speechAudioCache.has(cacheKey)) {
        startCachedCloudSpeech(speechAudioCache.get(cacheKey), control);
        return;
      }
      startCloudSpeech(text, language || "en", control);
      return;
    }
    stopSpeechPlayback();
    var utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = languageTag;
    utterance.voice = matchingVoice;
    utterance.rate = 0.8;
    utterance.pitch = 1.05;
    var playback = {
      kind: "device",
      utterance: utterance,
      text: text,
      language: language || "en",
      control: control || null,
      originalText: control ? control.textContent : "",
      originalTitle: control ? control.title : "",
      originalLabel: control ? control.getAttribute("aria-label") : null,
      paused: false
    };
    speechPlayback = playback;
    utterance.onend = function () { finishSpeech(playback, null); };
    utterance.onerror = function (event) { finishSpeech(playback, event); };
    updateSpeechControl(playback);
    window.speechSynthesis.speak(utterance);
  }

  function readAloud() {
    speak(story && window.StoryBridge.isBilingualLanguage(story.story_language) ?
      window.StoryBridge.sceneText(story) : $("child-narrative").textContent, $("read-aloud"));
  }

  function restartReadAloud() {
    stopSpeechPlayback();
    readAloud();
  }

  function readChallengeAloud() {
    var challenge = story && story.challenge;
    if (!challenge || typeof challenge.question !== "string" || !Array.isArray(challenge.options)) {
      speak($("child-challenge-question").textContent, $("read-challenge"));
      return;
    }
    var question = challenge.question;
    if (challenge.source === "scramble") {
      question = question.replace(/: (\S+)$/, function (_match, letters) {
        var tiles = story.story_language === "mi" ? letters.match(/ng|wh|./giu) : Array.from(letters);
        return ": " + tiles.join(", ");
      });
    }
    var text = (story.story_language === "mi" ? "Wero: " : story.story_language === "vi" ? "Thử thách: " :
      story.story_language === "fr" ? "Défi : " : story.story_language === "es" ? "Desafío: " :
        story.story_language === "it" ? "Sfida: " : "Chapter challenge: ") + question +
      (story.story_language === "mi" ? " Ngā kōwhiringa: " : story.story_language === "vi" ? " Các lựa chọn: " :
        story.story_language === "fr" ? " Options : " : story.story_language === "es" ? " Opciones: " :
          story.story_language === "it" ? " Opzioni: " : " Options: ") + challenge.options.join(". ") + ".";
    if (challenge.source === "teamwork" && teamworkClueId === challenge.id && teamworkClueNumber !== null) {
      text += (story.story_language === "mi" ? " Tau huna: " :
        story.story_language === "vi" ? " Số bí mật của bạn là " :
          story.story_language === "fr" ? " Votre nombre secret est " :
            story.story_language === "es" ? " Tu número secreto es " :
              story.story_language === "it" ? " Il tuo numero segreto è " : " Your private number is ") + teamworkClueNumber + ".";
    }
    speak(text, $("read-challenge"));
  }

  function readActivityAloud() {
    speak(story && window.StoryBridge.isBilingualLanguage(story.story_language) ? window.StoryBridge.chapterActivity(story) :
      ($("activity-title").textContent + ". " + $("child-activity").textContent), $("read-activity"));
  }

  function readChoicesAloud() {
    if (story && window.StoryBridge.isBilingualLanguage(story.story_language)) {
      speak(window.StoryBridge.chapterChoices(story).join(". "), $("read-choices"));
      return;
    }
    var labels = Array.from($("child-choice-area").querySelectorAll(".dice-legend li, .child-choice:not(.dice-roll-button)"), function (button) {
      return button.textContent.replace(/^[✦➜⚀-⚅]\s*/, "");
    });
    if ($("child-choice-area").querySelector(".dice-legend")) {
      if (labels.length) {
        speak("Roll the dice! " + labels.map(function (label, index) {
          return "Roll a " + (index + 1) + ": " + label;
        }).join(". ") + ".", $("read-choices"));
      }
      return;
    }
    if (labels.length) speak("Your choices. " + labels.join(". Or. ") + ".", $("read-choices"));
  }

  $("read-aloud").addEventListener("click", readAloud);
  $("restart-aloud").addEventListener("click", restartReadAloud);
  $("text-size").addEventListener("click", cycleTextSize);
  $("recap-toggle").addEventListener("click", function () {
    setRecapOpen($("recap-panel").classList.contains("hidden"));
  });
  $("read-recap").addEventListener("click", function () {
    if (story && window.StoryBridge.isBilingualLanguage(story.story_language)) {
      var previous = story.generated_story && story.generated_story.chapters || [];
      speak(previous.slice(0, Number(story.chapter)).map(function (chapter) {
        return chapter.title + ". " + recapSentence(chapter.scene);
      }).join(" "), $("read-recap"));
    } else {
      speak("The story so far. " + Array.from($("recap-list").children, function (item) { return item.textContent; }).join(" "),
        $("read-recap"));
    }
  });
  applyTextSize();
  $("read-activity").addEventListener("click", readActivityAloud);
  $("read-choices").addEventListener("click", readChoicesAloud);
  $("read-challenge").addEventListener("click", readChallengeAloud);
  $("player-character-form").addEventListener("submit", saveCharacter);
  $("retry-character").addEventListener("click", function () {
    characterError = "";
    loadCharacter();
  });
  $("mystery-player-retry").addEventListener("click", function () {
    mysteryProfileError = "";
    loadMysteryProfile();
  });
  $("retry-teamwork-clue").addEventListener("click", function () {
    teamworkClueError = "";
    renderChallenge();
  });
  $("child-start").addEventListener("click", toggleTimer);
  $("child-pause").addEventListener("click", toggleTimer);
  $("break-resume").addEventListener("click", toggleTimer);
  $("join-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    var code = window.StoryBridge.normalizeJoinCode($("join-code").value);
    if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/.test(code)) {
      $("join-message").textContent = "Check your code and try again. It has 10 letters and numbers.";
      return;
    }
    $("join-submit").disabled = true;
    $("join-message").textContent = "Finding your adventure...";
    try {
      var result = await client.rpc("redeem_storybridge_join_code", { p_code: code });
      var legacyJoin = Boolean(result.error && result.error.code === "PGRST202");
      if (legacyJoin) result = await client.rpc("redeem_adventure_join_code", { p_code: code });
      if (result.error) throw result.error;
      if (!result.data || result.data.status === "invalid") {
        $("join-message").textContent = legacyJoin ?
          "This Story code isn't available. Game Master joining is not available yet." :
          "This code isn't available. Check it or ask your host for a new one.";
        return;
      }
      if (result.data.status === "busy") {
        $("join-message").textContent = "Too many join attempts. Please wait a minute and try again.";
        return;
      }
      if (result.data.status === "ambiguous") {
        $("join-message").textContent = "This code matches more than one adventure. Ask your host for a new code.";
        return;
      }
      if (result.data.status !== "ok") throw new Error("Invalid join response");
      var joinedMode = legacyJoin ? "story" : result.data.mode;
      if (joinedMode !== "story" && joinedMode !== "game" && joinedMode !== "draw") throw new Error("Invalid join mode");
      var joinedToken = await window.StoryBridge.decryptJoinToken(code, result.data.encrypted_token, result.data.token_iv);
      window.StoryBridge.activateCodePlayer({ token: joinedToken, mode: joinedMode });
      var joinedPage = joinedMode === "game" ? "game-player.html" : joinedMode === "draw" ? "draw-player.html" : "story.html";
      window.location.assign(new URL(joinedPage, window.location.href).href);
    } catch (error) {
      $("join-message").textContent = "Couldn't finish joining. Check your connection and browser storage; the code may have been used, so ask your host for a new one if needed.";
    } finally {
      $("join-submit").disabled = false;
    }
  });
  $("resume-adventure").addEventListener("click", function () {
    try {
      var saved = window.StoryBridge.readCodePlayer(false);
      if (!saved) throw new Error("No saved adventure");
      window.StoryBridge.activateCodePlayer(saved);
      var savedPage = saved.mode === "game" ? "game-player.html" : saved.mode === "draw" ? "draw-player.html" : "story.html";
      window.location.assign(new URL(savedPage, window.location.href).href);
    } catch (error) {
      $("join-message").textContent = "Couldn't open the saved adventure. Ask your host for a new code.";
    }
  });
  $("retry-connection").addEventListener("click", function () {
    try {
      newConnection();
      connectionBlocked = false;
      $("retry-connection").classList.add("hidden");
      refresh().catch(showConnectionLost);
    } catch (error) {
      showMessage("Couldn't save this connection.", "Allow browser storage and try again.");
    }
  });

  window.StoryBridge.watchSessionActivity(async function () {
    if (!client || !token || !connection || connectionBlocked || !story || story.ended) return;
    var result = await client.rpc("story_player_activity", { p_token: token, p_connection: connection });
    if (result.error) throw result.error;
  }, function (error) {
    if (connectionError(error)) return;
    console.error("Could not record player activity", error);
    showConnectionLost();
  });

  if (window.StoryBridgePersonalChat) window.StoryBridgePersonalChat.create({
    mode: "story", role: "player", getContext: function () {
      return client && token && connection && story && story.started && !story.ended &&
        !story.ended_by_parent && !story.completed_by_players && !connectionBlocked ?
        {client: client, id: story.id, token: token, connection: connection} : null;
    }
  });
  try {
    var rejectedLink = window.StoryBridge.rejectPrivatePlayerLink();
    client = window.StoryBridge.getClient();
    if (new URLSearchParams(window.location.search).get("join") === "1") {
      window.sessionStorage.removeItem("storybridge.code-player");
    }
    var activePlayer = window.StoryBridge.readCodePlayer(true);
    token = !rejectedLink && activePlayer && activePlayer.mode === "story" ? activePlayer.token : "";
    if (!token || !/^[a-f0-9]{64}$/i.test(token)) {
      showMessage("Ready for an adventure?", rejectedLink ?
        "Private links are no longer supported. Ask your host for a player code." :
        "Ask your host for your private player code.");
      $("join-form").classList.remove("hidden");
      $("resume-adventure").classList.toggle("hidden", !window.StoryBridge.readCodePlayer(false));
      var hostCode = window.sessionStorage.getItem("storybridge.host-join-code");
      if (hostCode) {
        $("join-code").value = hostCode;
        window.sessionStorage.removeItem("storybridge.host-join-code");
      }
    } else {
      connection = window.localStorage.getItem("storybridge.connection." + token) || "";
      if (!/^[a-f0-9]{64}$/i.test(connection)) newConnection();
      refresh().catch(showConnectionLost).then(function () {
        if (poller === null && !connectionBlocked) {
          poller = window.setInterval(function () {
            refresh().catch(showConnectionLost);
          }, 3000);
        }
      });
    }
  } catch (error) {
    showMessage("The story isn't ready yet.", error.message);
    $("join-form").classList.remove("hidden");
  }
}());
