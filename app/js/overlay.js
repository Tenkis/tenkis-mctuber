// What OBS, the output window and the camera show: the avatar alone, fed by the studio.
import { Stage } from './stage.js';

const wants = new URLSearchParams(location.search);
const mode = wants.has('pencere') ? 'window' : wants.has('kamera') ? 'camera' : 'obs';
const stage = new Stage(document.getElementById('stage'), mode);

// The browser reconnects by itself, so OBS may be opened before the app.
const events = new EventSource('/events');
const on = (name, use) => events.addEventListener(name, (e) => use(JSON.parse(e.data)));
on('look', (look) => stage.setLook(look));
on('skin', (skin) => stage.setSkin(skin).catch(console.error));
on('pose', (frame) => stage.setFrame(frame));
