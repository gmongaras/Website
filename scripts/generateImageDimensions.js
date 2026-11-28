import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'

const imageRoots = [
  path.resolve('public/blogs/images'),
  path.resolve('public/optimized/blogs/images'),
]
const outputPath = path.resolve('src/blogImageDimensions.js')
const imageFormats = new Set(['gif', 'png', 'jpg', 'jpeg', 'webp', 'svg'])
const imageFiles = []

function visit(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      visit(entryPath)
      continue
    }

    if (!imageFormats.has(path.extname(entry.name).slice(1).toLowerCase())) continue
    imageFiles.push(entryPath)
  }
}

for (const imageRoot of imageRoots) {
  if (fs.existsSync(imageRoot)) visit(imageRoot)
}

const entries = await Promise.all(imageFiles.map(async (filePath) => {
  const { width, height } = await sharp(filePath).metadata()
  if (!width || !height) throw new Error(`Could not read image dimensions: ${filePath}`)

  const relativePath = `/${path.relative(path.resolve('public'), filePath).replaceAll('\\', '/')}`
  return [relativePath, { width, height }]
}))
const dimensions = Object.fromEntries(entries)

fs.writeFileSync(
  outputPath,
  `export const blogImageDimensions = ${JSON.stringify(dimensions, null, 2)}\n`,
)
