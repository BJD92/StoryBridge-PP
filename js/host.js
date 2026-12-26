(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var TERMS_VERSION = "2026-12-24.3";
  var stageSignature = "";
  var renderedStageSteps = null;
  var stageChimeOn = true;
  var stageAudio = null;
  var stageBaseTitle = "";
  var client = null;
  var user = null;
  var authMode = "sign-in";
  var authBusy = false;
  var signupTermsResolve = null;
  var signupTermsRequest = 0;
  var signupTermsLoaded = false;
  var signupTermsReachedEnd = false;
  var currentSession = null;
  var childToken = "";
  var childParticipants = [];
  var participantStatuses = [];
  var readinessError = "";
  var presenceSessionId = "";
  var presenceConfirmedAt = 0;
  var presenceError = "";
  var presenceInFlight = "";
  var pollTimer = null;
  var localTimer = null;
  var lastTimerSync = 0;
  var choiceBusy = false;
  var endingSession = false;
  var returningToModes = false;
  var sessionListBusy = false;
  var timerAtZeroSync = false;
  var imageResumeBusy = false;
  var maximumChapterCount = 20;
  var maximumParticipants = 10;
  var participantValues = [{ name: "", gender: "girl" }];
  var playersConfirmed = false;
  var discussionDrafts = new Map();
  var discussionSaveTimer = null;
  var discussionSavePromise = null;
  var discussionSaveError = "";
  var discussionSaveNotice = "";
  var discussionWriteVersion = 0;
  var discussionProgressVersion = 0;
  var discussionBusy = false;
  var updatingStory = false;
  var signingOut = false;
  var challengeControlBusy = false;
  var challengeWriteVersion = 0;
  var challengeAttempts = new Map();
  var challengeGenerationError = "";
  var challengeGenerationErrorId = "";
  var twistChapter = null;
  var twistCandidate = "";
  var twistApplied = "";
  var twistBusy = false;
  var twistStatus = "";
  var twistLoaded = false;
  var twistLoadFailed = false;
  var twistDirty = false;
  var twistVersion = 0;
  var twistSaveUncertain = false;
  var characterBusy = false;
  var characterStatus = "";
  var characterGenerationFailed = false;
  var characterWriteVersion = 0;
  var storyPlanSession = "";
  var storyPlan = null;
  var storyPlanLoaded = false;
  var storyPlanBusy = false;
  var storyPlanDirty = false;
  var storyPlanStatus = "";
  var storyOpeningUncertain = false;
  var mysteryCase = null;
  var mysteryDraft = null;
  var mysterySession = "";
  var mysteryLoading = false;
  var mysteryReviewLoaded = false;
  var mysteryReviewRequest = null;
  var mysteryReviewFailed = false;
  var mysteryBusy = false;
  var mysteryError = "";
  var mysteryActionError = "";
  var mysteryImageRevision = "";
  var mysteryImageUrl = "";
  var mysteryImageReady = false;

  function clearMysteryImage() {
    var image = $("mystery-draft-image");
    image.onload = null;
    image.onerror = null;
    image.removeAttribute("src");
    image.classList.add("hidden");
    if (mysteryImageUrl) URL.revokeObjectURL(mysteryImageUrl);
    mysteryImageUrl = "";
    mysteryImageRevision = "";
    mysteryImageReady = false;
  }

  function clearMysteryReview() {
    clearMysteryImage();
    mysterySession = "";
    mysteryCase = null;
    mysteryDraft = null;
    mysteryError = "";
    mysteryActionError = "";
    mysteryLoading = false;
    mysteryReviewLoaded = false;
    mysteryReviewRequest = null;
    mysteryReviewFailed = false;
    mysteryBusy = false;
    $("mystery-case-details").open = false;
    ["mystery-case-title", "mystery-case-premise", "mystery-case-victim", "mystery-case-solution",
      "mystery-draft-heading", "mystery-draft-scene", "mystery-draft-recap", "mystery-draft-activity"].forEach(function (id) {
      $(id).textContent = "";
    });
    $("mystery-case-roles").replaceChildren();
    $("mystery-draft-choices").replaceChildren();
    $("mystery-draft-english").replaceChildren();
  }

  function renderMysteryReview() {
    var visible = Boolean(currentSession && currentSession.mystery_mode && !currentSession.ended);
    $("mystery-review").classList.toggle("hidden", !visible);
    if (!visible) return;
    renderStageTracker(currentSession);
    $("mystery-review-status").textContent = [mysteryError, mysteryActionError].filter(Boolean).join(" ") ||
      (mysteryLoading && !mysteryReviewLoaded ? "Checking the private review..." : "");
    $("mystery-case-controls").classList.toggle("hidden", Boolean(mysteryCase && mysteryCase.approved));
    $("mystery-generate-case").disabled = mysteryBusy || !mysteryReviewLoaded || mysteryReviewFailed || Boolean(mysteryDraft);
    $("mystery-generate-case").textContent = mysteryBusy && mysteryError === "Creating the private case..." ?
      "Preparing mystery case..." : mysteryCase ? "Generate a different case" : "Generate mystery case";
    $("mystery-case-details").classList.toggle("hidden", !mysteryCase);
    $("mystery-approve-case").classList.toggle("hidden", !mysteryCase || mysteryCase.approved);
    $("mystery-approve-case").disabled = mysteryBusy || mysteryLoading || Boolean(mysteryError || (mysteryCase && mysteryCase.stale));
    var canCreateOpening = Boolean(mysteryCase && mysteryCase.approved && !mysteryCase.stale &&
      !currentSession.generated_story && !currentSession.started && !mysteryDraft);
    $("mystery-generate-opening").classList.toggle("hidden", !canCreateOpening);
    $("mystery-generate-opening").disabled = mysteryBusy || mysteryLoading || Boolean(mysteryError);
    if (mysteryCase) {
      var plan = mysteryCase.plan;
      $("mystery-case-title").textContent = plan.title;
      $("mystery-case-premise").textContent = plan.premise;
      $("mystery-case-victim").textContent = plan.victim ?
        "Non-player victim: " + plan.victim.name + " — " + plan.victim.description : "";
      $("mystery-case-victim").classList.toggle("hidden", !plan.victim);
      $("mystery-case-solution").textContent = plan.solution;
      var roles = $("mystery-case-roles");
      roles.replaceChildren();
      plan.roles.forEach(function (role, slot) {
        var player = participantStatuses.find(function (item) { return item.slot === slot; });
        var item = document.createElement("p");
        item.textContent = (player ? player.label : "Player " + (slot + 1)) + " — " + role.role +
          (role.is_villain ? " (secretly responsible)" : "") + ". Secret: " + role.secret + " Clue: " + role.clue;
        roles.appendChild(item);
      });
    }
    $("mystery-draft").classList.toggle("hidden", !mysteryDraft);
    if (!mysteryDraft) return;
    var chapter = mysteryDraft.chapter;
    $("mystery-draft-heading").textContent = "Chapter " + mysteryDraft.chapter_number + ": " + chapter.title;
    $("mystery-draft-scene").textContent = chapter.scene;
    $("mystery-draft-recap").textContent = chapter.recap ? "Recap players will see: " + chapter.recap : "";
    $("mystery-draft-recap").classList.toggle("hidden", !chapter.recap);
    $("mystery-draft-activity").textContent = chapter.activity;
    var choices = $("mystery-draft-choices");
    choices.replaceChildren();
    chapter.choices.forEach(function (choice) {
      var item = document.createElement("li");
      item.textContent = choice;
      choices.appendChild(item);
    });
    var english = $("mystery-draft-english");
    english.replaceChildren();
    english.classList.toggle("hidden", !chapter.english);
    if (chapter.english) {
      var translation = document.createElement("p");
      translation.textContent = "English translation: " + chapter.english.title + " — " +
        chapter.english.sentences.map(function (sentence) { return sentence.translation; }).join(" ") +
        (chapter.english.recap ? " Recap: " + chapter.english.recap : "") +
        " Discussion: " + chapter.english.activity + " Choices: " + chapter.english.choices.join(" / ");
      english.appendChild(translation);
    }
    $("mystery-approve-draft").disabled = mysteryBusy || mysteryLoading || Boolean(mysteryError) || !mysteryImageReady;
    $("mystery-reject-draft").disabled = mysteryBusy || mysteryLoading;
  }

  async function loadMysteryImage() {
    if (!currentSession || !mysteryDraft) return;
    var sessionId = currentSession.id;
    var revision = mysteryDraft.revision;
    clearMysteryImage();
    mysteryImageRevision = revision;
    $("mystery-image-status").textContent = "Loading the private illustration...";
    $("mystery-retry-image").classList.add("hidden");
    renderMysteryReview();
    try {
      var result = await client.functions.invoke("story-ai", {
        body: { action: "mystery_review_image", session_id: sessionId, revision: revision }
      });
      if (result.error) throw new Error(await window.StoryBridge.edgeErrorMessage(result.error));
      if (!(result.data instanceof Blob) || result.data.type !== "application/octet-stream") {
        throw new Error("Invalid illustration response.");
      }
      if (!currentSession || currentSession.id !== sessionId || !mysteryDraft || mysteryDraft.revision !== revision) return;
      mysteryImageUrl = URL.createObjectURL(new Blob([result.data], { type: "image/jpeg" }));
      var image = $("mystery-draft-image");
      image.onload = function () {
        if (mysteryImageRevision !== revision) return;
        mysteryImageReady = true;
        image.classList.remove("hidden");
        $("mystery-image-status").textContent = "";
        renderMysteryReview();
      };
      image.onerror = function () {
        if (mysteryImageRevision !== revision) return;
        clearMysteryImage();
        mysteryImageRevision = revision;
        $("mystery-image-status").textContent = "The illustration couldn't be displayed.";
        $("mystery-retry-image").classList.remove("hidden");
        renderMysteryReview();
      };
      image.src = mysteryImageUrl;
    } catch (error) {
      if (!currentSession || currentSession.id !== sessionId || !mysteryDraft || mysteryDraft.revision !== revision) return;
      $("mystery-image-status").textContent = "Couldn't load the illustration: " + (error.message || "Connection failed.");
      $("mystery-retry-image").classList.remove("hidden");
      renderMysteryReview();
    }
  }

  async function refreshMysteryReview(sessionId) {
    if (!currentSession || currentSession.id !== sessionId || !currentSession.mystery_mode ||
        currentSession.ended || mysteryLoading || mysteryBusy) return;
    mysteryLoading = true;
    renderMysteryReview();
    try {
      mysteryReviewRequest = Promise.all([
        client.rpc("host_get_story_mystery_case", { p_session_id: sessionId }),
        client.rpc("host_get_story_mystery_draft", { p_session_id: sessionId })
      ]);
      var results = await mysteryReviewRequest;
      if (!currentSession || currentSession.id !== sessionId) return;
      if (results[0].error) throw results[0].error;
      if (results[1].error) throw results[1].error;
      var caseData = results[0].data;
      var draftData = results[1].data;
      if (caseData && (!caseData.plan || !Array.isArray(caseData.plan.roles) ||
          (caseData.plan.victim != null &&
            (typeof caseData.plan.victim !== "object" || typeof caseData.plan.victim.name !== "string" ||
             !caseData.plan.victim.name.trim() || typeof caseData.plan.victim.description !== "string" ||
             !caseData.plan.victim.description.trim())) ||
          typeof caseData.revision !== "string" || typeof caseData.approved !== "boolean")) {
        throw new Error("Invalid case response.");
      }
      if (draftData && (!draftData.chapter || typeof draftData.revision !== "string" ||
          typeof draftData.chapter.title !== "string" || typeof draftData.chapter.scene !== "string" ||
          typeof draftData.chapter.activity !== "string" || !Array.isArray(draftData.chapter.choices) ||
          (draftData.chapter.english && (!Array.isArray(draftData.chapter.english.sentences) ||
            !Array.isArray(draftData.chapter.english.choices))))) {
        throw new Error("Invalid chapter review response.");
      }
      mysteryCase = caseData;
      mysteryDraft = draftData;
      mysteryReviewLoaded = true;
      mysteryReviewFailed = false;
      mysteryError = caseData && caseData.stale ? (caseData.approved ?
        "The approved case no longer matches this adventure. Start a new adventure." :
        "The adventure changed. Generate and review a new case.") : "";
      if (!draftData && mysteryImageRevision) clearMysteryImage();
      if (draftData && mysteryImageRevision !== draftData.revision) loadMysteryImage();
    } catch (error) {
      if (currentSession && currentSession.id === sessionId) {
        mysteryReviewFailed = true;
        mysteryError = "Couldn't load the private review: " + (error.message || "Connection failed.");
      }
    } finally {
      if (currentSession && currentSession.id === sessionId) {
        mysteryLoading = false;
        mysteryReviewRequest = null;
        renderMysteryReview();
      }
    }
  }

  async function generateMysteryCase() {
    if (!currentSession || mysteryBusy || !mysteryReviewLoaded || mysteryReviewFailed) return;
    var sessionId = currentSession.id;
    mysteryBusy = true;
    mysteryActionError = "";
    mysteryError = "Creating the private case...";
    renderMysteryReview();
    var failure = "";
    try {
      if (mysteryReviewRequest) {
        await mysteryReviewRequest;
        if (!currentSession || currentSession.id !== sessionId || currentSession.ended) return;
        if (mysteryReviewFailed) throw new Error("The private review couldn't be refreshed. Please try again.");
        if (mysteryDraft || (mysteryCase && mysteryCase.approved)) {
          throw new Error("The mystery review changed. Check it before preparing another case.");
        }
        mysteryError = "Creating the private case...";
        renderMysteryReview();
      }
      var result = await client.functions.invoke("story-ai", { body: {
        action: "prepare_mystery", session_id: sessionId, player_villain: true
      } });
      if (result.error) throw new Error(await window.StoryBridge.edgeErrorMessage(result.error));
      if (!result.data || typeof result.data.revision !== "string") throw new Error("Invalid case confirmation.");
      mysteryError = "";
    } catch (error) {
      failure = "Couldn't prepare the case: " + (error.message || "Connection failed.");
    } finally {
      if (currentSession && currentSession.id === sessionId) {
        mysteryBusy = false;
        if (failure) {
          if (mysteryError === "Creating the private case...") mysteryError = "";
          mysteryActionError = failure;
          renderMysteryReview();
        }
        await refreshMysteryReview(sessionId);
      }
    }
  }

  async function approveMysteryCase() {
    if (!currentSession || !mysteryCase || mysteryBusy || mysteryError) return;
    var sessionId = currentSession.id;
    mysteryBusy = true;
    mysteryActionError = "";
    renderMysteryReview();
    var failure = "";
    try {
      var result = await client.rpc("host_approve_story_mystery_case", {
        p_session_id: sessionId, p_revision: mysteryCase.revision
      });
      if (result.error) throw result.error;
      if (result.data !== true) throw new Error("Invalid approval confirmation.");
      mysteryError = "";
    } catch (error) {
      failure = "Couldn't approve the case: " + (error.message || "Connection failed.");
    } finally {
      if (currentSession && currentSession.id === sessionId) {
        mysteryBusy = false;
        if (failure) { mysteryActionError = failure; renderMysteryReview(); }
        await refreshMysteryReview(sessionId);
      }
    }
  }

  async function generateMysteryOpening() {
    if (!currentSession || !mysteryCase || !mysteryCase.approved || mysteryBusy) return;
    var sessionId = currentSession.id;
    mysteryBusy = true;
    mysteryActionError = "";
    mysteryError = "Creating the opening chapter and illustration...";
    renderMysteryReview();
    var failure = "";
    try {
      var result = await client.functions.invoke("story-ai", {
        body: { action: "prepare_mystery_opening", session_id: sessionId }
      });
      if (result.error) throw new Error(await window.StoryBridge.edgeErrorMessage(result.error));
      if (!result.data || typeof result.data.revision !== "string") throw new Error("Invalid opening confirmation.");
      mysteryError = "";
      await pollSession();
    } catch (error) {
      failure = "Couldn't prepare the opening: " + (error.message || "Connection failed.");
    } finally {
      if (currentSession && currentSession.id === sessionId) {
        mysteryBusy = false;
        if (failure) {
          if (mysteryError === "Creating the opening chapter and illustration...") mysteryError = "";
          mysteryActionError = failure;
          renderMysteryReview();
        }
        await refreshMysteryReview(sessionId);
      }
    }
  }

  async function decideMysteryDraft(approve) {
    if (!currentSession || !mysteryDraft || mysteryBusy ||
        (approve && (mysteryError || !mysteryImageReady))) return;
    var sessionId = currentSession.id;
    mysteryBusy = true;
    mysteryActionError = "";
    renderMysteryReview();
    var failure = "";
    try {
      var result = await client.rpc("host_decide_story_mystery_draft", {
        p_session_id: sessionId, p_revision: mysteryDraft.revision, p_approve: approve
      });
      if (result.error) throw result.error;
      if (!result.data || result.data.mystery_review_pending !== false) throw new Error("Invalid review confirmation.");
      mysteryError = "";
      if (!await pollSession()) throw new Error("The decision was saved, but the latest adventure couldn't be refreshed.");
      setMessage("studio-message", approve ? "The reviewed chapter is published." : "The chapter was rejected. Generate a replacement.", true);
    } catch (error) {
      failure = "Couldn't confirm the chapter decision: " + (error.message || "Connection failed.");
    } finally {
      if (currentSession && currentSession.id === sessionId) {
        mysteryBusy = false;
        if (failure) { mysteryActionError = failure; renderMysteryReview(); }
        await refreshMysteryReview(sessionId);
      }
    }
  }

  function renderStoryPlan() {
    var visible = Boolean(currentSession && currentSession.story_plan_required && !currentSession.ended);
    $("story-plan-review").classList.toggle("hidden", !visible);
    if (!visible) return;
    renderStageTracker(currentSession);
    var pending = !currentSession.generated_story && !currentSession.started;
    var ready = !currentSession.character_setup || currentSession.characters_locked || charactersReady();
    $("story-plan-status").textContent = storyPlanStatus || (!storyPlanLoaded ? "Loading the private plan..." :
      !ready ? "Wait for every player to save a character." :
      storyPlan && storyPlan.stale ? "The adventure changed. Generate a new plan." :
      storyPlan && storyPlan.approved ? "Plan approved." : "");
    $("story-plan-label").classList.toggle("hidden", !storyPlan);
    $("story-plan-text").classList.toggle("hidden", !storyPlan);
    $("story-plan-text").disabled = storyPlanBusy || !pending || Boolean(storyPlan && storyPlan.approved);
    $("story-plan-refresh").disabled = storyPlanBusy;
    $("story-plan-generate").classList.toggle("hidden", !pending || Boolean(storyPlan && storyPlan.approved && !storyPlan.stale));
    $("story-plan-generate").disabled = storyPlanBusy || !storyPlanLoaded || !ready;
    $("story-plan-generate").textContent = storyPlan ? "Generate a different plan" : "Generate story plan";
    $("story-plan-save").classList.toggle("hidden", !pending || !storyPlan || Boolean(storyPlan && storyPlan.approved));
    $("story-plan-save").disabled = storyPlanBusy || !storyPlanLoaded || !storyPlanDirty || Boolean(storyPlan && storyPlan.stale);
    $("story-plan-approve").classList.toggle("hidden", !pending || !storyPlan || Boolean(storyPlan && storyPlan.approved));
    $("story-plan-approve").disabled = storyPlanBusy || !storyPlanLoaded || storyPlanDirty || Boolean(storyPlan && storyPlan.stale);
    $("story-plan-opening").classList.toggle("hidden", !pending || !storyPlan || !storyPlan.approved || storyPlan.stale);
    $("story-plan-opening").disabled = storyPlanBusy || !storyPlanLoaded || storyOpeningUncertain;
    $("story-plan-unlock-characters").classList.toggle("hidden", !pending || !currentSession.character_setup ||
      !currentSession.characters_locked);
    $("story-plan-unlock-characters").disabled = storyPlanBusy;
  }

  async function refreshStoryPlan(sessionId) {
    if (!currentSession || currentSession.id !== sessionId || !currentSession.story_plan_required || storyPlanBusy) return;
    try {
      var result = await client.rpc("host_get_story_plan", { p_session_id: sessionId });
      if (result.error) throw result.error;
      if (!currentSession || currentSession.id !== sessionId) return;
      if (result.data && (typeof result.data.plan !== "string" || typeof result.data.revision !== "string" ||
          typeof result.data.approved !== "boolean" || typeof result.data.stale !== "boolean")) {
        throw new Error("Invalid story plan response.");
      }
      storyPlan = result.data;
      storyPlanLoaded = true;
      storyPlanDirty = false;
      $("story-plan-text").value = storyPlan ? storyPlan.plan : "";
    } catch (error) {
      storyPlanLoaded = false;
      storyPlanStatus = "Couldn't load the private plan: " + (error.message || "Connection failed.");
    }
    renderStoryPlan();
  }

  async function prepareStoryPlan(saveEdit) {
    if (!currentSession || storyPlanBusy || !storyPlanLoaded ||
        (saveEdit && (!storyPlan || !storyPlanDirty || storyPlan.stale))) return;
    if (!saveEdit && storyPlanDirty && !window.confirm("Discard your unsaved edits and generate a different plan?")) return;
    var sessionId = currentSession.id;
    storyPlanBusy = true;
    storyPlanStatus = saveEdit ? "Checking and saving your edits..." : "Creating the private plan...";
    renderStoryPlan();
    var succeeded = false;
    try {
      if (!saveEdit && currentSession.character_setup && !currentSession.characters_locked) {
        if (!charactersReady()) throw new Error("Wait for every player to save a character.");
        var locked = await client.rpc("parent_lock_characters", { p_session_id: sessionId });
        if (locked.error) throw locked.error;
        if (!locked.data || typeof locked.data.revision !== "string") throw new Error("Invalid character confirmation.");
        characterWriteVersion += 1;
        if (!await pollSession()) throw new Error("Characters were locked, but the adventure couldn't be refreshed.");
      }
      var body = { action: "prepare_story_plan", session_id: sessionId };
      if (storyPlan) body.revision = storyPlan.revision;
      if (saveEdit) body.plan = $("story-plan-text").value;
      var result = await client.functions.invoke("story-ai", { body: body });
      if (result.error) throw new Error(await window.StoryBridge.edgeErrorMessage(result.error));
      if (!result.data || typeof result.data.revision !== "string") throw new Error("Invalid plan save confirmation.");
      storyPlanStatus = saveEdit ? "Your edits were saved." : "Review the plan before approving it.";
      succeeded = true;
    } catch (error) {
      storyPlanStatus = "Couldn't prepare the plan: " + (error.message || "Connection failed.");
      if (saveEdit) storyPlanStatus += " The save may have completed; refresh the plan to check before retrying.";
    } finally {
      if (currentSession && currentSession.id === sessionId) {
        storyPlanBusy = false;
        if (succeeded || !saveEdit) await refreshStoryPlan(sessionId);
        else renderStoryPlan();
      }
    }
  }

  async function approveStoryPlan() {
    if (!currentSession || !storyPlan || !storyPlanLoaded || storyPlanBusy || storyPlanDirty || storyPlan.stale) return;
    var sessionId = currentSession.id;
    storyPlanBusy = true;
    storyPlanStatus = "Approving the plan...";
    renderStoryPlan();
    try {
      var result = await client.rpc("host_approve_story_plan", {
        p_session_id: sessionId, p_revision: storyPlan.revision
      });
      if (result.error) throw result.error;
      if (result.data !== true) throw new Error("Invalid approval confirmation.");
      storyPlanStatus = "Plan approved. Create the opening when ready.";
    } catch (error) {
      storyPlanStatus = "Couldn't approve the plan: " + (error.message || "Connection failed.");
    } finally {
      if (currentSession && currentSession.id === sessionId) {
        storyPlanBusy = false;
        await refreshStoryPlan(sessionId);
      }
    }
  }

  async function unlockPlanCharacters() {
    if (!currentSession || storyPlanBusy || !currentSession.characters_locked) return;
    if (!window.confirm("Edit characters? The current story plan will be cleared.")) return;
    var sessionId = currentSession.id;
    storyPlanBusy = true;
    renderStoryPlan();
    try {
      var result = await client.rpc("parent_unlock_characters", {
        p_session_id: sessionId, p_revision: currentSession.characters_revision
      });
      if (result.error) throw result.error;
      characterWriteVersion += 1;
      if (!await pollSession()) throw new Error("Characters were unlocked, but the adventure couldn't be refreshed.");
      storyPlanStatus = "Characters can now be edited.";
    } catch (error) {
      storyPlanStatus = "Couldn't unlock characters: " + (error.message || "Connection failed.");
    } finally {
      if (currentSession && currentSession.id === sessionId) {
        storyPlanBusy = false;
        await refreshStoryPlan(sessionId);
      }
    }
  }

  async function createPlannedOpening() {
    if (!currentSession || !storyPlan || !storyPlanLoaded || !storyPlan.approved || storyPlan.stale ||
        storyPlanBusy || storyOpeningUncertain || currentSession.generated_story || currentSession.started) return;
    var sessionId = currentSession.id;
    var generated = null;
    var saveAttempted = false;
    storyPlanBusy = true;
    storyPlanStatus = "Creating the opening story and illustration...";
    renderStoryPlan();
    try {
      if (participantStatuses.length !== Number(currentSession.participant_count)) {
        throw new Error("The player details couldn't be loaded. Refresh and try again.");
      }
      var participants = participantStatuses.map(function (player, slot) {
        if (currentSession.character_setup) {
          if (!player.character_name || !player.character_strength || !player.character_item) {
            throw new Error("The saved character details couldn't be loaded.");
          }
          return { name: player.character_name, gender: player.gender,
            strength: player.character_strength, item: player.character_item };
        }
        return { name: slot === 0 && player.label === "Child 1" ? currentSession.hero : player.label,
          gender: player.gender };
      });
      var values = {
        hero: participants[0].name, hero_gender: participants[0].gender, participants: participants,
        concept: currentSession.concept, audience: currentSession.audience, difficulty: currentSession.difficulty || "medium",
        story_language: currentSession.story_language || "en", tone: currentSession.tone,
        chapter_count: Number(currentSession.chapter_count), personalized_ending: currentSession.personalized_ending
      };
      generated = await generateStory(values, sessionId);
      if (!currentSession || currentSession.id !== sessionId || currentSession.ended || endingSession) {
        await removeImages(imagePaths(generated), sessionId);
        return;
      }
      var opening = currentSession.character_setup ?
        Object.assign({}, generated, { _character_revision: currentSession.characters_revision }) : generated;
      saveAttempted = true;
      var saved = await client.from("adventure_sessions").update({ generated_story: opening })
        .eq("id", sessionId).eq("started", false).is("generated_story", null).select("*").single();
      if (saved.error) throw saved.error;
      if (!saved.data) throw new Error("The server returned no story confirmation.");
      if (!currentSession || currentSession.id !== sessionId) return;
      characterWriteVersion += 1;
      storyPlanStatus = "The opening story is ready.";
      showSession(saved.data);
      loadActiveSessions();
    } catch (error) {
      storyPlanStatus = "Couldn't create the opening: " + (error.message || "Connection failed.");
      if (generated && saveAttempted) {
        storyOpeningUncertain = true;
        if (await pollSession()) {
          storyOpeningUncertain = false;
          if (currentSession && currentSession.id === sessionId && currentSession.generated_story) {
            storyPlanStatus = "An opening is saved. Check the current story before continuing.";
          } else {
            storyPlanStatus += " No opening was found; you can retry.";
          }
        } else {
          storyPlanStatus += " The save could not be checked. Refresh the plan before retrying.";
        }
      } else if (generated) {
        try {
          await removeImages(imagePaths(generated), sessionId);
        } catch (cleanupError) {
          storyPlanStatus += " An unused illustration may remain: " + (cleanupError.message || "Connection failed.");
        }
      }
    } finally {
      if (currentSession && currentSession.id === sessionId) {
        storyPlanBusy = false;
        renderStoryPlan();
      }
    }
  }

  function charactersReady() {
    return Boolean(currentSession && !readinessError &&
      participantStatuses.length === Number(currentSession.participant_count) &&
      participantStatuses.every(function (player) {
        return player.character_name && player.character_strength && player.character_item;
      }));
  }

  function renderCharacterReview() {
    var pending = Boolean(currentSession && currentSession.character_setup && !currentSession.generated_story &&
      !currentSession.ended);
    var available = Boolean(currentSession && currentSession.character_setup && !currentSession.ended);
    $("character-review").classList.toggle("hidden", !available);
    if (!available) return;
    $("character-review-help").textContent = currentSession.story_plan_required ?
      "Characters appear here as players save them. Once everyone is ready, prepare and approve the private story plan." :
      "Characters appear here as players save them. The opening is created automatically once everyone has saved.";
    var list = $("character-review-list");
    list.replaceChildren();
    participantStatuses.forEach(function (player) {
      var line = document.createElement("p");
      line.textContent = player.label + ": " + (player.character_name ?
        player.character_name + " — " + (player.gender === "girl" ? "Girl / woman" : "Boy / man") +
          "; strength: " + player.character_strength + "; item: " + player.character_item :
        "Waiting for a character");
      list.appendChild(line);
    });
    $("character-host-entry").classList.toggle("hidden", !pending || Boolean(currentSession.characters_locked));
    var select = $("character-player");
    var optionsKey = participantStatuses.map(function (player) { return player.slot + ":" + player.label; }).join("|");
    if (select.dataset.optionsKey !== optionsKey) {
      var selected = select.value;
      select.replaceChildren();
      participantStatuses.forEach(function (player) {
        var option = document.createElement("option");
        option.value = String(player.slot);
        option.textContent = player.label;
        select.appendChild(option);
      });
      if (Array.from(select.options).some(function (option) { return option.value === selected; })) select.value = selected;
      select.dataset.optionsKey = optionsKey;
    }
    renderSelectedCharacterPlayer();
    $("character-review-status").textContent = characterStatus;
    $("gm-save-character").disabled = characterBusy || Boolean(currentSession.characters_locked);
    $("retry-character-generation").classList.toggle("hidden", !pending || !characterGenerationFailed);
    $("retry-character-generation").disabled = characterBusy || Boolean(currentSession.characters_locked) || !charactersReady();
  }

  function renderSelectedCharacterPlayer() {
    var selected = $("character-player").value;
    var player = participantStatuses.find(function (item) { return String(item.slot) === selected; });
    $("character-player-selected").textContent = player ? "Selected player: " + player.label : "";
  }

  function maybeCreateOpening() {
    if (!currentSession || currentSession.story_plan_required || !currentSession.character_setup || currentSession.generated_story ||
        currentSession.started || currentSession.ended || currentSession.characters_locked ||
        endingSession || updatingStory || characterBusy || characterGenerationFailed || !charactersReady()) return;
    createCharacterOpening();
  }

  function retryCharacterGeneration() {
    if (!charactersReady() || characterBusy || !currentSession || currentSession.characters_locked) return;
    characterGenerationFailed = false;
    maybeCreateOpening();
  }

  async function saveGameMasterCharacter() {
    if (!currentSession || characterBusy) return;
    var sessionId = currentSession.id;
    characterBusy = true;
    characterStatus = "Saving character...";
    renderCharacterReview();
    try {
      var result = await client.rpc("parent_save_character", {
        p_session_id: sessionId, p_slot: Number($("character-player").value),
        p_name: $("gm-character-name").value, p_gender: $("gm-character-gender").value,
        p_strength: $("gm-character-strength").value, p_item: $("gm-character-item").value
      });
      if (result.error) throw result.error;
      if (!result.data || result.data.saved !== true) throw new Error("Invalid save confirmation.");
      characterStatus = characterGenerationFailed ? "Character saved. Retry creating the opening when ready." : "Character saved.";
      await refreshParticipantReadiness(sessionId);
    } catch (error) {
      characterStatus = "Couldn't save the character: " + (error.message || "Connection failed.");
    } finally {
      characterBusy = false;
      renderCharacterReview();
      renderStoryPlan();
      renderStageTracker(currentSession);
      maybeCreateOpening();
    }
  }

  async function createCharacterOpening() {
    if (!currentSession || characterBusy || currentSession.generated_story) return;
    var sessionId = currentSession.id;
    var locked = false;
    var revision = "";
    var generated = null;
    var saveAttempted = false;
    characterBusy = true;
    characterStatus = "Creating the opening story and illustration...";
    renderCharacterReview();
    try {
      var result = await client.rpc("parent_lock_characters", { p_session_id: sessionId });
      if (result.error) throw result.error;
      locked = true;
      characterWriteVersion += 1;
      var participants = result.data && result.data.participants;
      revision = result.data && result.data.revision;
      if (!Array.isArray(participants) || participants.length !== Number(currentSession.participant_count) ||
          typeof revision !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(revision)) {
        throw new Error("Invalid character setup response.");
      }
      var values = {
        hero: participants[0].name, hero_gender: participants[0].gender, participants: participants,
        concept: currentSession.concept, audience: currentSession.audience, difficulty: currentSession.difficulty || "medium",
        story_language: currentSession.story_language || "en", tone: currentSession.tone,
        chapter_count: Number(currentSession.chapter_count), personalized_ending: currentSession.personalized_ending
      };
      generated = await generateStory(values, sessionId);
      var openingStory = Object.assign({}, generated, { _character_revision: revision });
      saveAttempted = true;
      var saved = await client.from("adventure_sessions").update({ generated_story: openingStory })
        .eq("id", sessionId).select("*").single();
      if (saved.error) throw saved.error;
      if (!saved.data) throw new Error("The server returned no story confirmation.");
      if (!currentSession || currentSession.id !== sessionId) return;
      characterWriteVersion += 1;
      showSession(saved.data);
      loadActiveSessions();
      characterStatus = "";
      setMessage("studio-message", "The opening story is ready.", true);
    } catch (error) {
      var message = "Couldn't create the opening story: " + (error.message || "Connection failed.");
      if (saveAttempted) {
        try {
          var latest = await client.from("adventure_sessions").select("*").eq("id", sessionId).single();
          if (latest.error || !latest.data) throw latest.error || new Error("No adventure returned.");
          if (latest.data.generated_story) {
            if (currentSession && currentSession.id === sessionId) {
              characterWriteVersion += 1;
              showSession(latest.data);
              loadActiveSessions();
              characterStatus = "";
              setMessage("studio-message", "The opening story was saved and is ready.", true);
            }
            return;
          }
        } catch (checkError) {
          characterGenerationFailed = true;
          characterStatus = message + " The save could not be checked; check the adventure before retrying. " +
            (checkError.message || "Connection failed.");
          return;
        }
      }
      if (generated) message += " The generated illustration may remain in storage.";
      if (locked && revision) {
        try {
          var unlocked = await client.rpc("parent_unlock_characters", { p_session_id: sessionId, p_revision: revision });
          if (unlocked.error) throw unlocked.error;
        } catch (unlockError) {
          message += " Character setup couldn't be reopened. Check the saved adventure before retrying: " + unlockError.message;
        }
      } else if (locked) message += " Character setup may still be locked; check the saved adventure.";
      characterStatus = message;
      characterGenerationFailed = true;
    } finally {
      characterBusy = false;
      renderCharacterReview();
    }
  }

  function renderStoryTwist() {
    var available = Boolean(currentSession && currentSession.started && !currentSession.ended &&
      Number(currentSession.chapter) < window.StoryBridge.chapterCount(currentSession) - 1);
    var key = currentSession ? currentSession.id + ":" + currentSession.chapter : null;
    if (twistChapter !== key) {
      twistChapter = key;
      twistVersion++;
      twistCandidate = "";
      twistApplied = "";
      twistStatus = "";
      twistLoaded = false;
      twistLoadFailed = false;
      twistDirty = false;
      twistSaveUncertain = false;
      $("story-instruction").value = "";
    }
    var locked = Boolean(currentSession && (window.StoryBridge.chapterGenerating(currentSession) ||
      currentSession.mystery_review_pending));
    var disabled = !available || !twistLoaded || twistBusy || choiceBusy || locked;
    $("story-twist").classList.toggle("hidden", !available);
    $("story-twist-candidate").textContent = twistCandidate ? "Suggestion: " + twistCandidate : "";
    $("story-twist-applied").textContent = twistApplied ?
      (twistSaveUncertain ? "Last confirmed idea (check the current save): " : "Saved for the next chapter: ") +
        twistApplied : "";
    $("story-twist-status").textContent = twistStatus ||
      (locked ? "The next chapter is being created or reviewed; its guidance cannot be changed." : "");
    $("story-instruction").disabled = disabled;
    $("save-story-instruction").disabled = disabled || !twistDirty || !$("story-instruction").value.trim();
    $("suggest-twist").disabled = disabled;
    $("apply-twist").classList.toggle("hidden", !twistCandidate);
    $("dismiss-twist").classList.toggle("hidden", !twistCandidate);
    $("apply-twist").disabled = disabled;
    $("dismiss-twist").disabled = twistBusy;
    $("remove-twist").disabled = disabled || !twistApplied;
    $("retry-story-instruction").classList.toggle("hidden", !twistLoadFailed);
    $("retry-story-instruction").disabled = twistBusy;
    if (available && !twistLoaded && !twistLoadFailed && !twistBusy) loadStoryTwist();
  }

  function sameTwistMoment(key, version) {
    return Boolean(currentSession && key === currentSession.id + ":" + currentSession.chapter &&
      version === twistVersion);
  }

  async function loadStoryTwist() {
    if (!currentSession || twistBusy) return;
    var key = currentSession.id + ":" + currentSession.chapter;
    var version = twistVersion;
    var chapter = Number(currentSession.chapter);
    twistBusy = true;
    twistLoadFailed = false;
    twistStatus = "Checking saved guidance...";
    renderStoryTwist();
    try {
      var result = await client.rpc("parent_get_story_twist", {
        p_session_id: currentSession.id, p_chapter: chapter
      });
      if (result.error) throw result.error;
      if (!sameTwistMoment(key, version)) return;
      if (!result.data || Number(result.data.chapter) !== chapter ||
          (result.data.suggestion !== null && (typeof result.data.suggestion !== "string" ||
            !result.data.suggestion.trim() || result.data.suggestion.length > 500))) {
        throw new Error("The server returned an invalid confirmation.");
      }
      twistApplied = result.data.suggestion || "";
      if (!twistDirty) $("story-instruction").value = twistApplied;
      twistDirty = $("story-instruction").value.trim() !== twistApplied;
      twistLoaded = true;
      twistSaveUncertain = false;
      twistStatus = twistDirty ? "Your draft has not been saved." : "";
    } catch (error) {
      if (sameTwistMoment(key, version)) {
        twistLoaded = false;
        twistLoadFailed = true;
        twistStatus = "Couldn't check saved guidance: " + (error.message || "Connection failed.") +
          " Check it before making a choice.";
      }
    } finally {
      twistBusy = false;
      renderStoryTwist();
    }
  }

  async function suggestStoryTwist() {
    if (!currentSession || !twistLoaded || twistBusy || choiceBusy ||
        window.StoryBridge.chapterGenerating(currentSession) || currentSession.mystery_review_pending) return;
    var key = currentSession.id + ":" + currentSession.chapter;
    var version = twistVersion;
    twistBusy = true;
    twistStatus = "Creating a private suggestion...";
    renderStoryTwist();
    try {
      var result = await client.functions.invoke("story-ai", {
        body: { action: "suggest_twist", token: childToken }
      });
      if (result.error) throw new Error(await window.StoryBridge.edgeErrorMessage(result.error));
      if (!sameTwistMoment(key, version)) return;
      if (!result.data || Number(result.data.chapter) !== Number(currentSession.chapter) ||
          typeof result.data.suggestion !== "string" || !result.data.suggestion.trim() ||
          result.data.suggestion.length > 500) throw new Error("The AI returned an invalid suggestion.");
      twistCandidate = result.data.suggestion;
      twistStatus = "The suggestion is not saved. Edit it and save it if you want to use it.";
    } catch (error) {
      if (sameTwistMoment(key, version)) {
        twistStatus = "Couldn't suggest a twist: " + (error.message || "Connection failed.");
      }
    } finally {
      twistBusy = false;
      renderStoryTwist();
    }
  }

  function editStorySuggestion() {
    if (!twistCandidate || !twistLoaded || twistBusy || choiceBusy) return;
    if (twistDirty && !window.confirm("Replace your unsaved draft with this suggestion?")) return;
    $("story-instruction").value = twistCandidate;
    twistCandidate = "";
    twistDirty = $("story-instruction").value.trim() !== twistApplied;
    twistStatus = twistDirty ? "Edit the suggestion if you wish, then save it." : "This idea is already saved.";
    renderStoryTwist();
    $("story-instruction").focus();
  }

  function editStoryInstruction() {
    twistDirty = $("story-instruction").value.trim() !== twistApplied;
    twistStatus = twistDirty ? "Your draft has not been saved." : "";
    renderStoryTwist();
  }

  async function setStoryTwist(suggestion) {
    if (!currentSession || !twistLoaded || twistBusy || choiceBusy ||
        window.StoryBridge.chapterGenerating(currentSession) || currentSession.mystery_review_pending) return;
    if (suggestion !== null) {
      suggestion = suggestion.trim();
      if (!suggestion || suggestion.length > 500) {
        twistStatus = "Enter an idea of up to 500 characters, or clear the saved idea.";
        renderStoryTwist();
        return;
      }
    }
    var key = currentSession.id + ":" + currentSession.chapter;
    var version = twistVersion;
    var sessionId = currentSession.id;
    var chapter = Number(currentSession.chapter);
    var hadDraft = twistDirty;
    twistBusy = true;
    twistStatus = "Saving your guidance...";
    renderStoryTwist();
    try {
      var result = await client.rpc("parent_set_story_twist", {
        p_session_id: sessionId, p_chapter: chapter, p_suggestion: suggestion
      });
      if (result.error) throw result.error;
      if (!sameTwistMoment(key, version)) return;
      if (!result.data || Number(result.data.chapter) !== chapter ||
          result.data.applied !== Boolean(suggestion) ||
          (suggestion && result.data.suggestion !== suggestion)) {
        throw new Error("The server returned an invalid confirmation.");
      }
      twistApplied = suggestion || "";
      if (suggestion) {
        $("story-instruction").value = suggestion;
        twistCandidate = "";
      } else if (!hadDraft) {
        $("story-instruction").value = "";
      }
      twistDirty = $("story-instruction").value.trim() !== twistApplied;
      twistStatus = suggestion ? "Saved for the next chapter." :
        (twistDirty ? "Saved idea cleared. Your draft has not been saved." : "The saved idea was cleared.");
    } catch (error) {
      if (sameTwistMoment(key, version)) {
        twistLoaded = false;
        twistLoadFailed = true;
        twistSaveUncertain = true;
        twistStatus = "Couldn't confirm the save: " + (error.message || "Connection failed.") +
          " It may have succeeded. Check the saved idea before making a choice.";
      }
    } finally {
      twistBusy = false;
      renderStoryTwist();
    }
  }

  function discussionKey(sessionId, chapter) {
    return sessionId + ":" + chapter;
  }

  function renderDiscussionNotes(story) {
    var section = $("discussion-notes");
    section.classList.toggle("hidden", !currentSession);
    if (!currentSession) return;
    var chapter = Number(currentSession.chapter);
    var draft = discussionDrafts.get(discussionKey(currentSession.id, chapter));
    var value = draft ? draft.text : window.StoryBridge.discussionNote(currentSession, chapter);
    var input = $("discussion-note");
    if (input.value !== value) input.value = value;
    var awaitingCharacters = Boolean(currentSession.character_setup && !currentSession.generated_story && !currentSession.ended);
    input.disabled = Boolean(currentSession.ended_by_parent || endingSession || updatingStory || signingOut || choiceBusy || discussionBusy || awaitingCharacters);
    $("retry-discussion-note").classList.toggle("hidden", !discussionSaveError);
    $("discussion-note-status").textContent = discussionSaveError ||
      (discussionSavePromise || discussionDrafts.size ? "Saving notes. Wait for confirmation before choosing." :
        (chapter >= window.StoryBridge.chapterCount(currentSession) - 1 ?
          "Final chapter: notes are shared, but there is no next chapter to generate." :
          discussionSaveNotice) || (awaitingCharacters ? "Wait for the opening story before adding notes." :
          "Notes save automatically. Save confirmation appears here."));
  }

  async function saveDiscussionDrafts() {
    while (discussionDrafts.size) {
      var entry = discussionDrafts.entries().next().value;
      var key = entry[0];
      var draft = entry[1];
      var result;
      try {
        result = await client.rpc("parent_save_discussion_note", {
          p_session_id: draft.sessionId,
          p_chapter: draft.chapter,
          p_note: draft.text
        });
        if (result.error) throw result.error;
        if (!result.data || Number(result.data.chapter) !== draft.chapter ||
            !Number.isSafeInteger(Number(result.data.current_chapter))) {
          throw new Error("The server returned an invalid save confirmation.");
        }
      } catch (error) {
        discussionSaveError = "Notes not saved: " + (error.message || "Connection failed.") + " Retry before choosing.";
        return false;
      }
      if (currentSession && currentSession.id === draft.sessionId) {
        var savedNotes = Object.assign({}, currentSession.discussion_notes);
        if (draft.text.trim()) savedNotes[draft.chapter] = draft.text;
        else delete savedNotes[draft.chapter];
        currentSession.discussion_notes = savedNotes;
        discussionWriteVersion += 1;
      }
      if (discussionDrafts.get(key) === draft) discussionDrafts.delete(key);
      discussionSaveNotice = Number(result.data.current_chapter) > draft.chapter ?
        "An earlier chapter's note was saved after the story moved on; it can influence later chapters." :
        "Notes saved. Players can see them.";
    }
    return true;
  }

  function flushDiscussionNotes() {
    if (discussionSaveTimer !== null) {
      window.clearTimeout(discussionSaveTimer);
      discussionSaveTimer = null;
    }
    if (discussionSavePromise) return discussionSavePromise;
    if (!discussionDrafts.size) return Promise.resolve(true);
    discussionSaveError = "";
    discussionSavePromise = saveDiscussionDrafts().then(function (saved) {
      discussionSavePromise = null;
      if (currentSession) renderDiscussionNotes(currentSession);
      return saved;
    });
    if (currentSession) renderDiscussionNotes(currentSession);
    return discussionSavePromise;
  }

  function queueDiscussionNote() {
    if (!currentSession || $("discussion-note").disabled) return;
    var chapter = Number(currentSession.chapter);
    discussionDrafts.set(discussionKey(currentSession.id, chapter), {
      sessionId: currentSession.id,
      chapter: chapter,
      text: $("discussion-note").value
    });
    discussionSaveError = "";
    discussionSaveNotice = "";
    if (discussionSaveTimer !== null) window.clearTimeout(discussionSaveTimer);
    discussionSaveTimer = window.setTimeout(flushDiscussionNotes, 600);
    renderDiscussionNotes(currentSession);
  }

  function updateParticipantFields() {
    var multiple = $("player-mode").value === "multiple";
    var locked = Boolean(currentSession);
    setMessage("player-setup-message", "");
    $("child-count-field").classList.toggle("hidden", !multiple);
    $("child-count-input").disabled = locked || !multiple;
    $("child-count-input").required = multiple;
    $("player-mode").disabled = locked;
    $("character-setup").disabled = locked;
    renderParticipantNameFields(locked);
    var collapsed = locked || playersConfirmed;
    $("player-setup").classList.toggle("hidden", collapsed);
    $("player-summary").classList.toggle("hidden", !collapsed);
    $("edit-players").classList.toggle("hidden", locked);
    if (collapsed) updateParticipantSummary();
  }

  function updateParticipantSummary() {
    var count = $("player-mode").value === "single" ? 1 : Number($("child-count-input").value);
    var participants = childParticipants.length ?
      childParticipants.map(function (participant) {
        return { name: participant.label, gender: participant.gender };
      }) :
      participantValues.slice(0, count);
    if (currentSession && !participants.some(function (participant) { return participant.name; }) &&
        currentSession.hero) {
      participants = [{ name: currentSession.hero, gender: currentSession.hero_gender }];
    }
    var names = participants.filter(function (participant) {
      return participant.name;
    }).map(function (participant) {
      if (currentSession ? currentSession.character_setup : $("character-setup").value === "yes") return participant.name;
      var appearance = participant.gender === "boy" ?
        ($("story-audience").value === "adult" ? "man" : "boy") :
        ($("story-audience").value === "adult" ? "woman" : "girl");
      return participant.name + " (" + appearance + " illustrations)";
    });
    $("player-summary-title").textContent = currentSession ?
      "Players locked for this adventure" :
      (count === 1 ? "1 player confirmed" : count + " players confirmed");
    $("player-summary-names").textContent = names.join(", ") ||
      (currentSession ? "Player details are saved for this adventure." : "");
  }

  function confirmPlayers() {
    try {
      participantValues = getParticipants();
      playersConfirmed = true;
      updateParticipantFields();
      setMessage("studio-message", "Player details confirmed. Continue with the story settings.", true);
      $("concept").focus();
    } catch (error) {
      setMessage("player-setup-message", error.message);
      var firstNameInput = $("participant-name-0");
      if (firstNameInput) firstNameInput.focus();
    }
  }

  function renderParticipantNameFields(locked) {
    var container = $("participant-name-inputs");
    var count = $("player-mode").value === "single" ? 1 : Number($("child-count-input").value);
    var adultAudience = $("story-audience").value === "adult";
    var playersCreateCharacters = $("character-setup").value === "yes";
    container.replaceChildren();
    $("participant-names-note").textContent = currentSession ?
      "Player names, illustration choices, and links are set for this adventure. Start a new session to change them." :
      $("character-setup").value === "yes" ?
      "Enter a player name for each invitation. Characters are created after players join." :
      count === 1 ? "Enter a player name and choose how they should appear in illustrations." :
      "Enter a unique name and choose an illustration style for every player.";
    if (!Number.isSafeInteger(count) || count < 1 || count > maximumParticipants) return;
    while (participantValues.length < count) participantValues.push({ name: "", gender: "girl" });

    for (var index = 0; index < count; index += 1) {
      var row = document.createElement("div");
      row.className = "field-grid participant-entry";
      var nameField = document.createElement("div");
      if (playersCreateCharacters) nameField.className = "field-grid-full";
      var nameLabel = document.createElement("label");
      nameLabel.className = "field-label";
      nameLabel.htmlFor = "participant-name-" + index;
      nameLabel.textContent = $("character-setup").value === "yes" ?
        (count === 1 ? "Player name" : "Player " + (index + 1) + " name") :
        count === 1 ? "Name for the story" : "Player " + (index + 1) + " name";
      var nameInput = document.createElement("input");
      nameInput.id = "participant-name-" + index;
      nameInput.type = "text";
      nameInput.maxLength = 24;
      nameInput.autocomplete = "off";
      nameInput.placeholder = "Enter a name";
      nameInput.required = true;
      nameInput.value = participantValues[index].name;
      nameInput.disabled = locked;
      nameInput.addEventListener("input", function (nameIndex) {
        return function (event) {
          participantValues[nameIndex].name = event.target.value;
          previewDraft();
        };
      }(index));
      nameField.append(nameLabel, nameInput);
      var genderField = document.createElement("div");
      if (playersCreateCharacters) genderField.className = "hidden";
      var genderLabel = document.createElement("label");
      genderLabel.className = "field-label";
      genderLabel.htmlFor = "participant-gender-" + index;
      genderLabel.textContent = count === 1 ? "Illustration appearance" : "Player " + (index + 1) + " illustration appearance";
      var genderSelect = document.createElement("select");
      genderSelect.id = "participant-gender-" + index;
      [["girl", adultAudience ? "Woman" : "Girl"], ["boy", adultAudience ? "Man" : "Boy"]].forEach(function (option) {
        var element = document.createElement("option");
        element.value = option[0];
        element.textContent = option[1];
        genderSelect.appendChild(element);
      });
      genderSelect.value = participantValues[index].gender;
      genderSelect.disabled = locked;
      genderSelect.addEventListener("change", function (genderIndex) {
        return function (event) {
          participantValues[genderIndex].gender = event.target.value;
          previewDraft();
        };
      }(index));
      genderField.append(genderLabel, genderSelect);
      row.append(nameField, genderField);
      container.appendChild(row);
    }
  }

  function getParticipants() {
    var count = $("player-mode").value === "single" ? 1 : Number($("child-count-input").value);
    var multiplayer = $("player-mode").value !== "single";
    if (!Number.isSafeInteger(count) || count < (multiplayer ? 2 : 1) || count > maximumParticipants) {
      throw new Error(multiplayer ?
        "Multiplayer needs a whole number of players from 2 to " + maximumParticipants + "." :
        "Choose a whole number of players between 1 and " + maximumParticipants + ".");
    }
    var participants = [];
    var normalizedNames = new Set();
    for (var index = 0; index < count; index += 1) {
      var input = $("participant-name-" + index);
      var name = input ? input.value.trim() : "";
      if (!name || name.length > 24) {
        throw new Error("Enter a name of 1 to 24 characters for every player.");
      }
      var normalizedName = name.toLocaleLowerCase();
      if (normalizedNames.has(normalizedName)) {
        throw new Error("Each player needs a different name so their codes are easy to tell apart.");
      }
      normalizedNames.add(normalizedName);
      var gender = $("participant-gender-" + index).value;
      if (gender !== "girl" && gender !== "boy") {
        throw new Error("Choose an illustration gender for every player.");
      }
      participants.push({ name: name, gender: gender });
    }
    return participants;
  }

  function getChapterCount() {
    var count = Number($("chapter-count-input").value);
    if (!Number.isSafeInteger(count) || count < 1 || count > maximumChapterCount) {
      throw new Error("Choose a whole number from 1 to 20 chapters for a new adventure.");
    }
    return count;
  }

  function getScrambleCount() {
    var value = $("scramble-count-input").value.trim();
    var count = value === "" ? 0 : Number(value);
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new Error("Choose a whole number of word scramble challenges (0 or more).");
    }
    return count;
  }

  // Multiple-choice and word scramble challenges together make up the chapters that have a challenge.
  function getChallengeCount(chapterCount) {
    var value = $("challenge-count-input").value.trim();
    var count = Number(value);
    if (!value || !Number.isSafeInteger(count) || count < 0) {
      throw new Error("Choose a whole number of multiple-choice challenges (0 or more).");
    }
    var total = count + getScrambleCount();
    if (total >= chapterCount) {
      throw new Error("Multiple-choice and word scramble challenges together must be between 0 and " + (chapterCount - 1) + ".");
    }
    return total;
  }

  function getDiceCount(chapterCount, revealInvalid) {
    var value = $("dice-count-input").value.trim();
    var count = value === "" ? 0 : Number(value);
    var most = Math.max(0, chapterCount - 2);
    if (!Number.isSafeInteger(count) || count < 0 || count > most) {
      if (revealInvalid) $("advanced-story-options").open = true;
      throw new Error("Choose a whole number of dice chapters from 0 to " + most + ".");
    }
    return count;
  }

  function updateAdvancedStorySummary() {
    var source = $("challenge-source");
    var ending = $("personalized-ending");
    var sourceOption = source.options[source.selectedIndex];
    var endingOption = ending.options[ending.selectedIndex];
    $("advanced-story-summary").textContent = "Dice: " + ($("dice-count-input").value.trim() || "0") +
      " · " + (sourceOption ? sourceOption.textContent : source.value) +
      " · " + (endingOption ? endingOption.textContent : ending.value);
  }

  // Picks random middle chapters (never the opening or the finale) for dice rolls.
  function pickDiceChapters(chapterCount, diceCount) {
    var pool = [];
    for (var chapter = 1; chapter <= chapterCount - 2; chapter += 1) pool.push(chapter);
    for (var i = pool.length - 1; i > 0; i -= 1) {
      var j = Math.floor(Math.random() * (i + 1));
      var swap = pool[i]; pool[i] = pool[j]; pool[j] = swap;
    }
    return pool.slice(0, diceCount).sort(function (a, b) { return a - b; });
  }

  function pacingRecommendation() {
    var targetValue = $("duration-target").value.trim();
    var target = Number(targetValue);
    if (!targetValue || !Number.isSafeInteger(target) || target < 1 || target > 240) {
      throw new Error("Choose a whole-number target from 1 to 240 minutes.");
    }
    var allowanceValue = $("duration-allowance").value.trim();
    var allowance = Number(allowanceValue);
    if (!allowanceValue || !Number.isFinite(allowance) || allowance < 0 || allowance > 30 ||
        !Number.isInteger(allowance * 2)) {
      throw new Error("Choose an allowance from 0 to 30 minutes in half-minute steps.");
    }
    var challenges = getChallengeCount(maximumChapterCount);
    var dice = getDiceCount(maximumChapterCount);
    var minimum = Math.max(1, challenges + 1, dice ? dice + 2 : 1);
    var ideal = (target * 60 - challenges * 60) / (120 + allowance * 60);
    var lower = Math.max(minimum, Math.min(maximumChapterCount, Math.floor(ideal)));
    var upper = Math.min(maximumChapterCount, lower + 1);
    function totalSeconds(count) {
      var total = window.StoryBridge.estimatedSeconds(count, challenges) + count * allowance * 60;
      if (!Number.isSafeInteger(total)) throw new Error("These settings are too large for a planning estimate.");
      return total;
    }
    var lowerSeconds = totalSeconds(lower);
    var upperSeconds = totalSeconds(upper);
    var useUpper = Math.abs(upperSeconds - target * 60) < Math.abs(lowerSeconds - target * 60);
    return {
      chapters: useUpper ? upper : lower,
      seconds: useUpper ? upperSeconds : lowerSeconds,
      allowance: allowance,
      target: target,
      limited: ideal > maximumChapterCount
    };
  }

  function updateDuration() {
    var count = Number($("chapter-count-input").value);
    if (Number.isSafeInteger(count) && count >= 1 && count <= maximumChapterCount) {
      $("challenge-count-input").max = String(count - 1);
      $("scramble-count-input").max = String(count - 1);
      $("dice-count-input").max = String(Math.max(0, count - 2));
    }
    var button = $("duration-apply");
    button.disabled = true;
    try {
      var recommendation = pacingRecommendation();
      $("duration-suggestion").textContent = "Closest to your " + recommendation.target + "-minute target: " +
        recommendation.chapters + " chapters, estimated at " + recommendation.seconds / 60 +
        " minutes with your selected challenges and dice chapters." +
        (recommendation.limited ? " The 20-chapter maximum limits this suggestion." : "");
      button.disabled = recommendation.chapters === count;
      try {
        count = getChapterCount();
        var challenges = getChallengeCount(count);
        getDiceCount(count);
        var timed = window.StoryBridge.estimatedSeconds(count, challenges);
        var extra = count * recommendation.allowance * 60;
        if (!Number.isSafeInteger(timed + extra)) throw new Error("These settings are too large for a planning estimate.");
        $("duration-title").textContent = "Estimated play time";
        $("duration-detail").textContent = "Timed budget: " + timed / 60 +
          " min (including up to 2 min for the ending); planning allowance: " + extra / 60 +
          " min for reading, discussion and AI waits.";
        $("duration-total").textContent = "~" + (timed + extra) / 60 + " min";
      } catch (error) {
        $("duration-title").textContent = "Check your adventure settings";
        $("duration-detail").textContent = error.message;
        $("duration-total").textContent = "";
      }
    } catch (error) {
      $("duration-title").textContent = "Check your planning settings";
      $("duration-detail").textContent = error.message;
      $("duration-total").textContent = "";
      $("duration-suggestion").textContent = "";
    }
  }

  function setMessage(id, message, success) {
    var element = $(id);
    element.textContent = message || "";
    element.classList.toggle("success", Boolean(success));
  }

  function handleExampleImageError() {
    var image = $("preview-image");
    if (image.getAttribute("src") !== "example-story.jpg") return;
    image.classList.add("hidden");
    image.parentElement.classList.remove("has-generated-image");
    setMessage("studio-message", "The example illustration couldn't load. Check that example-story.jpg was published.");
  }

  var storyModeSelected = false;

  function setAuthenticated(isAuthenticated) {
    window.StoryBridge.updateConnectionStatus(isAuthenticated);
    if (!isAuthenticated) storyModeSelected = false;
    var howToPlay = $("host-how-to-play");
    var guideUrl = new URL(howToPlay.href);
    if (isAuthenticated && storyModeSelected) guideUrl.searchParams.set("mode", "story");
    else guideUrl.searchParams.delete("mode");
    howToPlay.href = guideUrl.href;
    howToPlay.setAttribute("data-reference-title", isAuthenticated && storyModeSelected ? "How to Play: Story Master" : "How to Play");
    $("auth-card").classList.toggle("hidden", isAuthenticated);
    $("mode-chooser").classList.toggle("hidden", !isAuthenticated || storyModeSelected);
    $("studio").classList.toggle("hidden", !isAuthenticated || !storyModeSelected);
    $("reset-fields").classList.toggle("hidden", !isAuthenticated || !storyModeSelected);
    $("sign-out").classList.toggle("hidden", !isAuthenticated || storyModeSelected);
    $("return-modes").classList.toggle("hidden", !isAuthenticated || !storyModeSelected);
  }

  function storyValues(chapterCount, participantCount, savedParticipants) {
    var count = chapterCount === undefined ? getChapterCount() : chapterCount;
    var participants = savedParticipants || getParticipants();
    return {
      hero: participants[0].name,
      participants: participants,
      hero_gender: participants[0].gender,
      concept: $("concept").value.trim() || window.StoryBridge.defaultConcept,
      audience: $("story-audience").value,
      difficulty: $("story-difficulty").value,
      story_language: $("story-language").value,
      tone: $("story-tone").value,
      chapter_count: count,
      challenge_count: getChallengeCount(count),
      scramble_count: getScrambleCount(),
      dice_chapters: pickDiceChapters(count, getDiceCount(count, true)),
      challenge_source: $("challenge-source").value,
      teamwork_challenges: false,
      personalized_ending: $("personalized-ending").value === "yes",
      character_setup: $("character-setup").value === "yes",
      participant_count: participantCount === undefined ? participants.length : participantCount,
      chapter: 0,
      last_choice_index: null,
      started: false,
      paused: true,
      image_safety_paused: false,
      remaining_seconds: window.StoryBridge.estimatedSeconds(count, getChallengeCount(count)),
      choice_override: false,
      timer_updated_at: null,
      ended: false,
      ended_by_parent: false,
      discussion_notes: {},
      discussion_complete: false
    };
  }

  async function generateStory(values, sessionId) {
    var result = await client.functions.invoke("story-ai", {
      body: {
        action: "create",
        session_id: sessionId,
        hero: values.hero,
        participants: values.participants,
        hero_gender: values.hero_gender,
        concept: values.concept,
        audience: values.audience,
        difficulty: values.difficulty,
        story_language: values.story_language,
        tone: values.tone,
        chapter_count: values.chapter_count,
        personalized_ending: values.personalized_ending
      }
    });
    if (result.error) {
      throw new Error("AI story generation failed: " + await window.StoryBridge.edgeErrorMessage(result.error));
    }
    if (!result.data || !result.data.generated_story ||
        !Array.isArray(result.data.generated_story.chapters) ||
        result.data.generated_story.chapters.length !== 1) {
      throw new Error("The AI service returned an incomplete adventure. Please try again.");
    }
    return result.data.generated_story;
  }

  function imagePaths(story) {
    if (!story || !Array.isArray(story.chapters)) return [];
    return story.chapters.map(function (chapter) {
      return chapter && typeof chapter.image_path === "string" ? chapter.image_path : "";
    }).filter(Boolean);
  }

  async function removeImages(paths, sessionId) {
    for (var start = 0; start < paths.length; start += 18) {
      var result = await client.functions.invoke("story-ai", {
        body: { action: "cleanup", session_id: sessionId, paths: paths.slice(start, start + 18) }
      });
      if (result.error) {
        throw new Error("Old illustrations couldn't be removed: " + await window.StoryBridge.edgeErrorMessage(result.error));
      }
    }
  }

  var cleanedSessionIds = new Set();

  // Best-effort: deletes a finished adventure's illustrations from storage. The story text is kept.
  // The database erases an ended adventure's story and choices itself and queues its illustrations;
  // this asks the Edge Function to delete the queued files from storage.
  async function sweepEndedImages() {
    try {
      var result = await client.functions.invoke("story-ai", { body: { action: "cleanup_pending" } });
      if (result.error) throw new Error(await window.StoryBridge.edgeErrorMessage(result.error));
      return "";
    } catch (error) {
      return " Some illustrations couldn't be removed from storage: " + (error.message || "Connection failed.");
    }
  }

  async function cleanupEndedImages(session) {
    var note = "";
    var paths = session && session.id && !cleanedSessionIds.has(session.id) ? imagePaths(session.generated_story) : [];
    if (paths.length) {
      cleanedSessionIds.add(session.id);
      try {
        await removeImages(paths, session.id);
      } catch (error) {
        cleanedSessionIds.delete(session.id);
        note = " Some illustrations couldn't be removed from storage: " + (error.message || "Connection failed.");
      }
    }
    return (await sweepEndedImages()) || note;
  }

  function previewDraft() {
    if (!currentSession) return;
    var firstNameInput = $("participant-name-0");
    var firstGenderInput = $("participant-gender-0");
    var firstName = firstNameInput ? firstNameInput.value.trim() : "";
    var draft = Object.assign({}, currentSession, {
      hero: currentSession.character_setup ? currentSession.hero : firstName || "Young hero",
      hero_gender: currentSession.character_setup ? currentSession.hero_gender :
        firstGenderInput ? firstGenderInput.value : currentSession.hero_gender,
      concept: $("concept").value.trim() || window.StoryBridge.defaultConcept,
      audience: $("story-audience").value,
      difficulty: $("story-difficulty").value,
      tone: $("story-tone").value,
      challenge_count: Number($("challenge-count-input").value) + (Number($("scramble-count-input").value) || 0),
      scramble_count: Number($("scramble-count-input").value) || 0,
      challenge_source: $("challenge-source").value,
      personalized_ending: $("personalized-ending").value === "yes"
    });
    var changed = draft.hero !== currentSession.hero || draft.concept !== currentSession.concept ||
      draft.hero_gender !== currentSession.hero_gender || draft.audience !== currentSession.audience ||
      draft.difficulty !== (currentSession.difficulty || "medium") ||
      draft.tone !== currentSession.tone || draft.challenge_count !== currentSession.challenge_count ||
      draft.scramble_count !== Number(currentSession.scramble_count || 0) ||
      draft.challenge_source !== (currentSession.challenge_source || "builtin") ||
      draft.personalized_ending !== Boolean(currentSession.personalized_ending);
    var awaitingCharacters = Boolean((currentSession.character_setup || currentSession.story_plan_required) &&
      !currentSession.generated_story && !currentSession.ended);
    $("preview-generation-note").textContent = awaitingCharacters ?
      (currentSession.story_plan_required ? "Approve the private story plan before creating the opening." :
        "The opening story will be generated when all characters are saved.") :
      changed ? "Showing the saved adventure. Select Apply changes & restart story to apply your settings and restart." : "";
    $("preview-generation-note").classList.toggle("hidden", !changed && !awaitingCharacters);
    showPreview(currentSession);
  }

  function showPreview(story) {
    var count = window.StoryBridge.chapterCount(story);
    var index = Math.max(0, Math.min(count - 1, Number(story.chapter) || 0));
    var scene = window.StoryBridge.sceneForChapter(story, index);
    var awaitingCharacters = Boolean((story.character_setup || story.mystery_mode || story.story_plan_required) &&
      !story.generated_story && !story.ended);
    $("preview-waiting").textContent = story.mystery_mode ?
      "The opening will appear after the Story Master approves the mystery chapter." :
      story.story_plan_required ? "The opening will appear after the private plan is approved and the story is created." :
        "Players are creating their characters. The shared story will appear here after the opening is created.";
    $("preview-waiting").classList.toggle("hidden", !awaitingCharacters);
    $("preview-storybook").classList.toggle("hidden", awaitingCharacters);
    $("preview-storybook").classList.toggle("adult-audience", story.audience === "adult");
    $("preview-activity-title").textContent = story.audience === "adult" ? "Discuss at the Table" : "Try This Together";
    window.StoryBridge.showChapterImage($("preview-image"), story, index, function () {
      return client.functions.invoke("story-ai", {
        body: { action: "story_image", session_id: story.id, chapter: index }
      });
    });
    $("preview-emoji").textContent = scene.emoji;
    $("preview-label").textContent = window.StoryBridge.chapterName(story, index).toUpperCase();
    $("preview-step").textContent = "CHAPTER " + (index + 1) + " OF " + count;
    $("preview-title").textContent = window.StoryBridge.chapterTitle(story, index);
    $("preview-copy").textContent = window.StoryBridge.sceneText(story);
    $("preview-activity").textContent = window.StoryBridge.chapterActivity(story);
    var bilingualChapter = window.StoryBridge.isBilingualLanguage(story.story_language) ?
      window.StoryBridge.generatedChapter(story, index) : null;
    if (bilingualChapter) {
      var englishChapter = bilingualChapter.english || {};
      window.StoryBridge.renderBilingual($("preview-title"), bilingualChapter.title, englishChapter.title, story.story_language);
      window.StoryBridge.renderBilingualScene($("preview-copy"), bilingualChapter, story.story_language);
      window.StoryBridge.renderBilingual($("preview-activity"), bilingualChapter.activity, englishChapter.activity, story.story_language);
    }
    $("preview-activity-card").classList.toggle("hidden", Boolean(story.discussion_complete || story.ended));
    $("complete-discussion").disabled = Boolean(!story.started || story.ended || discussionBusy || endingSession || updatingStory);
    $("complete-discussion").textContent = discussionBusy ? "Continuing..." :
      index >= count - 1 ? "Finish discussion" :
      story.challenge && !story.challenge_solved ? "Continue to challenge" : "Continue to choices";
    var challenge = story.challenge;
    var challengePreview = $("preview-challenge");
    challengePreview.classList.toggle("hidden", !story.discussion_complete || !challenge || story.challenge_solved || story.ended);
    $("preview-challenge-options").replaceChildren();
    if (challenge && !story.ended) {
      if (challengePreview.dataset.challengeId !== challenge.id) {
        challengePreview.open = false;
        challengePreview.dataset.challengeId = challenge.id;
      }
      var validChallenge = typeof challenge.id === "string" && typeof challenge.question === "string" &&
        Array.isArray(challenge.options) && challenge.options.length === 3 &&
        challenge.options.every(function (option) { return typeof option === "string"; });
      var generating = challenge.status === "pending" || challenge.status === "generating";
      var failed = challenge.status === "failed";
      var skipped = challenge.status === "skipped";
      $("preview-challenge-question").textContent = validChallenge ? challenge.question :
        skipped ? "The Story Master skipped this challenge." :
        generating ? "Preparing a story-inspired challenge..." :
        failed ? "The AI challenge couldn't be generated." : "This challenge couldn't be displayed.";
      if (validChallenge && window.StoryBridge.isBilingualLanguage(story.story_language)) {
        window.StoryBridge.renderBilingual($("preview-challenge-question"), challenge.question,
          challenge.english && challenge.english.question, story.story_language);
      }
      if (validChallenge) challenge.options.forEach(function (option, optionIndex) {
        var item = document.createElement("li");
        item.textContent = option;
        if (window.StoryBridge.isBilingualLanguage(story.story_language)) window.StoryBridge.renderBilingual(item, option,
          challenge.english && challenge.english.options && challenge.english.options[optionIndex], story.story_language);
        $("preview-challenge-options").appendChild(item);
      });
      $("preview-challenge-status").textContent = skipped ? "Skipped." :
        failed ? "Generate a replacement or skip." :
        generating ? "Preparing; the timer is paused." :
        !validChallenge ? "Generate a replacement or skip." :
        story.challenge_solved ? (story.choice_override ? "Solved. The timer was unlocked early." :
          "Solved. The story choice still follows the timer.") :
          participantNameForSlot(window.StoryBridge.activeTurnSlot(story)) + " answers on their player page; timer paused.";
      if (challengeGenerationErrorId === challenge.id && challengeGenerationError && generating) {
        $("preview-challenge-status").textContent = challengeGenerationError;
      }
      $("challenge-controls").classList.toggle("hidden", Boolean(story.challenge_solved));
      $("replace-challenge").disabled = challengeControlBusy || endingSession || updatingStory;
      $("skip-challenge").disabled = challengeControlBusy || endingSession || updatingStory;
    }
    renderDiscussionNotes(story);
    $("preview-clock").textContent = window.StoryBridge.formatTime(story.remaining_seconds) + " adventure";
    $("preview-progress").style.width = ((index + 1) / count * 100) + "%";
    $("preview-choices").replaceChildren();
    if (story.ended) {
      $("preview-guidance").textContent = "Adventure complete. You shared all " + count + " story moments together.";
      return;
    }
    if (index >= count - 1) {
      updatePreviewGuidance(story);
      return;
    }
    if (window.StoryBridge.isDiceChapter(story)) {
      window.StoryBridge.chapterChoices(story).forEach(function (choice, face) {
        var faceButton = document.createElement("button");
        faceButton.type = "button";
        faceButton.className = "choice dice-override";
        faceButton.dataset.face = String(face);
        faceButton.textContent = "🎲 " + (face + 1) + " — " + choice;
        if (bilingualChapter) window.StoryBridge.renderBilingual(faceButton, "🎲 " + (face + 1) + " — " + choice,
          bilingualChapter.english && bilingualChapter.english.choices && bilingualChapter.english.choices[face], story.story_language);
        faceButton.addEventListener("click", function () { selectPreviewChoice(face); });
        $("preview-choices").appendChild(faceButton);
      });
      var randomButton = document.createElement("button");
      randomButton.type = "button";
      randomButton.className = "choice dice-random";
      randomButton.textContent = "🎲 Roll randomly";
      randomButton.addEventListener("click", function () { selectPreviewChoice(-1); });
      $("preview-choices").appendChild(randomButton);
      updatePreviewGuidance(story);
      return;
    }
    window.StoryBridge.chapterChoices(story).forEach(function (choice, choiceIndex) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "choice";
      button.textContent = (choiceIndex === 0 ? "✦  " : "➜  ") + choice;
      if (bilingualChapter) window.StoryBridge.renderBilingual(button, (choiceIndex === 0 ? "✦  " : "➜  ") + choice,
        bilingualChapter.english && bilingualChapter.english.choices && bilingualChapter.english.choices[choiceIndex], story.story_language);
      button.disabled = choiceBusy || !window.StoryBridge.canChoose(story);
      button.addEventListener("click", function () { selectPreviewChoice(choiceIndex); });
      $("preview-choices").appendChild(button);
    });
    updatePreviewGuidance(story);
  }

  function participantNameForSlot(slot) {
    var participant = childParticipants.find(function (item) { return item.slot === slot; }) ||
      participantStatuses.find(function (item) { return item.slot === slot; });
    return participant ? participant.label : "Player " + (slot + 1);
  }

  function updatePreviewGuidance(story) {
    var diceRound = window.StoryBridge.isDiceChapter(story);
    var activeSlot = window.StoryBridge.activeTurnSlot(story);
    var previewOwnsTurn = window.StoryBridge.canChooseForSlot(story, activeSlot);
    var turnMessage = previewOwnsTurn ?
      (diceRound ? "Choose a dice outcome or roll randomly for " : "You can choose on behalf of ") +
        participantNameForSlot(activeSlot) + "." :
      window.StoryBridge.choiceGateMessage(story);
    $("preview-guidance").textContent = choiceBusy ?
      "AI is creating the next story moment and illustration..." :
      timerAtZeroSync ? "Checking the adventure timer..." :
      story.image_safety_paused ?
        "The AI safety check blocked the picture for the next story moment, so the timer is paused. This can happen when an idea is too close to a copyrighted character, brand or story, or isn't suitable for the audience. Try rewording the storyline: resume and choose differently, or use Apply changes & restart story to change the concept and restart." :
      turnMessage;
    $("preview-choices").classList.toggle("hidden", !window.StoryBridge.choicesVisible(story));
    $("preview-choices").querySelectorAll("button").forEach(function (button, index) {
      var locked = choiceBusy || timerAtZeroSync || !previewOwnsTurn;
      button.disabled = locked;
      button.classList.toggle("locked", locked);
      if (diceRound) {
        var faceIndex = button.dataset.face;
        button.textContent = (locked ? "🔒  " : "🎲 ") + (faceIndex === undefined ? "Roll randomly" :
          (Number(faceIndex) + 1) + " — " + chapterChoiceText(story, Number(faceIndex)));
        return;
      }
      button.textContent = (locked ? "🔒  " : index === 0 ? "✦  " : "➜  ") + chapterChoiceText(story, index);
    });
    renderStageTracker(story);
  }

  function chapterChoiceText(story, index) {
    return window.StoryBridge.chapterChoices(story)[index] || "";
  }

  function renderParticipantLinks(sessionId) {
    var container = $("participant-links");
    container.dataset.expectedCount = currentSession.participant_count;
    container.dataset.invitationsOpen = String(!currentSession.ended && !currentSession.ended_by_parent);
    if (container.dataset.sessionId === sessionId) return;
    container.dataset.sessionId = sessionId;
    container.replaceChildren();
    childParticipants.forEach(function (participant) {
      var invite = document.createElement("section");
      invite.className = "participant-invite";
      var name = document.createElement("strong");
      name.textContent = participant.label;
      var codeRow = document.createElement("div");
      codeRow.className = "join-code-row";
      var codeValue = document.createElement("span");
      codeValue.className = "join-code-value";
      var copyCode = document.createElement("button");
      copyCode.className = "button button-outline";
      copyCode.type = "button";
      copyCode.textContent = "Copy code";
      copyCode.setAttribute("aria-label", "Copy " + participant.label + "'s code");
      copyCode.disabled = true;
      var newCode = document.createElement("button");
      newCode.className = "button button-outline";
      newCode.type = "button";
      newCode.textContent = "New code";
      newCode.setAttribute("aria-label", "Create a new code for " + participant.label);
      var codeStatus = document.createElement("p");
      codeStatus.className = "join-code-status";
      codeStatus.setAttribute("role", "status");
      copyCode.addEventListener("click", async function () {
        try {
          await navigator.clipboard.writeText(codeValue.textContent);
          window.StoryBridge.toast(participant.label + "'s code copied.");
        } catch (error) {
          codeStatus.textContent = "Copy wasn't available. Please type the displayed code into your message.";
        }
      });
      async function generateCode() {
        newCode.disabled = true;
        copyCode.disabled = true;
        codeStatus.textContent = "Creating a private code...";
        try {
          var code = window.StoryBridge.makeJoinCode();
          var encrypted = await window.StoryBridge.encryptJoinToken(code, participant.token);
          var result = await client.rpc("parent_create_join_code", {
            p_session_id: sessionId,
            p_slot: participant.slot,
            p_token_hash: await window.StoryBridge.hashToken(participant.token),
            p_code_hash: await window.StoryBridge.hashToken(code),
            p_encrypted_token: encrypted.encryptedToken,
            p_token_iv: encrypted.iv
          });
          if (result.error) throw result.error;
          if (!result.data || !result.data.expires_at) throw new Error("Missing expiry returned by the server.");
          var expires = new Date(result.data.expires_at);
          if (!Number.isFinite(expires.getTime())) throw new Error("Invalid expiry returned by the server.");
          if (!currentSession || currentSession.id !== sessionId) return;
          codeValue.textContent = code.slice(0, 5) + "-" + code.slice(5);
          copyCode.disabled = false;
          codeStatus.textContent = "One use. Choose New code if this code has already been used.";
        } catch (error) {
          if (!currentSession || currentSession.id !== sessionId) return;
          codeStatus.textContent = "Couldn't create a code: " + (error.message || "Connection failed.") +
            " Try New code. Any previous code may still work until it expires.";
          copyCode.disabled = !codeValue.textContent;
        } finally {
          newCode.disabled = false;
        }
      }
      newCode.addEventListener("click", generateCode);
      codeRow.append(codeValue, copyCode, newCode);
      invite.append(name, codeRow, codeStatus);
      container.appendChild(invite);
      generateCode();
    });
  }

  function renderParticipantReadiness() {
    var hasSession = Boolean(currentSession);
    var groupSession = hasSession && Number(currentSession.participant_count) > 1;
    $("player-readiness").classList.toggle("hidden", !hasSession);
    if (!hasSession) return;

    var expectedCount = Number(currentSession.participant_count);
    var readyCount = participantStatuses.filter(function (participant) {
      return Boolean(participant.ready_at);
    }).length;
    var onlineCount = participantStatuses.filter(function (participant) {
      var lastSeen = Date.parse(participant.last_seen_at || "");
      return Number.isFinite(lastSeen) && Date.now() - lastSeen < 15000;
    }).length;
    var allReady = participantStatuses.length === expectedCount && readyCount === expectedCount;
    $("readiness-summary").textContent = readinessError ?
      "Player status unavailable: " + readinessError :
      (groupSession ? readyCount + "/" + expectedCount + " ready · " : "") +
        onlineCount + "/" + expectedCount + " connected";

    var list = $("readiness-list");
    list.replaceChildren();
    var hostRow = document.createElement("div");
    hostRow.className = "readiness-row";
    var hostName = document.createElement("span");
    hostName.className = "readiness-name";
    hostName.textContent = "Story Master (host)";
    var hostState = document.createElement("span");
    var hostConnected = presenceSessionId === currentSession.id && !presenceError &&
      presenceConfirmedAt && Date.now() - presenceConfirmedAt < 180000 && !currentSession.ended;
    hostState.className = "readiness-state " + (hostConnected ? "connected" : "");
    hostState.textContent = currentSession.ended ? "Adventure ended" :
      hostConnected ? "Connected" : presenceError ? "Connection unverified: " + presenceError : "Connecting...";
    var releaseHost = document.createElement("button");
    releaseHost.type = "button";
    releaseHost.className = "readiness-release";
    releaseHost.textContent = "Release";
    releaseHost.setAttribute("aria-label", "Release the Story Master and end the adventure");
    releaseHost.disabled = Boolean(currentSession.ended || endingSession);
    releaseHost.addEventListener("click", function () {
      if (window.confirm("Release the Story Master? This ends the adventure for every player.")) startNewSession();
    });
    hostRow.append(hostName, hostState, releaseHost);
    list.appendChild(hostRow);
    participantStatuses.forEach(function (participant) {
      var lastSeen = Date.parse(participant.last_seen_at || "");
      var connected = Number.isFinite(lastSeen) && Date.now() - lastSeen < 15000;
      var ready = Boolean(participant.ready_at);
      var row = document.createElement("div");
      row.className = "readiness-row";
      var name = document.createElement("span");
      name.className = "readiness-name";
      name.textContent = participant.label;
      var state = document.createElement("span");
      state.className = "readiness-state " + (ready ? "ready" : connected ? "connected" : "");
      state.textContent = groupSession ?
        (ready ? (connected ? "Ready · online" : "Ready · offline") :
          connected ? "Online · not ready" : "Not connected") :
        (connected ? "Online" : "Not connected");
      var release = document.createElement("button");
      release.type = "button";
      release.className = "readiness-release";
      release.textContent = "Release";
      release.setAttribute("aria-label", "Release " + participant.label + "'s player connection");
      release.disabled = !(Date.parse(participant.connection_expires_at || "") > Date.now());
      release.addEventListener("click", async function () {
        if (!window.confirm("Release " + participant.label + "'s connection? Their current device will be disconnected.")) return;
        var sessionId = currentSession && currentSession.id;
        if (!sessionId) return;
        release.disabled = true;
        try {
          var result = await client.rpc("parent_release_player_connection", {
            p_session_id: sessionId,
            p_slot: participant.slot
          });
          if (result.error) throw result.error;
          if (currentSession && currentSession.id === sessionId) {
            await refreshParticipantReadiness(sessionId);
            window.StoryBridge.toast(participant.label + "'s connection was released.");
          }
        } catch (error) {
          release.disabled = false;
          setMessage("studio-message", "Couldn't release the player connection: " + error.message);
        }
      });
      row.append(name, state, release);
      list.appendChild(row);
    });

    if (!groupSession) {
      $("start-early").classList.add("hidden");
      return;
    }
    var waitingForReady = !currentSession.started && !allReady;
    $("toggle-timer").textContent = currentSession.ended ?
      (currentSession.ended_by_parent ? "Ended by Story Master" : "Adventure complete") :
      currentSession.remaining_seconds <= 0 ? "Timer finished" :
      waitingForReady ? "Waiting for everyone" :
      currentSession.paused ? (currentSession.started ? "Resume timer" : "Start timer") :
      "Pause timer";
    $("toggle-timer").disabled = Boolean(currentSession.ended || currentSession.remaining_seconds <= 0 || timerAtZeroSync || imageResumeBusy ||
      waitingForReady || (currentSession.character_setup && !currentSession.generated_story) ||
      (currentSession.story_plan_required && !currentSession.generated_story) ||
      (currentSession.mystery_mode && (!currentSession.generated_story || currentSession.chapter_generation_id)) ||
      window.StoryBridge.chapterGenerating(currentSession) ||
      currentSession.mystery_review_pending);
    $("start-early").classList.toggle("hidden", !waitingForReady || currentSession.ended);
    $("start-early").disabled = Boolean(endingSession || timerAtZeroSync ||
      (currentSession.character_setup && !currentSession.generated_story) ||
      (currentSession.story_plan_required && !currentSession.generated_story) ||
      (currentSession.mystery_mode && (!currentSession.generated_story || currentSession.chapter_generation_id)) ||
      window.StoryBridge.chapterGenerating(currentSession) ||
      currentSession.mystery_review_pending);
  }

  var activitySessionId = "";
  var activityParticipantsKnown = false;
  var activityEntries = [];

  function resetActivity(sessionId) {
    activitySessionId = sessionId;
    activityParticipantsKnown = false;
    activityEntries = [];
    renderActivity();
  }

  function recordActivity(text) {
    activityEntries.unshift({ text: text, time: new Date() });
    if (activityEntries.length > 40) activityEntries.length = 40;
    renderActivity();
  }

  function renderActivity() {
    var list = $("activity-list");
    if (!list) return;
    list.replaceChildren();
    if (!activityEntries.length) {
      var empty = document.createElement("li");
      empty.className = "activity-empty";
      empty.textContent = "Waiting for players. Check-ins, ready taps, choices and challenge results will appear here.";
      list.appendChild(empty);
      return;
    }
    activityEntries.forEach(function (entry) {
      var item = document.createElement("li");
      var time = document.createElement("time");
      time.textContent = entry.time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      var text = document.createElement("span");
      text.textContent = entry.text;
      item.appendChild(time);
      item.appendChild(text);
      list.appendChild(item);
    });
  }

  function trackSessionChanges(previous, next) {
    if (!previous || !next || previous.id !== next.id) return;
    if (!previous.started && next.started) recordActivity("The adventure timer started.");
    else if (next.started && !next.ended && previous.paused !== next.paused && !next.image_safety_paused) {
      recordActivity(next.paused ? "The timer was paused." : "The timer was resumed.");
    }
    if (!previous.image_safety_paused && next.image_safety_paused) {
      recordActivity("The AI safety check blocked a picture, so the timer is paused. Try rewording the story.");
    }
    if (!previous.discussion_complete && next.discussion_complete && Number(previous.chapter) === Number(next.chapter)) {
      recordActivity("The discussion is complete. Players can now choose" +
        (window.StoryBridge.hasPendingChallenge(next) ? " after the challenge." : "."));
    }
    if (!previous.challenge_solved && next.challenge_solved && Number(previous.chapter) === Number(next.chapter)) {
      recordActivity("The chapter challenge was solved.");
    }
    if (Number(next.chapter) > Number(previous.chapter) && Number.isInteger(next.last_choice_index)) {
      var options = window.StoryBridge.chapterChoices(previous);
      var chosen = options && options[next.last_choice_index];
      var who = Number(previous.participant_count) > 1 ?
        participantNameForSlot(window.StoryBridge.activeTurnSlot(previous)) : "The player";
      recordActivity(who + " chose" + (chosen ? " “" + chosen + "”" : " an option") + ". Chapter " +
        (Number(next.chapter) + 1) + " is ready.");
    }
    if (!previous.ended && next.ended) recordActivity("The adventure has finished.");
  }

  function trackParticipantChanges(previous, next) {
    if (!activityParticipantsKnown) {
      activityParticipantsKnown = true;
      return;
    }
    next.forEach(function (participant) {
      var before = previous.find(function (item) { return item.slot === participant.slot; });
      if (!before) return;
      var name = participant.label || "Player " + (participant.slot + 1);
      if (!before.last_seen_at && participant.last_seen_at) recordActivity(name + " joined the adventure.");
      if (!before.ready_at && participant.ready_at) recordActivity(name + " pressed Ready.");
      if (before.ready_at && !participant.ready_at) recordActivity(name + " is no longer ready.");
      if (!before.feedback_rating && participant.feedback_rating) {
        recordActivity(name + (participant.feedback_rating > 0 ? " gave the adventure a thumbs up 👍." : " gave the adventure a thumbs down 👎."));
      }
      if (!before.character_name && participant.character_name) {
        recordActivity(name + " saved their character, " + participant.character_name + ".");
      }
    });
  }

  async function refreshParticipantReadiness(sessionId) {
    if (!currentSession || currentSession.id !== sessionId) return;
    var result;
    try {
      result = await client.from("adventure_participants")
        .select("slot,label,last_seen_at,ready_at,connection_expires_at,gender,character_name,character_strength,character_item,feedback_rating")
        .eq("session_id", sessionId)
        .order("slot");
    } catch (error) {
      readinessError = error.message || "Connection failed.";
      renderParticipantReadiness();
      renderCharacterReview();
      renderStageTracker(currentSession);
      return;
    }
    if (result.error) {
      readinessError = result.error.message;
      renderParticipantReadiness();
      renderCharacterReview();
      renderStageTracker(currentSession);
      return;
    }
    if (!currentSession || currentSession.id !== sessionId) return;
    var previousStatuses = participantStatuses;
    participantStatuses = result.data || [];
    trackParticipantChanges(previousStatuses, participantStatuses);
    readinessError = "";
    renderParticipantReadiness();
    renderCharacterReview();
    renderStoryPlan();
    maybeCreateOpening();
  }

  function stageNotifyChime() {
    try {
      var Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      stageAudio = stageAudio || new Context();
      if (stageAudio.state === "suspended") stageAudio.resume();
      [660, 880].forEach(function (frequency, index) {
        var oscillator = stageAudio.createOscillator();
        var gain = stageAudio.createGain();
        var start = stageAudio.currentTime + index * 0.16;
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.3);
        oscillator.connect(gain);
        gain.connect(stageAudio.destination);
        oscillator.start(start);
        oscillator.stop(start + 0.32);
      });
    } catch (error) {
      /* Sound is optional. */
    }
  }

  function hostPreparationStage(story, stage, context) {
    function next(key, title, detail) {
      return Object.assign({}, stage, { key: key, title: title, detail: detail,
        chapterLabel: "", steps: [], current: -1, notify: false, tone: "action" });
    }
    if (story.ended && story.ended_by_parent) {
      return next("ended-by-host", "Adventure ended", "Start a new adventure when you are ready.");
    }
    if (story.ended) return stage;
    if (story.mystery_mode && (!story.generated_story || story.mystery_review_pending || story.chapter_generation_id)) {
      if (context.mysteryBusy || context.mysteryLoading || story.chapter_generation_id) {
        return next("mystery-wait", "Preparing the mystery", "Wait for the current preparation or review to finish.");
      }
      if (!context.mysteryLoaded || context.mysteryFailed || context.mysteryError) {
        return next("mystery-check", "Check the private mystery review", "Follow the review status or error message below.");
      }
      if (context.mysteryDraft) {
        return next("mystery-draft", "Review the private chapter",
          "Check the chapter and picture, then approve and publish or reject it.");
      }
      if (story.mystery_review_pending) {
        return next("mystery-check", "Check the private mystery review", "Check the review status below before continuing.");
      }
      if (context.mysteryCase && context.mysteryCase.stale) {
        return next("mystery-check", "Check the private mystery review", "Follow the review status below before continuing.");
      }
      if (!context.mysteryCase) {
        return next("mystery-case", "Prepare the private case", "Choose Generate mystery case, then review it.");
      }
      if (!context.mysteryCase.approved) {
        return next("mystery-approve", "Review the private case", "Check the case and approve it when ready.");
      }
      return next("mystery-opening", "Prepare the opening", "Choose Generate opening for review.");
    }
    if (story.story_plan_required && !story.generated_story) {
      if (context.planBusy) return next("plan-wait", "Preparing the story", "Wait for the current plan or opening request to finish.");
      if (story.character_setup && !context.charactersReady && !story.characters_locked) {
        if (context.readinessError) {
          return next("plan-check-players", "Check player status", "Check the player check-in error before continuing.");
        }
        return next("plan-characters", "Collect player characters",
          "Share each player's private code and wait for their character, or enter it in Player characters.");
      }
      if (!context.planLoaded || context.openingUncertain) {
        return next("plan-check", "Check the private story plan", "Follow the plan status or error message below before continuing.");
      }
      if (!context.plan || context.plan.stale) {
        return next("plan-generate", "Prepare the private story plan", "Generate a story plan using the private plan controls.");
      }
      if (context.planDirty) return next("plan-save", "Save your plan edits", "Choose Save edits before approving the plan.");
      if (!context.plan.approved) return next("plan-review", "Review the private story plan", "Check the plan and approve it when ready.");
      return next("plan-opening", "Create the opening story", "Choose Create opening story when you are ready.");
    }
    if (!story.started && story.generated_story && Number(story.participant_count) > 1) {
      if (context.readinessError || context.players.length !== Number(story.participant_count)) {
        return next("check-players", "Check player readiness", "Check Player check-in before starting the timer.");
      }
      if (context.players.some(function (player) { return !player.ready_at; })) {
        return next("players-ready", "Get ready to begin",
          "Share private codes and ask players to select Ready, or use Start early.");
      }
    }
    return stage;
  }

  function renderStageTracker(story) {
    var card = $("stage-card");
    if (!card || !story) return;
    var turnName = Number(story.participant_count) > 1 ?
      participantNameForSlot(window.StoryBridge.activeTurnSlot(story)) : "The player";
    var stage = window.StoryBridge.adventureStage(story, { busy: choiceBusy, turnName: turnName });
    stage = hostPreparationStage(story, stage, {
      charactersReady: story.character_setup ? charactersReady() : true,
      readinessError: readinessError, players: participantStatuses,
      plan: storyPlan, planLoaded: storyPlanLoaded, planBusy: storyPlanBusy, planDirty: storyPlanDirty,
      openingUncertain: storyOpeningUncertain, mysteryCase: mysteryCase, mysteryDraft: mysteryDraft,
      mysteryLoaded: mysteryReviewLoaded, mysteryFailed: mysteryReviewFailed,
      mysteryLoading: mysteryLoading, mysteryBusy: mysteryBusy, mysteryError: mysteryError || mysteryActionError
    });
    card.dataset.tone = stage.tone;
    $("stage-chapter").textContent = stage.chapterLabel || "";
    $("stage-title").textContent = stage.title;
    $("stage-detail").textContent = stage.detail;
    var list = $("stage-steps");
    var stepsKey = JSON.stringify([stage.current, stage.steps.map(function (step) { return step.label; })]);
    if (renderedStageSteps !== stepsKey) {
      // Timer ticks update the detail without changing the accessible step list.
      renderedStageSteps = null;
      list.replaceChildren();
      stage.steps.forEach(function (step, index) {
        var item = document.createElement("li");
        item.textContent = step.label;
        item.className = index < stage.current ? "done" : index === stage.current ? "current" : "";
        if (index === stage.current) item.setAttribute("aria-current", "step");
        list.appendChild(item);
      });
      renderedStageSteps = stepsKey;
    }
    var signature = story.id + ":" + stage.chapter + ":" + stage.key;
    if (stageSignature === signature) return;
    var firstForSession = !stageSignature || stageSignature.split(":")[0] !== story.id;
    stageSignature = signature;
    if (firstForSession || !stage.notify) return;
    card.classList.remove("pulse");
    void card.offsetWidth;
    card.classList.add("pulse");
    window.StoryBridge.toast(stage.title);
    if (stageChimeOn) stageNotifyChime();
    if (document.hidden) {
      if (!stageBaseTitle) stageBaseTitle = document.title;
      document.title = "● " + stage.title + " - StoryBridge";
    }
  }

  function toggleStageChime() {
    stageChimeOn = !stageChimeOn;
    $("stage-sound").setAttribute("aria-pressed", String(stageChimeOn));
    $("stage-sound").textContent = stageChimeOn ? "🔔 Chime on" : "🔕 Chime off";
    if (stageChimeOn) stageNotifyChime();
  }

  function showSession(story) {
    var changedSession = !currentSession || currentSession.id !== story.id;
    if (activitySessionId !== story.id) resetActivity(story.id);
    if (changedSession) {
      presenceSessionId = story.id;
      presenceConfirmedAt = 0;
      presenceError = "";
      characterGenerationFailed = false;
      characterStatus = "";
      $("story-audience").value = story.audience;
      $("story-difficulty").value = story.difficulty || "medium";
      $("story-language").value = story.story_language || "en";
      updateDifficultyGuide();
    }
    currentSession = story;
    if (story.story_plan_required && storyPlanSession !== story.id) {
      storyPlanSession = story.id;
      storyPlan = null;
      storyPlanLoaded = false;
      storyPlanBusy = false;
      storyPlanDirty = false;
      storyPlanStatus = "";
      storyOpeningUncertain = false;
      if (!story.ended) refreshStoryPlan(story.id);
    } else if (!story.story_plan_required) {
      storyPlanSession = "";
      storyPlan = null;
    }
    if (story.mystery_mode && mysterySession !== story.id) {
      if (mysterySession) clearMysteryReview();
      mysterySession = story.id;
      mysteryCase = null;
      mysteryDraft = null;
      mysteryError = "";
      mysteryActionError = "";
      mysteryLoading = false;
      mysteryReviewLoaded = false;
      mysteryReviewRequest = null;
      mysteryReviewFailed = false;
      mysteryBusy = false;
      if (!story.ended) refreshMysteryReview(story.id);
    } else if (!story.mystery_mode && mysterySession) {
      clearMysteryReview();
    }
    if (story.ended && mysterySession) clearMysteryReview();
    renderMysteryReview();
    renderStoryPlan();
    $("preview-generation-overlay").classList.toggle("hidden", !window.StoryBridge.chapterGenerating(story));
    renderStoryTwist();
    renderCharacterReview();
    if (story.challenge && story.challenge.id === challengeGenerationErrorId &&
        (story.challenge.status === "ready" || story.challenge_solved)) {
      if ($("studio-message").textContent === challengeGenerationError) setMessage("studio-message", "");
      challengeGenerationError = "";
      challengeGenerationErrorId = "";
    }
    updateParticipantFields();
    $("active-adventure").classList.remove("hidden");
    $("keepsake").classList.toggle("hidden", !story.started || story.ended);
    if (!$("studio-workspace").classList.contains("has-session")) $("studio-settings").open = false;
    $("studio-workspace").classList.add("has-session");
    $("studio").classList.add("session-active");
    $("update-session").disabled = false;
    $("create-session").textContent = "✦  Create another adventure";
    var waitingForMysteryOpening = Boolean((story.mystery_mode ||
      (story.story_plan_required && !story.character_setup)) && !story.generated_story);
    $("participant-invitations").classList.toggle("hidden", waitingForMysteryOpening);
    if (!waitingForMysteryOpening) renderParticipantLinks(story.id);
    else {
      $("participant-links").replaceChildren();
      delete $("participant-links").dataset.sessionId;
    }
    var turnLabel = Number(story.participant_count) > 1 && !story.ended &&
      Number(story.chapter) < window.StoryBridge.chapterCount(story) - 1 ?
      " · " + participantNameForSlot(window.StoryBridge.activeTurnSlot(story)) + "'s turn" : "";
    $("session-status").textContent = (story.ended ?
      (story.ended_by_parent ? "Ended by Story Master" : "Adventure complete") :
      story.mystery_review_pending ? "Waiting for Story Master review" :
      story.mystery_mode && window.StoryBridge.chapterGenerating(story) ? "Preparing the next mystery chapter" :
      story.mystery_mode && !story.generated_story ? "Preparing the mystery" :
      story.story_plan_required && !story.generated_story ? "Preparing the story plan" :
      story.character_setup && !story.generated_story ? "Waiting for characters" :
      story.remaining_seconds <= 0 ? "Waiting for players to finish" :
      story.image_safety_paused ? "Paused: picture blocked by safety check" :
      story.started ? (story.paused ? "Adventure paused" :
        "Adventure in progress") : "Ready to begin") + turnLabel;
    $("parent-clock").textContent = window.StoryBridge.formatTime(story.remaining_seconds);
    $("toggle-timer").textContent = story.ended ?
      (story.ended_by_parent ? "Adventure ended" : "Adventure complete") :
      story.remaining_seconds <= 0 ? "Timer finished" :
      story.paused ? (story.started ? "Resume timer" : "Start timer") :
      "Pause timer";
    $("toggle-timer").disabled = Boolean(story.ended || story.remaining_seconds <= 0 || timerAtZeroSync || imageResumeBusy ||
      (story.character_setup && !story.generated_story) || (story.mystery_mode && !story.generated_story) ||
      (story.story_plan_required && !story.generated_story) ||
      story.mystery_review_pending || (story.mystery_mode && story.chapter_generation_id) ||
      window.StoryBridge.chapterGenerating(story));
    $("update-session").disabled = Boolean(story.mystery_mode || story.ended_by_parent || (story.character_setup && !story.generated_story));
    $("unlock-choice").textContent = story.choice_override ? "Choice Unlocked" : "Unlock Next Choice";
    $("unlock-choice").title = story.started ?
      "Unlock the timer early; any chapter challenge must still be solved." :
      "Start the timer before unlocking an early choice.";
    $("unlock-choice").disabled = Boolean(!story.started || !story.discussion_complete || story.ended ||
      Number(story.chapter) >= window.StoryBridge.chapterCount(story) - 1 ||
      story.choice_override || timerAtZeroSync || window.StoryBridge.secondsUntilNextChoice(story) === 0);
    renderParticipantReadiness();
    if (changedSession && !story.ended) sendHostPresence();
    previewDraft();
    renderStageTracker(story);
    maybeGenerateChallenge(story);
  }

  async function maybeGenerateChallenge(session) {
    var challenge = session && session.challenge;
    if (!challenge || session.ended || session.challenge_solved || challenge.source !== "ai" ||
        typeof challenge.id !== "string") return;
    var lastAttempt = challengeAttempts.get(challenge.id);
    var expired = challenge.status === "generating" &&
      Date.now() - Date.parse(challenge.generation_started_at || "") >= 180000;
    if (!(challenge.status === "pending" && !lastAttempt) &&
        !(expired && (!lastAttempt || Date.now() - lastAttempt >= 180000))) return;
    challengeAttempts.set(challenge.id, Date.now());
    try {
      var result = await client.functions.invoke("story-ai", {
        body: { action: "generate_challenge", session_id: session.id, challenge_id: challenge.id }
      });
      if (result.error) throw new Error(await window.StoryBridge.edgeErrorMessage(result.error));
      if (!result.data || typeof result.data.claimed !== "boolean") {
        throw new Error("The AI service returned an invalid challenge confirmation.");
      }
      if (currentSession && currentSession.id === session.id && currentSession.challenge &&
          currentSession.challenge.id === challenge.id) {
        challengeGenerationError = "";
        challengeGenerationErrorId = "";
        await pollSession();
      }
    } catch (error) {
      if (currentSession && currentSession.id === session.id && currentSession.challenge &&
          currentSession.challenge.id === challenge.id) {
        challengeGenerationErrorId = challenge.id;
        challengeGenerationError = "AI challenge failed: " + error.message + " Generate a replacement or skip.";
        setMessage("studio-message", challengeGenerationError);
        previewDraft();
      }
    }
  }

  async function manageChallenge(action) {
    if (!currentSession || !currentSession.challenge || currentSession.challenge_solved ||
        challengeControlBusy || endingSession || updatingStory) return;
    if (action === "skip" && !window.confirm("Skip this challenge? The timer resumes unless the adventure is manually paused.")) return;
    var sessionId = currentSession.id;
    var challengeId = currentSession.challenge.id;
    challengeControlBusy = true;
    previewDraft();
    try {
      var result = await client.rpc("parent_manage_challenge", {
        p_session_id: sessionId, p_challenge_id: challengeId, p_action: action
      });
      if (result.error) throw result.error;
      if (!result.data || !result.data.challenge) throw new Error("Invalid challenge confirmation.");
      if (!currentSession || currentSession.id !== sessionId) return;
      challengeWriteVersion += 1;
      challengeGenerationError = "";
      challengeGenerationErrorId = "";
      showSession(result.data);
      tickLocalTimer();
      setMessage("studio-message", action === "skip" ? "Challenge skipped." : "Creating an AI replacement.", true);
    } catch (error) {
      setMessage("studio-message", "Couldn't update the challenge: " + error.message);
    } finally {
      challengeControlBusy = false;
      if (currentSession) previewDraft();
    }
  }

  function stopLocalTimer() {
    if (localTimer !== null) {
      window.clearInterval(localTimer);
      localTimer = null;
    }
  }

  function tickLocalTimer() {
    stopLocalTimer();
    if (!currentSession || currentSession.paused || currentSession.ended || !currentSession.discussion_complete) return;
    localTimer = window.setInterval(function () {
      if (!currentSession) {
        stopLocalTimer();
        return;
      }
      if (currentSession.remaining_seconds <= 0) {
        stopLocalTimer();
        if (!currentSession.ended && !timerAtZeroSync) {
          timerAtZeroSync = true;
          $("toggle-timer").disabled = true;
          updatePreviewGuidance(currentSession);
          saveTimer();
        }
        return;
      }
      currentSession.remaining_seconds -= 1;
      $("parent-clock").textContent = window.StoryBridge.formatTime(currentSession.remaining_seconds);
      $("preview-clock").textContent = window.StoryBridge.formatTime(currentSession.remaining_seconds) + " adventure";
      if (currentSession.remaining_seconds === 0) {
        timerAtZeroSync = true;
        $("toggle-timer").disabled = true;
        $("session-status").textContent = "Checking adventure timer...";
        updatePreviewGuidance(currentSession);
        stopLocalTimer();
        saveTimer();
        return;
      }
      $("session-status").textContent = "Adventure in progress";
      updatePreviewGuidance(currentSession);
      if (Date.now() - lastTimerSync >= 15000) saveTimer();
    }, 1000);
  }

  async function saveTimer(allowEarly) {
    if (!currentSession) return false;
    lastTimerSync = Date.now();
    var sessionId = currentSession.id;
    var progressVersion = discussionProgressVersion;
    var result;
    try {
      result = await client.rpc("parent_set_timer", {
        p_session_id: sessionId,
        p_remaining_seconds: currentSession.remaining_seconds,
        p_paused: currentSession.paused,
        p_allow_early: Boolean(allowEarly)
      });
    } catch (error) {
      setMessage("studio-message", "Timer sync failed: " + error.message);
      retryTimerAtZero(sessionId);
      return false;
    }
    if (result.error) {
      setMessage("studio-message", "Timer sync failed: " + result.error.message);
      retryTimerAtZero(sessionId);
      return false;
    }
    if (result.data && currentSession && currentSession.id === sessionId && progressVersion === discussionProgressVersion) {
      currentSession = result.data;
      timerAtZeroSync = false;
      showSession(currentSession);
      tickLocalTimer();
    }
    return true;
  }

  function retryTimerAtZero(sessionId) {
    if (!currentSession || currentSession.id !== sessionId ||
        currentSession.remaining_seconds > 0 || currentSession.ended) return;
    window.setTimeout(function () {
      if (currentSession && currentSession.id === sessionId &&
          currentSession.remaining_seconds <= 0 && !currentSession.ended) saveTimer();
    }, 1000);
  }

  async function pollSession() {
    if (!currentSession || (document.hidden && !(currentSession.character_setup && !currentSession.generated_story)) ||
        endingSession || updatingStory) return false;
    var sessionId = currentSession.id;
    var notesVersion = discussionWriteVersion;
    var progressVersion = discussionProgressVersion;
    var challengeVersion = challengeWriteVersion;
    var characterVersion = characterWriteVersion;
    var result;
    try {
      result = await client.from("adventure_sessions").select("*").eq("id", currentSession.id).maybeSingle();
    } catch (error) {
      setMessage("studio-message", "Couldn't refresh session: " + error.message);
      return false;
    }
    if (result.error) {
      setMessage("studio-message", "Couldn't refresh session: " + result.error.message);
      return false;
    }
    if (endingSession || updatingStory || !currentSession || currentSession.id !== sessionId) return false;
    if (!result.data) return false;
    if (challengeVersion !== challengeWriteVersion || characterVersion !== characterWriteVersion ||
        progressVersion !== discussionProgressVersion) return false;
    var previousSession = currentSession;
    var timerModeChanged = result.data.paused !== previousSession.paused ||
      result.data.started !== previousSession.started ||
      result.data.discussion_complete !== previousSession.discussion_complete;    var challengeHoldChanged = window.StoryBridge.hasPendingChallenge(result.data) !==
      window.StoryBridge.hasPendingChallenge(previousSession);
    var sessionEnded = result.data.ended !== previousSession.ended;
    var localRemaining = previousSession.remaining_seconds;
    if (notesVersion !== discussionWriteVersion) {
      result.data.discussion_notes = previousSession.discussion_notes;
    }
    trackSessionChanges(previousSession, result.data);
    if (!previousSession.ended && result.data.ended) cleanupEndedImages(result.data);
    currentSession = result.data;
    if (!timerModeChanged && !challengeHoldChanged && !currentSession.paused && !currentSession.ended) {
      currentSession.remaining_seconds = Math.min(localRemaining, currentSession.remaining_seconds);
    }
    showSession(currentSession);
    if (timerModeChanged || sessionEnded || challengeHoldChanged) tickLocalTimer();
    await refreshParticipantReadiness(sessionId);
    if (currentSession && currentSession.id === sessionId && currentSession.mystery_mode) {
      await refreshMysteryReview(sessionId);
    }
    return true;
  }

  async function completeDiscussion() {
    if (!currentSession || !currentSession.started || currentSession.ended ||
        currentSession.discussion_complete || discussionBusy || endingSession || updatingStory) return;
    var sessionId = currentSession.id;
    var chapter = Number(currentSession.chapter);
    discussionBusy = true;
    discussionProgressVersion += 1;
    setMessage("discussion-progress-message", "");
    previewDraft();
    try {
      if (!await flushDiscussionNotes()) throw new Error("Save the discussion notes before continuing.");
      if (!currentSession || currentSession.id !== sessionId || Number(currentSession.chapter) !== chapter ||
          endingSession || updatingStory) throw new Error("The adventure changed. Check the current story before continuing.");
      var result = await client.rpc("parent_complete_discussion", {
        p_session_id: sessionId, p_expected_chapter: chapter
      });
      if (result.error) throw result.error;
      if (!result.data || result.data.id !== sessionId || Number(result.data.chapter) !== chapter ||
          result.data.discussion_complete !== true) throw new Error("The server returned an invalid discussion confirmation.");
      if (!currentSession || currentSession.id !== sessionId || Number(currentSession.chapter) !== chapter) return;
      discussionProgressVersion += 1;
      showSession(result.data);
      tickLocalTimer();
    } catch (error) {
      setMessage("discussion-progress-message", "Couldn't continue: " + (error.message || "Connection failed."));
    } finally {
      discussionBusy = false;
      if (currentSession) previewDraft();
    }
  }

  async function selectPreviewChoice(choiceIndex) {
    var activeSlot = window.StoryBridge.activeTurnSlot(currentSession);
    if (choiceBusy || endingSession || timerAtZeroSync ||
        !window.StoryBridge.canChooseForSlot(currentSession, activeSlot)) return;
    if (twistDirty || twistBusy || twistSaveUncertain) {
      setMessage("studio-message", "Save or clear your draft, or check the saved idea, before choosing. Players can still choose on their own devices.");
      return;
    }
    choiceBusy = true;
    var sessionId = currentSession.id;
    var previousChapter = Number(currentSession.chapter);
    renderDiscussionNotes(currentSession);
    if (!await flushDiscussionNotes()) {
      choiceBusy = false;
      if (currentSession && currentSession.id === sessionId) showSession(currentSession);
      setMessage("studio-message", "Save the discussion notes before choosing.");
      return;
    }
    if (!currentSession || currentSession.id !== sessionId || endingSession) {
      choiceBusy = false;
      return;
    }
    setMessage("studio-message", "AI is creating the next story moment and illustration...");
    updatePreviewGuidance(currentSession);
    var timerSaved = await saveTimer();
    if (!currentSession || currentSession.id !== sessionId || endingSession) {
      choiceBusy = false;
      return;
    }
    if (!timerSaved || !window.StoryBridge.canChooseForSlot(currentSession, activeSlot)) {
      choiceBusy = false;
      showSession(currentSession);
      return;
    }
    var result;
    var requestError;
    try {
      result = await client.functions.invoke("story-ai", {
        body: Object.assign({ action: "advance", session_id: sessionId, participant_slot: activeSlot,
          as_game_master: true, expected_chapter: previousChapter },
          choiceIndex < 0 ? { roll: true } : { choice_index: choiceIndex })
      });
    } catch (error) {
      requestError = error;
    }
    if (!currentSession || currentSession.id !== sessionId || endingSession) {
      choiceBusy = false;
      return;
    }
    if (requestError || !result || result.error) {
      var errorMessage = await window.StoryBridge.edgeErrorMessage(requestError || (result && result.error) ||
        new Error("The AI service returned no response."));
      var refreshed = await pollSession();
      choiceBusy = false;
      if (!currentSession || currentSession.id !== sessionId || endingSession) return;
      showSession(currentSession);
      if (Number(currentSession.chapter) > previousChapter) {
        setMessage("studio-message", "The adventure has moved on to the next story moment.", true);
      } else {
        setMessage("studio-message", "Couldn't generate the next story moment: " + errorMessage +
          (refreshed ? "" : " The latest adventure state couldn't be checked; check your connection before trying again."));
      }
      return;
    }
    if (result.data && result.data.review_pending === true && currentSession.mystery_mode) {
      choiceBusy = false;
      if (!await pollSession()) {
        setMessage("studio-message", "The chapter may be awaiting review, but the latest session couldn't be loaded.");
        return;
      }
      setMessage("studio-message", "The next chapter is ready for your private review.", true);
      return;
    }
    currentSession = result.data;
    choiceBusy = false;
    showSession(currentSession);
    tickLocalTimer();
    var hostRoll = window.StoryBridge.diceRollNote(currentSession);
    setMessage("studio-message", (hostRoll && Number(currentSession.chapter) > previousChapter ?
      "🎲 Rolled a " + hostRoll.face + ": " + hostRoll.text + ". " : "") + "The next story moment and illustration are ready.", true);
        }

        async function createSession(event) {
    event.preventDefault();
    if (endingSession || characterBusy || returningToModes) {
      setMessage("studio-message", "Wait for the current action to finish first.");
      return;
    }
    if (!playersConfirmed) {
      try {
        getParticipants();
      } catch (error) {
        setMessage("studio-message", error.message);
        return;
      }
      setMessage("studio-message", "Confirm the player details before creating the adventure.");
      return;
    }
    setMessage("studio-message", "");
    $("create-session").disabled = true;
    $("create-session").textContent = "✦  Generating AI Adventure...";
    var generatedStory = null;
    var sessionId = "";
    try {
      if (!await flushDiscussionNotes()) throw new Error("Save discussion notes before creating another adventure.");
      var values = storyValues();
      var isMystery = Boolean(window.STORYBRIDGE_CONFIG && window.STORYBRIDGE_CONFIG.mysteryPreview === true &&
        $("mystery-mode").value === "yes");
      if (isMystery && values.character_setup) {
        throw new Error("Mystery preview requires player details, not player-created characters.");
      }
      if (isMystery && values.participant_count < 2) {
        throw new Error("A mystery needs at least two players.");
      }
      sessionId = window.StoryBridge.makeUuid();
      setMessage("studio-message", isMystery ? "Creating a private mystery session..." : values.character_setup ?
        "Creating private player invitations..." :
        "Creating an adventure for your private story plan...");
      var participants = [];
      for (var slot = 0; slot < values.participant_count; slot += 1) {
        participants.push({
          label: values.participants[slot].name,
          gender: values.participants[slot].gender,
          token: window.StoryBridge.makeToken()
        });
        participants[slot].child_token_hash = await window.StoryBridge.hashToken(participants[slot].token);
      }
      var sessionValues = {
        id: sessionId,
        parent_id: user.id,
        child_token_hash: participants[0].child_token_hash,
        hero: values.hero,
        hero_gender: values.hero_gender,
        concept: values.concept,
        audience: values.audience,
        difficulty: values.difficulty,
        story_language: values.story_language,
        tone: values.tone,
        chapter_count: values.chapter_count,
        challenge_count: values.challenge_count,
        scramble_count: values.scramble_count,
        dice_chapters: values.dice_chapters,
        challenge_source: values.challenge_source,
        teamwork_challenges: values.teamwork_challenges,
        personalized_ending: values.personalized_ending,
        character_setup: values.character_setup,
        participant_count: values.participant_count,
        generated_story: generatedStory,
        chapter: 0,
        last_choice_index: null,
        started: false,
        paused: true,
        remaining_seconds: values.remaining_seconds,
        ended: false
      };
      if (isMystery) sessionValues.mystery_mode = true;
      else sessionValues.story_plan_required = true;
      var result = await client.from("adventure_sessions").insert(sessionValues).select("*").single();
      if (result.error) throw result.error;
      var participantSetup = await client.rpc("parent_create_adventure_participants", {
        p_session_id: sessionId,
        p_participants: participants.map(function (participant) {
          return {
            label: participant.label,
            gender: participant.gender,
            child_token_hash: participant.child_token_hash
          };
        })
      });
      if (participantSetup.error) throw participantSetup.error;
      if (!participantSetup.data) throw new Error("The server returned no participant links.");
      childParticipants = participants.map(function (participant, index) {
        return {
          label: participant.label,
          gender: participant.gender,
          token: participant.token,
          slot: index
        };
      });
      participantStatuses = childParticipants.map(function (participant) {
        return {
          slot: participant.slot,
          label: participant.label,
          last_seen_at: null,
          ready_at: null
        };
      });
      readinessError = "";
      childToken = childParticipants[0].token;
      saveSessionTokens(sessionId);
      showSession(participantSetup.data);
      loadActiveSessions();
      stopLocalTimer();
      setMessage("studio-message", isMystery ?
        "Generate and approve the case and opening before inviting players." : values.character_setup ?
        "Share each player's private code so they can create a character, then prepare the story plan." :
        "Generate and approve the private story plan before creating the opening.", true);
    } catch (error) {
      var message = error.message || "Couldn't create the session.";
      if (generatedStory) {
        try {
          await removeImages(imagePaths(generatedStory), sessionId);
        } catch (cleanupError) {
          message += " Some generated illustrations may remain in storage: " + cleanupError.message;
        }
      }
      setMessage("studio-message", message);
    } finally {
      $("create-session").disabled = false;
      $("create-session").textContent = currentSession ?
        "✦  Create another adventure" : "✦  Create adventure";
    }
  }

  async function updateAdventure() {
    if (!currentSession || currentSession.mystery_mode || currentSession.ended_by_parent || endingSession || updatingStory || storyPlanBusy ||
        window.StoryBridge.chapterGenerating(currentSession) ||
        (currentSession.character_setup && !currentSession.generated_story)) return;
    if (!window.confirm("Apply these changes and restart the adventure for everyone? Story progress and discussion notes will be cleared.")) return;
    setMessage("studio-message", "");
    $("update-session").disabled = true;
    updatingStory = true;
    renderDiscussionNotes(currentSession);
    var sessionId = currentSession.id;
    var values;
    var previousImagePaths = imagePaths(currentSession.generated_story);
    try {
      if (!await flushDiscussionNotes()) throw new Error("Save discussion notes before updating the story.");
      var savedParticipants = childParticipants.map(function (participant) {
        var saved = participantStatuses.find(function (player) { return player.slot === participant.slot; });
        if (currentSession.character_setup) {
          if (!saved || typeof saved.character_name !== "string" ||
              typeof saved.character_strength !== "string" || typeof saved.character_item !== "string") {
            throw new Error("The saved characters couldn't be loaded. Wait for player check-in and try again.");
          }
          return { name: saved.character_name, gender: saved.gender, strength: saved.character_strength, item: saved.character_item };
        }
        return { name: participant.label, gender: participant.gender };
      });
      if (savedParticipants.length !== Number(currentSession.participant_count)) {
        throw new Error("The adventure's player details couldn't be loaded. Create a new adventure to continue.");
      }
      values = storyValues(currentSession.chapter_count, currentSession.participant_count, savedParticipants);
      if (currentSession.story_plan_required) {
        var resetValues = Object.assign({}, values, {
          parent_id: user.id, generated_story: null, challenge: null, challenge_solved: false,
          challenges_created: 0, scrambles_created: 0, choice_unlock_remaining: null
        });
        delete resetValues.participants;
        var reset = await client.from("adventure_sessions").update(resetValues).eq("id", sessionId).select("*").single();
        if (reset.error) throw reset.error;
        if (!reset.data) throw new Error("The server returned no restart confirmation.");
        if (endingSession || !currentSession || currentSession.id !== sessionId) return;
        showSession(reset.data);
        storyPlan = null;
        storyPlanLoaded = false;
        storyPlanDirty = false;
        storyPlanStatus = "Generate and approve a new story plan.";
        await refreshStoryPlan(sessionId);
        loadActiveSessions();
        stopLocalTimer();
        try {
          await removeImages(previousImagePaths, sessionId);
          setMessage("studio-message", "The story was restarted. Prepare a new plan before continuing.", true);
        } catch (cleanupError) {
          setMessage("studio-message", "The story was restarted, but old illustrations couldn't be removed: " + cleanupError.message);
        }
        return;
      }
      setMessage("studio-message", "Generating the first story moment and illustration for the revised adventure. This may take a minute.");
      var generatedStory = await generateStory(values, currentSession.id);
      if (endingSession || !currentSession || currentSession.id !== sessionId || currentSession.ended_by_parent) {
        await removeImages(imagePaths(generatedStory), sessionId);
        return;
      }
      var updateValues = Object.assign({}, values);
      delete updateValues.participants;
      var update = Object.assign(updateValues, { parent_id: user.id, generated_story: generatedStory });
      var result;
      result = await client.from("adventure_sessions").update(update).eq("id", currentSession.id).select("*").single();
      if (result.error) throw result.error;
      var refreshed = await client.from("adventure_sessions").select("*").eq("id", sessionId).single();
      if (refreshed.error || !refreshed.data) {
        throw new Error("The story was saved, but its latest challenge couldn't be loaded. Refresh the session.");
      }
      if (endingSession || !currentSession || currentSession.id !== sessionId) return;
      twistChapter = null;
      showSession(refreshed.data);
      loadActiveSessions();
      stopLocalTimer();
      try {
        await removeImages(previousImagePaths, currentSession.id);
        setMessage("studio-message", "The shared AI story and illustrations have been updated.", true);
      } catch (cleanupError) {
        setMessage("studio-message", "The story and new illustrations were saved, but old illustrations couldn't be removed from storage: " + cleanupError.message);
      }
    } catch (error) {
      setMessage("studio-message", "Couldn't update the story: " + error.message);
    } finally {
      updatingStory = false;
      $("update-session").disabled = !currentSession || currentSession.ended_by_parent;
      if (currentSession) renderDiscussionNotes(currentSession);
    }
  }

  async function startTimer(allowEarly) {
    if (!currentSession || currentSession.started || currentSession.ended || endingSession || timerAtZeroSync) return;
    if (currentSession.story_plan_required && !currentSession.generated_story) {
      setMessage("studio-message", "Approve the story plan and create the opening first.");
      return;
    }
    if (currentSession.character_setup && !currentSession.generated_story) {
      setMessage("studio-message", "Wait for the characters and opening story to be ready first.");
      return;
    }
    if (currentSession.mystery_mode && !currentSession.generated_story) {
      setMessage("studio-message", "Approve the mystery opening before starting.");
      return;
    }
    var sessionId = currentSession.id;
    var previousStarted = currentSession.started;
    var previousPaused = currentSession.paused;
    currentSession.started = true;
    currentSession.paused = false;
    showSession(currentSession);
    tickLocalTimer();
    var saved = await saveTimer(allowEarly);
    if (!saved && currentSession && currentSession.id === sessionId) {
      currentSession.started = previousStarted;
      currentSession.paused = previousPaused;
      showSession(currentSession);
      tickLocalTimer();
    }
  }

  async function toggleTimer() {
    if (!currentSession || currentSession.ended || endingSession || timerAtZeroSync || imageResumeBusy) return;
    if (!currentSession.started) {
      return startTimer(false);
    }
    var sessionId = currentSession.id;
    var previousPaused = currentSession.paused;
    if (previousPaused && currentSession.image_safety_paused) {
      imageResumeBusy = true;
      showSession(currentSession);
      try {
        var result = await client.rpc("parent_resume_image_safety_timer", { p_session_id: sessionId });
        if (result.error) throw result.error;
        if (!result.data) throw new Error("The server returned no timer confirmation.");
        if (currentSession && currentSession.id === sessionId) {
          showSession(result.data);
          tickLocalTimer();
        }
      } catch (error) {
        setMessage("studio-message", "Couldn't resume the timer: " + (error.message || "Connection failed."));
      } finally {
        imageResumeBusy = false;
        if (currentSession && currentSession.id === sessionId) showSession(currentSession);
      }
      return;
    }
    currentSession.paused = !previousPaused;
    showSession(currentSession);
    tickLocalTimer();
    var saved = await saveTimer();
    if (!saved && currentSession && currentSession.id === sessionId) {
      currentSession.paused = previousPaused;
      showSession(currentSession);
      tickLocalTimer();
    }
  }

  async function startEarly() {
    if (!currentSession || currentSession.started || currentSession.ended ||
        endingSession || timerAtZeroSync) return;
    var readyCount = participantStatuses.filter(function (participant) {
      return Boolean(participant.ready_at);
    }).length;
    var participantCount = Number(currentSession.participant_count);
    var message = readyCount + " of " + participantCount +
      " players are ready. Start the shared adventure timer anyway?";
    if (!window.confirm(message)) return;
    return startTimer(true);
  }

  async function unlockNextChoice() {
    if (!currentSession || !currentSession.started || currentSession.ended || endingSession ||
        Number(currentSession.chapter) >= window.StoryBridge.chapterCount(currentSession) - 1 ||
        currentSession.choice_override || timerAtZeroSync || window.StoryBridge.secondsUntilNextChoice(currentSession) === 0) return;
    var sessionId = currentSession.id;
    $("unlock-choice").disabled = true;
    setMessage("studio-message", "Unlocking the next choice...");
    try {
      var result = await client.rpc("parent_unlock_next_choice", {
        p_session_id: sessionId
      });
      if (result.error) throw result.error;
      if (!result.data) throw new Error("The server returned no updated adventure.");
      if (!currentSession || currentSession.id !== sessionId) return;
      var localRemaining = currentSession.remaining_seconds;
      currentSession = result.data;
      var syncedRemaining = Number(currentSession.remaining_seconds);
      if (!currentSession.paused && !currentSession.ended && Number.isFinite(syncedRemaining)) {
        currentSession.remaining_seconds = Math.min(localRemaining, syncedRemaining);
      }
      timerAtZeroSync = false;
      showSession(currentSession);
      tickLocalTimer();
      setMessage("studio-message", "The next choice is unlocked.", true);
    } catch (error) {
      if (currentSession && currentSession.id === sessionId) {
        showSession(currentSession);
        setMessage("studio-message", "Couldn't unlock the next choice: " + error.message);
      }
    }
  }

  async function startNewSession() {
    if (endingSession) return;
    if (characterBusy) {
      setMessage("studio-message", "Wait for character setup to finish first.");
      return;
    }
    var sessionId = currentSession && currentSession.id;
    var endedSession = currentSession;
    endingSession = true;
    if (currentSession) renderDiscussionNotes(currentSession);
    if (!await flushDiscussionNotes()) {
      endingSession = false;
      if (currentSession) renderDiscussionNotes(currentSession);
      setMessage("studio-message", "Save the discussion notes before ending the session.");
      return;
    }
    if (currentSession) {
      stopLocalTimer();
      $("new-session").disabled = true;
      $("create-session").disabled = true;
      $("toggle-timer").disabled = true;
      $("unlock-choice").disabled = true;
      $("update-session").disabled = true;
      setMessage("studio-message", "Ending the current adventure on every player's screen...");
      try {
        var result = await client.rpc("parent_end_adventure", {
          p_session_id: sessionId
        });
        if (result.error) throw result.error;
        if (!result.data || !result.data.ended ||
            !(result.data.ended_by_parent || result.data.completed_by_players)) {
          throw new Error("The server did not confirm the adventure ended.");
        }
        if (!currentSession || currentSession.id !== sessionId) {
          endingSession = false;
          if (currentSession) showSession(currentSession);
          $("new-session").disabled = false;
          $("create-session").disabled = false;
          return;
        }
      } catch (error) {
        endingSession = false;
        if (currentSession && currentSession.id === sessionId) {
          showSession(currentSession);
          tickLocalTimer();
        }
        $("new-session").disabled = false;
        $("create-session").disabled = false;
        setMessage("studio-message", "Couldn't end the current adventure: " + error.message);
        return;
      }
    }
    endingSession = false;
    var cleanupNote = await cleanupEndedImages(endedSession);
    if (sessionId) forgetSessionTokens(sessionId);
    childToken = "";
    childParticipants = [];
    participantStatuses = [];
    readinessError = "";
    $("participant-links").replaceChildren();
    delete $("participant-links").dataset.sessionId;
    if (mysterySession) clearMysteryReview();
    currentSession = null;
    discussionSaveNotice = "";
    $("discussion-notes").classList.add("hidden");
    playersConfirmed = false;
    updateParticipantFields();
    choiceBusy = false;
    stopLocalTimer();
    timerAtZeroSync = false;
    $("active-adventure").classList.add("hidden");
    $("studio-workspace").classList.remove("has-session");
    $("studio-settings").open = true;
    $("studio").classList.remove("session-active");
    $("update-session").disabled = true;
    $("new-session").disabled = false;
    $("create-session").disabled = false;
    $("create-session").textContent = "✦  Create adventure";
    loadActiveSessions();
    setMessage("studio-message", (sessionId ?
      "The adventure has ended. Players will return to the code page when connected. Create a new session when you're ready." :
      "Create a new session when you're ready.") + cleanupNote, !cleanupNote);
    return { cleanupNote: cleanupNote };
  }

  async function returnToModes() {
    if (returningToModes || endingSession || sessionListBusy || updatingStory || characterBusy || choiceBusy ||
        discussionBusy || challengeControlBusy || twistBusy || imageResumeBusy || $("create-session").disabled) {
      setMessage("studio-message", "Wait for the current action to finish before changing modes.");
      return;
    }
    returningToModes = true;
    endingSession = true;
    $("return-modes").disabled = true;
    $("create-session").disabled = true;
    if (currentSession) renderDiscussionNotes(currentSession);
    try {
      var sessions = await window.StoryBridge.activeModeSessions(client, "story", user.id);
      if (currentSession && !currentSession.ended &&
          !sessions.some(function (session) { return session.id === currentSession.id; })) {
        throw new Error("The current adventure could not be verified. Refresh and try again.");
      }
      if (sessions.length && !window.confirm("Returning to game mode selection will end all " + sessions.length +
          " active Story Master adventure(s) for every player. Story adventures cannot be saved and closed. Continue?")) return;
      if (currentSession && sessions.some(function (session) { return session.id === currentSession.id; })) {
        var id = currentSession.id;
        endingSession = false;
        var ended = await startNewSession();
        endingSession = true;
        $("create-session").disabled = true;
        if (currentSession && currentSession.id === id) throw new Error("The current adventure could not be ended.");
        if (ended && ended.cleanupNote) throw new Error(ended.cleanupNote.trim());
        sessions = sessions.filter(function (session) { return session.id !== id; });
      }
      for (var session of sessions) {
        var result = await client.rpc("parent_end_adventure", { p_session_id: session.id });
        if (result.error) throw result.error;
        if (!result.data || !result.data.ended ||
            !(result.data.ended_by_parent || result.data.completed_by_players)) {
          throw new Error("The server did not confirm an adventure ended.");
        }
        forgetSessionTokens(session.id);
        var cleanupNote = await cleanupEndedImages(session);
        if (cleanupNote) throw new Error(cleanupNote.trim());
      }
      if ((await window.StoryBridge.activeModeSessions(client, "story", user.id)).length) {
        throw new Error("Another Story Master adventure is active. Check it and try again.");
      }
      storyModeSelected = false;
      setAuthenticated(true);
    } catch (error) {
      console.error("Could not return to game mode selection", error);
      var message = "Couldn't change modes. Some adventures may already have ended. " +
        (error.message || "Check your connection and try again.");
      setMessage("studio-message", message);
      window.StoryBridge.toast(message);
      loadActiveSessions();
    } finally {
      endingSession = false;
      returningToModes = false;
      $("return-modes").disabled = false;
      $("create-session").disabled = false;
      if (currentSession) renderDiscussionNotes(currentSession);
    }
  }

  async function changeStoryLanguage() {
    if (!currentSession || currentSession.ended) return;
    var sessionId = currentSession.id;
    var oldLanguage = currentSession.story_language || "en";
    var selectedLanguage = $("story-language").value;
    if (selectedLanguage === oldLanguage) return;
    if (!window.confirm("Changing the story language will end this adventure for everyone. Start a new session with the selected language?")) {
      $("story-language").value = oldLanguage;
      return;
    }
    $("story-language").disabled = true;
    try {
      await startNewSession();
      if (currentSession && currentSession.id === sessionId) $("story-language").value = oldLanguage;
      else if (!currentSession) $("story-language").value = selectedLanguage;
    } finally {
      $("story-language").disabled = false;
    }
  }

  function updateSignupTermsScroll() {
    var content = $("signup-terms-content");
    if (!signupTermsLoaded || !$("signup-terms-dialog").open) return;
    if (content.clientHeight > 0 && content.scrollTop + content.clientHeight >= content.scrollHeight - 2) {
      signupTermsReachedEnd = true;
    }
    $("signup-terms-agree").disabled = !signupTermsReachedEnd;
    setMessage("signup-terms-status", signupTermsReachedEnd ?
      "You have reached the end. Choose I agree to create your account, or I decline to return to sign in." :
      "Scroll to the bottom of the Terms to enable I agree.", signupTermsReachedEnd);
  }

  async function loadSignupTerms(request) {
    var response = await fetch("terms.html?v=" + encodeURIComponent(TERMS_VERSION), { cache: "no-store" });
    if (request !== signupTermsRequest) return;
    if (!response.ok) throw new Error("The Terms request failed (HTTP " + response.status + ").");
    var html = await response.text();
    if (request !== signupTermsRequest) return;
    var parsed = new DOMParser().parseFromString(html, "text/html");
    var content = parsed.querySelector("main.guide-main");
    var version = content && content.querySelector(".guide-hero .eyebrow");
    if (!version || version.textContent.trim() !== "Version " + TERMS_VERSION) {
      throw new Error("The current Terms version could not be verified.");
    }
    var copy = document.importNode(content, true);
    copy.querySelectorAll("script, style, iframe, object, embed, form").forEach(function (element) { element.remove(); });
    copy.className = "signup-terms-copy";
    $("signup-terms-content").replaceChildren(copy);
    $("signup-terms-content").scrollTop = 0;
    signupTermsLoaded = true;
    updateSignupTermsScroll();
  }

  function requestSignupTerms() {
    var dialog = $("signup-terms-dialog");
    if (typeof dialog.showModal !== "function") throw new Error("Use an up-to-date browser to review the required Terms before signing up.");
    if (signupTermsResolve) throw new Error("The Terms are already being reviewed.");
    var request = ++signupTermsRequest;
    signupTermsLoaded = false;
    signupTermsReachedEnd = false;
    $("signup-terms-agree").disabled = true;
    $("signup-terms-content").replaceChildren("Loading the full Terms...");
    setMessage("signup-terms-status", "Loading the Terms. Your account has not been created.");
    dialog.showModal();
    $("signup-terms-content").focus();
    return new Promise(function (resolve) {
      signupTermsResolve = resolve;
      loadSignupTerms(request).catch(function (error) {
        if (request !== signupTermsRequest) return;
        console.error("Could not load signup Terms", error);
        setMessage("signup-terms-status", "Couldn't load the current Terms. Your account has not been created. Choose I decline to return to sign in, then try signing up again.");
      });
    });
  }

  function finishSignupTerms(agree) {
    if (!signupTermsResolve) return;
    if (agree && (!signupTermsLoaded || !signupTermsReachedEnd)) {
      setMessage("signup-terms-status", "Load the current Terms and scroll to the bottom before agreeing.");
      return;
    }
    var resolve = signupTermsResolve;
    signupTermsResolve = null;
    signupTermsRequest++;
    signupTermsLoaded = false;
    signupTermsReachedEnd = false;
    $("signup-terms-agree").disabled = true;
    $("signup-terms-dialog").close();
    $("signup-terms-content").replaceChildren();
    resolve(agree);
  }

  async function authenticate(event) {
    event.preventDefault();
    if (authBusy || !client) return;
    authBusy = true;
    $("sign-in").disabled = true;
    $("auth-switch").disabled = true;
    setMessage("auth-message", "");
    var email = $("email").value.trim();
    var password = $("password").value;
    try {
      var firstName = $("first-name").value.trim();
      var lastName = $("last-name").value.trim();
      var mobileNumber = $("mobile-number").value.trim();
      if (authMode === "sign-up" && (!firstName || !lastName)) {
        throw new Error("Please enter your first and last name.");
      }
      var metadata = { first_name: firstName, last_name: lastName, display_name: firstName + " " + lastName };
      if (authMode === "sign-up") {
        var dateOfBirth = $("date-of-birth").value;
        if (!isValidBirthDate(dateOfBirth)) throw new Error("Please enter your date of birth.");
        if (!isAdult(dateOfBirth)) throw new Error("Hosts must be 18 or older to create an account.");
        metadata.date_of_birth = dateOfBirth;
      }
      if (authMode === "sign-up") {
        if (!mobileNumber) throw new Error("Please enter your mobile number including the country code.");
        var digits = mobileNumber.replace(/\D/g, "");
        if (/^00/.test(mobileNumber)) digits = digits.slice(2);
        if (digits.length < 7 || digits.length > 15) {
          throw new Error("Please enter a valid mobile number including the country code, e.g. +64 21 123 4567.");
        }
        metadata.phone = mobileNumber;
      }
      if (authMode === "sign-up") {
        if (!await requestSignupTerms()) {
          setAuthMode("sign-in");
          ["email", "password", "first-name", "last-name", "mobile-number", "date-of-birth"].forEach(function (id) { $(id).value = ""; });
          $("email").focus();
          return;
        }
        metadata.accepted_terms_version = TERMS_VERSION;
      }
      var result = authMode === "sign-up" ?
        await client.auth.signUp({
          email: email,
          password: password,
          options: {
            emailRedirectTo: new URL(window.location.pathname, window.location.origin).href,
            data: metadata
          }
        }) :
        await client.auth.signInWithPassword({ email: email, password: password });
      var existingEmail = authMode === "sign-up" && (
        (result.error && /already registered/i.test(result.error.message || "")) ||
        (result.data && result.data.user && Array.isArray(result.data.user.identities) &&
          result.data.user.identities.length === 0)
      );
      if (result.error && !existingEmail) {
        if (authMode === "sign-up" && /database error saving new user/i.test(result.error.message || "")) {
          throw new Error("The account couldn't be created. Check that you are 18 or older, accepted the terms, and entered a valid mobile number. If needed, try a different number.");
        }
        throw result.error;
      }
      if (authMode === "sign-up" && (existingEmail || (result.data && !result.data.session))) {
        setAuthMode("sign-in");
        $("first-name").value = "";
        $("last-name").value = "";
        $("mobile-number").value = "";
        $("date-of-birth").value = "";
        setMessage("auth-message", "If an account can be created, check your email for a confirmation link, then sign in.", true);
        return;
      }
      if (!result.data || !result.data.session || !result.data.session.user) {
        throw new Error("No signed-in session was returned. Please try signing in.");
      }
      user = result.data.session.user;
      setAuthenticated(true);
      setMessage("auth-message", "");
      if (pollTimer === null) pollTimer = window.setInterval(pollSession, 3000);
    } catch (error) {
      setMessage("auth-message", error.message || "Couldn't connect to Supabase.");
    } finally {
      authBusy = false;
      $("sign-in").disabled = false;
      $("auth-switch").disabled = false;
    }
  }

  function isValidBirthDate(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
    if (!match) return false;
    var year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    var date = new Date(Date.UTC(year, month - 1, day));
    return year >= 1900 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day && value <= todayString();
  }

  function todayString() {
    var now = new Date();
    return now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" +
      String(now.getDate()).padStart(2, "0");
  }

  function isAdult(value) {
    var cutoff = Number(todayString().slice(0, 4)) - 18 + todayString().slice(4);
    return value <= cutoff;
  }

  function setAuthMode(mode) {
    authMode = mode;
    var signingUp = authMode === "sign-up";
    $("auth-description").textContent = signingUp ?
      "Create an account to build and run your private collaborative adventures." :
      "Sign in to build and run your private collaborative adventures.";
    $("password").autocomplete = signingUp ? "new-password" : "current-password";
    $("password").value = "";
    $("signup-fields").classList.toggle("hidden", !signingUp);
    $("date-of-birth").max = todayString();
    ["first-name", "last-name", "date-of-birth", "mobile-number"].forEach(function (id) {
      $(id).disabled = !signingUp;
    });
    $("sign-in").textContent = signingUp ? "Create account" : "Sign in";
    $("auth-switch").textContent = signingUp ? "Already have an account? Sign in" : "Create a Host account";
    setMessage("auth-message", "");
  }

  function switchAuthMode() {
    if (authBusy) return;
    setAuthMode(authMode === "sign-in" ? "sign-up" : "sign-in");
  }

  function sessionTokenKey(id) { return "storybridge.host-tokens." + id; }

  function saveSessionTokens(id) {
    try {
      window.localStorage.setItem(sessionTokenKey(id), JSON.stringify(childParticipants.map(function (p) {
        return { label: p.label, gender: p.gender, token: p.token, slot: p.slot };
      })));
    } catch (error) { /* storage unavailable: resuming will be read-only */ }
  }

  function loadSessionTokens(id) {
    try {
      var list = JSON.parse(window.localStorage.getItem(sessionTokenKey(id)) || "[]");
      return Array.isArray(list) && list.every(function (p) {
        return p && typeof p.token === "string" && /^[a-fA-F0-9]{64}$/.test(p.token) && Number.isSafeInteger(p.slot);
      }) ? list : [];
    } catch (error) { return []; }
  }

  function forgetSessionTokens(id) {
    try { window.localStorage.removeItem(sessionTokenKey(id)); } catch (error) { /* ignore */ }
  }

  function sessionStatusText(row) {
    if (row.waiting_characters) return "Waiting for characters";
    if (!row.started) return "Not started";
    return row.paused ? "Paused" : "In progress";
  }

  function renderActiveSessions(rows) {
    var panel = $("active-sessions");
    var list = $("active-session-list");
    list.replaceChildren();
    panel.classList.toggle("hidden", !rows.length);
    rows.forEach(function (row) {
      var item = document.createElement("li");
      item.className = "active-session-item";
      var info = document.createElement("div");
      var title = document.createElement("strong");
      title.textContent = row.first_chapter_title;
      var meta = document.createElement("span");
      var updated = new Date(row.updated_at);
      meta.textContent = "Chapter " + (Number(row.chapter) + 1) + " of " + window.StoryBridge.chapterCount(row) + " · " +
        sessionStatusText(Object.assign({ waiting_characters: row.character_setup && !row.has_story }, row)) +
        (Number.isFinite(updated.getTime()) ? " · " + updated.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "");
      info.append(title, meta);
      var actions = document.createElement("div");
      actions.className = "active-session-actions";
      var isCurrent = Boolean(currentSession && currentSession.id === row.id);
      var open = document.createElement("button");
      open.type = "button";
      open.className = "button " + (isCurrent ? "button-outline" : "button-primary");
      open.textContent = isCurrent ? "Open now" : "Open";
      open.disabled = isCurrent;
      open.addEventListener("click", function () { openActiveSession(row.id); });
      var end = document.createElement("button");
      end.type = "button";
      end.className = "button button-outline";
      end.textContent = "End";
      end.addEventListener("click", function () { endActiveSession(row.id); });
      actions.append(open, end);
      item.append(info, actions);
      list.appendChild(item);
    });
  }

  var imageSweepDone = false;

  async function loadActiveSessions() {
    try {
      if (!client || !user) return;
      if (!imageSweepDone) {
        imageSweepDone = true;
        sweepEndedImages();
      }
      var result = await client.from("adventure_sessions")
        .select("id,chapter,chapter_count,started,paused,character_setup,updated_at,generated_story")
        .eq("ended", false).order("updated_at", { ascending: false }).limit(10);
      if (result.error || !Array.isArray(result.data)) return;
      renderActiveSessions(result.data.map(function (row) {
        var copy = Object.assign({}, row);
        copy.has_story = Boolean(row.generated_story);
        copy.first_chapter_title = row.character_setup && !row.generated_story ?
          "Adventure awaiting its first chapter" : window.StoryBridge.chapterTitle(row, 0).trim() || "Untitled adventure";
        delete copy.generated_story;
        return copy;
      }));
    } catch (error) { /* the list is a convenience; ignore failures */ }
  }

  async function sendHeartbeat() {
    if (!client || !user || !currentSession || currentSession.ended) return;
    var result = await client.rpc("parent_heartbeat", { p_session_id: currentSession.id });
    if (result.error) throw result.error;
  }

  async function sendHostPresence() {
    if (!client || !user || !currentSession || currentSession.ended || endingSession) return;
    var sessionId = currentSession.id;
    if (presenceInFlight === sessionId) return;
    presenceInFlight = sessionId;
    var timeout;
    try {
      var result = await Promise.race([
        client.rpc("parent_story_presence", { p_session_id: sessionId }),
        new Promise(function (_resolve, reject) {
          timeout = window.setTimeout(function () { reject(new Error("Connection timed out.")); }, 10000);
        })
      ]);
      if (result.error) throw result.error;
      if (!Number.isFinite(Date.parse(result.data || ""))) throw new Error("Invalid server confirmation.");
      if (currentSession && currentSession.id === sessionId) {
        presenceSessionId = sessionId;
        presenceConfirmedAt = Date.now();
        presenceError = "";
      }
    } catch (error) {
      if (currentSession && currentSession.id === sessionId) {
        presenceError = (error.message || "Connection failed") + " Retrying automatically.";
        console.error("Could not confirm Story Master connection", error);
      }
    } finally {
      window.clearTimeout(timeout);
      if (presenceInFlight === sessionId) presenceInFlight = "";
      if (currentSession && currentSession.id === sessionId) renderParticipantReadiness();
    }
  }

  async function openActiveSession(id) {
    if (endingSession || updatingStory || choiceBusy || (currentSession && currentSession.id === id)) return;
    setMessage("studio-message", "Opening the adventure...");
    try {
      if (currentSession && !await flushDiscussionNotes()) throw new Error("Save the discussion notes before switching adventures.");
      var rowResult = await client.from("adventure_sessions").select("*").eq("id", id).maybeSingle();
      if (rowResult.error) throw rowResult.error;
      if (!rowResult.data || rowResult.data.ended) throw new Error("That adventure has already ended.");
      var saved = loadSessionTokens(id);
      var people = await client.from("adventure_participants")
        .select("slot,label,last_seen_at,ready_at,connection_expires_at,gender,character_name,character_strength,character_item")
        .eq("session_id", id).order("slot");
      if (people.error) throw people.error;
      if (endingSession || returningToModes) return;
      stopLocalTimer();
      childParticipants = saved.length ? saved : [];
      childToken = saved.length ? saved[0].token : "";
      participantStatuses = people.data || [];
      readinessError = "";
      $("participant-links").replaceChildren();
      delete $("participant-links").dataset.sessionId;
      discussionSaveNotice = "";
      choiceBusy = false;
      timerAtZeroSync = false;
      showSession(rowResult.data);
      tickLocalTimer();
      await sendHeartbeat();
      await refreshParticipantReadiness(id);
      setMessage("studio-message", saved.length ? "" :
        "Opened. Preview choices and new player codes are only available in the browser that created this adventure.", !saved.length);
      loadActiveSessions();
    } catch (error) {
      setMessage("studio-message", "Couldn't open the adventure: " + (error.message || "Connection failed."));
    }
  }

  async function endActiveSession(id) {
    if (sessionListBusy || endingSession || returningToModes) return;
    if (currentSession && currentSession.id === id) {
      if (window.confirm("End this adventure on every player's screen?")) await startNewSession();
      return;
    }
    if (!window.confirm("End this adventure on every player's screen?")) return;
    sessionListBusy = true;
    try {
      var rowResult = await client.from("adventure_sessions").select("*").eq("id", id).maybeSingle();
      var ended = await client.rpc("parent_end_adventure", { p_session_id: id });
      if (ended.error) throw ended.error;
      forgetSessionTokens(id);
      if (rowResult.data) await cleanupEndedImages(rowResult.data);
    } catch (error) {
      setMessage("studio-message", "Couldn't end that adventure: " + (error.message || "Connection failed."));
    } finally { sessionListBusy = false; }
    loadActiveSessions();
  }

  var IDLE_LIMIT_MS = 15 * 60 * 1000;
  var activityKey = "storybridge.host-last-active";
  var timeoutNoticeKey = "storybridge.host-timed-out";
  var lastActivityWrite = 0;

  function readLastActivity() {
    try { return Number(window.localStorage.getItem(activityKey)) || 0; } catch (error) { return 0; }
  }

  function touchSignIn(force) {
    var now = Date.now();
    if (!force && now - lastActivityWrite < 15000) return;
    lastActivityWrite = now;
    try { window.localStorage.setItem(activityKey, String(now)); } catch (error) { /* storage unavailable */ }
  }

  function sessionTimedOut() {
    var last = readLastActivity();
    return Boolean(last && Date.now() - last > IDLE_LIMIT_MS);
  }

  async function signOut(timedOut) {
    if (signingOut) return false;
    var messageId = storyModeSelected ? "studio-message" : user ? "mode-message" : "auth-message";
    if (characterBusy) {
      setMessage(messageId, "Wait for character setup to finish before signing out.");
      return false;
    }
    signingOut = true;
    $("sign-out").disabled = true;
    if (currentSession) renderDiscussionNotes(currentSession);
    try {
      if (!await flushDiscussionNotes()) throw new Error("Save the discussion notes before signing out.");
      var signedOut = await window.StoryBridge.signOutHost(client, timedOut ? sessionTimedOut : null);
      if (!signedOut) {
        touchSignIn(true);
        signingOut = false;
        return false;
      }
      window.localStorage.removeItem(activityKey);
      if (timedOut) window.localStorage.setItem(timeoutNoticeKey, "1");
      window.location.reload();
      return true;
    } catch (error) {
      signingOut = false;
      console.error("Host sign-out failed", error);
      if (currentSession) renderDiscussionNotes(currentSession);
      setMessage(user ? messageId : "auth-message", "Couldn't complete sign-out: " + error.message);
      return false;
    } finally { $("sign-out").disabled = false; }
  }

  async function expireSignIn() {
    return await signOut(true);
  }

  async function init() {    try {
      client = window.StoryBridge.getClient();
      try {
        if (!window.StoryBridgeReviews) throw new Error("Review script not loaded.");
        window.StoryBridgeReviews.bind(client);
      } catch (error) {
        console.error("Could not start review moderation", error);
        $("review-load-error").classList.remove("hidden");
      }
      $("sign-in").disabled = false;
      $("auth-switch").disabled = false;
      $("auth-script-status").classList.add("hidden");
      var result = await client.auth.getSession();
      if (result.error) throw result.error;
      try {
        if (window.localStorage.getItem(timeoutNoticeKey)) {
          window.localStorage.removeItem(timeoutNoticeKey);
          setMessage("auth-message", "You were signed out after 15 minutes of inactivity. Please sign in again.");
        }
      } catch (error) { /* storage unavailable */ }
      var timedOutAtStart = Boolean(result.data.session && sessionTimedOut());
      if (result.data.session) user = result.data.session.user;
      if (timedOutAtStart && await expireSignIn()) return;
      if (result.data.session) {
        if (!timedOutAtStart) touchSignIn(true);
        setAuthenticated(true);
        loadActiveSessions();
      }
      client.auth.onAuthStateChange(function (_event, session) {
        user = session ? session.user : null;
        setAuthenticated(Boolean(user));
        if (!user) {
          if (mysterySession) clearMysteryReview();
          currentSession = null;
          childToken = "";
          playersConfirmed = false;
          updateParticipantFields();
          stopLocalTimer();
          $("active-sessions").classList.add("hidden");
        } else if (pollTimer === null) {
          pollTimer = window.setInterval(pollSession, 3000);
        }
        if (user) { if (!sessionTimedOut()) touchSignIn(true); loadActiveSessions(); }
      });
      if (user && pollTimer === null) pollTimer = window.setInterval(pollSession, 3000);
      ["pointerdown", "keydown", "touchstart"].forEach(function (name) {
        document.addEventListener(name, function () { if (user) touchSignIn(false); }, { passive: true });
      });
      window.setInterval(function () { if (user && sessionTimedOut()) expireSignIn(); }, 30000);
      window.setInterval(sendHostPresence, 30000);
      document.addEventListener("visibilitychange", function () {
        if (!document.hidden && user && sessionTimedOut()) expireSignIn();
      });
    } catch (error) {
      setMessage("auth-message", error.message);
    }
  }

  $("auth-form").addEventListener("submit", authenticate);
  $("signup-terms-content").addEventListener("scroll", updateSignupTermsScroll);
  window.addEventListener("resize", updateSignupTermsScroll);
  $("signup-terms-agree").addEventListener("click", function () { finishSignupTerms(true); });
  $("signup-terms-decline").addEventListener("click", function () { finishSignupTerms(false); });
  $("signup-terms-dialog").addEventListener("cancel", function (event) { event.preventDefault(); finishSignupTerms(false); });
  $("signup-terms-dialog").addEventListener("keydown", function (event) {
    if (event.key === "Escape") { event.preventDefault(); finishSignupTerms(false); }
  });
  $("signup-terms-dialog").addEventListener("close", function () {
    if (!$("signup-terms-dialog").open && signupTermsResolve) finishSignupTerms(false);
  });
  $("choose-story-mode").addEventListener("click", function () {
    storyModeSelected = true;
    setAuthenticated(Boolean(user));
  });
  $("auth-switch").addEventListener("click", switchAuthMode);
  $("adventure-form").addEventListener("submit", createSession);
  $("update-session").addEventListener("click", updateAdventure);
  if (window.StoryBridgeKeepsake) window.StoryBridgeKeepsake.setup(function () { return currentSession; });
  $("toggle-timer").addEventListener("click", toggleTimer);
  $("start-early").addEventListener("click", startEarly);
  $("unlock-choice").addEventListener("click", unlockNextChoice);
  $("stage-sound").addEventListener("click", toggleStageChime);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) {
      if (stageBaseTitle) {
        document.title = stageBaseTitle;
        stageBaseTitle = "";
      }
      if (user && currentSession) pollSession();
      if (user && currentSession) sendHostPresence();
    }
  });
  $("new-session").addEventListener("click", startNewSession);
  $("return-modes").addEventListener("click", returnToModes);
  var updateConceptCount = window.StoryBridge.bindCharacterCounter($("concept"), $("concept-count"));
  $("reset-fields").addEventListener("click", function () {
    $("concept").value = "";
    updateConceptCount();
    if (!currentSession) {
      participantValues = [];
      playersConfirmed = false;
      updateParticipantFields();
    }
    previewDraft();
    setMessage("studio-message", "");
    window.StoryBridge.toast(currentSession ?
      "Story Concept cleared. The saved adventure is unchanged." :
      "Story Concept, player names, and illustration choices cleared.");
  });
  $("sign-out").addEventListener("click", function () {
    if (!signingOut && window.StoryBridge.confirmHostSignOut()) signOut(false);
  });
  $("concept").addEventListener("input", function () {
    previewDraft();
  });
  $("discussion-note").addEventListener("input", queueDiscussionNote);
  $("complete-discussion").addEventListener("click", completeDiscussion);
  $("retry-discussion-note").addEventListener("click", flushDiscussionNotes);
  $("mystery-generate-case").addEventListener("click", generateMysteryCase);
  $("mystery-approve-case").addEventListener("click", approveMysteryCase);
  $("mystery-generate-opening").addEventListener("click", generateMysteryOpening);
  $("mystery-retry-image").addEventListener("click", loadMysteryImage);
  $("mystery-approve-draft").addEventListener("click", function () { decideMysteryDraft(true); });
  $("mystery-reject-draft").addEventListener("click", function () { decideMysteryDraft(false); });
  if (window.STORYBRIDGE_CONFIG && window.STORYBRIDGE_CONFIG.mysteryPreview === true) {
    $("mystery-mode-field").classList.remove("hidden");
  }
  window.StoryBridge.watchSessionActivity(sendHeartbeat, function (error) {
    console.error("Could not record adventure activity", error);
    setMessage("studio-message", "Couldn't record adventure activity: " + error.message);
  });
  window.addEventListener("beforeunload", function (event) {
    if (!discussionDrafts.size && !discussionSavePromise) return;
    event.preventDefault();
    event.returnValue = "";
  });
  $("story-tone").addEventListener("change", function () {
    previewDraft();
  });
  function updateDifficultyGuide() {
    $("difficulty-guide").textContent = $("story-audience").value === "adult" ?
      "Adults (16+): Easy is gentle, Medium is moderate, Hard is more demanding." :
      "Children: Easy ages 5–9, Medium ages 10–12, Hard ages 13–15. These are guides, not limits.";
  }
  $("story-audience").addEventListener("change", function () {
    updateDifficultyGuide();
    updateParticipantFields();
    previewDraft();
  });
  $("story-difficulty").addEventListener("change", previewDraft);
  $("story-language").addEventListener("change", changeStoryLanguage);
  $("character-setup").addEventListener("change", updateParticipantFields);
  $("child-count-input").addEventListener("input", function () {
    playersConfirmed = false;
    updateParticipantFields();
  });
  $("player-mode").addEventListener("change", function () {
    playersConfirmed = false;
    updateParticipantFields();
  });
  $("confirm-players").addEventListener("click", confirmPlayers);
  $("edit-players").addEventListener("click", function () {
    playersConfirmed = false;
    updateParticipantFields();
    $("player-mode").focus();
  });
  $("duration-target").addEventListener("input", updateDuration);
  $("duration-allowance").addEventListener("input", updateDuration);
  $("duration-apply").addEventListener("click", function () {
    try {
      $("chapter-count-input").value = String(pacingRecommendation().chapters);
    } catch (error) {
      updateDuration();
      return;
    }
    updateDuration();
  });
  $("chapter-count-input").addEventListener("input", updateDuration);
  $("challenge-count-input").addEventListener("input", function () { updateDuration(); previewDraft(); });
  $("scramble-count-input").addEventListener("input", function () { updateDuration(); previewDraft(); });
  $("dice-count-input").addEventListener("input", function () { updateDuration(); updateAdvancedStorySummary(); });
  $("dice-count-input").addEventListener("invalid", function () { $("advanced-story-options").open = true; });
  $("challenge-source").addEventListener("change", function () { updateAdvancedStorySummary(); previewDraft(); });
  $("personalized-ending").addEventListener("change", function () { updateAdvancedStorySummary(); previewDraft(); });
  $("character-player").addEventListener("change", renderSelectedCharacterPlayer);
  $("gm-save-character").addEventListener("click", saveGameMasterCharacter);
  $("retry-character-generation").addEventListener("click", retryCharacterGeneration);
  $("story-plan-text").addEventListener("input", function () {
    storyPlanDirty = Boolean(storyPlan && $("story-plan-text").value !== storyPlan.plan);
    renderStoryPlan();
  });
  $("story-plan-refresh").addEventListener("click", function () {
    if (!currentSession || storyPlanBusy ||
        (storyPlanDirty && !window.confirm("Discard your unsaved plan edits and refresh?"))) return;
    storyPlanStatus = "";
    var sessionId = currentSession.id;
    if (storyOpeningUncertain) {
      pollSession().then(function (refreshed) {
        if (!currentSession || currentSession.id !== sessionId) return;
        if (!refreshed) {
          storyPlanStatus = "The adventure couldn't be refreshed. Check your connection before retrying.";
          renderStoryPlan();
          return;
        }
        storyOpeningUncertain = false;
        refreshStoryPlan(sessionId);
      });
    } else refreshStoryPlan(sessionId);
  });
  $("story-plan-generate").addEventListener("click", function () { prepareStoryPlan(false); });
  $("story-plan-save").addEventListener("click", function () { prepareStoryPlan(true); });
  $("story-plan-approve").addEventListener("click", approveStoryPlan);
  $("story-plan-opening").addEventListener("click", createPlannedOpening);
  $("story-plan-unlock-characters").addEventListener("click", unlockPlanCharacters);
  $("suggest-twist").addEventListener("click", suggestStoryTwist);
  $("story-instruction").addEventListener("input", editStoryInstruction);
  $("save-story-instruction").addEventListener("click", function () {
    setStoryTwist($("story-instruction").value);
  });
  $("apply-twist").addEventListener("click", editStorySuggestion);
  $("dismiss-twist").addEventListener("click", function () {
    twistCandidate = "";
    twistStatus = "Suggestion dismissed.";
    renderStoryTwist();
  });
  $("remove-twist").addEventListener("click", function () { setStoryTwist(null); });
  $("retry-story-instruction").addEventListener("click", loadStoryTwist);
  $("replace-challenge").addEventListener("click", function () { manageChallenge("replace"); });
  $("skip-challenge").addEventListener("click", function () { manageChallenge("skip"); });
  $("preview-image").addEventListener("error", handleExampleImageError);
  if ($("preview-image").complete && !$("preview-image").naturalWidth) handleExampleImageError();
  updateParticipantFields();
  updateDuration();
  updateAdvancedStorySummary();
  if (window.StoryBridgePersonalChat) window.StoryBridgePersonalChat.create({
    mode: "story", role: "host", getContext: function () {
      return client && user && currentSession && !currentSession.ended &&
        !currentSession.ended_by_parent && !currentSession.completed_by_players && !endingSession ?
        {client: client, id: currentSession.id} : null;
    }
  });
  init();
}());
