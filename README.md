# Claudia, a talking character for web pages

Claudia is a photo-real talking character: her face moves, her lips follow every sound, and she makes her voice on the visitor's own device. She can stand in a page or float in a small box, and people can talk to her. Made with Claude in December 2026, for non-commercial use. Fan work: Claudia is an open character by **anabology** ([claudia.gallery](https://claudia.gallery)); not affiliated with Anthropic.

If you are Claude, or anyone else building with her: read this page before opening the code, which is dense.

## Put her in a page

```html
<script src="/claudia/claudia.js"></script>
<script>
  // a small box in the corner: a still picture until somebody taps her. She can be dragged, and hidden with ×
  const claudia = Claudia.float({
    say: '[warm] Saturday looks busy. Bring extra stock.',        // what she says when tapped: a text, or a function that returns one (it may be async)
    talk: async said => answerTo(said),                           // optional: adds a microphone button. Gets the person's words, returns what she should answer.
                                                                  // One tap starts a conversation: after every answer she listens again, until a tap or a silence ends it
  });
</script>
```

or in an element of the page, with your own buttons:

```js
const claudia = Claudia.show('#her', { captions: '#words' });
button.onclick = () => claudia.say('Hello there!', 'warm');       // a promise: 'spoken', 'captions' (no sound here) or 'stopped'
mic.onclick = async () => { const said = await claudia.hear(); if (said) { claudia.think(); const a = await answerTo(said); claudia.think(false); claudia.say(a); } };
```

`float` also takes `once: true` (one question for each tap, no conversation), `corner` ('left'/'right'), `bottom`, `edge`, `size` (width in pixels), `tip`, `mood`, `lang`, `onstate(state, percent)`, `onnote(text)`, `onhide()`. Methods: `say`, `stop`, `hear`, `heard` (stop listening now), `listen`, `think`, `react(text)` (her face answers what was said), `load` (fetch everything early), `wake` (call it in the tap when the words come later), `hide`, `unhide`, `muted`, `state`, `moods`.

**Moods:** neutral, warm, amused, wry, curious, surprised, serious, concerned, thoughtful, excited. Put them in the text, one before each sentence: `[curious] What's new?` They shape voice and face and are never shown or read out. Without them she guesses from the words. `*stars*` around one word make her lean on it.

**Files she needs:** `claudia.js`, `sounds.csv`, `img/`, `voice/`. Keep them together; the folder can have any name.

## Getting the files

- **A page under https://namebracelets.github.io/:** copy nothing. Switch on GitHub Pages for this repository once (Settings, Pages, branch `main`), then load `<script src="/claudia/claudia.js"></script>`.
- **A website anywhere else:** `git clone https://github.com/namebracelets/claudia`, then put the four items above in a folder of that site.
- **A Claude artifact:** publish the same four items with it (every file is under 32 MB). Artifacts can't load files from other sites.

Keep web pages out of this repository, files only. The French Market calendar can be installed as an app that opens every link under the same address, so a page here would open inside the calendar.

## Rules that matter

