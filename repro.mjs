import assert from "node:assert/strict"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"

const TYPE = { DATA: 0, ATTACH: 1, RESIZE: 3, SCREEN: 5, STATUS: 7, GEOMETRY: 10 }
const root = fs.mkdtempSync(path.join(os.tmpdir(), "pty-resize-before-attach-"))
const name = `resize-before-attach-${process.pid}`
const env = { ...process.env, PTY_ROOT: root, PTY_ROOT_LEGACY_SILENT: "1" }

const frame = (type, payload = Buffer.alloc(0)) => {
  const header = Buffer.alloc(5)
  header.writeUInt8(type)
  header.writeUInt32BE(payload.length, 1)
  return Buffer.concat([header, payload])
}

const resize = (rows, cols) => {
  const payload = Buffer.alloc(4)
  payload.writeUInt16BE(rows, 0)
  payload.writeUInt16BE(cols, 2)
  return frame(TYPE.RESIZE, payload)
}

const runPty = (args) => spawnSync("pty", args, { env, encoding: "utf8" })
const run = runPty(["run", "-d", "--id", name, "--no-display-name", "--", "sh", "-c", "exec cat"])
assert.equal(run.status, 0, run.stderr)

let socket
try {
  socket = net.createConnection(path.join(root, `${name}.sock`))
  const packets = []
  let buffered = Buffer.alloc(0)
  const waiters = new Set()

  socket.on("data", (chunk) => {
    buffered = Buffer.concat([buffered, chunk])
    while (buffered.length >= 5) {
      const length = buffered.readUInt32BE(1)
      if (buffered.length < 5 + length) break
      packets.push({ type: buffered.readUInt8(0), payload: buffered.subarray(5, 5 + length) })
      buffered = buffered.subarray(5 + length)
    }
    for (const wake of waiters) wake()
  })

  const waitFor = (predicate, label) => new Promise((resolve, reject) => {
    const existing = packets.find(predicate)
    if (existing) return resolve(existing)
    const timer = setTimeout(() => {
      waiters.delete(check)
      reject(new Error(`timed out waiting for ${label}`))
    }, 5_000)
    const check = () => {
      const packet = packets.find(predicate)
      if (!packet) return
      clearTimeout(timer)
      waiters.delete(check)
      resolve(packet)
    }
    waiters.add(check)
  })

  await new Promise((resolve, reject) => {
    socket.once("connect", resolve)
    socket.once("error", reject)
  })

  const marker = "PRE_ATTACH_DATA_IS_VALID"
  socket.write(frame(TYPE.DATA, Buffer.from(`${marker}\n`)))
  await waitFor(
    (packet) => packet.type === TYPE.DATA && packet.payload.includes(Buffer.from(marker)),
    "pre-ATTACH DATA",
  )

  socket.write(Buffer.concat([resize(13, 37), frame(TYPE.STATUS)]))
  const statusPacket = await waitFor((packet) => packet.type === TYPE.STATUS, "STATUS barrier")
  const stats = JSON.parse(statusPacket.payload.toString())
  const observed = {
    preAttachDataAccepted: true,
    clients: stats.clients,
    terminal: { rows: stats.terminal.rows, cols: stats.terminal.cols },
    geometryFrame: packets.some((packet) => packet.type === TYPE.GEOMETRY),
    screenFrame: packets.some((packet) => packet.type === TYPE.SCREEN),
  }

  console.log(JSON.stringify(observed, null, 2))
  assert.equal(observed.preAttachDataAccepted, true)
  assert.deepEqual(
    { total: stats.clients.total, attached: stats.clients.attached, readOnly: stats.clients.readOnly },
    { total: 0, attached: 0, readOnly: 0 },
    "RESIZE before ATTACH must not admit a client or grant geometry authority",
  )
  assert.deepEqual(observed.terminal, { rows: 24, cols: 80 })
  assert.equal(observed.geometryFrame, false)
  assert.equal(observed.screenFrame, false)
} finally {
  socket?.destroy()
  const listed = runPty(["list", "--json"])
  if (listed.status === 0 && JSON.parse(listed.stdout).some((session) => session.name === name)) {
    runPty(["kill", name])
    runPty(["rm", name])
  }
  fs.rmSync(root, { recursive: true, force: true })
}
