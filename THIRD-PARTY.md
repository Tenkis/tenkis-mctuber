# Third-party parts

| Part | Used for | License |
| --- | --- | --- |
| [Electron](https://www.electronjs.org/) | The app window | MIT |
| [three.js](https://threejs.org/) | 3D drawing | MIT |
| [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe/solutions/guide) and its face, pose and hand models (`models/`) | Camera tracking | Apache 2.0 |
| [Minecraft VTuber Engine](https://github.com/niam-n/minecraft-vtuber) by Niam | How the face designer puts a face together from separate parts, the names in the list of capes, and the idea for many settings | MIT |
| [Unity Capture](https://github.com/schellingb/UnityCapture) by Bernhard Schelling, based on UnityCam by MHD Yamen Saraiji (`camera/UnityCaptureFilter32.dll`, `camera/UnityCaptureFilter64.dll`, unchanged) | The camera that Windows shows to other programs | MIT, see `camera/LICENSE.txt` |

The license texts come with each library in `node_modules`, the one of the models is in `models/LICENSE.txt`. The one of Minecraft VTuber Engine:

```
MIT License

Copyright (c) 2026 Niam

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Minecraft is a trademark of Mojang Synergies AB. This project is not made by or connected to Mojang or Microsoft, and contains no files from the game.
