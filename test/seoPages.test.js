import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = fileURLToPath(new URL('..', import.meta.url))

const INNER_PAGES = [
  'about/index.html',
  'contact/index.html',
  'services/index.html',
  'services/ai-opportunity-audit/index.html',
  'services/ai-strategy-blueprint/index.html',
  'services/custom-ai-solutions/index.html',
  'services/ai-enablement-training/index.html',
  'services/fractional-ai-leadership/index.html',
]

const decode = (value) =>
  value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim()

const read = (relativePath) => fs.readFileSync(path.join(rootDir, relativePath), 'utf8')

const extractMetaDescription = (html) => {
  const match = html.match(/<meta\s+name="description"\s+content="([^"]*)"/)
  assert.ok(match, 'Expected a meta description')
  return match[1]
}

const extractCanonical = (html) => {
  const match = html.match(/<link\s+rel="canonical"\s+href="([^"]+)"/)
  assert.ok(match, 'Expected a canonical URL')
  return match[1]
}

const extractFaqSchema = (html) => {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
  const faq = blocks
    .map((block) => JSON.parse(block[1]))
    .find((data) => data['@type'] === 'FAQPage')

  assert.ok(faq, 'Expected FAQPage JSON-LD')
  return faq.mainEntity.map((item) => ({
    question: item.name,
    answer: item.acceptedAnswer.text,
  }))
}

const extractVisibleFaqs = (html) => {
  const items = [
    ...html.matchAll(
      /<details class="faq-item"[^>]*>\s*<summary>([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>/g,
    ),
  ]

  return items.map(([, question, answer]) => ({
    question: decode(question),
    answer: decode(answer),
  }))
}

test('homepage is crawlable HTML with H1, www canonical, and DutyGraph link', () => {
  const html = read('index.html')

  assert.match(html, /<h1[^>]*>[\s\S]*Intelligence/)
  assert.equal(extractCanonical(html), 'https://www.tier4intelligence.com/')
  assert.match(html, /https:\/\/dutygraph\.com\//)
  assert.match(html, /DutyGraph: map who does what in your company/)
  assert.match(html, /href="#contact"|href="\/#contact"/)
  assert.doesNotMatch(html, /id="root"/)
})

test('homepage meta description is 150 to 160 characters', () => {
  const description = extractMetaDescription(read('index.html'))
  assert.ok(
    description.length >= 150 && description.length <= 160,
    `homepage description is ${description.length} characters`,
  )
  assert.doesNotMatch(description, /—/)
})

test('inner pages use www canonicals', () => {
  for (const relativePath of INNER_PAGES) {
    const canonical = extractCanonical(read(relativePath))
    assert.match(canonical, /^https:\/\/www\.tier4intelligence\.com\//)
    assert.doesNotMatch(canonical, /^https:\/\/tier4intelligence\.com\//)
  }
})

test('robots.txt points the sitemap at the www host', () => {
  const robots = read('public/robots.txt')
  assert.match(robots, /Sitemap: https:\/\/www\.tier4intelligence\.com\/sitemap\.xml/)
  assert.doesNotMatch(robots, /Sitemap: https:\/\/tier4intelligence\.com\/sitemap\.xml/)
})

test('inner-page meta descriptions are 150 to 160 characters', () => {
  for (const relativePath of INNER_PAGES) {
    const description = extractMetaDescription(read(relativePath))
    assert.ok(
      description.length >= 150 && description.length <= 160,
      `${relativePath} description is ${description.length} characters`,
    )
    assert.doesNotMatch(description, /—/)
  }
})

test('inner-page FAQPage schema matches visible questions and answers', () => {
  for (const relativePath of INNER_PAGES) {
    const html = read(relativePath)
    assert.deepEqual(extractFaqSchema(html), extractVisibleFaqs(html), relativePath)
  }
})

test('services index uses the AI consulting title', () => {
  const html = read('services/index.html')
  assert.match(
    html,
    /<title>AI Consulting Services: From Opportunity to Implementation \| Tier 4 Intelligence<\/title>/,
  )
})

test('AI Opportunity Audit page has in-body CTAs and a direct-answer section', () => {
  const html = read('services/ai-opportunity-audit/index.html')
  const ctaMatches = [
    ...html.matchAll(/href="\/contact\/#assessment-form">Request an AI Opportunity Audit</g),
  ]
  assert.equal(ctaMatches.length, 2)
  assert.match(html, /<h2 class="section-title">What is an AI audit\?<\/h2>/)
})

test('site pages and llms.txt link to DutyGraph', () => {
  const files = [
    'index.html',
    'public/404.html',
    'public/privacy/index.html',
    'public/llms.txt',
    'src/components/Footer.jsx',
    'about/index.html',
    'contact/index.html',
    'services/index.html',
    'services/ai-opportunity-audit/index.html',
    'services/ai-strategy-blueprint/index.html',
    'services/custom-ai-solutions/index.html',
    'services/ai-enablement-training/index.html',
    'services/fractional-ai-leadership/index.html',
  ]

  for (const relativePath of files) {
    const contents = read(relativePath)
    assert.match(contents, /https:\/\/dutygraph\.com\//, relativePath)
  }

  assert.match(
    read('index.html'),
    /DutyGraph: map who does what in your company/,
  )
  assert.match(
    read('public/llms.txt'),
    /DutyGraph: map who does what in your company|map who does what in your company/,
  )
})

test('vercel.json does not rewrite unknown routes to the homepage', () => {
  const config = JSON.parse(read('vercel.json'))
  const destinations = config.rewrites.map((rule) => `${rule.source} -> ${rule.destination}`)
  assert.equal(
    destinations.some((rule) => rule.includes('/((?!api/') && rule.endsWith('/index.html')),
    false,
  )
  assert.ok(config.rewrites.some((rule) => rule.source === '/admin/(.*)'))
  assert.ok(config.rewrites.some((rule) => rule.source === '/audit'))
  assert.ok(config.rewrites.every((rule) => rule.destination !== '/index.html'))
  assert.ok(config.redirects.some((rule) => rule.source === '/services/(.*)'))
})
