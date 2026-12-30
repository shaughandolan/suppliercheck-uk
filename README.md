# SupplierCheck UK

**A phone line that checks a UK supplier before you pay them.** Built for the Twilio Voice AI Hackathon (Track 1: The Voice AI Agent).

A tradesperson, bookkeeper or small-business owner calls the Twilio number and says a supplier's name or company number. SupplierCheck looks the company up on the free public Companies House register, checks The Gazette for insolvency notices, and answers out loud with a verdict: **low risk**, **caution**, **high risk** or **do not trade**, plus the reasons. Callers can interrupt it mid-sentence, pick between companies with similar names, read out a company number digit by digit, and ask follow-ups such as "Who are the directors?", "Any charges?" or "Anything in the Gazette?".

Example (live data, 30 December 2026):

> **Caller:** Actually, check Othership Ltd.
> **SupplierCheck:** OTHERSHIP LTD, company number 1 1 6 1 0 7 2 9. Verdict: do not trade. The company is in liquidation. 3 insolvency notices in The Gazette in the last two years, the latest on 30 December 2026. Would you like the directors, charges, or another company?

## How it works

```mermaid
flowchart LR
  C[Caller on any phone] -->|PSTN call| T[Twilio phone number]
  T -->|POST /voice| S[SupplierCheck server]
  S -->|TwiML: Connect ConversationRelay| T
  T <-->|WebSocket: prompt, text, interrupt| S
  S <-->|streaming and tool calls| L[Gemini free tier or OpenAI-compatible LLM]
  S -->|find_company, assess_supplier, compare_suppliers| CH[Companies House public register]
  S --> G[The Gazette insolvency feed]
  S -->|server-sent events| D[Live dashboard]
```

- **Twilio ConversationRelay** answers the call and handles speech-to-text, text-to-speech, turn-taking and barge-in. It exchanges text with this server over a WebSocket (`/ws`).
- **The agent** (`src/agent.js`) streams the model's reply sentence by sentence, so speech starts quickly. When the caller interrupts, it keeps only the part of its reply that was actually heard (`utteranceUntilInterrupt`), so the conversation history matches what the caller heard.
- **Tools** (`src/tools.js`): `find_company`, `assess_supplier` and `compare_suppliers`.
- **Risk score** (`src/risk.js`): deterministic and explainable. Every point comes with a plain-English reason taken from the register.
- **No LLM key?** A built-in rules brain answers instead, so the call flow can be tested for free. The LLM is used whenever `GEMINI_API_KEY` or `OPENAI_API_KEY` is set. If the LLM fails mid-call, the rules brain answers that turn.
- **Dashboard and simulator** (`public/index.html`): a live transcript, the tool calls and a verdict card, plus a browser simulator that speaks the same ConversationRelay messages, so you can test without a phone.

## Data sources (free, public)

| Source | Used for | Key needed |
| --- | --- | --- |
| Companies House public register pages (`find-and-update.company-information.service.gov.uk`) | Search, status, incorporation, overdue accounts and confirmation statement warnings, registered office, officers, charges | No |
| Companies House REST API | The same data as JSON, used instead if `COMPANIES_HOUSE_API_KEY` is set | Optional, free |
| The Gazette insolvency notices JSON feed | Insolvency notices naming the company | No |

Results are cached for 10 minutes. The verdict is based only on public records and is not financial or legal advice.

## Setup

Requirements: Node.js 20 or newer.

```bash
git clone https://github.com/shaughandolan/suppliercheck-uk.git
cd suppliercheck-uk
npm install
cp .env.example .env
npm start
```

Open http://localhost:3000 and use the simulator: type or speak what the caller says.

Run the tests:

```bash
npm test
node scripts/simulate-call.js 3000 "Greggs" "the first one" "Who are the directors?"
```

### Add the AI model (free)

1. Create a free Gemini API key at https://aistudio.google.com/apikey.
2. Put it in `.env` as `GEMINI_API_KEY=...`.
3. Restart with `npm start`. The dashboard header shows `Brain: gemini`.

Any OpenAI-compatible endpoint also works, through `OPENAI_API_KEY`, `OPENAI_BASE_URL` and `OPENAI_MODEL`.

### Connect Twilio

ConversationRelay is **not available on Twilio trial accounts**. Twilio's trial documentation lists `<ConversationRelay>` and `<Stream>` as blocked verbs, and the hackathon resources page says the same. Real calls need an upgraded Twilio account. The hackathon offers registered entrants a free USD 25 promo code (request it by 22 January 2027, 12:00 pm PT). Twilio's upgrade flow includes a payment-details step, so check whether a card is required before you upgrade.

1. Put `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN` in `.env`. The auth token also turns on validation of Twilio's request signatures.
2. Expose the server over HTTPS, for example with `ngrok http 3000`, and set `PUBLIC_URL` to that https URL.
3. In Twilio Console, open your phone number's Voice configuration. Set **A call comes in** to **Webhook**, `https://YOUR-PUBLIC-URL/voice`, HTTP POST.
4. Call the number from your phone.

Optional outbound call (the server rings a number and runs the same agent):

```bash
curl -X POST https://YOUR-PUBLIC-URL/call -H "Content-Type: application/json" -d '{"to":"+447700900123"}'
```

## Environment variables

See `.env.example`. No secrets are stored in the repository, and `.env` is git-ignored.

## Endpoints

| Path | Purpose |
| --- | --- |
| `POST /voice` | Twilio webhook for incoming calls; returns ConversationRelay TwiML |
| `POST /voice/after` | Called when the ConversationRelay session ends; hangs up |
| `WSS /ws` | ConversationRelay WebSocket |
| `WSS /sim` | The same protocol, for the browser simulator |
| `GET /events` | Server-sent events for the dashboard |
| `POST /api/chat` | Text testing: `{ "sessionId": "x", "text": "..." }` |
| `POST /call` | Start an outbound call to `{ "to": "+44..." }` |
| `GET /health` | Status, brain and data source |

## Project layout

```
src/server.js           HTTP and WebSocket server, TwiML, signature validation, dashboard feed
src/agent.js            Conversation brain: LLM tool loop, streaming, interruptions, rules fallback
src/llm.js              Gemini and OpenAI-compatible streaming adapters, system prompt
src/tools.js            Tool declarations and execution
src/risk.js             Explainable supplier risk score
src/companiesHouse.js   Companies House lookups and HTML parsers
src/gazette.js          The Gazette insolvency notices
src/speech.js           Spoken company numbers, lead-in stripping, TTS clean-up
public/index.html       Dashboard and simulator
scripts/simulate-call.js
test/                   Offline parser and speech tests
```

## Licence

MIT. See [LICENSE](LICENSE). Contains public sector information licensed under the Open Government Licence v3.0.
