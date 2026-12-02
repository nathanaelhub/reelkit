# The polish pass

A reel can pass `npm run check` and still lose people in the first second. Once it checks clean, do this pass before handing it over. These are the changes that improved reels the most.

## Hook in frame 1

People decide in 2 to 3 seconds, and many first see frame 1 as a still (a grid, autoplay off). So frame 1 has to work on its own.

- The subject is already on screen at frame 0. No fade from black, no slow zoom out of nothing, no title card on its own. If there is a title, put it over the subject.
- The voice starts by about 0.3 s. Check scene 1's first word in `timeline.json` (`scenes[0].words[0].start`). reelkit trims silence from the start of each clip, so a late start means something sits before the voice (a silent intro scene, a footage lead-in): cut it.
- A visual hit lands on the hook's key word, inside the first 2 seconds.
- Test it: `ffmpeg -ss 0 -i out/<slug>.mp4 -frames:v 1 hook.jpg`, open it, and ask whether you would stop scrolling for that still.

## Word captions

- **From the script, timed to the voice.** reelkit builds captions from `say` and the word times in `timeline.json`, so names and numbers are spelled right. Don't replace them with a speech-to-text transcript, which misspells exactly those. For filmed speech, fix the wording in `say`.
- **2 to 4 words per card, current word highlighted.** The built-in captions do this (up to 3 words, the spoken word in the accent colour). Keep it unless the taste says otherwise.
- **A backing plate on bright footage.** White type with an outline disappears on bright sky, sea or sand. On photo and footage reels give each word a pill in reel.html's `<style>`: `#stage #captions .w { background: rgba(0,0,0,.55); padding: 2px 16px; border-radius: 16px; }` (no transitions; the check fails on them).
- **Inside the safe area.** Captions sit at y ≈ 1240 to 1440. Look at `safe-zones.jpg` from `npm run ship`: no caption in the shaded bottom or right areas.
- **Never on top of other text.** The check warns when something collides with the caption band; move it, or set `data-captions="top"` on the scene. Top puts captions at y 230, where headlines sit, so that scene's headline moves or goes.
- **None on the still end card.** Set `data-captions="off"` on the outro so the end card stands clean.

## Tighten

- Something changes every 2 to 3 seconds: a cut, a word-synced hit, a camera move, a number counting. The check flags frozen stretches of 2.5 s or more; treat 2 s as the real limit.
- Cut words before adding effects. A slow scene usually has too many words in `say`; then lower its `pause`.
- Cut on the beat when music leads. With a `score.js` bed a beat falls every 60/bpm seconds; nudge a scene's `pause` or `min` so the next scene starts on one, and put a sound under the cut only if there is a visual hit there.
- The end card holds long enough to read (about 2 s), and no longer.

## Review loop

Contact sheets shrink frames until defects vanish. After the render, look at full size too:

1. The contact sheets from `npm run check`.
2. Enlarged frames: frame 1, one caption card in the brightest scene, the end card, and every place you changed. `ffmpeg -ss <t> -i out/<slug>.mp4 -frames:v 1 f.jpg`; for a close look at the caption band add `-vf crop=1080:420:0:1130`.
3. Write down what is wrong, fix it, and render again (`--from` / `--to` for just that section while fixing, then the whole reel).

Do at least one fix round even when the first look seems fine. The second look usually finds something the first one missed.

## Defects to look for

| Defect | Fix |
|---|---|
| Captions unreadable on bright sky, sea or snow | backing plate (above), or move captions over a darker part |
| Two text layers colliding (caption over a headline, a label over a title) | move one; `data-captions="top"` or `"off"`; one text layer at a time |
| Empty frames (blank or black at a cut, an image not loaded yet) | check the frames either side of each cut; every image in `assets/` |
| Glitch bars at the edges (a sliver of another scene or the background) | photo covers the full frame; lower a depth move's `data-amount` (tearing starts above 0.1) |
| Stiff, repeated poses (a character in the same pose, the same move every scene) | vary the pose and the move scene to scene; a loop on what stands still |
| A real place drawn as a generic cone, pyramid or blob | draw its real outline from reference photos or frames of the footage; people know the shape of their own mountain, harbour or building |
| Visual and narration disagree (the number on screen isn't the one said) | change the screen, not the voice |

Hand over only after the fix round, and say in one line what the polish pass changed.
