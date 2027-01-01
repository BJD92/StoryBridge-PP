(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var client = null;
  var authVersion = 0;
  var admin = false;
  var busy = false;
  var feedbackBusy = false;
  var adminAuthBusy = false;

  function reviewCard(review) {
    var item = document.createElement("article");
    item.className = "review-entry";
    var stars = document.createElement("strong");
    stars.className = "review-stars";
    stars.textContent = "★".repeat(review.rating) + "☆".repeat(5 - review.rating);
    stars.setAttribute("aria-label", review.rating + " out of 5 stars");
    var name = document.createElement("strong");
    name.textContent = review.reviewer_type === "player" ? " Player Review" :
      " " + review.first_name + " " + review.last_initial + ". - Host Review";
    var comment = document.createElement("p");
    comment.textContent = review.comment;
    item.append(stars, name, comment);
    return item;
  }

  function enableReviewAutoScroll(target) {
    var section = $("public-reviews-section");
    var toggle = $("review-auto-scroll");
    if (!section || !toggle) return;
    var reducedMotion = typeof window.matchMedia === "function" ?
      window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    var paused = false;
    var hovering = false;
    var pointerActive = false;
    var lastInteraction = 0;
    var originals = Array.from(target.children);
    var copies = [];
    var frame = null;
    var previousTime = null;
    var position = 0;
    var lastWritten = 0;
    var interactionTimer = null;
    var visible = typeof window.IntersectionObserver !== "function";

    function syncAnimation() {
      var inactive = paused || toggle.disabled || document.hidden || hovering || pointerActive || !visible ||
        section.contains(document.activeElement) || Date.now() - lastInteraction < 15000;
      if (inactive && frame !== null) {
        window.cancelAnimationFrame(frame);
        frame = null;
        previousTime = null;
      } else if (!inactive && frame === null && copies.length) {
        previousTime = null;
        frame = window.requestAnimationFrame(animate);
      }
    }

    function animate(time) {
      frame = null;
      if (previousTime === null) {
        position = target.scrollLeft;
      } else {
        if (Math.abs(target.scrollLeft - lastWritten) > 1) position = target.scrollLeft;
        var cycleWidth = copies[0].offsetLeft - originals[0].offsetLeft;
        if (cycleWidth > 0) {
          position = (position + Math.min(time - previousTime, 100) * 0.025) % cycleWidth;
          target.scrollLeft = position;
        }
      }
      lastWritten = target.scrollLeft;
      previousTime = time;
      frame = window.requestAnimationFrame(animate);
    }

    function updateToggle() {
      toggle.disabled = Boolean(reducedMotion && reducedMotion.matches);
      toggle.textContent = toggle.disabled ? "Auto-scroll off (reduced motion)" :
        paused ? "Resume auto-scroll" : "Pause auto-scroll";
      if (toggle.disabled && copies.length) {
        var cycleWidth = copies[0].offsetLeft - originals[0].offsetLeft;
        if (cycleWidth > 0) target.scrollLeft = target.scrollLeft % cycleWidth;
        copies.forEach(function (copy) { copy.remove(); });
        copies = [];
        target.classList.remove("looping");
      } else if (!toggle.disabled && !copies.length) {
        copies = originals.map(function (original) {
          var copy = original.cloneNode(true);
          copy.setAttribute("aria-hidden", "true");
          target.appendChild(copy);
          return copy;
        });
        target.classList.add("looping");
      }
      syncAnimation();
    }

    toggle.classList.remove("hidden");
    toggle.addEventListener("click", function () {
      paused = !paused;
      updateToggle();
    });
    section.addEventListener("mouseenter", function () { hovering = true; syncAnimation(); });
    section.addEventListener("mouseleave", function () { hovering = false; syncAnimation(); });
    section.addEventListener("focusin", syncAnimation);
    section.addEventListener("focusout", function () { window.setTimeout(syncAnimation, 0); });
    function delayAfterInteraction() {
      lastInteraction = Date.now();
      window.clearTimeout(interactionTimer);
      interactionTimer = window.setTimeout(syncAnimation, 15000);
      syncAnimation();
    }
    section.addEventListener("pointerdown", function () {
      pointerActive = true;
      delayAfterInteraction();
    });
    ["pointerup", "pointercancel"].forEach(function (name) {
      document.addEventListener(name, function () {
        if (!pointerActive) return;
        pointerActive = false;
        delayAfterInteraction();
      });
    });
    document.addEventListener("visibilitychange", syncAnimation);
    if (typeof window.IntersectionObserver === "function") {
      var observer = new window.IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting;
        syncAnimation();
      });
      observer.observe(target);
    }
    if (reducedMotion) {
      if (typeof reducedMotion.addEventListener === "function") reducedMotion.addEventListener("change", updateToggle);
      else if (typeof reducedMotion.addListener === "function") reducedMotion.addListener(updateToggle);
    }
    updateToggle();
  }

  async function loadPublicReviews() {
    var target = $("public-reviews");
    if (!target) return;
    try {
      var result = await client.rpc("public_site_reviews");
      if (result.error) throw result.error;
      if (!Array.isArray(result.data)) throw new Error("Invalid reviews response.");
      target.replaceChildren();
      if ($("review-navigation")) $("review-navigation").classList.toggle("hidden", result.data.length < 3);
      if (!result.data.length) {
        target.textContent = "No reviews have been approved yet.";
        return;
      }
      result.data.forEach(function (review) { target.appendChild(reviewCard(review)); });
      if (result.data.length >= 3) enableReviewAutoScroll(target);
    } catch (error) {
      console.error("Could not load site reviews", error);
      if ($("review-navigation")) $("review-navigation").classList.add("hidden");
      target.textContent = "Reviews couldn't be loaded. Please try again later.";
    }
  }

  async function loadAdminReviews() {
    if (!admin) return;
    var version = authVersion;
    var message = $("review-admin-message");
    message.textContent = "Loading reviews...";
    try {
      var result = await client.rpc("admin_site_reviews");
      if (version !== authVersion || !admin) return;
      if (result.error) throw result.error;
      if (!Array.isArray(result.data)) throw new Error("Invalid reviews response.");
      var target = $("admin-reviews");
      target.replaceChildren();
      result.data.forEach(function (review) {
        var item = reviewCard(review);
        var status = document.createElement("p");
        status.textContent = "Status: " + review.status + (review.email_sent ? "" : " · Email notification not confirmed");
        item.appendChild(status);
        [["approved", "Approve"], ["rejected", "Remove from public view"]].forEach(function (action) {
          if (review.status === action[0]) return;
          var button = document.createElement("button");
          button.type = "button";
          button.className = "button button-outline";
          button.textContent = action[1];
          button.addEventListener("click", async function () {
            button.disabled = true;
            message.textContent = "Saving...";
            try {
              var update = await client.rpc("moderate_site_review", {p_id: review.id, p_status: action[0]});
              if (update.error) throw update.error;
              await loadAdminReviews();
            } catch (error) {
              console.error("Could not moderate review", error);
              message.textContent = "Couldn't update the review. Please try again.";
              button.disabled = false;
            }
          });
          item.appendChild(button);
        });
        target.appendChild(item);
      });
      message.textContent = result.data.length ? "" : "No reviews yet.";
    } catch (error) {
      console.error("Could not load review moderation", error);
      if (version === authVersion && admin) message.textContent = "Couldn't load reviews. Please try again.";
    }
  }

  async function updateAuth(session) {
    var version = ++authVersion;
    var signedIn = Boolean(session && session.user);
    if ($("site-review-form")) {
      $("site-review-form").classList.toggle("hidden", !signedIn);
      if (!signedIn) {
        $("site-review-form").reset();
        $("review-message").textContent = "";
        $("review-confirmation").textContent = "";
      }
    }
    if ($("site-feedback-form")) {
      $("site-feedback-form").classList.toggle("hidden", !signedIn);
      if (!signedIn) {
        $("site-feedback-form").reset();
        $("site-feedback-message").textContent = "";
        $("site-feedback-confirmation").textContent = "";
      }
    }
    if (!$("review-admin")) return;
    admin = false;
    $("review-admin").classList.add("hidden");
    $("admin-reviews").replaceChildren();
    if ($("admin-sign-in-panel")) $("admin-sign-in-panel").classList.remove("hidden");
    if ($("admin-sign-out")) $("admin-sign-out").classList.toggle("hidden", !signedIn);
    if (!signedIn) {
      $("review-admin-state").textContent = "Sign in with the administrator account to access this portal.";
      return;
    }
    $("review-admin-state").textContent = "Checking administrator access...";
    try {
      var result = await client.rpc("is_site_review_admin");
      if (version !== authVersion) return;
      if (result.error) throw result.error;
      admin = result.data === true;
      $("review-admin").classList.toggle("hidden", !admin);
      if ($("admin-sign-in-panel")) $("admin-sign-in-panel").classList.toggle("hidden", admin);
      $("review-admin-state").textContent = admin ? "Site review administrator access confirmed." :
        "This account doesn't have administrator access for site reviews. Chat safety access is checked separately.";
      if (admin) await loadAdminReviews();
    } catch (error) {
      console.error("Could not check review administrator access", error);
      if (version === authVersion) $("review-admin-state").textContent =
        "Couldn't check administrator access. Refresh or contact support.";
    }
  }

  async function adminSignIn(event) {
    event.preventDefault();
    if (adminAuthBusy) return;
    adminAuthBusy = true;
    $("admin-sign-in").disabled = true;
    $("admin-sign-out").disabled = true;
    $("admin-auth-message").textContent = "Signing in...";
    try {
      var result = await client.auth.signInWithPassword({
        email: $("admin-email").value.trim(),
        password: $("admin-password").value
      });
      if (result.error) throw result.error;
      if (!result.data || !result.data.session || !result.data.session.user) {
        throw new Error("No signed-in session was returned. Please try again.");
      }
      $("admin-auth-message").textContent = "";
      await updateAuth(result.data.session);
    } catch (error) {
      console.error("Administrator sign-in failed", error);
      $("admin-auth-message").textContent = error.message || "Couldn't sign in. Please try again.";
    } finally {
      $("admin-password").value = "";
      $("admin-sign-in").disabled = false;
      $("admin-sign-out").disabled = false;
      adminAuthBusy = false;
    }
  }

  async function adminSignOut() {
    if (adminAuthBusy) return;
    adminAuthBusy = true;
    $("admin-sign-out").disabled = true;
    $("review-admin-state").textContent = "Signing out...";
    try {
      var result = await client.auth.signOut({scope: "local"});
      if (result.error) throw result.error;
      await updateAuth(null);
    } catch (error) {
      console.error("Administrator sign-out failed", error);
      $("review-admin-state").textContent = "Couldn't sign out. Please try again.";
    } finally {
      $("admin-sign-out").disabled = false;
      adminAuthBusy = false;
    }
  }

  async function invokeAction(body) {
    var result = await client.functions.invoke("story-ai", {body: body});
    if (result.error) {
      var details = result.error.context;
      if (details && typeof details.json === "function") {
        var responseBody = await details.json();
        if (responseBody && typeof responseBody.error === "string") throw new Error(responseBody.error);
      }
      throw result.error;
    }
    return result.data;
  }

  async function submitReview(event) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    $("review-submit").disabled = true;
    $("review-confirmation").textContent = "";
    $("review-message").textContent = "Submitting...";
    try {
      var result = await invokeAction({
        action: "submit_site_review",
        first_name: $("review-first-name").value,
        last_initial: $("review-last-initial").value,
        rating: Number($("review-rating").value),
        comment: $("review-comment").value
      });
      if (!result || result.saved !== true || typeof result.email_sent !== "boolean") {
        throw new Error("Your review may have been saved, but confirmation was unavailable. Contact support before retrying.");
      }
      $("site-review-form").reset();
      $("site-review-details").open = false;
      $("review-message").textContent = "";
      $("review-confirmation").textContent = result.email_sent ?
        "Your Review has been submitted for Review to the Administration Team." :
        "Your Review has been submitted for Review to the Administration Team, but the email notification could not be confirmed.";
    } catch (error) {
      console.error("Could not submit review", error);
      $("review-message").textContent = error.message || "Submission could not be confirmed. Contact support before retrying.";
    } finally {
      busy = false;
      $("review-submit").disabled = false;
    }
  }

  async function submitFeedback(event) {
    event.preventDefault();
    if (feedbackBusy) return;
    feedbackBusy = true;
    $("site-feedback-submit").disabled = true;
    $("site-feedback-confirmation").textContent = "";
    $("site-feedback-message").textContent = "Sending...";
    try {
      var result = await invokeAction({
        action: "submit_site_feedback",
        first_name: $("site-feedback-first-name").value,
        last_initial: $("site-feedback-last-initial").value,
        comment: $("site-feedback-comment").value
      });
      if (!result || result.sent !== true) {
        throw new Error("Feedback delivery couldn't be confirmed. Contact support before retrying.");
      }
      $("site-feedback-form").reset();
      $("site-feedback-details").open = false;
      $("site-feedback-message").textContent = "";
      $("site-feedback-confirmation").textContent = "Feedback has been submitted for Review to the Administration Team.";
    } catch (error) {
      console.error("Could not submit feedback", error);
      $("site-feedback-message").textContent = error.message || "Feedback delivery couldn't be confirmed. Contact support before retrying.";
    } finally {
      feedbackBusy = false;
      $("site-feedback-submit").disabled = false;
    }
  }

  function bind(api) {
    client = api;
    if ($("site-review-form")) $("site-review-form").addEventListener("submit", submitReview);
    if ($("site-feedback-form")) $("site-feedback-form").addEventListener("submit", submitFeedback);
    if ($("refresh-reviews")) $("refresh-reviews").addEventListener("click", loadAdminReviews);
    if ($("admin-sign-in-form")) {
      $("admin-sign-in-form").addEventListener("submit", adminSignIn);
      $("admin-sign-in").disabled = false;
      $("admin-sign-out").addEventListener("click", adminSignOut);
    }
    loadPublicReviews();
    if (!$("site-review-form") && !$("site-feedback-form") && !$("review-admin")) return;
    var initialVersion = authVersion;
    client.auth.onAuthStateChange(function (_event, session) {
      var version = ++authVersion;
      window.setTimeout(function () { if (version === authVersion) updateAuth(session); }, 0);
    });
    ($("review-admin") ? window.StoryBridge.getHostSession(client) : client.auth.getSession()).then(function (result) {
      if (result.error) throw result.error;
      if (initialVersion !== authVersion) return;
      return updateAuth(result.data.session);
    }).catch(function (error) {
      console.error("Could not load review sign-in", error);
      var target = $("review-admin-state") || $("review-load-error");
      if (target) target.textContent = "Review sign-in couldn't be checked. Please refresh.";
      if (target && target.id === "review-load-error") target.classList.remove("hidden");
    });
  }

  window.StoryBridgeReviews = {bind: bind};
  if ($("public-reviews") || $("review-admin")) {
    try {
      bind(window.StoryBridge.getClient());
    } catch (error) {
      console.error("Could not start site reviews", error);
      var target = $("public-reviews") || $("review-admin-state");
      target.textContent = "Reviews couldn't be loaded. Please try again later.";
    }
  }
}());
