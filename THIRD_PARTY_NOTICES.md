# Third-party notices

Airchain ships with or uses the work of others. Each keeps its own license.

| Part | Used for | License |
|---|---|---|
| [FFmpeg](https://ffmpeg.org), through [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static) | Audio processing, run as a separate program | GPL-3.0-or-later. License text and source details are in `ffmpeg.exe.LICENSE` and `ffmpeg.exe.README` beside the program |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) | Speech recognition, run as a separate program | MIT |
| [Whisper base.en model](https://github.com/openai/whisper) | Speech recognition model | MIT |
| [Silero VAD](https://github.com/snakers4/silero-vad) | Voice detection model | MIT |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) | Runs the voice detection model | MIT |
| [Electron](https://www.electronjs.org) | Desktop app framework | MIT |
| [Leaflet](https://leafletjs.com) | Weather location map | BSD-2-Clause |
| Barlow Condensed, IBM Plex Sans, IBM Plex Mono | Typefaces | SIL Open Font License 1.1, texts in `src/renderer/assets/fonts` |

Map tiles and data are from [OpenStreetMap](https://www.openstreetmap.org/copyright)
contributors. The public tile server has a
[usage policy](https://operations.osmfoundation.org/policies/tiles/).
Forecasts come from the US National Weather Service.

The npm packages in `package.json` carry their own licenses in `node_modules`.
