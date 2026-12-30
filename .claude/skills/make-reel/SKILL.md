---
name: make-reel
description: Turn a one-line topic into a finished, voiced, captioned, animated vertical reel (1080x1920 MP4) with reelkit. Use when the user asks to make a reel, short, TikTok, explainer video, or animated video about something, or gives feedback on a reel ("make the hook punchier", "slow down scene 3").
---

# make-reel

You are the editor, animator and narrator. The user types one line ("make a reel about why airplane food tastes so bland"); you hand back an MP4 you have already checked yourself.

Everything runs from the repo root with npm scripts. All paths below are relative to the repo root.

## 0 · Setup (first time in a session)

Run `npm run doctor`. If anything shows ✗, run `npm run doctor -- --fix` and re-run doctor.
- The free default voice is Kokoro (local, open weights, fine for published reels); `doctor -- --fix` downloads it. `ELEVENLABS_API_KEY` in `.env` is an optional upgrade for the most expressive voice. If doctor reports no voice at all, reels are silent drafts; say so once and continue.
- If the only voice is macOS `say` or a Piper voice, tell the user once that Apple licenses `say` for personal, non-commercial use and many Piper voices are non-commercial, so those reels shouldn't be published or sold.
- Never print or commit the contents of `.env`.

## 1 · Taste first (when there is one)

A reel without a reference comes out generic. If the user gives reference links or files, names a brand, or says "like this one":
1. `npm run ref -- <taste> <links or files>` (a name, or an absolute path for a private brand folder). It downloads, measures and writes contact sheets.
2. Open every `refs/*.sheet.jpg` with the Read tool and look. Then fill in the Notes section of `taste/<taste>/taste.md`: pacing, captions and type, colour, motion, sound, do, don't. Be specific ("white condensed caps, two words at a time, bottom third"), not generic ("modern, clean").
3. Set `"taste": "<taste>"` in `script.json`.

