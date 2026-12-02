# Turning feedback into edits

Treat notes like a real editor would: find the smallest change that fixes the feeling, make it, check, re-render, say what you changed.

| They say | Usually means | Change |
|---|---|---|
| "feels off" / "boring" | dead air or a weak hit | find scenes where the check reports long stills; add a word-synced beat; stronger transition at that point |
| "hook is weak" | first 2s don't create a question | rewrite scene 1 `say` as a question or a claim that sounds wrong; bigger, faster visual hit on the key word |
| "too slow" / "drags" | too many words, long pauses | cut words in `say`, lower `pause`, raise `voice.speed` to 1.1 |
| "too fast" / "can't read it" | text appears and leaves too quickly | add `min` to the scene, fewer on-screen words, bigger type |
| "scene N is confusing" | visual doesn't match narration | redo that scene's hero visual so it shows exactly what's being said |
| "make X bigger / move X" | literal | edit the inline style in reel.html |
| "different voice" | provider/voice setting | audition a few by ear (`guides/voices.md`), change `voice` in script.json, re-voice (all scenes re-voice) |
| "captions in the way" / "can't read the captions" | collision, or bright footage behind them | `data-captions="top"` or move content up; a backing plate (`guides/polish.md`) |
| "more like <reference>" | style | ask for one concrete thing they like in it if it's unclear; otherwise adjust theme, type scale, motion amount |

After any `script.json` change: `npm run voice -- <slug>` (only changed scenes are re-voiced), then check. After `reel.html`-only changes: just check. Always look at the contact sheets again before rendering.

## Keep a feedback log

Notes that live only in a chat get given twice. When reels are for a brand or client with a taste, keep their notes in that taste's `taste.md`, in two sections:

```markdown
## Rules
- Captions on a dark plate, never bare on footage. (harbour-tour 2026-03-04, again market-tips 2026-03-11)
- End on the logo card; no call to action in the voice. (stated as a rule, 2026-03-11)

## Feedback log
### 2026-03-11 · market-tips
- "Too fast at the start, I couldn't read the price."
- "Love the music. Always end on the logo, no 'call us' at the end."
### 2026-03-04 · harbour-tour
- "The captions disappear on the water."
```

- **Feedback log:** dated, newest first, one heading per reel, the client's own words in quotes. Don't paraphrase: "too busy" and "too fast" ask for different fixes. Then map each note to an edit with the table above.
- **Rules:** promote a note once it comes up a second time, or as soon as it's stated as a rule ("always", "never", "from now on"). Write it as an instruction and say where it came from. When a new rule contradicts an older rule or note, rewrite or delete the old one so the file never says both. Leave the log lines as they were said; it's the record.
- **Before scripting** any reel with that taste, read Rules, then the latest log entries. Rules win over the guides' defaults.
- **No taste yet?** Create `taste/<brand>/taste.md` with just these two sections. Everything in `taste/` except its README is gitignored, so client notes stay private. `npm run ref` later fills in the measured block and keeps the rest.
