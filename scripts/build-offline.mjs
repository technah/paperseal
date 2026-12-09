import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

async function listFiles(directory, prefix = '') {
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = prefix + entry.name
    if (entry.isDirectory()) {
      files.push(...await listFiles(path.join(directory, entry.name), relative + '/'))
    } else if (entry.isFile()) {
      files.push(relative)
    }
  }
  return files.sort()
}

export async function writeOfflineWorker(output) {
  const template = await readFile(new URL('./service-worker.template.js', import.meta.url), 'utf8')
  const revision = createHash('sha256').update(template)
  const shell = []
  const support = {}
  const buffers = []
  let bytes = 0

  for (const filename of await listFiles(output)) {
    if (filename.startsWith('vendor/licenses/') || path.basename(filename).startsWith('LICENSE')) continue
    const contents = await readFile(path.join(output, filename))
    revision.update(filename).update('\0').update(contents)
    if (filename.startsWith('pdfjs/')) {
      // Store all character maps, fonts and decoders in a single offline request.
      support[filename] = [bytes, contents.length]
      buffers.push(contents)
      bytes += contents.length
    } else {
      shell.push(filename)
    }
  }

  const pack = 'pdf-support.bin'
  await writeFile(path.join(output, pack), Buffer.concat(buffers))
  const configuration = JSON.stringify({
    version: revision.digest('hex').slice(0, 20),
    shell: [...shell, pack], pack, support,
  })
  const worker = template.replace('/* BUILD_CONFIG */ null', () => configuration)
  await writeFile(path.join(output, 'sw.js'), worker)
}
