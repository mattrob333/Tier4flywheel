import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const rootDir = fileURLToPath(new URL('..', import.meta.url))
const distIndexPath = path.join(rootDir, 'dist', 'index.html')

const REQUIRED_SNIPPETS = [
  '<h1',
  'Build a More',
  'Intelligent Business',
  'href="/services/"',
  'href="/about/"',
  'href="/contact/"',
  'https://dutygraph.com/',
]

async function prerenderHome() {
  if (!fs.existsSync(distIndexPath)) {
    throw new Error(`Missing ${distIndexPath}. Run vite build first.`)
  }

  const vite = await createServer({
    root: rootDir,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
    ssr: {
      noExternal: ['gsap', 'lucide-react'],
    },
  })

  try {
    const { render } = await vite.ssrLoadModule('/src/entry-server.jsx')
    const appHtml = render()

    if (!appHtml.includes('<h1')) {
      throw new Error('Homepage SSR output is missing an H1.')
    }

    let html = fs.readFileSync(distIndexPath, 'utf8')
    const rootPattern = /<div id="root"><\/div>/

    if (!rootPattern.test(html)) {
      throw new Error('Could not find empty <div id="root"></div> in dist/index.html.')
    }

    html = html.replace(rootPattern, `<div id="root">${appHtml}</div>`)

    for (const snippet of REQUIRED_SNIPPETS) {
      if (!html.includes(snippet)) {
        throw new Error(`Prerendered homepage HTML is missing required snippet: ${snippet}`)
      }
    }

    fs.writeFileSync(distIndexPath, html)
    console.log('Prerendered crawlable homepage HTML into dist/index.html')
  } finally {
    await vite.close()
  }
}

prerenderHome().catch((error) => {
  console.error(error)
  process.exit(1)
})