If a taste already exists for this brand, read its `taste.md` (its `## Rules` and `## Feedback log` first: they are the client's standing notes) and look at its sheets before writing anything. If the user wants a polished look and there is no taste, ask once for 3 to 5 reels they like before building.

Inspired by, never copied: never reuse a reference's footage, music, wording, logos or exact layouts.

## 2 · Plan the reel

Pick a short kebab-case slug, then `npm run new -- <slug> "<Title>"`. This creates `reels/<slug>/` with `script.json`, `reel.html`, `assets/`.

Read `.claude/skills/make-reel/guides/script.md` and write `reels/<slug>/script.json`:
- 6–10 scenes, 30–55 seconds total. One idea per scene, 8–20 spoken words per scene.
- Scene 1 is the hook and lands in under 2 seconds.
- Each scene has `id`, `say` (exact narration) and `visual` (what the viewer sees, with the word each visual beat lands on).
- If the topic is factual, get the facts right. Check anything you are not sure of (search if you can) and put the source in a kicker or note on screen. Prefer hedged numbers ("up to 30%") over invented precision.

### 2a · Pick a look

`npm run styles` lists the style packs. If the user names a look, or the topic suits one (an explainer → blueprint, a zine-like or fun topic → riso, history → engraving, tech or internet → terminal), set `"style": "<name>"` in script.json and **read `styles/<name>/rules.md` before building scenes**: it sets the palette, type, how to draw and how things move. Draw with the neutral classes (`fill-a`, `fill-b`, `fill-c`, `line`, `label`) and kit.css blocks so the pack restyles everything; don't hard-code colours. To show the user alternatives, render the same reel in other packs: `npm run render -- <slug> --style blueprint` (→ `out/<slug>.blueprint.mp4`). No pack suits? Use a `theme` and the kit's own look.

### 2b · When the user brings footage

- **A talk (interview, talking head, podcast clip):** `npm run footage -- <slug> <file or direct link> --talk`. It copies the video into `footage/`, prints every shot and sentence, writes a shot contact sheet to `out/` (open it), and writes `script.json` with one scene per sentence: `{ "id", "say", "footage": { "src", "cut": [[from, to], …] } }`, pauses already cut. Edit by deleting and reordering scenes, renaming ids (they become `assets/<id>.talk.mp4`), or trimming a scene's `cut` ranges using the word times in `footage/<name>.json`. `say` is Whisper's transcript: fix a mis-heard word there (captions only; the sound is the person's). Never put words in someone's mouth: cut what they said, don't rewrite it.
- `--from/--to` keeps only sentences starting in that range; `--keep` adds to the existing scenes, so a Kokoro-narrated intro can sit before the talk.
- Each talk scene's visual is `<video class="abs" data-clip src="assets/<id>.talk.mp4" data-reframe="face" style="left:0;top:0;width:1080px;height:1920px">`. Footage scenes run straight on (no pause) unless you give `pause`.
- **Look for burned-in text** on the contact sheet (lower thirds, subtitles, logos). A vertical crop cuts it in half; cover it with your own (a dark band with the name) or pick lines where it isn't on screen.
- If the source already has music under the voice, don't add a `bed` in score.js (two musics clash); hits on the chapter words are fine.
- A footage link is remembered in script.json `"sources"` and re-downloaded on a fresh clone. Only use footage the user has the right to use (their own, public domain, or licensed); credit it on screen.
- **Silent b-roll:** `npm run footage -- <slug> <file>` (no `--talk`) to see the shots, then `npm run clip` for the parts you want.
- **A long recording (a stream, podcast, lecture, anything over a few minutes) where the user wants clips:** `npm run highlights -- <file> [--count 5] [--min 20] [--max 60]`. It scans in place (five minutes at a time, resumable; about 7 minutes per hour of recording on Apple silicon, longer on older computers), then prints ranked moments of whole sentences with the reasons each ranked, and writes a contact sheet to `out/<name>-highlights.png` (open it). The ranking is loudness against the recording's own level, opening, pace, reactions and dead air: it can't tell a joke from a shout, so **read every moment's words** and judge which one a stranger would understand and want to finish. Tell the user which you'd pick and why, and let them choose. Then `npm run highlights -- make <name> <n…>` makes `reels/<name>-<n>` with the moment in `footage/moment.mp4` and talk scenes as above; trim each to its setup, payoff and reaction, cut what a stranger doesn't need. Only cut recordings the user may use (their own, or ones they have permission for).

## 3 · Voice it

`npm run voice -- <slug>`

This makes `voice.mp3` and `timeline.json` (scene start/end + every word's timestamp). Read the printed table: it is the timing you animate against. Clips are cached per scene, so later edits only re-voice changed scenes.

- **A skipped word shows in the timings, not the frames.** A hosted voice drops a word it can't say (a `{ "ipa" }` or `{ "cmu" }` entry sent to a model that doesn't read phonemes) and leaves silence; `npm run check` warns on any voiced word lasting under 0.05 s. When you change the provider or model, re-read every `"pronounce"` entry and turn phonemes into respellings where the new model doesn't support them. If you can't hear the audio, say in the hand-over that the timings were scanned, not that the audio was checked.
- Each scene line says how it was timed: `voice` (ElevenLabs), `aligned` (Whisper heard the clip; exact) or `estimated` (spread by word length; `@word` beats may be off by a few tenths). If a scene says estimated, say so when handing over.
- **The user's own voice:** saved voices are listed by `npm run my-voice -- list` (recorded in the studio, or added with `npm run my-voice -- add <file> --mine`). If they give a new recording of themselves, add it that way first, then use `"voice": { "provider": "chatterbox", "chatterbox": { "reference": "voices/<file>", "exaggeration": 0.5 } }`. The first run downloads about 1.5 GB; each line takes a few seconds on CPU. Only clone a voice the user says is theirs or that they have permission to use; refuse to imitate a public figure or anyone else. Raise `exaggeration` (to ~0.7) for livelier delivery.
- Kokoro (`"voice": { "provider": "kokoro", "kokoro": { "voice": "am_michael" } }`) says numbers, money, years and compound words itself, but stops with "Kokoro doesn't know how to say: …" for words outside its dictionary (names, brands). Add each one to `"pronounce"` as a respelling from ordinary words (`"Zylqorb": "zil corb"`) or a phoneme (`{ "cmu": "Z IH1 L K AO0 R B" }` / `{ "ipa": "…" }`), then re-run. English voices: `af_heart af_bella af_nicole af_sarah af_nova am_michael am_adam am_eric am_liam am_onyx am_puck bf_emma bf_isabella bm_george bm_daniel bm_lewis` (a = American, b = British, f/m).

Making several reels at once, picking a voice for a client, or fixing a name the voice says wrong: read `.claude/skills/make-reel/guides/voices.md` before voicing (one narrator per reel in a set, auditioned by ear, names tested per voice, and the licence checked before anything is published).

**Music and labels only (no narrator).** This is a finished reel, not a draft: set `"voice": { "provider": "none" }` and `"captions": false` in `script.json`, give every scene a `"min"` (its length in seconds; without a voice nothing else sets it), and keep a `bed` in the score. Word cues (`@word`) are only estimates with no voice, so time beats in seconds, or with `t` inside a `Reel.on` hook.

## 3b · Score it

`reels/<slug>/score.js` is the music and sound design, written in code (`npm run new` scaffolds one; `engine/score-kit.js` documents the kit). Render runs it automatically.
- `bed({ mood, key, bpm, volume })`: a full backing track. Pick the mood from the topic: `upbeat` for tips and lists, `warm` for stories, `tense` for myths and warnings, `lofi` for calm explainers, `cinematic` for big reveals. Default level sits under the voice; the render also ducks it whenever someone talks.
- Sound effects land on words, the same way animations do: `sfx.hit('@bland')` under a stamp, `sfx.pop('@word')` for things popping on, `sfx.riser('scene-id')` into a reveal, `sfx.tick({ from: '@start', to: '@stop' })` under typing, `sfx.ding('outro')`, `sfx.scenes('whoosh')` on scene changes. Put a sound under every big visual hit and nowhere else.
- `npm run score -- <slug>` renders it alone and prints the peak; fix any clipping warning by lowering a `volume`. `"duck": false` in script.json turns ducking off; `"scoreVolume"` scales the whole score. If the user brings their own track, drop it in as `music.mp3` (and delete score.js if it should be the only music).

## 4 · Animate it

Read `.claude/skills/make-reel/guides/scenes.md` (the full kit reference) and `.claude/skills/make-reel/guides/style.md` (the look). Then write `reels/<slug>/reel.html`: one `<section class="scene" data-scene="<id>">` per script scene, same ids, same order.

Rules that matter most:
- **Sync motion to words.** Use `data-at="@word"` so things land when they are said. Every scene should have a beat on its key word, not just an entrance at 0.
- **Something moves at all times.** No stretch longer than ~2s with nothing changing. Use word-synced beats, `data-loop`, counters, drawing SVG lines.
- **Layout:** text inside x 72–1008. Headlines from y≈230. Main visual between y≈450 and 1180. Captions sit at y≈1240–1440; keep content out of that band, or set `data-captions="top"` / `"off"` on the scene. Nothing important below y 1700 (app UI covers it).
- Positions are absolute (`class="abs"` + inline `left/top`). Never use CSS animations or transitions; all motion comes from data attributes or `Reel.on()` hooks, and all of it runs on springs (`spring`, `spring-snappy`, `spring-bouncy`, `spring:k,c,m`). The check fails otherwise.
- No all-caps centred text on a colour gradient (the check fails on it).
- Visuals: emoji, inline SVG, CSS shapes, the kit's cards/phone/window/stamp/chips, and images in `reels/<slug>/assets/`. Photos should move in depth, not slide: use a depth photo (`<canvas data-depth="assets/x.jpg" data-move="push">`, see the end of scenes.md). Don't download images of real people or use logos/characters you don't own.

## 5 · Check your own work (always, before rendering)

`npm run check -- <slug>`

1. Fix every ✗ error. Fix ⚠ warnings unless you have a reason not to.
2. **Open every contact sheet PNG it lists with the Read tool and actually look.** Lint can't judge taste. Look for: overlapping or cramped elements, text that's hard to read, empty or boring scenes, visuals that don't match the narration, captions covering content, inconsistent style between scenes.
3. If the reel has a taste, the check prints its reference sheets. Look at them beside the reel's sheets and name the three biggest differences (pacing, type, colour, motion). Fix the ones that matter, or say why not.
4. Edit, re-run check, look again. Repeat until clean. Usually 1–3 rounds.

## 6 · Render

`npm run render -- <slug>`. Output: `out/<slug>.mp4`. Use `--draft` for a fast half-res preview, `--from 10 --to 18` to render just a section.

After the render, extract 3–4 frames from the MP4 (`ffmpeg -ss <t> -i out/<slug>.mp4 -frames:v 1 f.jpg`) at transitions and word-synced hits and look at them, so you know the MP4 matches what the check showed.

Then read `.claude/skills/make-reel/guides/polish.md` and do the polish pass: the hook in frame 1, captions that read on any background, something changing every 2–3 s, and at least one fix round on enlarged frames. Render again after the fixes.

Then `npm run ship -- <slug>`: it writes `out/<slug>.ship/` with a cover (`--cover @word` to choose the frame), `safe-zones.jpg` (look at it: no headline, face or key number should sit in the shaded app areas; move it and re-render if one does), captions.srt/.vtt, a draft `post.txt` and platform checks. Put sources in script.json `"credits": ["Photo: …", "Facts: …"]` so the draft post credits them. Fix any ✗ in checks.txt.

Hand over: the MP4 path, its length, the voice used, the ship folder, and one line on anything you'd still improve. If the user is on their own machine, mention `npm run preview -- <slug>` to watch it with audio in the browser.

## Another language

`npm run translate -- <reel> --to es` (es, fr, it, pt) copies a reel to `reels/<reel>-es` with `"language": "es"` and the free voice for that language. To translate it ("translate reels/<reel>-es"):
1. Translate every scene's `say` naturally, for speaking, not word for word. Keep it about as long.
2. In reel.html, translate all on-screen text, and move every `@word` cue to the translated word that carries the same moment (`@three` → `@tres`). Accents are optional in cues.
3. Set `"translated": true` in script.json, then voice, check (it lists any cue still on an English word), score and render as usual.
Your own voice (Chatterbox) speaks English only; filmed speech stays in its language.

## Making a series

When asked to "make the series in series/<name>" (or the studio says so), `series/<name>/series.json` has the count, style and voice, and `source.txt` has the source (or a link to fetch and read).

1. **Read the whole source.** If it's a link, fetch it. Note what it actually says; a series can only claim what the source (or a source you check) supports.
2. **Plan before building**, in `series/<name>/plan.md`: one line per part with its single idea, its hook (under 2 seconds, and different in kind across parts: a number, a question, a surprise, a contrast), and the source passage it rests on. No fact appears in two parts. Order them so part 1 is the strongest standalone, not "part 1 of a lecture"; every part must make sense to someone who never sees the others.
3. **One look and one voice.** Every part uses the series' style pack (or the same theme), the same voice (`"voice"` from series.json: a saved voice → `chatterbox` with `voices/<voice>.wav`; none → Kokoro, one narrator for all), the same score mood and the same end card layout. Vary the scene layouts, not the identity.
4. **Each part:** `npm run new -- <name>-<n> "<title>"` (with `--style` when set), then in its script.json add `"series": { "name": "<name>", "part": n, "of": count }` and `"credits"` naming the source. Then the normal steps 3–6 (voice, score, scenes, check, render, ship). Don't put "Part 2" in the hook; a small "2/5" kicker is fine.
5. **Status as you go:** `npm run series -- status <name>`. Finish every part before handing over; if something blocks one part, finish the others and say which and why.
6. **Hand over:** the list from `npm run series -- status`, the ship folders, and a suggested posting order and spacing (for example one a day).

## 7 · Feedback loop

Read `.claude/skills/make-reel/guides/feedback.md`. If the reel has a taste, add the notes to its Feedback log in the client's own words, and promote repeated ones to Rules (feedback.md shows how). The user will say things like "feels off", "hook is weak", "scene 4 drags", "make the stamp bigger". Map each note to the smallest change:
- Wording, pacing, a scene too long/short → edit `script.json`, then `npm run voice` (only changed scenes re-voice). Word timestamps move, but `@word` references follow automatically.
- Look, layout, motion, timing of a beat → edit `reel.html` only. No re-voice.
- Then check → look at the sheets → render. Say what you changed in one or two lines.
