// Drives the server through the ConversationRelay message protocol, like a phone call.
// Usage: node scripts/simulate-call.js [port] "utterance 1" "utterance 2" ...
const WebSocket = require("ws");
const port = process.argv[2] || process.env.PORT || 3000;
const turns = process.argv.slice(3);
if (!turns.length) turns.push("Can you check Greggs Carpentry Limited?", "Who are the directors?", "Actually, check Othership Ltd", "Goodbye");
const ws = new WebSocket("ws://localhost:" + port + "/sim");
let buf = "";
let i = -1;
ws.on("open", () => ws.send(JSON.stringify({ type: "setup", callSid: "SIM" + Date.now() })));
ws.on("message", (m) => {
  const j = JSON.parse(m.toString());
  if (j.type !== "text") return;
  buf += j.token;
  if (!j.last) return;
  console.log("AGENT:  " + buf.trim());
  buf = "";
  i++;
  if (i < turns.length) {
    console.log("CALLER: " + turns[i]);
    ws.send(JSON.stringify({ type: "prompt", voicePrompt: turns[i], lang: "en-GB", last: true }));
  } else {
    ws.close();
  }
});
setTimeout(() => { console.error("Timed out"); process.exit(1); }, 90000).unref();
