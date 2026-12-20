# D1 — Pipeline stages for AI short-video / product-ad production (digest r1-1)

Researcher: D1 subagent. Accessed: 2026-12-20 (all sources). Budget used: 15 tool calls, 8 pages read in full, plus search-result snippets.
Classes: `primary-doc` = official model or vendor docs and blog; `vendor-guide` = tool vendor's how-to (has a commercial interest); `practitioner` = creator or agency account; `press` = trade press.

## Findings (claims)

### A. Overall stage structure

1. **Claim:** A documented professional workflow (invideo) runs as follows: (1) break the script into a shot list; (2) lock character, prop and world references (4 options per asset, pick 1; character sheets with at least 4 turnaround angles plus close-ups); (3) generate storyboard panels per shot (grids of 3–4, pick the best as the continuity anchor); (4) annotate each panel with camera, lens, aspect ratio, lighting, palette, composition, mood and negatives (9 fields); (5) send panel plus annotation to the video model, with an optional approval gate before credits are spent; then (6) a "maker-checker" review of the rough cut against the locked storyboard.
   - Source: https://invideo.io/faq/what-is-a-storyboard-first-ai-filmmaking-workflow-and/ — invideo — updated 2026-07-27 — confidence: medium (one vendor, but concrete and internally consistent) — class: vendor-guide

2. **Claim:** A creator-led ad workflow (PJ Accetturo, Veo 3 spots) runs: brand brief → about 20 LLM-generated concepts → 2 survive → script → shot list (actions plus dialogue) → an LLM writes per-shot prompts, 2–3 at a time ("too much at once returns worse work") → generate each shot (text-to-video in Google Flow/Veo 3 with native audio) → edit timeline → light grade → music. No image-first step.
   - Source: https://saturation.io/podcast/episode/pj-accetturo — Saturation.io podcast — pub_date not shown (S01E03; Veo 3 era, likely mid/late 2025, **older than 3 months**) — confidence: medium — class: practitioner

3. **Claim:** Ad-specific beat planning before generation: map a 15 or 30 s ad into beats (hook → problem/promise → product moment → CTA). (Search snippet only. The page redirected to ltx.io and was not read in full.)
   - Source: https://ltx.studio/blog/how-to-create-ads-with-ai (now https://ltx.io/blog/how-to-create-ads-with-ai) — LTX Studio — date unknown — confidence: low (snippet only) — class: vendor-guide

4. **Claim:** What matters most for quality, per a practitioner, is story and the hook (title, thumbnail, the opening half-second), not prompt craft. Opening with a title card or slow pan is a named failure mode on social. The first 80% of a spot comes fast, but the last 5–10% of polish takes as long as traditional work.
   - Source: https://saturation.io/podcast/episode/pj-accetturo — Saturation.io — undated (likely 2025) — confidence: medium — class: practitioner

### B. Reference and keyframe-first vs text-to-video

5. **Claim:** invideo recommends locking visuals as still images before spending video credits. The video model should only animate an approved frame with defined references. "Direct-to-render", where the model invents character, world, framing and motion at once, is described as causing "consistency collapse". Locked character sheets plus environment references are called "the single biggest lever" for raising the usable-shot rate.
   - Sources: https://invideo.io/faq/what-is-a-storyboard-first-ai-filmmaking-workflow-and/ and https://invideo.io/faq/how-many-ai-video-generations-do-you-need-per-usable/ — invideo — 2026-07-27 — confidence: medium — class: vendor-guide

6. **Claim:** Google's official Veo 3.1 guide prescribes: generate reference or keyframe images first (Gemini 2.5 Flash Image), then animate with "Ingredients to Video" (reference images of character, object, scene or style for consistency across multiple shots) or "First and Last Frame" (controlled transition between two stills). Prompt formula: [Cinematography] + [Subject] + [Action] + [Context] + [Style & Ambiance]. Dialogue goes in quotes, SFX and ambience are stated explicitly, and you describe what should be present rather than using negatives. Veo 3.1 clips are 4, 6 or 8 s.
   - Source: https://cloud.google.com/blog/products/ai-machine-learning/ultimate-prompting-guide-for-veo-3-1 — Google Cloud blog — 2025-10-16 (**older than 3 months**; Veo version may have moved on) — confidence: high for what it says about Veo 3.1 — class: primary-doc

