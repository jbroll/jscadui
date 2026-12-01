import { copyTask, parseArgs } from '@jbroll/jsx6-build'
import { execSync } from 'child_process'
import { existsSync, mkdirSync, readFileSync, copyFileSync, rmSync, readdirSync } from 'fs'
import { fileURLToPath } from 'url'
import liveServer from 'live-server'
import { buildParts } from '../../packages/parts/bin/build.js'
import {serve, serveFrame} from './serve.js'
import { fillFrameHtml, fillHtmlOrigins } from './src_build/frameHtml.js'
import { genExamplesManifest } from './src_build/genExamplesManifest.js'
import { hashAssetGraph } from './src_build/hashAssets.js'
import { relayOrigin } from './src_build/relayOrigin.js'

import { buildBundle, buildOne } from '@jscadui/demo-utils/src/esbuildUtil.js'
import { rawImportPlugin } from './src_build/rawImport.js'

// Read package.json for about page
const pkg = JSON.parse(readFileSync('./package.json', 'utf-8'))
const dependencies = Object.entries(pkg.dependencies || {})
  .map(([name, version]) => {
    const v = String(version)
    // Handle npm: aliases like "npm:@jbroll/jscad-modeling@2.12.8"
    // Show the actual package name, not the alias
    if (v.startsWith('npm:')) {
      const actual = v.slice(4) // remove "npm:"
      // Extract package name and version (handle scoped packages like @scope/name@version)
      const lastAt = actual.lastIndexOf('@')
      return { name: actual.slice(0, lastAt), version: actual.slice(lastAt + 1) }
    }
    if (v.startsWith('file:')) {
      const linked = JSON.parse(readFileSync(v.slice(5) + '/package.json', 'utf-8'))
      return { name: linked.name, version: linked.version }
    }
    return { name, version }
  })
  .sort((a, b) => a.name.localeCompare(b.name))
  .map(({ name, version }) => `<li>${name} ${version}</li>`)
  .join('\n        ')

/** @param {string} content */
const injectAboutInfo = (content) => {
  return content
    .replace('<span id="about-version">0.0.0</span>', `<span id="about-version">${pkg.version}</span>`)
    .replace('<ul id="about-dependencies"></ul>', `<ul id="about-dependencies">\n        ${dependencies}\n      </ul>`)
}

// *************** read parameters **********************
const { dev, port = Number(process.env.JSCAD_WEB_PORT) || 5120, serve:serveBuild=false, skipDocs:skipDocsArg=false } = parseArgs()
// Production output is public; its source maps would publish the sources.
process.env.JSCAD_SOURCEMAP ??= dev ? '1' : '0'
// CI has no sibling OpenJSCAD.org checkout to generate docs from, so its build
// sets JSCAD_SKIP_DOCS; --skipDocs stays the explicit flag (ci/render).
const skipDocs = skipDocsArg || process.env.JSCAD_SKIP_DOCS === '1'

// The frame is a second origin. Its page bakes both: __APP_ORIGIN__ is the only
// sender it answers, __RUN_ORIGIN__ is its own name in the CSP ('self' matches
// nothing inside a sandboxed frame).
const appOrigin = process.env.FRAME_APP_ORIGIN || (dev ? `http://localhost:${port}` : 'https://jscad.rkroll.com')
const runOrigin = process.env.FRAME_RUN_ORIGIN || (dev ? `http://localhost:${port + 1}` : 'https://jscad-run.rkroll.com')
const relay = relayOrigin({ dev, appOrigin })
// The app shell CSP names the same build-derived origins: no dev-only localhost
// reaches a production page, and a launcher build follows its own app origin.
const htmlFilter = {
  filter: (content) => fillHtmlOrigins(injectAboutInfo(content), { appOrigin, runOrigin, relayOrigin: relay, dev }),
  include: ['index.html']
}
const frameHtmlFilter = {
  filter: (content) => fillFrameHtml(content, { appOrigin, runOrigin, dev }),
  include: ['frame/index.html'],
}

