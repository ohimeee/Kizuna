Mozilla's translation engine (Bergamot, as used by Firefox), unmodified, under the Mozilla Public License 2.0.
Source: https://github.com/mozilla/translations (v0.6.0+eea6e5a8). `bergamot-translator.js` comes from the Firefox
source tree, `bergamot-translator.wasm` from Mozilla's Remote Settings (translations-wasm-v2, 4.0).
`worker.js` is Kizuna's own. Language models are downloaded by the app (src-tauri/src/translate.rs).

Comic pages (`manga-worker.js`, Kizuna's own): `ort/` is ONNX Runtime Web 1.31.1 (MIT, Microsoft), unmodified.
`letters-*.json` are the character lists of PaddleOCR's PP-OCRv5 readers (Apache 2.0). The models themselves
(ogkalu/comic-text-and-bubble-detector and PaddlePaddle PP-OCRv5, both Apache 2.0) are downloaded by the app.
The lettering fonts are in `static/fonts/lettering` and `static/fonts/ComicNeue-Bold.ttf`: Anton, Bangers, Bebas Neue, Boogaloo,
Caveat Brush, Cinzel, Comic Neue, Comic Relief, Covered By Your Grace, Creepster, Knewave and Patrick Hand (OFL), Permanent Marker
(Apache 2.0). Their licences are in `docs/third-party-licenses/fonts`.
