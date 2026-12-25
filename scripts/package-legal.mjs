/*
 * SPDX-License-Identifier: GPL-3.0-only
 * Part of CircuiTikZ-Designer; see LICENSE and NOTICE.md.
 * Added 2026-10-30: package legal notices and corresponding source.
 */
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const out = join(root, "dist")
const legal = join(out, "legal")
const source = join(out, "source")
const escape = text => text.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]))
const exists = async path => stat(path).then(() => true, e => { if (e.code === "ENOENT") return false; throw e })
async function copy(from, to) {
    await mkdir(dirname(to), { recursive: true })
    await copyFile(from, to)
}

// Remove only this script's generated directories, so removed source files and
// old package versions cannot survive into a later release snapshot.
for (const directory of [legal, source]) {
    if (dirname(directory) !== out || dirname(out) !== root) throw new Error("Invalid output path")
    await rm(directory, { recursive: true, force: true })
}
await mkdir(legal, { recursive: true })
for (const name of ["LICENSE", "NOTICE.md", "THIRD_PARTY_NOTICES.md"]) {
    await copy(join(root, name), join(legal, name === "LICENSE" ? "LICENSE.txt" : name))
}
// Collect original package notices, including transitively installed runtime packages.
const inventory = []
for (const project of ["", "mcp"]) {
    if (!await exists(join(root, project, "node_modules"))) {
        if (!project) throw new Error("Run npm ci before packaging licenses")
        continue
    }
    const lock = JSON.parse(await readFile(join(root, project, "package-lock.json"), "utf8"))
    for (const [location, info] of Object.entries(lock.packages)) {
        // Parcel can bundle these runtime polyfills even though package.json
        // historically classifies them as development dependencies.
        const bundledPolyfills = ["buffer", "base64-js", "ieee754", "path-browserify", "process"]
        const isPolyfill = bundledPolyfills.some(name => location.endsWith(`node_modules/${name}`))
        if (!location || (info.dev && !isPolyfill) || info.link) continue
        const directory = join(root, project, location)
        if (!await exists(directory)) {
            if (info.optional) continue
            throw new Error(`Missing dependency: ${project}/${location}`)
        }
        const pkg = JSON.parse(await readFile(join(directory, "package.json"), "utf8"))
        const noticeFiles = (await readdir(directory)).filter(name => /^(licen[sc]e|copying|notice|copyright)([.-]|$)/i.test(name))
        if (!noticeFiles.length) throw new Error(`No license text found for ${pkg.name}; review before distribution`)
        const target = `${project || "app"}/${location}`
        for (const name of noticeFiles) {
            if ((await stat(join(directory, name))).isFile()) await copy(join(directory, name), join(legal, "npm", target, name))
        }
        // Some dependencies put additional attribution in their README.
        for (const name of (await readdir(directory)).filter(name => /^readme([.-]|$)/i.test(name))) {
            if ((await stat(join(directory, name))).isFile()) await copy(join(directory, name), join(legal, "npm", target, name))
        }
        inventory.push({ name: pkg.name, version: pkg.version, license: pkg.license, origin: info.resolved, notices: `npm/${target}/` })
    }
}
await writeFile(join(legal, "npm-inventory.json"), JSON.stringify(inventory, null, 2) + "\n")

// Explicit source roots avoid copying caches, credentials, old releases or dist recursively.
// Copy working files (including uncommitted changes), never git show HEAD.
const files = []
async function snapshot(directory) {
    for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
        if (entry.isSymbolicLink()) throw new Error(`Review source symlink before release: ${directory}/${entry.name}`)
        if (["node_modules", "__pycache__"].includes(entry.name)) continue
        const name = join(directory, entry.name)
        if (entry.isDirectory()) await snapshot(name)
        else if (entry.isFile()) {
            await copy(join(root, name), join(source, name))
            files.push(name.replaceAll("\\", "/"))
        }
    }
}
for (const directory of ["src", "scripts", "mcp", "xmlSchema", "examples", ".github"]) await snapshot(directory)
for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    if (!/\.md$/.test(entry.name) && !["LICENSE", "package.json", "package-lock.json", "tsconfig.json", ".parcelrc", ".posthtmlrc", ".htmlnanorc", ".editorconfig", ".gitattributes", ".gitignore", ".npmignore", ".prettierrc", ".prettierignore"].includes(entry.name)) continue
    await copy(join(root, entry.name), join(source, entry.name))
    files.push(entry.name)
}
for (const name of files.filter(name => /(?:LICENSE|NOTICE)/i.test(name) && name.startsWith("src/"))) {
    await copy(join(root, name), join(legal, name))
}
await writeFile(join(source, "index.html"), `<!doctype html><meta charset="utf-8"><title>Corresponding source</title><h1>本次构建的对应源码 / Corresponding source</h1><p>保留目录结构下载文件。构建：Node.js 20+，npm ci，然后 npm run build。可选 MCP：npm --prefix mcp ci，然后 npm run mcp。详见 README.md。</p><ul>${files.sort().map(name => `<li><a href="${name.split("/").map(encodeURIComponent).join("/")}">${escape(name)}</a></li>`).join("\n")}</ul>`)
await writeFile(join(legal, "SOURCE.html"), '<!doctype html><meta charset="utf-8"><title>Source</title><p><a href="../source/index.html">本次构建的完整对应源码 / Corresponding source for this build</a></p><p>GPL-3.0-only; no warranty. See LICENSE.txt and NOTICE.md.</p>')
console.log(`Packaged ${files.length} source files and notices for ${inventory.length} runtime dependencies in ${relative(root, out)}`)
