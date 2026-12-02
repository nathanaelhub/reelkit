# reelkit

This repo turns a one-line idea into a finished vertical reel (voice, score, animation, captions). When the user asks for a reel, short, TikTok or animated explainer, or gives feedback on one, follow the `make-reel` skill in `.claude/skills/make-reel/SKILL.md` and the guides it points to (`guides/`: script, scenes, style, feedback, voices, polish).

- Reels live in `reels/<slug>/` (script.json, reel.html, timeline.json, voice.mp3, assets/). Finished videos go to `out/`.
- The engine is `engine/kit.js` + `engine/kit.css`; scripts are in `scripts/`. Change the engine only if the user asks for a new capability, and keep it deterministic (every frame a pure function of time).
- `reels/airplane-food/` (animated explainer), `reels/grand-canyon/` (photo story with depth moves, shader transitions and a score) `reels/space-dangers/` (an interview cut into a talk and reframed around the speaker's face) `reels/sky-blue/` (style-neutral drawings, rendered in every style pack) and `reels/moon-photo/` (words behind the subject with cut-outs) are complete worked examples. Style packs live in `styles/` (`npm run styles`). Read one before your first reel.
- Never print or commit `.env`.
- The user can also work in **reelkit studio** (`npm start`, scripts/studio.mjs + studio/): it runs you headless (`claude -p`) for "Make it" and for notes. In that case nobody can answer questions, so make sensible choices and finish.
