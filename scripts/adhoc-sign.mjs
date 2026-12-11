// Ad-hoc signature for unsigned macOS builds (until M5-08 brings real signing).
//
// Switching a fuse (electronFuses in electron-builder.yml) changes the program file, which makes
// the signature Electron ships with invalid; on Apple Silicon the system then kills the app at
// the start ("exit 137"). An ad-hoc signature (no certificate, no identity) makes it start again.
// With a real certificate (CSC_LINK or CSC_NAME) electron-builder signs itself, and this does nothing.
import { execFileSync } from 'node:child_process'

export default async function adhocSign(context) {
  if (context.electronPlatformName !== 'darwin') return
  if (process.env.CSC_LINK || process.env.CSC_NAME) return
  const app = `${context.appOutDir}/${context.packager.appInfo.productFilename}.app`
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
  console.log(`  • ad-hoc signed ${app}`)
}
