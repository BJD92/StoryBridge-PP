(function () {
  "use strict";

  window.StoryBridgeGameEffects = {
    create: function (onFinished) {
      var $ = function (id) { return document.getElementById(id); };
      var sound = $("game-sound");
      var narration = $("game-narration");
      var read = $("game-read-aloud");
      var atmosphere = $("game-atmosphere");
      var celebration = $("game-celebration");
      var audio = null;
      var volume = null;
      var soundEnabled = false;
      var narrationEnabled = false;
      var utterance = null;
      var noticeText = "";
      var previous = null;
      var celebrationNumber = 0;
      var feedbackNumber = 0;
      var turnNumber = 0;
      var pendingTurn = "";
      var pendingWinner = "";
      var seenItem = null;
      var seenItemUse = null;
      var itemAnnouncements = [];
      var Context = window.AudioContext || window.webkitAudioContext;
      var canSpeak = Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance);

      function message(text, error) {
        if (error) console.error(text, error);
        $("game-effects-message").textContent = text;
      }

      function controls() {
        sound.setAttribute("aria-label", Context ? "Sound" : "Sound unavailable");
        sound.setAttribute("title", Context ? "Turn sound " + (soundEnabled ? "off" : "on") : "Sound unavailable");
        sound.setAttribute("aria-pressed", String(soundEnabled));
        narration.setAttribute("aria-label", canSpeak ? "Narration" : "Narration unavailable");
        narration.setAttribute("title", canSpeak ? "Turn narration " + (narrationEnabled ? "off" : "on") : "Narration unavailable");
        narration.setAttribute("aria-pressed", String(narrationEnabled));
        read.disabled = !canSpeak || !noticeText;
      }

      function stopSpeech() {
        if (!utterance) return;
        utterance = null;
        try { window.speechSynthesis.cancel(); }
        catch (error) { message("Couldn't stop narration. Try turning narration off.", error); }
      }

      function speak(text) {
        if (!canSpeak || !text || document.hidden) return;
        stopSpeech();
        try {
          var speech = new window.SpeechSynthesisUtterance(text);
          var voices = window.speechSynthesis.getVoices();
          var voice = voices.find(function (item) { return item.localService && /^en\b/i.test(item.lang); });
          if (!voice) throw new Error("No English device voice is available");
          speech.lang = voice.lang;
          speech.voice = voice;
          speech.rate = 0.9;
          speech.pitch = 1.05;
          speech.onend = function () { if (utterance === speech) utterance = null; };
          speech.onerror = function (event) {
            if (utterance !== speech) return;
            utterance = null;
            narrationEnabled = false;
            controls();
            message("Narration couldn't play. Try Read Aloud or check your device's voices.", event.error);
          };
          utterance = speech;
          message("");
          window.speechSynthesis.speak(speech);
        } catch (error) {
          utterance = null;
          narrationEnabled = false;
          controls();
          message("Narration couldn't start. Try Read Aloud or check your device's voices.", error);
        }
      }

      function chime(kind) {
        if (!soundEnabled || document.hidden) return;
        if (audio.state !== "running") {
          soundEnabled = false;
          controls();
          message("Sound is paused. Tap the speaker icon to enable it again.");
          return;
        }
        try {
          var notes = {
            roll: [220, 330, 260], card: [523, 659, 784],
            correct: [659, 784, 1047], wrong: [330, 220], winner: [523, 659, 784, 1047],
          }[kind];
          notes.forEach(function (frequency, index) {
            var oscillator = audio.createOscillator();
            var gain = audio.createGain();
            var start = audio.currentTime + index * 0.12;
            oscillator.type = "sine";
            oscillator.frequency.value = frequency;
            gain.gain.setValueAtTime(0.0001, start);
            gain.gain.exponentialRampToValueAtTime(1, start + 0.01);
            gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
            oscillator.connect(gain);
            gain.connect(volume);
            oscillator.onended = function () { oscillator.disconnect(); gain.disconnect(); };
            oscillator.start(start);
            oscillator.stop(start + 0.2);
          });
        } catch (error) {
          soundEnabled = false;
          if (volume) volume.gain.value = 0;
          controls();
          message("Sound couldn't play. You can keep playing without sound.", error);
        }
      }

      sound.disabled = !Context;
      narration.disabled = !canSpeak;
      sound.addEventListener("click", async function () {
        if (soundEnabled) {
          soundEnabled = false;
          volume.gain.value = 0;
          controls();
          return;
        }
        sound.disabled = true;
        try {
          if (!audio) {
            audio = new Context();
            volume = audio.createGain();
            volume.connect(audio.destination);
          }
          await audio.resume();
          if (audio.state !== "running") throw new Error("Audio is not running");
          soundEnabled = true;
          volume.gain.value = 0.08;
          message("");
          controls();
          chime("card");
        } catch (error) {
          soundEnabled = false;
          controls();
          message("Sound couldn't start. Tap the sound button again to retry.", error);
        } finally { sound.disabled = false; }
      });
      narration.addEventListener("click", function () {
        narrationEnabled = !narrationEnabled;
        controls();
        if (narrationEnabled) {
          message("");
          speak(noticeText || "Narration is on.");
        } else stopSpeech();
      });
      read.addEventListener("click", function () { speak(noticeText); });

      for (var index = 0; index < 12; index++) {
        var particle = document.createElement("span");
        particle.style.left = (index * 83 % 100) + "%";
        particle.style.top = (index * 37 % 100) + "%";
        particle.style.setProperty("--duration", (14 + index) + "s");
        particle.style.setProperty("--delay", (-index * 2) + "s");
        atmosphere.appendChild(particle);
      }

      function celebrate(text, kind) {
        turnNumber++;
        $("game-turn-announcement").classList.add("hidden");
        if (kind === "winner") pendingTurn = "";
        var number = ++celebrationNumber;
        $("game-celebration-text").textContent = text;
        var confetti = $("game-confetti");
        confetti.replaceChildren();
        if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          for (var index = 0; index < 18; index++) {
            var piece = document.createElement("span");
            var angle = index * Math.PI * 2 / 18;
            piece.style.setProperty("--burst-x", Math.round(Math.cos(angle) * 240) + "px");
            piece.style.setProperty("--burst-y", Math.round(Math.sin(angle) * 240) + "px");
            piece.style.setProperty("--delay", (index % 5 * 0.06) + "s");
            piece.style.background = ["#ffe28a", "#8dffb4", "#d8b4ff", "#75e9ff"][index % 4];
            confetti.appendChild(piece);
          }
        }
        celebration.classList.remove("hidden");
        chime(kind);
        window.setTimeout(function () {
          if (number === celebrationNumber) celebration.classList.add("hidden");
          if (number === celebrationNumber && kind === "winner" && onFinished) onFinished(text);
          if (number === celebrationNumber && kind !== "winner" && itemAnnouncements.length) {
            celebrate(itemAnnouncements.shift(), "card");
          } else if (number === celebrationNumber && kind !== "winner" && pendingTurn) announceTurn(pendingTurn);
        }, kind === "winner" ? 4200 : 2400);
      }

      function announceTurn(text) {
        pendingTurn = text;
        if (!celebration.classList.contains("hidden")) return;
        pendingTurn = "";
        var number = ++turnNumber;
        $("game-turn-announcement-text").textContent = text;
        $("game-turn-announcement").classList.remove("hidden");
        window.setTimeout(function () {
          if (number === turnNumber) $("game-turn-announcement").classList.add("hidden");
        }, 2000);
      }

      function announceItem(text) {
        if (!celebration.classList.contains("hidden")) itemAnnouncements.push(text);
        else celebrate(text, "card");
      }

      function incorrect(text) {
        var number = ++feedbackNumber;
        $("game-feedback-text").textContent = text;
        $("game-feedback").classList.remove("hidden");
        chime("wrong");
        window.setTimeout(function () {
          if (number === feedbackNumber) $("game-feedback").classList.add("hidden");
        }, 4200);
      }

      function reset() {
        previous = null;
        pendingWinner = "";
        pendingTurn = "";
        turnNumber++;
        $("game-turn-announcement").classList.add("hidden");
        noticeText = "";
        stopSpeech();
        soundEnabled = false;
        if (volume) volume.gain.value = 0;
        celebrationNumber++;
        itemAnnouncements = [];
        seenItem = null;
        seenItemUse = null;
        celebration.classList.add("hidden");
        feedbackNumber++;
        $("game-feedback").classList.add("hidden");
        controls();
      }
      document.addEventListener("visibilitychange", function () {
        atmosphere.classList.toggle("is-paused", document.hidden);
        if (volume) volume.gain.value = document.hidden || !soundEnabled ? 0 : 0.08;
        if (document.hidden) stopSpeech();
      });
      window.addEventListener("pagehide", reset);
      controls();

      return {
        roll: function () {
          pendingTurn = "";
          turnNumber++;
          $("game-turn-announcement").classList.add("hidden");
          chime("roll");
        },
        reveal: function (notice) {
          noticeText = notice ? notice.text : "";
          controls();
          if (!notice) {
            stopSpeech();
            if (pendingWinner) {
              celebrate(pendingWinner, "winner");
              pendingWinner = "";
            }
            return;
          }
          chime("card");
          if (narrationEnabled) speak(noticeText);
        },
        update: function (state, slot) {
          atmosphere.dataset.palette = state.theme.palette;
          var move = state.lastMove;
          var moveNumber = move && move.number || 0;
          var answer = state.lastAnswer;
          var item = state.lastItem;
          var used = state.lastItemUse;
          var itemText = "";
          var useText = "";
          if (seenItem === null) seenItem = item && item.number || 0;
          else if (item && item.number > seenItem && state.players[item.slot]) {
            seenItem = item.number;
            itemText = state.players[item.slot].name + " found " + item.item.name + "!";
          }
          if (seenItemUse === null) seenItemUse = used && used.number || 0;
          else if (used && used.number > seenItemUse && state.players[used.slot]) {
            seenItemUse = used.number;
            useText = state.players[used.slot].name + " used " + used.item.name + "!";
          }
          if (state.phase === "finished" && (!previous || previous.phase !== "finished")) {
            itemAnnouncements = [];
            pendingTurn = "";
            turnNumber++;
            $("game-turn-announcement").classList.add("hidden");
            var winnerText = state.players[state.winner].name + " wins the adventure!";
            if (move && move.kind === "card" && move.event) pendingWinner = winnerText;
            else celebrate(winnerText, "winner");
          }
          if (previous && state.phase !== "finished") {
            if (answer && answer.number > previous.answerNumber && state.players[answer.slot]) {
              if (answer.correct) celebrate("Great answer, " + state.players[answer.slot].name + "! +2 points", "correct");
              else incorrect("Good try, " + state.players[answer.slot].name + "! " +
                (answer.explanation ? answer.explanation + (/[.!?]$/.test(answer.explanation) ? " " : ". ") : "") +
                "Keep adventuring!");
            } else if (!answer && previous.phase === "challenge" && ["roll", "offer"].indexOf(state.phase) !== -1 &&
                move && move.kind === "challenge" && moveNumber === previous.moveNumber &&
                state.players[previous.turn].points === previous.points[previous.turn] + 2) {
              celebrate("Great answer, " + state.players[previous.turn].name + "! +2 points", "correct");
            } else if (!answer && previous.phase === "challenge" && ["roll", "offer"].indexOf(state.phase) !== -1 &&
                move && move.kind === "challenge" && moveNumber === previous.moveNumber) {
              incorrect("Good try, " + state.players[previous.turn].name + "! Keep adventuring!");
            }
          }
          if (state.phase === "roll" && (!previous || previous.turn !== state.turn)) {
            announceTurn(state.players[state.turn].name + "'s Turn");
          }
          if (state.phase !== "finished") {
            if (itemText) announceItem(itemText);
            if (useText) announceItem(useText);
          }
          previous = { phase: state.phase, turn: state.turn, moveNumber: moveNumber,
            points: state.players.map(function (player) { return player.points; }),
            answerNumber: answer && answer.number || 0 };
        },
        reset: reset,
      };
    },
  };
}());