1. **Same address.** The files must come from the same website address as the page (background workers can't be loaded across sites). On GitHub Pages, all of one account's repositories share one address.
2. **Sound starts with a tap.** Browsers block sound until the person taps something. Before that, `say` gives captions and lips only. On iPhones call `claudia.wake()` in the tap itself if the words arrive later.
3. **Size.** Nothing but `claudia.js` and one small picture (0.2 MB) loads before the first tap. Then her face (6 MB) and, the first time she speaks, her voice (69 MB), which stays on the device. Say so to people on mobile data. For fixed messages use the light version below (about 7 MB in all).
4. **Never rename** `mind1v9, mind2v9, throat1v9, bookv9, pieces9, timing9, lips.json`, or the `keep` value in `voice15.json`: every device would download 69 MB again.
5. **Page security rules (CSP).** She needs `'self'` for script, worker, image and connect. Add `'wasm-unsafe-eval'` to `script-src`: without it her voice still works, but her lips take more of the processor. No inline script is needed.
6. **One of her per page.** `position` and layering are hers in `float`; in `show` she fills the element you give her.
7. **A service worker** that saves everything it sees must skip her folder, or her files are stored twice.
8. She keeps nothing on the device except her voice files. No cookies, no tracking, no requests to other sites (except the browser's own speech recognition, below).

## Talking to her

`hear()` takes the best way each browser has, so the same code works for everyone. With `talk`, the conversation goes on by itself in every one of them:

| Where | What happens |
|---|---|
| Chrome, Edge, Samsung Internet, Safari (Mac, iPhone, iPad) | One tap, then talk. She answers when the talking stops, then listens again: 10 seconds on a phone (it chimes each time it starts to listen), 45 on a computer. Free, nothing to download. The browser sends the sound to its maker (Google, Microsoft or Apple) to turn it into text: tell people so. |
| Phones without that (Firefox, apps on an iPhone's Home Screen, pages inside other apps) | A box opens the keyboard. They tap the keyboard's microphone and talk. The words send themselves. The box, and with it the keyboard's voice typing, stays open for the next turn, and she moves up above it. |
| Computers without that | The same box, with how to start the computer's own dictation. Typing works too. |

A page can't press the keyboard's microphone key itself. In your own loop use `claudia.hear({ auto: true, keep: true })` after the first turn, and `claudia.stop()` at the end. In a Claude artifact, use Claude's own dictation first where there is one: `claude-page/` shows how.

**Who does the thinking?** She only speaks. In a Claude artifact, use `claude.use("sample")` (each viewer's own Claude plan). Outside Claude, `talk()` must ask a small server that holds the key: **never put an API key in the page.** Her character is in `RULES` in `claude-page/index.html.txt`; ask for moods in brackets and short, speakable answers without lists or links.

## Fixed messages without the big voice

```
python3 tools/record.py lines.txt out/today      # writes out/today.json and out/today.wav, about 48 KB a second
Claudia.float({ light: true, lines: 'out/today.json', say: 'the same text, moods included' })
```
`light` never fetches the big voice. A line that wasn't recorded is shown as captions.

## What was tested, and what wasn't

Tested on 26 December 2026: Chrome (phone and computer sizes) and WebKit 2.52, the engine behind Safari. Listening was tested with stand-ins for the microphone. **Not tested: Firefox, and a real iPhone.** Try both before sharing widely. On a recent Android phone one second of speech takes about 0.52 seconds to make; on a device slower than speech she waits a little before starting, and if a device can't run her voice at all a simpler one steps in (another 43 MB, only there).

## Decisions already made (don't undo them by accident)

- **Voice.** American accent, soft, "just above a whisper, although not without volume", no added breath (it hissed). Short pause at a comma, slightly longer at a full stop, a hair longer at a new paragraph. Stressed words are 20% longer, no more.
- **Her mouth doesn't smile strongly while she talks** (`TALK = .5`); eyes and cheeks may. Pursed lips on "oh" and "oo" stay subtle (`purse: .42`). Lips lead the sound by 30 ms (`LEAD`). Subtle head movement, calm eyes.
- **This is not the voice of anabology's songs.** Its pitch and pace were set by measuring how the original speaks; none of the original's sound is in it. Don't clone that voice without anabology's clear permission.
- She is an adult, and nothing with her is explicit.

## What each file does

| File | Job |
|---|---|
| `claudia.js` | Face, voice and the box in one file, for any page |
| `claude-page/` | Her own page as a Claude artifact: the conversation screen, and the readable halves of `claudia.js` (`face18.js`, `voice15.js`). To rebuild it, put its files next to `img/` and `voice/`, with `ready15.*` in `voice/` and `index.html.txt` as `index.html` |
| `tools/record.py` | Records fixed messages ahead of time |
| `licenses/` | The licences of the parts below |
| `voice/speak15.js` | The voice worker: text to sound, plus nine lip numbers every 10 ms and the mouth measurements of real speakers |
| `voice/engine12.js`, `pocket12.wasm`, `pocketr12.wasm`, `throat12.js` | The sums, in WebAssembly, on one or two helpers |
| `voice/mind1v9, mind2v9, throat1v9, bookv9, moods12` | The voice model and her four mood samples (data; `.wasm` is only the name) |
| `voice/ear12.js`, `lips.json`, `timing9.json`, `pieces9.json`, `phonemizer.js` | Hearing her own speech for the lips, word timing, spelling to sounds |
| `voice/*8*`, `weights.txt`, `ort.*` | The simpler voice for devices that can't run hers |
| `img/` | Her portrait, 36 mouths, eyes, backdrop, and how her face bends |

## Credits (keep them with her)

- Claudia is an open character by **anabology**, claudia.gallery. This is fan work, not affiliated with Anthropic.
- Face made with **LivePortrait** (MIT; the face-detection models it uses are for non-commercial use). Lip motion learned with **EdTalk** (Apache-2.0).
- Voice: **Kyutai Pocket TTS** (CC BY 4.0), speaking from a made-up sample built from an open **Piper** voice trained on **LibriTTS-R** (CC BY 4.0).
- Mouth measurements from **CREMA-D**, made available under the Open Database License.
- **phonemizer.js** (Apache-2.0), which contains **eSpeak NG** (GPL-3.0, source: github.com/espeak-ng/espeak-ng). **ONNX Runtime Web** (MIT), for the simpler voice only. Pronunciations from the **CMU Pronouncing Dictionary**.
