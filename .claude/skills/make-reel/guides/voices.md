# Casting voices

The voice is half the reel. A good line read flat loses to an ordinary line read like a person means it. Cast on purpose, by ear, before you build scenes.

## One narrator per reel in a set

When you make several standalone reels at once (a campaign, a launch week, a run of posts for one event), give each its own narrator. One voice across all of them makes them sound like the same reel posted again, and people scroll past the second one. Match the voice to the reel: a warm older voice for a history story, a brighter one for a tips list, a calm one for a slow tour.

A numbered series made with `npm run series` is the exception: there the narrator is the host, so keep one voice (see "Making a series" in SKILL.md) and vary pace and delivery instead.

## Audition with a listening board

Don't pick from a voice list or a name. Make a small board and listen.

1. Take the reel's first line (the hook). That is the line the voice has to win with.
2. `npm run new -- audition "Audition"` and make that line its only scene.
3. For each candidate (3 to 6 is plenty): set `voice` in `reels/audition/script.json`, run `npm run voice -- audition`, and copy `voice.mp3` to `reels/audition/board/a.mp3`, `b.mp3`, … Write which letter is which voice in `board/key.txt`.
4. Put the takes side by side in `board/index.html`, one `<audio controls src="a.mp3">` per letter, and open it. Labelling by letter keeps the pick about the sound, not the name.
5. Pick by ear: does it sound like someone talking, or someone reading? Play the top two again on the reel's hardest line. Then delete `reels/audition/`.

Clips are cached by text and voice settings, so going back to an earlier candidate costs nothing. If nobody can listen (the studio runs you headless), skip the board, keep the reel's voice, and say so when handing over.

For ElevenLabs, offer two takes of the favourite: a steadier one (`"stability": 0.6, "style": 0`) and a looser, natural one (`"stability": 0.4, "style": 0.3`), set in `voice.elevenlabs`. reelkit's default sits close to natural (0.45 / 0.3). Natural usually wins for stories; steadier suits lists and numbers. For Kokoro, try `speed` from 0.95 to 1.1. For Chatterbox, `exaggeration` from 0.4 to 0.7.

## Names and place names

Every new voice gets every name tested again. A respelling that works for one voice or model can come out wrong on the next, so don't carry it across.

- Write 2 to 3 respellings for each name the voice stumbles on, e.g. `"Zylqorb": "zil corb"`, `"zil korb"`, `"ZIL-korb"`. Voice a one-line test with each and keep the one that sounds right.
- When no respelling works, use a phoneme: `{ "cmu": "Z IH1 L K AO0 R B" }` or `{ "ipa": "…" }`. Phonemes work on Kokoro and on ElevenLabs' English models (`eleven_turbo_v2`, `eleven_flash_v2`); other providers say a respelling given beside it (`{ "cmu": "…", "say": "zil corb" }`) or else the written word. See `scripts/voice.mjs` and the pronounce paragraph in `guides/script.md`.
- Keep the pick per voice, in the registry below. When a reel changes voice, change its `pronounce` entries too.
- Screen text, captions and `@word` cues keep the real spelling. Only the voice hears the respelling.
- Check by listening, or run speech-to-text on the clip. If you can't listen, say which names you couldn't confirm.

## Licence before you publish

Check that the voice's plan or licence allows commercial use before anything is posted for a business or sold.

- **ElevenLabs:** the free plan has no commercial licence and needs "elevenlabs.io" credited in the title. Audio made while on the free plan stays non-commercial even after you upgrade, and so does audio from beta models or features. Make the finals on a paid plan: delete `reels/<slug>/.voice-cache/` first, or the cache hands back the free-plan clips.
- **OpenAI:** its usage policy asks you to tell listeners the voice is AI-generated.
- **Kokoro** (Apache-2.0 weights) and **Chatterbox** (MIT) are fine to publish. Chatterbox clones only a voice the user owns or has permission to use.
- **Piper:** each voice has its own licence and many are non-commercial. **macOS `say`** is for personal, non-commercial use.

Check the current terms when it matters; plans change.

## Spend characters carefully

Paid voices bill per character, including every retry.
- Audition with one short line, not the whole script.
- Let the cache work: change one scene and only that scene re-voices. Changing the voice or its settings re-voices every scene.
- Never call a paid voice in a loop (retries, "try ten variants", a watch script). Run it once, listen, decide.
- Before a big run, count the characters in the `say` lines and compare with what's left on the plan.

## Keep a cast registry

A few lines that say which voice is used where, so the next reel doesn't reuse a voice by accident or lose a name fix. Keep it with the brand, e.g. a `## Cast` table in `taste/<brand>/taste.md` (private: `taste/` is gitignored), or in the campaign plan:

| reel | provider · voice | settings | names that worked |
|---|---|---|---|
| harbour-history | elevenlabs · Voice A (id) | stability 0.4, style 0.3 | "Zylqorb" → `{ cmu: … }` |
| market-tips | kokoro · bf_emma | speed 1.05 | "Zylqorb" → "zil corb" |

Read it before casting the next reel.
