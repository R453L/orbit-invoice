# Demo video script and shot list, 90 seconds

Built by `scripts/build-demo-video.py` from the real screens in
`demo/screens/` plus proof cards, exported as
`demo/orbit-invoice-demo-isabella.mp4` at 1920x1080 (copied over
`demo/orbit-invoice-demo-90s.mp4` after QC passes) with word level
karaoke captions burned in, gold glow sharp on a white base, timed to
the actual voice segments; `demo/captions-90s.srt` carries the segment
timings. Narration is synthesized and the submission text and the
on-screen footer say so plainly. Audio copies the Places to Witness
method exactly (owner correction 2026-12-27, whole music and audio
system): voice Isabella (avocado_v2:isabella) at speed 108 with natural
pacing, synthesized per segment; one continuous real music bed,
"Enchanted Journey" by Kevin MacLeod (CC BY 4.0), music volume 0.45,
sidechain duck ratio 5, voice about -19 dB RMS with the music bed 6 to
7 dB below the voice, no loudnorm on the mix, master volume 2.0 plus
gentle compressor plus limiter, music intro and outro fades. The voice
lines below are the exact lines in the build script.

| Time | Shot (what is on screen) | Voice line (exact) | Caption / proof on screen |
|---|---|---|---|
| 0:00 to 0:11 | Create screen beside the title card | "A client abroad says they paid. You say the invoice is still open. Orbit Invoice settles that from the ledger, not from a screenshot." | Testnet banner, memo, Horizon |
| 0:11 to 0:30 | One stroop short refusal screen | "This invoice asked for 20 XLM. I paid 19.9999999 on purpose. Nobody pasted a hash. The app asked Horizon for every transaction with this memo, and came back UNDERPAID, short by exactly one stroop, with a link to top up that stroop." | UNDERPAID, shortfall 1 stroop |
| 0:30 to 0:39 | Overpaid receipt screen | "The exact payment closes with ledger, hash and explorer link. The overpaid one records the extra 1.25 instead of swallowing it." | Ledger numbers, hashes |
| 0:39 to 0:49 | Terminal proof card, npm run check | "Thirty-six tests, offline, no install step. Three replay real Horizon responses, and a secret scan gates every publish." | 36 pass, scan clean |
| 0:49 to 1:06 | x402 paid resource card | "For an agent, the same checker is an x402 style paid resource. The first request answers 402 with amount, asset, memo and payTo. A wrong proof answers 402 again, with the reasons named." | 402, MEMO_MISMATCH, WRONG_ASSET |
| 1:06 to 1:20 | Live USDC proof card | "Then the real payment: 5 testnet USDC, issued by Circle's testnet issuer. The retry carries the hash in the X-PAYMENT header, Horizon judges it, and the resource unlocks with 200." | USDC issuer, tx 0bdb6585..., ledger 6455073, 200 |
| 1:20 to 1:27 | Pay screen, closing card | "Testnet only, no custody, no keys. Everything claimed here runs from a clone." | npm test && npm start |

Recording and rebuild checklist:

- Rebuild any time with `python3 scripts/build-demo-video.py` (ffmpeg,
  Pillow, /opt/hatch/bin/tts for the Isabella voice, and the Kevin
  MacLeod track in ~/workspace/places_reel/music/ required). The SRT is
  rewritten to the actual segment timings. QC before copying over the
  90s file: ffprobe audio duration equals video duration, volumedetect
  RMS, frames at 6 points viewed, no silence over 1.2s, subtitle sync
  spot check.
- The screens are the seeded proof cases, so what is on screen is what a
  judge sees on the live demo and in a fresh clone.
- Upload the MP4, then fill the two video link spots in SUBMISSION.md.
  The video file itself stays out of git history.
- Cut anything that repeats a hash on screen for more than a second.
  The stroop is the story; the rest is proof it was not a trick.
