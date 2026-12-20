# D3 — Vietnamese voice, audio, subtitles, music (round 1, worker 1)

Accessed: 2026-12-20 for all sources. Budget used: ~15 tool calls, 10 distinct sources read or surfaced.
Class legend: `official-doc` (vendor docs or help center), `reseller-doc` (API host or reseller page for the model), `vendor-blog` (tool vendor content, possibly SEO), `news`, `academic`, `directory` (voice listing or aggregator).
Confidence: high, medium, or low. This rates how well the source supports the claim, not whether the claim is true in general.

## Findings

### A. Native-audio video models and Vietnamese speech

1. **Claim:** Muse Video 2 generates dialogue, sound effects and music in the same pass as the video. You put the line in quotes and name the speaker. Output is 4–30 s, 720p, 24 fps H.264 MP4 with AAC audio, in 16:9, 9:16, 1:1 or 21:9. The default length is 5 s, and about 10 s suits most single shots.
   - Source: https://www.segmind.com/@shrey/muse-video-2 — Segmind — 2026-12-18 — confidence high (spec), class reseller-doc
2. **Claim:** Muse Video 2 has no documented switch to turn audio off. Silence is requested in the prompt ("no speech", "no music"). An edit generates new audio unless the prompt asks to keep it. Continuations may drift in voice or music between clips. Character likeness from reference images is described as "close, not exact".
   - Source: https://www.segmind.com/@shrey/muse-video-2 — Segmind — 2026-12-18 — confidence medium-high, class reseller-doc
3. **Claim:** Muse Video 2 accepts up to 5 reference audios (128 MiB combined), tagged `@Audio1` and so on in the prompt. A reference voice supplies pitch and timbre, and about 10–12 s of clean single-speaker speech is recommended. The speaker can lip-sync to an existing recording ("speaks along to @Audio1, matching his lips to the recording"), and the guide advises keeping the mouth in view. "Copy the audio from @Audio1 as is" keeps a track unchanged, but this fails when you extend a video, so the guide says to add the track after joining clips.
   - Source: https://runware.ai/docs/models/meta-muse-video-2/guides/audio-references — Runware — model page dated 2026-12-16 — confidence high (feature exists), class reseller-doc
   - **Why this matters:** it allows a hybrid pipeline. Generate the Vietnamese voice with a dedicated TTS, then feed it to Muse as the soundtrack for lip-sync, instead of relying on Muse to pronounce Vietnamese.
4. **Claim:** No source found this run states which languages Muse Video 2 supports for dialogue. Vietnamese is not mentioned on the Runware or Segmind pages, or in the launch coverage surfaced by search. Meta's July 2026 preview listed audio-video sync as an area still being improved.
   - Sources: Runware and Segmind pages above; search summary of https://ai.meta.com/blog/introducing-muse-image-muse-video-msl/ (Meta blog, not fetched directly) — confidence medium (absence of evidence), class official-doc via search
5. **Claim:** Kling VIDEO 3.0 Omni's native voice generation lists Chinese, English, Japanese, Korean and Spanish, but not Vietnamese. Kling Lip Sync can sync prepared target-language audio or TTS onto a character video.
   - Source: https://kling.ai/vi/blog/best-lip-sync-video-ai (and related Kling vi pages, via search summary) — Kling — date not captured — confidence medium, class vendor-blog (first-party)
6. **Claim:** Veo 3 dialogue works best when lines are short and tied to one on-screen speaker. Long lines get rushed or cut off. For specific dialogue, guides recommend muting the native track and replacing it with separately produced audio. Veo 3 is not officially supported in Vietnam, and a gray market for Veo accounts has formed.
   - Sources: https://www.veo3ai.io/vi/blog/veo-3-native-audio-prompt-guide-2026 (vendor-blog, 2026, low-medium); https://vietnamnet.vn/en/buying-and-selling-veo-3-accounts-in-vietnam-is-waste-of-money-experts-2409884.html (news, 2025, medium) — via search summaries, not fetched
7. **Claim:** No hands-on test or user report was found on the quality of Vietnamese dialogue (tones, accent, lip-sync) from Muse Video 2, Veo 3.x, Sora 2 or Kling. Searches in English and Vietnamese ("giọng lơ lớ", "sai dấu") returned only vendor pages.
   - Confidence: medium (absence after 3 targeted queries), class n/a

### B. Separate Vietnamese TTS

