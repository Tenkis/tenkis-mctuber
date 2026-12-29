// Builds the bridge to the camera with the C# compiler that comes with Windows.
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const csc = path.join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
const file = (name) => path.join(import.meta.dirname, '..', name);
execFileSync(csc, ['/nologo', '/optimize+', '/unsafe', '/target:winexe', '/platform:x64', '/warnaserror+', `/win32icon:${file('build/icon.ico')}`, `/out:${file('camera/Tenkis-MCTuber-Camera.exe')}`, file('camera/bridge.cs')], { stdio: 'inherit' });
