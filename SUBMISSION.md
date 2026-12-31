# Devpost submission: SupplierCheck UK

Paste each block into the matching field on the Twilio Voice AI Hackathon submission form (https://twilio.devpost.com/). Replace the three placeholders in square brackets before submitting.

---

## Project name

SupplierCheck UK

## Elevator pitch (tagline)

Call before you pay: a Twilio ConversationRelay phone agent that checks any UK supplier against Companies House and The Gazette and says, out loud, whether it's safe to trade.

## Track

Track 1: The Voice AI Agent

## About the project

### Inspiration

Every year, small UK businesses lose deposits and unpaid invoices to suppliers and customers that were already dissolved, in liquidation, or quietly failing to file accounts. The facts that would have warned them are free and public on Companies House and in The Gazette, but checking means sitting at a laptop, searching the right register, and knowing what "confirmation statement overdue" or "Companies House default address" actually means. A builder on a site, a courier between drops, or a bookkeeper on the phone to a client can't do that. They can make a phone call.

### What it does

SupplierCheck UK is a phone line. You call it and say something like "Can you check Greggs Carpentry Limited?" or read out a company number. Within a few seconds it answers in a British voice with a verdict first (low risk, caution, high risk, or do not trade), then the one or two reasons that matter most:

- company status: active, dissolved, liquidation, administration, receivership
- overdue accounts or confirmation statements
- a registered office moved to the Companies House default address
- insolvency notices in The Gazette in the last two years
- a very young company, or several recent officer resignations

You can interrupt it mid-sentence, change your mind ("Actually, check Othership Ltd"), or ask follow-ups: "Who are the directors?", "Any charges?", "Anything in the Gazette?", "Why?". If several companies share a name, it reads out up to three with their status and town and asks which one you mean. Company numbers read out digit by digit, including "oh" and "double eight", are understood.

A live web dashboard shows the transcript, every register lookup, and a verdict card as the call happens, which makes the reasoning visible.

### How it uses Twilio

Twilio ConversationRelay answers the call and handles speech recognition, the British English voice, turn-taking and barge-in. It connects to our server over a WebSocket. We tuned it for this use case:

- `language="en-GB"` for a British voice and UK transcription
- `interruptible="speech"` with `interruptSensitivity="medium"` and `ignoreBackchannel="true"`, so callers can cut in but "yeah" and "okay" don't stop the answer
- `hints` for words callers actually say: Companies House, company number, liquidation, dissolved, Gazette, directors
- DTMF detection enabled

On our side we stream the model's reply to Twilio sentence by sentence, so the caller hears the start of the answer while the rest is still being generated. While a register lookup runs, the agent says a short filler such as "Thanks, I'm checking the register and The Gazette now." When Twilio reports an interruption, we trim the agent's last reply to `utteranceUntilInterrupt`, so the model only remembers what the caller actually heard.

### How we built it

- Node.js server (Express and ws) exposing the Twilio voice webhook, the ConversationRelay WebSocket, a text API, and a live dashboard fed by server-sent events.
- An LLM with tool calling. Gemini on the free tier is the default, and any OpenAI-compatible endpoint can be used instead. The model decides when to search, assess or compare, and turns the register facts into short spoken replies. It is instructed to give the verdict first and never to state anything the tools didn't return.
- Three tools backed only by free public data: `find_company`, `assess_supplier` and `compare_suppliers`, using the Companies House public register and The Gazette insolvency feed. No paid data and no Companies House key are required.
- A deterministic, explainable risk score. Every point added comes with a plain-English reason, so the spoken answer and the dashboard always agree.
- A built-in rules brain that runs the same tools when no LLM key is configured, and as a safety net if the LLM fails during a call.
- A browser simulator that speaks the ConversationRelay WebSocket protocol, used to test the full conversation flow without a phone.
- Twilio request-signature validation on the webhook and the WebSocket when the auth token is configured. All secrets live in environment variables.

### Challenges we ran into

- Speech recognition mangles company names and numbers. We added recognition hints, a spoken-digit parser, and a disambiguation step that asks rather than guesses when a name is ambiguous.
- Public register pages are HTML, not an API. We wrote parsers for status, overdue warnings, officers and charges, with retries for occasional gateway errors, and kept the official Companies House API as an optional drop-in.
- The Gazette search is fuzzy, so we keep only notices that actually name the company or its number.
- Keeping answers short enough to listen to on a phone, while still giving the reasons behind a verdict.
- ConversationRelay isn't available on Twilio trial accounts, so real phone testing needs an upgraded account.

### Accomplishments that we're proud of

- A verdict a non-expert can act on, with reasons, in one phone call.
- Catching warning signs that a simple status check misses, such as a Gazette insolvency notice or a default registered office on a company still listed as active.
- Natural interruption handling and short, spoken-style answers.
- Running entirely on free public data and free tiers.

### What we learned

Voice agents feel natural when the answer starts fast, stays short, and remembers only what the caller heard. Grounding every sentence in a tool result is what makes a voice agent trustworthy enough to base a payment decision on.

### What's next for SupplierCheck UK

- Text the caller a written summary of the check after the call.
- Add more free UK sources, such as the Food Standards Agency hygiene ratings for food suppliers and Companies House filing history.
- Remember a caller's regular suppliers and call them back if a supplier's status changes.
- Offer it as a machine-readable service that other AI agents can call.

## Built with

Twilio ConversationRelay, Twilio Programmable Voice, Node.js, Express, ws, Google Gemini API, Companies House public register, The Gazette

## Try it out links

- Code repository: https://github.com/shaughandolan/suppliercheck-uk
- Dashboard and simulator: [PUBLIC DASHBOARD URL, if hosted]

## Phone number

[TWILIO PHONE NUMBER IN INTERNATIONAL FORMAT, e.g. +44 ...]

## Demo video

[PUBLIC YOUTUBE LINK]

## Testing instructions (for judges)

1. Dial [TWILIO PHONE NUMBER].
2. After the greeting, say: "Can you check Greggs Carpentry Limited?"
3. Ask: "Who are the directors?"
4. Say: "Actually, check Othership Ltd." You should hear a "do not trade" verdict because the company is in liquidation.
5. Say: "Greggs" and then pick one of the options by saying "the first one".
6. Interrupt the agent while it is speaking to hear it stop and follow you.
7. Say "Goodbye" to end the call.

Register data is live, so details such as notice counts can change. To run it yourself, follow the README in the repository. Without Twilio, the browser simulator on the dashboard runs the same conversation.

## Architecture (optional field)
Caller → Twilio number → POST /voice returns `<Connect><ConversationRelay url="wss://…/ws">` → Twilio streams transcribed caller turns to the server → the agent calls Gemini with the tools find_company, assess_supplier and compare_suppliers → the tools read Companies House and The Gazette and compute the risk score → reply sentences stream back to Twilio as `text` messages → Twilio speaks them. Interruptions arrive as `interrupt` messages and trim the history. Events are pushed to the dashboard over server-sent events.