8. **Claim:** ElevenLabs `eleven_v3` covers Vietnamese (`vi`), and a developer post recommends it over Multilingual v2 for Vietnamese. Voice directories list Vietnamese voices labeled Northern or Southern. Claims that it handles "all six tones" come only from comparison sites with no test method. No independent tone-accuracy evaluation was found.
   - Sources: https://viblo.asia/p/one-script-one-voice-every-language-multilingual-tts-with-the-elevenlabs-api-ZjJYWD20VOE (developer blog, date not captured, medium); https://json2video.com/ai-voices/elevenlabs/languages/vietnamese/ (directory, low-medium); https://aiindigo.com/compare/elevenlabs-vs-kokoro-vietnamese (SEO comparison, low) — via search summaries
   - Note: sources conflict on whether Multilingual v2 supports Vietnamese. Verify against ElevenLabs' models doc.
9. **Claim:** The Northern dialect has six tones, while Southern speech merges ngã and hỏi, leaving about five. The ngã and nặng tones need glottalization control, so accent choice matters when judging TTS tone accuracy.
   - Source: https://discover.oreateai.com/discover/why-vietnamese-voice-ai-now-sounds-indistinguishable-from-human-speech — Oreate AI — date unknown — confidence medium (consistent with standard Vietnamese phonology, but the source is a blog), class vendor-blog
10. **Claim:** FPT.AI TTS API is billed per character per request, and API keys come from the FPT.AI Console. The docs page says the API "is being opened for free evaluation" via voicemaker.fpt.ai. No price table, voice list or character limit was visible on the docs page. A Voice Maker page cites 100,000 free characters per month. An older FPT article says there are 7 regional voices.
    - Sources: https://docs.fpt.ai/docs/en/speech/documentation/text-to-speech/ (official-doc, © 2025, fetched, medium); https://docs.fpt.ai/docs/en/speech/documentation/tts-pricing (official-doc, table did not render, low); https://fpt.ai/convert-text-speech-easily-fptai-text-speech (official blog, old, low)
11. **Claim:** Vbee (Vietnamese vendor) advertises 18 regional Vietnamese voices across North, Central and South, plus a Voice API (realtime endpoint, voice code, mp3 default). Its apps allow 10,000 characters per input with MP3 or WAV output. Its help site notes a May 2025 update to the Studio and API price tables, but no current prices were retrieved.
    - Sources: https://api-docs.vbee.vn/vbee-api/text-to-speech/realtime-api (official-doc, medium); https://vbee.vn/ and the Vbee blog (vendor, medium); https://help.vbee.vn/docs (official, not opened) — via search summaries
12. **Claim:** Viettel AI, Zalo AI, Google Cloud TTS and OpenAI TTS were **not evidenced** this run. No pricing or quality data was retrieved for them.

### C. Script length vs duration

13. **Claim:** In a 17-language cross-linguistic study (Pellegrino, Coupé & Marsico 2011), Vietnamese speakers averaged about 5.25 syllables per second against about 7.7 for Spanish, with roughly 8 bits per syllable. A typical English rate is about 4 syllables per second.
    - Sources: https://rd.springer.com/chapter/10.1007/978-3-642-19953-0_7 and https://www.wikipedia.org/wiki/Speech_tempo (academic, 2011, older than the freshness window but a stable fact; medium-high), via search summary
    - **Derived planning heuristic (my inference, not sourced):** Vietnamese written words are mostly one syllable each, so the syllable count is roughly the word count. A 5.25 syl/s reading rate is conversational read speech. An ad voiceover with pauses, a hook and a CTA would fit about 4–4.5 syl/s, which gives roughly 55–70 syllables for 15 s, 75–90 for 20 s, and 110–135 for 30 s. Validate this by timing real TTS output.
14. **Claim:** Veo 3 guidance says long lines inside one clip get rushed or truncated. Keep each spoken line short and split long dialogue across clips.
    - Source: https://www.veo3ai.io/vi/blog/veo-3-remove-subtitles-captions-fix-2026 — veo3ai.io (vendor blog, Emma Chen) — 2026-06-25 — confidence low-medium, class vendor-blog

### D. Subtitles and on-screen text

15. **Claim:** Video models trained on captioned footage tend to draw subtitle-like text when a clip contains speech. These captions are burned into the pixels, often misspelled or gibberish ("frequently misspelled, repeated, or pure gibberish"), and cannot be toggled off. Recommended fixes: put "(no subtitles, no captions, no on-screen text)" right after the dialogue rather than at the end of a long prompt, and use the negative prompt field where available. For accurate captions, add your own in post. The fallbacks are cropping the bottom 12–18%, covering with a lower-third, or re-rolling.
    - Source: same veo3ai.io article, 2026-06-25 — confidence medium for the mechanism (it matches the stated Muse guidance below), low for the exact numbers, class vendor-blog
    - Corroboration: the Runware Muse guide's prompts also include "No music or subtitles" as prompt text, which implies the same issue exists for Muse (medium).