const watch = dev
// JSCAD_OUT_DIR lets the single-script local starter build a matching
// app+frame pair (build_local/) without touching build/ or build_dev/.
const outDir = process.env.JSCAD_OUT_DIR || (dev ? 'build_dev' : 'build')
// Docs come from the sibling OpenJSCAD.org checkout that also provides @jscad/modeling.
const jscadDir = '../../../OpenJSCAD.org'
const docsDir = jscadDir + '/docs'
if (!skipDocs && !existsSync(docsDir)) {
  if (!existsSync(jscadDir + '/package.json')) {
    throw new Error(`no OpenJSCAD.org checkout at ${jscadDir}; clone it beside jscadui or pass --skipDocs`)
  }
  console.log('generating docs in ' + jscadDir)
  if (!existsSync(jscadDir + '/node_modules/jsdoc')) execSync('npm install', { cwd: jscadDir, stdio: 'inherit' })
  execSync('npm run docs', { cwd: jscadDir, stdio: 'inherit' })
}

/******************************* SETUP  *************/
mkdirSync(outDir, { recursive: true })

// Clean generated output so repeated builds do not stack hashed files.
// build.js only recopied examples before, leaving prior hashed bundles
// (e.g. bundle.jscad_io.315b95f2.315b95f2.js) and stacked main.*.js behind.
if (existsSync(outDir + '/build')) {
  rmSync(outDir + '/build', { recursive: true, force: true })
}
mkdirSync(outDir + '/build', { recursive: true })
for (const f of readdirSync(outDir)) {
  if (/^main\.[0-9a-f]{8}\.(js|css)$|\.map$/.test(f)) rmSync(outDir + '/' + f, { force: true })
}

/**************************** COPY STATIC ASSETS  *************/

copyTask('static', outDir, { include: [], exclude: [], watch, filters: [htmlFilter, frameHtmlFilter] })

// Clean examples directory before copying to prevent orphaned files
if (existsSync(outDir + '/examples')) {
  rmSync(outDir + '/examples', { recursive: true, force: true })
}
copyTask('examples', outDir+'/examples', { include: [], exclude: [], watch, filters: [] })
// Static manifest so the demo browser works without server directory autoindex.
genExamplesManifest('examples', outDir + '/examples/manifest.json')

// Before the libs copy: it writes the _catalog/ shims into libs/, which the copy and the library list must include.
buildParts(outDir + '/parts')

