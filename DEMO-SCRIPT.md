# Demo video script: SupplierCheck UK

Target length: about 2 minutes 30 seconds. The limit is under 3 minutes, and judges don't have to watch past 3 minutes. The rules ask for footage of the project working on a real call, and the guidance says to show a live call working in the first 10 to 15 seconds.

## Before recording

- Twilio number connected to the upgraded account, server running, tunnel running, `PUBLIC_URL` set, Gemini key set (dashboard header shows `Brain: gemini`).
- Open the dashboard (http://localhost:3000 or your public URL) on the laptop, full screen.
- Put your phone on speaker next to the laptop, or record the phone screen separately and place it picture-in-picture.
- Do one rehearsal call so the register lookups are cached and fast.
- Check the live results on the day. The lines below use results from 30 December 2026. If a verdict or notice count has changed, say what the agent actually says.
- Record your voice only. No music, and no third-party logos on screen.

## Script

| Time | Screen | Say (word for word) |
| --- | --- | --- |
| 0:00–0:06 | Dashboard open. Dial the Twilio number on speaker. | (Dial tone, then the agent answers.) |
| 0:06–0:15 | Agent greeting plays. Dashboard shows "Call started". | Agent: "Hello, you're through to SupplierCheck. Tell me the name or company number of the supplier you'd like me to check." |
| 0:15–0:30 | Say the line. Dashboard shows the lookup and the green "low risk" verdict card. | You: "Can you check Greggs Carpentry Limited?" |
| 0:30–0:40 | Agent replies. | Agent (expected): "Greggs Carpentry Limited ... Verdict: low risk. The company is active on the register. Accounts are up to date ..." |
| 0:40–0:55 | Title card or stay on dashboard. Voice-over. | Voice-over: "This is SupplierCheck UK. Small businesses lose deposits to suppliers that are already dissolved or in liquidation. The warning signs are free on Companies House and in The Gazette, but nobody checks them from a building site or a van. So we made it a phone call." |
| 0:55–1:12 | Say the line, then interrupt the agent while it is talking by saying the next line over it. Dashboard logs "Caller interrupted". | You: "What about Othership Ltd?" ... then, while it answers: "Sorry, who are the directors?" |
| 1:12–1:25 | Agent stops, answers the new question. Verdict card turns red: "do not trade". | Agent (expected): answers about the directors, and the verdict "do not trade", because Othership Ltd is in liquidation, with insolvency notices in The Gazette. |
| 1:25–1:35 | Voice-over over the red verdict card. | Voice-over: "Callers interrupt and change their minds, so SupplierCheck stops talking, keeps only what you actually heard, and follows you. Here it caught a company in liquidation, with three insolvency notices in The Gazette." |
| 1:35–1:50 | Say the line. Dashboard lists three matches. | You: "Can you check Greggs?" Agent (expected): "I found several companies. 1: Greggs PLC ... Which one do you mean?" You: "The first one." |
| 1:50–2:00 | Say the number digit by digit. | You: "And the number one one six one zero seven two nine." Agent (expected): identifies Othership Ltd and repeats the verdict. |
| 2:00–2:20 | Switch to the architecture diagram from the README (or a slide of it). | Voice-over: "Twilio ConversationRelay answers the call and handles speech recognition, a British voice, turn-taking and barge-in. It streams the conversation to our Node server, which uses Gemini with three tools: find a company, assess a supplier, and compare two suppliers. The tools read the free public Companies House register and The Gazette, and a fixed, explainable scoring rule turns those facts into the verdict, so the agent never invents a fact. Replies stream back sentence by sentence to keep the call quick." |
| 2:20–2:32 | Back to the dashboard. Say goodbye. | You: "That's all, thanks, goodbye." Agent: "Thanks for calling SupplierCheck. Goodbye." Voice-over: "SupplierCheck UK: call before you pay." |

## After recording

- Trim dialling, loading and silences. Keep it under 3 minutes.
- Upload to YouTube as **Public** (not Unlisted), and copy the link into the submission.
