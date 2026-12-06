// A tiny stand-in for a language server, for tests: speaks LSP over stdio, answers a few
// requests, and misbehaves on demand. Not a real server; it exists to test the host.
//   - document text containing "CRASH"  -> the process exits with code 3
//   - document text containing "HANG"   -> hover never answers
//   - env FAKE_LS_NO_INIT=1             -> never answers initialize
//   - env FAKE_LS_EXIT_ON_START=1       -> exits at once
const documents = new Map()
let configuration = null
let buffer = Buffer.alloc(0)

if (process.env.FAKE_LS_EXIT_ON_START) process.exit(4)

function send(message) {
  const body = Buffer.from(JSON.stringify(message))
  process.stdout.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]))
}
let requestId = 1000
function ask(method, params) {
  send({ jsonrpc: '2.0', id: requestId++, method, params })
}

process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    const end = buffer.indexOf('\r\n\r\n')
    if (end === -1) return
    const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, end).toString())[1])
    if (buffer.length < end + 4 + length) return
    const message = JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString())
    buffer = buffer.subarray(end + 4 + length)
    handle(message)
  }
})

function diagnose(uri, text) {
  const diagnostics = []
  text.split('\n').forEach((line, index) => {
    const column = line.indexOf('BAD')
    if (column !== -1) {
      diagnostics.push({
        range: { start: { line: index, character: column }, end: { line: index, character: column + 3 } },
        severity: 1,
        source: 'fake',
        message: 'found BAD',
      })
    }
  })
  send({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri, diagnostics } })
}

function handle(message) {
  const { id, method, params } = message
  if (id >= 1000 && method === undefined) {
    // the answer to our workspace/configuration request
    configuration = message.result
    return
  }
  if (method === 'initialize') {
    if (process.env.FAKE_LS_NO_INIT) return
    send({
      jsonrpc: '2.0',
      id,
      result: {
        capabilities: { textDocumentSync: 1, hoverProvider: true, completionProvider: {}, definitionProvider: true },
        // echoed so tests can check what the client told the server
        serverInfo: { name: 'fake', rootUri: params.rootUri, folders: params.workspaceFolders },
      },
    })
  } else if (method === 'initialized') {
    ask('workspace/configuration', { items: [{ section: 'ansible' }] })
  } else if (method === 'textDocument/didOpen') {
    const { uri, text, version } = params.textDocument
    documents.set(uri, { text, version })
    if (text.includes('CRASH')) process.exit(3)
    diagnose(uri, text)
  } else if (method === 'textDocument/didChange') {
    const text = params.contentChanges[0].text
    documents.set(params.textDocument.uri, { text, version: params.textDocument.version })
    if (text.includes('CRASH')) process.exit(3)
    diagnose(params.textDocument.uri, text)
  } else if (method === 'textDocument/didSave') {
    // The real server runs ansible-lint on the saved file only now; say so in a finding.
    send({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri: params.textDocument.uri, diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, severity: 3, message: 'saved' }] } })
  } else if (method === 'textDocument/didClose') {
    documents.delete(params.textDocument.uri)
    send({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri: params.textDocument.uri, diagnostics: [] } })
  } else if (method === 'textDocument/hover') {
    const doc = documents.get(params.textDocument.uri)
    if (doc && doc.text.includes('HANG')) return
    send({ jsonrpc: '2.0', id, result: { contents: { kind: 'markdown', value: `hover at ${params.position.line}:${params.position.character} v${doc?.version} config=${JSON.stringify(configuration)}` } } })
  } else if (method === 'textDocument/completion') {
    send({ jsonrpc: '2.0', id, result: [{ label: 'alpha', kind: 3 }, { label: 'beta', kind: 5, detail: 'a field' }] })
  } else if (method === 'textDocument/definition') {
    send({ jsonrpc: '2.0', id, result: [{ uri: params.textDocument.uri, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } }] })
  } else if (method === 'shutdown') {
    send({ jsonrpc: '2.0', id, result: null })
  } else if (method === 'exit') {
    process.exit(0)
  } else if (id !== undefined && method) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `unknown ${method}` } })
  }
}