7. **Claim:** Google Vertex AI best practices: in image-to-video, the source image acts as the first frame, and a sharp, well-composed photo yields a more coherent and higher-quality video. (Search snippet; page not opened.)
   - Source: https://docs.cloud.google.com/vertex-ai/generative-ai/docs/video/best-practice — Google — date unknown — confidence: medium — class: primary-doc

8. **Claim:** Muse Video 2 accepts up to 20 reference images, tagged `@Image1`… in input order. A multi-view sheet counts as one image. Best practice is to give each image a role and a reusable name ("Track beside Mara"), ask the model to match lighting when references come from different places, and for products put front and back on one sheet, add a side view if details matter, and state how many products should appear. The same reference photo can serve as start or end frame if the prompt says the shot opens or ends on it. Limitation: references and output share the model's context, so long clips with many references can fail. The fix is to drop duplicate angles, downsize, or split into shorter clips.
   - Source: https://runware.ai/docs/models/meta-muse-video-2/guides/reference-images — Runware (API reseller docs for Meta Muse Video 2) — 2026-12-16 — confidence: medium-high (fresh, technical; not Meta's own doc) — class: vendor-guide

### C. Multi-shot models change the workflow

9. **Claim:** Meta Muse Video 2 produces 4–30 s clips at 720p in six aspect ratios including 9:16. It has native synced audio (dialogue, SFX, ambience) and multi-shot from one prompt (Meta's example asks for "3 separate shots with hard cuts"). Inputs are up to 20 reference images, 5 reference videos and 5 audio clips. Clips can be extended from the last frame, and existing video can be edited by instruction. In Meta's own example, a six-panel storyboard was given as input and became six matching shots. List price is $0.08/s ($2.40 for 30 s). Meta publishes no maximum number of cuts. It ranked #1 on Higgsfield Arena text-to-video (Elo 1147), but Higgsfield both runs the arena and sells the model, and on "Editing & Montage" it scored 47% vs Kling 4.5 Preview 73%.
   - Source: https://www.cined.com/meta-muse-video-2-multi-shot-ai-video-with-sound-tops-text-to-video-rankings/ — CineD — about 2026-12-17 — confidence: medium (press summarising Meta's claims; leaderboard has a conflict of interest) — class: press

10. **Claim:** Kling VIDEO 3.0 Multi-Shot: up to 6 shots in one output, 3–15 s total. In Custom mode each shot gets its own duration, framing, viewpoint, content and camera move. Element references (image, multi-image, video) keep face, clothing and product shape consistent across shots. Kling's recommended practice: define the scene first, write shots in order with durations, give camera coverage per shot, tie dialogue to a named speaker, and make sure each shot adds a distinct beat. The guide does not recommend generating a start-frame image first. Automatic mode hands shot planning to the model, with less control.
   - Source: https://kling.ai/blog/kling-video-3-multi-shot-guide — Kling AI (official) — 2026-07-28 — confidence: high for the feature description; promotional, so no limitations are listed — class: primary-doc

11. **Claim:** Some practitioners now treat locked character sheets plus a shot list as a substitute for a drawn storyboard when using multi-shot or reference-to-video models (Seedance 2.0, Kling). Storyboard sign-off is kept mainly for external clients. (Search snippet.)
   - Source: https://invideo.io/faq/do-you-need-a-storyboard-for-ai-video-production-or-can/ — invideo — about mid-2026 — confidence: low-medium (snippet only) — class: vendor-guide

12. **Inference (not a direct source claim):** Across sources 6, 8, 9 and 10, newer models shift consistency from "generate keyframe image → image-to-video per shot" toward "build a reference pack (character sheet, product multi-view sheet, location) → multi-shot or reference-to-video with per-shot prompts". The reference-design stage stays essential. What becomes optional is the per-shot start-frame image, which is still used for hero or product shots and for controlled transitions (first/last frame).
   - Confidence: medium — class: synthesis

### D. Takes per shot, failure modes, QA

13. **Claim:** Plan for about 3 generations per usable shot (about 25% clip-to-cut selection). Basis: one 3-minute episode with 164 Seedance 2.0 clips generated and 41 kept, of which 17 were composites stitched from two or more generations of the same prompt. A horror short used about 400 generations for 90 s of finished film. Hardest shots (break points): POV shots, and multi-character physical contact (bodies, ropes, props touching). Mitigation: phone mock-ups or hand sketches as references for hard shots.
   - Source: https://invideo.io/faq/how-many-ai-video-generations-do-you-need-per-usable/ — invideo — 2026-07-27 — confidence: medium — class: vendor-guide

14. **Claim:** A text-to-video practitioner reports about 20 generations per shot before one is usable (about $0.20 each on Veo 3) and filters out 80–90% of output. Lip sync was not photorealistic at the time; on a Popeyes ad they avoided visible lip sync with a workaround (a large pop filter covering the mouths).
   - Source: https://saturation.io/podcast/episode/pj-accetturo — Saturation.io — undated, likely 2025 (**stale**) — confidence: medium — class: practitioner

15. **Claim:** The roughly sevenfold gap between claims 13 and 14 (about 3 vs about 20 takes per shot) plausibly reflects reference-locked image or reference-to-video (newer models, 2026) versus pure text-to-video (Veo 3, 2025), as well as different definitions of "usable". This is an inference and was not tested.
   - Confidence: low — class: synthesis

16. **Claim:** Named failure modes: small details (scars, accessories) drift across shots when character sheets lack close-ups. Editors often miss pacing slips, emotional-register mismatches and continuity errors, which is why a structured review of the rough cut against the storyboard or treatment is recommended.
   - Source: https://invideo.io/faq/what-is-a-storyboard-first-ai-filmmaking-workflow-and/ — invideo — 2026-07-27 — confidence: medium — class: vendor-guide

17. **Claim:** Raw model cost for a 30 s multi-shot commercial with score and narration is about $15 in model fees (vendor estimate). invideo reports $315–$750 per finished minute for agency-style productions, including labour. (Snippets.)
   - Sources: https://www.flikai.com/blog/how-to-make-ai-commercial (Flik AI, 2026-04-20, low) and the invideo storyboard-first FAQ (medium) — class: vendor-guide

## Leads worth chasing

- Meta's own Muse Video 2 docs on dev.meta.ai / developer.meta.com (multi-shot syntax, max cuts, extend-from-last-frame API, 9:16 behaviour, audio/voice control). Only reseller docs (Runware) and press (CineD) were read this run.
- Runware Muse Video 2 guides for "extending video" and "editing video" (https://runware.ai/docs/models/meta-muse-video-2/guides/editing-video): chaining clips beyond 30 s and retake-by-edit instead of full regeneration.
- The second half of the CineD article (offset 100000), which may hold Meta's storyboard-to-six-shots example prompt verbatim.
- The ltx.io ad-beats article (redirect not followed) for a 15/30 s beat template.
- Kling 3.0 subject binding (https://kling.ai/blog/kling-3-subject-binding-character-consistency) and Director Mode posts.
- Superside "how we used AI for our campaign video" (https://www.superside.com/blog/how-we-used-ai-for-our-campaign-video): an agency case study with real numbers, not read.
- Current (late 2026) Veo version prompting guide: the Veo 3.1 guide read is from Oct 2025.
- Sora 2 and Runway Gen-4/References official docs: not reached in budget.

## Looked for but not found

- An independent (non-vendor) benchmark of keyframe-first image-to-video vs multi-shot reference-to-video on character or product consistency. All consistency claims found are vendor self-reports.
- Takes-per-shot figures specific to short vertical product ads for small shops. The figures found are from narrative shorts and brand spots.
- Official guidance from any model vendor on subtitles, music or voice-over assembly in the pipeline. Native audio is described, but not post-production stages.
- Meta-published maximum number of shots or cuts per Muse Video 2 request (CineD states Meta gives none).
- Specific product-ad failure modes (warped logos or on-pack text, wrong product count, hands holding the product) documented with numbers. Only general mitigations were found (product multi-view sheet, state the product count).