if (existsSync(outDir + '/libs')) rmSync(outDir + '/libs', { recursive: true, force: true })
if (existsSync('libs')) copyTask('libs', outDir + '/libs', { include: [], exclude: [], watch, filters: [] })
// Deployed library directory names, so the frame worker can map bare JS
// requires of them (e.g. 'NopSCADlib/...') to /libs/ instead of the CDN.
const libraries = existsSync('libs')
  ? readdirSync('libs', { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
  : []
//in dev mode dont try to sync docs, just copy the first time 
if(!skipDocs && !(dev & existsSync(outDir + "/docs"))){
  // this task is heavy
  copyTask(docsDir, outDir + "/docs", { include: [], exclude: [], watch:false, filters: [] })
}

/**************************** BUILD JS bundles - watched in dev mode *************/
await buildBundle(outDir + '/build', 'bundle.threejs.js', { globalName: 'THREE', watch: dev })
// The chat's docs index, loaded on first use (src/apiIndex.js).
await buildBundle(outDir + '/build', 'bundle.api-index.js', { format: 'esm', watch: dev })
await buildBundle(outDir + '/build', 'bundle.regl.js', { globalName: 'regl', watch: dev })
// render-regl bundle needs CJS loader for gl-mat4/gl-vec3 dependencies
await buildBundle(outDir + '/build', 'bundle.render-regl.js', {
  globalName: 'RenderReglBundle',
  watch: dev,
  loader: { '.js': 'js', '.jsx': 'jsx' }
})

// The model engine is built once, into the frame (see COMPUTE FRAME below).
// Nothing on the app origin runs model code, so nothing here needs modeling,
// manifold, io, fluent, params-core, the V1 api, openscad or text.

// openscad-parser barrel-exports Node-only classes (PreludeUtil, CodeFile,
// IncludeResolver) whose files have top-level require("fs"/"path"/"os").
// We never call those code paths in the browser, but the require() at module
// init still runs.  Provide safe no-op stubs so the bundle loads without
// throwing "Dynamic require of 'fs' is not supported".
const nodeBuiltinStubPlugin = {
  name: 'node-builtin-stubs',
  setup(build) {
    const filter = /^(node:)?(fs|path|os|fs\/promises)$/
    build.onResolve({ filter }, args => ({ path: args.path, namespace: 'node-shim' }))
    build.onLoad({ filter: /.*/, namespace: 'node-shim' }, args => {
      // Strip node: prefix if present
      const moduleName = args.path.replace(/^node:/, '')
      const stubs = {
        fs: `
          exports.readFileSync = () => ''
          exports.writeFileSync = () => {}
          exports.existsSync = () => false
          exports.mkdirSync = () => {}
          exports.readdirSync = () => []
          exports.promises = {
            readFile: async () => '',
            writeFile: async () => {},
            readdir: async () => [],
            mkdir: async () => {},
          }
        `,
        'fs/promises': `
          exports.readFile = async () => ''
          exports.writeFile = async () => {}
          exports.readdir = async () => []
          exports.mkdir = async () => {}
        `,
        path: `
          exports.join = (...p) => p.filter(Boolean).join('/')
          exports.basename = (p, ext) => { const b = (p || '').replace(/.*\\//, ''); return ext ? b.replace(ext, '') : b }
          exports.dirname = p => (p || '').replace(/\\/[^\\/]*$/, '') || '.'
          exports.resolve = (...p) => p.filter(Boolean).join('/')
          exports.isAbsolute = p => (p || '').startsWith('/')
          exports.extname = p => ((p || '').match(/\\.[^.]*$/) || [''])[0]
          exports.sep = '/'
          exports.default = exports
        `,
        os: `
          exports.tmpdir = () => '/tmp'
          exports.homedir = () => '/'
          exports.cpus = () => [{}]
          exports.platform = () => 'browser'
        `,
      }
      return { contents: stubs[moduleName] || 'exports.default = {}', loader: 'js' }
    })
  },
}

/**************************** BUILD JS THAT can change and watch if in dev mode *************/
await buildOne('src_bundle', outDir, 'bundle.fs-serviceworker.js', watch, { format: 'iife' })


/**************************** BUILD MAIN JS and watch if in dev mode *************/
const loader = {
  '.example.js': 'text', // parse example files as text
  '.js': 'tsx',
  '.jsx': 'tsx',
}
await buildOne('.', outDir, 'main.js', watch, { format: 'esm', loader, plugins: [rawImportPlugin], define: { __FRAME_ORIGIN__: JSON.stringify(runOrigin), __RELAY_ORIGIN__: JSON.stringify(relayOrigin({ dev, appOrigin })), __LOCAL_FS__: JSON.stringify(process.env.JSCAD_LOCAL_FS === '1') } })

// Separate test worker: runs the project's test files off the main thread,
// so a hang burns the kill timer instead of freezing the viewer. Same origin
// as the app, so `new Worker` needs no blob. A production leaf like the rest
// of build/: main.js's literal ref is rewritten to its hashed name.
await buildOne('src_frame', outDir + '/build', 'bundle.test-worker.js', watch, { format: 'iife' })

/******************************* COMPUTE FRAME (/frame) ***********************/
// The only place model code runs. Bundle set mirrors the app's src_bundle
// sources (canonical, shared) plus src_frame's own worker entry
// (blob __BUNDLE_BASE__ + project file map).
const frameDir = outDir + '/frame'
// Named 'assets', not 'build': deploy.sh publishes $content_dir/build when the
// content dir has one, which would publish the bundles instead of the frame.
const frameBuildDir = frameDir + '/assets'
if (existsSync(frameBuildDir)) rmSync(frameBuildDir, { recursive: true, force: true })
mkdirSync(frameBuildDir, { recursive: true })
// Each production build renames frame.js to a new hash; drop the old ones.
// A 'build' left by an older tree would make deploy.sh publish it in place of
// the frame root, so it goes too.
if (existsSync(frameDir)) {
  for (const f of readdirSync(frameDir)) {
    if (/^frame\.[0-9a-f]{8}\.js$|\.map$/.test(f)) rmSync(frameDir + '/' + f)
  }
  rmSync(frameDir + '/build', { recursive: true, force: true })
}
const frameCjs = { '.js': 'js', '.jsx': 'jsx' }
// Bundles whose errors the agent reads keep their identifiers; the big ones stay fully minified (+56% frame JS otherwise).
// esbuild's minify: true overrides minifyIdentifiers: false, so the parts are spelled out.
const FRAME_ESBUILD = { minify: false, minifyWhitespace: true, minifySyntax: true, minifyIdentifiers: false }
// jscad-text's FontMap reads import.meta.url only where XMLHttpRequest is
// missing (Node), a branch these browser bundles never take.
const nodeOnlyImportMeta = { 'empty-import-meta': 'silent' }
await buildBundle(frameBuildDir, 'bundle.jscad_modeling.js', { ...FRAME_ESBUILD, format: 'cjs', watch: dev, loader: frameCjs })
copyFileSync('../../node_modules/manifold-3d/manifold.wasm', frameBuildDir + '/manifold.wasm')
await buildBundle(frameBuildDir, 'bundle.jscad_io.js', { format: 'cjs', watch: dev, loader: frameCjs })
await buildBundle(frameBuildDir, 'bundle.model-tools.js', {
  ...FRAME_ESBUILD,
  format: 'cjs',
  watch: dev,
  loader: frameCjs,
  external: ['@jscad/modeling'],
})
await buildBundle(frameBuildDir, 'bundle.jscad-fluent.js', {
  ...FRAME_ESBUILD,
  format: 'cjs',
  watch: dev,
  loader: frameCjs,
  external: ['@jscad/modeling', '@jscad/modeling-for-anchors', '@jbroll/jscad-anchors'],
})
// v1 .jscad models require @jscad/csg, which resolves to this bundle.
await buildBundle(frameBuildDir, 'bundle.V1_api.js', { format: 'cjs', watch: dev, loader: frameCjs })
await buildBundle(frameBuildDir, 'bundle.params_core.js', { format: 'cjs', watch: dev, loader: frameCjs })
// The tree bundles. '@jscad/modeling' resolves to the anchored tree, so the
// jscad twins take their raw engine from '@jscad/modeling-for-manifold' (the
// plain modeling bundle); keeping it external shares that one engine copy.
// The manifold twins bundle @jscadui/manifold, whose own import of
// '@jscad/modeling-for-manifold' stays external for the same reason.
await buildBundle(frameBuildDir, 'bundle.model_tree_jscad.js', {
  ...FRAME_ESBUILD,
  format: 'cjs',
  watch: dev,
  loader: frameCjs,
  external: ['@jscad/modeling-for-manifold'],
})
await buildBundle(frameBuildDir, 'bundle.model_tree_anchored_jscad.js', {
  ...FRAME_ESBUILD,
  format: 'cjs',
  watch: dev,
  loader: frameCjs,
  external: ['@jscad/modeling', '@jscad/modeling-for-anchors', '@jbroll/jscad-anchors', '@jscad/modeling-for-manifold'],
})
await buildBundle(frameBuildDir, 'bundle.model_tree_manifold.js', {
  ...FRAME_ESBUILD,
  format: 'cjs',
  watch: dev,
  loader: frameCjs,
  external: ['module', '@jscad/modeling-for-manifold'],
})
await buildBundle(frameBuildDir, 'bundle.model_tree_anchored_manifold.js', {
  ...FRAME_ESBUILD,
  format: 'cjs',
  watch: dev,
  loader: frameCjs,
  external: ['module', '@jscad/modeling', '@jscad/modeling-for-anchors', '@jbroll/jscad-anchors', '@jscad/modeling-for-manifold'],
})
// The anchors package isn't a workspace dependency, so alias its bare specifier
// to the pinned checkout esbuild cannot otherwise resolve. '@jscad/modeling'
// stays external: anchors wraps the tree the alias maps in at runtime.
await buildBundle(frameBuildDir, 'bundle.jscad-anchors.js', {
  ...FRAME_ESBUILD,
  format: 'cjs',
  watch: dev,
  loader: frameCjs,
  external: ['@jscad/modeling'],
  alias: { '@jbroll/jscad-anchors': fileURLToPath(new URL('../../.deps-cache/jscad-anchors/src/index.js', import.meta.url)) },
})
await buildBundle(frameBuildDir, 'bundle.jscadui.transform-babel.js', { globalName: 'jscadui_transform_babel', watch: dev })
await buildBundle(frameBuildDir, 'bundle.openscad.js', {
  globalName: 'jscadui_openscad',
  watch: dev,
  // CJS like the other frame bundles: the tsx loader breaks CommonJS
  // require resolution in node_modules (openscad-parser's extensionless
  // barrel requires). No JSX in this closure (parser CJS + openscad TS +
  // runtime JS), so the plain js loader is safe.
  loader: frameCjs,
  plugins: [nodeBuiltinStubPlugin],
  logOverride: nodeOnlyImportMeta,
})
await buildBundle(frameBuildDir, 'bundle.jscad_text.js', {
  format: 'cjs',
  watch: dev,
  loader: frameCjs,
  plugins: [nodeBuiltinStubPlugin],
  logOverride: nodeOnlyImportMeta,
})
// Frame worker: readFileWeb (origin-based) cannot work in the blob worker,
// so substitute the map-aware loader — same shim pattern as the run app.
await buildOne('src_frame', frameBuildDir, 'bundle.frame-worker.js', watch, {
  ...FRAME_ESBUILD,
  format: 'iife',
  plugins: [{
    name: 'read-file-shim',
    setup(build) {
      build.onResolve({ filter: /readFileWeb\.js$/ }, (args) => {
        if (args.path.endsWith('readFileWeb.js') && args.importer.endsWith('packages/require/index.js')) {
          return { path: fileURLToPath(new URL('./src_frame/readFileFrame.js', import.meta.url)) }
        }
      })
    },
  }],
})
await buildOne('src_frame', frameDir, 'frame.js', watch, {
  format: 'esm',
  define: { __ALLOWED_ORIGIN__: JSON.stringify(appOrigin), __LIBRARIES__: JSON.stringify(libraries) },
})

// Content-hash entry assets in production so 1-year-cached bundles bust on change.
if (!dev) {
  hashAssetGraph(outDir, { assets: 'build', entries: ['main.css', 'main.js'], htmlRefs: ['main.js', 'main.css'] })
  // The worker importScripts the hashed transform-babel and openscad leaves.
  const worker = 'bundle.frame-worker.js'
  hashAssetGraph(frameDir, { assets: 'assets', exclude: [worker], entries: [`assets/${worker}`, 'frame.js'], htmlRefs: ['frame.js'] })
}


/**************************** LIVE SERVER if in dev mode *************/
// docs folder is too heavy for watch
if (dev) {
  serveFrame(port + 1, appOrigin, outDir + '/frame')
  // cors: the frame's opaque origin reads examples and model files from here.
  liveServer.start({ root: outDir, port, open: false, cors: true, ignore: outDir + '/docs' })
} else if (serveBuild) {
  serveFrame(port + 1, appOrigin, outDir + '/frame')
  serve(port)
}

//*/
