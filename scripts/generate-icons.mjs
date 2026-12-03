// Generates app icons from assets/logo/playwerk-app-icon.svg into build/.
// Run with `npm run icons` after the logo changes; the results are committed.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import png2icons from 'png2icons'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'assets/logo/playwerk-app-icon.svg')
const buildDir = join(root, 'build')
const linuxDir = join(buildDir, 'icons')

const LINUX_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024]

const svg = await readFile(source)
const render = (size) => sharp(svg, { density: 384 }).resize(size, size).png().toBuffer()

await mkdir(linuxDir, { recursive: true })

const master = await render(1024)
await writeFile(join(buildDir, 'icon.png'), master)

for (const size of LINUX_SIZES) {
  await writeFile(join(linuxDir, `${size}x${size}.png`), await render(size))
}

const icns = png2icons.createICNS(master, png2icons.BICUBIC, 0)
const ico = png2icons.createICO(master, png2icons.BICUBIC, 0, false, true)
if (!icns || !ico) throw new Error('Icon conversion failed')
await writeFile(join(buildDir, 'icon.icns'), icns)
await writeFile(join(buildDir, 'icon.ico'), ico)

console.log(`Icons written to ${buildDir}`)
