<img src="build/icon.png" width="96" align="right" alt="" />

# Tenki's MCTuber

Your Minecraft skin, moved by your webcam. Stream, join calls or make videos as your own character, live or from a video you already have.

[Türkçe](README.tr.md)

![The app, with a character dancing on a block dance floor](docs/screenshot.png)

## Install

Download `Tenkis-MCTuber-Setup` from [Releases](../../releases) and open it. Windows 10 or 11, a webcam, and a microphone if you want your voice to move the mouth.

Windows may say the app is from an unknown publisher, because it isn't signed. Choose **More info**, then **Run anyway**.

## Quick start

1. **Character**: choose your skin's PNG, drop it on the window, or type a Minecraft username.
2. Press **Start camera** and sit straight, then press **Center** (or `C`).
3. **Tracking**: choose **VTuber** when you sit at your desk, **Standing** when you stand close to the camera, or **Full body** to move your legs too. Each keeps its own camera, sensitivity and view.
4. **Stream**: copy the address and add it to OBS as a Browser source. The background is transparent.

## Getting your character into a stream or call

1. **OBS or Streamlabs, as a Browser source (best for streams):** press **Copy** in the **Stream** section. In OBS choose *Sources → + → Browser*, paste the address (usually `http://127.0.0.1:8420/overlay`) and set the size of your canvas, such as 1920 × 1080. The background is transparent. MCTuber then shows **OBS connected**.
2. **Discord, Zoom or Teams, as your camera:** press **Set up the camera** in the **Stream** section once, then choose *Tenki's MCTuber* as the camera in the call. You don't need OBS for this.
3. **Anything that can share a window:** press **Output window** and share that window. It shows only the character, on green if you haven't chosen a background. In OBS, a *Chroma Key* filter takes the green away.

Keep MCTuber open while you stream or talk: it does the tracking. It may stay behind other windows, even behind a full-screen game.

Your settings, skin and faces are kept in `%APPDATA%\Tenki's MCTuber`. **Save to file** under **Backup** in the **Stream** section puts them in one file, to keep or to open on another computer. The background picture is not in it.

## Camera output

**Set up the camera** in the **Stream** section adds a camera of its own to your computer, called *Tenki's MCTuber*. Windows asks for administrator permission once. Then choose it as the camera in OBS, Discord or Zoom. The app has to be open. While nobody uses the camera, it costs nothing.

- For a transparent background in OBS, set *Resolution/FPS Type* to *Custom* and *Video Format* to *ARGB* in the source's properties.
- You can remove the camera in the same section. Uninstalling the app removes it too, and Windows asks for permission again.
- If the camera is chosen while the app is closed, it shows a green and yellow test picture. It goes away once the app is open.

**Film yourself and the character together:** only one app at a time can usually use a camera. Let OBS have it, press the gear next to *Start Virtual Camera* in OBS, set *Output Type* to *Source* and pick your camera, then start it. In MCTuber choose *OBS Virtual Camera* as the camera. If the camera is busy, the app offers this with one button.

## Filming a dance

In **Tracking**, set **Camera mode** to **Full body** and keep your whole body in view. Center and Record then count down from 3, so you have time to get into place. If the character feels slow, raise **Tracking sensitivity**. If it shakes, lower it.

**Record** saves a video with the character and the background to `Videos\Tenki's MCTuber`, landscape or portrait. With the background set to None, the video is transparent.

## Using a recorded video

You don't need a camera for this. Open **Video** and load a file, or drop it on the window: your character copies the person in it, whether they talk, gesture or dance. If there are several people, click the one to follow.

- **Send to OBS** copies the address for a Browser source. OBS shows the character live while the video plays. The video's sound reaches OBS through Desktop Audio.
- **Record from start** saves the whole video with your character in it, with its sound.

A camera that doesn't move works best. For the legs to move, the video must show the whole body. The video stays on your computer. If somebody else filmed it, make sure you may use it before you share the result.

## What it can do

- Head, eyes, mouth, shoulders, arms, hands, legs, turns, crouches and jumps, with feet that take real steps instead of sliding
- Hands that reach your mouth, eyes or hair when yours do, without going into the head, and that meet when you join them
- What the camera can't see holds still instead of guessing
- Stands still when you do: the trembling of the camera picture is measured and taken out
- Mouth moved by your voice, your real mouth, or both
- Any skin: classic, slim, old 64×32 and HD, with the outer layer as real 3D pixels
- Walks forward, back and to the sides on the floor when you do, as far as you set it
- Turns, jumps and crouches are told from your hips and shoulders when the camera can't see your legs
- Hands that fold at the wrist when yours clearly do, as far as you set it, eyes that look where you look, brows and a smile
- Closed eyes, a talking and a shouting mouth are drawn for any skin by themselves, and a face editor to change them or paint the whole head
- A face designer: draw eyes, pupils, brows and mouth as separate parts and put them where you like
- Capes, swinging hair, a name tag, and a stool to sit on if you like
- Copies talking, gestures and dancing from a video file
- Poses on the number keys: wave, clap, heart hands, shrug, facepalm, walking, dancing and more
- Things to hold: sword, pickaxe, microphone, torch, glow stick, flower or your own picture
- Block floors, snow, confetti, colour filters, outline and glow, light moods and as many lights of your own as you like
- Colour, image or video backgrounds, from a file or an address, blurred or darkened if you like
- A search box for all settings, and a key of your choice for every pose
- All settings, your skin and its faces in one file, to keep or to move to another computer
- Keeps tracking behind a full-screen game
- English, Turkish, Spanish, Portuguese, German, French and Russian

## Keys

| Key | |
| --- | --- |
| `C` | Center |
| `H` | Hide or show the menu |
| `0` to `9` | Poses, the same key again ends one |
| `Ctrl+F` | Search the settings |
| `Ctrl+Z` | Undo in the face editor |
| Right click, `Alt`+click | In the face editor: erase, pick a colour |

On the character: drag to turn, `Shift` and drag to move, scroll to zoom, double-click to reset.

## Problems

- **The camera doesn't open**: close other apps that use it. With a phone camera such as DroidCam, connect its app first, then choose it in Tracking.
- **It runs slowly**: turn on **Fast mode** in Stream. It also picks the light **Arm model**, which takes less time but sees squats and arms a little less exactly; you can change it back in Tracking, under the arm settings.
- **The character or its legs look crooked**: stand straight and press `C`.

## Privacy

The camera picture and your voice never leave your computer. The app uses the internet only when you ask for something from there: a skin by username comes from Mojang's servers, the list of capes from Mineskin with the pictures from Minecraft's server, and a background from the address you typed.

## Run from source

Needs [Node.js](https://nodejs.org/) 22 or newer. On Windows, double-click `start.bat`. Or:

```
npm install
npm start
```

`npm test` runs the tests, `npm run camera` builds the small helper in `camera` after its source changed, `npm run dist` builds the installer (keep the folder path short, or Windows stops the build). Only Windows has been tested.

## Credits

Made by Tenki. Parts and ideas come from [Minecraft VTuber Engine](https://github.com/niam-n/minecraft-vtuber) by Niam. It and all libraries are listed in [THIRD-PARTY.md](THIRD-PARTY.md). Not made by or connected to Mojang or Microsoft.

The code is under the [MIT License](LICENSE).