16. **Claim:** TikTok's in-app auto-captions launched in 2021 (US English, Japanese) and expanded in July 2022 to EN, PT, DE, ID, IT, KO, ZH, ES and TR. No source found lists Vietnamese. TikTok Ads Manager has a video-editor caption tool and a Multilingual tool, but their Vietnamese coverage was not verified.
    - Sources: https://newsroom.tiktok.com/en-us/auto-translations-and-captions (official, 2022-07-21, stale, medium); https://ads.tiktok.com/resources/help/article/how-to-generate-captions-with-tiktok-video-editor (official, not opened)
    - **Implication:** a tool for Vietnamese shops should not count on platform auto-captions. Generate captions itself from the known script text, which is more accurate than ASR, and burn them in.

### E. Music

17. **Claim:** TikTok says businesses may not use the General Music Library commercially and must use the Commercial Music Library (CML) for organic posts, ads and branded content. Business accounts see only "Commercial Sounds". Using general sounds from a personal account to promote a business risks infringement. TikTok cites over 600k tracks on an older blog and about 1M in the current help article.
    - Sources: https://ads.tiktok.com/help/article?aid=10005905 and https://ads.tiktok.com/business/en-US/blog/audio-library-royalty-free-music — TikTok — current help page — confidence high, class official-doc (via search summary)
    - **Implication:** music baked into a generated MP4 is fine if it is original or royalty-free. A trending TikTok sound must be added in-app from CML, which a tool cannot do server-side.
18. **Claim:** Suno grants commercial-use rights only for tracks made during an active paid subscription. Free-tier output is non-commercial, and subscribing later does not license earlier tracks. Suno's terms say users are generally not the owners of the songs. After the WMG settlement (2025-11-25), reports say licensed models launch in 2026 with download caps (reported as 20 per month for Pro and 60 for Premier, unverified).
    - Sources: https://www.musicinafrica.net/magazine/suno-adjusts-ai-music-ownership-terms-after-warner-music-partnership (news, late 2025, medium); https://billboard.com/pro/suno-warner-music-sign-ai-licensing-deal-settle-lawsuit/ (news, 2025-11, medium) — via search summary
19. **Claim:** Muse Video 2 generates music in-pass by default (see 1–2). Clips joined from multiple generations may drift in music (Segmind). This argues for prompting "no music" per clip and laying one continuous music bed in post.
    - Source: Segmind page above — confidence medium (inference from documented drift)

## Leads worth chasing

- **Hands-on test (highest value, cheap):** generate the same 10 s Vietnamese line (with tone minimal pairs and a price such as "199 nghìn") in Muse Video 2 three ways: native dialogue, `@Audio1` lip-sync with FPT, Vbee and ElevenLabs v3 audio, and voiceover with no visible speaker. Have native speakers from the North and South rate them.
- Meta's official Muse Video 2 docs and Model API reference (ai.meta.com, Meta Model API). Check for a language list, a dedicated audio parameter, and whether reference audio is limited by language.
- ElevenLabs models doc: confirm which models list `vi`, and check v3 pricing per character.
- Current FPT.AI TTS pricing page (did not render) and API reference `/docs/en/speech/api/text-to-speech` for voice codes and regions. Also Vbee API price table, Viettel AI TTS (viettelai.vn) and Zalo AI TTS.
- CapCut auto-captions for Vietnamese (likely the de facto tool for VN shops), plus open-source Vietnamese ASR (PhoWhisper or Whisper) for timing alignment of known script text.
- Mixing levels: there was no budget to verify a voice-over-music ducking target. A common practitioner figure (music about −18 to −20 dB under voice) is an unverified belief.
- Suno's current terms page directly, plus alternatives with clear commercial licenses (Udio post-UMG deal, Mubert, TikTok CML).

## Looked for but not found

- Any test or user report of Vietnamese speech quality (tones, accent, lip-sync) from Muse Video 2, Veo 3.x, Sora 2 or Kling native audio.
- An official language list for Muse Video 2 dialogue.
- Current FPT.AI and Vbee TTS prices. The pricing tables did not render or were not surfaced.
- Viettel AI, Zalo AI, Google or OpenAI TTS evidence for Vietnamese (not searched within budget).
- A current list of TikTok auto-caption languages that includes Vietnamese. The newest official list found is from 2022.
- Practitioner guidance on words or syllables per second for Vietnamese ads specifically. Only the general academic speech rate was found.
- A sourced recommendation for voice/music mix levels in short-form ads.
