// Myanmar voice commands. A command only matches when the whole utterance is the phrase,
// so normal sentences containing these words are never treated as commands.

const COMMANDS = [
  { command: "stop", phrases: ["ပြီးပြီ", "ရပ်ပါ"] },
  { command: "newline", phrases: ["စာကြောင်းအသစ်", "လိုင်းအသစ်"] },
  { command: "delete_last_sentence", phrases: ["နောက်ဆုံးစာကြောင်းဖျက်", "နောက်ဆုံးစာကြောင်းဖျက်ပါ"] },
  { command: "copy", phrases: ["ကော်ပီကူး", "ကော်ပီကူးပါ"] },
];

function normalizeForMatch(text) {
  return String(text || "")
    .replace(/[\s။၊,.!?;:"'“”‘’\-]+/g, "")
    .toLowerCase();
}

const LOOKUP = COMMANDS.flatMap(({ command, phrases }) =>
  phrases.map((phrase) => [normalizeForMatch(phrase), command])
);

function parseCommand(text) {
  const key = normalizeForMatch(text);
  if (!key) return { text, command: null };
  const hit = LOOKUP.find(([phrase]) => phrase === key);
  return hit ? { text: "", command: hit[1] } : { text, command: null };
}

module.exports = { parseCommand, COMMANDS };
