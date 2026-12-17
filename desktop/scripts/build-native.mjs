// Builds native/bin/junior-voice from native/voice.swift: one universal binary
// (arm64 + x64), with native/Info.plist linked in. Needs the Command Line
// Tools' swiftc. Skips the work when the binary is newer than its sources.
//
// Without swiftc it warns and leaves no binary: the notch still opens and
// takes typed lines, it only can't listen. --require makes that an error (the
// release build).
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const native = path.join(desktop, 'native')
const bin = path.join(native, 'bin')
const target = path.join(bin, 'junior-voice')
const sources = [path.join(native, 'voice.swift'), path.join(native, 'Info.plist')]
const required = process.argv.includes('--require')

function giveUp(why) {
  if (required) {
    console.error(`build-native: ${why}`)
    process.exit(1)
  }
  console.warn(`build-native: ${why}; Junior's notch will take typed lines only`)
  process.exit(0)
}

if (process.platform !== 'darwin') giveUp('junior-voice builds on macOS only')

const mtime = (f) => statSync(f).mtimeMs
if (existsSync(target) && sources.every((s) => mtime(s) <= mtime(target))) process.exit(0)

if (spawnSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' }).status !== 0) {
  giveUp('swiftc not found (xcode-select --install)')
}

mkdirSync(bin, { recursive: true })
const slices = []
for (const arch of ['arm64', 'x86_64']) {
  const slice = path.join(bin, `junior-voice-${arch}`)
  const res = spawnSync(
    'xcrun',
    [
      'swiftc', '-O', '-swift-version', '5',
      '-target', `${arch}-apple-macos12.0`,
      '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', sources[1],
      sources[0], '-o', slice,
    ],
    { stdio: 'inherit' },
  )
  if (res.status !== 0) giveUp(`swiftc failed for ${arch}`)
  slices.push(slice)
}
const lipo = spawnSync('xcrun', ['lipo', '-create', ...slices, '-output', target], { stdio: 'inherit' })
if (lipo.status !== 0) giveUp('lipo failed')
for (const s of slices) rmSync(s, { force: true })
// Ad-hoc, so macOS can remember the microphone answer for this binary in dev.
// The requirement names the identifier, not this build's hash: an ad-hoc
// signature's default is the hash, and then every rebuild is a new program to
// macOS and it asks for the microphone and speech recognition all over again.
// The release build signs it again with the Developer ID.
spawnSync(
  'codesign',
  ['--force', '--sign', '-', '--identifier', 'sh.usejunior.voice', '--requirements', '=designated => identifier "sh.usejunior.voice"', target],
  { stdio: 'inherit' },
)
console.log(`built ${path.relative(desktop, target)}`)
