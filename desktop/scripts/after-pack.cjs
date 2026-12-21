// electron-builder afterPack hook: runs after the app is laid out and before
// it is signed, so anything removed here never breaks a signature.
const { rmSync, writeFileSync } = require('node:fs')
const path = require('node:path')

exports.default = async function afterPack(context) {
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  // The npm-installed Electron still carries its "drop an app here" shell.
  rmSync(path.join(app, 'Contents/Resources/default_app.asar'), { force: true })
  // electron-updater reads this before it downloads an update. electron-builder
  // writes it only for zip/dmg targets, and we build `dir`, so write it here.
  writeFileSync(
    path.join(app, 'Contents/Resources/app-update.yml'),
    'provider: github\nowner: getjunior-dev\nrepo: junior\nupdaterCacheDirName: junior-updater\n',
  )
}
