(function () {
  "use strict";
  var symbols = [
    ["🌟", "Star"], ["🌙", "Moon"], ["☀️", "Sun"], ["🌈", "Rainbow"], ["☁️", "Cloud"],
    ["☄️", "Comet"], ["🪐", "Planet"], ["✨", "Sparkles"], ["🌼", "Daisy"], ["🌷", "Tulip"],
    ["🌳", "Tree"], ["🍀", "Clover"], ["🦋", "Butterfly"], ["🐞", "Ladybird"], ["🐝", "Bee"],
    ["🐉", "Dragon"], ["🦊", "Fox"], ["🦉", "Owl"], ["🐰", "Rabbit"], ["🐻", "Bear"],
    ["🐢", "Turtle"], ["🐧", "Penguin"], ["🐬", "Dolphin"], ["🦄", "Unicorn"], ["🐱", "Cat"],
    ["🐶", "Dog"], ["🚀", "Rocket"], ["📚", "Books"], ["🪁", "Kite"], ["🎈", "Balloon"]
  ];
  window.StoryBridgeClassroomSymbol = function (number) {
    if (!Number.isInteger(number) || number < 1 || number > symbols.length) throw new Error("Classroom symbol is unavailable.");
    return { icon: symbols[number - 1][0], name: symbols[number - 1][1] };
  };
}());
